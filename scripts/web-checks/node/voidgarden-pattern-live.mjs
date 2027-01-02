/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the pattern in the picture (themes/voidgarden/tsl/pattern.js): the song brings it and takes it away, and the shaders are built once for both. While it does
// not run nothing of it is drawn or paid for; it comes with a strike and goes without one; what it stands in for makes way for it and is back afterwards.
// Run: node voidgarden-pattern-live.mjs [part of a case's name]. `VG_THEME` points it at another copy of the theme.
import assert from 'node:assert/strict';
import { writerOf } from './fixtures/bare-gpu.mjs';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const { PLAYERS, barsOf, patternShare, patternWord, placeRings, plays, runs, skyRings, stepPattern, viewOf } = await load('tsl/pattern.js');
const { createFigure, figureOf } = await load('proto/lights-forms.js');
const { fireLight, firePlay, fireReach } = await load('tsl/pattern-things.js');
const { read, words } = await import('./fixtures/tsl-numbers.mjs');
const { createViews } = await load('vj/patch-view.js');
const { ok } = cases(process.argv[2]);

const RATE = 60;
const FOUR = 'x...x...x...x...';
const BACK = '....x.......x...';
const OFFS = '..x...x...x...x.';
const house = { kick: FOUR, snare: BACK, hat: OFFS };

/** The page's context as far as the pattern asks: the scene's colours, the score, and what else has the picture. */
const page = () => {
  const colour = (hex) => S.uniform(new T.Color(hex));
  return {
    T, S, u: { colA: colour('#d03030'), colB: colour('#30a0d0'), colAccent: colour('#e0c040') },
    score: { pos: 0, bps: 2, slip: 0, songs: 1, bar: 0, part: 'groove', build: 0, rest: 0, beat: 1, quiet: false, held: false, drop: { no: 0, on: false, pos: 0 }, pattern: null, leads: false },
  };
};
/** `bars` of a song at 120 a minute: `tell(bar)` its drums as sixteenths and more of the score or of the frame (`light`). `each(now)` after every step. */
function play(ctx, bars, tell, each = () => {}) {
  const hits = [];
  for (let b = 0; b < bars; b++) for (const type of ['kick', 'snare', 'hat']) [...(tell(b)[type] ?? '')].forEach((c, i) => { if (c === 'x') hits.push([(b * 4 + i / 4) / 2 + 0.07, type]); });
  hits.sort((a, b) => a[0] - b[0]);
  let next = 0;
  for (let i = 1; i < bars * 2 * RATE; i++) {
    const t = i / RATE;
    const bar = Math.floor((t * 2) / 4);
    const own = tell(bar);
    Object.assign(ctx.score, { pos: t * 2, bar: bar % 8, part: own.part ?? 'groove', quiet: own.quiet ?? false });
    const events = [];
    while (next < hits.length && hits[next][0] <= t) events.push({ type: hits[next++][1], amp: 1 });
    if (own.turned && bar * 4 / 2 > t - 1.5 / RATE) events.push({ type: 'section', section: 'groove' });
    stepPattern(ctx, { events, u: { time: t, light: own.light ?? 1 }, live: { raw: { bass: 0.5, cent: 0.4 } }, vj: own.vj ?? null });
    each({ t, bar, at: (t * 2) / 4, events });
  }
}

ok('with no word of the address everything can play and the song decides; `off` builds none of it', () => {
  for (const name of PLAYERS) assert.ok(plays(name), name);
  assert.deepEqual(patternWord('on'), [...PLAYERS]);
  assert.deepEqual(patternWord('off'), []);
  assert.equal(patternWord('chase'), null);
});

ok('the song brings it and takes it away: what gives way for it is told a bar ahead', () => {
  const ctx = page();
  let from = null;
  let to = null;
  let led = null;
  play(ctx, 60, () => house, ({ at }) => {
    if (ctx.score.leads && led === null) led = at;
    if (runs(ctx) && from === null) from = at;
    if (!runs(ctx) && from !== null && to === null) to = at;
    assert.equal(ctx.score.pattern !== null, runs(ctx), 'the centre hears it only while it runs');
    if (runs(ctx)) assert.ok(ctx.score.leads);
  });
  assert.ok(from !== null && Math.abs(from - Math.round(from)) < 0.03 && Math.round(from) % 8 === 0, `it begins at ${from}`);
  assert.ok(to - from >= 15.9 && to - from <= 32.1, `${to - from} bars`);
  assert.ok(Math.abs(from - led - 1) < 0.04, `told at ${led}, on at ${from}`);
});

