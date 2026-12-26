// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! `svolder status` with no device configured: the computer's output and volume, the path
//! verdict, which sound stages are on and what plays.
//!
//! The daemon that answers tells all of it. With none, the route is read here as
//! `host check` reads it, and the stages and the track are not known. Nothing is started and
//! nothing is written.

use std::path::Path;
use std::process::ExitCode;
use std::time::Duration;

use futures::StreamExt;
use svolder_host::{Asound, PlayerMatch, PwDump, RouteFacts};
use svolder_ipc::host::{HostView, PathLine, computer_line, plays_without_player, setup_check};
use svolder_ipc::{Client, Config, DeviceInfo, Event, Request, Response};

use super::host_check::{own_route, path_json, unreadable};
use crate::backend::{ASK_WAIT, Globals, asks_a_daemon, daemon_note, launch, print_warnings};
use crate::recovery::Failure;

#[cfg(test)]
mod tests;

/// How long the daemon is given to hear which program sounds, where a stream runs that no
/// playing track names: it listens only while someone watches, and needs a second of sound.
const LISTEN: Duration = Duration::from_millis(2500);
/// How much of that is left for the route of the program it named, read after the name.
const ITS_ROUTE: Duration = Duration::from_millis(500);

/// Whether `status` reports the computer: no `-d`, no device in the file, and the daemon that
/// answers, if any, lists none. `listed` is `None` with no daemon answering, which is an answer
/// only for `--transport auto`: the others insist on a daemon or a session of their own.
pub(crate) fn applies(g: &Globals<'_>, config: &Config, listed: Option<&[DeviceInfo]>) -> bool {
    g.device.is_none()
        && config.devices.is_empty()
        && asks_a_daemon(g.transport)
        && match listed {
            Some(devices) => devices.is_empty(),
            None => g.transport == "auto",
        }
}

/// The exit code of the computer's report when it stands in for `status`; `None` leaves `status`
/// to the device verb, which also reports a configuration that cannot be read.
pub(crate) async fn instead(g: &Globals<'_>, json: bool) -> Option<ExitCode> {
    let config = Config::load().ok()?;
    // Looked at first, so a verb with a device to reach connects to nothing on the way.
    if !applies(g, &config, Some(&[])) {
        return None;
    }
    let listed = match launch::probe(g, &config).await {
        // A daemon that answers and cannot be listed is the device verb's to report.
        Some(socket) => Some(devices_on(&socket).await?),
        None => None,
    };
    if !applies(g, &config, listed.as_deref()) {
        return None;
    }
    print_warnings(&config);
    Some(run(g, json).await)
}

/// Print the computer's state, as text or as one JSON object.
pub(crate) async fn run(g: &Globals<'_>, json: bool) -> ExitCode {
    let config = Config::load().unwrap_or_default();
    let (dump, asound) = (PwDump::from_env(), Asound::from_env());
    match answer(g, &config, json, dump, &asound, LISTEN).await {
        Ok(lines) => {
            lines.iter().for_each(|line| println!("{line}"));
            ExitCode::SUCCESS
        }
        Err(failure) => failure.report(),
    }
}

/// The devices the daemon on `socket` lists; `None` when it does not say in time.
async fn devices_on(socket: &Path) -> Option<Vec<DeviceInfo>> {
    tokio::time::timeout(ASK_WAIT, async {
        let mut client = Client::connect(socket).await.ok()?;
        match client.request(Request::Devices).await.ok()? {
            Response::Devices { devices } => Some(devices),
            _ => None,
        }
    })
    .await
    .ok()
    .flatten()
}

/// The host view of the daemon on `socket`; `None` when it serves none or does not answer in time.
async fn view_on(socket: &Path) -> Option<HostView> {
    tokio::time::timeout(ASK_WAIT, async {
        let mut client = Client::connect(socket).await.ok()?;
        match client.request(Request::Host).await.ok()? {
            Response::Host(view) => Some(view),
            _ => None,
        }
    })
    .await
    .ok()
    .flatten()
}

