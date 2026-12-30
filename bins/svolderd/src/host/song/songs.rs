// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The two test songs, written for the fake host and for nothing else: [`club`] and [`broken`].
//! Keys are a piano's (60 is the middle C), steps are sixteenths.

use super::score::{Score, Voice, Writer};
use super::voices::Drum;

/// A soft chord that swells.
const PAD: Voice = Voice {
    attack: 0.7,
    release: 0.9,
    decay: 0.0,
    bright: [2.6, 3.4],
    wide: 0.0035,
    duck: 0.55,
};

/// The same, so slow that no change of chord stands out.
const DRIFT: Voice = Voice {
    attack: 2.4,
    release: 2.4,
    ..PAD
};

/// A chord that is there at once, for a drop.
const WALL: Voice = Voice {
    attack: 0.006,
    release: 0.05,
    decay: 0.7,
    bright: [6.4, 5.2],
    wide: 0.006,
    duck: 0.75,
};

const BASS: Voice = Voice {
    attack: 0.03,
    release: 0.03,
    decay: 2.0,
    bright: [3.2, 1.6],
    wide: 0.0,
    duck: 0.85,
};

/// The bottom alone.
const SUB: Voice = Voice {
    attack: 0.01,
    release: 0.05,
    decay: 0.0,
    bright: [0.4, 0.4],
    wide: 0.0,
    duck: 0.85,
};

const PLUCK: Voice = Voice {
    attack: 0.003,
    release: 0.04,
    decay: 7.0,
    bright: [5.0, 1.5],
    wide: 0.002,
    duck: 0.2,
};

const LEAD: Voice = Voice {
    attack: 0.004,
    release: 0.04,
    decay: 1.6,
    bright: [6.6, 5.0],
    wide: 0.005,
    duck: 0.25,
};

/// A round tone for the slow melodies.
const BELL: Voice = Voice {
    attack: 0.05,
    release: 0.3,
    decay: 1.1,
    bright: [2.2, 0.6],
    wide: 0.0015,
    duck: 0.0,
};

/// The room behind the quiet parts.
const AIR: Voice = Voice {
    attack: 1.5,
    release: 1.5,
    decay: 0.0,
    bright: [2.0, 2.0],
    wide: 0.0,
    duck: 0.0,
};

/// A noise that climbs.
const RISER: Voice = Voice {
    attack: 0.2,
    release: 0.01,
    decay: 0.0,
    bright: [0.6, 5.0],
    wide: 0.0,
    duck: 0.0,
};

/// A tone that climbs.
const CLIMB: Voice = Voice {
    attack: 1.0,
    release: 0.01,
    decay: 0.0,
    bright: [2.5, 6.0],
    wide: 0.004,
    duck: 0.0,
};

/// The chords of `club`, by their lowest note: F# minor, D, B minor, E and A.
const FS: [i32; 4] = [54, 61, 66, 69];
const D: [i32; 4] = [50, 57, 66, 69];
const BM: [i32; 4] = [47, 59, 66, 74];
const E: [i32; 4] = [52, 59, 64, 68];
const A: [i32; 4] = [57, 61, 64, 73];

/// `chord` held from `bar` for `steps`, its notes spread from left to right.
fn chord(w: &mut Writer, bar: u32, steps: f64, chord: [i32; 4], voice: &Voice, gain: f32) {
    for (key, pan) in chord.into_iter().zip([-0.55, 0.6, -0.7, 0.45]) {
        w.tone((bar, 0.0), steps, key, voice, (gain, pan));
    }
}

/// A tune of `(step, key)` in `bar`, each note held until the next, and its echo three sixteenths later on
/// the other side.
fn tune(w: &mut Writer, bar: u32, notes: &[(u32, i32)], voice: &Voice, gain: f32, pan: f32) {
    for (i, &(step, key)) in notes.iter().enumerate() {
        let until = notes.get(i + 1).map_or(16, |next| next.0);
        let steps = f64::from(until - step);
        let step = f64::from(step);
        w.tone((bar, step), steps, key, voice, (gain, pan));
        w.tone((bar, step + 3.0), steps, key, voice, (gain * 0.35, -pan));
    }
}

/// The room and a low tone that breathes with the beat, from `bar` for `bars`: what is left when the drums are
/// gone. The room fades under the bar after them.
fn room(w: &mut Writer, bar: u32, bars: u32) {
    for (bright, share) in [(0.5, 0.5), (1.6, 1.0), (2.8, 0.8), (4.2, 0.6)] {
        let air = Voice {
            bright: [bright; 2],
            ..AIR
        };
        w.noise(
            (bar, 0.0),
            f64::from(bars * 16 + 14),
            &air,
            (0.03 * share, 0.0),
        );
    }
    w.breath(bar, bars, 0.02);
}

