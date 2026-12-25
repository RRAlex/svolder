// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The stage: stereo audio in, stereo audio out, in place.
//!
//! Per channel the chain is: the input offset and the drive (Amount), upsample, the triode curve
//! read through second-order antialiasing (ADAA2) with the supply's [`Mod`] and the channel's
//! mismatch, downsample, makeup and heat, a DC blocker that acts only on the curve's departure
//! from its own odd part (so a clean low square is not tilted), warmth (and on a single-ended
//! voicing the transformer), the offset's inverse, the headphone load. The noise floor is added
//! last. One [`Supply`] serves both channels.
//!
//! The stage keeps two prepared signal paths. A knob that only moves a value (Amount, warmth, sag,
//! the amp's output impedance, the headphone, the offset, the imperfection knobs) glides inside the
//! live path. A change of the curve itself (voicing, tube, even, the raw bias) starts a
//! [`triode::Fill`] that the following blocks advance a few points at a time, then a resumable
//! drive search, then the final calibration, then a warm-up over the recent input, each in blocks
//! of a bounded cost, and crossfades to the new path over [`FADE_MS`]; a newer change while any of
//! it runs restarts it. On and off crossfade the same way against the input, delayed by the
//! path's latency so the two line up: off is the input, that many samples late, bit for bit.
//!
//! Everything is fixed-size and allocation-free; the work is done in blocks of at most [`BLOCK`]
//! samples, so every glide moves in steps of that size or less.

use core::mem::MaybeUninit;
use core::ptr::addr_of_mut;

use crate::curve::{self, Table};
use crate::dc::DcBlocker;
use crate::envelopes::{EnvKnobs, Mod, SAG_BIAS, SAG_DEPTH, Supply};
use crate::imperfect::{Drift, Perturb, Unit};
use crate::load::LoadFilter;
use crate::noise::Floor;
use crate::oversample::{self, MAX_FACTOR, Oversampler};
use crate::params::{Load, Params, Tuning, Voicing};
use crate::tone::{Transformer, Warmth};
use crate::triode::{self, Fill, H2Phases};
use crate::tubes::TubeChoice;
use crate::voicing::{self, BaseSearch, SIN_POINTS};

/// The highest sample rate the stage runs at.
pub const MAX_RATE_HZ: u32 = 384_000;

/// The most samples one step of the stage's work covers. Every glide moves once per step.
pub const BLOCK: usize = 16;

/// The crossfade between two paths, and between the tube and the delayed input, in ms.
pub const FADE_MS: f32 = 20.0;

/// How many curve points a fill computes per millisecond of audio. At 16-sample blocks and 48 kHz
/// that is 12 points a block (each costs two chain evaluations on a push-pull or OTL curve); a
/// whole table takes about 114 ms to refill.
pub const FILL_POINTS_PER_MS: f32 = 36.0;

/// How many evaluations of the drive search run per millisecond of audio (each costs about
/// 2 us): about 110 evaluations, so the search takes about 12 ms of audio.
pub const SEARCH_EVALS_PER_MS: f32 = 9.0;

/// The warm-up of a new path runs this many samples per block of audio, over the backlog of
/// [`PREWARM`] samples (it gains a block's worth on the music at every step).
const WARM_PER_BLOCK: usize = 2;

/// Time constants of the glides, in ms (a one-pole: 95 % of a jump in three times the figure).
/// Amount: its makeup after the curve is delayed by the latency, so it meets the samples driven by
/// the gain it was worked out for.
pub const AMOUNT_GLIDE_MS: f32 = 16.0;
/// Warmth and sag.
pub const TONE_GLIDE_MS: f32 = 40.0;
/// The offset: long against the path's latency, so the compensation after the curve (delayed by
/// the latency) stays in step with the gain before it.
pub const OFFSET_GLIDE_MS: f32 = 25.0;
/// Output impedance and the headphone (rating, resonance, peak), glided in the log domain.
pub const LOAD_GLIDE_MS: f32 = 80.0;
/// Mismatch, drift, grid memory, heat, noise and the tube number's deviations.
pub const IMPERFECTION_GLIDE_MS: f32 = 50.0;

/// The share of the mismatch's bias deviation that is used: the mismatch is mainly a gain
/// difference, and a full bias deviation would move a calibrated second harmonic by several dB.
pub const BIAS_MISMATCH_SHARE: f32 = 0.25;

/// Corner of the DC blocker that takes the curve's offset out, in Hz.
const DC_CORNER_HZ: f32 = 5.0;

/// Samples of the input kept: the longest latency, and the history that warms a path up.
const DELAY_LEN: usize = 256;

/// The history, in host samples, a path is run over (its output discarded) before it carries sound,
/// so the filters hold the music and not silence. Longer than the longest filter.
const PREWARM: usize = 160;

/// The corner, in Hz, of the two one-pole low-passes the curve's odd part goes through: far above
/// the DC blocker's corner (the part that matters is below it), and low enough that what the
/// part's unfiltered evaluation folds is far under the antialiased path's.
const LIN_CORNER_HZ: f32 = 400.0;

/// The length of the per-voice ring of the curve's odd part and of the path's ring of the makeup: a
/// power of two over the longest latency.
const LIN_LEN: usize = 128;

/// The input is held to this before the oversampler; the curve is flat long before it.
const U_LIMIT: f32 = 1e4;

/// The structural settings: what needs a new table and a crossfade.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Key {
    voicing: Voicing,
    tube: u8,
    even: f32,
    bias: f32,
}

impl Key {
    fn of(p: &Params) -> Key {
        Key {
            voicing: p.voicing,
            tube: p.knobs.tube.min(2),
            even: p.knobs.even,
            bias: p.knobs.tuning.bias_offset,
        }
    }
}

/// A value that glides to its target: a one-pole stepped once per block.
#[derive(Clone, Copy)]
struct Smooth {
    cur: f32,
    tgt: f32,
}

impl Smooth {
    const fn at(v: f32) -> Smooth {
        Smooth { cur: v, tgt: v }
    }

    fn moving(&self) -> bool {
        self.cur != self.tgt
    }

