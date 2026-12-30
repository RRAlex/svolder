/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the song's memory (themes/voidgarden/vj/song.js): a section that comes back is
// recognised within four to six bars, on a bar line, once, with its own number and a bit more strength; a loop, a filter, a
// twelve-bar round or drums alone are no return; what a new track, a pause, a mute, silence, a gap, a tempo jump, a seek and
// a tempo read at half do to the memory; its size; the same at every step rate; nothing allocated in a step. The songs are
// fixtures/bar-songs.mjs's, played as frames through the real features and director.
// Run: node voidgarden-song.mjs [part of a case's name]; `SEEDS=20 node voidgarden-song.mjs counts` prints a longer count.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BANDS } from '../../../bins/svolderd/web/core/viz-model.js';
import { BAND_PC } from '../../../bins/svolderd/web/themes/voidgarden/layers/marks-plan.js';
import { SONG, bandClass, createSong } from '../../../bins/svolderd/web/themes/voidgarden/vj/song.js';
import { allocations, helperBody } from './fixtures/alloc-scan.mjs';
import { KINDS, drawSong, judge, playSong } from './fixtures/bar-songs.mjs';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);

const VERSE = [[0, false], [9, true], [5, false], [7, false]];
const CHORUS = [[5, false], [7, false], [4, true], [9, true]];
const BRIDGE = [[2, true], [10, false], [5, false], [0, false], [7, true], [3, false], [10, false], [5, false]];
const v = (bars = 16, more = {}) => ({ name: 'v', bars, chords: VERSE, sound: 'verse', ...more });
const c = (bars = 8, more = {}) => ({ name: 'c', bars, chords: CHORUS, sound: 'chorus', ...more });
const b = (bars = 8, more = {}) => ({ name: 'b', bars, chords: BRIDGE, sound: 'bridge', ...more });
const song = (parts, more = {}) => ({ bpm: 120, seed: 2, vary: 0.3, lead: 0, parts, ...more });
const said = (played) => played.said.map((e) => `${e.section}x${e.times}`).join(' ');
/** The bar the part `i` of a song starts at. */
const start = (parts, i) => parts.slice(0, i).reduce((sum, p) => sum + p.bars, 0);

// ---- a section that comes back -----------------------------------------------------------------------------------

ok('a_chorus_that_comes_back_is_known', () => {
  const parts = [v(), c(), v(), c(), b(), c()];
  const got = playSong(song(parts, { lead: 2 }));
  assert.equal(said(got), '1x2 2x2 2x3', 'the verse, the chorus, the chorus after the bridge');
  got.said.forEach((e, i) => {
    const late = e.bar - start(parts, [2, 3, 5][i]);
    assert.ok(late > 2.5 && late < 7, `return ${i} said ${late.toFixed(2)} bars after it began`);
    assert.ok(e.downbeat, 'on the bar line of the director');
  });
  const [, first, second] = got.said;
  assert.ok(first.strength > 1 && second.strength > first.strength, `${first.strength} then ${second.strength}`);
  assert.deepEqual(got.sections.map((s) => s.section), [null, 1, 2, 1, 2, 3, 2], 'the bridge has a number of its own');
});

ok('aaba_brings_the_a_back_after_the_b_alone', () => {
  const A = [...VERSE, [0, false], [4, true], [5, false], [7, false]];
  const a = { name: 'a', bars: 8, chords: A, sound: 'band' };
  const got = playSong(song([a, a, { name: 'b', bars: 8, chords: BRIDGE, sound: 'band' }, a, a]));
  assert.equal(said(got), '1x2', 'the second A goes on, the third is a return, the fourth goes on');
});

ok('the_last_chorus_may_come_back_higher', () => {
  for (const lift of [1, 2, 3]) {
    const got = playSong(song([v(), c(), v(), c(), b(), c(8, { lift })]));
    assert.equal(said(got), '1x2 2x2 2x3', `${lift} semitones up`);
  }
  // (a tritone up is no lift: a new part)
  assert.equal(said(playSong(song([v(), c(), v(), c(), b(), c(8, { lift: 6 })]))), '1x2 2x2');
});