ok('it comes with its first strike and goes without a new flash, and is nothing at all afterwards', () => {
  const ctx = page();
  const view = viewOf(ctx, 'a thing', { voices: ['kick', 'snare'], n: 8 });
  const { on } = patternShare(ctx);
  let began = null;
  let ended = null;
  let was = 0;
  let still = 0;
  play(ctx, 60, () => house, ({ t }) => {
    if (runs(ctx) && began === null) began = t;
    if (!runs(ctx) && began !== null && ended === null) ended = t;
    if (began === null) assert.equal(on.value, 0);
    if (began !== null && ended === null && t > began + 0.2) assert.ok(on.value > 0.95, `${on.value} at ${t - began} s`);
    if (ended !== null && t < ended + 3) {
      assert.ok(on.value <= was, 'it only goes');
      assert.ok(view.hits().every((v) => v === 0), 'no flash as it goes');
      if (t > ended + 2.2) assert.equal(on.value, 0);
      if (on.value === 0) still++;
    }
    was = on.value;
  });
  assert.ok(ended !== null && still > 0);
});

ok('one thing asks for its cells once, however often it is built', () => {
  const ctx = page();
  const how = { voices: ['hat'], n: 6 };
  const stage = Object.create(ctx);
  stepPattern(ctx, { events: [], u: { time: 0, light: 1 }, live: null });
  assert.equal(viewOf(stage, 'stars', how), viewOf(ctx, 'stars', how));
  assert.notEqual(viewOf(ctx, 'stars', how), viewOf(ctx, 'sea', how));
});

ok('a thing that plays the hats plays the kick between the beats where the song has none', () => {
  const seen = (tell) => {
    const ctx = page();
    const view = viewOf(ctx, 'a thing', { voices: ['hat|kick'], n: 8 });
    const steps = new Set();
    let was = 9; // (as it comes the last strike may still be fading)
    play(ctx, 14, () => tell, ({ at }) => { if (!runs(ctx)) return; const [hit] = view.hits(); if (hit > was) steps.add(Math.round((at % 1) * 16) % 16); was = hit; });
    return [...steps].sort((a, b) => a - b);
  };
  assert.deepEqual(seen(house), [2, 6, 10, 14]);
  assert.deepEqual(seen({ kick: FOUR, snare: BACK }), [2, 6, 10, 14]);
  assert.deepEqual(seen({ kick: FOUR, snare: BACK, hat: '...x...x...x...x' }), [3, 7, 11, 15]);
});

ok('the cable of a thing the pattern plays rests while it runs and is back without a jump; the others go on', () => {
  const views = createViews();
  const names = ['ground', 'world', 'camera'];
  const patch = { live: true, loud: 'ground', cabled: (name) => names.includes(name), get: () => 0.8, sourceOf: () => 'kick', since: () => 0, count: () => 3 };
  const frame = { patch, u: { loud: 0.5, bass: 0.5 }, events: names.map((target) => ({ type: 'patch', target, amp: 1 })), director: { groove: { energy: 0.5 } }, dt: 0 };
  const bass = (name) => views.levelsFor(name, frame).bass;
  const kicks = (name) => views.frameFor(name, frame).events.filter((e) => e.type === 'kick').length;
  const free = names.map(bass);
  assert.deepEqual(names.map(kicks), [1, 1, 1]);
  views.rest = 1;
  assert.deepEqual(names.map(kicks), [0, 0, 1]);
  assert.ok(bass('ground') < free[0] * 0.4 && bass('world') < free[1] * 0.4);
  assert.equal(bass('camera'), free[2]);
  let was = bass('ground');
  for (let k = 1; k >= 0; k -= 0.05) { views.rest = k; assert.ok(bass('ground') >= was && bass('ground') - was < 0.06); was = bass('ground'); }
  views.rest = 0;
  assert.deepEqual(names.map(bass), free);
});

ok('the lights\' own round of sixteen beats rests while it runs, and begins again with the next round', () => {
  const pattern = { runs: false, cell(o) { Object.assign(o, { now: 0.7, lit: 1, voice: 0, ago: 0.1 }); } };
  const figure = figureOf({ bright: 0.5, bass: 0.5, tempo: 0.5, dense: 0.5, loud: 0.5 }, null, 3);
  const fig = createFigure(figure, 'jump', 0.24, false, pattern);
  const round = (from) => { const seen = { full: 0, dark: [], cut: 1, share: 0 }; for (let b = from; b < from + 16; b += 0.125) { const a = fig.to(b); seen.full += a.full; seen.dark.push(a.dark); seen.cut = Math.min(seen.cut, a.cut); seen.share = Math.max(seen.share, a.share); } return seen; };
  const own = round(16);
  assert.ok(own.full > 0 && own.cut < 0.5 && own.share > 0.5, 'its own round fills up, holds its breath and burns whole');
  pattern.runs = true;
  const led = round(32);
  assert.deepEqual([led.full, led.cut, led.share, new Set(led.dark).size], [0, 1, 0, 1], 'under the pattern the place stays as far back as it stepped');
  assert.equal(fig.of(3, 8)[0], 0.7);
  for (let b = 48; b < 58; b += 0.125) fig.to(b);
  pattern.runs = false;
  let burns = 0;
  for (let b = 58; b < 64; b += 0.125) burns += fig.to(b).full;
  assert.equal(burns, 0, 'the round it goes in is not finished by a burst');
  assert.ok(round(64).full > 0);
});

