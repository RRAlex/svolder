/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for when the pattern runs (themes/voidgarden/vj/pattern-when.js): the song brings it. It begins on a phrase line in a part whose drums repeat and
// whose loop is learnt, runs 16 to 32 bars, goes on a phrase line or with the drums, rests, and comes again; without a loop it never comes.
// Run: node voidgarden-pattern-when.mjs [part of a case's name]. `VG_THEME` points it at another copy of the theme.
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const { createLines, createPattern } = await load('vj/pattern.js');
const { WHEN, createWhen } = await load('vj/pattern-when.js');
const { mulberry } = await load('rng.js');
const { ok } = cases(process.argv[2]);

const RATE = 60;
const FOUR = 'x...x...x...x...';
const BACK = '....x.......x...';
const OFFS = '..x...x...x...x.';
const house = { kick: FOUR, snare: BACK, hat: OFFS };
const broken = { kick: 'x.....x...x.....', snare: BACK, hat: 'x.x.x.x.x.x.x.x.' };
const none = {};

/** A song of bars as the score tells it: `tell(bar)` its drums as sixteenths and more of the score (`part`, `quiet`, `songs`, `turned`, `owes`, `drop`, `busy`); its phrases are eight
 * bars from the last drop on. Returns the runs, `[{ from, to, why, ended }]` in bars, and what `near` said. */
function play(bars, tell, { bpm = 124, late = 0.07, word = null, each = null } = {}) {
  const pattern = createPattern();
  const when = createWhen(word);
  const bps = bpm / 60;
  const song = { pos: 0, bps, slip: 0, songs: 1, bar: 0, part: 'groove', build: 0, rest: 0, beat: 1, quiet: false, held: false, drop: { no: 0, on: false, pos: 0 } };
  const hits = [];
  for (let b = 0; b < bars; b++) for (const type of ['kick', 'snare', 'hat']) [...(tell(b)[type] ?? '')].forEach((c, i) => { if (c === 'x') hits.push([(b * 4 + i / 4) / bps + late, type]); });
  hits.sort((a, b) => a[0] - b[0]);
  const runs = [];
  const near = [];
  let next = 0;
  let was = false;
  let told = false;
  for (let i = 1; i <= ((bars * 4) / bps) * RATE; i++) {
    const t = i / RATE;
    song.pos = t * bps;
    const bar = Math.floor(song.pos / 4);
    const own = tell(bar);
    Object.assign(song, { part: own.part ?? 'groove', build: own.build ?? 0, rest: own.part === 'break' ? 1 : 0, quiet: own.quiet ?? false, songs: own.songs ?? 1 });
    if (own.drop && own.drop !== song.drop.no) song.drop = { no: own.drop, on: true, pos: bar * 4 };
    song.bar = (((bar - song.drop.pos / 4) % 8) + 8) % 8;
    const events = [];
    while (next < hits.length && hits[next][0] <= t) events.push({ type: hits[next++][1], amp: 1 });
    pattern.step(song, events, { bass: 0.5, cent: 0.4 });
    when.step(song, pattern, { busy: own.busy ?? false, turned: own.turned ?? false, owes: own.owes ?? false });
    each?.({ when, pattern, song, bar });
    const at = Math.round((song.pos / 4) * 50) / 50;
    if (when.near && !told) near.push(at);
    if (when.runs && !was) runs.push({ from: at, to: null, why: when.said.why, ended: null });
    if (!when.runs && was) Object.assign(runs.at(-1), { to: at, ended: when.said.ended });
    was = when.runs;
    told = when.near;
  }
  return { runs, near, when };
}
const whole = (v) => Math.abs(v - Math.round(v)) < 0.03;
const phrase = (v) => whole(v) && Math.round(v) % 8 === 0;

ok('a steady song has it several times, each 16 to 32 bars, from one phrase line to another, with rests between', () => {
  for (const [name, drums] of [['four on the floor', house], ['a broken beat', broken]]) {
    const { runs } = play(160, () => drums);
    const done = runs.filter((r) => r.to !== null);
    assert.ok(done.length >= 2, `${name}: ${runs.length} runs in 160 bars`);
    for (const r of done) {
      assert.ok(phrase(r.from) && phrase(r.to), `${name}: from ${r.from} to ${r.to}`);
      assert.ok(r.to - r.from >= WHEN.least && r.to - r.from <= WHEN.most, `${name}: ${r.to - r.from} bars`);
    }
    for (let i = 1; i < runs.length; i++) assert.ok(runs[i].from - runs[i - 1].to >= WHEN.rest.least, `${name}: ${runs[i].from - runs[i - 1].to} bars of rest`);
    assert.ok(runs[0].from >= 8, 'the loop is learnt first');
  }
});

