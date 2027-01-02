// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for when the picture keeps one colour (themes/voidgarden/vj/one-colour.js, stepped by
// vj/conductor.js as `V.one`): in an intro and a break for at most 16 bars, through a build that finds it so,
// not in a drop, a groove, a new track's first bars or silence. The songs are fixtures/vj-songs.mjs's.
// Run: node voidgarden-one-colour.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { MIX, createEvening, songOf } from './fixtures/vj-songs.mjs';
import { framesOf, playLights } from './fixtures/light-songs.mjs';
import { createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { ONE, createOneColour } from '../../../bins/svolderd/web/themes/voidgarden/vj/one-colour.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);

const DT = 1 / 60;
const BPM = 120; // (a bar is 2 s)

/** A rule stepped by hand: `run(part, seconds, more)` gives `[seconds into this run, value]` after each step. */
function rig() {
  const one = createOneColour();
  const run = (part, seconds, { playing = true, calm = false } = {}) => Array.from(
    { length: Math.round(seconds / DT) },
    (_, i) => [(i + 1) * DT, one.step(DT, { part, bpm: BPM, playing, calm })],
  );
  return { one, run };
}

const all = (out, from, to, pass, what) => {
  const seen = out.filter(([t]) => t >= from && t <= to);
  assert.ok(seen.length > 0, `${what}: no step between ${from} and ${to} s`);
  const bad = seen.find(([, v]) => !pass(v));
  assert.ok(!bad, `${what}: ${bad?.[1]} at ${bad?.[0].toFixed(3)} s`);
};
const full = (v) => v > 0.95;
const none = (v) => v < 0.05;

ok('a_break_takes_one_colour_for_sixteen_bars', () => {
  assert.equal(ONE.bars, 16);
  const out = rig().run('break', 60);
  all(out, 2, 32, full, 'one colour for 16 bars');
  all(out, 34, 60, none, 'every colour after them');
  assert.ok(out.every(([, v]) => v >= 0 && v <= 1));
});

ok('a_build_keeps_what_it_finds', () => {
  const kept = rig();
  kept.run('break', 8);
  all(kept.run('build', 20), 0, 20, (v) => v === 1, 'a build after a break');
  const bare = rig();
  bare.run('groove', 8);
  all(bare.run('build', 20), 0, 20, (v) => v === 0, 'a build after a groove');
});

ok('the_drop_brings_every_colour_back_at_once', () => {
  const full1 = rig();
  full1.run('break', 8);
  all(full1.run('drop', 1), 0.12, 1, none, 'the drop');
  const calm = rig();
  calm.run('break', 8);
  const out = calm.run('drop', 1, { calm: true });
  all(out, 0, 0.2, (v) => !none(v), 'Calm is slower');
  all(out, 0.35, 1, none, 'the drop at Calm');
});

ok('only_something_louder_lets_it_begin_again', () => {
  const quiet = rig();
  quiet.run('break', 40);
  all(quiet.run('build', 10), 0, 10, (v) => v === 0, 'a build after the limit');
  all(quiet.run('break', 20), 0, 20, (v) => v === 0, 'the bars count on through a build');
  for (const louder of ['groove', 'drop', 'newtrack']) {
    const again = rig();
    again.run('break', 40);
    again.run('build', 10);
    again.run(louder, 4);
    all(again.run('break', 20), 2, 20, full, `a break after a ${louder}`);
  }
});

ok('silence_and_time_away_have_every_colour_and_use_up_no_bar', () => {
  const { one, run } = rig();
  run('break', 8); // 4 bars
  const out = run('break', 3, { playing: false });
  all(out, 0, 1, (v) => v > 1 - ONE.pace - 1e-9, 'falls at the slow pace');
  all(out, 1.5, 3, (v) => v === 0, 'silence has every colour');
  run('break', 8); // 4 bars
  assert.equal(one.step(300, { part: 'break', bpm: BPM, playing: false, calm: false }), 0, 'time away');
  const back = run('break', 30); // 8 bars left: 16 s
  all(back, 2, 16, full, 'it comes back with its bars left');
  all(back, 18, 30, none, 'and ends when they are used');
  one.reset();
  assert.equal(one.value, 0);
  all(run('break', 30), 2, 30, full, 'reset gives the bars back');
});

ok('a_new_track_begins_with_every_colour', () => {
  const { run } = rig();
  run('break', 8);
  all(run('newtrack', 3), 1.5, 3, none, 'a new track');
});

ok('a_tempo_of_nothing_counts_at_120', () => {
  for (const bpm of [0, undefined, null]) {
    const one = createOneColour();
    let value = 0;
    for (let i = 0; i < 31 / DT; i++) value = one.step(DT, { part: 'break', bpm, playing: true, calm: false });
    assert.equal(value, 1, `bpm ${bpm}, 31 s`);
    for (let i = 0; i < 3 / DT; i++) value = one.step(DT, { part: 'break', bpm, playing: true, calm: false });
    assert.equal(value, 0, `bpm ${bpm}, 34 s`);
  }
});

ok('a_neutral_state_has_none', () => {
  assert.equal(createV().one, 0);
  const evening = createEvening({ seed: 2, songs: [songOf('edm', { seed: 2, bars: 32 })] });
  const { vj } = evening.feed;
  let most = 0;
  for (const _ of evening.steps(60, { level: 0 })) most = Math.max(most, vj.V.one);
  assert.equal(most, 0, 'a conductor at Still writes 0');
});

/** The state of a conductor in the edm's intro, one colour kept, and a way to step it on by hand. */
function inABreak() {
  const evening = createEvening({ seed: 2, songs: [songOf('edm', { seed: 2, bars: 32 })] });
  const { vj, director } = evening.feed;
  const steps = evening.steps(60);
  while (!(vj.V.part === 'break' && vj.V.one > 0.95)) assert.ok(!steps.next().done, 'the intro reaches one colour');
  const step = (more = {}) => vj.step(DT, {
    director: director.state, values: { loud: 0.2 }, events: [], level: 1, afford: { drift: 1, vjfx: true }, wallMs: 0, jump: () => {}, ...more,
  });
  return { vj, step };
}

ok('still_and_time_away_clear_it_at_once', () => {
  const still = inABreak();
  still.step({ level: 0 });
  assert.equal(still.vj.V.one, 0, 'Motion Still: one step');
  const away = inABreak();
  away.step({ gapS: 300 }); // (the step itself is capped: the time away is told beside it)
  assert.equal(away.vj.V.one, 0, 'back from a hidden tab');
  away.step();
  assert.ok(away.vj.V.one > 0, 'and it comes back in its own time');
  const reset = inABreak();
  reset.vj.reset();
  assert.equal(reset.vj.V.one, 0, 'a reset conductor');
});

ok('the_drop_brings_the_colours_back_on_its_own_hit', () => {
  const frames = framesOf(songOf('edm', { seed: 3, bars: 112 }));
  for (const [level, within] of [[1, 0.15], [0.5, 0.4]]) {
    const drops = []; // those that fell in one colour: `{ at, gone, slow }`
    let no = 0;
    let before = 0;
    playLights(frames, { level, each({ t, V, score }) {
      const { fell } = score;
      if (fell.on && fell.no !== no) {
        no = fell.no;
        if (before > 0.95) drops.push({ at: t, gone: null, slow: false });
      }
      const drop = drops.at(-1);
      if (drop && drop.gone === null) {
        if (V.one < 0.05) drop.gone = t - drop.at;
        else if (level < 1 && t - drop.at >= 0.15) drop.slow = true;
      }
      before = V.one;
    } });
    assert.ok(drops.length > 0, `level ${level}: no drop fell in one colour`);
    for (const drop of drops) {
      assert.ok(drop.gone !== null && drop.gone <= within, `level ${level}: back after ${drop.gone} s at ${drop.at.toFixed(1)} s`);
      if (level < 1) assert.ok(drop.slow, `at Calm it takes longer than at Full: ${drop.gone} s`);
    }
  }
});

/** A conductor under the debug word `part:<part>`, some seconds of music heard: its state, and a way to step it on by hand at a tempo. */
function holding(part, seconds = 5) {
  const evening = createEvening({ seed: 2, force: { part }, songs: [songOf('edm', { seed: 2, bars: 32 })] });
  const { vj, director } = evening.feed;
  for (const _ of evening.steps(seconds)) { /* heard */ }
  const run = (s, bpm = 120) => {
    for (let i = 0; i < Math.round(s / DT); i++) {
      vj.step(DT, { director: { ...director.state, bpm }, values: { loud: 0.2 }, events: [], level: 1, afford: { drift: 1, vjfx: true }, wallMs: 0, jump: () => {} });
    }
    return vj.V.one;
  };
  return { vj, run };
}

ok('a_held_part_is_the_one_that_counts', () => {
  const evening = createEvening({ seed: 2, force: { part: 'break' }, songs: [songOf('edm', { seed: 2, bars: 32 })] });
  const { vj, director } = evening.feed;
  const fell = { on: false, no: 1, beat: 0 };
  const score = { run: 1, fell };
  for (const _ of evening.steps(5)) { /* heard */ }
  assert.ok(vj.V.one > 0.95, `held in a break: ${vj.V.one}`);
  fell.on = true;
  for (let i = 0; i < 60; i++) {
    vj.step(DT, { director: director.state, score, values: { loud: 0.2 }, events: [], level: 1, afford: { drift: 1, vjfx: true }, wallMs: 0, jump: () => {} });
  }
  assert.ok(vj.V.room.on, 'a drop is on');
  assert.ok(vj.V.one > 0.95, `and the held break keeps its one colour: ${vj.V.one}`);
});

ok('the_bars_are_the_songs_tempo', () => {
  for (const [bpm, seconds, left] of [[60, 50, 1], [240, 20, 0]]) {
    const held = holding('break');
    held.vj.reset();
    const one = held.run(seconds, bpm);
    assert.ok(Math.abs(one - left) < 0.05, `at ${bpm}: ${one} after ${seconds} s`);
  }
});

ok('a_reset_conductor_has_its_bars_back', () => {
  const held = holding('break');
  assert.ok(held.run(40) < 0.05, 'the bars are used');
  held.vj.reset();
  assert.ok(held.run(3) > 0.95, `after a reset: ${held.vj.V.one}`);
});

ok('real_songs_keep_one_colour_seldom_and_never_long', () => {
  const songs = MIX.map((kind, i) => songOf(kind, { seed: 3 + i, bars: kind === 'edm' ? null : 90 }));
  const evening = createEvening({ seed: 3, songs });
  const { V } = evening.feed.vj;
  const per = songs.map(() => ({ part: 0, most: 0, one: false }));
  const ends = songs.reduce((out, song) => [...out, (out.at(-1) ?? 0) + song.seconds], []);
  let total = 0;
  let on = 0;
  let run = 0; // (bars)
  let longest = 0;
  for (const { t, dt } of evening.steps(ends.at(-1))) {
    const i = ends.findIndex((end) => t <= end);
    const song = per[i < 0 ? per.length - 1 : i];
    const bars = (dt * evening.feed.director.state.bpm) / 240 || 0;
    total += dt;
    song.part = V.part === 'break' ? song.part + bars : 0;
    song.most = Math.max(song.most, song.part);
    if (V.one > 0.5) {
      on += dt;
      run += bars;
      song.one = true;
    } else run = 0;
    longest = Math.max(longest, run);
  }
  console.log(`  one colour ${((100 * on) / total).toFixed(1)} % of ${total.toFixed(0)} s, longest ${longest.toFixed(1)} bars`);
  assert.ok(on / total < 0.15, `one colour for ${on / total}`);
  assert.ok(longest > 0 && longest <= 32, `longest stretch ${longest} bars`);
  per.forEach((song, i) => {
    if (song.most >= 4) assert.ok(song.one, `song ${i} (${songs[i].kind}): a break of ${song.most.toFixed(1)} bars and no one colour`);
  });
});

console.log(`voidgarden-one-colour.mjs: ${n} ok`);