ok('the arches\' fires burn where the loop strikes, and walk on with the snare again when it goes', () => {
  const ctx = page();
  const own = 0.4;
  assert.equal(firePlay(ctx, 3, own), own, 'nothing of it while it does not run');
  const seen = new Set();
  let least = 9;
  play(ctx, 16, () => house, ({ at }) => { if (!runs(ctx) || at < 9) return; const all = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => firePlay(ctx, n, own)); seen.add(all.indexOf(Math.max(...all))); least = Math.min(least, Math.max(...all) - Math.min(...all)); });
  assert.ok(seen.size >= 3, `${seen.size} of 8 fires led`);
  assert.ok(least > 0.2, 'one always stands out');
});

ok('the light of a fire that is struck goes up its whole arch, and near the fire it burns nothing out', () => {
  const light = (leap, d) => read(fireReach(words, words.float(leap), words.float(d * d)))[0];
  for (const d of [0, 6, 20, 45]) assert.ok(Math.abs(light(0, d) - 360 / (d * d + 70)) < 1e-9, `at rest it is the lamp it was (${light(0, d)})`);
  for (const d of [25, 45, 60]) assert.ok(light(1, d) > 3 * light(0, d), `${d} units off it is ${(light(1, d) / light(0, d)).toFixed(1)} times as bright as one at rest`);
  assert.ok(light(1, 0) <= light(0, 0), `at the fire itself ${light(1, 0).toFixed(1)} of ${light(0, 0).toFixed(1)}`);
  for (let l = 0; l < 1; l += 0.1) assert.ok(light(l + 0.1, 45) > light(l, 45), 'higher is brighter all the way up');
});

ok('the fire that is struck leaps up in the colour of the voice that struck it, over the others, and all are fires again when the pattern goes', () => {
  const ctx = page();
  const { burns } = fireLight(ctx, S.vec3(1, 0.5, 0.2));
  const { of } = patternShare(ctx);
  const seen = new Set();
  let struck = 0;
  let after = null;
  play(ctx, 60, () => house, ({ at, events }) => {
    for (let k = 0; k < 8; k++) firePlay(ctx, k, 0.4);
    if (!runs(ctx)) { if (struck && after === null && patternShare(ctx).share === 0) after = burns.array.map((v) => v.w); return; }
    if (after !== null || !events.length || patternShare(ctx).share < 0.99) return;
    const leaps = burns.array.map((v) => v.w);
    const high = leaps.indexOf(Math.max(...leaps));
    const { x, y, z } = burns.array[high];
    assert.ok(leaps[high] > 0.8, `the highest stands at ${leaps[high].toFixed(2)} at ${at}`);
    assert.ok([...leaps].sort((a, b) => a - b)[3] < 0.35, `half of them burn low (${leaps.map((v) => v.toFixed(2))})`);
    const voice = of.findIndex(({ value }) => Math.hypot(value.r - x, value.g - y, value.b - z) < 0.02);
    assert.ok(voice >= 0, 'it wears a colour of the pattern');
    seen.add(voice);
    struck++;
  });
  assert.ok(struck > 40, `${struck} strikes seen`);
  assert.equal(seen.size, 3, `the colours of ${[...seen]}`);
  assert.ok(after !== null && after.every((v) => v === 0), `none stands higher when it has gone (${after})`);
});

ok('a big show that is on keeps the picture: the pattern waits for its end', () => {
  const ctx = page();
  ctx.fold = { on: true };
  play(ctx, 20, () => house, () => assert.equal(runs(ctx), false));
  ctx.fold.on = false;
});

ok('a new part of the song is told to the rule: it goes at the next phrase line after sixteen bars', () => {
  const run = (tell) => { const ctx = page(); let from = null; let to = null; play(ctx, 60, tell, ({ at }) => { if (runs(ctx) && from === null) from = at; if (!runs(ctx) && from !== null && to === null) to = at; }); return [from, to]; };
  const [from] = run(() => house);
  const [, to] = run((b) => ({ ...house, turned: b === Math.round(from) + 15 }));
  assert.equal(Math.round(to - from), 16);
});

