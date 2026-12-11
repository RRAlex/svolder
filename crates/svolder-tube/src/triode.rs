// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The triode stage's curve and operating point.
//!
//! A stage is a fitted triode (the equation of [`crate::tubes::plate_current`], evaluated in
//! `f64`) with a resistive plate load. The load line is `Va = Vb - RL * Ia` with `RL` three times
//! the tube's plate resistance at its nominal point and `Vb` the supply that puts the nominal
//! point on the line. The grid sits at a bias `vq` (the nominal grid voltage moved by [`Shape`]);
//! the curve is the plate voltage as the grid swings around `vq`, turned the right way up and
//! normalised: the input unit is the nominal grid voltage's magnitude, the output is divided by
//! the stage's small-signal gain, so `f(0) = 0` and `f'(0) = 1`. A smooth limiter keeps
//! `|f| < 1` however far the tails run. Where a voicing has an output tube, its curve follows the
//! driver's in the same unit. Both stages have unity gain after the normalisation and do not
//! invert, so their second harmonics add.
//!
//! The curve is built point by point by a [`Fill`], which does a bounded number of points per call
//! and owns its working memory, so a caller can spread a refill over many short calls; [`fill`]
//! runs one to the end.

use crate::curve::{self, Table};
use crate::tubes::{Fit, TubeChoice, TubeType};
use core::sync::atomic::{AtomicU64, Ordering};

/// The curve's operating point and symmetry.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shape {
    /// 0 to 1: how far the grid bias sits toward cut-off, from the bias with the least second
    /// harmonic (0) to near the point where the third harmonic starts to win again (1). More of it
    /// is more second harmonic against third.
    pub even: f32,
    /// How much of the curve's mirror `-f(-x)` is blended in, 0 to 1: 1 (push-pull) cancels the
    /// even harmonics, a half is an output pair that cancels half of them.
    pub mirror: f32,
    /// A raw bias shift on top of `even`, -1 to 1, baked into the curve: +1 moves the grid bias a
    /// quarter of the nominal grid voltage toward cut-off (more second harmonic), -1 the same
    /// distance the other way.
    pub bias_offset: f32,
}

impl Default for Shape {
    fn default() -> Shape {
        Shape {
            even: 0.5,
            mirror: 0.0,
            bias_offset: 0.0,
        }
    }
}

/// The load resistance as a multiple of the tube's plate resistance at its nominal point.
const LOAD_RP_RATIO: f64 = 3.0;
/// The scan for the far end of the `even` range stops here, as a fraction of the nominal bias.
const EVEN_BIAS: f64 = 1.6;
/// The share of the scanned distance (from the bias with the least second harmonic to where the
/// scan stopped) that `even` = 1 reaches. The scan stops where the second harmonic stops rising
/// against the third or where the third changes sign.
const FAR_SHARE: f64 = 0.9;
/// The sine amplitudes, in input units, at which the third harmonic's sign is read.
const SCAN_AMPS: [f64; 2] = [0.07, 0.4];
/// The sine amplitudes at which the bias with the least second harmonic is searched: the range
/// of `even` starts at the largest of them.
const NULL_AMPS: [f64; 3] = [0.07, 0.4, 1.0];
/// The range of biases searched for the least second harmonic, and the coarse step of the search.
const NULL_LOW: f64 = 0.3;
const NULL_HIGH: f64 = 1.3;
const NULL_STEP: f64 = 0.1;
/// The golden-section refinements of that search.
const NULL_REFINE: usize = 12;
/// The grid bias moves by this fraction of the nominal bias for a bias offset of 1.
const OFFSET_SPAN: f64 = 0.25;
/// The grid bias never gets closer to zero than this fraction of the nominal bias.
const MIN_BIAS: f64 = 0.1;
/// The half-step of the numeric slope at the origin, in input units.
const SLOPE_STEP: f64 = 0.02;
/// The spacing of the table's points.
const STEP: f64 = 2.0 * curve::RANGE as f64 / (curve::POINTS - 1) as f64;
/// The half-width of the table's centre interval, where the curve is pinned to zero.
const MID: f64 = 0.5 * STEP;
/// The phases of the sine over which a scan reads its harmonics.
const SCAN_POINTS: usize = 32;
/// A plate voltage step (in volts) under which the Newton solve has converged.
const PLATE_TOL: f64 = 1e-5;