ok('the_strength_grows_and_is_bounded', () => {
  const parts = [];
  for (let i = 0; i < 9; i++) parts.push(v(8), c(8));
  const got = playSong(song(parts, { bpm: 150 }));
  const chorus = got.said.filter((e) => e.section === 2);
  assert.ok(chorus.length >= 7, `${chorus.length} returns of the chorus`);
  chorus.forEach((e, i) => {
    assert.equal(e.times, i + 2);
    assert.ok(e.strength > (chorus[i - 1]?.strength ?? 1) && e.strength <= 1 + SONG.more, `${e.strength}`);
  });
});

// ---- what is no return ---------------------------------------------------------------------------------------------

ok('a_loop_that_goes_on_is_no_return', () => {
  const line = (bars) => BRIDGE.slice(0, bars);
  for (const bars of [1, 2, 4, 8]) {
    const got = playSong(song([{ name: 'l', bars: 64, chords: line(bars), sound: 'drop' }]));
    assert.equal(said(got), '', `a loop of ${bars} bars`);
    assert.equal(got.sections.length, 2, 'and it is one section');
  }
});

ok('a_filter_a_short_break_and_drums_alone_are_no_return', () => {
  const l = (bars, more = {}) => ({ name: 'l', bars, chords: VERSE, sound: 'drop', ...more });
  assert.equal(said(playSong(song([l(24), l(16, { cut: [16000, 350] }), l(16, { cut: [350, 16000] }), l(16)]))), '', 'a filter shuts and opens');
  assert.equal(said(playSong(song([l(16), b(4), l(16)]))), '', 'four bars of something else');
  assert.equal(said(playSong(song([{ name: 'd', bars: 64, chords: [], sound: 'drums' }]))), '', 'drums alone');
});

ok('counts_by_kind', () => {
  // each kind's songs from their seeds, with repeats that are nearly the same (0.2) and that differ a good deal (0.7)
  const seeds = Number(process.env.SEEDS ?? 2);
  const all = { due: 0, hit: 0, wrong: 0 };
  for (const kind of Object.keys(KINDS)) {
    const sum = { due: 0, hit: 0, late: 0, missed: 0, wrong: 0, delays: [] };
    for (let seed = 1; seed <= seeds; seed++) {
      const drawn = drawSong(kind, seed, seed % 2 ? 0.2 : 0.7);
      const got = judge(drawn, playSong(drawn));
      for (const key of ['due', 'hit', 'late', 'missed', 'wrong']) sum[key] += got[key];
      sum.delays.push(...got.delays);
    }
    all.due += sum.due;
    all.hit += sum.hit;
    all.wrong += sum.wrong;
    const mid = sum.delays.sort((x, y) => x - y)[sum.delays.length >> 1];
    console.log(`   ${kind.padEnd(8)} due ${sum.due}, hit ${sum.hit}, late ${sum.late}, missed ${sum.missed}, false ${sum.wrong}${mid ? `, after ${mid.toFixed(1)} bars` : ''}`);
    if (!sum.due) assert.ok(sum.wrong <= seeds * 0.1, `${kind}: ${sum.wrong} returns in ${seeds} songs without one`);
  }
  assert.ok(all.hit >= all.due * 0.85, `${all.hit} of ${all.due} found in time`);
  assert.ok(all.wrong <= all.due * 0.05, `${all.wrong} said that are none`);
});

// ---- what happens to the memory --------------------------------------------------------------------------------------

ok('a_new_track_starts_again', () => {
  const parts = [v(), c(), v(8, { change: 'another song' }), c()];
  const got = playSong(song(parts));
  assert.equal(said(got), '', 'the other track had these parts, this one has not');
  const after = got.sections.filter((s) => s.bar >= 24).map((s) => s.section);
  assert.deepEqual(after.slice(0, 2), [null, 1], 'nothing known, then number 1 again');
});

