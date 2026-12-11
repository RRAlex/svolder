// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The bounded transfer curve and its antiderivative table.
//!
//! The curve is stored at [`POINTS`] evenly spaced points over `[-RANGE, RANGE]` and read back
//! by linear interpolation. The antiderivative is the exact integral of that interpolated curve
//! (piecewise quadratic), so the first-order antialiased evaluation is consistent with
//! [`Table::eval`]. Outside the range the curve holds its end values.
//!
//! Two antialiased evaluations read it. [`Table::adaa1`] is the mean of the curve over the step
//! between two samples (first order, read from the first antiderivative). [`Table::adaa2`] is the
//! second-order form: the second divided difference of the second antiderivative over three
//! samples, with the second antiderivative cached from the sample before so each sample costs one
//! lookup.

/// The number of table points.
pub const POINTS: usize = 4096;

/// The table covers `[-RANGE, RANGE]`.
pub const RANGE: f32 = 16.0;

const STEP: f64 = 2.0 * RANGE as f64 / (POINTS - 1) as f64;

/// Two inputs closer than this are treated as equal by [`Table::adaa1`].
const NEAR_EQUAL: f64 = 1e-5;

/// The knot next to zero: the antiderivatives used by [`Table::adaa2`] are 0 there, so their
/// values stay small and keep their precision.
const ANCHOR: usize = POINTS / 2 - 1;

/// `1 / STEP`, so a lookup multiplies.
const INV_STEP: f64 = (POINTS - 1) as f64 / (2.0 * RANGE as f64);

/// Two inputs closer than this are treated as equal by [`Table::adaa2`].
const TOL2: f64 = 1e-4;

/// A curve sampled at fixed points, with its first and second antiderivatives.
pub struct Table {
    f: [f32; POINTS],
    /// The first antiderivative anchored at [`ANCHOR`].
    f1: [f64; POINTS],
    /// The second antiderivative anchored at [`ANCHOR`].
    f2: [f64; POINTS],
}

/// The memory of [`Table::adaa2`] over one stream of inputs: the two samples before the newest,
/// the second antiderivative at the one before, and the divided difference it made.
#[derive(Clone, Copy, Default)]
pub struct Adaa2 {
    x1: f64,
    x2: f64,
    f2_1: f64,
    d_1: f64,
    valid: bool,
}

impl Adaa2 {
    /// Forget the signal.
    pub fn clear(&mut self) {
        *self = Adaa2::default();
    }
}

impl Default for Table {
    fn default() -> Table {
        Table::new()
    }
}

impl Table {
    /// An empty table: the curve is zero everywhere until [`Table::fill`].
    pub const fn new() -> Table {
        Table {
            f: [0.0; POINTS],
            f1: [0.0; POINTS],
            f2: [0.0; POINTS],
        }
    }

    /// Fills the table from `f` and integrates it. Run at init or when the curve changes, never per
    /// sample.
    pub fn fill(&mut self, f: impl Fn(f32) -> f32) {
        for (i, v) in self.f.iter_mut().enumerate() {
            let x = -f64::from(RANGE) + i as f64 * STEP;
            *v = f(x as f32);
        }
        // The exact integrals of the piecewise-linear curve, outward from the anchor knot.
        let h = STEP;
        self.f1[ANCHOR] = 0.0;
        self.f2[ANCHOR] = 0.0;
        for i in ANCHOR + 1..POINTS {
            let (a, b) = (f64::from(self.f[i - 1]), f64::from(self.f[i]));
            self.f1[i] = self.f1[i - 1] + 0.5 * h * (a + b);
            self.f2[i] = self.f2[i - 1] + self.f1[i - 1] * h + h * h * (2.0 * a + b) / 6.0;
        }
        for i in (0..ANCHOR).rev() {
            let (a, b) = (f64::from(self.f[i]), f64::from(self.f[i + 1]));
            self.f1[i] = self.f1[i + 1] - 0.5 * h * (a + b);
            self.f2[i] = self.f2[i + 1] - self.f1[i] * h - h * h * (2.0 * a + b) / 6.0;
        }
    }

    /// The segment index and the position in it (0 to 1) of `x`, which must be inside the range.
    #[inline]
    fn locate(x: f64) -> (usize, f64) {
        let t = (x + f64::from(RANGE)) * INV_STEP;
        let i = (t as usize).min(POINTS - 2);
        (i, t - i as f64)
    }

