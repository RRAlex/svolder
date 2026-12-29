// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the actor reports: statuses and faults as events, and the link, identity, signal strength
//! and profile to the live info and the feed, with the time each reading was heard.
//!
//! The handle, the event subscribers and the MQTT client read the device through these, never
//! through the actor itself.

use std::sync::Arc;

use svolder_ble::{Advertisement, Session};
use svolder_ipc::{Event, OnWay, Signal, SignalSource, ValueObject};
use svolder_profiles::{ControlKind, describe, roles, units};
use svolder_proto::{FunctionId, Message};

use super::Actor;
use super::history::wall_ms;
use crate::locks::locked;
use crate::log;

impl Actor {
    /// Publish one status, and a fault alongside it when a fault control has gone active.
    pub(super) fn publish_status(&mut self, m: &Message) {
        log::message("<-", &self.name, m);
        let reading = describe(&self.profile, m);
        let faulted = reading.kind == Some(ControlKind::Fault) && m.value.bool_value();
        let label = reading.label.clone();
        let ring = Arc::clone(&locked(&self.info).ring);
        locked(&ring).record(&self.profile, m, std::time::Instant::now());
        self.hear(m.id);
        locked(&self.info).stale = self.state_of().is_stale();
        let mut shown = ValueObject::from_reading(&reading, m);
        shown.heard_at_ms = self.heard_at(m.id);
        shown.on_way = self.shown_way(m);
        self.publish_level(m.id, shown);
        if faulted {
            self.publish(Event::Fault {
                device: self.name.clone(),
                label,
            });
        }
        self.refresh_feed();
    }

    /// Record in the ring every number the session's state holds, as of now, and stamp what the
    /// device reported on this link. A connect's refresh burst fills the state without reaching
    /// [`Actor::publish_status`], and what the readings answer and the web strip draw from starts
    /// here. Nothing is published.
    pub(super) fn record_state(&self) {
        let ring = Arc::clone(&locked(&self.info).ring);
        locked(&ring).record_all(
            &self.profile,
            self.state_of().messages(),
            std::time::Instant::now(),
        );
        // Only what the device reported on this link is stamped: a reading kept from before a
        // disconnect that the connect's burst did not repeat keeps the stamp it had.
        let now = wall_ms();
        let heard: Vec<FunctionId> = self.state_of().heard_since_stale().map(|m| m.id).collect();
        self.feed.send_if_modified(|feed| {
            for id in heard {
                feed.heard_at.insert(id, now);
            }
            false
        });
    }

    /// Note that function `id` was heard from the device just now. The feed's watchers are not
    /// woken: the caller refreshes the feed with the reading itself.
    fn hear(&self, id: FunctionId) {
        let now = wall_ms();
        self.feed.send_if_modified(|feed| {
            // The writer tells two reports apart by this, also within one millisecond.
            let last = feed.heard_at.get(&id).copied();
            let last = last.filter(|last| (now..now + 1000).contains(last));
            feed.heard_at.insert(id, last.map_or(now, |last| last + 1));
            false
        });
    }

    /// When function `id` was last heard from the device, in unix milliseconds.
    fn heard_at(&self, id: FunctionId) -> Option<u64> {
        self.feed.borrow().heard_at.get(&id).copied()
    }

    /// One message described through this device's profile. A readout an `only_while` gates
    /// reads `true` only while its gate reads true in the device's state too
    /// ([`units::shows_true`]); its raw value stays as the device sent it. A reading the device has
    /// not reported on the link that is up says it is kept.
    pub(super) fn value_object(&self, m: &Message) -> ValueObject {
        let mut vo = ValueObject::from_reading(&describe(&self.profile, m), m);
        if let Some(control) = self.profile.control_by_id(m.id)
            && self.profile.gate_of(control).is_some()
        {
            let state = self.state_of();
            let shown = units::shows_true(
                &self.profile,
                control,
                control.reads_true(&m.value),
                |gate| {
                    state
                        .get(gate.id)
                        .map(|reading| gate.reads_true(&reading.value))
                },
            );
            vo.display = shown.to_string();
        }
        vo.heard_at_ms = self.heard_at(m.id);
        vo.kept = !self.state_of().heard(m.id);
        vo.on_way = self.on_way(m);
        vo
    }

    /// Where the level that reads `m` is on its way to, on a device that takes its time.
    fn on_way(&self, m: &Message) -> Option<Box<OnWay>> {
        let heading = self.session.as_ref()?.heading(m.id)?;
        OnWay::of(&self.profile, m, heading.to)
    }

    /// [`Actor::value_object`] for who looks at the level and steps nothing from it: while the level
    /// climbs, it is on its way to the end of the climb.
    pub(super) fn shown(&self, m: &Message) -> ValueObject {
        let mut vo = self.value_object(m);
        vo.on_way = self.shown_way(m);
        vo
    }

    fn shown_way(&self, m: &Message) -> Option<Box<OnWay>> {
        let end = self.climb.borrow().as_ref().and_then(|climb| {
            let control = self.profile.control_by_key(&climb.key)?;
            let climbs = control.id == m.id && self.state_of().heard(m.id);
            (climbs && self.profile.takes_time(m.id)).then_some(climb.target)
        });
        let Some(end) = end else {
            return self.on_way(m);
        };
        let climbs = OnWay::of(&self.profile, m, end);
        climbs.map(|on| {
            Box::new(OnWay {
                climbs: true,
                ..*on
            })
        })
    }

