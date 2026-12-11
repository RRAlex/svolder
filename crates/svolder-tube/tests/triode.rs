// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The triode curves: f(0) = 0, f'(0) = 1, bounded, the even control, push-pull and the drive
//! solve, measured with a 997 Hz sine at -12 dBFS.

mod common;

use common::{coherent_len, harmonics, sine};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::sync::OnceLock;
use svolder_tube::curve::{RANGE, Table};
use svolder_tube::oversample::{Oversampler, factor_for};
use svolder_tube::triode::{Fill, MAX_DRIVE, Shape, drive_for_h2, fill, prepare};
use svolder_tube::tubes::{CHOICES, TubeChoice};

thread_local! {
    static ALLOCS: Cell<usize> = const { Cell::new(0) };
}

/// The system allocator, counting the calls of the current thread.
struct Counting;

// SAFETY: every call is passed to the system allocator unchanged.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let _ = ALLOCS.try_with(|c| c.set(c.get() + 1));
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        let _ = ALLOCS.try_with(|c| c.set(c.get() + 1));
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static COUNTING: Counting = Counting;

const HZ: f32 = 997.0;
const LEVEL: f32 = -12.0;
/// The samples the oversampler's filters run before the measured second starts.
const WARM_UP: usize = 4096;

fn all_choices() -> impl Iterator<Item = TubeChoice> {
    CHOICES.iter().flatten().copied()
}

fn table(choice: TubeChoice, shape: &Shape) -> Table {
    let mut t = Table::new();
    fill(&mut t, choice, shape);
    t
}

/// H2 and H3 in dBFS of the reference sine at `drive` read straight through the table (no
/// oversampling: at these levels the higher harmonics are far down).
fn direct_h2_h3(t: &Table, drive: f32) -> (f32, f32) {
    let rate = 48_000;
    let n = coherent_len(rate, HZ, rate as usize);
    let out: Vec<f32> = sine(rate, HZ, LEVEL, n)
        .iter()
        .map(|x| t.eval(x * drive))
        .collect();
    let h = harmonics(&out, rate, HZ, 3);
    (h[2], h[3])
}

/// H2 and H3 in dBFS through the real path: oversampler, first-order antialiased curve, back down.
fn chain_h2_h3(t: &Table, drive: f32, rate: u32) -> (f32, f32) {
    let n = coherent_len(rate, HZ, rate as usize);
    let input = sine(rate, HZ, LEVEL, WARM_UP + n);
    let factor = factor_for(rate);
    let mut os = Oversampler::new(factor, rate);
    let mut up = [0.0f32; 8];
    let mut prev = 0.0f32;
    let mut out = Vec::with_capacity(WARM_UP + n);
    for x in input {
        os.up(x * drive, &mut up);
        for v in up.iter_mut().take(usize::from(factor)) {
            let y = t.adaa1(*v, prev);
            prev = *v;
            *v = y;
        }
        out.push(os.down(&up));
    }
    let h = harmonics(&out[WARM_UP..], rate, HZ, 3);
    (h[2], h[3])
}

/// Every choice at every shape of [`shapes`], filled once for all the tests that sweep them.
fn all_tables() -> &'static [(TubeChoice, Shape, Table)] {
    static TABLES: OnceLock<Vec<(TubeChoice, Shape, Table)>> = OnceLock::new();
    TABLES.get_or_init(|| {
        let mut v = Vec::new();
        for choice in all_choices() {
            for shape in shapes() {
                v.push((choice, shape, table(choice, &shape)));
            }
        }
        v
    })
}

/// The H2 level in dBFS that a voicing's Amount 0 is calibrated to: the OTL's 12AU7 pair and the
/// SET's tubes sit at -40, the other OTL pairs and the push-pull at -56. The Hybrid's calibration
/// level lies at the table's floor, so it has none here.
fn amount_zero_target(voicing: usize, tube: usize) -> Option<f32> {
    match (voicing, tube) {
        (0, 2) | (2, _) => Some(-40.0),
        (0, _) | (3, _) => Some(-56.0),
        _ => None,
    }
}

fn shapes() -> Vec<Shape> {
    let mut v = Vec::new();
    for even in [0.0, 0.3, 0.5, 1.0] {
        for mirror in [0.0f32, 1.0] {
            for bias_offset in [-1.0, 0.0, 1.0] {
                v.push(Shape {
                    even,
                    mirror,
                    bias_offset,
                });
            }
        }
    }
    v
}

