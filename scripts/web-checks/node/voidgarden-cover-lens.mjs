/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the theme Void Garden's cover lens (themes/voidgarden/layers/cover-lens.js, cover-effects.js,
// the offer in vj/conductor.js, the word in debug.js): the seeded lens pick never returns it, the conductor offers it
// only with a cover in hand at Full, at most once every 120 s with one of six effects (duotone, halftone, tiles, tint,
// kaleido, reflect) and moves no other pick, the director takes the lens's shape when slot 1 gives one (the tint and the
// reflection need none, the kaleidoscope waits for one), holds it its bars (twice as long for the tint and the reflection),
// follows the beats for the tiles and the sections and bars for the kaleidoscope's wedges, draws a form lens's own outline,
// lies where the lens is in every shape, and shows nothing on a still, in Calm, at Still or while muted. Run: node voidgarden-cover-lens.mjs
import assert from 'node:assert/strict';
import { onNumbers } from './fixtures/stand-ins.mjs';
import { cases, n } from './tally.mjs';

const THEME = '../../../bins/svolderd/web/themes/voidgarden';
const load = (path) => import(`${THEME}/${path}`);

const { okLater: ok } = cases(process.argv[2]);

const {
  STYLES, SHAPES, lensOfStyle, pickExtraLens, pickLens, rankLenses, shapeSdf,
} = await load('layers/lens.js');
const {
  COVER_EFFECTS, COVER_GAP_S, GLASS, barsFor, coverEffectOf, needsLens,
} = await load('layers/cover-effects.js');
const {
  COVER_BARS, createCoverLens, glassOf, lensHeld, lensUsable, placePass, reflectAllowed,
} = await load('layers/cover-lens.js');
const { OWN_SHAPES, createCoverLensMaterial } = await load('tsl/cover-lens.js');
const { GLASS_ON } = await load('tsl/lens-forms.js');
const { createVj } = await load('vj/conductor.js');
const { createMemory } = await load('vj/memory.js');
const { CATEGORIES } = await load('vj/categories.js');
const { debugOf } = await load('debug.js');

const ALL = Object.freeze({ drift: 1, vjfx: true });

/** The conductor on a hand-made director at 120 bpm, stepped at 30 a second for `seconds`; every event it pushed,
 * with its time. `cover` and `level` are the input's. */
function play({
  seed = 5, seconds = 1500, cover = true, level = 1, force = null, newTrackAt = null,
} = {}) {
  const vj = createVj({ seed, memory: createMemory(), force });
  const d = {
    seed, beat: 0.01, bpm: 120, section: 'groove', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy: 0.6, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => seed + w * 1.3,
  };
  const values = { loud: 0.6, flux: 0.2 };
  const out = [];
  const dt = 1 / 30;
  for (let i = 0; i < seconds * 30; i++) {
    d.beat += (dt * d.bpm) / 60;
    if (newTrackAt !== null && i % (newTrackAt * 30) === 0 && i > 0) d.seed += 1;
    const events = [];
    // what was on when the step began: the offer's guard reads that, before this step's own moment starts
    const busy = Boolean(vj.V.moment.kind || vj.V.warp.kind || vj.V.journey.kind || vj.V.drift.on);
    vj.step(dt, {
      director: d, values, events, level, afford: ALL, wallMs: i * dt * 1000, gapS: 0, jump: () => {}, cover,
    });
    for (const e of events) out.push({ at: i * dt, busy, part: vj.V.part, ...e });
  }
  return out;
}
const offers = (events) => events.filter((e) => e.type === 'vj-cover-lens');

await ok('pickLens, rankLenses, lensOfStyle and the extra slots never return the cover lens (10000 seeds)', async () => {
  assert.ok(!STYLES.includes('cover') && !SHAPES.includes('cover'), 'it is not a style or a shape');
  assert.ok(!CATEGORIES.lens.includes('cover'), 'the VJ\'s lens swaps do not name it either');
  const sections = ['intro', 'build', 'drop', 'break'];
  let picked = 0;
  for (let seed = 1; seed <= 10000; seed++) {
    const section = sections[seed % 4];
    const args = { seed, index: seed % 7, section, noisy: (seed % 11) / 10, energy: (seed % 13) / 12 };
    const pick = pickLens(args);
    if (pick) { picked++; assert.ok(STYLES.includes(pick.style), `${seed}: ${pick.style}`); }
    for (const s of rankLenses(args)) assert.ok(STYLES.includes(s));
    if (seed % 50 === 0) {
      assert.ok(STYLES.includes(lensOfStyle({ ...args, style: STYLES[seed % STYLES.length] }).style));
      assert.ok(STYLES.includes(pickExtraLens({ ...args, slot: 1 }).style));
    }
  }
  assert.ok(picked > 3000, `the sample picks lenses (${picked})`);
});

await ok('the conductor offers the cover lens with a cover in hand: at most once every 120 s, 2 to 4 bars, six effects', async () => {
  assert.equal(COVER_GAP_S, 120);
  let all = [];
  for (const seed of [3, 5, 8, 13]) {
    const got = offers(play({ seed }));
    assert.ok(got.length >= 3, `seed ${seed}: offers over 25 minutes (${got.length})`);
    for (let i = 0; i < got.length; i++) {
      assert.ok(COVER_EFFECTS.includes(got[i].effect), got[i].effect);
      assert.ok(got[i].bars >= COVER_BARS[0] && got[i].bars <= COVER_BARS[1] && Number.isInteger(got[i].bars), `${got[i].bars} bars`);
      if (i > 0) assert.ok(got[i].at - got[i - 1].at >= COVER_GAP_S - 1e-6, `seed ${seed}: ${got[i].at - got[i - 1].at} s apart`);
    }
    all = all.concat(got);
  }
  for (const effect of COVER_EFFECTS) assert.ok(all.some((e) => e.effect === effect), `${effect} is offered`);
});