    /// Say the reading of each level again that is no longer on its way to where the events have it, or
    /// climbs elsewhere: no report has shown that.
    pub(super) fn publish_turns(&mut self) {
        let turned = self.told.iter().filter_map(|(id, told)| {
            let m = self.state_of().current(*id)?;
            let on = self.shown_way(m).map(|on| on.raw);
            (on != Some(*told)).then(|| m.clone())
        });
        for m in turned.collect::<Vec<_>>() {
            let reading = self.shown(&m);
            self.publish_level(m.id, reading);
        }
    }

    /// Publish the `reading` of the function `id`, and note where it is on its way to.
    fn publish_level(&mut self, id: FunctionId, reading: ValueObject) {
        match &reading.on_way {
            Some(on) => self.told.insert(id, on.raw),
            None => self.told.remove(&id),
        };
        self.publish(Event::Status {
            device: self.name.clone(),
            reading,
        });
    }

    /// Offer an event to whoever is subscribed; nobody listening is not a failure.
    pub(super) fn publish(&self, event: Event) {
        let _ = self.events.send(event);
    }

    /// Record the link state, and the staleness the session reports with it.
    pub(super) fn set_connected(&self, connected: bool) {
        let stale = self.state_of().is_stale();
        {
            let mut info = locked(&self.info);
            if info.connected != connected {
                locked(&info.history).record(wall_ms(), connected);
            }
            info.connected = connected;
            info.stale = stale;
            if !connected {
                info.refused = false;
            }
        }
        self.refresh_feed();
    }

    /// Bring the bridge's feed up to date with the name, the link, every confirmed reading and
    /// which of them are kept from before the link. The profile and the firmware change only with
    /// a sighting, and [`Actor::publish_profile`] and [`Actor::update_identity`] carry them.
    pub(super) fn refresh_feed(&self) {
        let connected = locked(&self.info).connected;
        let state = self.state_of();
        let readings: Vec<Message> = state.messages().cloned().collect();
        let kept = readings
            .iter()
            .map(|m| m.id)
            .filter(|id| !state.heard(*id))
            .collect();
        let unheard = self.session.as_ref().is_some_and(|session| {
            roles::volume(&self.profile).is_some_and(|volume| session.unheard(volume.id))
        });
        let mute_unheard = self.session.as_ref().is_some_and(|session| {
            let mut mutes = self.profile.controls.iter().filter(|on| on.mutes_output);
            mutes.any(|mute| !session.said(mute.id))
        });
        let power_offs = self.session.as_ref().map(Session::power_offs);
        let headings = self.session.iter().flat_map(|session| {
            let levels = self.profile.controls.iter();
            levels.filter_map(|on| Some((on.id, session.heading(on.id)?)))
        });
        let headings = headings.collect();
        let words = self.session.iter().flat_map(|session| {
            let heard = session.state().heard_since_stale();
            heard.filter_map(|m| Some((m.id, session.word(m.id)?)))
        });
        let words = words.collect();
        self.feed.send_modify(|feed| {
            feed.name.clone_from(&self.name);
            feed.links += u64::from(connected && !feed.connected);
            feed.connected = connected;
            feed.unheard = unheard;
            feed.mute_unheard = mute_unheard;
            feed.power_offs = power_offs.unwrap_or(feed.power_offs);
            feed.readings = readings;
            feed.kept = kept;
            feed.headings = headings;
            feed.words = words;
        });
    }

    /// Record when the next discover-and-connect attempt is due, so `devices` can say how
    /// long a device that is away is being left alone for. `None` means nothing is waiting:
    /// an attempt is running, or the link is up.
    pub(super) fn set_next_attempt(&self, at: Option<tokio::time::Instant>) {
        locked(&self.info).next_attempt = at;
    }

    /// Record what the advertisement says about the device, with its product named as the
    /// registry the actor holds names it, and its signal strength when it carries one and a
    /// listen of the daemon's heard it at `heard_at_ms`, which also goes into the ring's signal
    /// series. An advertisement taken from the held list has no such moment and leaves the
    /// signal as it is.
    pub(super) fn update_identity(&self, advert: &Advertisement, heard_at_ms: Option<u64>) {
        let mut heard = None;
        {
            let mut info = locked(&self.info);
            info.unit = advert.unit_id().to_string();
            info.product_id = advert.manufacturer.product_id;
            info.product = self
                .registry
                .product_name(advert.manufacturer.product_id)
                .map(str::to_string);
            info.firmware = advert.firmware_build();
            // An advertisement that carries no strength, or that no listen heard, leaves the
            // one held as it is.
            if let (Some(dbm), Some(heard_at_ms)) = (advert.rssi, heard_at_ms) {
                info.signal = Some(Signal {
                    dbm,
                    source: SignalSource::Advert,
                    heard_at_ms,
                });
                heard = Some((Arc::clone(&info.ring), dbm, heard_at_ms));
            }
        }
        if let Some((ring, dbm, heard_at_ms)) = heard {
            // The ring keeps time by the monotonic clock: the hearing is as long ago on it as
            // the wall clock says.
            let ago = std::time::Duration::from_millis(wall_ms().saturating_sub(heard_at_ms));
            let now = std::time::Instant::now();
            locked(&ring).heard_signal(dbm, now.checked_sub(ago).unwrap_or(now));
        }
        let firmware = advert.firmware_build();
        let signal = locked(&self.info).signal;
        self.feed.send_modify(|feed| {
            feed.firmware = Some(firmware);
            feed.signal = signal;
        });
    }

    /// Record the profile the actor now names and converts values with, so `devices` reports
    /// what a front end has to read this device's values through.
    pub(super) fn publish_profile(&self) {
        locked(&self.info).profile.clone_from(&self.profile.name);
        let profile = Arc::new(self.profile.clone());
        self.feed.send_modify(|feed| feed.profile = Some(profile));
    }
}
