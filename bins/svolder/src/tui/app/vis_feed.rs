// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The analysed frames as the Visualizer tab reads them: folded into its signal, Studio's
//! measures and the moments Auto changes mode on, whenever frames flow.

use std::time::{Duration, Instant};

use svolder_host::Frame;

use super::{App, Screen};
use crate::tui::music::SILENCE_DB;

/// How long after the last frame above the silence floor the tab still counts as moving: the
/// hold of a bar's peak and its fall.
const LOUD_FOR: Duration = Duration::from_millis(3_500);

/// Whether either channel's RMS in the frame is above the level music counts as silence under.
fn frame_is_loud(frame: &Frame) -> bool {
    let floor = svolder_host::analysis::BYTE_FLOOR_DB;
    frame.levels[..2]
        .iter()
        .any(|&byte| f32::from(byte) / 255.0 * -floor + floor > SILENCE_DB)
}

impl App {
    /// Whether the Visualizer tab is the screen with host audio shown, a box over it or not: the
    /// frames are asked for, with the sample window where the daemon offers it, and the loop's
    /// own capture runs as frames.
    pub fn visualizer_on_screen(&self) -> bool {
        self.screen == Screen::Visualizer && self.host_shown()
    }

    /// Whether the Visualizer tab is on the screen with host audio shown and no box over it:
    /// its pictures are asked for and the loop redraws it fast.
    pub fn visualizer_shown(&self) -> bool {
        self.visualizer_on_screen() && !self.modal_open()
    }

    /// Whether the tab is on the screen, its signal fresh and music heard within [`LOUD_FOR`],
    /// which the loop redraws fast for; a stale signal, or frames of silence, are drawn still,
    /// at the idle pace.
    pub fn visualizer_moving(&self) -> bool {
        self.visualizer_shown()
            && self.vis_signal.fresh(self.now)
            && self
                .vis_loud
                .is_some_and(|at| self.now.saturating_duration_since(at) < LOUD_FOR)
    }

    /// Fold in a frame as [`App::heard_frame`] does, and into the tab's signal, Studio's measures
    /// and the moments, as of `now`; `with_wave` says whether the frame's sample window is real.
    /// A moment the frame raises waits in `pending_moment`.
    pub fn heard_vis_frame(&mut self, frame: &Frame, with_wave: bool, now: Instant) {
        self.heard_frame(frame, now);
        if frame_is_loud(frame) {
            self.vis_loud = Some(now);
        }
        self.follow_track();
        self.vis_signal.fold(frame, with_wave, now);
        // A frame without the sample window from a daemon that offers it draws flat traces.
        self.vis_signal
            .set_wave_offered(with_wave || self.wave_offered);
        self.measures.fold(frame, with_wave);
        if let Some(moment) = self.moments.fold(frame) {
            self.pending_moment = Some(moment);
        }
        self.apply_moment();
    }

    /// Tell the measures and the moments when the title, the artist or the album of Now playing
    /// is not the one they have followed.
    fn follow_track(&mut self) {
        let playing = self.host.playing.as_ref();
        if let Some(followed) = &self.vis_track
            && match (followed, playing) {
                (None, None) => true,
                (Some((title, artist, album)), Some(p)) => {
                    *title == p.title && *artist == p.artist && *album == p.album
                }
                _ => false,
            }
        {
            return;
        }
        let now = playing.map(|p| (p.title.clone(), p.artist.clone(), p.album.clone()));
        let first = self.vis_track.is_none();
        self.vis_track = Some(now);
        // The first track met is not a change: Start is what music that begins raises.
        if !first {
            self.measures.track_changed();
            self.moments.track_changed();
        }
    }
}