/// `club`: 124 BPM, 100 bars (3 min 14 s), F# minor. It opens quiet, the beat comes in piece by piece, a groove, a
/// hush, a build of 8 bars, a beat of nothing and a drop of 16; then a break with no kick, a build of 12 and a
/// second drop, louder and with another figure, and an end.
pub(super) fn club() -> Score {
    let mut w = Writer::new(124);

    // Quiet: chords that swell, the room, and a few notes of the tune to come.
    let intro = w.part("intro", 8);
    room(&mut w, intro, 8);
    for (i, notes) in [FS, D, BM, E].into_iter().enumerate() {
        chord(&mut w, intro + 2 * i as u32, 34.0, notes, &PAD, 0.035);
    }
    for (bar, notes) in [(4, [(0, 73), (6, 76)]), (6, [(0, 71), (6, 68)])] {
        tune(&mut w, intro + bar, &notes, &BELL, 0.05, 0.3);
    }

    // Piece by piece: the kick, hats, the bass, the clap.
    let enter = w.part("intro", 8);
    for bar in 0..8 {
        let at = enter + bar;
        w.level = 0.3 + 0.035 * bar as f32;
        kicks(&mut w, at, 0.8);
        if bar >= 2 {
            offbeats(&mut w, at, 0.35);
        }
        if bar >= 4 {
            bass(&mut w, at, [30, 30, 38, 28][bar as usize % 4], 0.35);
        }
        if bar >= 6 {
            backbeat(&mut w, at, 0.5);
        }
        chord(
            &mut w,
            at,
            16.5,
            [FS, FS, D, E][bar as usize % 4],
            &PAD,
            0.045,
        );
        if bar % 2 == 0 {
            w.drum(at, 0.0, Drum::Crash, 0.4, 0.0);
        }
    }

    // The groove: the whole kit, and a run of plucks that climbs three octaves over four bars.
    let groove = w.part("groove", 12);
    w.level = 0.56;
    for bar in 0..12 {
        let at = groove + bar;
        let notes = [FS, FS, D, E][bar as usize % 4];
        kicks(&mut w, at, 0.8);
        offbeats(&mut w, at, 0.42);
        sixteenths(&mut w, at, 0.2);
        backbeat(&mut w, at, 0.62);
        bass(&mut w, at, [30, 30, 38, 28][bar as usize % 4], 0.38);
        chord(&mut w, at, 16.5, notes, &PAD, 0.035);
        climb(&mut w, at, bar % 4, notes, 0.12);
        if bar % 4 == 0 {
            w.drum(at, 0.0, Drum::Crash, 0.6, 0.0);
        }
    }

    // A hush: the drums are gone.
    let hush = w.part("break", 4);
    w.level = 1.0;
    w.drum(hush, 0.0, Drum::Boom, 0.2, 0.0);
    room(&mut w, hush, 4);
    chord(&mut w, hush, 76.0, BM, &DRIFT, 0.022);

    let build = w.part("build", 8);
    rise(&mut w, build, 8, 1.0);

    let drop = w.part("drop", 16);
    w.level = 1.0;
    for bar in 0..16 {
        let at = drop + bar;
        let turn = bar as usize % 4;
        let notes = [FS, D, BM, E][turn];
        kicks(&mut w, at, 1.0);
        backbeat(&mut w, at, 0.8);
        offbeats(&mut w, at, 0.6);
        sixteenths(&mut w, at, 0.3);
        bass(&mut w, at, [30, 38, 35, 28][turn], 0.42);
        chord(&mut w, at, 15.5, notes, &WALL, 0.1);
        let figure: [&[(u32, i32)]; 4] = [
            &[(0, 73), (3, 76), (6, 78), (10, 73), (12, 71)],
            &[(0, 69), (3, 71), (6, 73), (8, 76), (11, 73), (14, 71)],
            &[(0, 73), (3, 76), (6, 78), (10, 81), (12, 78)],
            &[(0, 76), (3, 73), (6, 71), (8, 68), (11, 71), (14, 73)],
        ];
        tune(&mut w, at, figure[turn], &LEAD, 0.17, 0.25);
        if bar % 4 == 0 {
            land(&mut w, at, if bar == 0 { 0.9 } else { 0.6 });
        }
        if bar % 8 == 7 {
            fill(&mut w, at, 0.8);
        }
    }

    // The break: nearly nothing, then chords and a melody that climbs, no kick.
    let rest = w.part("break", 12);
    w.drum(rest, 0.0, Drum::Boom, 0.35, 0.0);
    room(&mut w, rest, 12);
    chord(&mut w, rest, 80.0, D, &DRIFT, 0.018);
    for (i, (notes, gain)) in [(E, 0.024), (FS, 0.032), (A, 0.038), (E, 0.044)]
        .into_iter()
        .enumerate()
    {
        chord(&mut w, rest + 4 + 2 * i as u32, 36.0, notes, &DRIFT, gain);
    }
    let melody: [&[(u32, i32)]; 7] = [
        &[(0, 71), (10, 66)],
        &[(0, 73), (6, 76), (12, 78)],
        &[(0, 76)],
        &[(0, 78), (8, 81)],
        &[(0, 80), (10, 76)],
        &[(0, 81), (6, 85), (12, 88)],
        &[(0, 83)],
    ];
    for (bar, notes) in melody.into_iter().enumerate() {
        tune(
            &mut w,
            rest + 5 + bar as u32,
            notes,
            &BELL,
            0.055 + 0.004 * bar as f32,
            0.35,
        );
    }

    let build = w.part("build", 12);
    rise(&mut w, build, 12, 0.25);

    // The second drop: the bass runs, a second voice answers the first, rides on top.
    let drop = w.part("drop", 16);
    w.level = 1.12;
    for bar in 0..16 {
        let at = drop + bar;
        let turn = bar as usize % 4;
        let notes = [FS, D, BM, E][turn];
        kicks(&mut w, at, 1.0);
        if bar % 2 == 1 {
            w.drum(at, 14.0, Drum::Kick, 0.8, 0.0);
        }
        backbeat(&mut w, at, 0.85);
        offbeats(&mut w, at, 0.7);
        sixteenths(&mut w, at, 0.42);
        for step in (0..16).filter(|step| step % 4 != 0) {
            let key = [30, 38, 35, 28][turn] + if step % 4 == 3 { 12 } else { 0 };
            w.tone((at, f64::from(step)), 0.95, key, &BASS, (0.36, 0.0));
        }
        chord(&mut w, at, 15.5, notes, &WALL, 0.11);
        let call: &[(u32, i32)] = [
            &[(2, 85), (4, 81), (7, 78)],
            &[(2, 81), (4, 78), (7, 76)],
            &[(2, 83), (4, 78), (7, 74)],
            &[(2, 80), (4, 76), (7, 71)],
        ][turn];
        let answer: &[(u32, i32)] = [
            &[(10, 66), (12, 69), (14, 73)],
            &[(10, 62), (12, 66), (14, 69)],
            &[(10, 59), (12, 62), (14, 66)],
            &[(10, 64), (12, 68), (14, 71)],
        ][turn];
        tune(&mut w, at, call, &LEAD, 0.17, -0.5);
        tune(&mut w, at, answer, &LEAD, 0.17, 0.5);
        if bar % 4 == 0 {
            land(&mut w, at, if bar == 0 { 1.0 } else { 0.6 });
        }
        if bar % 8 == 7 {
            fill(&mut w, at, 1.0);
        }
    }

    // The end: one chord, the room, and it is gone.
    let end = w.part("end", 4);
    w.level = 1.0;
    land(&mut w, end, 0.5);
    chord(&mut w, end, 40.0, FS, &PAD, 0.05);
    tune(&mut w, end, &[(0, 78), (6, 73), (12, 66)], &BELL, 0.08, 0.3);
    room(&mut w, end, 3);
    w.finish()
}