ok('a_pause_a_mute_silence_and_a_gap_keep_the_memory', () => {
  const holes = { pause: { pause: true }, mute: { mute: true }, silence: { quiet: true }, 'a gap': { lost: true } };
  for (const [name, how] of Object.entries(holes)) {
    // in the middle of the second verse, the chorus running on unheard in it: the verse goes on after the hole, and the
    // chorus is known after that
    const parts = [v(), c(), v(8), { ...c(8), name: 'hole', ...how }, v(8), c()];
    let during = 0;
    const numbers = new Set();
    const got = playSong(song(parts), {
      onStep: ({ part }, out) => {
        if (part.name !== 'hole') return;
        during += out.returned ? 1 : 0;
        numbers.add(out.section);
      },
    });
    assert.equal(during, 0, `${name}: nothing is said in it`);
    assert.deepEqual([...numbers], [1], `${name}: the section stays`);
    assert.equal(said(got), '1x2 2x2', `${name}: the verse, then the chorus after it, and no return for the hole`);
    const back = got.said[1].bar - start(parts, 5);
    assert.ok(back < 7, `${name}: the chorus after ${back.toFixed(1)} bars`);
  }
});

ok('a_hole_right_before_a_return_needs_four_whole_bars_after_it', () => {
  // the chorus goes on after the hole as if nothing was missing: the bars before it still do not count
  const holes = { pause: [2, { pause: true }, 2], 'a gap': [1, { lost: true }, 3], silence: [1, { quiet: true }, 3] };
  for (const [name, [bars, how, from]] of Object.entries(holes)) {
    const on = { ...c(8), chords: [...c().chords.slice(from), ...c().chords.slice(0, from)] };
    const parts = [v(), c(), v(12), c(2), { ...c(bars), ...how, name: 'hole' }, on];
    const back = playSong(song(parts)).said.find((e) => e.section === 2);
    assert.ok(back, `${name}: the chorus is known`);
    const after = back.bar - start(parts, 5);
    assert.ok(after >= 3.9, `${name}: after ${after.toFixed(1)} bars, not before four have been heard again`);
  }
});

ok('a_step_that_took_ten_seconds_adds_no_beats', () => {
  const { memory } = playSong(song([v()]));
  const before = memory.state.beats;
  assert.ok(before > 50, 'the verse is kept');
  const input = { frame: null, chroma: null, director: { beat: 65, bpm: 120, still: false, trackFade: false }, events: [] };
  memory.step(10, input);
  for (let i = 0; i < 30; i++) memory.step(1 / 60, input);
  assert.equal(memory.state.beats, before, 'the seconds nobody saw are not music');
});

ok('a_tempo_jump_keeps_the_memory', () => {
  // the parts are known a quarter faster: beats are compared, not seconds
  const fast = { bpm: 150 };
  const got = playSong(song([v(), c(), v(16, fast), c(8, fast)]));
  assert.equal(said(got), '1x2 2x2');
  // and a tempo that creeps is none
  const creeps = playSong(song([v(16, { bpm: [118, 121] }), c(8, { bpm: [121, 123] }), v(16, { bpm: [123, 127] }), c(8, { bpm: [127, 129] })]));
  assert.equal(said(creeps), '1x2 2x2', 'a tempo that creeps up');
});

ok('a_tempo_read_at_half_or_double_or_wrong_is_no_other_part', () => {
  const l = (bars, more = {}) => ({ name: 'l', bars, chords: VERSE, sound: 'drop', ...more });
  for (const misread of [0.5, 2, 0.75]) {
    const got = playSong(song([l(24), l(16, { misread }), l(24)], { bpm: 88 }));
    assert.equal(said(got), '', `a loop whose tempo is read x${misread} for 16 bars`);
  }
  // a chorus read at half its tempo is still the chorus; read at half as much again all through it may be missed, not mistaken
  assert.equal(said(playSong(song([v(), c(), v(), c(8, { misread: 0.5 })]))), '1x2 2x2', 'x0.5');
  assert.match(said(playSong(song([v(), c(), v(), c(8, { misread: 1.5 })]))), /^1x2( 2x2)?$/, 'x1.5');
});

ok('a_seek_is_found_again_by_what_plays', () => {
  // from the middle of the bridge back into the chorus, off the bar line, and from a section into itself
  const parts = [v(), c(), b(5.25), c(8)];
  assert.equal(said(playSong(song(parts))), '', 'five bars away: too short to be a return');
  const later = playSong(song([v(), c(), b(8.25), c(8)]));
  assert.equal(said(later), '2x2', 'a seek into the chorus is the chorus again');
  assert.equal(said(playSong(song([v(9.75), v(16)]))), '', 'a seek inside a section is none');
});