/// The plate current of `fit` in amperes at plate voltage `va` and grid voltage `vg`, with its
/// partial derivatives by `va` and by `vg`: the equation of [`crate::tubes::plate_current`] in
/// `f64`.
fn current(fit: &Fit, va: f64, vg: f64) -> (f64, f64, f64) {
    if va <= 0.0 {
        return (0.0, 0.0, 0.0);
    }
    let (mu, ex) = (f64::from(fit.mu), f64::from(fit.ex));
    let (kg1, kp, kvb) = (f64::from(fit.kg1), f64::from(fit.kp), f64::from(fit.kvb));
    let s2 = kvb + va * va;
    let s = libm::sqrt(s2);
    let x = kp * (1.0 / mu + vg / s);
    // ln(1 + e^x) and its slope, the logistic function.
    let (soft, sig) = if x > 20.0 {
        (x, 1.0)
    } else {
        let e = libm::exp(x);
        (libm::log1p(e), e / (1.0 + e))
    };
    let e1 = va / kp * soft;
    if e1 <= 0.0 {
        return (0.0, 0.0, 0.0);
    }
    let ia = 2.0 * libm::pow(e1, ex) / kg1;
    let k = 2.0 * ex * libm::pow(e1, ex - 1.0) / kg1;
    let d_va = k * (soft / kp - va * va * vg * sig / (s * s2));
    let d_vg = k * va * sig / s;
    if ia.is_finite() && d_va.is_finite() && d_vg.is_finite() {
        (ia, d_va, d_vg)
    } else {
        (0.0, 0.0, 0.0)
    }
}

/// Where the last plate solve ended: the next one starts from it, moved along the solution's
/// slope.
#[derive(Clone, Copy)]
struct Cursor {
    va: f64,
    vg: f64,
    slope: f64,
    valid: bool,
}

impl Cursor {
    const NEW: Cursor = Cursor {
        va: 0.0,
        vg: 0.0,
        slope: 0.0,
        valid: false,
    };
}

/// One normalised stage.
#[derive(Clone, Copy)]
struct Stage {
    fit: Fit,
    rl: f64,
    vb: f64,
    vq: f64,
    scale: f64,
    mid: f64,
    slope: f64,
}

impl Stage {
    /// The stage of `fit` with the grid bias at `frac` times the nominal grid voltage.
    fn at_bias(fit: &Fit, frac: f64) -> Stage {
        let scale = f64::from(-fit.vg_nom);
        let va = f64::from(fit.va_nom);
        let vg = f64::from(fit.vg_nom);
        let ia = current(fit, va, vg).0;
        let dv = 0.01 * va;
        let ia_hi = current(fit, va + dv, vg).0;
        let ia_lo = current(fit, va - dv, vg).0;
        let rp = 2.0 * dv / (ia_hi - ia_lo).max(1e-12);
        let rl = LOAD_RP_RATIO * rp;
        let mut s = Stage {
            fit: *fit,
            rl,
            vb: va + ia * rl,
            vq: -scale * frac.max(MIN_BIAS),
            scale,
            mid: 0.0,
            slope: 1.0,
        };
        let mut cur = Cursor::NEW;
        s.mid = 0.5 * (s.raw(&mut cur, MID) + s.raw(&mut cur, -MID));
        s.slope = (s.raw(&mut cur, SLOPE_STEP) - s.raw(&mut cur, -SLOPE_STEP)) / (2.0 * SLOPE_STEP);
        s
    }

    /// The second and third harmonic components of the curve for a sine of amplitude `amp`: the
    /// second's size and the third's size and sign (the sign of its sine part).
    fn parts(&self, amp: f64) -> (f64, f64, f64) {
        let (mut c2, mut s2, mut s3, mut c3) = (0.0, 0.0, 0.0, 0.0);
        let mut cur = Cursor::NEW;
        for k in 0..SCAN_POINTS {
            let phi = core::f64::consts::TAU * k as f64 / SCAN_POINTS as f64;
            let y = (self.raw(&mut cur, amp * libm::sin(phi)) - self.mid) / self.slope;
            c2 += y * libm::cos(2.0 * phi);
            s2 += y * libm::sin(2.0 * phi);
            c3 += y * libm::cos(3.0 * phi);
            s3 += y * libm::sin(3.0 * phi);
        }
        let k = 1.0 / SCAN_POINTS as f64;
        (
            k * libm::sqrt(c2 * c2 + s2 * s2),
            k * libm::sqrt(c3 * c3 + s3 * s3),
            k * s3,
        )
    }