    fn set(&mut self, t: f32, snap: bool) {
        self.tgt = t;
        if snap {
            self.cur = t;
        }
    }

    fn step(&mut self, k: f32, eps: f32) -> f32 {
        let d = self.tgt - self.cur;
        if d.abs() <= eps {
            self.cur = self.tgt;
        } else {
            self.cur += k * d;
        }
        self.cur
    }
}

fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

fn db_to_lin(db: f32) -> f32 {
    libm::powf(10.0, db / 20.0)
}

fn flush(x: f32) -> f32 {
    if x.abs() < 1e-20 { 0.0 } else { x }
}

fn san(x: f32) -> f32 {
    if x.is_finite() { x } else { 0.0 }
}

/// One channel of one path.
struct Voice {
    os: Oversampler,
    uprev: f32,
    uprev2: f32,
    adaa: curve::Adaa2,
    /// The antialiasing memory of the limiter a partial-share voicing mixes in.
    adaa_l: curve::Adaa2,
    /// The odd part of the curve at the host rate, kept for [`LIN_LEN`] samples.
    lin: [f32; LIN_LEN],
    lin_pos: usize,
    /// The two one-pole low-passes the odd part goes through before it is kept.
    lin_lp: [f32; 2],
    /// The same two low-passes on the oversampled path's output, so the blocker compares the
    /// two through equal filters.
    wc_lp: [f32; 2],
    dc: DcBlocker,
    warmth: Warmth,
    trans: Transformer,
    load: LoadFilter,
}

impl Voice {
    fn new(rate: u32, factor: u8) -> Voice {
        Voice {
            os: Oversampler::new(factor, rate),
            uprev: 0.0,
            uprev2: 0.0,
            adaa: curve::Adaa2::default(),
            adaa_l: curve::Adaa2::default(),
            lin: [0.0; LIN_LEN],
            lin_pos: 0,
            lin_lp: [0.0; 2],
            wc_lp: [0.0; 2],
            dc: DcBlocker::new(rate, DC_CORNER_HZ),
            warmth: Warmth::new(),
            trans: Transformer::new(rate),
            load: LoadFilter::new(rate),
        }
    }

    /// Forget the signal (not the settings): the oversampler's history is overwritten by the
    /// warm-up that follows.
    fn clear(&mut self, rate: u32) {
        self.uprev = 0.0;
        self.uprev2 = 0.0;
        self.adaa.clear();
        self.adaa_l.clear();
        self.lin = [0.0; LIN_LEN];
        self.lin_lp = [0.0; 2];
        self.wc_lp = [0.0; 2];
        self.dc = DcBlocker::new(rate, DC_CORNER_HZ);
        self.warmth.reset();
        self.trans.reset();
        self.load.reset();
    }
}

/// What a block of samples needs beyond the signal: the ramps of the shared quantities.
struct Block {
    n: usize,
    /// The path's latency in host samples.
    lat: usize,
    /// The coefficient of the odd part's low-passes.
    lin_a: f32,
    inv_n: f32,
    gin: [f32; BLOCK],
    gpost: [f32; BLOCK],
    head: [f32; 2],
    /// Per channel: the start and end of the bias shift (supply and mismatch).
    bias: [[f32; 2]; 2],
    heat: [f32; 2],
    /// Per channel: the start and end of the tube's gain.
    tube: [[f32; 2]; 2],
}

/// One prepared signal path: its curve, its calibration, its glided settings and its two channels.
struct Path {
    table: Table,
    key: Key,
    voicing: Voicing,
    rate: u32,
    base: f32,
    amount: Smooth,
    warmth: Smooth,
    sag: Smooth,
    ln_zout: Smooth,
    ln_rating: Smooth,
    ln_res: Smooth,
    peak: Smooth,
    /// The drive, the makeup and the tube's share at the start and the end of the block.
    drive: [f32; 2],
    makeup: [f32; 2],
    share: [f32; 2],
    /// The makeup of the last [`LIN_LEN`] samples: each sample leaves the oversampler under the
    /// makeup of the drive it went in with.
    past: [f32; LIN_LEN],
    past_pos: usize,
    dirty: bool,
    voices: [Voice; 2],
}

impl Path {
    /// Builds a path in place at `p` (the table alone is 48 KiB).
    ///
    /// # Safety
    /// `p` must point to writable memory for a `Path`.
    unsafe fn build(p: *mut Path, rate: u32, factor: u8, key: Key) {
        unsafe {
            addr_of_mut!((*p).table).write(Table::new());
            addr_of_mut!((*p).key).write(key);
            addr_of_mut!((*p).voicing).write(key.voicing);
            addr_of_mut!((*p).rate).write(rate);
            addr_of_mut!((*p).base).write(1.0);
            let flat = Smooth::at(0.0);
            addr_of_mut!((*p).amount).write(flat);
            addr_of_mut!((*p).warmth).write(flat);
            addr_of_mut!((*p).sag).write(flat);
            addr_of_mut!((*p).ln_zout).write(flat);
            addr_of_mut!((*p).ln_rating).write(flat);
            addr_of_mut!((*p).ln_res).write(flat);
            addr_of_mut!((*p).peak).write(Smooth::at(1.0));
            addr_of_mut!((*p).drive).write([1.0; 2]);
            addr_of_mut!((*p).makeup).write([1.0; 2]);
            addr_of_mut!((*p).share).write([1.0; 2]);
            addr_of_mut!((*p).past).write([1.0; LIN_LEN]);
            addr_of_mut!((*p).past_pos).write(0);
            addr_of_mut!((*p).dirty).write(true);
            let v = addr_of_mut!((*p).voices) as *mut Voice;
            v.write(Voice::new(rate, factor));
            v.add(1).write(Voice::new(rate, factor));
        }
    }

    /// Points the glides at `p`'s settings; with `snap` they jump there instead.
    fn retarget(&mut self, p: &Params, snap: bool) {
        let k = &p.knobs;
        self.amount.set(k.amount_db, snap);
        self.warmth.set(k.warmth, snap);
        self.sag.set(k.sag, snap);
        self.ln_zout.set(libm::logf(k.zout.max(0.01)), snap);
        self.ln_rating
            .set(libm::logf(p.load.rating_ohm.max(1.0)), snap);
        self.ln_res.set(libm::logf(p.load.res_hz.max(1.0)), snap);
        self.peak.set(p.load.peak, snap);
        if snap {
            self.set_warmth();
            self.set_load();
        }
        self.dirty = true;
    }

