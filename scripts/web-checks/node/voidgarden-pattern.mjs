/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the pattern everything in the picture plays (themes/voidgarden/vj/pattern.js): the loop comes from the song's own hits, holds and is exact;
// every four bars one small thing changes, and after sixteen it is home; a build winds it, a drop sets all together, a break leaves one voice; held time holds it.
// Run: node voidgarden-pattern.mjs [part of a case's name]. `VG_THEME` points it at another copy of the theme.
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const { PATTERN, VOICES, createPattern, flash } = await load('vj/pattern.js');
const { createScore } = await load('proto/score.js');
const { part, songOf, playRhythm } = await import(new URL('./fixtures/rhythm-songs.mjs', import.meta.url));
const { ok } = cases(process.argv[2]);

const RATE = 60;
const FOUR = 'x...x...x...x...';
const BACK = '....x.......x...';
const OFFS = '..x...x...x...x.';
const TYPES = { kick: 'kick', snare: 'snare', hat: 'hat' };

/** A song of bars, told as the score tells it: `tell(bar)` gives the drums of a bar (`{ kick, snare, hat }` as sixteenths) and more of the score; a hit is heard `late` seconds after it sounds. */
function play(bars, tell, { bpm = 124, late = 0.075, each = () => {}, jump = null } = {}) {
  const p = createPattern();
  const bps = bpm / 60;
  const song = { pos: 0, bps, slip: 0, songs: 1, bar: 0, part: 'groove', build: 0, rest: 0, beat: 1, quiet: false, held: false, drop: { no: 0, on: false, pos: -99 } };
  const hits = [];
  for (let b = 0; b < bars; b++) for (const type of Object.keys(TYPES)) [...(tell(b)[type] ?? '')].forEach((c, i) => { if (c === 'x') hits.push([(b * 4 + i / 4) / bps + late, type]); });
  hits.sort((a, b) => a[0] - b[0]);
  let next = 0;
  for (let i = 1; i <= ((bars * 4) / bps) * RATE; i++) {
    const t = i / RATE;
    song.pos = t * bps;
    const bar = Math.floor(song.pos / 4);
    song.bar = bar % 8;
    const more = tell(bar, song.pos) ?? {};
    for (const key of ['part', 'build', 'rest', 'quiet', 'songs']) song[key] = more[key] ?? { part: 'groove', build: 0, rest: 0, quiet: false, songs: 1 }[key];
    if (more.drop !== undefined && more.drop !== song.drop.no) song.drop = { no: more.drop, on: true, pos: bar * 4 };
    const events = [];
    while (next < hits.length && hits[next][0] <= t) events.push({ type: hits[next++][1], amp: 1 });
    p.step(song, events, { bass: 0.5, cent: more.cent ?? 0.4 });
    each({ p, t, pos: song.pos, bar, song });
  }
  return p;
}
/** The strikes of such a run: `[{ v, at, x, bar, said }]`, `at` the place in beats the strike was first told for, `seen` when. */
function strikesOf(bars, tell, more = {}) {
  const list = [];
  const last = VOICES.map(() => -99);
  const says = [];
  play(bars, tell, { ...more, each: (now) => {
    const { p, pos } = now;
    p.voices.forEach((o, v) => {
      if (o.n === 0) return;
      const at = Math.round((pos + PATTERN.earlyS * now.song.bps - o.ago[0]) * 4) / 4;
      if (at > last[v] + 1e-6) { list.push({ v, at, x: o.x[0], bar: Math.floor(at / 4), seen: pos }); last[v] = at; } else if (list.length) { const own = list.findLast((s) => s.v === v); if (own.at === at) own.x = o.x[0]; }
    });
    if (p.said.no > 0 && says.at(-1)?.no !== p.said.no) says.push({ bar: Math.floor((pos + 0.05) / 4), ...p.said }); // (a plan is there just before its bar)
    more.each?.(now);
  } });
  return { list, says };
}
const figure = (list, v, bar) => list.filter((s) => s.v === v && s.bar === bar).map((s) => `${((s.at % 4) * 4).toFixed(0)}:${s.x.toFixed(3)}`).join(' ');
const steps = (list, v, bar) => list.filter((s) => s.v === v && s.bar === bar).map((s) => (s.at % 4) * 4);
const house = () => ({ kick: FOUR, snare: BACK, hat: OFFS });
const broken = () => ({ kick: 'x.....x...x.....', snare: BACK, hat: 'x.x.x.x.x.x.x.x.' });