/// Four kicks.
fn kicks(w: &mut Writer, bar: u32, gain: f32) {
    for step in [0.0, 4.0, 8.0, 12.0] {
        w.drum(bar, step, Drum::Kick, gain, 0.0);
    }
}

/// The snare and the clap on two and four.
fn backbeat(w: &mut Writer, bar: u32, gain: f32) {
    for step in [4.0, 12.0] {
        w.drum(bar, step, Drum::Snare, gain, 0.0);
        w.drum(bar, step, Drum::Clap, gain * 0.7, 0.15);
    }
}

/// The open hat between the kicks, now on the left, now on the right.
fn offbeats(w: &mut Writer, bar: u32, gain: f32) {
    for (step, pan) in [(2.0, -0.6), (6.0, 0.6), (10.0, -0.6), (14.0, 0.6)] {
        w.drum(bar, step, Drum::OpenHat, gain, pan);
    }
}

/// Closed hats on every sixteenth that has no other, louder and softer in turn, across the room.
fn sixteenths(w: &mut Writer, bar: u32, gain: f32) {
    for step in (0..16).filter(|step| step % 4 != 2) {
        let accent = [1.0, 0.5, 0.0, 0.75][step % 4];
        let pan = [0.7, -0.3, 0.0, -0.75][step % 4];
        w.drum(bar, step as f64, Drum::Hat, gain * accent, pan);
    }
}