#[test]
fn h2_minus_h3_rises_monotonically_with_even() {
    for (voicing, row) in CHOICES.iter().enumerate() {
        for (tube, choice) in row.iter().enumerate() {
            let tables: Vec<Table> = (0..=10)
                .map(|step| {
                    table(
                        *choice,
                        &Shape {
                            even: step as f32 / 10.0,
                            ..Shape::default()
                        },
                    )
                })
                .collect();
            // The fixed drives, and the drive that calibrates the voicing's Amount 0 at the
            // middle of the range.
            let mut drives = vec![0.3f32, 0.6, 1.0];
            if let Some(target) = amount_zero_target(voicing, tube) {
                let d = drive_for_h2(*choice, &Shape::default(), target)
                    .unwrap_or_else(|| panic!("{choice:?}: H2 {target} not reachable at even 0.5"));
                drives.push(d);
            }
            for drive in drives {
                let mut last = f32::NEG_INFINITY;
                for (step, t) in tables.iter().enumerate() {
                    let (h2, h3) = direct_h2_h3(t, drive);
                    let balance = h2 - h3;
                    assert!(
                        balance > last,
                        "{choice:?} drive {drive}: even {} gives H2-H3 {balance:.2}, was {last:.2}",
                        step as f32 / 10.0
                    );
                    last = balance;
                }
            }
        }
    }
}

#[test]
fn push_pull_puts_h2_at_least_20_db_under_h3() {
    for choice in all_choices() {
        for even in [0.0, 0.5, 1.0] {
            let shape = Shape {
                even,
                mirror: 1.0,
                bias_offset: 0.0,
            };
            let t = table(choice, &shape);
            // The cancellation is the table's odd symmetry, the same at every rate.
            let (h2, h3) = chain_h2_h3(&t, 2.0, 48_000);
            assert!(
                h3 > -90.0,
                "{choice:?} even {even}: H3 {h3:.1} too weak to judge"
            );
            assert!(
                h2 <= h3 - 20.0,
                "{choice:?} even {even}: H2 {h2:.1} vs H3 {h3:.1}"
            );
        }
    }
}

#[test]
fn a_single_ended_curve_has_h2_where_push_pull_does_not() {
    for choice in all_choices() {
        let single = table(choice, &Shape::default());
        let pp = table(
            choice,
            &Shape {
                mirror: 1.0,
                ..Shape::default()
            },
        );
        let (h2, _) = direct_h2_h3(&single, 1.0);
        let (h2_pp, _) = direct_h2_h3(&pp, 1.0);
        assert!(h2 > -70.0, "{choice:?}: single-ended H2 {h2:.1}");
        assert!(
            h2_pp < h2 - 40.0,
            "{choice:?}: push-pull H2 {h2_pp:.1} vs {h2:.1}"
        );
        for x in [0.05f32, 0.4, 1.0, 7.0] {
            assert_eq!(pp.eval(x), -pp.eval(-x), "{choice:?} at {x}");
        }
    }
}

#[test]
fn the_curve_is_zero_at_zero_with_unit_slope() {
    for (choice, shape, t) in all_tables() {
        assert!(
            t.eval(0.0).abs() < 1e-5,
            "{choice:?} {shape:?}: f(0) = {}",
            t.eval(0.0)
        );
        let slope = (t.eval(0.01) - t.eval(-0.01)) / 0.02;
        assert!(
            (slope - 1.0).abs() < 0.01,
            "{choice:?} {shape:?}: f'(0) = {slope}"
        );
    }
}

#[test]
fn the_curve_stays_inside_one_for_any_drive() {
    for (choice, shape, t) in all_tables() {
        let mut x = -RANGE;
        while x <= RANGE {
            let y = t.eval(x);
            assert!(y.abs() <= 1.0, "{choice:?} {shape:?}: f({x}) = {y}");
            x += 0.037;
        }
        // Beyond the table, and the +30 dB drive of a full-scale input at the largest drive.
        for x in [
            MAX_DRIVE * 31.6,
            1e6,
            f32::MAX,
            -MAX_DRIVE * 31.6,
            -f32::MAX,
        ] {
            let y = t.eval(x);
            assert!(
                y.is_finite() && y.abs() <= 1.0,
                "{choice:?} {shape:?}: f({x}) = {y}"
            );
        }
    }
}

#[test]
fn the_bias_offset_moves_the_balance_and_zero_is_the_default() {
    for choice in all_choices() {
        let base = table(choice, &Shape::default());
        let zero = table(
            choice,
            &Shape {
                bias_offset: 0.0,
                ..Shape::default()
            },
        );
        assert_eq!(base.eval(0.3), zero.eval(0.3));
        let up = table(
            choice,
            &Shape {
                bias_offset: 1.0,
                ..Shape::default()
            },
        );
        let down = table(
            choice,
            &Shape {
                bias_offset: -1.0,
                ..Shape::default()
            },
        );
        let (h2_base, _) = direct_h2_h3(&base, 0.6);
        let (h2_up, _) = direct_h2_h3(&up, 0.6);
        let (h2_down, _) = direct_h2_h3(&down, 0.6);
        assert!(
            h2_up > h2_base + 0.5,
            "{choice:?}: offset +1 gives H2 {h2_up:.1}, default {h2_base:.1}"
        );
        assert!(
            h2_down < h2_base - 0.5,
            "{choice:?}: offset -1 gives H2 {h2_down:.1}, default {h2_base:.1}"
        );
    }
}