ok('the loop is the song\'s own: every voice strikes where its hits are and nowhere else', () => {
  for (const [name, drums] of [['four on the floor', house], ['a broken beat', broken]]) {
    const { list } = strikesOf(40, drums);
    for (let bar = 4; bar < 40; bar++) for (const [v, type] of ['kick', 'snare', 'hat'].entries()) {
      assert.deepEqual(steps(list, v, bar), [...drums()[type]].flatMap((c, i) => (c === 'x' ? [i] : [])), `${name}: the ${type} of bar ${bar}`);
    }
  }
});

ok('a hit is put on its own step however late it is heard, at any tempo', () => {
  for (const bpm of [80, 100, 124, 140, 174]) for (const late of [0.045, 0.07, 0.095]) {
    const { list } = strikesOf(12, broken, { bpm, late });
    assert.deepEqual(steps(list, 0, 10), [0, 6, 10], `${bpm} bpm, heard after ${late * 1000} ms`);
  }
});

ok('a loop of two bars is kept as one', () => {
  const { list } = strikesOf(20, (b) => ({ kick: b % 2 ? 'x..x..x.........' : 'x.........x.....', snare: BACK }));
  for (let bar = 6; bar < 12; bar++) assert.deepEqual(steps(list, 0, bar), bar % 2 ? [0, 3, 6] : [0, 10], `bar ${bar}`);
});

ok('it holds: four bars are the same to the last place, and one voice alone differs in the next four', () => {
  const { list, says } = strikesOf(36, broken);
  const parts = says.filter((s) => s.kind === 'home' || s.kind === 'part');
  assert.ok(parts.length >= 8, `only ${parts.length} parts in 36 bars`);
  for (let i = 0; i < parts.length - 1; i++) {
    const [a, b] = [parts[i].bar, parts[i + 1].bar];
    if (i > 0) assert.equal(b - a, 4, `the part from bar ${a} is ${b - a} bars long`);
    for (const v of [0, 1, 2]) {
      const home = parts.slice(0, i + 1).findLastIndex((s) => s.kind === 'home');
      const span = parts.slice(home, i + 1).some((s) => s.change === 'three' && s.voice === VOICES[v]) ? 3 : 1;
      for (let bar = a + span; bar < b; bar++) assert.equal(figure(list, v, bar), figure(list, v, bar - span), `the ${VOICES[v]} in bar ${bar}`);
    }
    if (parts[i + 1].kind !== 'part') continue;
    const differ = [0, 1, 2].filter((v) => [0, 1, 2].some((k) => figure(list, v, b + k) !== figure(list, v, b - 3 + k)));
    assert.deepEqual(differ.map((v) => VOICES[v]), [parts[i + 1].voice], `what differs from bar ${b} on`);
  }
});

ok('after sixteen bars it is home again: the same figure as at the beginning', () => {
  const { list, says } = strikesOf(56, house);
  const homes = says.filter((s) => s.kind === 'home');
  assert.ok(homes.length >= 3, `home ${homes.length} times in 56 bars`);
  assert.equal(homes[2].bar - homes[1].bar, 16);
  for (const h of homes.slice(1)) for (const v of [0, 1, 2]) assert.equal(figure(list, v, h.bar), figure(list, v, homes[0].bar), `the ${VOICES[v]} from bar ${h.bar}`);
});

ok('what changes is what changed in the music', () => {
  const from = (more) => (b) => ({ ...house(), ...(b >= 11 ? more : {}) });
  const first = (tell) => strikesOf(20, tell).says.find((s) => s.bar >= 14 && s.kind === 'part');
  assert.deepEqual([first(from({ cent: 0.6 })).change, first(from({ cent: 0.6 })).why], ['turn', 'brighter']);
  assert.deepEqual([first(from({ hat: 'xxxxxxxxxxxxxxxx' })).voice, first(from({ hat: 'xxxxxxxxxxxxxxxx' })).why], ['hat', 'more hits']);
  assert.ok(['turn', 'step', 'double', 'half', 'three'].includes(first(house).change));
});