await ok('no offer in a build (the guard on the part)', async () => {
  const run = play({ force: { part: 'build' } });
  assert.equal(offers(run).length, 0, 'forced build: none');
  assert.ok(offers(play({ force: { part: 'groove' } })).length >= 3, 'the same run in a groove does offer');
});

await ok('no offer while a moment, a warp, a journey or a drift is on (the guard on V)', async () => {
  let seen = 0;
  for (const force of [{ moment: 'bullet' }, { warp: 'streaks' }, { journey: 'approach' }, { moment: 'drift' }, { warp: 'drift' }]) {
    const run = play({ force, seconds: 3000 });
    seen += offers(run).length;
    for (const e of offers(run)) assert.equal(e.busy, false, `${JSON.stringify(force)}: an offer at ${e.at} s with an effect on`);
  }
  assert.ok(seen >= 3, `the forced runs still offer between their effects (${seen})`);
});

await ok('a track change does not reset the 120 s gap', async () => {
  // a new seed every 40 s: each track's own 30 s head start must not undercut the gap between two offers
  for (const seed of [3, 5, 8]) {
    const got = offers(play({ seed, seconds: 3000, newTrackAt: 40 }));
    assert.ok(got.length >= 2, `seed ${seed}: offers (${got.length})`);
    for (let i = 1; i < got.length; i++) assert.ok(got[i].at - got[i - 1].at >= COVER_GAP_S - 1e-6, `seed ${seed}: ${got[i].at - got[i - 1].at} s apart`);
  }
});

await ok('no offer without a cover, at Calm or at Still', async () => {
  assert.equal(offers(play({ cover: false })).length, 0, 'no cover');
  assert.equal(offers(play({ level: 0.5 })).length, 0, 'Calm');
  assert.equal(offers(play({ level: 0 })).length, 0, 'Still');
});

await ok('offering the cover lens moves no other pick of the VJ, and the same seed offers the same', async () => {
  const strip = (events) => events.filter((e) => e.type !== 'vj-cover-lens').map((e) => JSON.stringify(e));
  assert.deepEqual(strip(play({ seed: 8 })), strip(play({ seed: 8, cover: false })));
  assert.deepEqual(offers(play({ seed: 8 })), offers(play({ seed: 8 })));
});

await ok('the word cover-lens:<effect> is read by the debug words and known to the readout', async () => {
  for (const effect of COVER_EFFECTS) {
    assert.equal(coverEffectOf(`cover-lens:${effect}`), effect);
    const asked = debugOf(`?vg-debug=cover-lens:${effect}`);
    assert.equal(asked.coverLens, effect);
    assert.deepEqual(asked.unknown, []);
  }
  assert.equal(coverEffectOf('cover-lens:swirl'), null);
  assert.equal(debugOf('?vg-debug=cover-lens:swirl').coverLens, null);
  assert.deepEqual(debugOf('?vg-debug=cover-lens:swirl').unknown, ['cover-lens:swirl']);
  assert.equal(debugOf('?vg-debug=rest').coverLens, null);
});

/** A lens state as the director's `state` (slot 1) shows it. */
const lensOn = (o = {}) => ({
  on: true, amt: 1, shapeName: 'hexagon', cx: 0.3, cy: 0.6, r: 0.2, rot: 1.1, ph: 2.5, ...o,
});
const bar = (beat) => ({ type: 'beat', beat });
const offer = (effect = 'tiles', bars = 3) => ({ type: 'vj-cover-lens', effect, bars });
const LIVE = { live: true };

await ok('lensUsable: a lens that is on and mostly faded in, and not a frame-wide, edge or strip shape', async () => {
  assert.equal(lensUsable(lensOn()), true);
  assert.equal(lensUsable(null), false);
  assert.equal(lensUsable(lensOn({ on: false })), false);
  assert.equal(lensUsable(lensOn({ amt: 0.3 })), false);
  for (const shapeName of ['full', 'strips', 'letterbox']) assert.equal(lensUsable(lensOn({ shapeName })), false, shapeName);
  // the morphing forms are drawn by their own outline: the cover sits in them
  const { FORM_SHAPES: FORMS } = await load('layers/lens-forms.js');
  assert.ok(FORMS.includes('star') && FORMS.includes('blob'), 'star and blob are forms too (their outline morphs into the others)');
  for (const shapeName of FORMS) {
    assert.equal(lensHeld(lensOn({ shapeName })), true, `${shapeName} is held`);
    assert.equal(lensUsable(lensOn({ shapeName })), true, shapeName);
  }
  for (const shapeName of SHAPES.filter((s) => !['full', 'strips', 'letterbox'].includes(s))) {
    assert.equal(lensUsable(lensOn({ shapeName })), true, shapeName);
  }
});

await ok('an offer takes slot 1\'s shape and place, holds its bars, then fades out', async () => {
  const c = createCoverLens();
  const lens = lensOn();
  c.step(0.03, { ...LIVE, events: [offer('halftone', 3)], lens });
  assert.equal(c.state.on, true);
  assert.equal(c.state.effect, COVER_EFFECTS.indexOf('halftone'));
  assert.equal(c.state.shape, SHAPES.indexOf('hexagon'));
  assert.deepEqual([c.state.cx, c.state.cy, c.state.r, c.state.rot, c.state.ph], [0.3, 0.6, 0.2, 1.1, 2.5]);
  for (let i = 0; i < 10; i++) c.step(0.03, { ...LIVE, events: [], lens });
  assert.ok(c.state.amt > 0.9, `faded in (${c.state.amt})`);
  lens.cx = 0.7;
  c.step(0.03, { ...LIVE, events: [], lens });
  assert.equal(c.state.cx, 0.7, 'it follows the moving lens');
  c.step(0.03, { ...LIVE, events: [bar(0)], lens });
  c.step(0.03, { ...LIVE, events: [bar(4)], lens });
  assert.equal(c.state.on, true, 'two bars of three');
  c.step(0.03, { ...LIVE, events: [bar(8)], lens });
  assert.equal(c.state.on, false, 'the third bar ends it');
  for (let i = 0; i < 60; i++) c.step(0.03, { ...LIVE, events: [], lens });
  assert.equal(c.state.amt, 0);
  assert.equal(c.busy, false);
});