    /// The curve at `x`; a NaN reads as zero.
    #[inline]
    pub fn eval(&self, x: f32) -> f32 {
        self.value(Self::clean(x)) as f32
    }

    #[inline]
    fn clean(x: f32) -> f64 {
        if x.is_nan() {
            0.0
        } else {
            f64::from(x.clamp(-f32::MAX, f32::MAX))
        }
    }

    #[inline]
    fn value(&self, x: f64) -> f64 {
        let r = f64::from(RANGE);
        if x >= r {
            return f64::from(self.f[POINTS - 1]);
        }
        if x <= -r {
            return f64::from(self.f[0]);
        }
        let (i, fr) = Self::locate(x);
        let a = f64::from(self.f[i]);
        let b = f64::from(self.f[i + 1]);
        a + (b - a) * fr
    }

    /// The first antiderivative anchored at [`ANCHOR`].
    #[inline]
    fn first(&self, x: f64) -> f64 {
        let r = f64::from(RANGE);
        if x >= r {
            return self.f1[POINTS - 1] + f64::from(self.f[POINTS - 1]) * (x - r);
        }
        if x <= -r {
            return self.f1[0] + f64::from(self.f[0]) * (x + r);
        }
        let (i, fr) = Self::locate(x);
        let a = f64::from(self.f[i]);
        let b = f64::from(self.f[i + 1]);
        self.f1[i] + STEP * fr * (a + 0.5 * (b - a) * fr)
    }

    /// The second antiderivative anchored at [`ANCHOR`].
    #[inline]
    fn second(&self, x: f64) -> f64 {
        let r = f64::from(RANGE);
        if x >= r {
            let d = x - r;
            let fe = f64::from(self.f[POINTS - 1]);
            return self.f2[POINTS - 1] + self.f1[POINTS - 1] * d + 0.5 * fe * d * d;
        }
        if x <= -r {
            let d = x + r;
            let fe = f64::from(self.f[0]);
            return self.f2[0] + self.f1[0] * d + 0.5 * fe * d * d;
        }
        let (i, fr) = Self::locate(x);
        let a = f64::from(self.f[i]);
        let b = f64::from(self.f[i + 1]);
        let s = STEP * fr;
        self.f2[i] + self.f1[i] * s + 0.5 * a * s * s + (b - a) * s * s * fr / 6.0
    }

    /// Both antiderivatives at `x`: one lookup.
    #[inline]
    fn both(&self, x: f64) -> (f64, f64) {
        let r = f64::from(RANGE);
        if x >= r || x <= -r {
            return (self.first(x), self.second(x));
        }
        let (i, fr) = Self::locate(x);
        let a = f64::from(self.f[i]);
        let b = f64::from(self.f[i + 1]);
        let s = STEP * fr;
        (
            self.f1[i] + s * (a + 0.5 * (b - a) * fr),
            self.f2[i] + self.f1[i] * s + 0.5 * a * s * s + (b - a) * s * s * fr / 6.0,
        )
    }

    /// The curve's end value when all three of `a`, `b` and `c` lie past the same end of the range
    /// (the curve is flat there, and the divided differences of the antiderivative, which grows as
    /// the square of the distance, would lose their precision).
    #[inline]
    fn past_one_end(&self, a: f64, b: f64, c: f64) -> Option<f64> {
        let r = f64::from(RANGE);
        if a >= r && b >= r && c >= r {
            Some(f64::from(self.f[POINTS - 1]))
        } else if a <= -r && b <= -r && c <= -r {
            Some(f64::from(self.f[0]))
        } else {
            None
        }
    }

