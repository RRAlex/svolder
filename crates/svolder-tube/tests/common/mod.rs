// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

#![allow(clippy::field_reassign_with_default, clippy::needless_range_loop)]

//! Helpers shared by the integration tests: test signals and spectrum measurements.
//!
//! Levels are in dBFS as the peak of a sine (a full-scale sine reads 0 dBFS). Spectra are taken
//! over the whole signal without a window, so the signal must be coherent: `f0 * n / rate` a whole
//! number of cycles (see [`coherent_len`]). Then every harmonic of `f0` sits exactly on a bin and
//! nothing leaks into its neighbours.
#![allow(dead_code)]

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

use realfft::RealFftPlanner;

/// The level reported for a bin with no energy.
pub const FLOOR_DB: f32 = -300.0;

/// The smallest length of at least `min_n` samples that holds a whole number of `f0_hz` cycles at
/// `rate`.
pub fn coherent_len(rate: u32, f0_hz: f32, min_n: usize) -> usize {
    let mut n = min_n.max(1);
    loop {
        let cycles = f64::from(f0_hz) * n as f64 / f64::from(rate);
        if (cycles - cycles.round()).abs() < 1e-6 {
            return n;
        }
        n += 1;
    }
}

/// `n` samples of a sine at `hz` and `dbfs` peak, computed in double precision.
pub fn sine(rate: u32, hz: f32, dbfs: f32, n: usize) -> Vec<f32> {
    let amp = 10f64.powf(f64::from(dbfs) / 20.0);
    let w = 2.0 * std::f64::consts::PI * f64::from(hz) / f64::from(rate);
    (0..n)
        .map(|i| (amp * (w * i as f64).sin()) as f32)
        .collect()
}

/// `n` samples of white noise between `-amp` and `amp`, the same for the same `seed`.
pub fn noise(n: usize, seed: u32, amp: f32) -> Vec<f32> {
    let mut x = seed | 1;
    (0..n)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            (x as f32 / u32::MAX as f32 * 2.0 - 1.0) * amp
        })
        .collect()
}

/// The peak level in dBFS of each FFT bin of `sig` (bin 0 is DC and is not doubled).
fn bin_levels(sig: &[f32]) -> Vec<f32> {
    let n = sig.len();
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(n);
    let mut input = sig.to_vec();
    let mut spectrum = fft.make_output_vec();
    fft.process(&mut input, &mut spectrum)
        .expect("fft length matches");
    spectrum
        .iter()
        .enumerate()
        .map(|(k, c)| {
            let scale = if k == 0 || 2 * k == n { 1.0 } else { 2.0 };
            let mag = scale * c.norm() / n as f32;
            if mag > 0.0 {
                (20.0 * mag.log10()).max(FLOOR_DB)
            } else {
                FLOOR_DB
            }
        })
        .collect()
}

/// The bin of `f0` in a signal of length `n`; panics if `sig` is not coherent for it.
fn f0_bin(n: usize, rate: u32, f0_hz: f32) -> usize {
    let bin = f64::from(f0_hz) * n as f64 / f64::from(rate);
    assert!(
        (bin - bin.round()).abs() < 1e-6,
        "signal of {n} samples is not coherent for {f0_hz} Hz at {rate}"
    );
    bin.round() as usize
}

/// The levels in dBFS of DC and the harmonics of `f0_hz` up to harmonic `upto`: element 0 is DC,
/// element `h` is harmonic `h` (element 1 the fundamental). A harmonic above Nyquist reads
/// [`FLOOR_DB`].
pub fn harmonics(sig: &[f32], rate: u32, f0_hz: f32, upto: usize) -> Vec<f32> {
    let levels = bin_levels(sig);
    let b0 = f0_bin(sig.len(), rate, f0_hz);
    (0..=upto)
        .map(|h| levels.get(h * b0).copied().unwrap_or(FLOOR_DB))
        .collect()
}

/// The level in dBFS of the largest bin that is neither DC nor one of the first `upto` harmonics
/// of `f0_hz`: the loudest folded (aliased) component.
///
/// `upto` must reach Nyquist (`rate / 2 / f0_hz`): an in-band harmonic above `upto` counts as
/// folded. `rate / f0_hz` must not be a whole number (use 997 Hz, not 1 kHz, at 48 kHz): then a
/// signal periodic in `rate / f0_hz` samples puts every alias on a harmonic bin and the measure
/// is blind, so this panics.
pub fn folded_dbfs(sig: &[f32], rate: u32, f0_hz: f32, upto: usize) -> f32 {
    let ratio = f64::from(rate) / f64::from(f0_hz);
    assert!(
        (ratio - ratio.round()).abs() > 1e-6,
        "rate / f0 = {ratio} is a whole number: every alias lands on a harmonic bin; use 997 Hz"
    );
    let levels = bin_levels(sig);
    let b0 = f0_bin(sig.len(), rate, f0_hz);
    levels
        .iter()
        .enumerate()
        .skip(1)
        .filter(|(k, _)| !(k % b0 == 0 && k / b0 <= upto))
        .map(|(_, l)| *l)
        .fold(FLOOR_DB, f32::max)
}

/// The RMS level of `sig` in dBFS (a full-scale sine reads -3.01).
pub fn rms_db(sig: &[f32]) -> f32 {
    let sum: f64 = sig.iter().map(|x| f64::from(*x) * f64::from(*x)).sum();
    let rms = (sum / sig.len().max(1) as f64).sqrt();
    if rms > 0.0 {
        (20.0 * rms.log10()) as f32
    } else {
        FLOOR_DB
    }
}