    fn set_warmth(&mut self) {
        let (pct, rate) = (self.warmth.cur, self.rate);
        for v in &mut self.voices {
            v.warmth.set(pct, rate);
        }
    }

    fn set_load(&mut self) {
        let zout = libm::expf(self.ln_zout.cur);
        let load = Load {
            rating_ohm: libm::expf(self.ln_rating.cur),
            res_hz: libm::expf(self.ln_res.cur),
            peak: self.peak.cur,
        };
        for v in &mut self.voices {
            v.load.set(zout, &load);
        }
    }

    /// The drive and the makeup for the settings as they are now, into `drive[1]` and `makeup[1]`.
    fn compute(&mut self, sine: &[f32; SIN_POINTS], lim: &Table) {
        let c = voicing::consts(self.voicing);
        let rating = libm::expf(self.ln_rating.cur);
        let drive =
            self.base * db_to_lin(self.amount.cur) * voicing::load_drive(self.voicing, rating);
        let s = self.sag.cur * 0.01;
        let head = 1.0 - SAG_DEPTH * s * voicing::REF_MEAN_ABS;
        let bias = if c.balanced {
            0.0
        } else {
            -SAG_BIAS * s * voicing::REF_MEAN_ABS
        };
        let share = voicing::share_at(self.voicing, self.amount.cur);
        let curve = voicing::Curve {
            tube: &self.table,
            lin: lim,
            share,
        };
        let makeup = voicing::level_match(&curve, sine, drive, head, bias, self.warmth.cur);
        self.drive[1] = drive;
        self.makeup[1] = makeup;
        self.share[1] = share;
    }

    /// The drive, the makeup and the share are where they are going, and were before this block.
    fn settle(&mut self) {
        self.drive[0] = self.drive[1];
        self.makeup[0] = self.makeup[1];
        self.share[0] = self.share[1];
        self.past = [self.makeup[1]; LIN_LEN];
    }

    /// The path's own glides, one block of `n` samples.
    fn advance(&mut self, n: usize, rate: f32, sine: &[f32; SIN_POINTS], lim: &Table) {
        self.drive[0] = self.drive[1];
        self.makeup[0] = self.makeup[1];
        self.share[0] = self.share[1];
        let coef = |ms: f32| 1.0 - libm::expf(-(n as f32) / (ms * 1e-3 * rate));
        let mut recompute = self.dirty;
        if self.amount.moving() {
            self.amount.step(coef(AMOUNT_GLIDE_MS), 1e-3);
            recompute = true;
        }
        if self.sag.moving() {
            self.sag.step(coef(TONE_GLIDE_MS), 1e-2);
            recompute = true;
        }
        if self.warmth.moving() {
            self.warmth.step(coef(TONE_GLIDE_MS), 1e-2);
            self.set_warmth();
            recompute = true;
        }
        if self.ln_zout.moving()
            || self.ln_rating.moving()
            || self.ln_res.moving()
            || self.peak.moving()
        {
            let k = coef(LOAD_GLIDE_MS);
            self.ln_zout.step(k, 1e-4);
            self.ln_rating.step(k, 1e-4);
            self.ln_res.step(k, 1e-4);
            self.peak.step(k, 1e-4);
            self.set_load();
            recompute = true;
        }
        if recompute {
            self.compute(sine, lim);
            self.dirty = false;
        }
    }

