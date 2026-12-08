/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the theme Void Garden's cover lens (themes/voidgarden/layers/cover-lens.js, cover-effects.js,
// the offer in vj/conductor.js, the word in debug.js): the seeded lens pick never returns it, the conductor offers it
// only with a cover in hand at Full, at most once every 120 s for 2 to 4 bars with one of three effects and moves no
// other pick, the director takes the lens's shape when slot 1 gives one, holds it its bars, follows the beats for the
// tiles, and shows nothing on a still, in Calm, at Still or while muted. Run: node voidgarden-cover-lens.mjs
import assert from 'node:assert/strict';

const THEME = '../../../bins/svolderd/web/themes/voidgarden';
const load = (path) => import(`${THEME}/${path}`);

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const { STYLES, SHAPES, lensOfStyle, pickExtraLens, pickLens, rankLenses } = await load('layers/lens.js');
const { COVER_EFFECTS, COVER_GAP_S, coverEffectOf } = await load('layers/cover-effects.js');
const { COVER_BARS, createCoverLens, lensUsable } = await load('layers/cover-lens.js');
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

await ok('the conductor offers the cover lens with a cover in hand: at most once every 120 s, 2 to 4 bars, three effects', async () => {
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
  assert.equal(offers(play({ level: 0 })).length, 0, 'Still and reduced motion');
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

console.log(`voidgarden-cover-lens: ${n} cases`);