/// A global allocator that counts allocations, for proving a code path allocates nothing:
/// `#[global_allocator] static A: CountingAlloc = CountingAlloc::new();`, then compare
/// [`CountingAlloc::count`] before and after.
///
/// The count is per thread, so tests running in parallel do not disturb each other.
pub struct CountingAlloc;

thread_local! {
    static COUNT: Cell<usize> = const { Cell::new(0) };
}

fn bump() {
    // `try_with` so an allocation during thread teardown does not panic.
    let _ = COUNT.try_with(|c| c.set(c.get() + 1));
}

impl CountingAlloc {
    /// A counter.
    pub const fn new() -> CountingAlloc {
        CountingAlloc
    }

    /// The number of allocations (and reallocations) the calling thread has made so far.
    pub fn count(&self) -> usize {
        COUNT.with(Cell::get)
    }
}

unsafe impl GlobalAlloc for CountingAlloc {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        bump();
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        bump();
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

// --- driving the stage ---------------------------------------------------------------------

use std::mem::MaybeUninit;

use svolder_tube::params::Params;
use svolder_tube::stage::Stage;

/// A stage for `rate` on the heap (it is too big for a test thread's stack to build twice).
pub fn boxed_stage(rate: u32) -> Box<Stage> {
    let mut slot = Box::new(MaybeUninit::<Stage>::uninit());
    assert!(Stage::init(&mut slot, rate), "rate {rate} refused");
    // SAFETY: `init` initialised the slot.
    unsafe { Box::from_raw(Box::into_raw(slot) as *mut Stage) }
}

/// Runs `l` and `r` through the stage in blocks of `block` samples, as a host quantum would.
pub fn run_blocks(st: &mut Stage, l: &mut [f32], r: &mut [f32], block: usize) {
    let n = l.len();
    let mut at = 0;
    while at < n {
        let end = (at + block).min(n);
        st.process(&mut l[at..end], &mut r[at..end]);
        at = end;
    }
}

/// Both channels fed the same `input`; returns the two outputs.
pub fn run_stereo(st: &mut Stage, input: &[f32], block: usize) -> (Vec<f32>, Vec<f32>) {
    let mut l = input.to_vec();
    let mut r = input.to_vec();
    run_blocks(st, &mut l, &mut r, block);
    (l, r)
}

/// Sets `p` and runs silence until no fill or crossfade is under way.
pub fn apply(st: &mut Stage, p: &Params, rate: u32) {
    st.set(p);
    let mut z = vec![0.0f32; 64];
    let mut w = vec![0.0f32; 64];
    let mut guard = 0;
    while st.settling() {
        z.fill(0.0);
        w.fill(0.0);
        st.process(&mut z, &mut w);
        guard += 1;
        assert!(guard < (rate as usize), "the stage never settled");
    }
}

/// The settings of voicing `v` at its stock knobs with the tube on, `tube` chosen and `amount_db`.
pub fn params(v: svolder_tube::params::Voicing, tube: u8, amount_db: f32) -> Params {
    let mut p = Params::default();
    p.on = true;
    p.voicing = v;
    p.knobs = svolder_tube::presets::stock(v);
    p.knobs.tube = tube;
    p.knobs.amount_db = amount_db;
    p
}

/// What a stage made of one continuous sine: the last `n` samples of both channels and of the
/// input.
pub struct Tone {
    pub l: Vec<f32>,
    pub r: Vec<f32>,
    pub x: Vec<f32>,
}

/// Applies `p` to a fresh stage at `rate`, feeds it a sine of `hz` at `dbfs` for `lead` samples
/// and then `n` more, in blocks of 64, and returns those `n`. `n` must be coherent for `hz`.
pub fn tone(rate: u32, p: &Params, hz: f32, dbfs: f32, lead: usize, n: usize) -> Tone {
    let mut st = boxed_stage(rate);
    apply(&mut st, p, rate);
    let all = sine(rate, hz, dbfs, lead + n);
    let (l, r) = run_stereo(&mut st, &all, 64);
    Tone {
        l: l[lead..].to_vec(),
        r: r[lead..].to_vec(),
        x: all[lead..].to_vec(),
    }
}

/// Like [`folded_dbfs`], counting only components below `max_hz`.
pub fn folded_below(sig: &[f32], rate: u32, f0_hz: f32, upto: usize, max_hz: f32) -> f32 {
    let ratio = f64::from(rate) / f64::from(f0_hz);
    assert!(
        (ratio - ratio.round()).abs() > 1e-6,
        "use a tone that does not divide the rate"
    );
    let levels = bin_levels(sig);
    let b0 = f0_bin(sig.len(), rate, f0_hz);
    let hz_per_bin = f64::from(rate) / sig.len() as f64;
    levels
        .iter()
        .enumerate()
        .skip(1)
        .filter(|(k, _)| {
            !(k % b0 == 0 && k / b0 <= upto) && (*k as f64 * hz_per_bin) < f64::from(max_hz)
        })
        .map(|(_, l)| *l)
        .fold(FLOOR_DB, f32::max)
}

/// The RMS of both channels together, in dB.
pub fn stereo_rms_db(l: &[f32], r: &[f32]) -> f32 {
    let sum: f64 = l
        .iter()
        .chain(r)
        .map(|x| f64::from(*x) * f64::from(*x))
        .sum();
    (10.0 * (sum / (l.len() + r.len()) as f64).log10()) as f32
}