await ok('an offer waits up to 8 bars for a lens to give it a shape, then is let go', async () => {
  const c = createCoverLens();
  c.step(0.03, { ...LIVE, events: [offer()], lens: null });
  assert.equal(c.state.on, false);
  assert.equal(c.busy, true, 'the pass is kept ready while an offer waits');
  for (let b = 0; b < 3; b++) c.step(0.03, { ...LIVE, events: [bar(b * 4)], lens: null });
  c.step(0.03, { ...LIVE, events: [], lens: lensOn() });
  assert.equal(c.state.on, true, 'the lens arrives in time');
  const d = createCoverLens();
  d.step(0.03, { ...LIVE, events: [offer()], lens: null });
  for (let b = 0; b < 8; b++) d.step(0.03, { ...LIVE, events: [bar(b * 4)], lens: null });
  assert.equal(d.busy, false, 'let go after 8 bars');
  d.step(0.03, { ...LIVE, events: [], lens: lensOn() });
  assert.equal(d.state.on, false);
});

await ok('the tiles shuffle on beat events, only while it shows, never free-running', async () => {
  const c = createCoverLens();
  const lens = lensOn();
  for (let i = 0; i < 40; i++) c.step(0.03, { ...LIVE, events: [], lens });
  assert.equal(c.state.seed, 0, 'idle: nothing moves');
  c.step(0.03, { ...LIVE, events: [offer('tiles', 4)], lens });
  const s0 = c.state.seed;
  for (let i = 0; i < 100; i++) c.step(0.03, { ...LIVE, events: [], lens });
  assert.equal(c.state.seed, s0, 'time alone does not shuffle');
  c.step(0.03, { ...LIVE, events: [bar(1)], lens });
  c.step(0.03, { ...LIVE, events: [bar(2)], lens });
  assert.equal(c.state.seed, s0 + 2, 'one shuffle a beat');
});

await ok('a still, a missing VJ, Calm, Still and a mute show nothing; the lens running out takes the cover with it', async () => {
  const lens = lensOn();
  const refused = (input) => {
    const c = createCoverLens();
    c.step(0.03, { events: [offer()], lens, ...input });
    for (let i = 0; i < 20; i++) c.step(0.03, { events: [], lens, ...input });
    return c;
  };
  assert.equal(refused({ live: false }).state.on, false, 'not a live frame (a still)');
  assert.equal(refused({ live: true, calm: true }).state.amt, 0, 'Calm');
  assert.equal(refused({ live: true, mute: true }).state.amt, 0, 'muted or paused');
  const c = createCoverLens();
  c.step(0.03, { ...LIVE, events: [offer('duotone', 4)], lens });
  assert.equal(c.state.on, true);
  c.step(0.03, { ...LIVE, events: [], lens: lensOn({ on: false }) });
  assert.equal(c.state.on, false, 'slot 1 stopped: the cover stops');
  const k = createCoverLens();
  k.step(0.03, { ...LIVE, events: [offer('duotone', 4)], lens });
  k.step(0.03, { live: true, calm: true, events: [], lens });
  assert.equal(k.state.on, false, 'Calm arriving ends it');
});

await ok('forced (the debug word): on with the effect, in the lens\'s shape or a drifting circle, and only on live frames', async () => {
  const c = createCoverLens();
  c.force('tiles');
  c.step(0.03, { live: false, events: [], lens: null });
  assert.equal(c.state.on, false, 'a still shows nothing, even forced');
  c.step(0.03, { ...LIVE, events: [], lens: null });
  assert.equal(c.state.on, true);
  assert.equal(c.state.effect, COVER_EFFECTS.indexOf('tiles'));
  assert.equal(c.state.shape, 1, 'a circle of its own with no lens');
  c.step(0.03, { ...LIVE, events: [], lens: lensOn() });
  assert.equal(c.state.shape, SHAPES.indexOf('hexagon'), 'then the lens\'s shape');
  for (let i = 0; i < 1000; i++) c.step(0.03, { ...LIVE, events: [bar(i)], lens: null });
  assert.equal(c.state.on, true, 'held for as long as the word stands');
  c.force(null);
  c.step(0.03, { ...LIVE, events: [], lens: null });
  assert.equal(c.state.on, false);
});

await ok('six names in the shader\'s order; the tint and the reflection need no lens, the others do', async () => {
  assert.deepEqual([...COVER_EFFECTS], ['duotone', 'halftone', 'tiles', 'tint', 'kaleido', 'reflect']);
  assert.deepEqual(COVER_EFFECTS.filter(needsLens), ['duotone', 'halftone', 'tiles', 'kaleido']);
  assert.equal(barsFor('tint', 3), 6);
  assert.equal(barsFor('reflect', 4), 8);
  assert.equal(barsFor('kaleido', 4), 4);
  assert.equal(coverEffectOf('cover-lens:reflect'), 'reflect');
});

/** Steps `c` through `bars` bars of four beats each (a beat event each), then returns. */
const bars = (c, n, lens, extra = {}) => {
  for (let b = 0; b < n; b++) {
    for (let k = 0; k < 4; k++) c.step(0.25, { ...LIVE, ...extra, events: [bar(b * 4 + k)], lens });
  }
};