    /// The second-order antialiased curve of the input stream `x` (the newest sample), with the
    /// memory `st`: the second divided difference of the second antiderivative over the newest
    /// three samples, times 2, which is the curve averaged over them with a triangular weight.
    /// Inputs closer than a tiny threshold take the limit forms. `hold` says the raw input did not
    /// change over three samples, which returns the curve itself, so a constant input (silence)
    /// gives exactly the curve's value. Three samples past the same end of the table give that
    /// end's value. A NaN input reads as zero.
    ///
    /// The average is centred one sample back, so this path delays the signal by one sample of the
    /// rate it runs at: a whole host sample at the highest rate, an eighth at factor 8.
    #[inline]
    pub fn adaa2(&self, st: &mut Adaa2, x: f32, hold: bool) -> f32 {
        let x0 = Self::clean(x);
        if !st.valid {
            st.x1 = x0;
            st.x2 = x0;
            st.f2_1 = self.second(x0);
            st.d_1 = self.first(x0);
            st.valid = true;
        }
        let f2_0 = self.second(x0);
        let d01 = x0 - st.x1;
        let d0 = if d01.abs() < TOL2 {
            self.first(0.5 * (x0 + st.x1))
        } else {
            (f2_0 - st.f2_1) / d01
        };
        let d02 = x0 - st.x2;
        let y = if hold {
            self.value(x0)
        } else if let Some(end) = self.past_one_end(x0, st.x1, st.x2) {
            end
        } else if d02.abs() < TOL2 {
            let xb = 0.5 * (x0 + st.x2);
            let delta = xb - st.x1;
            if delta.abs() < TOL2 {
                self.value(0.5 * (xb + st.x1))
            } else {
                let (f1b, f2b) = self.both(xb);
                2.0 / delta * (f1b + (st.f2_1 - f2b) / delta)
            }
        } else {
            2.0 * (d0 - st.d_1) / d02
        };
        st.x2 = st.x1;
        st.x1 = x0;
        st.f2_1 = f2_0;
        st.d_1 = d0;
        y as f32
    }

    /// The first-order antialiased curve for a step from `x_prev` to `x`: the mean of the curve
    /// over the step, `(F(x) - F(x_prev)) / (x - x_prev)`. Inputs closer than a tiny threshold use
    /// the curve at their midpoint. A NaN input reads as zero.
    ///
    /// The mean over a step is the curve's value half a step back, so this path delays the signal
    /// by half a sample of the rate it runs at.
    #[inline]
    pub fn adaa1(&self, x: f32, x_prev: f32) -> f32 {
        let x = Self::clean(x);
        let p = Self::clean(x_prev);
        let d = x - p;
        if d.abs() < NEAR_EQUAL {
            self.value(0.5 * (x + p)) as f32
        } else {
            ((self.first(x) - self.first(p)) / d) as f32
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn linear() -> Box<Table> {
        let mut t = Box::new(Table::new());
        t.fill(|x| x);
        t
    }

    #[test]
    fn adaa2_on_a_linear_table_is_the_mean_of_three_samples() {
        let t = linear();
        let mut st = Adaa2::default();
        let xs = [0.3f32, -1.2, 2.5, 4.0, 3.1, -7.7, 0.2];
        let mut got = Vec::new();
        for &x in &xs {
            got.push(t.adaa2(&mut st, x, false));
        }
        // The first two outputs see the seed (the first sample repeated before it).
        for i in 2..xs.len() {
            let want = (xs[i] + xs[i - 1] + xs[i - 2]) / 3.0;
            assert!(
                (got[i] - want).abs() < 1e-4,
                "{i}: {} against {want}",
                got[i]
            );
        }
    }

    #[test]
    fn adaa2_holds_the_curve_value_on_a_constant_input() {
        let mut t = Box::new(Table::new());
        t.fill(|x| x.tanh());
        let mut st = Adaa2::default();
        for _ in 0..8 {
            assert_eq!(t.adaa2(&mut st, 0.4, true), t.eval(0.4));
        }
    }

    #[test]
    fn adaa2_stays_finite_on_non_finite_and_huge_input() {
        let mut t = Box::new(Table::new());
        t.fill(|x| x.tanh());
        let mut st = Adaa2::default();
        for x in [f32::NAN, f32::INFINITY, -f32::INFINITY, 1e30, -1e30, 0.0] {
            assert!(t.adaa2(&mut st, x, false).is_finite());
        }
    }

    #[test]
    fn adaa2_past_one_end_returns_that_ends_value() {
        let mut t = Box::new(Table::new());
        t.fill(|x| x.tanh());
        let (hi, lo) = (t.eval(1e6), t.eval(-1e6));
        for (base, end) in [(1000.0f32, hi), (1e4, hi), (-1000.0, lo), (-1e4, lo)] {
            let mut st = Adaa2::default();
            for k in 0..8 {
                let x = base + 0.37 * k as f32;
                let y = t.adaa2(&mut st, x, false);
                assert_eq!(y, end, "{x}: {y} against {end}");
            }
        }
        // Back inside the range the memory is still right: the mean of the curve over the steps.
        let mut st = Adaa2::default();
        for x in [1000.0f32, 1000.5, 1001.0, 0.0, 0.0, 0.0] {
            let _ = t.adaa2(&mut st, x, false);
        }
        let y = t.adaa2(&mut st, 0.0, false);
        assert!(y.abs() < 1e-3, "{y}");
    }
}
