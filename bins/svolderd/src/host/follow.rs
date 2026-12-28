// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The task that follows the players on the session bus: it publishes every change of the player,
//! keeps the player's cover, and reads the route while someone watches.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use futures::StreamExt;
use ring::digest;
use svolder_host::cover::Cover;
use svolder_host::route::{Look, PlayerMatch};
use svolder_host::sounding::StandIn;
use svolder_host::{NoBus, NowPlaying, Players, RouteFacts, Status, unix_ms};
use svolder_ipc::host::{HostView, PlayingView};
use tokio::task::JoinHandle;
use tokio::time::Instant;

use super::stand_in::{self, Listening, Moved};
use super::{Connector, CoverSource, Routes, Shared, source_of, staged};
use crate::locks::locked;

/// How long after the bus went away it is looked for again, and after each look that found
/// none.
const BUS_RETRY: Duration = Duration::from_secs(10);

/// The least time between two route reads while a page or a TUI watches (a fast watcher).
pub(super) const ROUTE_EVERY: Duration = Duration::from_secs(2);

/// The least time between two route reads while only slow watchers are held (the MQTT client,
/// which publishes the computer's path and config).
const ROUTE_EVERY_SLOW: Duration = Duration::from_secs(30);

/// How many times a cover address is read in all: a player may name a picture a moment before
/// it has written it, so a miss is followed by a second read 1 s after the first and a third
/// 3 s after it.
const COVER_TRIES: u8 = 3;

/// When the reads after the first are due, from the first.
const COVER_RETRIES: [Duration; 2] = [Duration::from_secs(1), Duration::from_secs(3)];

/// What the task knows.
#[derive(Default)]
struct State {
    /// What the followed player plays.
    now: Option<NowPlaying>,
    /// The program shown in its place while it does not play.
    stand_in: Option<StandIn>,
    /// The route as the last read gave it.
    route: Option<RouteFacts>,
    /// The cover address being followed and what came of it.
    art: Option<Art>,
    /// The read of that cover under way.
    covering: Option<Covering>,
}

/// One cover address and the picture it gave.
struct Art {
    url: String,
    /// The picture's hash, when one was read.
    hash: Option<String>,
    /// How many reads were made.
    tries: u8,
    /// When the first read was due, which the later ones are spaced from.
    first: Instant,
    /// When the next read is due.
    next: Instant,
}

/// A cover read under way on the blocking pool; ended when dropped, if it has not started.
struct Covering {
    url: String,
    read: JoinHandle<Option<Cover>>,
}

impl Drop for Covering {
    fn drop(&mut self) {
        self.read.abort();
    }
}

impl State {
    /// Follow the cover address the player now names. A new address clears the cover at once
    /// (the old picture is never shown with the new track) and has its first read due now; the
    /// same address changes nothing, and none ends the cover.
    fn follow_cover(&mut self, shared: &Shared, generation: u64) {
        let url = self.now.as_ref().and_then(|now| now.art_url.clone());
        if url.as_deref() == self.art.as_ref().map(|art| art.url.as_str()) {
            return;
        }
        self.covering = None;
        let now = Instant::now();
        self.art = url.map(|url| Art {
            url,
            hash: None,
            tries: 0,
            first: now,
            next: now,
        });
        shared.current(generation, || *locked(&shared.cover) = None);
    }

    /// When the cover is next to be read: not while a read is under way, once a picture is
    /// held, or after the third read.
    fn cover_due(&self) -> Option<Instant> {
        let art = self.art.as_ref()?;
        (art.hash.is_none() && art.tries < COVER_TRIES && self.covering.is_none())
            .then_some(art.next)
    }

    /// Start the read of the cover on the blocking pool, so a slow disk never holds up the
    /// task.
    fn read_cover(&mut self, covers: &CoverSource) {
        let Some(art) = self.art.as_mut() else {
            return;
        };
        art.tries += 1;
        let (url, covers) = (art.url.clone(), Arc::clone(covers));
        let asked = url.clone();
        self.covering = Some(Covering {
            url,
            read: tokio::task::spawn_blocking(move || covers(&asked)),
        });
    }

    /// Take what the finished cover read gave: the picture and its hash, or a miss, after which
    /// the next read is due 1 s and then 3 s after the first one, and no more.
    fn took_cover(&mut self, found: Option<Cover>) -> Option<(String, Cover)> {
        let covering = self.covering.take()?;
        let art = self.art.as_mut().filter(|art| art.url == covering.url)?;
        match found {
            Some(cover) => {
                let hash = hash_of(&cover.bytes);
                art.hash = Some(hash.clone());
                Some((hash, cover))
            }
            None => {
                if let Some(after) = COVER_RETRIES.get(usize::from(art.tries) - 1) {
                    art.next = art.first + *after;
                }
                None
            }
        }
    }

