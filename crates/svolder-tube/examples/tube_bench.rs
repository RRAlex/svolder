// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Costs of the stage on this machine: nanoseconds per stereo sample for each rate and voicing
//! (music-like noise, blocks of 64), the stage's size, the cost of one fill step and of a block of
//! a change (the fill, the search, the calibration and the warm-up spread over blocks), and the
//! glide times.
//!
//! `cargo run --release -p svolder-tube --example tube_bench`

use std::mem::MaybeUninit;
use std::time::Instant;

use svolder_tube::params::{Params, Voicing};
use svolder_tube::presets;
use svolder_tube::stage::{self, Stage};

fn boxed(rate: u32) -> Box<Stage> {
    let mut slot = Box::new(MaybeUninit::<Stage>::uninit());
    assert!(Stage::init(&mut slot, rate));
    // SAFETY: `init` initialised the slot.
    unsafe { Box::from_raw(Box::into_raw(slot) as *mut Stage) }
}

fn noise(n: usize) -> Vec<f32> {
    let mut x = 0x2545_F491u32;
    (0..n)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            (x as f32 / u32::MAX as f32 * 2.0 - 1.0) * 0.3
        })
        .collect()
}

fn settle(st: &mut Stage) {
    let mut z = [0.0f32; 64];
    let mut w = [0.0f32; 64];
    while st.settling() {
        st.process(&mut z, &mut w);
    }
}

fn params(v: Voicing) -> Params {
    let mut p = Params {
        on: true,
        voicing: v,
        knobs: presets::stock(v),
        ..Params::default()
    };
    p.imperfections.noise = 30.0;
    p
}

fn main() {
    println!("stage size: {} bytes", Stage::size());
    let input = noise(48_000);
    let names = ["OTL", "Hybrid", "SET", "PushPull"];
    println!(
        "ns per stereo sample (min of 5 runs of one second of audio at 48000 samples; rate shown):"
    );
    for rate in [44_100u32, 48_000, 96_000, 192_000, 384_000] {
        let mut row = format!("{rate:>7} Hz");
        for (i, v) in [
            Voicing::Otl,
            Voicing::Hybrid,
            Voicing::Set,
            Voicing::PushPull,
        ]
        .into_iter()
        .enumerate()
        {
            let mut st = boxed(rate);
            st.set(&params(v));
            settle(&mut st);
            let mut best = f64::MAX;
            for _ in 0..5 {
                let mut l = input.clone();
                let mut r = input.clone();
                let t = Instant::now();
                for (cl, cr) in l.chunks_mut(64).zip(r.chunks_mut(64)) {
                    st.process(cl, cr);
                }
                best = best.min(t.elapsed().as_secs_f64() * 1e9 / l.len() as f64);
            }
            row += &format!("  {}: {best:6.1}", names[i]);
        }
        println!("{row}");
    }

    // A structural change: the per-block cost while the fill runs, and the block that ends it.
    let rate = 48_000;
    let mut st = boxed(rate);
    st.set(&params(Voicing::Otl));
    settle(&mut st);
    let mut p = params(Voicing::Otl);
    p.knobs.even = 80.0;
    st.set(&p);
    let (mut worst_fill, mut sum, mut blocks) = (0.0f64, 0.0f64, 0);
    while st.settling() {
        let mut l = noise(64);
        let mut r = l.clone();
        let t = Instant::now();
        st.process(&mut l, &mut r);
        let dt = t.elapsed().as_secs_f64();
        worst_fill = worst_fill.max(dt);
        sum += dt;
        blocks += 1;
    }
    println!(
        "structural change at {rate} Hz: {blocks} blocks of 64, mean {:.1} us, worst {:.1} us (the fill, the search, the calibration and the warm-up each take blocks of their own)",
        sum / blocks as f64 * 1e6,
        worst_fill * 1e6
    );
    println!("fill points per ms of audio: {}", stage::FILL_POINTS_PER_MS);
    println!(
        "glide times in ms: fade {}, amount {}, warmth/sag {}, offset {}, load {}, imperfections {}",
        stage::FADE_MS,
        stage::AMOUNT_GLIDE_MS,
        stage::TONE_GLIDE_MS,
        stage::OFFSET_GLIDE_MS,
        stage::LOAD_GLIDE_MS,
        stage::IMPERFECTION_GLIDE_MS
    );
}