/// The view in which the daemon on `socket` names what sounds, watched for `within` at most, with
/// that program's own route in place of `route` when it comes soon after; `None` when it names
/// nothing, as a daemon from before it does not.
async fn heard_on(socket: &Path, route: &RouteFacts, within: Duration) -> Option<HostView> {
    let mut until = tokio::time::Instant::now() + within;
    let mut named = None;
    let watch = async {
        let client = Client::connect(socket).await.ok()?;
        client.subscribe_with_titles(None).await.ok()
    };
    let mut events = tokio::time::timeout_at(until, watch).await.ok()??;
    while let Ok(Some(event)) = tokio::time::timeout_at(until, events.next()).await {
        let Event::Host(view) = event else { continue };
        let playing = view.playing.as_ref();
        if playing.is_none_or(|now| now.status != "playing") {
            continue;
        }
        let read = view.route.as_ref().is_some_and(|read| read != route);
        if named.is_none() {
            until = until.min(tokio::time::Instant::now() + ITS_ROUTE);
        }
        named = Some(view);
        if read {
            break;
        }
    }
    named
}

/// What the report prints: the daemon's view where one answers, and `dump` with the card's files
/// in `asound` for a route the view lacks. `-v` names on stderr which of the two was asked.
/// A stream with no title is listened to for `listen` at most (see [`heard_on`]).
async fn answer(
    g: &Globals<'_>,
    config: &Config,
    json: bool,
    dump: Option<PwDump>,
    asound: &Asound,
    listen: Duration,
) -> Result<Vec<String>, Failure> {
    let socket = launch::probe(g, config).await;
    let mut view = match &socket {
        Some(socket) => {
            daemon_note(g, socket);
            view_on(socket).await
        }
        None => {
            if g.verbose {
                eprintln!("svolder: no daemon answers: the computer's audio graph is read here");
            }
            None
        }
    };
    let off = dump.is_none();
    let mut route = match view.as_ref().and_then(|view| view.route.clone()) {
        Some(route) => route,
        None => own_route(dump, asound, None)
            .await
            .ok_or_else(|| unreadable(off))?,
    };
    let unnamed = view.as_ref().is_some_and(|view| {
        view.available && matches!(Playing::of(&route, view), Playing::Unnamed)
    });
    if let (Some(socket), true) = (&socket, unnamed)
        && let Some(heard) = heard_on(socket, &route, listen).await
    {
        route = heard.route.unwrap_or(route);
        view = view.map(|view| HostView {
            playing: heard.playing,
            ..view
        });
    }
    let report = Report::of(&route, view.as_ref(), socket.is_some());
    Ok(match json {
        true => vec![report.json().to_string()],
        false => report.text(),
    })
}

/// The stages of the computer's sound, as `--json` names them and as the text does.
const STAGES: [(&str, &str); 5] = [
    ("eq", "EQ"),
    ("crossfeed", "crossfeed"),
    ("loudness", "loudness"),
    ("speakers", "speakers"),
    ("tube", "tube"),
];

/// What plays, as far as it can be told.
enum Playing {
    /// The followed player's track, while it plays.
    Track { title: String, artist: String },
    /// A stream runs into the output and no playing track names it: it may be silent.
    Unnamed,
    /// No stream plays into the output.
    Nothing,
    /// No daemon tells of the players.
    NotKnown,
}

impl Playing {
    fn of(route: &RouteFacts, view: &HostView) -> Self {
        match view.playing.as_ref() {
            Some(track) if track.status == "playing" => Playing::Track {
                title: track.title.clone(),
                artist: track.artist.clone(),
            },
            _ if plays_unnamed(route) => Playing::Unnamed,
            _ => Playing::Nothing,
        }
    }
}

/// Whether a stream runs into the output while no track plays. A stream found by the player's own
/// pid or name is that of a player that does not play; any other the route took is a running one.
fn plays_unnamed(route: &RouteFacts) -> bool {
    match route.player_match {
        PlayerMatch::Pid | PlayerMatch::Name => route.others_mixing > 0,
        _ => plays_without_player(route),
    }
}

/// Everything the report says, worked out once for both forms.
struct Report {
    sink: String,
    /// The volume in percent and whether the sink is muted.
    volume: Option<(u16, bool)>,
    path: PathLine,
    /// Which of [`STAGES`] are on, in their order; `Err` says why it is not known.
    on: Result<[bool; 5], String>,
    playing: Playing,
    /// Whether a daemon answers.
    daemon: bool,
}