await ok('tint and reflect show with no lens at all, held 4 to 8 bars; the kaleidoscope waits for a lens and holds 2 to 4', async () => {
  for (const [name, offered, held] of [['tint', 2, 4], ['tint', 4, 8], ['reflect', 3, 6], ['reflect', 4, 8]]) {
    const c = createCoverLens();
    c.step(0.03, { ...LIVE, events: [offer(name, offered)], lens: null });
    assert.equal(c.state.on, true, `${name} starts with no lens`);
    assert.equal(c.state.effect, COVER_EFFECTS.indexOf(name));
    let seen = 0;
    while (c.state.on && seen < 20) { bars(c, 1, null); seen++; }
    assert.equal(seen, held, `${name} offered for ${offered} is held ${held} bars`);
  }
  const k = createCoverLens();
  k.step(0.03, { ...LIVE, events: [offer('kaleido', 3)], lens: null });
  assert.equal(k.state.on, false, 'the kaleidoscope waits for a lens');
  assert.equal(k.busy, true);
  k.step(0.03, { ...LIVE, events: [], lens: lensOn() });
  assert.equal(k.state.on, true);
  let seen = 0;
  while (k.state.on && seen < 20) { bars(k, 1, lensOn()); seen++; }
  assert.equal(seen, 3, 'the kaleidoscope is held the offered bars');
  // a running tint does not end with a lens; a running kaleidoscope does
  const t = createCoverLens();
  t.step(0.03, { ...LIVE, events: [offer('tint', 2)], lens: lensOn() });
  t.step(0.03, { ...LIVE, events: [], lens: lensOn({ on: false }) });
  assert.equal(t.state.on, true, 'the tint outlives a lens');
  const q = createCoverLens();
  q.step(0.03, { ...LIVE, events: [offer('kaleido', 2)], lens: lensOn() });
  q.step(0.03, { ...LIVE, events: [], lens: lensOn({ on: false }) });
  assert.equal(q.state.on, false, 'the kaleidoscope goes with its lens');
});

await ok('one that a drop interrupts comes back for the bars it had left', async () => {
  const alone = { alone: true };
  for (const [name, offered, held] of [['tint', 4, 8], ['reflect', 3, 6], ['halftone', 4, 4]]) {
    const lens = needsLens(name) ? lensOn() : null;
    const c = createCoverLens();
    c.step(0.03, { ...LIVE, events: [offer(name, offered)], lens });
    bars(c, 2, lens);
    for (let i = 0; i < 3; i++) c.step(0.03, { ...LIVE, events: [bar(i * 4)], lens, room: alone });
    assert.equal(c.state.on, false, `${name} gives way to the drop`);
    c.step(0.03, { ...LIVE, events: [], lens });
    assert.equal(c.state.on, true, `${name} is back after it`);
    assert.equal(c.state.effect, COVER_EFFECTS.indexOf(name));
    let seen = 0;
    while (c.state.on && seen < 30) { bars(c, 1, lens); seen++; }
    assert.equal(seen, held - 2, `${name}: ${held} bars, 2 of them before the drop`);
  }
});

await ok('Still, Calm, mute, pause and silence give no tint, kaleidoscope or reflection', async () => {
  for (const effect of ['tint', 'kaleido', 'reflect']) {
    for (const input of [{ live: false }, { live: true, calm: true }, { live: true, mute: true }]) {
      const c = createCoverLens();
      c.step(0.03, { events: [offer(effect, 3)], lens: lensOn(), ...input });
      for (let i = 0; i < 30; i++) c.step(0.03, { events: [], lens: lensOn(), ...input });
      assert.equal(c.state.amt, 0, `${effect} ${JSON.stringify(input)}`);
      assert.equal(c.busy, false);
    }
    const c = createCoverLens();
    c.step(0.03, { ...LIVE, events: [offer(effect, 4)], lens: lensOn() });
    for (let i = 0; i < 30; i++) c.step(0.03, { ...LIVE, events: [], lens: lensOn() });
    assert.ok(c.state.amt > 0.9, `${effect} shows`);
    c.step(0.03, { live: true, mute: true, events: [], lens: lensOn() });
    assert.equal(c.state.on, false, `${effect}: a mute ends it at once`);
  }
});

await ok('the reflection is not offered nor shown where the tier gives it up (reflect: false)', async () => {
  const c = createCoverLens();
  c.step(0.03, { ...LIVE, events: [offer('reflect', 3)], lens: null, reflect: false });
  assert.equal(c.state.on, true, 'where the reflection is off the offer takes the tint');
  assert.equal(c.effectName, 'tint');
  const k = createCoverLens();
  k.force('reflect');
  k.step(0.03, { ...LIVE, events: [], lens: null, reflect: true });
  assert.equal(k.state.on, true);
  k.step(0.03, { ...LIVE, events: [], lens: null, reflect: false });
  assert.equal(k.state.on, false, 'a tier that gives the reflection up ends a running one');
  const t = createCoverLens();
  t.step(0.03, { ...LIVE, events: [offer('tint', 3)], lens: null, reflect: false });
  assert.equal(t.state.on, true, 'the tint stays on every tier');
});

await ok('the reflection is not offered nor held in the sky and space worlds, the others as before', async () => {
  assert.equal(reflectAllowed(null, false, 'sky'), false);
  assert.equal(reflectAllowed(null, false, 'space'), false);
  for (const kind of ['ground', 'tunnel', 'water', null]) assert.equal(reflectAllowed(null, false, kind), true, String(kind));
  const c = createCoverLens();
  c.step(0.03, { ...LIVE, events: [offer('reflect', 3)], lens: null, reflect: reflectAllowed(null, false, 'sky') });
  assert.equal(c.effectName, 'tint', 'the offer in the sky takes the tint');
  const k = createCoverLens();
  k.force('reflect');
  k.step(0.03, { ...LIVE, events: [], lens: null, reflect: reflectAllowed(null, false, 'ground') });
  assert.equal(k.state.on, true);
  k.step(0.03, { ...LIVE, events: [], lens: null, reflect: reflectAllowed(null, false, 'space') });
  assert.equal(k.state.on, false, 'a world change to space ends a running reflection');
});