    /// The bias (as a fraction of the nominal) with the least second harmonic for a sine of
    /// amplitude `amp`, searched between [`NULL_LOW`] and [`NULL_HIGH`]: a coarse scan, then a
    /// golden-section refinement around its least point.
    fn least_h2_bias(fit: &Fit, amp: f64) -> f64 {
        const GOLD: f64 = 0.381_966_011_250_105_1;
        let h2 = |bias: f64| Stage::at_bias(fit, bias).parts(amp).0;
        let steps = ((NULL_HIGH - NULL_LOW) / NULL_STEP + 0.5) as usize;
        let mut best = (f64::INFINITY, 0usize);
        for j in 0..=steps {
            let v = h2(NULL_LOW + j as f64 * NULL_STEP);
            if v < best.0 {
                best = (v, j);
            }
        }
        let centre = NULL_LOW + best.1 as f64 * NULL_STEP;
        let (mut a, mut b) = (
            (centre - NULL_STEP).max(NULL_LOW),
            (centre + NULL_STEP).min(NULL_HIGH),
        );
        let (mut x1, mut x2) = (a + GOLD * (b - a), b - GOLD * (b - a));
        let (mut f1, mut f2) = (h2(x1), h2(x2));
        for _ in 0..NULL_REFINE {
            if f1 < f2 {
                b = x2;
                x2 = x1;
                f2 = f1;
                x1 = a + GOLD * (b - a);
                f1 = h2(x1);
            } else {
                a = x1;
                x1 = x2;
                f1 = f2;
                x2 = b - GOLD * (b - a);
                f2 = h2(x2);
            }
        }
        0.5 * (a + b)
    }

    /// The farthest bias (as a fraction of the nominal, from `from` up to `EVEN_BIAS`) that keeps
    /// the second harmonic rising against the third at the small scan amplitude: the scan stops
    /// where the balance turns back or where the third harmonic changes sign at either amplitude
    /// (the balance would run to infinity there and then fall). The even control is a one-way
    /// balance only inside it.
    fn far_bias(fit: &Fit, from: f64) -> f64 {
        let step = 0.05;
        let mut prev = SCAN_AMPS.map(|a| Stage::at_bias(fit, from).parts(a));
        let first_sign = prev.map(|p| p.2);
        let mut lo = from;
        while lo + step <= EVEN_BIAS {
            let hi = lo + step;
            let st = Stage::at_bias(fit, hi);
            let now = SCAN_AMPS.map(|a| st.parts(a));
            for i in 0..SCAN_AMPS.len() {
                let flipped = now[i].2 * first_sign[i] <= 0.0;
                let fell = i == 0 && now[i].0 * prev[i].1 < prev[i].0 * now[i].1;
                if flipped || fell {
                    return from + FAR_SHARE * (lo - from);
                }
            }
            prev = now;
            lo = hi;
        }
        from + FAR_SHARE * (lo - from)
    }

    /// The plate voltage on the load line for grid voltage `vg`, by a safeguarded Newton solve
    /// from the previous solution (the line meets the tube's curve once: the residual only grows
    /// with `Va`).
    fn plate(&self, cur: &mut Cursor, vg: f64) -> f64 {
        let mut va = if cur.valid {
            (cur.va + cur.slope * (vg - cur.vg)).clamp(0.0, self.vb)
        } else {
            0.5 * self.vb
        };
        let (mut lo, mut hi) = (0.0f64, self.vb);
        let mut slope = 0.0;
        for _ in 0..200 {
            let (ia, d_va, d_vg) = current(&self.fit, va, vg);
            let g = va + self.rl * ia - self.vb;
            let gp = 1.0 + self.rl * d_va;
            slope = -self.rl * d_vg / gp;
            if g > 0.0 {
                hi = va;
            } else {
                lo = va;
            }
            let step = g / gp;
            let newton = va - step;
            if newton >= lo && newton <= hi && step.abs() < PLATE_TOL {
                va = newton;
                break;
            }
            if newton > lo && newton < hi {
                va = newton;
            } else {
                va = 0.5 * (lo + hi);
                if hi - lo < 1e-10 {
                    break;
                }
            }
        }
        *cur = Cursor {
            va,
            vg,
            slope,
            valid: true,
        };
        va
    }

    /// The unnormalised output for input `x`: the plate voltage turned over, in input units.
    fn raw(&self, cur: &mut Cursor, x: f64) -> f64 {
        -self.plate(cur, self.vq + x * self.scale) / self.scale
    }