impl Report {
    fn of(route: &RouteFacts, view: Option<&HostView>, daemon: bool) -> Self {
        let watched = view.filter(|view| view.available);
        let volume = watched
            .and_then(|view| view.volume.as_ref())
            .map(|volume| (volume.pct, volume.muted))
            .or_else(|| {
                let sink = route.sink.as_ref()?;
                let pct = (sink.volume_milli? + 5) / 10;
                Some((u16::try_from(pct).ok()?, sink.muted))
            });
        let on = match watched.and_then(|view| view.eq.as_ref()) {
            Some(eq) => match &eq.unavailable {
                Some(why) => Err(why.clone()),
                None => Ok([
                    eq.on,
                    eq.crossfeed.as_ref().is_some_and(|stage| stage.on),
                    eq.loudness.as_ref().is_some_and(|stage| stage.on),
                    eq.speakers.as_ref().is_some_and(|stage| stage.on),
                    eq.tube.on,
                ]),
            },
            None => Err("not known".to_string()),
        };
        let playing = watched.map_or(Playing::NotKnown, |view| Playing::of(route, view));
        Report {
            sink: setup_check(route).sink,
            volume,
            path: computer_line(route),
            on,
            playing,
            daemon,
        }
    }

    fn text(&self) -> Vec<String> {
        let sink = match self.sink.is_empty() {
            true => "unknown",
            false => &self.sink,
        };
        let volume = match self.volume {
            Some((pct, true)) => format!(", volume {pct} %, muted"),
            Some((pct, false)) => format!(", volume {pct} %"),
            None => String::new(),
        };
        let mut out = vec![
            format!("Output: {}{volume}", printable(sink)),
            format!("Path: {}", printable(&self.path.words_line())),
        ];
        out.extend(
            self.path
                .sentence()
                .map(|sentence| format!("  {}", printable(&sentence))),
        );
        if !self.daemon {
            out.push(
                "svolderd is not running: what is on and what plays are not known".to_string(),
            );
            return out;
        }
        out.push(match &self.on {
            Ok(on) => {
                let names: Vec<&str> = STAGES
                    .iter()
                    .zip(on)
                    .filter_map(|((_, name), on)| on.then_some(*name))
                    .collect();
                match names.is_empty() {
                    true => "On: all off".to_string(),
                    false => format!("On: {}", names.join(", ")),
                }
            }
            Err(why) => format!("On: {}", printable(why)),
        });
        out.push(match &self.playing {
            Playing::Track { title, artist } => {
                let title = match title.is_empty() {
                    true => "an untitled track".to_string(),
                    false => printable(title),
                };
                match artist.is_empty() {
                    true => format!("Playing: {title}"),
                    false => format!("Playing: {title} — {}", printable(artist)),
                }
            }
            Playing::Unnamed => "Playing: no title known (a program keeps the output open, \
                                 maybe in silence)"
                .to_string(),
            Playing::Nothing => "Nothing is playing".to_string(),
            Playing::NotKnown => "Playing: not known".to_string(),
        });
        out
    }

    /// `playing` is the track; null for silence, for a stream with no track and for not known.
    fn json(&self) -> serde_json::Value {
        let on = self.on.as_ref().ok().map(|on| {
            STAGES
                .iter()
                .zip(on)
                .map(|((key, _), on)| (key.to_string(), serde_json::Value::Bool(*on)))
                .collect::<serde_json::Map<_, _>>()
        });
        let playing = match &self.playing {
            Playing::Track { title, artist } => {
                Some(serde_json::json!({"title": title, "artist": artist}))
            }
            Playing::Unnamed | Playing::Nothing | Playing::NotKnown => None,
        };
        serde_json::json!({
            "sink": self.sink,
            "volume": self.volume.map(|(pct, muted)| serde_json::json!({"pct": pct, "muted": muted})),
            "path": path_json(&self.path, None),
            "on": on,
            "playing": playing,
        })
    }
}

/// `text` without the control characters a player or a sink name could carry to the terminal.
fn printable(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).collect()
}