    /// Both channels over one block; `x` is the stage's input, `out` the path's output, `lim` the
    /// stage's limiter table (read by a partial-share voicing only).
    #[allow(
        clippy::needless_range_loop,
        reason = "the index addresses several buffers and the state in step"
    )]
    fn run(&mut self, b: &Block, x: [&[f32]; 2], out: [&mut [f32]; 2], lim: &Table) {
        let c = voicing::consts(self.voicing);
        let trans_share = if c.transformer {
            self.warmth.cur * 0.01
        } else {
            0.0
        };
        let mixed = c.tube_share < 1.0;
        let [out_l, out_r] = out;
        let table = &self.table;
        let (d0, d1) = (self.drive[0], self.drive[1]);
        let (m0, m1) = (self.makeup[0], self.makeup[1]);
        let (s0, s1) = (self.share[0], self.share[1]);
        let mut makeup = [0.0f32; BLOCK];
        for (i, late) in makeup[..b.n].iter_mut().enumerate() {
            self.past[self.past_pos] = lerp(m0, m1, (i + 1) as f32 * b.inv_n);
            *late = self.past[(self.past_pos + LIN_LEN - b.lat) % LIN_LEN];
            self.past_pos = (self.past_pos + 1) % LIN_LEN;
        }
        for (ch, out) in [(0usize, out_l), (1usize, out_r)] {
            let v = &mut self.voices[ch];
            let fac = usize::from(v.os.factor());
            let mut buf = [0.0f32; MAX_FACTOR];
            let mut ys = [0.0f32; MAX_FACTOR];
            let (mut last_h, mut inv_h) = (f32::NAN, 1.0f32);
            let (mut last_bh, mut fbt, mut fbl) = (f32::NAN, 0.0f32, 0.0f32);
            for i in 0..b.n {
                let t = (i + 1) as f32 * b.inv_n;
                let hd = lerp(b.head[0], b.head[1], t);
                let bias = if c.balanced {
                    0.0
                } else {
                    lerp(b.bias[ch][0], b.bias[ch][1], t)
                };
                let drive = lerp(d0, d1, t) * lerp(b.tube[ch][0], b.tube[ch][1], t);
                let sh = lerp(s0, s1, t);
                let u = (x[ch][i] * b.gin[i] * drive).clamp(-U_LIMIT, U_LIMIT);
                if hd != last_h {
                    inv_h = 1.0 / hd;
                    last_h = hd;
                }
                let bh = bias * inv_h;
                if bh != last_bh {
                    fbt = table.eval(bh);
                    if mixed {
                        fbl = lim.eval(bh);
                    }
                    last_bh = bh;
                }
                let fb = if mixed {
                    voicing::mix(fbl, fbt, sh)
                } else {
                    fbt
                };
                v.os.up(u, &mut buf);
                let mut prev = v.uprev;
                let mut prev2 = v.uprev2;
                for k in 0..fac {
                    let uk = buf[k];
                    let hold = uk == prev && prev == prev2;
                    let xk = (uk + bias) * inv_h;
                    let mut y = table.adaa2(&mut v.adaa, xk, hold);
                    if mixed {
                        let yl = lim.adaa2(&mut v.adaa_l, xk, hold);
                        y = voicing::mix(yl, y, sh);
                    }
                    ys[k] = hd * (y - fb);
                    prev2 = prev;
                    prev = uk;
                }
                v.uprev = prev;
                v.uprev2 = prev2;
                // The curve's odd part at this sample (no bias, no antialiasing: only its slow
                // part reaches the output), kept for the latency of the oversampled path.
                let xo = u * inv_h;
                let odd = if mixed {
                    voicing::mix(lim.eval(xo), table.eval(xo), sh)
                        - voicing::mix(lim.eval(-xo), table.eval(-xo), sh)
                } else {
                    table.eval(xo) - table.eval(-xo)
                };
                let a = b.lin_a;
                v.lin_lp[0] = flush(v.lin_lp[0] + a * (odd - v.lin_lp[0]));
                v.lin_lp[1] = flush(v.lin_lp[1] + a * (v.lin_lp[0] - v.lin_lp[1]));
                v.lin[v.lin_pos] = 0.5 * hd * v.lin_lp[1];
                let g = makeup[i] * lerp(b.heat[0], b.heat[1], t);
                let lin = v.lin[(v.lin_pos + LIN_LEN - b.lat) % (LIN_LEN)] * g;
                v.lin_pos = (v.lin_pos + 1) % LIN_LEN;
                // The gains come before the DC blocker, so what it remembers of the curve's
                // offset is in output units. The blocker sees the curve's departure from its odd
                // part (both seen through the same two poles), and the output removes the part
                // of that it blocks: the odd part passes untouched, so a low square is not
                // tilted and the response is flat against the bypass.
                let wc = v.os.down(&ys[..fac]) * g;
                v.wc_lp[0] = flush(v.wc_lp[0] + a * (wc - v.wc_lp[0]));
                v.wc_lp[1] = flush(v.wc_lp[1] + a * (v.wc_lp[0] - v.wc_lp[1]));
                let dx = v.wc_lp[1] - lin;
                let mut w = wc - dx + v.dc.process(dx);
                w = v.warmth.process(w);
                if trans_share > 0.0 {
                    let tw = v.trans.process(w);
                    w += trans_share * (tw - w);
                }
                // The offset's inverse comes after the colour that follows the recording's level.
                out[i] = v.load.process(w * b.gpost[i]);
            }
        }
    }
}

/// Where a structural change stands: each phase takes its own blocks, so no block carries more
/// than one slice of the calibration.
// The stage never allocates, so the fill (16 KiB of staging) cannot be boxed; the enum lives inside
// the stage at the size of its largest variant.
#[allow(clippy::large_enum_variant)]
enum Phase {
    /// The curve is being computed into the other path's table.
    Fill(Fill),
    /// The base drive is being searched on the finished table.
    Search(BaseSearch),
    /// The drive is found: the final calibration of the path and the start of its warm-up.
    Finish,
}

/// A change of the curve in progress, for the path that is not live.
struct Job {
    key: Key,
    phase: Phase,
}

/// The weights of the three sources (the two paths and the delayed input) and the crossfade that
/// moves them.
#[derive(Clone, Copy)]
struct Fade {
    w: [f32; 3],
    from: [f32; 3],
    to: [f32; 3],
    pos: f32,
    step: f32,
}

const DRY: [f32; 3] = [0.0, 0.0, 1.0];

impl Fade {
    fn new(rate: f32) -> Fade {
        Fade {
            w: DRY,
            from: DRY,
            to: DRY,
            pos: 1.0,
            step: 1.0 / (FADE_MS * 1e-3 * rate),
        }
    }

    fn begin(&mut self, to: [f32; 3]) {
        if self.to != to {
            self.from = self.w;
            self.to = to;
            self.pos = 0.0;
        }
    }

    fn idle_dry(&self) -> bool {
        self.pos >= 1.0 && self.to == DRY && self.w == DRY
    }

    /// Whether path `p` carries sound now or will.
    fn active(&self, p: usize) -> bool {
        self.w[p] > 0.0 || self.to[p] > 0.0
    }

    /// Moves the weights on by `n` samples.
    fn advance(&mut self, n: usize) {
        if self.pos >= 1.0 {
            self.w = self.to;
            return;
        }
        self.pos = (self.pos + n as f32 * self.step).min(1.0);
        let c = if self.pos >= 1.0 {
            1.0
        } else {
            0.5 - 0.5 * libm::cosf(core::f32::consts::PI * self.pos)
        };
        for k in 0..3 {
            self.w[k] = if self.pos >= 1.0 {
                self.to[k]
            } else {
                lerp(self.from[k], self.to[k], c)
            };
        }
    }
}

fn onehot(p: usize) -> [f32; 3] {
    let mut w = [0.0; 3];
    w[p] = 1.0;
    w
}

/// The tube stage. Fixed size; it never allocates.
pub struct Stage {
    rate: u32,
    rate_f: f32,
    latency: u32,
    lin_a: f32,
    factor: u8,
    want: Params,
    have_set: bool,
    on: bool,
    paths: [Path; 2],
    cur: usize,
    job: Option<Job>,
    /// The path being warmed up on the recent input, and how far (in samples consumed) it has got.
    goal: Option<usize>,
    warm_pos: u64,
    /// The samples consumed so far.
    ticks: u64,
    fade: Fade,
    warm: [bool; 2],
    supply: Supply,
    mod_prev: Mod,
    heat_prev: f32,
    drift: [Drift; 2],
    unit: [Perturb; 2],
    floor: Floor,
    number: u32,
    mismatch: f32,
    drift_pct: f32,
    offset: Smooth,
    noise: Smooth,
    grid: Smooth,
    heat: Smooth,
    tube_gain: [Smooth; 2],
    tube_bias: [Smooth; 2],
    gin_prev: f32,
    dry: [[f32; DELAY_LEN]; 2],
    pos: usize,
    pg: [f32; DELAY_LEN],
    sine: [f32; SIN_POINTS],
    phases: H2Phases,
    /// The limiter a partial-share voicing mixes in.
    lim: Table,
}