await ok('a cover-card still does not depend on the stills drawn before it: reset, force, step and at give equal state', async () => {
  const card = () => {
    const c = createCoverLens();
    return () => {
      c.reset();
      c.force('kaleido');
      c.step(0, { live: true, events: [], lens: lensOn() });
      c.at(20, lensOn());
      const { wedges, vary, turn, rough, off } = c.state;
      return { wedges, vary, turn, rough, off };
    };
  };
  const still = card();
  const first = still();
  for (let i = 0; i < 4; i++) assert.deepEqual(still(), first, `still ${i + 2}`);
});

await ok('the kaleidoscope: 3 to 8 wedges seeded per appearance, changed only on a section or a bar start; the same events give the same numbers', async () => {
  const run = (name, evAt) => {
    const c = createCoverLens();
    const lens = lensOn();
    c.step(0.03, { ...LIVE, events: [offer(name, 4)], lens });
    const trace = [[c.state.wedges, c.state.wedgesPrev]];
    let free = 0;
    for (let i = 0; i < 160; i++) {
      const ev = evAt(i);
      const before = c.state.wedges;
      c.step(0.05, { ...LIVE, events: ev, lens });
      if (c.state.wedges !== before) {
        trace.push([c.state.wedges, i]);
        if (!ev.some((e) => e.type === 'section' || (e.type === 'beat' && e.beat % 4 === 0))) free++;
      }
      assert.ok(c.state.wedges >= 3 && c.state.wedges <= 8, `${c.state.wedges} wedges`);
    }
    return { trace, free, state: { ...c.state } };
  };
  const events = (i) => {
    if (i % 20 === 0) return [bar(i / 5)];
    if (i === 57) return [{ type: 'section', section: 'drop' }];
    return [];
  };
  const a = run('kaleido', events);
  const b = run('kaleido', events);
  assert.deepEqual(a.trace, b.trace, 'the same events: the same wedges');
  assert.equal(a.free, 0, 'no change off a section or a bar start');
  assert.ok(a.trace.length >= 2, `the count changed at a section or bar (${JSON.stringify(a.trace)})`);
  assert.ok(a.trace.some(([, at]) => at === 57), 'a section changes it');
  // time alone changes none (the turn moves, the count does not)
  const quiet = run('kaleido', () => []);
  assert.equal(quiet.trace.length, 1);
  // appearances differ: the starting counts across seeds of beats take several values
  const counts = new Set();
  for (let beat = 0; beat < 40; beat++) {
    const c = createCoverLens();
    c.step(0.03, { ...LIVE, events: [bar(beat * 4), offer('kaleido', 3)], lens: lensOn() });
    counts.add(c.state.wedges);
  }
  assert.ok(counts.size >= 4, `the wedge count varies across appearances (${[...counts]})`);
  assert.ok(a.state.turn !== 0);
});

await ok('the tint\'s mix follows the mids and highs between 0.12 and 0.35 and never washes flat', async () => {
  const mixAt = (mid, high) => {
    const c = createCoverLens();
    c.step(0.03, { ...LIVE, events: [offer('tint', 4)], lens: null, mid, high });
    for (let i = 0; i < 400; i++) c.step(0.05, { ...LIVE, events: [], lens: null, mid, high });
    return c.state.tint;
  };
  const quiet = mixAt(0, 0);
  const loud = mixAt(1, 1);
  assert.ok(Math.abs(quiet - 0.12) < 0.005, `floor ${quiet}`);
  assert.ok(loud <= 0.35 + 1e-9 && loud > 0.33, `ceiling ${loud}`);
  assert.ok(mixAt(0.5, 0.2) > quiet && mixAt(0.5, 0.2) < loud);
});

await ok('the numbers vary per appearance: turn, roughness, shift and variant', async () => {
  const seen = { vary: new Set(), rough: new Set(), turn: new Set() };
  for (let beat = 0; beat < 30; beat++) {
    const c = createCoverLens();
    c.step(0.03, { ...LIVE, events: [bar(beat * 4 + 1), offer('reflect', 3)], lens: null });
    seen.vary.add(c.state.vary);
    seen.rough.add(c.state.rough);
    seen.turn.add(c.state.turn);
    assert.ok(c.state.rough >= 0.18 && c.state.rough <= 0.48);
  }
  for (const k of Object.keys(seen)) assert.ok(seen[k].size >= 20, `${k} varies (${seen[k].size})`);
});

await ok('the review cards\' word cover-card:<effect> is read by the debug words; `at(t)` shows the effect fully from the time alone', async () => {
  const { coverCardOf } = await load('layers/cover-effects.js');
  for (const effect of COVER_EFFECTS) {
    assert.equal(coverCardOf(`cover-card:${effect}`), effect);
    const asked = debugOf(`?vg-debug=cover-card:${effect}`);
    assert.equal(asked.coverCard, effect);
    assert.equal(asked.coverLens, null);
    assert.deepEqual(asked.unknown, []);
  }
  assert.equal(coverCardOf('cover-card:swirl'), null);
  assert.equal(coverCardOf('cover-lens:tint'), null);
  const at = (t) => {
    const c = createCoverLens();
    c.force('kaleido');
    c.step(0, { live: true, events: [], lens: lensOn() });
    c.at(t, lensOn());
    return { ...c.state };
  };
  const a = at(3);
  assert.equal(a.amt, 1);
  assert.deepEqual(a, at(3), 'the same time, the same numbers');
  assert.notEqual(a.turn, at(5).turn, 'the turn follows the time');
  assert.notEqual(a.clk, at(5).clk);
});