    /// The normalised, limited curve.
    fn eval(&self, cur: &mut Cursor, x: f64) -> f64 {
        limit((self.raw(cur, x) - self.mid) / self.slope)
    }
}

/// The cached scan results of each tube type: the bias with the least second harmonic and the far
/// end of the `even` range, as the bits of two `f32`. The scans depend on the fit only.
static SCANS: [AtomicU64; 11] = [const { AtomicU64::new(0) }; 11];

/// The bias (as a fraction of the nominal) where the `even` range starts and where it ends, for
/// the tube type `t`; the first call per type runs the scans, later ones read the result.
fn type_scan(t: TubeType) -> (f64, f64) {
    let slot = &SCANS[t as usize];
    let bits = slot.load(Ordering::Relaxed);
    if bits != 0 {
        return (
            f64::from(f32::from_bits((bits >> 32) as u32)),
            f64::from(f32::from_bits(bits as u32)),
        );
    }
    let fit = t.fit();
    let start = NULL_AMPS
        .iter()
        .map(|&a| Stage::least_h2_bias(fit, a))
        .fold(NULL_LOW, f64::max) as f32;
    let far = Stage::far_bias(fit, f64::from(start)) as f32;
    slot.store(
        u64::from(start.to_bits()) << 32 | u64::from(far.to_bits()),
        Ordering::Relaxed,
    );
    (f64::from(start), f64::from(far))
}

/// Runs the per-type scans of the tubes of `choice` now, so that a later [`Fill::new`] or
/// [`drive_for_h2`] of it takes its short, steady time. Each type is scanned once per process.
pub fn prepare(choice: TubeChoice) {
    type_scan(choice.driver);
    if let Some(o) = choice.output {
        type_scan(o);
    }
}

impl Stage {
    fn new(t: TubeType, shape: &Shape) -> Stage {
        let even = f64::from(shape.even.clamp(0.0, 1.0));
        let off = f64::from(shape.bias_offset.clamp(-1.0, 1.0));
        let (start, far) = type_scan(t);
        let frac = start + even * (far - start) + OFFSET_SPAN * off;
        Stage::at_bias(t.fit(), frac)
    }
}

/// A smooth limit with slope 1 at the origin that stays inside (-1, 1) and leaves small values
/// untouched.
pub fn limit(y: f64) -> f64 {
    let y2 = y * y;
    let y4 = y2 * y2;
    y / libm::sqrt(libm::sqrt(libm::sqrt(1.0 + y4 * y4)))
}

/// The two stages' solve cursors for one stream of inputs.
#[derive(Clone, Copy)]
struct Chain {
    driver: Cursor,
    output: Cursor,
}

impl Chain {
    const NEW: Chain = Chain {
        driver: Cursor::NEW,
        output: Cursor::NEW,
    };
}

/// A resumable fill of a [`Table`] with the stage curve of a tube choice: a driver curve, then the
/// output tube's when there is one. [`Fill::step`] computes a bounded number of points per call
/// into a buffer the fill owns (no allocation), and the call that computes the last point copies
/// the finished curve into the table in one go, so the table never holds a half-built curve.
/// Stepping in any sizes gives the same bits as one call to [`fill`].
pub struct Fill {
    driver: Stage,
    output: Option<Stage>,
    mid: f64,
    mirror: f64,
    next: usize,
    chains: [Chain; 2],
    staging: [f32; curve::POINTS],
}

impl Fill {
    /// Starts a fill of `choice` at `shape`. The first fill of a tube type runs that type's scans
    /// (see [`prepare`]); after that this is a few dozen solves.
    pub fn new(choice: TubeChoice, shape: &Shape) -> Fill {
        let driver = Stage::new(choice.driver, shape);
        let output = choice.output.map(|t| Stage::new(t, shape));
        let mut probe = Chain::NEW;
        let mid = 0.5
            * (chain_at(&driver, output.as_ref(), &mut probe, MID)
                + chain_at(&driver, output.as_ref(), &mut probe, -MID));
        Fill {
            driver,
            output,
            mid,
            mirror: f64::from(shape.mirror),
            next: 0,
            chains: [Chain::NEW; 2],
            staging: [0.0; curve::POINTS],
        }
    }