ok('without drums, or with drums that never repeat, it does not come', () => {
  assert.equal(play(96, () => none).runs.length, 0);
  const rng = mulberry(7);
  const wild = Array.from({ length: 96 }, () => Object.fromEntries(['kick', 'snare', 'hat'].map((v) => [v, Array.from({ length: 16 }, () => (rng() < 0.25 ? 'x' : '.')).join('')])));
  assert.equal(play(96, (b) => wild[b]).runs.length, 0);
});

ok('the drums stop: it is gone at the next bar line, and comes back on a phrase line when they do', () => {
  const { runs } = play(96, (b) => (b >= 28 && b < 44 ? { part: b >= 29 ? 'break' : 'groove' } : house));
  const cut = runs.find((r) => r.from < 28);
  assert.ok(cut && whole(cut.to) && Math.round(cut.to) === 29 + (cut.to > 29.5 ? 1 : 0), `it ended at ${cut?.to}`);
  assert.equal(cut.ended, 'a break');
  assert.ok(!runs.some((r) => r.from > 28 && r.from < 48), JSON.stringify(runs));
  assert.ok(runs.some((r) => r.from >= 48 && phrase(r.from)), 'and it comes back');
});

ok('music that changes lets it go after 16 bars, music that holds keeps it longer', () => {
  const first = (tell) => { const [r] = play(96, tell).runs; return r.to - r.from; };
  const still = first(() => house);
  const from = play(96, () => house).runs[0].from;
  const turned = first((b) => ({ ...house, turned: b === from + WHEN.least - 1 }));
  assert.equal(Math.round(still), WHEN.most);
  assert.equal(Math.round(turned), WHEN.least);
});

ok('drums that repeat less exactly have it for less long, and drums that play something else for good lose it within the phrase', () => {
  const fake = (fit) => ({ fit, known: 40, voices: [] });
  const long = (fit) => {
    const when = createWhen();
    const song = { pos: 0, bps: 2, slip: 0, songs: 1, bar: 0, part: 'groove', build: 0, rest: 0, quiet: false, held: false, drop: { no: 0, on: false, pos: 0 } };
    let from = null;
    for (let i = 1; i < 60 * 240; i++) {
      song.pos = i / 30;
      song.bar = Math.floor(song.pos / 4) % 8;
      when.step(song, fake(typeof fit === 'function' ? fit(song.pos / 4) : fit), {});
      if (when.runs && from === null) from = song.pos / 4;
      if (!when.runs && from !== null) return { bars: Math.round(song.pos / 4 - from), ended: when.said.ended };
    }
    return null;
  };
  assert.deepEqual([0.65, 0.72, 0.9].map((fit) => long(fit).bars), [16, 24, 32]);
  const lost = long((bar) => (bar < 14 ? 0.9 : 0.1));
  assert.deepEqual([lost.ended, lost.bars % 4 === 0 && lost.bars < WHEN.least], ['the loop is lost', true], JSON.stringify(lost));
});

ok('the bar of the phrase is right where the score tells it a moment late, and starts anew with a drop', () => {
  const lines = createLines();
  const told = [];
  const song = { pos: 0, bps: 2, bar: 0, drop: { no: 0, on: false, pos: 0 } };
  for (let i = 1; i < 60 * 48; i++) {
    song.pos = i / 30;
    if (song.pos >= 52 && !song.drop.on) song.drop = { no: 1, on: true, pos: 52 };
    // (the score's own count parts from the line by a tenth of a beat)
    song.bar = Math.floor((song.pos - 0.1 - song.drop.pos) / 4) % 8;
    if (lines.step(song)) told.push(lines.phrase);
  }
  assert.deepEqual(told.slice(1, 13), [1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 4]);
  assert.deepEqual(told.slice(13, 22), [0, 1, 2, 3, 4, 5, 6, 7, 0]);
});

ok('a drop in the middle of it: it goes on, and its lines are the drop\'s', () => {
  const start = play(96, () => house).runs[0].from;
  const at = start + 12;
  const { runs } = play(96, (b) => (b >= at ? { ...house, part: 'drop', drop: 1 } : house));
  assert.ok(whole(runs[0].to) && Math.round(runs[0].to - at) % 8 === 0, `the drop at ${at}, its end at ${runs[0].to}`);
  assert.ok(runs[0].to - runs[0].from >= WHEN.least && runs[0].to - runs[0].from <= WHEN.most, `${runs[0].to - runs[0].from} bars`);
});