    /// The player is gone, so the route has no stream of its own to show: the stream and the
    /// match go at once rather than at the next read (a stream taken with no MPRIS player was
    /// never the player's, and stays; so does that of a program standing in).
    fn lose_player_in_route(&mut self) {
        if self.now.is_none()
            && self.stand_in.is_none()
            && let Some(route) = self.route.as_mut()
            && route.player_match != PlayerMatch::NoMpris
        {
            route.player = None;
            route.player_match = PlayerMatch::NoPlayer;
        }
    }

    /// The view of this state.
    fn view(&self) -> HostView {
        let cover = self.art.as_ref().and_then(|art| art.hash.clone());
        HostView {
            available: true,
            playing: match &self.stand_in {
                Some(by) => Some(stand_in::playing_of(by)),
                None => self.now.as_ref().map(|now| playing_of(now, cover)),
            },
            route: self.route.clone(),
            now_ms: unix_ms(),
            volume: None,
            eq: None,
        }
    }
}

/// The first 16 lowercase hex characters of the SHA-256 of `bytes`.
fn hash_of(bytes: &[u8]) -> String {
    let digest = digest::digest(&digest::SHA256, bytes);
    digest.as_ref()[..8]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// A player's track as a front end is told of it.
pub(super) fn playing_of(now: &NowPlaying, cover: Option<String>) -> PlayingView {
    PlayingView {
        title: now.title.clone(),
        artist: now.artist.clone(),
        album: now.album.clone(),
        genre: now.genre.clone(),
        player: now.identity.clone(),
        status: match now.status {
            Status::Playing => "playing",
            Status::Paused => "paused",
            Status::Stopped => "stopped",
        }
        .to_string(),
        length_us: now.length_us,
        progress: now.progress,
        cover,
        from_stream: false,
    }
}

/// Make `view` the one everyone reads, unless it differs from it by nothing but the clock. The
/// computer's volume and EQ are not the player's to change: they stay as they are.
fn publish(shared: &Shared, view: HostView) {
    shared.view.send_if_modified(|current| {
        let view = HostView {
            volume: current.volume.clone(),
            eq: current.eq.clone(),
            ..view
        };
        let mut view = view;
        staged(shared, &mut view);
        let same = HostView {
            now_ms: current.now_ms,
            ..view.clone()
        } == *current;
        if !same {
            *current = view;
        }
        !same
    });
}

/// A route read under way, ended with it.
struct Reading(JoinHandle<Option<Look>>);

impl Drop for Reading {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// The route a read under way gives, once it is done; a read that failed or was ended gives
/// none. Waits for ever when there is no read.
async fn finished_route(reading: &mut Option<Reading>) -> Option<Look> {
    match reading {
        Some(Reading(read)) => read.await.ok().flatten(),
        None => std::future::pending().await,
    }
}

/// The cover a read under way gives, once it is done; a read that failed gives none. Waits for
/// ever when there is no read.
async fn finished_cover(covering: &mut Option<Covering>) -> Option<Cover> {
    match covering {
        Some(Covering { read, .. }) => read.await.ok().flatten(),
        None => std::future::pending().await,
    }
}

/// Follow the players until the task is ended: connect, then publish every change of the
/// player, and read the route while someone watches. A bus that was there and goes away leaves
/// the host unavailable until it is found again, which is looked for every [`BUS_RETRY`], as is
/// a bus that took the connection and has not answered yet ([`NoBus::Silent`], also a look
/// refused because an earlier one still waits on that bus); a bus that was never there
/// ([`NoBus::Absent`]) is left to the next reconfiguration. A look at a bus that took a
/// connection and never answered is refused while that connect still blocks, so
/// retrying a hung bus adds no thread. Everything it changes is changed only while `generation`
/// is the current one.
pub(super) async fn follow(
    shared: Arc<Shared>,
    generation: u64,
    connect: Connector,
    routes: Option<Arc<dyn Routes>>,
    covers: CoverSource,
) {
    let mut players = match connect().await {
        Ok(found) => found,
        Err(NoBus::Absent) => return,
        // A bus that took the connection counts as one seen: it is looked for until it answers,
        // whatever the looks in between find.
        Err(NoBus::Silent) => find_again(&connect).await,
    };
    loop {
        if !serve(&shared, generation, players, routes.clone(), &covers).await {
            return;
        }
        players = find_again(&connect).await;
    }
}

/// Look for the bus every [`BUS_RETRY`] until it is found, whatever the looks in between say.
async fn find_again(connect: &Connector) -> Arc<dyn Players> {
    loop {
        tokio::time::sleep(BUS_RETRY).await;
        if let Ok(found) = connect().await {
            return found;
        }
    }
}

/// Follow the players on one connection to the bus, until it goes away; whether it was this
/// run that was following them, which a halt ends.
async fn serve(
    shared: &Arc<Shared>,
    generation: u64,
    players: Arc<dyn Players>,
    routes: Option<Arc<dyn Routes>>,
    covers: &CoverSource,
) -> bool {
    let held = shared.current(generation, || {
        *locked(&shared.players) = Some(Arc::clone(&players));
        *locked(&shared.routes) = routes.clone();
    });
    if held.is_none() {
        return false;
    }
    let mut changes = players.changes();
    let mut watchers = shared.watchers.subscribe();
    let mut slow = shared.slow.subscribe();
    let mut state = State {
        now: players.now_playing(),
        ..State::default()
    };
    state.follow_cover(shared, generation);
    let emit = |state: &State| {
        shared.current(generation, || publish(shared, state.view()));
    };
    emit(&state);

    let mut last_read: Option<Instant> = None;
    let mut reading: Option<Reading> = None;
    let mut listening = Listening::new(routes.as_ref().and_then(|routes| routes.meters()));
    // Whether what an arm below changed has yet to be published: that is done at the top of the
    // loop, once who stands in for the player is settled, so a player that plays again is never
    // published with a program still in its place.
    let mut untold = false;
    loop {
        let wanted = shared.listeners.load(Ordering::SeqCst) > 0;
        let moved = listening.refresh(wanted, state.now.as_ref());
        if moved != Moved::Nothing {
            state.stand_in = listening.stand_in().cloned();
            shared.current(generation, || {
                locked(&shared.stand_in).clone_from(&state.stand_in);
            });
        }
        if moved == Moved::Who {
            // The route is another program's: read it again at once.
            reading = None;
            last_read = None;
        }
        if untold || moved != Moved::Nothing {
            emit(&state);
            untold = false;
        }
        // The period follows who is held now: a fast hold joining makes the next read due at
        // once when the last one is older than its period, one leaving stretches it again.
        let fast = *watchers.borrow() > 0;
        let watched = fast || *slow.borrow() > 0;
        let every = if fast { ROUTE_EVERY } else { ROUTE_EVERY_SLOW };
        let route_due = (watched && routes.is_some() && reading.is_none())
            .then(|| last_read.map_or_else(Instant::now, |at| at + every));
        let cover_due = state.cover_due();
        tokio::select! {
            change = changes.next() => {
                let Some(now) = change else { break };
                let handed_over = state.now.is_some() != now.is_some();
                state.now = now;
                state.follow_cover(shared, generation);
                if handed_over {
                    // A player coming or going changes which stream the route calls the
                    // player's (or none): read it again at once rather than at the next period.
                    reading = None;
                    last_read = None;
                }
                if state.now.is_none() {
                    reading = None;
                    state.lose_player_in_route();
                }
                untold = true;
            }
            changed = watchers.changed() => {
                if changed.is_err() {
                    break;
                }
                watchers.borrow_and_update();
                if *watchers.borrow() == 0 && *slow.borrow() == 0 {
                    reading = None;
                    untold |= state.route.take().is_some();
                }
            }
            changed = slow.changed() => {
                if changed.is_err() {
                    break;
                }
                slow.borrow_and_update();
                if *watchers.borrow() == 0 && *slow.borrow() == 0 {
                    reading = None;
                    untold |= state.route.take().is_some();
                }
            }
            () = tokio::time::sleep_until(route_due.unwrap_or_else(Instant::now)),
                if route_due.is_some() =>
            {
                last_read = Some(Instant::now());
                if let Some(routes) = routes.clone() {
                    let (player, stream) = source_of(shared, state.now.clone());
                    reading = Some(Reading(tokio::spawn(async move {
                        routes.look(player, stream).await
                    })));
                }
            }
            () = shared.route_wake.notified() => {
                // The read in hand began before the EQ view changed: read again.
                if watched && routes.is_some() {
                    reading = None;
                    last_read = None;
                }
            }
            look = finished_route(&mut reading), if reading.is_some() => {
                reading = None;
                // A graph that could not be read says nothing of the streams: the last ones stay.
                state.route = look.map(|look| {
                    listening.saw(look.streams);
                    look.facts
                });
                untold = true;
            }
            () = listening.heard() => {}
            () = tokio::time::sleep_until(cover_due.unwrap_or_else(Instant::now)),
                if cover_due.is_some() =>
            {
                state.read_cover(covers);
            }
            found = finished_cover(&mut state.covering), if state.covering.is_some() => {
                if let Some((hash, cover)) = state.took_cover(found) {
                    shared.current(generation, || {
                        *locked(&shared.cover) = Some((hash, Arc::new(cover)));
                        publish(shared, state.view());
                    });
                } else {
                    untold = true;
                }
            }
        }
    }
    // The players can no longer be followed: the bus went away.
    drop(reading);
    shared.current(generation, || {
        *locked(&shared.players) = None;
        *locked(&shared.routes) = None;
        *locked(&shared.stand_in) = None;
        *locked(&shared.cover) = None;
        publish(shared, HostView::default());
    });
    true
}