/// The bass between the kicks.
fn bass(w: &mut Writer, bar: u32, key: i32, gain: f32) {
    for step in [2.0, 6.0, 10.0, 14.0] {
        w.tone((bar, step), 1.8, key, &BASS, (gain, 0.0));
    }
    w.tone((bar, 0.0), 16.0, key, &SUB, (gain * 0.3, 0.0));
}

/// Plucks through the notes of `chord`, an octave higher as `turn` goes from 0 to 3.
fn climb(w: &mut Writer, bar: u32, turn: u32, chord: [i32; 4], gain: f32) {
    for i in 0..8usize {
        let key = chord[(i * 3) % 4] + 12 * turn as i32;
        let pan = if i % 2 == 0 { -0.5 } else { 0.5 };
        w.tone((bar, 2.0 * i as f64), 1.9, key, &PLUCK, (gain, pan));
    }
}

/// The end of a bar given to toms.
fn fill(w: &mut Writer, bar: u32, gain: f32) {
    for (step, pan) in [(13.0, -0.5), (14.0, 0.0), (15.0, 0.5)] {
        w.drum(bar, step, Drum::Tom, gain * 0.6, pan);
    }
}

/// What lands with a drop: a crash and a low boom.
fn land(w: &mut Writer, bar: u32, gain: f32) {
    w.drum(bar, 0.0, Drum::Crash, gain * 0.6, 0.0);
    w.drum(bar, 0.0, Drum::Boom, gain * 0.5, 0.0);
}

/// A build of `bars` bars: a snare that doubles its pace twice, noise and a tone that climb, stabs
/// that open up, the kick until the last two bars, and nothing at all on the last beat. The drums and the stabs
/// begin at the share `from` of their level.
fn rise(w: &mut Writer, bar: u32, bars: u32, from: f32) {
    w.level = 1.0;
    let steps = f64::from(bars * 16 - 4);
    w.noise((bar, 0.0), steps, &RISER, (0.1, 0.0));
    w.slide((bar, 0.0), steps, [54, 78], &CLIMB, (0.07, 0.0));
    w.slide((bar, 0.0), steps, [61, 85], &CLIMB, (0.05, 0.4));
    for b in 0..bars {
        let at = bar + b;
        let through = b as f32 / bars as f32;
        let left = bars - b;
        w.level = from + (1.0 - from) * (1.3 * through).min(1.0);
        let pace = match left {
            1 | 2 => 1,
            3 | 4 => 2,
            _ => 4,
        };
        let end = if left == 1 { 12 } else { 16 };
        for step in (0..end).step_by(pace) {
            let swell = 0.42 + 0.1 * through;
            w.drum(
                at,
                step as f64,
                Drum::Snare,
                if pace < 4 && step % 4 != 0 {
                    0.7 * swell
                } else {
                    swell
                },
                0.0,
            );
        }
        if left > 2 {
            kicks(w, at, 0.55);
        }
        let notes = [FS, D, BM, E][b as usize % 4];
        let stab = Voice {
            bright: [2.0 + 4.0 * through, 1.5 + 3.0 * through],
            decay: 4.0,
            ..WALL
        };
        for step in (0..end).step_by(if left > 4 { 8 } else { 4 }) {
            for (key, pan) in notes.into_iter().zip([-0.5, 0.5, -0.6, 0.6]) {
                w.tone(
                    (at, step as f64),
                    2.5,
                    key,
                    &stab,
                    (0.05 + 0.03 * through, pan),
                );
            }
        }
    }
}

/// A bass that growls: brighter, and out of tune with itself from side to side.
const GROWL: Voice = Voice {
    attack: 0.02,
    release: 0.04,
    decay: 1.2,
    bright: [4.4, 2.6],
    wide: 0.004,
    duck: 0.7,
};