impl Stage {
    /// Builds a stage in `slot` for `rate_hz`; `false` (and `slot` untouched) at 0 or above
    /// [`MAX_RATE_HZ`]. The curves of every tube choice are prepared here (a cold type costs a few
    /// milliseconds once per process) and the default voicing's table is filled whole: this is
    /// the instantiate-time work, never done in a run.
    pub fn init(slot: &mut MaybeUninit<Stage>, rate_hz: u32) -> bool {
        if rate_hz == 0 || rate_hz > MAX_RATE_HZ {
            return false;
        }
        // SAFETY: `slot` is writable memory for a `Stage`, and `build` initialises every field.
        unsafe { Stage::build(slot.as_mut_ptr(), rate_hz) };
        true
    }

    /// # Safety
    /// `p` must point to writable memory for a `Stage`.
    unsafe fn build(p: *mut Stage, rate: u32) {
        for row in &crate::tubes::CHOICES {
            for ch in row {
                triode::prepare(*ch);
            }
        }
        let want = Params::default();
        let key = Key::of(&want);
        let rate_f = rate as f32;
        let factor = oversample::factor_for(rate);
        // SAFETY: each field is written exactly once, the large ones in place.
        unsafe {
            let paths = addr_of_mut!((*p).paths) as *mut Path;
            Path::build(paths, rate, factor, key);
            Path::build(paths.add(1), rate, factor, key);
            addr_of_mut!((*p).rate).write(rate);
            addr_of_mut!((*p).rate_f).write(rate_f);
            addr_of_mut!((*p).latency).write(latency_for(rate));
            addr_of_mut!((*p).lin_a)
                .write(1.0 - libm::expf(-core::f32::consts::TAU * LIN_CORNER_HZ / rate_f));
            addr_of_mut!((*p).factor).write(factor);
            addr_of_mut!((*p).want).write(want);
            addr_of_mut!((*p).have_set).write(false);
            addr_of_mut!((*p).on).write(false);
            addr_of_mut!((*p).cur).write(0);
            addr_of_mut!((*p).job).write(None);
            addr_of_mut!((*p).goal).write(None);
            addr_of_mut!((*p).warm_pos).write(0);
            addr_of_mut!((*p).ticks).write(0);
            addr_of_mut!((*p).fade).write(Fade::new(rate_f));
            addr_of_mut!((*p).warm).write([false; 2]);
            addr_of_mut!((*p).supply).write(Supply::new(rate));
            addr_of_mut!((*p).mod_prev).write(REST);
            addr_of_mut!((*p).heat_prev).write(1.0);
            addr_of_mut!((*p).drift).write([
                Drift::new(want.knobs.number, 0),
                Drift::new(want.knobs.number, 1),
            ]);
            addr_of_mut!((*p).unit).write([
                Unit::new(want.knobs.number, 0),
                Unit::new(want.knobs.number, 1),
            ]);
            addr_of_mut!((*p).floor).write(Floor::new(want.knobs.number, rate));
            addr_of_mut!((*p).number).write(want.knobs.number);
            addr_of_mut!((*p).mismatch).write(want.imperfections.mismatch);
            addr_of_mut!((*p).drift_pct).write(want.imperfections.drift);
            addr_of_mut!((*p).offset).write(Smooth::at(want.offset_db));
            addr_of_mut!((*p).noise).write(Smooth::at(want.imperfections.noise));
            addr_of_mut!((*p).grid).write(Smooth::at(want.imperfections.grid));
            addr_of_mut!((*p).heat).write(Smooth::at(want.imperfections.heat));
            addr_of_mut!((*p).tube_gain).write([Smooth::at(1.0); 2]);
            addr_of_mut!((*p).tube_bias).write([Smooth::at(0.0); 2]);
            addr_of_mut!((*p).gin_prev).write(db_to_lin(want.offset_db));
            addr_of_mut!((*p).dry).write([[0.0; DELAY_LEN]; 2]);
            addr_of_mut!((*p).pos).write(0);
            addr_of_mut!((*p).pg).write([1.0; DELAY_LEN]);
            addr_of_mut!((*p).sine).write(voicing::sine_table());
            addr_of_mut!((*p).phases).write(H2Phases::new());
            addr_of_mut!((*p).lim).write(Table::new());
        }
        // SAFETY: every field is initialised now.
        let s = unsafe { &mut *p };
        let (v, t) = (key.voicing, key.tube);
        voicing::fill_limit(&mut s.lim);
        triode::fill(
            &mut s.paths[0].table,
            voicing::choice(v, t),
            &voicing::shape(v, t, key.even, key.bias),
        );
        let curve = voicing::Curve {
            tube: &s.paths[0].table,
            lin: &s.lim,
            share: voicing::share_at(v, 0.0),
        };
        s.paths[0].base = voicing::base_drive(&curve, v, t);
        s.paths[0].retarget(&want, true);
        let sine = s.sine;
        s.paths[0].compute(&sine, &s.lim);
        s.paths[0].settle();
        s.paths[0].dirty = false;
    }