// the lens forms' outline: the pass's uniforms and the radius equal the lens's own
const { coverOutline } = await load('tsl/cover-lens.js');
const { createFormUniforms, writeForms, FORM_VEC4, FORM_STRIDE } = await load('tsl/lens-forms.js');
const {
  FORM_SHAPES, createForm, formFill, formOutline, startForm,
} = await load('layers/lens-forms.js');

await ok('every form lens: the pass\'s uniforms are the lens\'s form record and its radius is the lens\'s outline (8 angles, 1e-4)', async () => {
  const { S, val } = onNumbers();
  class V4 { constructor(x = 0, y = 0, z = 0, w = 0) { Object.assign(this, { x, y, z, w }); } set(x, y, z, w) { Object.assign(this, { x, y, z, w }); return this; } }
  const T = { Vector4: V4 };
  const F = createFormUniforms(T, S, 1);
  assert.equal(F.v.length, FORM_STRIDE);
  const drivers = {
    ph: 0.4, grow: 0.5, wph: 1, sph: 1, kick: 0.5, bass: 0.5, energy: 0.5, mid: 0.4,
  };
  const vec = (k) => {
    const v = F.v[k].value;
    return { x: S.float(v.x), y: S.float(v.y), z: S.float(v.z), w: S.float(v.w) };
  };
  let worst = 0;
  for (const [at, shape] of FORM_SHAPES.entries()) {
    const form = createForm();
    startForm(form, shape, 0.37, 0);
    // the end the form morphs to: the next form
    formFill(FORM_SHAPES[(at + 1) % FORM_SHAPES.length], 0.61, drivers, form.b);
    for (const morph of [0, 0.5]) {
      form.m = morph;
      const lens = { form, axes: 3, fold: 1 };
      writeForms(F, lens, []);
      for (let k = 0; k < FORM_VEC4; k++) {
        const w = F.v[k].value;
        assert.deepEqual([w.x, w.y, w.z, w.w], [form.a[4 * k], form.a[4 * k + 1], form.a[4 * k + 2], form.a[4 * k + 3]], `${shape}: first end vec4 ${k}`);
        const w2 = F.v[FORM_VEC4 + k].value;
        assert.deepEqual([w2.x, w2.y, w2.z, w2.w], [form.b[4 * k], form.b[4 * k + 1], form.b[4 * k + 2], form.b[4 * k + 3]], `${shape}: second end vec4 ${k}`);
      }
      assert.equal(F.v[2 * FORM_VEC4].value.x, form.m);
      for (let i = 0; i < 8; i++) {
        const a = -3.1 + i * 0.78;
        const got = val(coverOutline(S, S.float(a), vec, S.float(F.v[2 * FORM_VEC4].value.x)));
        worst = Math.max(worst, Math.abs(got - formOutline(form, a)));
      }
    }
  }
  assert.ok(worst < 1e-4, `the pass's radius differs from the lens's outline by ${worst}`);
});

await ok('an effect starts only once its pass has drawn unseen (ready), the reflection at once', async () => {
  for (const effect of ['tint', 'duotone']) {
    const c = createCoverLens();
    const gate = { warm: false };
    const input = { ...LIVE, events: [], lens: lensOn(), ready: (name) => name === 'reflect' || gate.warm };
    c.step(0.03, { ...input, events: [offer(effect, 3)] });
    for (let i = 0; i < 20; i++) c.step(0.03, input);
    assert.equal(c.state.on, false, `${effect} waits for its pass`);
    assert.equal(c.busy, true, `${effect} keeps its place while it waits`);
    gate.warm = true;
    c.step(0.03, input);
    assert.equal(c.state.on, true, `${effect} starts the step after`);
  }
  const r = createCoverLens();
  r.step(0.03, { ...LIVE, events: [offer('reflect', 3)], lens: null, ready: () => false });
  assert.equal(r.state.on, false, 'the reflection waits on the function too');
  const k = createCoverLens();
  k.force('tint');
  k.step(0.03, { ...LIVE, events: [], lens: null, ready: () => false });
  assert.equal(k.state.on, false, 'a forced word waits for its pass');
  assert.equal(k.busy, true, 'and keeps the pass made while it waits');
  k.step(0.03, { ...LIVE, events: [], lens: null, ready: () => true });
  assert.equal(k.state.on, true);
});

await ok('a frame with no live VJ is the same with a cover in hand: no pass, no reflection, no director step', async () => {
  const c = createCoverLens();
  for (let i = 0; i < 40; i++) {
    c.step(0.03, {
      live: false, events: [offer('tint', 3), offer('reflect', 3), offer('duotone', 3)], lens: lensOn(),
    });
  }
  assert.equal(c.busy, false);
  assert.equal(c.state.amt, 0);
  assert.equal(c.state.on, false);
});


await ok('the reflection is off on a coarse pointer and at the ladder\'s last step, nowhere else', async () => {
  assert.equal(reflectAllowed(null, false), true, 'no budget known: on');
  assert.equal(reflectAllowed({ step: 0, steps: 44, lenses: 3 }, false), true);
  assert.equal(reflectAllowed({ step: 3, steps: 44, lenses: 3, vjfx: false }, false), true, 'the VJ rungs shed do not turn it off');
  assert.equal(reflectAllowed({ step: 40, steps: 44, lenses: 1 }, false), true, 'the lens rungs do not either');
  assert.equal(reflectAllowed({ step: 43, steps: 44 }, false), true, 'one before the last');
  assert.equal(reflectAllowed({ step: 44, steps: 44 }, false), false, 'the last step');
  assert.equal(reflectAllowed({ step: 0, steps: 44 }, true), false, 'a coarse pointer');
});

// ---- the glass kaleidoscope: slot 1's lens folds the scene into the cover's wedges

/** A form-uniform list as writeForms fills it: each vec4 keeps the numbers last set. */
const fakeForms = () => ({ v: Array.from({ length: 33 }, () => ({ value: { set(...a) { this.n = a; } } })) });
const slotState = (extra = {}) => ({
  form: { on: false, m: 0, a: [], b: [] }, axes: 2, fold: 0.7, ...extra,
});
const KALEIDO = COVER_EFFECTS.indexOf('kaleido');