    /// Computes up to `max_points` more points; the call that finishes the curve also copies it
    /// into `table`. Returns true once the table holds the finished curve (and on every later
    /// call). Each point costs about one microsecond.
    pub fn step(&mut self, table: &mut Table, max_points: usize) -> bool {
        let end = self.next.saturating_add(max_points).min(curve::POINTS);
        for i in self.next..end {
            let x = f64::from((i as f64 * STEP - f64::from(curve::RANGE)) as f32);
            let [fwd, rev] = &mut self.chains;
            let at = chain_at(&self.driver, self.output.as_ref(), fwd, x);
            self.staging[i] = if self.mirror > 0.0 {
                let back = chain_at(&self.driver, self.output.as_ref(), rev, -x);
                ((at - self.mid) - 0.5 * self.mirror * ((at - self.mid) + (back - self.mid))) as f32
            } else {
                (at - self.mid) as f32
            };
        }
        self.next = end;
        if self.next < curve::POINTS {
            return false;
        }
        let staging = &self.staging;
        table.fill(|x| {
            let i = ((f64::from(x) + f64::from(curve::RANGE)) / STEP + 0.5) as usize;
            staging[i.min(curve::POINTS - 1)]
        });
        true
    }
}

/// The curve of a choice at `x`: the driver, then the output tube if there is one.
fn chain_at(driver: &Stage, output: Option<&Stage>, c: &mut Chain, x: f64) -> f64 {
    let y = driver.eval(&mut c.driver, x);
    match output {
        Some(o) => o.eval(&mut c.output, y),
        None => y,
    }
}

/// Fills `table` with the stage curve of `choice` at `shape`: a driver curve, then the output
/// tube's when there is one. `f(0) = 0` and `f'(0) = 1`, and `|f| < 1` everywhere: the curve is
/// bounded by the load line and then by a smooth limiter, so it stays inside for any drive. Run
/// at init or on a structural change, never per sample: it is a [`Fill`] run to the end, and a
/// caller that cannot spend the whole time at once steps a [`Fill`] itself.
pub fn fill(table: &mut Table, choice: TubeChoice, shape: &Shape) {
    let mut f = Fill::new(choice, shape);
    f.step(table, curve::POINTS);
}

/// The reference level in full-scale units: a sine at -12 dBFS.
const REFERENCE: f32 = 0.251_188_64;

/// The largest drive [`drive_for_h2`] returns.
pub const MAX_DRIVE: f32 = 64.0;

/// The phases of the Fourier sum over one period of the reference sine.
const SUM_POINTS: usize = 256;

fn db(x: f64) -> f64 {
    20.0 * libm::log10(x.max(1e-30))
}

/// The sine and the second harmonic's cosine and sine at each of the sum's phases: the table a
/// second-harmonic measurement reads (built once, about 20 us).
pub struct H2Phases {
    sin: [f64; SUM_POINTS],
    cos2: [f64; SUM_POINTS],
    sin2: [f64; SUM_POINTS],
}

impl Default for H2Phases {
    fn default() -> H2Phases {
        H2Phases::new()
    }
}

impl H2Phases {
    /// The phases of one period.
    pub fn new() -> H2Phases {
        let mut p = H2Phases {
            sin: [0.0; SUM_POINTS],
            cos2: [0.0; SUM_POINTS],
            sin2: [0.0; SUM_POINTS],
        };
        for k in 0..SUM_POINTS {
            let phi = core::f64::consts::TAU * k as f64 / SUM_POINTS as f64;
            p.sin[k] = libm::sin(phi);
            p.cos2[k] = libm::cos(2.0 * phi);
            p.sin2[k] = libm::sin(2.0 * phi);
        }
        p
    }

    /// The peak amplitude of the second harmonic of the reference sine scaled by `drive`, read
    /// through the curve `eval`: a direct Fourier sum over one period, exact for a static curve.
    pub fn h2(&self, eval: &impl Fn(f32) -> f32, drive: f32) -> f64 {
        let (mut c2, mut s2) = (0.0f64, 0.0f64);
        for k in 0..SUM_POINTS {
            let y = f64::from(eval(drive * REFERENCE * self.sin[k] as f32));
            c2 += y * self.cos2[k];
            s2 += y * self.sin2[k];
        }
        2.0 / SUM_POINTS as f64 * libm::sqrt(c2 * c2 + s2 * s2)
    }

    /// The second harmonic in dB (the peak level against full scale) at `drive`, times `gain`.
    pub fn h2_db(&self, eval: &impl Fn(f32) -> f32, drive: f32, gain: f32) -> f64 {
        db(self.h2(eval, drive) * f64::from(gain))
    }
}