ok('a voice the song stops rests after two bars, and is back a bar after it came', () => {
  const { list, says } = strikesOf(32, (b) => ({ kick: FOUR, snare: BACK, hat: b >= 13 && b < 22 ? '' : OFFS }));
  assert.equal(steps(list, 2, 13).length, 4, 'the loop holds through the first bar');
  assert.equal(steps(list, 2, 14).length, 4, 'and through one more: a bar without it is a fill');
  for (let bar = 15; bar < 22; bar++) assert.equal(steps(list, 2, bar).length, 0, `the hats in bar ${bar}`);
  for (let bar = 23; bar < 32; bar++) assert.equal(steps(list, 2, bar).length, 4, `the hats in bar ${bar}`);
  assert.ok(says.some((s) => s.change === 'rests' && s.voice === 'hat') && says.some((s) => s.change === 'joins' && s.voice === 'hat'));
});

ok('a voice that comes and goes from bar to bar does not make it nervous: one change in four bars', () => {
  const { says } = strikesOf(60, (b) => ({ kick: FOUR, snare: b % 3 ? BACK : '', hat: Math.floor(b / 2) % 2 ? OFFS : '' }));
  const own = says.filter((s) => s.bar >= 8);
  assert.ok(own.length > 6);
  for (let i = 0; i + 1 < own.length; i++) assert.ok(own.filter((s) => s.bar >= own[i].bar && s.bar < own[i].bar + 4).length <= 2, `${own.length} changes: ${own.map((s) => s.bar)}`);
  assert.ok(own.length <= (60 - 8) / 4 + 1, `${own.length} changes in 52 bars`);
});

ok('a build winds it: the loop is a half, a quarter, an eighth of a bar', () => {
  const tell = (b, pos = b * 4) => ({ ...house(), ...(b >= 12 ? { part: 'build', build: Math.min(1, (pos / 4 - 12) / 8) } : {}) });
  const { list, says } = strikesOf(20, tell);
  assert.equal(says.filter((s) => s.kind === 'wind').length, 3);
  const count = (bar) => list.filter((s) => s.bar === bar).length;
  assert.ok(count(19) > count(16) && count(16) > count(13) && count(13) >= count(11), `strikes a bar: ${[11, 13, 16, 19].map(count)}`);
  for (const v of [0, 1, 2]) assert.deepEqual(steps(list, v, 19), [0, 2, 4, 6, 8, 10, 12, 14], `the ${VOICES[v]} in the last bar`);
});

ok('a drop: all voices together everywhere on its first four beats, then apart again', () => {
  const { list } = strikesOf(28, (b) => ({ ...house(), ...(b >= 12 && b < 16 ? { part: 'build', build: 0.9 } : b >= 16 ? { part: 'drop', drop: 1 } : {}) }));
  for (const v of [0, 1, 2]) {
    const bar = list.filter((s) => s.v === v && s.bar === 16);
    assert.deepEqual(bar.map((s) => (s.at % 4) * 4), [0, 4, 8, 12], `the ${VOICES[v]}`);
    assert.ok(bar.every((s) => s.x === -1), 'everywhere at once');
  }
  assert.deepEqual([steps(list, 1, 17), steps(list, 2, 17)], [[4, 12], [2, 6, 10, 14]]);
  assert.ok(list.filter((s) => s.bar > 16).every((s) => s.x >= 0));
});

ok('the drop has its own loop from its second bar on, not that of the build before it', () => {
  for (const known of [true, false]) {
    const { list } = strikesOf(32, (b) => (b >= 16 ? { ...broken(), part: 'drop', drop: 1 } : b >= 12 || !known ? { kick: 'x...............', snare: 'x.x.x.x.x.x.x.x.', part: b >= 12 ? 'build' : 'groove', build: 0.4 } : house()));
    for (let bar = 17; bar < 32; bar++) for (const [v, type] of ['kick', 'snare', 'hat'].entries()) {
      assert.deepEqual(steps(list, v, bar), [...broken()[type]].flatMap((c, i) => (c === 'x' ? [i] : [])), `the ${type} of bar ${bar}${known ? '' : ', nothing known before'}`);
    }
  }
});

ok('a song that plays something else, with no drop to say so, has its new loop after two bars', () => {
  const thin = { kick: 'x...............', snare: '........x.......', hat: '' };
  const { list, says } = strikesOf(24, (bar) => (bar < 9 ? thin : house()));
  assert.deepEqual(steps(list, 0, 8), [0]);
  for (let bar = 11; bar < 15; bar++) for (const [v, type] of ['kick', 'snare', 'hat'].entries()) {
    assert.deepEqual(steps(list, v, bar), [...house()[type]].flatMap((c, i) => (c === 'x' ? [i] : [])), `the ${type} of bar ${bar}`);
  }
  assert.equal(says.find((e) => e.bar === 11)?.kind, 'home');
  // (one bar of fill is not another song)
  const fill = strikesOf(24, (bar) => (bar === 13 ? { kick: 'xxxxxxxxxxxxxxxx', snare: 'x.x.xxx.x.x.xxxx' } : house()));
  assert.equal(fill.says.filter((e) => e.kind === 'home').length, 2, JSON.stringify(fill.says.map((e) => [e.bar, e.kind])));
});