ok('it_forgets_its_oldest_and_stays_small', () => {
  // by hand: a riff, then long other music, then the riff: older than the ring it is new again, younger it is known
  const beats = (list) => {
    const memory = createSong();
    const director = { beat: 0, bpm: 120, still: false, trackFade: false };
    const input = { frame: null, chroma: null, director, events: [] };
    let returns = 0;
    let t = 0;
    for (const [count, shape] of list) {
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < 4; k++) {
          director.beat += k ? 0 : 1;
          input.events = k ? [] : [{ type: 'beat' }];
          input.frame = { ...shape(i), t: (t += 125), levels: [200, 200, 220, 220], bpm: 120, phase: k * 64 };
          if (memory.step(0.125, input).returned) returns++;
        }
      }
    }
    return { returns, memory };
  };
  const cache = new Map();
  const shape = (salt, bars) => (i) => {
    const key = `${salt}:${Math.floor(i / 4) % bars}`;
    if (!cache.has(key)) {
      const note = (salt * 5 + (Math.floor(i / 4) % bars) * 7) % 12;
      const bands = Uint8Array.from({ length: BANDS }, (_, j) => 60 + (salt * 37 + (j >> 5) * 41) % 70 + (BAND_PC[j] === note ? 90 : 0));
      cache.set(key, { left: bands, right: bands });
    }
    return cache.get(key);
  };
  const short = beats([[64, shape(1, 4)], [600, shape(2, 4)], [64, shape(1, 4)]]);
  assert.equal(short.returns, 1, 'after 600 beats of other music the riff is known');
  const long = beats([[64, shape(1, 4)], [3500, shape(2, 4)], [64, shape(1, 4)]]);
  assert.equal(long.returns, 0, 'after 3500 it is forgotten');
  assert.ok(long.memory.state.bytes < 100_000, `${long.memory.state.bytes} bytes`);
  assert.ok(long.memory.state.beats >= 20 * 170, `${long.memory.state.beats} beats: 20 minutes at 170 a minute`);
});

// ---- the module's rules --------------------------------------------------------------------------------------------

ok('the_same_at_every_step_rate', () => {
  const parts = [v(), c(), v(), c(), b(), c(8, { lift: 2 })];
  const tell = (rate) => {
    const got = playSong(song(parts, { vary: 0.5, bpm: 127, lead: 1 }), { rate });
    return [...got.said.map((e) => `return ${e.section}x${e.times} at ${Math.round(e.bar * 4)}`), ...got.sections.map((s) => `${s.section} at ${Math.round(s.bar * 4)}`)];
  };
  const at30 = tell(30);
  assert.ok(at30.length > 8);
  assert.deepEqual(tell(60), at30, '60 steps a second');
  assert.deepEqual(tell(144), at30, '144 steps a second');
});

ok('the_notes_are_its_own', () => {
  for (let i = 0; i < BANDS; i++) assert.equal(bandClass(i), BAND_PC[i], 'the bands of the sky constellation');
  // the same band all through, only the chords differ: known, whatever chroma is handed in
  const a = { name: 'a', bars: 16, chords: VERSE, sound: 'band' };
  const flat = new Float64Array(12).fill(1);
  assert.equal(said(playSong(song([a, { name: 'o', bars: 8, chords: BRIDGE, sound: 'band' }, a]), { chromaOf: () => flat })), '1x2');
});

ok('one_object_and_nothing_allocated_in_a_step', () => {
  let first = null;
  playSong(song([v(8)]), {
    onStep: (_, out) => {
      first ??= out;
      assert.equal(out, first, 'the same object each step');
      assert.deepEqual(Object.keys(out), ['section', 'times', 'returned', 'strength']);
    },
  });
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/vj/song.js', import.meta.url), 'utf8');
  for (const name of ['step', 'alike', 'windowAt', 'drop', 'rest', 'addNotes', 'gather', 'hit', 'show', 'claim', 'soundOn',
    'soundOff', 'changeOf', 'traceLag', 'traceSound', 'enter', 'fresh', 'lifted', 'decide', 'close', 'tempoOf', 'pull', 'hitsOf', 'reset']) {
    const body = helperBody(src, name);
    assert.ok(body, `${name} is there`);
    assert.deepEqual(allocations(body), [], name);
  }
});

console.log(`voidgarden-song: ${n} ok`);