/// A search for the smallest drive at which a second harmonic reaches a level, that can be run in
/// small steps: a geometric walk up from a tiny drive to the first one at or above the target, then
/// 32 bisections inside. [`DriveSearch::step`] does a bounded number of evaluations per call; any
/// split into calls gives the same bits as one call.
pub struct DriveSearch {
    target: f64,
    lo: f32,
    hi: f32,
    /// The bisections done so far, or `None` while still walking.
    bisected: Option<u8>,
    out: Option<Option<f32>>,
}

impl DriveSearch {
    /// A search for the drive at which the second harmonic is `h2_dbfs` (a peak level in dB
    /// against full scale, as the search's evaluation reads it).
    pub fn new(h2_dbfs: f32) -> DriveSearch {
        DriveSearch {
            target: f64::from(h2_dbfs),
            lo: 1e-3,
            hi: 1e-3,
            bisected: None,
            out: None,
        }
    }

    /// Runs up to `evals` evaluations of `h2_db` (the second harmonic in dB at a drive). `None`
    /// while the search is still running; `Some(answer)` once done, on this and every later call:
    /// the drive, or `None` where no drive up to [`MAX_DRIVE`] reaches the target.
    pub fn step(&mut self, evals: usize, h2_db: impl Fn(f32) -> f64) -> Option<Option<f32>> {
        let mut left = evals;
        while self.out.is_none() && left > 0 {
            left -= 1;
            match self.bisected {
                None => {
                    if h2_db(self.hi) < self.target {
                        self.lo = self.hi;
                        self.hi *= 1.1;
                        if self.hi > MAX_DRIVE {
                            self.out = Some(None);
                        }
                    } else {
                        self.bisected = Some(0);
                    }
                }
                Some(k) => {
                    let mid = 0.5 * (self.lo + self.hi);
                    if h2_db(mid) < self.target {
                        self.lo = mid;
                    } else {
                        self.hi = mid;
                    }
                    if k + 1 == 32 {
                        self.out = Some(Some(0.5 * (self.lo + self.hi)));
                    } else {
                        self.bisected = Some(k + 1);
                    }
                }
            }
        }
        self.out
    }
}

/// The drive (a linear gain ahead of the curve) at which a -12 dBFS sine comes out of the curve of
/// `choice` at `shape` with a second harmonic of `h2_dbfs`, or `None` where no drive up to
/// [`MAX_DRIVE`] reaches that level (a push-pull shape has no second harmonic to reach, and some
/// low-even corners are too weak). `h2_dbfs` is an absolute level, the peak of the harmonic in dB
/// against full scale at the curve's output with the tone at -12 dBFS; a row given relative to the
/// fundamental (dBc) is that plus -12. The harmonic is measured on the table itself, without a
/// sample rate, so the answer is the ideal one: aliasing and the antiderivative filter's tiny
/// roll-off are not in it. It takes the smallest drive that reaches the level. Pure: it builds
/// its own table (on the stack) and keeps no state; it is a calibration call, not a per-sample
/// one. It costs one fill (see [`Fill`]) plus a search that is small beside it.
pub fn drive_for_h2(choice: TubeChoice, shape: &Shape, h2_dbfs: f32) -> Option<f32> {
    let mut table = Table::new();
    fill(&mut table, choice, shape);
    drive_for_h2_on(&table, h2_dbfs)
}

/// [`drive_for_h2`] on a table that is already filled (by a [`Fill`] that has finished, or by
/// [`fill`]): the same search without building a second table, so it costs about 0.1 ms. The
/// answer is the one `drive_for_h2` gives for the choice and shape the table was filled with.
pub fn drive_for_h2_on(table: &Table, h2_dbfs: f32) -> Option<f32> {
    drive_for_h2_scaled(table, h2_dbfs, |_| 1.0)
}

/// [`drive_for_h2_on`] where the level is read after a linear gain that depends on the drive
/// (`gain(drive)`: a makeup that levels the output, say): the smallest drive at which the second
/// harmonic times that gain reaches `h2_dbfs`. `gain` must be positive and vary slowly with the
/// drive.
pub fn drive_for_h2_scaled(table: &Table, h2_dbfs: f32, gain: impl Fn(f32) -> f32) -> Option<f32> {
    let phases = H2Phases::new();
    let eval = |x: f32| table.eval(x);
    let mut search = DriveSearch::new(h2_dbfs);
    search
        .step(usize::MAX, |d| phases.h2_db(&eval, d, gain(d)))
        .flatten()
}