#[test]
fn drive_for_h2_hits_the_calibration_levels_through_the_real_path() {
    let otl_stock = CHOICES[0][0];
    let otl_6080 = CHOICES[0][2];
    for (choice, target) in [(otl_stock, -56.0f32), (otl_6080, -40.0), (otl_6080, -56.0)] {
        let shape = Shape::default();
        let drive = drive_for_h2(choice, &shape, target)
            .unwrap_or_else(|| panic!("{choice:?}: {target} dBFS not reachable"));
        assert!(
            drive > 0.0 && drive < MAX_DRIVE,
            "{choice:?}: drive {drive}"
        );
        let t = table(choice, &shape);
        for rate in [44_100, 48_000] {
            let (h2, _) = chain_h2_h3(&t, drive, rate);
            assert!(
                (h2 - target).abs() < 0.5,
                "{choice:?} at {rate}: asked {target}, got H2 {h2:.2} at drive {drive}"
            );
        }
    }
}

#[test]
fn drive_for_h2_is_pure_and_bounded() {
    for choice in all_choices() {
        let shape = Shape::default();
        let a =
            drive_for_h2(choice, &shape, -50.0).unwrap_or_else(|| panic!("{choice:?}: -50 dBFS"));
        assert_eq!(Some(a), drive_for_h2(choice, &shape, -50.0));
        assert!(a.is_finite() && a > 0.0 && a <= MAX_DRIVE);
        // A louder target needs a larger drive.
        let louder =
            drive_for_h2(choice, &shape, -46.0).unwrap_or_else(|| panic!("{choice:?}: -46 dBFS"));
        assert!(louder > a);
        // A level above any second harmonic the bounded curve can make is not reachable.
        assert_eq!(drive_for_h2(choice, &shape, 0.0), None, "{choice:?}");
    }
}

#[test]
fn drive_for_h2_is_none_where_no_drive_reaches_the_level() {
    // Push-pull has no second harmonic to reach.
    let pp = Shape {
        mirror: 1.0,
        ..Shape::default()
    };
    for choice in CHOICES[3] {
        assert_eq!(drive_for_h2(choice, &pp, -56.0), None, "{choice:?}");
    }
    // The 6922 pair at the least-even end cannot make -56 dBFS of second harmonic.
    let least = Shape {
        even: 0.0,
        ..Shape::default()
    };
    assert_eq!(drive_for_h2(CHOICES[0][1], &least, -56.0), None);
    // A level far under the curve's own floor is reached by a tiny drive, not refused.
    assert!(drive_for_h2(CHOICES[3][0], &Shape::default(), -120.0).is_some());
}

#[test]
fn a_fill_in_steps_gives_the_one_shot_bits() {
    let cases = [
        (CHOICES[0][0], Shape::default()),
        (
            CHOICES[0][2],
            Shape {
                even: 0.8,
                mirror: 0.0,
                bias_offset: -0.4,
            },
        ),
        (
            CHOICES[2][0],
            Shape {
                even: 0.2,
                mirror: 1.0,
                bias_offset: 0.7,
            },
        ),
        (CHOICES[1][0], Shape::default()),
    ];
    for (choice, shape) in cases {
        let whole = table(choice, &shape);
        for max_points in [1usize, 7, 256] {
            let mut t = Table::new();
            let mut f = Fill::new(choice, &shape);
            let mut calls = 0;
            while !f.step(&mut t, max_points) {
                calls += 1;
                // Until the last point the table is not touched.
                assert_eq!(t.eval(0.3), 0.0, "{choice:?} step {max_points}");
            }
            assert_eq!(calls + 1, svolder_tube::curve::POINTS.div_ceil(max_points));
            assert!(f.step(&mut t, max_points), "done stays done");
            let mut x = -RANGE - 0.5;
            while x <= RANGE + 0.5 {
                assert_eq!(
                    t.eval(x).to_bits(),
                    whole.eval(x).to_bits(),
                    "{choice:?} {shape:?} steps of {max_points} at {x}"
                );
                x += 0.0131;
            }
            for x in [0.0f32, 0.1, -3.7, 15.9] {
                assert_eq!(
                    t.adaa1(x, x - 0.3).to_bits(),
                    whole.adaa1(x, x - 0.3).to_bits()
                );
            }
        }
    }
}