ok('a scene whose time is over ends it at the next phrase line from sixteen bars on, also in a drop that keeps the scene for its phrase', () => {
  const run = (tell) => { const ctx = page(); let from = null; let to = null; play(ctx, 60, tell, ({ at }) => { if (runs(ctx) && from === null) from = at; if (!runs(ctx) && from !== null && to === null) to = at; }); return [from, to]; };
  const [from, long] = run(() => house);
  const over = Math.round(from) + 9;
  const [, to] = run((b) => ({ ...house, vj: { sceneLeft: b < over ? 40 - b : 3, sceneOwed: b >= over } }));
  assert.ok(long - from > 17, `left alone it has ${(long - from).toFixed(1)} bars`);
  assert.equal(Math.round(to - from), 16);
});

ok('Motion still keeps the picture it had, Motion calm the steps without the flash', () => {
  const ctx = page();
  const view = viewOf(ctx, 'a thing', { voices: ['kick'], n: 8 });
  let most = 0;
  play(ctx, 14, () => ({ ...house, light: 0.5 }), () => { most = Math.max(most, ...view.hits()); });
  assert.ok(most > 0 && most <= 0.25, `${most}`);
  const { on } = patternShare(ctx);
  const was = on.value;
  play(ctx, 2, () => ({ ...house, light: 0 }));
  assert.equal(on.value, was);
});

ok('a still has nothing of the pattern that runs, and live it goes on', () => {
  const ctx = page();
  const { on, one } = patternShare(ctx);
  let stills = 0;
  play(ctx, 24, () => house, ({ t }) => {
    if (!runs(ctx) || on.value < 0.95 || stills > 3) return;
    // (its time is the still's own, long before the one that is played)
    stepPattern(ctx, { events: [], u: { time: 2, light: 1 }, live: null, vj: null, whole: true });
    assert.deepEqual([on.value, one.value, patternShare(ctx).share, runs(ctx), ctx.score.pattern, ctx.score.leads], [0, 0, 0, false, null, false], `at ${t}`);
    stills++;
  });
  assert.ok(stills > 3, 'it runs on after each');
});

ok('while it does not run the tube hears every hit, while it runs the bar\'s first alone', () => {
  const ctx = page();
  const events = [{ type: 'kick', amp: 1 }];
  assert.equal(barsOf(ctx, events), events);
  let heard = 0;
  let bars = 0;
  play(ctx, 24, () => house, ({ bar }) => { if (runs(ctx) && bar < 24) { heard += barsOf(ctx, events).filter((e) => e.type === 'kick').length; bars = Math.max(bars, bar - 7); } });
  assert.ok(bars > 8 && Math.abs(heard - bars) <= 1, `${heard} in ${bars} bars`);
});

/** The text of a program that paints with `paint(rgb, p)`. */
function textOf(tier, ctx, paint) {
  const m = new T.MeshBasicNodeMaterial();
  m.colorNode = S.Fn(() => S.vec4(paint(S.positionWorld.mul(0.1), S.positionWorld), 1))();
  const mesh = new T.Mesh(new T.PlaneGeometry(1, 1), m);
  return writerOf(T, tier)(mesh).fragmentShader;
}

for (const tier of ['webgpu', 'webgl2']) {
  ok(`its cells are asked for in a branch that is not taken while it does not run (${tier})`, () => {
    for (const [name, paint] of [['the place', (ctx) => placeRings(ctx)], ['the sky', (ctx) => skyRings(ctx)]]) {
      const ctx = page();
      const text = textOf(tier, ctx, paint(ctx));
      const main = text.slice(text.lastIndexOf('main'));
      const first = main.indexOf('if (');
      const steps = main.indexOf('step(');
      assert.ok(first >= 0 && steps >= 0, `${name}: a branch and the cells`);
      assert.ok(first < steps, `${name}: the cells stand in the branch`);
    }
  });
}

ok('while the wheel of drops is there the cells and the place step back', () => {
  const heard = (wheel) => {
    const ctx = page();
    ctx.wheel = wheel;
    const view = viewOf(ctx, 'a thing', { voices: ['kick', 'snare'], n: 8 });
    let cells = 0;
    play(ctx, 40, () => house, () => { cells += view.hits().reduce((sum, v) => sum + v, 0); });
    return { cells, place: patternShare(ctx).back.value };
  };
  const [alone, under] = [heard(0), heard(1)];
  assert.ok(alone.cells > 1 && alone.place === 1, `${alone.cells}, ${alone.place}`);
  assert.ok(under.cells > 0 && under.cells < alone.cells * 0.25, `the cells flash ${(under.cells / alone.cells).toFixed(2)} as bright`);
  assert.ok(under.place < 0.6, `the place is ${under.place} as bright`);
});

console.log(`voidgarden-pattern-live: ${n} cases passed`);
