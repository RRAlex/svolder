// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The DC blocker: a one-pole high-pass.

/// Values below this magnitude are flushed to zero so the state never goes denormal.
const TINY: f32 = 1e-20;

/// A one-pole DC blocker: `y[n] = x[n] - x[n-1] + r * y[n-1]`, with the pole `r` set by the
/// corner frequency.
pub struct DcBlocker {
    r: f32,
    x1: f32,
    y1: f32,
}

impl DcBlocker {
    /// A blocker with its -3 dB corner at `corner_hz` for `rate_hz`. A zero or negative corner
    /// passes DC; a corner at or above Nyquist is clamped to just under it.
    pub fn new(rate_hz: u32, corner_hz: f32) -> DcBlocker {
        let rate = rate_hz.max(1) as f32;
        let corner = corner_hz.clamp(0.0, 0.49 * rate);
        let r = libm::expf(-core::f32::consts::TAU * corner / rate);
        DcBlocker {
            r,
            x1: 0.0,
            y1: 0.0,
        }
    }

    /// One sample through the blocker.
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        let mut y = x - self.x1 + self.r * self.y1;
        if y.abs() < TINY {
            y = 0.0;
        }
        self.x1 = x;
        self.y1 = y;
        y
    }
}