    /// Takes new settings (the plugin calls this at the top of every run; unchanged settings cost
    /// a comparison). Continuous knobs glide; a structural change starts a fill that later blocks
    /// advance.
    pub fn set(&mut self, p: &Params) {
        let mut p = Params::from_ports(&p.to_ports());
        // The drive never sits under the chain's own level: an offset below 0 dB reads as 0.
        p.offset_db = p.offset_db.max(0.0);
        if self.have_set && p == self.want {
            return;
        }
        self.have_set = true;
        self.want = p;
        self.retarget_globals(&p);
        let key = Key::of(&p);
        let other = 1 - self.cur;
        if key == self.paths[self.cur].key {
            self.job = None;
            if self.goal == Some(other) {
                self.goal = None;
            }
            self.paths[self.cur].retarget(&p, false);
        } else if self.goal == Some(other) && self.paths[other].key == key {
            // The path that is warming up is the one wanted: only its knobs move.
            self.paths[other].retarget(&p, false);
        } else if self.job.as_ref().map(|j| j.key) != Some(key) {
            if self.goal == Some(other) {
                self.goal = None;
            }
            self.job = Some(Job {
                key,
                phase: Phase::Fill(Fill::new(
                    voicing::choice(key.voicing, key.tube),
                    &voicing::shape(key.voicing, key.tube, key.even, key.bias),
                )),
            });
        }
        self.on = p.on;
        if !p.on {
            self.fade.begin(DRY);
            if let Some(g) = self.goal.take() {
                // A path that was warming up has its curve and calibration: it becomes the live
                // one.
                self.cur = g;
                self.warm[g] = false;
            }
        } else if key == self.paths[self.cur].key {
            if self.warm[self.cur] {
                self.fade.begin(onehot(self.cur));
            } else if self.goal.is_none() {
                self.start_warm(self.cur);
            }
        }
    }

    fn retarget_globals(&mut self, p: &Params) {
        self.offset.set(p.offset_db, false);
        self.noise.set(p.imperfections.noise, false);
        self.grid.set(p.imperfections.grid, false);
        self.heat.set(p.imperfections.heat, false);
        self.mismatch = p.imperfections.mismatch;
        self.drift_pct = p.imperfections.drift;
        if p.knobs.number != self.number {
            self.number = p.knobs.number;
            self.unit = [Unit::new(self.number, 0), Unit::new(self.number, 1)];
            self.drift = [Drift::new(self.number, 0), Drift::new(self.number, 1)];
            self.floor = Floor::new(self.number, self.rate);
        }
    }

    /// Whether a fill, a calibration, a warm-up or a crossfade is still under way: a quiet stage
    /// has the settings it was given.
    pub fn settling(&self) -> bool {
        self.job.is_some() || self.goal.is_some() || self.fade.pos < 1.0
    }