await ok('glassOf: the lens fold exists only for the kaleidoscope, follows its strength, and goes down and up across a change of count', async () => {
  const out = { n: 3, k: 0, turn: 0 };
  const st = { effect: KALEIDO, amt: 1, wedges: 5, wedgesPrev: 3, wmix: 1, turn: 1.25 };
  assert.deepEqual({ ...glassOf(st, out) }, { n: 5, k: 1, turn: 1.25 }, 'the count, the turn and the full share');
  st.amt = 0.4;
  assert.equal(glassOf(st, out).k, 0.4, 'the share follows the cover pass in and out');
  st.amt = 1;
  st.wmix = 0.25;
  assert.equal(glassOf(st, out).n, 3, 'the first half of a change keeps the count it leaves');
  assert.equal(glassOf(st, out).k, 0.5);
  st.wmix = 0.5;
  assert.equal(glassOf(st, out).k, 0, 'the fold is at 0 where the count changes: no snap');
  st.wmix = 0.75;
  assert.equal(glassOf(st, out).n, 5);
  assert.equal(glassOf(st, out).k, 0.5);
  for (const effect of [0, 1, 2, 3, 5]) {
    assert.equal(glassOf({ ...st, effect, wmix: 1 }, out).k, 0, `${COVER_EFFECTS[effect]} asks no fold`);
  }
  assert.equal(glassOf({ ...st, wmix: 1, amt: 0 }, out).k, 0, 'a faded-out cover asks none');
});

await ok('the fold follows the director: starts with the cover, turns with it, changes count through 0 and is gone when the effect ends', async () => {
  const c = createCoverLens();
  const out = { n: 3, k: 0, turn: 0 };
  c.force('kaleido');
  const lens = lensOn();
  c.step(0.03, { ...LIVE, events: [], lens });
  assert.equal(glassOf(c.state, out).k > 0, true, 'asked from the first shown step');
  let last = null;
  let counts = 0;
  let sawZero = false;
  for (let i = 0; i < 1500; i++) {
    const events = i % 20 === 0 ? [{ type: 'beat', beat: i / 20 }, ...(i % 160 === 0 ? [{ type: 'section' }] : [])] : [];
    c.step(1 / 30, { ...LIVE, events, lens, mid: 0.6 });
    glassOf(c.state, out);
    assert.equal(out.n >= 3 && out.n <= 8 && Number.isInteger(out.n), true, 'a whole count from 3 to 8');
    if (out.k > 0) {
      assert.equal(out.turn >= 0 && out.turn < 2 * Math.PI, true, `the carried turn is within one round (${out.turn})`);
      assert.equal(Math.abs(Math.sin((out.turn - c.state.turn) / 2)) < 1e-9, true, 'turns with the cover');
    }
    if (last) {
      assert.equal(Math.abs(out.k - last.k) < 0.2, true, `no jump in the fold (${last.k} to ${out.k})`);
      if (out.n !== last.n) { counts++; assert.equal(Math.min(out.k, last.k) < 0.2, true, 'the count changes near 0'); }
    }
    if (out.k < 0.05) sawZero = true;
    last = { ...out };
  }
  assert.equal(counts > 0 && sawZero, true, 'a change of count happened and went through 0');
  c.force(null);
  for (let i = 0; i < 90; i++) c.step(1 / 30, { ...LIVE, events: [], lens });
  assert.equal(glassOf(c.state, out).k, 0, 'off once the effect has ended and faded');
});

await ok('a section while the last change of count still fades starts no new one: the fold never jumps', async () => {
  for (const after of [0.2, 0.3]) {
    const c = createCoverLens();
    const lens = lensOn();
    const out = { n: 3, k: 0, turn: 0 };
    c.force('kaleido');
    const step = (events = []) => { c.step(1 / 60, { ...LIVE, events, lens }); return { ...glassOf(c.state, out) }; };
    for (let i = 0; i < 90; i++) step();
    let last = step([{ type: 'section' }]);
    const wedges = c.state.wedges;
    for (let i = 1; i < 90; i++) {
      const got = step(i === Math.round(after * 60) ? [{ type: 'section' }] : []);
      assert.equal(Math.abs(got.k - last.k) < 0.15, true, `${after} s: the fold goes ${last.k} to ${got.k}`);
      last = got;
    }
    assert.equal(c.state.wedges, wedges, `${after} s: the count of the change under way stands`);
    step([{ type: 'section' }]);
    assert.notEqual(c.state.wedges, wedges, 'a section after the fade changes it');
  }
});

await ok('a kaleidoscope that turns backwards keeps the fold: the carried turn is never negative, so `w` stays at GLASS_ON or more', async () => {
  const out = { n: 3, k: 0, turn: 0 };
  const F = fakeForms();
  for (const turn of [-0.2, -0.6, -3, -6.2]) {
    glassOf({ effect: KALEIDO, amt: 1, wedges: 5, wedgesPrev: 3, wmix: 1, turn }, out);
    writeForms(F, slotState({ glass: out }), []);
    const w = F.v[10].value.n[3];
    assert.equal(w >= GLASS_ON && w < GLASS_ON + 2 * Math.PI, true, `turn ${turn}: w ${w}`);
    assert.equal(Math.abs(w - GLASS_ON - turn - 2 * Math.PI) < 1e-9, true, `turn ${turn}: the same angle`);
  }
});