/// The chords of `broken`: C minor, A flat, F minor, G minor and E flat.
const CM: [i32; 4] = [48, 60, 63, 67];
const AF: [i32; 4] = [56, 60, 63, 68];
const FM: [i32; 4] = [53, 60, 65, 68];
const GM: [i32; 4] = [55, 58, 62, 67];
const EF: [i32; 4] = [51, 58, 63, 67];

/// `broken`: 172 BPM, 108 bars (2 min 31 s), C minor. It opens in half time, then a breakbeat with ghost snares over a
/// bass line; it stops dead for a bar and drops with no build; a slow part far away; the breakbeat again, and it falls
/// straight into a second drop with another tune.
pub(super) fn broken() -> Score {
    let mut w = Writer::new(172);

    let intro = w.part("intro", 12);
    room(&mut w, intro, 12);
    w.level = 0.13;
    for bar in 0..12 {
        let at = intro + bar;
        half_time(&mut w, at, 0.5);
        chord(
            &mut w,
            at,
            16.5,
            [CM, CM, AF, GM][(bar / 2) as usize % 4],
            &PAD,
            0.12,
        );
    }

    let groove = w.part("groove", 19);
    w.level = 0.6;
    for bar in 0..19 {
        let at = groove + bar;
        let turn = (bar / 2) as usize % 4;
        breakbeat(&mut w, at, bar % 4 == 3, 0.75);
        shuffle(&mut w, at, 0.3);
        walk(&mut w, at, [36, 36, 32, 31][turn], &BASS, 0.4);
        chord(&mut w, at, 16.5, [CM, CM, AF, GM][turn], &PAD, 0.03);
        if bar >= 8 {
            let notes: &[(u32, i32)] = match bar % 2 {
                0 => &[(0, 72), (6, 75), (12, 74)],
                _ => &[(4, 72), (10, 67)],
            };
            tune(&mut w, at, notes, &PLUCK, 0.14, -0.4);
        }
        if bar % 4 == 0 {
            w.drum(at, 0.0, Drum::Crash, 0.5, 0.0);
        }
    }

    // It stops dead: one snare, its echoes, nothing.
    let stop = w.part("gap", 1);
    for (step, gain) in [(0.0, 0.5), (3.0, 0.2), (6.0, 0.08)] {
        w.drum(stop, step, Drum::Snare, gain, step as f32 / 10.0);
    }

    let drop = w.part("drop", 24);
    w.level = 1.15;
    burst(&mut w, drop, 24, false);

    // The slow part: half time, chords and a tune, far away.
    let slow = w.part("break", 16);
    w.drum(slow, 0.0, Drum::Boom, 0.35, 0.0);
    room(&mut w, slow, 16);
    w.level = 1.0;
    chord(&mut w, slow, 112.0, AF, &DRIFT, 0.018);
    for (i, (notes, gain)) in [(EF, 0.026), (FM, 0.032), (GM, 0.036)]
        .into_iter()
        .enumerate()
    {
        chord(&mut w, slow + 6 + 3 * i as u32, 64.0, notes, &DRIFT, gain);
    }
    let melody: [&[(u32, i32)]; 4] = [
        &[(0, 75), (8, 74)],
        &[(0, 70), (12, 72)],
        &[(0, 77), (8, 75)],
        &[(0, 79)],
    ];
    for (i, notes) in melody.into_iter().enumerate() {
        tune(&mut w, slow + 7 + 2 * i as u32, notes, &BELL, 0.06, 0.4);
    }

    let groove = w.part("groove", 8);
    w.level = 0.6;
    for bar in 0..8 {
        let at = groove + bar;
        let turn = (bar / 2) as usize % 4;
        breakbeat(&mut w, at, bar % 4 == 3, 0.75);
        shuffle(&mut w, at, 0.3);
        walk(&mut w, at, [36, 32, 29, 31][turn], &BASS, 0.4);
        chord(&mut w, at, 16.5, [CM, AF, FM, GM][turn], &PAD, 0.03);
    }

    let drop = w.part("drop", 24);
    w.level = 1.25;
    burst(&mut w, drop, 24, true);

    let end = w.part("end", 4);
    w.level = 1.0;
    land(&mut w, end, 0.5);
    chord(&mut w, end, 44.0, CM, &PAD, 0.05);
    room(&mut w, end, 2);
    w.finish()
}

