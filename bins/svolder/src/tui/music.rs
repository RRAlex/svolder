// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! What the Visualizer reads out of the music: the figures Studio shows and the moments Auto
//! changes mode on, both worked out from the analysed [`svolder_host::Frame`]s alone.
//!
//! - [`measures`]: [`measures::Measures`], the readout of levels, loudness, stereo image, spectrum shape
//!   and tempo over the last few seconds of frames.
//! - [`moments`]: [`moments::Moments`], which names the Start, NewTrack, Drop, Breakdown and Section
//!   moments of the music.
//!
//! Time is the count of frames ([`svolder_host::analysis::FRAME_RATE`] a second); nothing here
//! reads a clock.

pub(super) mod measures;
pub(super) mod moments;

use std::collections::VecDeque;

/// The newest `cap` items of a stream, the newest last.
#[derive(Debug, Clone)]
struct Tail<T> {
    cap: usize,
    items: VecDeque<T>,
}

impl<T> Tail<T> {
    /// An empty tail that keeps at most `cap` items.
    fn new(cap: usize) -> Self {
        Self {
            cap,
            items: VecDeque::with_capacity(cap),
        }
    }

    /// Add the newest item, dropping the oldest once `cap` are held.
    fn push(&mut self, item: T) {
        if self.items.len() == self.cap {
            self.items.pop_front();
        }
        self.items.push_back(item);
    }

    /// How many items are held.
    fn len(&self) -> usize {
        self.items.len()
    }

    /// The newest item.
    fn newest(&self) -> Option<&T> {
        self.items.back()
    }

    /// The newest `n` items (all of them when fewer are held), newest first.
    fn last(&self, n: usize) -> impl Iterator<Item = &T> {
        self.items.iter().rev().take(n)
    }
}

/// A power as dB; 0 is [`f32::NEG_INFINITY`].
fn power_db(power: f32) -> f32 {
    if power <= 0.0 {
        f32::NEG_INFINITY
    } else {
        10.0 * power.log10()
    }
}

/// An amplitude (1.0 = full scale) as dB; 0 is [`f32::NEG_INFINITY`].
fn amplitude_db(amplitude: f32) -> f32 {
    if amplitude <= 0.0 {
        f32::NEG_INFINITY
    } else {
        20.0 * amplitude.log10()
    }
}

/// The level, in dBFS, under which a second of music counts as silence.
pub(in crate::tui) const SILENCE_DB: f32 = -55.0;

#[cfg(test)]
mod tests {
    mod measures;
    mod moments;
    mod support;
}
