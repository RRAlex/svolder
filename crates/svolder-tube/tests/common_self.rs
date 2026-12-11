// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Self-tests of the shared test helpers. They live in a binary of their own: two of them count
//! allocations, which would not hold in a test binary that installs the counting allocator as its
//! global one.

mod common;

use std::alloc::{GlobalAlloc, Layout};

use common::*;

const RATE: u32 = 48_000;

#[test]
fn a_pure_sine_has_every_harmonic_far_down() {
    let n = coherent_len(RATE, 1000.0, 48_000);
    let h = harmonics(&sine(RATE, 1000.0, -12.0, n), RATE, 1000.0, 10);
    assert!((h[1] + 12.0).abs() < 0.01, "fundamental {}", h[1]);
    for (k, l) in h.iter().enumerate().skip(2) {
        assert!(*l < -120.0, "H{k} = {l}");
    }
}

#[test]
fn a_planted_second_harmonic_is_measured_within_a_tenth_of_a_db() {
    let n = coherent_len(RATE, 1000.0, 48_000);
    let mut s = sine(RATE, 1000.0, -12.0, n);
    for (a, b) in s.iter_mut().zip(sine(RATE, 2000.0, -56.0, n)) {
        *a += b;
    }
    let h = harmonics(&s, RATE, 1000.0, 5);
    assert!((h[2] + 56.0).abs() < 0.1, "H2 = {}", h[2]);
    assert!((h[1] + 12.0).abs() < 0.1, "H1 = {}", h[1]);
}

#[test]
fn folded_dbfs_finds_a_planted_bin_and_ignores_harmonics() {
    let n = coherent_len(RATE, 997.0, 48_000);
    let mut s = sine(RATE, 997.0, -12.0, n);
    // A harmonic does not count as folded.
    for (a, b) in s.iter_mut().zip(sine(RATE, 2991.0, -40.0, n)) {
        *a += b;
    }
    assert!(folded_dbfs(&s, RATE, 997.0, 24) < -120.0);
    // A component off the harmonic grid does.
    for (a, b) in s.iter_mut().zip(sine(RATE, 7500.0, -95.0, n)) {
        *a += b;
    }
    let f = folded_dbfs(&s, RATE, 997.0, 24);
    assert!((f + 95.0).abs() < 0.1, "folded = {f}");
}

#[test]
fn folded_dbfs_sees_a_non_harmonic_bin_at_997_hz() {
    let n = coherent_len(RATE, 997.0, 48_000);
    assert_eq!(n, 48_000);
    let mut s = sine(RATE, 997.0, -12.0, n);
    // 7.5 kHz is not a harmonic of 997 Hz.
    for (a, b) in s.iter_mut().zip(sine(RATE, 7500.0, -95.0, n)) {
        *a += b;
    }
    let f = folded_dbfs(&s, RATE, 997.0, 24);
    assert!((f + 95.0).abs() < 0.1, "folded = {f}");
}

#[test]
#[should_panic(expected = "use 997 Hz")]
fn folded_dbfs_refuses_a_whole_number_of_samples_per_cycle() {
    let n = coherent_len(RATE, 1000.0, 48_000);
    folded_dbfs(&sine(RATE, 1000.0, -12.0, n), RATE, 1000.0, 24);
}

#[test]
fn dc_is_harmonic_zero_and_never_folded() {
    let n = coherent_len(RATE, 997.0, 48_000);
    let mut s = sine(RATE, 997.0, -12.0, n);
    for a in s.iter_mut() {
        *a += 0.01;
    }
    let h = harmonics(&s, RATE, 997.0, 3);
    assert!((h[0] + 40.0).abs() < 0.1, "DC = {}", h[0]);
    assert!(folded_dbfs(&s, RATE, 997.0, 24) < -120.0);
}

#[test]
fn a_harmonic_above_nyquist_reads_the_floor() {
    let n = coherent_len(RATE, 997.0, 48_000);
    let h = harmonics(&sine(RATE, 997.0, -12.0, n), RATE, 997.0, 30);
    // 25 * 997 Hz is past 24 kHz.
    assert_eq!(h[30], FLOOR_DB);
    assert_eq!(h[25], FLOOR_DB);
}

#[test]
fn the_counter_is_per_thread() {
    let a = CountingAlloc::new();
    let before = a.count();
    std::thread::spawn(|| {
        let layout = Layout::from_size_align(64, 8).unwrap();
        unsafe {
            let p = CountingAlloc::new().alloc(layout);
            CountingAlloc::new().dealloc(p, layout);
        }
    })
    .join()
    .unwrap();
    assert_eq!(a.count(), before);
}

#[test]
fn rms_of_a_full_scale_sine_is_minus_three_db() {
    let s = sine(RATE, 1000.0, 0.0, coherent_len(RATE, 1000.0, 48_000));
    assert!((rms_db(&s) + 3.0103).abs() < 0.01);
    assert_eq!(rms_db(&[0.0; 8]), FLOOR_DB);
}

#[test]
fn the_counting_allocator_counts() {
    let a = CountingAlloc::new();
    let layout = Layout::from_size_align(64, 8).unwrap();
    unsafe {
        let p = a.alloc(layout);
        a.dealloc(p, layout);
    }
    assert_eq!(a.count(), 1);
}
