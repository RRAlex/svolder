// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The devices' events of one subscription. The stream follows the running device set for as
//! long as it is open: a device a reload adds joins it, one that is renamed or taken out leaves
//! it, and one whose unit id moved to another device goes on with the new session.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, RwLock, Weak};

use futures::StreamExt;
use futures::stream::{self, BoxStream};
use svolder_ipc::Event;
use tokio::sync::watch;
use tokio_stream::StreamMap;
use tokio_stream::wrappers::BroadcastStream;

use super::{Daemon, DeviceSet};
use crate::device::{DeviceHandle, LiveInfo, Refused};
use crate::locks::read;

/// One device a stream reads.
struct Followed {
    /// The name the stream last gave it.
    name: String,
    /// Its actor's own state, which every handle of that actor shares: what tells whether a
    /// device of a later set is still the same session. No handle is held, so a stream keeps no
    /// actor running.
    actor: Arc<Mutex<LiveInfo>>,
    /// Its place among [`Following::live`].
    place: usize,
}

impl Followed {
    /// Whether `device` is the actor this one is read from.
    fn is(&self, device: &DeviceHandle) -> bool {
        Arc::ptr_eq(&self.actor, &device.info)
    }
}

/// The devices one subscription reads, kept in line with the running set.
pub(super) struct Following {
    /// Which devices: one by a selector, or all of them.
    selector: Option<String>,
    /// The running set, held weakly so a stream never outlives the daemon's own state.
    set: Weak<RwLock<DeviceSet>>,
    /// Changes each time a set is published.
    moved: watch::Receiver<()>,
    /// Whether there is no more set to follow.
    closed: bool,
    followed: Vec<Followed>,
    live: StreamMap<usize, BoxStream<'static, Event>>,
    /// The place the next device takes in `live`.
    place: usize,
    /// What the stream says before it reads on: the link of each device that joined or left.
    due: VecDeque<Event>,
}

impl Following {
    /// Follow the devices `selector` names (all of them for `None`), subscribed to by the time
    /// this returns; a selector that names no device is refused.
    pub(super) fn begin(daemon: &Daemon, selector: Option<String>) -> Result<Following, Refused> {
        // Taken before the set is read, so a set published in between is followed too.
        let moved = daemon.moved.subscribe();
        let set = read(&daemon.devices);
        if selector.is_some() {
            set.resolve(selector.as_deref())?;
        }
        let mut following = Following {
            selector,
            set: Arc::downgrade(&daemon.devices),
            moved,
            closed: false,
            followed: Vec::new(),
            live: StreamMap::new(),
            place: 0,
            due: VecDeque::new(),
        };
        following.follow(&set);
        Ok(following)
    }

    /// The devices of `set` this stream reads. A selector that no longer says which (its device
    /// was renamed or taken out, or it fits several now) keeps the ones already followed that
    /// are still there.
    fn chosen(&self, set: &DeviceSet) -> Vec<Arc<DeviceHandle>> {
        let Some(selector) = self.selector.as_deref() else {
            return set.devices.clone();
        };
        match set.resolve(Some(selector)) {
            Ok(device) => vec![device],
            Err(_) => set
                .devices
                .iter()
                .filter(|device| {
                    self.followed
                        .iter()
                        .any(|f| f.is(device) || f.name.eq_ignore_ascii_case(&device.name))
                })
                .cloned()
                .collect(),
        }
    }

    /// Bring the stream in line with `set`. A device that left is said to be disconnected under
    /// the name it had; one that joined is subscribed to, then said with its link as it stands.
    /// One whose actor is the same goes on with nothing said.
    fn follow(&mut self, set: &DeviceSet) {
        let chosen = self.chosen(set);
        let (stayed, left): (Vec<_>, Vec<_>) = std::mem::take(&mut self.followed)
            .into_iter()
            .partition(|f| chosen.iter().any(|device| f.is(device)));
        self.followed = stayed;
        for gone in left {
            self.live.remove(&gone.place);
            self.due.push_back(Event::Connection {
                device: gone.name,
                connected: false,
            });
        }
        for device in &chosen {
            if let Some(known) = self.followed.iter_mut().find(|f| f.is(device)) {
                known.name.clone_from(&device.name);
                continue;
            }
            // The notices a slow reader earns are dropped.
            let events = BroadcastStream::new(device.events.subscribe())
                .filter_map(|event| async move { event.ok() })
                .boxed();
            self.live.insert(self.place, events);
            self.followed.push(Followed {
                name: device.name.clone(),
                actor: Arc::clone(&device.info),
                place: self.place,
            });
            self.place += 1;
            self.due.push_back(Event::Connection {
                device: device.name.clone(),
                connected: device.describe().connected,
            });
        }
    }

    /// The next event. It waits as long as it takes, with no device to read as well: a
    /// subscription to an empty set is open and silent, not over.
    async fn next(&mut self) -> Event {
        loop {
            if let Some(event) = self.due.pop_front() {
                return event;
            }
            // What the devices said before a set changed is read before the change is.
            tokio::select! {
                biased;
                Some((_, event)) = self.live.next() => return event,
                moved = self.moved.changed(), if !self.closed => {
                    match (moved, self.set.upgrade()) {
                        (Ok(()), Some(set)) => self.follow(&read(&set)),
                        _ => self.closed = true,
                    }
                }
                else => std::future::pending().await,
            }
        }
    }

    /// The link of each device it was begun with, to be said first.
    pub(super) fn snapshot(&mut self) -> Vec<Event> {
        self.due.drain(..).collect()
    }

    /// The stream itself; it never ends.
    pub(super) fn events(self) -> BoxStream<'static, Event> {
        stream::unfold(self, |mut following| async move {
            let event = following.next().await;
            Some((event, following))
        })
        .boxed()
    }
}

#[cfg(test)]
mod tests;