    /// Processes both channels in place. Off, the samples come out as they went in, `latency`
    /// samples late. A sub-block with a non-finite input sample comes out as zeros, and the first
    /// one in a call clears the stage's signal state ([`Stage::clear_signal`]; the tables and
    /// their calibration stay), so nothing of it is left in a filter or an envelope.
    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let n = l.len().min(r.len());
        let mut at = 0;
        let mut cleared = false;
        while at < n {
            let len = (n - at).min(BLOCK);
            if l[at..at + len]
                .iter()
                .chain(&r[at..at + len])
                .any(|s| !s.is_finite())
            {
                if !cleared {
                    self.clear_signal();
                    cleared = true;
                }
                l[at..at + len].fill(0.0);
                r[at..at + len].fill(0.0);
                at += len;
                continue;
            }
            let mut xl = [0.0f32; BLOCK];
            let mut xr = [0.0f32; BLOCK];
            for i in 0..len {
                xl[i] = san(l[at + i]);
                xr[i] = san(r[at + i]);
            }
            let mut ol = [0.0f32; BLOCK];
            let mut or = [0.0f32; BLOCK];
            self.block(&xl[..len], &xr[..len], &mut ol[..len], &mut or[..len]);
            l[at..at + len].copy_from_slice(&ol[..len]);
            r[at..at + len].copy_from_slice(&or[..len]);
            at += len;
        }
    }

    /// Advances a pending structural change by this block's share: the fill, then the drive
    /// search, then the final calibration (which also starts the warm-up of the new path).
    fn service_job(&mut self, n: usize) {
        let other = 1 - self.cur;
        if self.job.is_none() || self.fade.active(other) {
            return;
        }
        let ms = n as f32 * 1000.0 / self.rate_f;
        let Some(job) = self.job.as_mut() else { return };
        let key = job.key;
        let path = &mut self.paths[other];
        match &mut job.phase {
            Phase::Fill(fill) => {
                let points = ((FILL_POINTS_PER_MS * ms) as usize).max(4);
                if fill.step(&mut path.table, points) {
                    job.phase = Phase::Search(BaseSearch::new(key.voicing, key.tube));
                }
            }
            Phase::Search(search) => {
                let evals = ((SEARCH_EVALS_PER_MS * ms) as usize).max(1);
                let curve = voicing::Curve {
                    tube: &path.table,
                    lin: &self.lim,
                    share: voicing::share_at(key.voicing, 0.0),
                };
                if let Some(base) = search.step(evals, &curve, &self.sine, &self.phases) {
                    path.base = base;
                    job.phase = Phase::Finish;
                }
            }
            Phase::Finish => {
                path.key = key;
                path.voicing = key.voicing;
                path.retarget(&self.want, true);
                path.compute(&self.sine, &self.lim);
                path.settle();
                path.dirty = false;
                self.job = None;
                self.warm[other] = false;
                if self.on {
                    self.start_warm(other);
                } else {
                    self.cur = other;
                }
            }
        }
    }

    /// Begins warming path `p` up over the last [`PREWARM`] input samples.
    fn start_warm(&mut self, p: usize) {
        let rate = self.rate;
        for v in &mut self.paths[p].voices {
            v.clear(rate);
        }
        self.paths[p].settle();
        self.goal = Some(p);
        self.warm_pos = self.ticks.saturating_sub(PREWARM as u64);
    }

    /// Runs the warming path over a share of the input it has not seen, discarding the output, so
    /// its filters hold the music it joins. When it has caught up with the block about to run it
    /// takes over (a new path becomes the live one) and the crossfade to it starts.
    fn warm_step(&mut self, n: usize) {
        let Some(p) = self.goal else { return };
        let todo = (self.ticks - self.warm_pos).min((WARM_PER_BLOCK * n) as u64) as usize;
        let g = self.gin_prev;
        let tube = |c: usize| [self.tube_gain[c].cur; 2];
        let bias =
            |c: usize| [self.mod_prev.bias_shift + self.tube_bias[c].cur * BIAS_MISMATCH_SHARE; 2];
        let mut blk = Block {
            n: BLOCK,
            lat: self.latency as usize,
            lin_a: self.lin_a,
            inv_n: 1.0 / BLOCK as f32,
            gin: [g; BLOCK],
            gpost: [1.0 / g; BLOCK],
            head: [self.mod_prev.headroom; 2],
            bias: [bias(0), bias(1)],
            heat: [self.heat_prev; 2],
            tube: [tube(0), tube(1)],
        };
        let mut done = 0;
        while done < todo {
            let m = (todo - done).min(BLOCK);
            let mut xl = [0.0f32; BLOCK];
            let mut xr = [0.0f32; BLOCK];
            for i in 0..m {
                let at = ((self.warm_pos + (done + i) as u64) % DELAY_LEN as u64) as usize;
                xl[i] = self.dry[0][at];
                xr[i] = self.dry[1][at];
            }
            blk.n = m;
            blk.inv_n = 1.0 / m as f32;
            let mut ol = [0.0f32; BLOCK];
            let mut or = [0.0f32; BLOCK];
            self.paths[p].run(
                &blk,
                [&xl[..m], &xr[..m]],
                [&mut ol[..m], &mut or[..m]],
                &self.lim,
            );
            done += m;
        }
        self.warm_pos += todo as u64;
        if self.warm_pos >= self.ticks {
            self.goal = None;
            self.warm[p] = true;
            self.cur = p;
            if self.on {
                self.fade.begin(onehot(p));
            }
        }
    }

    #[allow(
        clippy::needless_range_loop,
        reason = "the index addresses several buffers in step"
    )]
    fn block(&mut self, xl: &[f32], xr: &[f32], ol: &mut [f32], or: &mut [f32]) {
        let n = xl.len();
        let nf = n as f32;
        let rate_f = self.rate_f;
        let coef = move |ms: f32| 1.0 - libm::expf(-nf / (ms * 1e-3 * rate_f));
        self.service_job(n);
        self.warm_step(n);

        // The offset: the gain ahead of the curve, and its inverse after it, one latency later.
        let g0 = self.gin_prev;
        let g1 = if self.offset.moving() {
            let k = coef(OFFSET_GLIDE_MS);
            db_to_lin(self.offset.step(k, 1e-3))
        } else {
            g0
        };
        self.gin_prev = g1;
        let mut gin = [0.0f32; BLOCK];
        let mut gpost = [0.0f32; BLOCK];
        let lat = self.latency as usize;
        for i in 0..n {
            gin[i] = lerp(g0, g1, (i + 1) as f32 / nf);
            self.pg[(self.pos + i) % DELAY_LEN] = 1.0 / gin[i];
        }

        let idle = self.fade.idle_dry();

        // The input, delayed by the latency: the off path.
        let mut dl = [0.0f32; BLOCK];
        let mut dr = [0.0f32; BLOCK];
        for i in 0..n {
            let at = (self.pos + i) % DELAY_LEN;
            self.dry[0][at] = xl[i];
            self.dry[1][at] = xr[i];
            let back = (at + DELAY_LEN - lat) % DELAY_LEN;
            dl[i] = self.dry[0][back];
            dr[i] = self.dry[1][back];
            gpost[i] = self.pg[back];
        }
        self.pos = (self.pos + n) % DELAY_LEN;
        self.ticks += n as u64;

        if idle {
            ol.copy_from_slice(&dl[..n]);
            or.copy_from_slice(&dr[..n]);
            return;
        }

        // The supply listens to the recording's level: the input before the offset's gain.
        let mut rl = [0.0f32; BLOCK];
        let mut rr = [0.0f32; BLOCK];
        for i in 0..n {
            rl[i] = xl[i] * gin[i];
            rr[i] = xr[i] * gin[i];
        }
        let k = coef(IMPERFECTION_GLIDE_MS);
        let live = &self.paths[self.cur];
        let own = voicing::consts(live.voicing);
        let t = self.want.knobs.tuning;
        let or_default = |v: f32, d: f32| if v > 0.0 { v } else { d };
        let env = EnvKnobs {
            sag: live.sag.cur,
            grid: self.grid.step(k, 1e-2),
            heat: self.heat.step(k, 1e-2),
            tuning: Tuning {
                sag_att_ms: or_default(t.sag_att_ms, own.sag_att_ms),
                sag_rel_ms: or_default(t.sag_rel_ms, own.sag_rel_ms),
                grid_ms: or_default(t.grid_ms, own.grid_ms),
                heat_s: or_default(t.heat_s, own.heat_s),
                bias_offset: t.bias_offset,
            },
        };
        let m1 = self.supply.block(&rl[..n], &rr[..n], &env);
        let m0 = self.mod_prev;
        self.mod_prev = m1;
        let h1 = db_to_lin(m1.gain_db);
        let h0 = self.heat_prev;
        self.heat_prev = h1;

        let dt = nf / self.rate_f;
        let (mm, dp) = (self.mismatch * 0.01, self.drift_pct * 0.01);
        let mut tube = [[0.0f32; 2]; 2];
        let mut bias = [[0.0f32; 2]; 2];
        for c in 0..2 {
            let drift_db = self.drift[c].step(dt);
            let gain = (1.0 + self.unit[c].gain * mm) * db_to_lin(drift_db * dp);
            tube[c][0] = self.tube_gain[c].cur;
            self.tube_gain[c].set(gain, false);
            tube[c][1] = self.tube_gain[c].step(k, 1e-5);
            self.tube_bias[c].set(self.unit[c].bias * mm, false);
            let b0 = m0.bias_shift + self.tube_bias[c].cur * BIAS_MISMATCH_SHARE;
            let b1 = m1.bias_shift + self.tube_bias[c].step(k, 1e-5) * BIAS_MISMATCH_SHARE;
            bias[c] = [b0, b1];
        }
        let blk = Block {
            n,
            lat,
            lin_a: self.lin_a,
            inv_n: 1.0 / nf,
            gin,
            gpost,
            head: [m0.headroom, m1.headroom],
            bias,
            heat: [h0, h1],
            tube,
        };

        let w0 = self.fade.w;
        let active = [self.fade.active(0), self.fade.active(1)];
        let mut wet = [[[0.0f32; BLOCK]; 2]; 2];
        for p in 0..2 {
            if !active[p] {
                continue;
            }
            self.paths[p].advance(n, rate_f, &self.sine, &self.lim);
            let [wl, wr] = &mut wet[p];
            self.paths[p].run(&blk, [xl, xr], [&mut wl[..n], &mut wr[..n]], &self.lim);
        }
        self.fade.advance(n);
        let w1 = self.fade.w;
        let noise = self.noise.step(k, 1e-2);

        for i in 0..n {
            let t = (i + 1) as f32 / nf;
            let wd = lerp(w0[2], w1[2], t);
            let (mut yl, mut yr) = (wd * dl[i], wd * dr[i]);
            for p in 0..2 {
                if active[p] {
                    let wp = lerp(w0[p], w1[p], t);
                    yl += wp * wet[p][0][i];
                    yr += wp * wet[p][1][i];
                }
            }
            if noise > 0.0 {
                let (mut nl, mut nr) = (0.0, 0.0);
                self.floor.add(noise, &mut nl, &mut nr);
                yl += (1.0 - wd) * nl;
                yr += (1.0 - wd) * nr;
            }
            ol[i] = yl;
            or[i] = yr;
        }
        if self.fade.idle_dry() {
            // Back to the input untouched: the exact samples, and the supply at rest for the next
            // time on.
            ol.copy_from_slice(&dl[..n]);
            or.copy_from_slice(&dr[..n]);
            self.supply = Supply::new(self.rate);
            self.mod_prev = REST;
            self.heat_prev = 1.0;
            self.warm = [false; 2];
        } else {
            for p in 0..2 {
                if !self.fade.active(p) {
                    self.warm[p] = false;
                }
            }
        }
    }

    /// Back to the state `init` leaves: every filter, delay line and envelope cleared, the noise
    /// back at the start of its sequence, the default voicing's curve in place. A host calls this
    /// (through the plugin's `activate`) before a run that continues no earlier audio. It refills
    /// one table whole and searches a drive in one go, so it belongs to activation, not to a run
    /// (a run clears with [`Stage::clear_signal`]).
    pub fn reset(&mut self) {
        let rate = self.rate;
        // SAFETY: `self` is a valid, initialised `Stage`, and no field has a destructor.
        unsafe { Stage::build(self as *mut Stage, rate) };
    }

    /// Forgets the signal and keeps the curves: every voice with its oversampler, antialiasing
    /// memory, DC blocker and filters, the supply, the drift, the noise generator and the delay
    /// lines are cleared, and the glides snap to their targets. Both tables, their calibration and
    /// a structural change under way stay as they are, so it costs far less than [`Stage::reset`]
    /// and is safe in a run (the stage calls it, at most once per call of [`Stage::process`], when
    /// a non-finite sample arrives).
    pub fn clear_signal(&mut self) {
        let (rate, factor) = (self.rate, self.factor);
        for p in &mut self.paths {
            for v in &mut p.voices {
                *v = Voice::new(rate, factor);
            }
        }
        let want = self.want;
        self.supply = Supply::new(rate);
        self.mod_prev = REST;
        self.heat_prev = 1.0;
        self.drift = [Drift::new(self.number, 0), Drift::new(self.number, 1)];
        self.floor = Floor::new(self.number, rate);
        self.offset.set(want.offset_db, true);
        self.noise.set(want.imperfections.noise, true);
        self.grid.set(want.imperfections.grid, true);
        self.heat.set(want.imperfections.heat, true);
        self.tube_gain = [Smooth::at(1.0); 2];
        self.tube_bias = [Smooth::at(0.0); 2];
        self.gin_prev = db_to_lin(self.offset.cur);
        self.dry = [[0.0; DELAY_LEN]; 2];
        self.pg = [1.0 / self.gin_prev; DELAY_LEN];
        self.pos = 0;
        self.ticks = 0;
        self.warm_pos = 0;
        let sine = self.sine;
        let mut snapped = [false; 2];
        snapped[self.cur] = true;
        if let Some(g) = self.goal {
            snapped[g] = true;
        }
        for (p, path) in self.paths.iter_mut().enumerate() {
            if snapped[p] {
                path.retarget(&want, true);
                path.compute(&sine, &self.lim);
                path.settle();
                path.dirty = false;
            }
        }
        // A cleared path holds silence, which is what its history would be.
        self.warm = [self.fade.active(0), self.fade.active(1)];
    }

    /// The latency in host samples: the same figure for the tube on and off.
    pub fn latency(&self) -> u32 {
        self.latency
    }

    /// The size of a stage in bytes.
    pub const fn size() -> usize {
        core::mem::size_of::<Stage>()
    }

    /// The tubes of the live path, for tests that want to know what is playing.
    #[doc(hidden)]
    pub fn live_choice(&self) -> TubeChoice {
        voicing::choice(
            self.paths[self.cur].key.voicing,
            self.paths[self.cur].key.tube,
        )
    }
}

const REST: Mod = Mod {
    headroom: 1.0,
    bias_shift: 0.0,
    gain_db: 0.0,
};

/// The latency in host samples of a stage built for `rate_hz`, without building one: the delay of
/// the oversampler's path at the factor this rate runs at, plus one sample at factor 1, where the
/// second-order antialiased curve's one-sample delay is a whole host sample; 0 at rate 0 or above
/// [`MAX_RATE_HZ`]. At the other factors the curve's delay is a fraction of a host sample (an
/// eighth at factor 8, a half at factor 2) that is not counted.
pub fn latency_for(rate_hz: u32) -> u32 {
    if rate_hz == 0 || rate_hz > MAX_RATE_HZ {
        return 0;
    }
    let factor = oversample::factor_for(rate_hz);
    oversample::latency(factor, rate_hz) + u32::from(factor == 1)
}