/// A bar in half time: a low drum like a heart, one snare, two hats.
fn half_time(w: &mut Writer, bar: u32, gain: f32) {
    for (step, share) in [(0.0, 1.0), (4.0, 0.8), (8.0, 0.9), (12.0, 0.8)] {
        w.drum(bar, step, Drum::Tom, gain * share, 0.0);
    }
    w.drum(bar, 8.0, Drum::Snare, gain * 0.7, 0.0);
    for (step, pan) in [(4.0, -0.6), (12.0, 0.6)] {
        w.drum(bar, step, Drum::Hat, gain * 0.5, pan);
    }
}

/// A broken beat: a kick on the one and a softer one after the third beat, two snares with a low drum under
/// them, ghosts between; `turn` ends a phrase another way.
fn breakbeat(w: &mut Writer, bar: u32, turn: bool, gain: f32) {
    let last = if turn { 13.0 } else { 12.0 };
    w.drum(bar, 0.0, Drum::Kick, gain, 0.0);
    w.drum(bar, 10.0, Drum::Kick, gain * 0.4, 0.0);
    for step in [4.0, last] {
        w.drum(bar, step, Drum::Snare, gain, 0.0);
        w.drum(bar, step, Drum::Clap, gain * 0.4, -0.2);
    }
    for step in [4.0, 8.0, 12.0] {
        w.drum(bar, step, Drum::Tom, gain * 0.85, 0.0);
    }
    for (step, share, pan) in [(7.0, 0.22, -0.3), (9.0, 0.16, 0.3), (15.0, 0.25, 0.2)] {
        w.drum(bar, step, Drum::Snare, gain * share, pan);
    }
}

/// Hats that lean: the off sixteenths come a little late.
fn shuffle(w: &mut Writer, bar: u32, gain: f32) {
    for step in 0..16u32 {
        let (late, share) = [(0.0, 1.0), (0.18, 0.4), (0.0, 0.7), (0.18, 0.5)][step as usize % 4];
        let pan = if step % 2 == 0 { -0.65 } else { 0.65 };
        w.drum(bar, f64::from(step) + late, Drum::Hat, gain * share, pan);
    }
    w.drum(bar, 14.0, Drum::OpenHat, gain * 0.8, 0.5);
}

/// A bass line that steps on every beat, up an octave and back.
fn walk(w: &mut Writer, bar: u32, key: i32, voice: &Voice, gain: f32) {
    for (step, steps, up) in [
        (0.0, 3.6, 0),
        (4.0, 1.6, 0),
        (6.0, 1.6, 12),
        (8.0, 3.6, 0),
        (12.0, 1.6, 0),
        (14.0, 1.6, 7),
    ] {
        let gain = if up == 0 { gain } else { gain * 0.6 };
        w.tone((bar, step), steps, key + up, voice, (gain, 0.0));
    }
}

/// A drop of `broken`: the beat at full, the growling bass, stabs, and a tune that is `second` time round
/// another one.
fn burst(w: &mut Writer, drop: u32, bars: u32, second: bool) {
    for bar in 0..bars {
        let at = drop + bar;
        let turn = (bar / 2) as usize % 4;
        breakbeat(w, at, bar % 4 == 3, 1.0);
        shuffle(w, at, 0.5);
        walk(w, at, [36, 32, 29, 31][turn], &GROWL, 0.5);
        w.tone((at, 0.0), 16.0, [36, 32, 29, 31][turn], &SUB, (0.16, 0.0));
        let notes = [CM, AF, FM, GM][turn];
        for step in if second {
            [0.0, 3.0, 11.0]
        } else {
            [2.0, 6.0, 14.0]
        } {
            for (key, pan) in notes.into_iter().zip([-0.6, 0.6, -0.6, 0.6]) {
                w.tone((at, step), 1.8, key + 12, &WALL, (0.14, pan));
            }
        }
        let figure: &[(u32, i32)] = match (second, bar % 4) {
            (false, 0) => &[(0, 79), (6, 75), (12, 72)],
            (false, 1) => &[(2, 74), (8, 75)],
            (false, 2) => &[(0, 80), (6, 77), (12, 75)],
            (false, _) => &[(2, 74), (8, 70), (12, 67)],
            (true, 0) => &[(0, 84), (3, 82), (6, 79), (12, 75)],
            (true, 1) => &[(0, 77), (6, 79), (10, 80)],
            (true, 2) => &[(0, 84), (3, 80), (6, 77), (12, 72)],
            (true, _) => &[(0, 74), (4, 79), (10, 82)],
        };
        tune(w, at, figure, &LEAD, 0.2, if second { -0.4 } else { 0.4 });
        if bar % 8 == 0 {
            land(w, at, if bar == 0 { 1.0 } else { 0.7 });
        }
    }
}