#[test]
fn a_fill_does_not_allocate() {
    // The first use of a tube type runs its scans; they do not allocate either.
    let choice = CHOICES[0][0];
    let shape = Shape {
        mirror: 1.0,
        ..Shape::default()
    };
    let mut t = Table::new();
    let before = ALLOCS.with(Cell::get);
    prepare(choice);
    let mut f = Fill::new(choice, &shape);
    while !f.step(&mut t, 100) {}
    fill(&mut t, CHOICES[2][1], &Shape::default());
    assert_eq!(
        ALLOCS.with(Cell::get),
        before,
        "allocations during the fills"
    );
    // The counter works: a box counts.
    let b = Box::new(std::hint::black_box(16u8));
    assert!(ALLOCS.with(Cell::get) > before && *b == 16);
}

/// The figures for the report: per voicing and tube choice, over `even`, H2 and H3 at the drive
/// that makes H2 the voicing's calibration level (push-pull: H3 at drive 2.0). Run with
/// `-- --ignored --nocapture survey`.
#[test]
#[ignore = "prints the calibration survey"]
fn survey() {
    let names = ["OTL", "Hybrid", "SET", "Push-pull"];
    let h2_target = [-56.0f32, -90.0, -40.0, -56.0];
    for (v, row) in CHOICES.iter().enumerate() {
        for (c, choice) in row.iter().enumerate() {
            let target = if v == 0 && c == 2 {
                -40.0
            } else {
                h2_target[v]
            };
            println!("{} {choice:?} (H2 {target})", names[v]);
            for step in 0..=20 {
                let even = step as f32 / 20.0;
                let shape = Shape {
                    even,
                    mirror: if v == 3 { 1.0 } else { 0.0 },
                    bias_offset: 0.0,
                };
                let drive = if v == 3 {
                    Some(2.0)
                } else {
                    drive_for_h2(*choice, &shape, target)
                };
                match drive {
                    Some(d) => {
                        let (h2, h3) = chain_h2_h3(&table(*choice, &shape), d, 48_000);
                        println!(
                            "  even {even:.2}: drive {d:.3} H2 {h2:.1} H3 {h3:.1} H2-H3 {:.1}",
                            h2 - h3
                        );
                    }
                    None => println!("  even {even:.2}: unreachable"),
                }
            }
        }
    }
}

/// The fill and solve costs for the report. Run with `-- --ignored --nocapture timing`.
#[test]
#[ignore = "prints timings"]
fn timing() {
    use std::time::Instant;
    let shape = Shape::default();
    for choice in all_choices() {
        let t0 = Instant::now();
        prepare(choice);
        let cold = t0.elapsed();
        let mut t = Table::new();
        let (mut best_fill, mut best_new, mut best_step, mut best_drive) =
            (f64::MAX, f64::MAX, f64::MAX, f64::MAX);
        for _ in 0..5 {
            let t0 = Instant::now();
            fill(&mut t, choice, &shape);
            best_fill = best_fill.min(t0.elapsed().as_secs_f64());
            let t0 = Instant::now();
            let mut f = Fill::new(choice, &shape);
            best_new = best_new.min(t0.elapsed().as_secs_f64());
            // The dearest of the sixteen steps of 256 points.
            let mut worst = 0.0f64;
            for _ in 0..16 {
                let t0 = Instant::now();
                f.step(&mut t, 256);
                worst = worst.max(t0.elapsed().as_secs_f64());
            }
            best_step = best_step.min(worst);
            let t0 = Instant::now();
            let d = drive_for_h2(choice, &shape, -50.0);
            best_drive = best_drive.min(t0.elapsed().as_secs_f64());
            assert!(d.is_some());
        }
        println!(
            "{choice:?}: scans (first call, this process) {:.2} ms, fill {:.2} ms, new {:.3} ms, dearest step(256) {:.3} ms, drive_for_h2 {:.2} ms",
            cold.as_secs_f64() * 1e3,
            best_fill * 1e3,
            best_new * 1e3,
            best_step * 1e3,
            best_drive * 1e3
        );
    }
}

#[test]
fn drive_for_h2_on_a_filled_table_agrees_with_drive_for_h2() {
    for choice in CHOICES.iter().flatten().copied() {
        let shape = Shape::default();
        let mut table = Table::new();
        fill(&mut table, choice, &shape);
        for target in [-60.0f32, -40.0, -20.0] {
            assert_eq!(
                drive_for_h2(choice, &shape, target),
                svolder_tube::triode::drive_for_h2_on(&table, target),
                "{target} dBFS"
            );
        }
    }
}