ok('a break leaves one voice, and the loop is back with the drums', () => {
  const { list, says } = strikesOf(28, (b) => (b >= 12 && b < 20 ? { rest: 1, part: 'break' } : house()));
  for (let bar = 13; bar < 20; bar++) assert.deepEqual(new Set(list.filter((s) => s.bar === bar).map((s) => s.v)), new Set([0]), `bar ${bar}`);
  for (const v of [0, 1, 2]) assert.equal(figure(list, v, 21), figure(list, v, 5), `the ${VOICES[v]} after it`);
  assert.ok(says.some((s) => s.kind === 'lone'));
});

ok('a count that jumps takes the loop along', () => {
  const p = createPattern();
  const song = { pos: 0, bps: 2, slip: 0, songs: 1, bar: 0, part: 'groove', build: 0, rest: 0, quiet: false, held: false, drop: { no: 0, on: false, pos: -99 } };
  const kicks = 'x.....x...x.....';
  let off = 0;
  const struck = [];
  const slow = [];
  for (let i = 1; i < 16 * 120; i++) {
    const beat = (i / 60) * 2; // the music's own place
    song.slip = 0;
    if (beat >= 40 && !off) { off = 2; song.slip = 2; }
    song.pos = beat + off;
    song.bar = Math.floor(song.pos / 4) % 8;
    const was = Math.floor((beat - 2 / 60 - 0.17) * 4);
    const is = Math.floor((beat - 0.17) * 4);
    p.step(song, is !== was && is >= 0 && kicks[is % 16] === 'x' ? [{ type: 'kick', amp: 1 }] : [], { bass: 0.5, cent: 0.4 });
    if (beat > 20 && beat < 60) slow.push(p.slow);
    if (p.voices[0].n && p.voices[0].ago[0] < 0.034) struck.push([beat, (Math.round((beat + 0.024 - p.voices[0].ago[0]) * 4)) % 16]);
  }
  for (const [beat, step] of struck) if (beat > 16) assert.ok([0, 6, 10].includes(step), `a strike on step ${step} at beat ${beat.toFixed(1)}`);
  assert.ok(struck.filter(([beat]) => beat > 40 && beat < 44).length >= 2, 'it goes on through the jump');
  for (let i = 1; i < slow.length; i++) { const by = (slow[i] - slow[i - 1] + 1) % 1; assert.ok(by < 0.01, `the slow movement goes on through the jump: ${by}`); }
});

ok('a count that jumps takes a figure of three beats along too', () => {
  // the same music twice, one count with a jump of two beats in the middle of four bars in which a voice takes three beats: the figure goes on as it was
  const THREE = 'three';
  const run = (jumpAt) => {
    const p = createPattern();
    const song = { pos: 0, bps: 2, slip: 0, songs: 1, bar: 0, part: 'groove', build: 0, rest: 0, quiet: false, held: false, drop: { no: 0, on: false, pos: -99 } };
    const drums = { kick: FOUR, snare: BACK, hat: OFFS };
    const got = [];
    let off = 0;
    let from = null;
    let voice = null;
    for (let i = 1; i < 60 * 60; i++) {
      const beat = (i / 60) * 2;
      song.slip = 0;
      if (jumpAt !== null && beat >= jumpAt && !off) { off = 2; song.slip = 2; }
      song.pos = beat + off;
      song.bar = Math.floor(song.pos / 4) % 8;
      const [was, is] = [Math.floor((beat - 2 / 60 - 0.14) * 4), Math.floor((beat - 0.14) * 4)];
      const events = is !== was && is >= 0 ? Object.entries(drums).filter(([, d]) => d[is % 16] === 'x').map(([type]) => ({ type, amp: 1 })) : [];
      p.step(song, events, { bass: 0.5, cent: 0.4 });
      if (from === null && p.said.change === THREE) { from = beat; voice = VOICES.indexOf(p.said.voice); }
      if (from !== null && p.voices[voice].n && p.voices[voice].ago[0] < 0.034) got.push([beat, p.voices[voice].x[0]]);
    }
    return { from, voice, got };
  };
  const plain = run(null);
  assert.ok(plain.from !== null, 'a voice takes three beats');
  const at = plain.from + 5.5;
  const jumped = run(at);
  const after = ({ got }) => got.filter(([beat]) => beat > at + 0.1 && beat < at + 6).map(([beat, x]) => `${beat.toFixed(2)} ${x.toFixed(3)}`);
  assert.ok(after(plain).length >= 4, `${after(plain).length} strikes`);
  assert.deepEqual(after(jumped), after(plain), `the ${VOICES[plain.voice]} from beat ${plain.from.toFixed(1)}, a jump at ${at.toFixed(1)}`);
});