await ok('writeForms: slot 1 carries the cover\'s fold only while it is asked; without it the vec4 is exactly what it was, and the extra slots never carry it', async () => {
  const F = fakeForms();
  const mix = (i) => F.v[i * 11 + 10].value.n;
  writeForms(F, slotState(), [slotState({ axes: 4, fold: 1 }), slotState()]);
  assert.deepEqual(mix(0), [0, 2, 0.7, 0], 'no glass property');
  writeForms(F, slotState({ glass: { n: 6, k: 0, turn: 1 } }), []);
  assert.deepEqual(mix(0), [0, 2, 0.7, 0], 'a fold of 0');
  writeForms(F, slotState({ glass: { n: 6, k: 0.8, turn: 1.5 } }), [slotState({ glass: { n: 6, k: 0.8, turn: 1.5 } }), slotState()]);
  assert.deepEqual(mix(0), [0, 6, 0.8, GLASS_ON + 1.5], 'the count, the share and 10 plus the turn');
  assert.deepEqual(mix(1), [0, 2, 0.7, 0], 'the extra slot is its own');
  writeForms(F, slotState(), []);
  assert.deepEqual(mix(0), [0, 2, 0.7, 0], 'back to the lens\'s own once it stops');
});

await ok('a style 4 (kaleidoscope) lens keeps its own vec4 while the glass is asked, in slot 1 as in any lens', async () => {
  const F = fakeForms();
  writeForms(F, slotState({ name: 'kaleidoscope', axes: 6, fold: 1 }), []);
  const own = [...F.v[10].value.n];
  writeForms(F, slotState({ name: 'kaleidoscope', axes: 6, fold: 1, glass: { n: 5, k: 0.8, turn: 1.5 } }), []);
  assert.deepEqual(F.v[10].value.n, own, 'its own axes and fold, no glass');
  writeForms(F, slotState({ name: 'thermal', axes: 6, fold: 1, glass: { n: 5, k: 0.8, turn: 1.5 } }), []);
  assert.deepEqual(F.v[10].value.n, [0, 5, 0.8, GLASS_ON + 1.5], 'another style carries it');
});

await ok('the glass strength is 0.4 and the director starts with it', async () => {
  assert.equal(GLASS, 0.4);
  assert.equal(createCoverLens().state.glass, GLASS);
});

await ok('in every shape that gives the cover a place, the cover lies where the lens is: the pass\'s own shader, drawn', async () => {
  const THREE = await load('vendor/three.webgpu.js');
  const TSL = await load('vendor/three.tsl.js');
  const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
  const [W, H] = [80, 50];
  const texture = new THREE.DataTexture(new Float32Array(16).fill(1), 2, 2, THREE.RGBAFormat, THREE.FloatType);
  const u = Object.fromEntries(['colA', 'colB', 'colAccent'].map((name) => [name, TSL.uniform(new THREE.Color(1, 1, 1))]));
  const { material, uniforms } = createCoverLensMaterial({ T: THREE, S: TSL, u, texture });
  const quad = new THREE.QuadMesh(material);
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  uniforms.res.value.set(W, H);
  uniforms.amt.value = 1;
  const gl = createSoftGl({ T: THREE, S: TSL, width: W, height: H });
  const shapes = SHAPES.filter((shapeName) => lensHeld({ on: true, name: 'posterize', shapeName }));
  assert.ok(shapes.length >= 13, shapes.join());
  for (const shapeName of shapes) {
    const wrong = [];
    for (let i = 0; i < 6; i++) {
      const sd = (0.05 + i * 0.193) % 1;
      const lens = { on: true, amt: 1, name: 'posterize', shapeName, cx: 0.5, cy: 0.48, r: 0.24, rot: 0.3 + i, ph: 0.7 * i, sd };
      if (FORM_SHAPES.includes(shapeName)) startForm(lens.form = createForm(), shapeName, sd, lens.ph);
      const director = createCoverLens();
      director.force('duotone');
      director.step(0.5, { events: [], lens, live: true, calm: false, mute: false });
      placePass(uniforms, director.state, lens);
      gl.rgb.fill(0);
      gl.draw(scene, camera);
      let [inside, off] = [0, 0];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        // (the ones the pass has no outline for take a circle)
        const far = shapeSdf(OWN_SHAPES.includes(shapeName) ? shapeName : 'circle', (x + 0.5) / W, 1 - (y + 0.5) / H, { ...lens, asp: W / H });
        if (far < 0) inside++;
        // (the duotone of a white cover in white is 1.2)
        if (Math.abs(far) > 0.03 && (gl.rgb[(y * W + x) * 3] > 0.6) !== far < 0) off++;
      }
      assert.ok(inside > 60, `${shapeName}: ${inside} pixels of it are in the picture`);
      if (off > 0) wrong.push(`seed ${sd.toFixed(2)}: ${off} of ${inside}`);
    }
    assert.deepEqual(wrong, [], `${shapeName}: the cover and the lens part`);
  }
});

await ok('what is left of a whole number after whole `n`s is right on a card that divides to just under a whole one (the broken glass has 5 to 8 facets, told to its shader)', async () => {
  const { wholeMod } = await load('tsl/lib.js');
  // the sums of a card in single precision whose quotient is one step low, as the Radeon's are for 3, 6, 7, 12 and more
  const card = (x) => {
    const v = Math.fround(x);
    const of = (o) => o.v ?? o;
    return { v, add: (o) => card(v + of(o)), sub: (o) => card(v - of(o)), mul: (o) => card(v * of(o)), div: (o) => card((v / of(o)) * (1 - 2 ** -23)) };
  };
  const S = { floor: (x) => card(Math.floor(x.v)) };
  const plain = (i, by) => i.sub(by.mul(S.floor(i.div(by))));
  assert.equal(plain(card(7), card(7)).v, 7, 'the plain sum goes wrong on such a card');
  for (let by = 1; by <= 64; by++) {
    for (let i = -3 * by; i <= 40 * by; i++) assert.equal(wholeMod(S, card(i), card(by)).v, ((i % by) + by) % by, `${i} after ${by}s`);
  }
});

console.log(`voidgarden-cover-lens: ${n} cases`);