ok('it begins in no build, but a build that comes while it runs is played', () => {
  const start = play(96, () => house).runs[0].from;
  const built = play(96, (b) => (b < start + 16 ? { ...house, part: 'build', build: 0.4 } : house)).runs;
  assert.ok(built[0].from >= start + 16, `it began at ${built[0].from}`);
  const wound = play(96, (b) => (b >= start + 8 && b < start + 16 ? { ...house, part: 'build', build: 0.5 } : house)).runs;
  assert.ok(wound[0].to - wound[0].from >= WHEN.least);
});

ok('while something else has the picture it waits for the next phrase line', () => {
  const start = play(96, () => house).runs[0].from;
  const { runs } = play(96, (b) => ({ ...house, busy: b >= start - 2 && b <= start }));
  assert.equal(Math.round(runs[0].from), start + 8);
});

ok('the rest of the show is told a bar ahead', () => {
  const { runs, near } = play(160, () => house);
  for (const r of runs) assert.ok(near.some((at) => Math.abs(r.from - at - 1) < 0.04), `from ${r.from}: told at ${near}`);
});

ok('the words: on, and it runs whenever a loop is known; off, and it never does', () => {
  const on = play(24, () => house, { word: 'on' }).runs;
  assert.ok(on.length === 1 && on[0].from <= 5 && on[0].to === null, JSON.stringify(on));
  assert.equal(play(96, () => house, { word: 'off' }).runs.length, 0);
});

ok('held time holds it, a pause and another song end it', () => {
  const start = play(96, () => house).runs[0].from;
  let seen = null;
  const p = play(start + 4, () => house, { each({ when }) { seen = when; } });
  assert.ok(p.when.runs);
  const song = { pos: (start + 4) * 4 + 0.01, bps: 2, slip: 0, songs: 1, bar: 4, part: 'groove', build: 0, rest: 0, quiet: false, held: true, drop: { no: 0, on: false, pos: 0 } };
  const pattern = createPattern();
  for (let i = 0; i < 30; i++) { song.pos -= 0.3; seen.step(song, pattern, {}); assert.ok(seen.runs, 'time that is held or runs back ends nothing'); }
  assert.ok(!play(start + 8, (b) => ({ ...house, quiet: b >= start + 4 })).when.runs, 'a pause');
  assert.ok(!play(start + 6, (b) => ({ ...house, songs: b >= start + 4 ? 2 : 1 })).when.runs, 'another song');
});

ok('a count that jumps leaves its length right', () => {
  const pattern = { fit: 1, known: 20 };
  const when = createWhen();
  const song = { pos: 0, bps: 2, slip: 0, songs: 1, bar: 0, part: 'groove', build: 0, rest: 0, quiet: false, held: false, drop: { no: 0, on: false, pos: 0 } };
  let off = 0;
  let from = null;
  let to = null;
  for (let i = 1; i < 60 * 120 && to === null; i++) {
    const beat = i / 30;
    song.slip = 0;
    if (from !== null && beat > from + 22.4 && !off) { off = 2; song.slip = 2; }
    song.pos = beat + off;
    song.bar = Math.floor(song.pos / 4) % 8;
    when.step(song, pattern, {});
    if (when.runs && from === null) from = beat;
    if (!when.runs && from !== null) to = beat;
  }
  assert.ok(Math.abs((to - from) / 4 - WHEN.most) <= 1, `${(to - from) / 4} bars of music`);
});

ok('a scene whose time is over ends it at the next phrase line from sixteen bars on, and one that is to change now goes first', () => {
  const [run] = play(60, (bar) => ({ ...house, owes: bar >= 20 && bar < 26 })).runs;
  assert.deepEqual([run.from, run.to, run.ended], [8, 24, 'the scene is over']);
  assert.ok(play(60, (bar) => ({ ...house, owes: bar >= 12 && bar < 20 })).runs[0].to > 24, 'one that has changed meanwhile does not');
  const late = play(40, (bar) => ({ ...house, owes: bar >= 4 && bar < 10 }));
  assert.equal(late.runs[0].from, 16, 'it waits for the next line');
  assert.ok(late.near[0] > 14, 'and does not say that it comes');
  // (a page that is held on one scene owes for good)
  const held = play(120, (bar) => ({ ...house, owes: bar >= 20 })).runs;
  assert.deepEqual(held.slice(0, 2).map((r) => r.from), [8, 40], 'it waits one phrase for the scene, no more');
  assert.equal(held[1].to, 72, 'and what was owed before it came does not end it');
});

console.log(`voidgarden-pattern-when: ${n} cases passed`);