ok('every four bars are counted, and a drop, on the bar line', () => {
  const at = [];
  let was = 0;
  play(34, (bar) => ({ kick: FOUR, snare: '....x.......x...', part: bar >= 21 ? 'drop' : 'groove', ...(bar >= 21 ? { drop: 1 } : {}) }), { each({ p, pos }) { if (p.said.fours !== was) { was = p.said.fours; at.push(pos / 4); } } });
  // (after a drop off the song's own count of four, the next line but one is on it again)
  assert.deepEqual(at.map(Math.round), [4, 8, 12, 16, 20, 21, 25, 32]);
  for (const x of at) assert.ok(Math.abs(x - Math.round(x)) < 0.02, `on the line: ${x.toFixed(3)}`);
});

ok('a jump of the count in a drop leaves its loop whole', () => {
  // (the count jumps two beats on in the second bar of the drop: from there on the same hits lie half a bar further in its bars)
  const p = createPattern();
  const song = { pos: 0, bps: 2, slip: 0, songs: 1, bar: 0, part: 'groove', build: 0, rest: 0, quiet: false, held: false, drop: { no: 0, on: false, pos: -99 } };
  const kicks = 'x.....x...x.....';
  let off = 0;
  const seen = new Map();
  for (let i = 1; i < 26 * 120; i++) {
    const beat = (i / 60) * 2;
    song.slip = 0;
    if (beat >= 32 && song.drop.no === 0) song.drop = { no: 1, on: true, pos: 32 };
    if (beat >= 37.5 && !off) { off = 2; song.slip = 2; }
    song.pos = beat + off;
    song.bar = Math.floor(song.pos / 4) % 8;
    const [was, is] = [Math.floor((beat - 2 / 60 - 0.14) * 4), Math.floor((beat - 0.14) * 4)];
    p.step(song, is !== was && is >= 0 && kicks[is % 16] === 'x' ? [{ type: 'kick', amp: 1 }] : [], { bass: 0.5, cent: 0.4 });
    if (p.voices[0].n && p.voices[0].ago[0] < 0.034) { const at = Math.round((beat + 0.024 - p.voices[0].ago[0]) * 4); const bar = Math.floor(at / 16); if (!seen.has(bar)) seen.set(bar, new Set()); seen.get(bar).add(at % 16); }
  }
  for (let bar = 10; bar < 24; bar++) assert.deepEqual([...seen.get(bar) ?? []].sort((a, b) => a - b), [0, 6, 10], `bar ${bar} of the music`);
});

ok('held time holds it, time that runs back runs it back, and another song begins with nothing', () => {
  const seen = new Map();
  const p = play(12, broken, { each({ p: q, t, song }) { if (t > 20) seen.set(song.pos, JSON.stringify(q.voices.map((o) => [...o.x, ...o.ago].map((a) => a.toFixed(4))))); } });
  const song = { pos: 0, bps: 124 / 60, slip: 0, songs: 1, bar: 0, part: 'groove', build: 0, rest: 0, quiet: false, held: true, drop: { no: 0, on: false, pos: -99 } };
  let tried = 0;
  for (const [pos, was] of [...seen].reverse().slice(0, 60)) { song.pos = pos; p.step(song, []); assert.equal(JSON.stringify(p.voices.map((o) => [...o.x, ...o.ago].map((a) => a.toFixed(4)))), was); tried++; }
  assert.equal(tried, 60);
  p.step({ ...song, held: false, songs: 2 }, []);
  assert.ok(p.voices.every((o) => o.n === 0));
});

ok('a cell: full at its strike, a clean step less with every later one, dark again after the last', () => {
  const out = {};
  const levels = [];
  play(12, () => ({ kick: FOUR }), { each({ p, bar }) { if (bar >= 5 && bar < 7) levels.push(p.cell(out, 0, 4, { voices: 1 }).lit); } });
  const runs = levels.filter((l, i) => i === 0 || Math.abs(l - levels[i - 1]) > 1e-6).map((l) => +l.toFixed(3));
  assert.deepEqual(runs, [1, 0.5, 0.27, 0.14, 1, 0.5, 0.27, 0.14], 'it changes on the strikes alone');
  assert.ok(flash(0) === 1 && flash(0.5) < 0.12 && flash(-0.1) === 0);
});

ok('a wave comes later by whole steps, and a row of cells is lit one after another', () => {
  const at = [];
  const out = {};
  play(12, () => ({ kick: '........x.......' }), { each({ p, bar, pos }) { if (bar === 5) for (const lag of [0, 1, 2, 4]) if (p.cell(out, 4, 8, { voices: 1, lag }).ago < 0.036) at.push([lag, pos % 4]); } });
  for (const lag of [1, 2, 4]) assert.ok(Math.abs(at.find((a) => a[0] === lag)[1] - at.find((a) => a[0] === 0)[1] - lag / 4) < 0.04, `lag ${lag}: ${JSON.stringify(at.filter((a) => a[0] === lag))}`);
  const seen = new Set();
  play(12, () => ({ kick: FOUR }), { each({ p, bar }) { if (bar === 5) for (let i = 0; i < 8; i++) if (p.cell(out, i, 8, { voices: 1 }).lit === 1) seen.add(i); } });
  assert.deepEqual([...seen], [0, 2, 4, 6]);
});

ok('every strike is news once, for what listens to hits', () => {
  const got = { kick: 0, snare: 0, hat: 0, bass: 0 };
  play(16, broken, { each({ p, bar }) { if (bar >= 6 && bar < 14) for (const { type } of p.struck) got[type]++; } });
  assert.deepEqual([got.kick, got.snare, got.hat], [24, 16, 64]);
});

ok('the next strike is known before it falls', () => {
  let was = null;
  let checked = 0;
  play(12, broken, { each({ p, bar }) {
    const o = p.voices[0];
    if (bar >= 6 && was && o.ago[0] < was.ago) { assert.ok(was.soon < 0.04 && Math.abs(was.to - o.x[0]) < 1e-6); checked++; }
    was = { soon: o.soon, to: o.to, ago: o.ago[0] };
  } });
  assert.ok(checked > 10);
});

ok('through the page\'s own ears it is on the beat of a made-up song: within a frame', () => {
  const song = songOf({ bpm: 124, parts: [part('verse', 24, 0.14, { kick: FOUR, snare: BACK, hat: OFFS, deep: 24 })] });
  const score = createScore();
  const p = createPattern();
  const off = [];
  let last = 99;
  playRhythm(song, { rate: 60, each({ t, dt, events, director, V, rhythm, raw }) {
    score.step({ dt, u: { time: t, light: 1, loud: raw.loud }, director, vj: V, rhythm, events, cues: null, live: { raw, harmony: null } });
    p.step(score, events, raw);
    const o = p.voices[0];
    if (o.n && o.ago[0] < last && t > 24) { let best = 9; for (let k = 0; k < 96; k++) if (Math.abs(song.beatAt(k) - t) < Math.abs(best)) best = t - song.beatAt(k); off.push(best * 1000); }
    last = o.n ? o.ago[0] : 99;
  } });
  assert.ok(off.length > 30, `${off.length} strikes`);
  off.sort((a, b) => a - b);
  assert.ok(off[Math.floor(off.length * 0.05)] > -20 && off[Math.floor(off.length * 0.95)] < 34, `off by ${off[0].toFixed(0)} to ${off.at(-1).toFixed(0)} ms`);
});

const { patternWord } = await load('tsl/pattern.js');
const { debugOf } = await load('debug.js');

ok('the address\'s words that take a plus list read it as the address hands it on, the plus a space', () => {
  for (const [word, names] of [['pattern:sky+place', ['sky', 'place']], ['mix:city+beacons', null]]) {
    const search = `?vg-debug=${word}`;
    assert.deepEqual(debugOf(search).unknown, [], word);
    const read = new URLSearchParams(search).get('vg-debug');
    assert.ok(read.includes(' ') && !read.includes('+'), 'the address turns the plus into a space');
    if (names) assert.deepEqual(patternWord(read.slice('pattern:'.length)), names);
  }
  assert.deepEqual(patternWord('sky+place'), ['sky', 'place']);
  assert.equal(patternWord('sky nothing'), null);
});

console.log(`voidgarden-pattern: ${n} cases passed`);
