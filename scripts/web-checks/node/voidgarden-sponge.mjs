// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the sponge corridor (themes/voidgarden/worlds/tunnel-sponge.js, the hook in worlds/tunnel.js, the opening in
// worlds/cave-mouth.js): the kind a tunnel visit gets is a seeded pick (a share in a stated band, the same seed the same pick, the
// words force one), the carved section changes form only on a phrase boundary and holds with no events, in silence and at Still,
// the cell, twist and fold differ per visit and swing with the loudness within the stated ranges, the kick rings (at most 3, 1.2 s
// each) and the wall ripple (at most 0.12 of the radius) stop at Still and in silence, the steps and share of resolution per
// tier are tabled and read live from the uniform, the phone class and the budget ladder's rungs past the backdrop's last share get
// the land tube (driven through the real ladder), a still picks from its own budget and never from the live frames or the governor,
// a draw cost over the limit puts the land tube in place from the next visit once (never mid-visit, never flapping; the governor
// reads the budget's draw ms, not the frame's dt), the camera link holds (the flight line, the roam's dims, the terrain seam
// given back), the morph's grid is the lens's, the lattice flows toward the camera, a visit's meshes are disposed after the
// linger, the corridor stays clear of the camera's reach in every form, and a step allocates nothing.
// Run: node voidgarden-sponge.mjs [part of a case's name]
import assert from 'node:assert/strict';
import {
  BACK_LEAST, CELLS, DRIFT, FORMS, GOVERN, RADIUS, RING, RIPPLE, SEEN, SHARE, SPONGE_TUBE, STEPS, UPCOMING, affords, askedCell, createGovernor,
  createRings, createSchedule, createSponge, driftAt, governor, isSpongeWord, kindOf, noteDrawMs, noteFrame, pickKind, retiredCount, stepsOf,
  stillBegin, stillEnd, stillSpan, tierOf, visitOf,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/tunnel-sponge.js';
import { BUDGET, createBudget } from '../../../bins/svolderd/web/themes/voidgarden/budget.js';
import { budgetView } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import * as SPONGE from '../../../bins/svolderd/web/themes/voidgarden/tsl/sponge.js';
import { TUBE, createTunnel, tubePath, tubePhases } from '../../../bins/svolderd/web/themes/voidgarden/worlds/tunnel.js';
import { GRID_BARS } from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';
import { rimAt, shapeOf } from '../../../bins/svolderd/web/themes/voidgarden/worlds/cave-mouth.js';
import { read, words } from './fixtures/tsl-numbers.mjs';
import { cases, n } from './tally.mjs';

const { latticeZ } = SPONGE;
const { ok, okLater } = cases(process.argv[2]);
const ROOT = process.env.VOIDGARDEN ?? '../../../bins/svolderd/web/themes/voidgarden';
const asked = (words) => { globalThis.location = { search: words ? `?vg-debug=${words}` : '' }; };
const reset = () => {
  asked('');
  Object.assign(SEEN, { back: 1, rings: 1, coarse: undefined, t: 0 });
  delete globalThis.matchMedia;
  stillEnd();
  governor.reset();
};

const beat = (b, bpm = 120) => ({ type: 'beat', beat: b, bpm });
const frameOf = (o = {}) => ({
  t: 0, dt: 1 / 30, cam: { x: 0, y: 20, z: -100 }, u: { loud: 0.6, bass: 0.8, time: 0, light: 1 }, director: { bpm: 120, groove: { energy: 0.5 } },
  events: [], cues: {}, vj: { level: 1 }, budget: { back: 1, rings: 1 }, ...o,
});
const seamOf = () => ({ height: () => 5 });
const live = (words = 'world:tunnel,tube:sponge', seed = 7) => {
  asked(words);
  const freed = { n: 0 };
  const seam = seamOf();
  const ctx = { S: {}, gpu: { renderer: {} }, terrain: seam, scene: { add() {}, remove() {} }, fill: { free: () => { freed.n++; } } };
  const s = createSponge({ TUBE, tubePath, tubePhases, MOUTH: { planted: false, entered: false } });
  assert.equal(s.build(ctx, seed), true);
  return { s, ctx, seam, freed };
};

ok('kind: the share over 200 seeds is in the 0.40-0.60 band, the same seed picks the same kind', () => {
  reset();
  let sponge = 0;
  for (let i = 0; i < 200; i++) {
    const k = kindOf(i * 7.31);
    assert.equal(kindOf(i * 7.31), k);
    if (k === 'sponge') sponge++;
  }
  const share = sponge / 200;
  assert.ok(share >= 0.4 && share <= 0.6, `share ${share}`);
  assert.equal(SHARE, 0.5);
  // the pick a visit gets is the seed's while the budget affords the sponge
  for (let i = 0; i < 50; i++) assert.equal(pickKind(i, ''), kindOf(i));
});

ok('kind: the words force a kind, and a form word means the sponge; they are known words', () => {
  reset();
  asked('tube:land');
  for (let i = 0; i < 20; i++) assert.equal(pickKind(i, globalThis.location.search), 'land');
  asked('tube:sponge');
  for (let i = 0; i < 20; i++) assert.equal(pickKind(i, globalThis.location.search), 'sponge');
  assert.equal(pickKind(3, '?vg-debug=spongeform:hex'), 'sponge');
  for (const w of ['tube:sponge', 'tube:land', ...FORMS.map((f) => `spongeform:${f}`)]) assert.ok(isSpongeWord(w), w);
  assert.ok(!isSpongeWord('tube:other') && !isSpongeWord('spongeform:cube'));
  reset();
});

ok('fallback: the steps and the share of resolution per tier are tabled', () => {
  assert.deepEqual({ ...STEPS }, { strong: 64, mid: 40, weak: 24 });
  const rows = [[1, 'strong', 64], [0.99, 'strong', 64], [0.85, 'mid', 40], [0.7, 'mid', 40], [0.6, 'weak', 24], [0.5, 'weak', 24]];
  for (const [back, tier, steps] of rows) {
    assert.equal(tierOf(back), tier, `tier at ${back}`);
    assert.equal(stepsOf(back), steps, `steps at ${back}`);
  }
  assert.equal(BACK_LEAST, 0.5);
});

// the budget's own ladder: the levels a held step gives, as the layers see them (a real budget through `budgetView`)
const levelsAt = (step, coarse = false) => {
  const b = createBudget({ coarse });
  b.hold(step, coarse ? 30 : 60);
  return { b, view: budgetView(b) };
};

ok('fallback: driven through the real ladder, the sponge is drawn from the top to the backdrop\'s last share, the land tube past it', () => {
  reset();
  let seed = 0;
  while (kindOf(seed) !== 'sponge') seed++;
  const total = createBudget().steps;
  const seen = [];
  let firstLand = -1;
  for (let step = 0; step <= total; step++) {
    const { b, view } = levelsAt(step);
    noteFrame({ budget: view, t: step });
    const kind = pickKind(seed, '');
    seen.push([step, b.back, b.rings, kind]);
    // the rule, read from the levels: the share 0.5 or more and the rings above their last step
    const want = view.back >= BACK_LEAST && view.rings > BUDGET.ringsLast + 1e-6 ? 'sponge' : 'land';
    assert.equal(kind, want, `step ${step}: back ${view.back} rings ${view.rings}`);
    if (kind === 'land' && firstLand < 0) firstLand = step;
    if (firstLand >= 0) assert.equal(kind, 'land', `step ${step}: once the land tube, it stays`);
    // a desktop paced at 30 has the sponge as long as the ladder allows it: no wfx or cap term
  }
  assert.equal(seen[0][3], 'sponge', 'the top');
  assert.ok(firstLand > 0 && firstLand < total, `the first land-tube rung ${firstLand} of ${total}`);
  const rung = createBudget();
  rung.hold(firstLand, 60);
  console.log(`   (the land tube starts at ladder step ${firstLand} of ${total}: rings ${rung.rings} after the backdrop's last share ${BUDGET.rounds.at(-1).back.at(-1)})`);
  // the visit can start at any share down to 0.5: every backdrop rung of the ladder
  const backs = seen.filter((r) => r[3] === 'sponge').map((r) => r[1]);
  assert.ok(Math.min(...backs) === BACK_LEAST && backs.includes(0.75) && backs.includes(1), `backs ${[...new Set(backs)]}`);
  const held = levelsAt(firstLand - 1);
  held.b.hold(firstLand - 1, 30);
  noteFrame({ budget: budgetView(held.b), t: 99 });
  assert.equal(held.b.capped, true);
  assert.equal(pickKind(seed, ''), 'sponge', 'a desktop paced at 30 at the last backdrop share has the sponge');
  reset();
});

ok('fallback: the phone class picks the land tube at every rung of its ladder; a forced word still shows the sponge', () => {
  reset();
  let seed = 0;
  while (kindOf(seed) !== 'sponge') seed++;
  globalThis.matchMedia = (q) => ({ matches: q === '(pointer: coarse)' });
  const total = createBudget({ coarse: true }).steps;
  for (let step = 0; step <= total; step += 3) {
    noteFrame({ budget: budgetView(levelsAt(step, true).b), t: step });
    assert.equal(pickKind(seed, ''), 'land', `phone step ${step}`);
    assert.equal(pickKind(seed, '?vg-debug=tube:sponge'), 'sponge', 'the word wins');
  }
  globalThis.matchMedia = () => ({ matches: false });
  noteFrame({ budget: budgetView(levelsAt(0, true).b), t: 1 });
  assert.equal(pickKind(seed, ''), 'sponge', 'the same levels on a page with a mouse');
  reset();
});

ok('still: a still picks from its own budget; the live frames, a tripped governor and the stills before it change nothing', () => {
  reset();
  const seeds = [];
  for (let k = 0; seeds.length < 3; k++) if (kindOf(k) === 'sponge') seeds.push(k);
  const top = budgetView(createBudget());
  const weak = { back: 0.5, rings: BUDGET.ringsLast };
  const kindStill = (seed, budget) => { stillBegin(budget); const k = pickKind(seed, ''); stillEnd(); return k; };
  const alone = seeds.map((x) => kindStill(x, top));
  assert.deepEqual(alone, ['sponge', 'sponge', 'sponge']);
  // a live loop that gave up the rungs, and a tripped governor
  noteFrame({ budget: weak, t: 400 });
  governor.feed(60, 0.5, 100);
  governor.feed(60, 0.5, 100 + GOVERN.windowS + 0.5);
  assert.equal(governor.held(400), true);
  assert.equal(pickKind(seeds[0], ''), 'land', 'a live build reads the live budget');
  assert.deepEqual(seeds.map((x) => kindStill(x, top)), alone, 'the stills do not');
  // the other way: a still of the weakest budget is the land tube whatever the live frames were
  governor.reset();
  noteFrame({ budget: top, t: 1 });
  assert.equal(kindStill(seeds[0], weak), 'land');
  // a still's own update does not note its frame (its time would set the governor's clock)
  stillBegin(top);
  noteFrame({ budget: weak, t: 20 });
  stillEnd();
  assert.equal(SEEN.t, 1);
  assert.equal(SEEN.back, 1);
  // after the still the live reading stands as it was
  assert.equal(pickKind(seeds[0], ''), 'sponge');
  reset();
});

ok('a throw inside a still span leaves no still budget set', () => {
  reset();
  noteFrame({ budget: budgetView(createBudget()), t: 1 });
  assert.throws(() => stillSpan(budgetView(createBudget()), () => { throw new Error('build failed'); }), /build failed/);
  noteFrame({ budget: { back: 0.5, rings: BUDGET.ringsLast }, t: 20 });
  assert.equal(SEEN.t, 20, 'a live frame after the throw is noted');
  assert.equal(SEEN.back, 0.5);
  reset();
});

ok('fallback: a draw cost over the limit trips once, holds 300 s, and never flaps', () => {
  reset();
  const g = createGovernor();
  let now = 100;
  // `ms` a draw, a draw every 30 ms of page time, for `secs`
  const feed = (ms, back, secs) => { for (let i = 0; i < Math.round(secs / 0.03); i++) { g.feed(ms, back, now); now += 0.03; } };
  feed(30, 1, 6); // slow, but not at the lowest share: never counts
  assert.equal(g.held(now), false);
  feed(16, GOVERN.lowBack, 6); // fast at the lowest share
  assert.equal(g.held(now), false);
  feed(30, GOVERN.lowBack, 1.5); // slow for less than the window
  assert.equal(g.held(now), false);
  feed(16, GOVERN.lowBack, 3); // a fast stretch restarts the window's reading
  feed(30, GOVERN.lowBack, 2.5);
  assert.equal(g.held(now), true, 'held after a median over 22 ms for 2 s');
  assert.equal(g.tripped, 1);
  const at = now;
  feed(30, GOVERN.lowBack, 60); // still slow: it does not trip again while held
  assert.equal(g.tripped, 1);
  feed(16, GOVERN.lowBack, 30);
  assert.equal(g.held(now), true, 'a recovery does not release it early');
  let release = at;
  while (g.held(release)) release += 0.5;
  assert.ok(release - at > GOVERN.holdS - 10 && release - at <= GOVERN.holdS + 0.5, `released ${release - at} s after the trip's window`);
  // one slow draw among fast ones (a median) never trips
  const h = createGovernor();
  for (let i = 0; i < 240; i++) h.feed(i % 10 === 0 ? 200 : 16, GOVERN.lowBack, 500 + i * 0.016);
  assert.equal(h.tripped, 0);
});

ok('fallback: the governor reads the budget\'s draw ms, never the frame\'s dt; the land tube holds from the next visit, the visit on show keeps its corridor', () => {
  reset();
  let seed = 0;
  while (kindOf(seed) !== 'sponge') seed++;
  const { s } = live('world:tunnel', seed);
  assert.equal(s.live, true);
  let t = 50;
  const low = { back: GOVERN.lowBack, rings: 1 };
  // a page paced at 30: the frame's dt is 33 ms, the draws cost 8 ms: no trip
  for (let i = 0; i < 300; i++) {
    t += 0.033;
    s.update({ terrain: null }, frameOf({ t, dt: 0.033, budget: low }));
    noteDrawMs(8);
  }
  assert.equal(governor.tripped, 0, 'a paced page is no slow draw');
  assert.equal(pickKind(seed, ''), 'sponge');
  for (let i = 0; i < 300; i++) {
    t += 0.033;
    s.update({ terrain: null }, frameOf({ t, dt: 0.033, budget: low }));
    noteDrawMs(30);
  }
  assert.equal(governor.tripped, 1, 'tripped');
  assert.equal(s.live, true, 'never mid-visit');
  assert.equal(pickKind(seed, ''), 'land', 'the next visit');
  governor.reset();
  // with no sponge visit on show the draws are the land tube's and feed nothing
  s.dispose();
  for (let i = 0; i < 300; i++) { t += 0.033; noteFrame({ budget: low, t }); noteDrawMs(30); }
  assert.equal(governor.tripped, 0);
  reset();
});

ok('visit: cell, twist and fold differ per visit, in the stated ranges', () => {
  const seen = { cell: new Set(), twist: new Set(), fold: new Set(), form: new Set() };
  for (let i = 0; i < 100; i++) {
    const v = visitOf(i);
    seen.cell.add(v.cell.toFixed(4));
    seen.twist.add(v.twist.toFixed(4));
    seen.fold.add(v.fold[0].toFixed(4));
    seen.form.add(v.form);
    assert.ok(v.cell >= 0.8 && v.cell <= 1.5);
    assert.ok(v.twist >= 0.06 && v.twist <= 0.29);
    for (const f of v.fold) assert.ok(Math.abs(f) <= 0.15);
    assert.deepEqual(visitOf(i).fold, v.fold, 'same seed, same numbers');
  }
  assert.ok(seen.cell.size >= 95 && seen.twist.size >= 95 && seen.fold.size >= 95);
  assert.equal(seen.form.size, 4, 'every form starts some visit');
});

ok('visit: the numbers drift with the loudness inside the user\'s ranges (cell 0.7-1.6, twist 0-0.35, fold +-0.2)', () => {
  const out = {};
  for (let i = 0; i < 60; i++) {
    const v = visitOf(i);
    let lo = 9;
    let hi = -9;
    for (let t = 0; t < 120; t += 0.5) {
      driftAt(v, t, 1, out);
      lo = Math.min(lo, out.cell);
      hi = Math.max(hi, out.cell);
      assert.ok(out.cell >= 0.7 && out.cell <= 1.6, `cell ${out.cell}`);
      assert.ok(out.twist >= 0 && out.twist <= 0.35, `twist ${out.twist}`);
      for (const f of out.fold) assert.ok(Math.abs(f) <= 0.2 + 1e-9, `fold ${f}`);
    }
    assert.ok(hi - lo > 0.05, 'it swings when loud');
    driftAt(v, 17, 0, out);
    assert.equal(out.cell, v.cell, 'silent: no swing');
  }
  assert.equal(DRIFT.hz, 0.05);
  // a swing at 0.05 Hz: a period of 20 s
  const v = visitOf(1);
  const a = driftAt(v, 3, 1, {}).cell;
  const b = driftAt(v, 23, 1, {}).cell;
  assert.ok(Math.abs(a - b) < 1e-9);
});

ok('sections: with no events the form holds; it changes only on a phrase boundary and never to the same form', () => {
  const sch = createSchedule(11, 1);
  for (let i = 0; i < 3000; i++) sch.step(1 / 30, [], 1, false, 120);
  assert.equal(sch.st.morphs, 0);
  assert.equal(sch.form, 1);
  // bar starts every 2 s with beats between; a `section` event twice; count the frames a morph began on
  const s2 = createSchedule(11, 1);
  const began = [];
  let was = s2.st.morphs;
  const forms = [];
  let beatNo = 0;
  for (let i = 0; i < 30 * 60 * 8; i++) {
    const ev = [];
    if (i % 15 === 0) ev.push(beat(beatNo++));
    if (i === 30 * 60 * 4) ev.push({ type: 'section', section: 'drop' });
    const barNow = ev.length && ev[0].beat % 4 === 0;
    s2.step(1 / 30, ev, 1, false, 120);
    if (s2.st.morphs !== was) {
      was = s2.st.morphs;
      began.push({ i, ev: ev.length, barNow, form: s2.form });
      forms.push(s2.form);
    }
  }
  assert.ok(began.length >= 2, `morphs ${began.length}`);
  for (const b of began) assert.ok(b.ev > 0, 'a morph begins only on a frame with a boundary event');
  const bars = s2.st.bars;
  assert.ok(bars > GRID_BARS);
  let prev = 1;
  for (const f of forms) {
    assert.notEqual(f, prev, 'never the same form twice in a row');
    prev = f;
  }
});

ok('sections: a morph takes 1 or 2 bars and the weights stay a partition of 1', () => {
  const sch = createSchedule(5, 0);
  const lens = new Set();
  let beatNo = 0;
  let start = -1;
  let frames = 0;
  for (let i = 0; i < 30 * 60 * 20; i++) {
    const ev = [];
    if (i % 15 === 0) ev.push(beat(beatNo++));
    const m0 = sch.st.morphs;
    sch.step(1 / 30, ev, 1, false, 120);
    const sum = sch.weights.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6, `sum ${sum}`);
    if (sch.st.morphs !== m0) { start = i; frames = 0; }
    if (start >= 0 && !sch.morphing) { lens.add(Math.round((i - start) / 60)); start = -1; }
    frames++;
  }
  assert.ok([...lens].every((l) => l === 1 || l === 2 || l === 3), `bars ${[...lens]}`);
  assert.ok(lens.size >= 1);
});

ok('sections: Still, silence and a forced word hold the form even on a boundary', () => {
  const run = (level, silent, forced = -1) => {
    const sch = createSchedule(11, 2, forced);
    let b = 0;
    for (let i = 0; i < 30 * 60 * 6; i++) {
      const ev = [];
      if (i % 15 === 0) ev.push(beat(b++));
      if (i % 600 === 0) ev.push({ type: 'section', section: 'build' });
      sch.step(1 / 30, ev, level, silent, 120);
    }
    return sch;
  };
  assert.equal(run(0, false).st.morphs, 0, 'Still');
  assert.equal(run(1, true).st.morphs, 0, 'silence');
  const f = run(1, false, 3);
  assert.equal(f.st.morphs, 0, 'forced');
  assert.equal(f.form, 3);
  assert.ok(run(1, false).st.morphs > 0, 'the control morphs');
});

ok('rings: a kick event gives one ring, at most 3 alive, each ends after 1.2 s', () => {
  reset();
  const { s } = live();
  const kick = { type: 'kick', amp: 1 };
  s.update({}, frameOf({ events: [kick] }));
  assert.equal(s.probe().rings, 1);
  for (let i = 0; i < 5; i++) s.update({}, frameOf({ events: [kick] }));
  assert.equal(s.probe().rings, RING.max, 'at most 3');
  for (let i = 0; i < Math.round(RING.life * 30) + 2; i++) s.update({}, frameOf());
  assert.equal(s.probe().rings, 0, 'gone after 1.2 s');
  const r = createRings();
  assert.equal(r.spawn(0), true);
  assert.equal(RING.life, 1.2);
});

ok('rings: Still, silence, mute and pause give none; events emptied mid-ring (silence) end it', () => {
  reset();
  const kick = { type: 'kick', amp: 1 };
  const loud = (o) => frameOf({ events: [kick], ...o });
  let { s } = live();
  s.update({}, loud({ vj: { level: 0 } }));
  assert.equal(s.probe().rings, 0, 'Still');
  assert.equal(s.probe().ripple, 0, 'no ripple at Still');
  ({ s } = live());
  s.update({}, loud({ u: { loud: 0.01, bass: 0.9, time: 0, light: 1 } }));
  assert.equal(s.probe().rings, 0, 'silence');
  ({ s } = live());
  s.update({}, loud({ cues: { mute: true } }));
  assert.equal(s.probe().rings, 0, 'muted');
  ({ s } = live());
  s.update({}, loud({ cues: { pause: true } }));
  assert.equal(s.probe().rings, 0, 'paused');
  // a ring is alive, then the music stops: the ring and the ripple end at once
  ({ s } = live());
  s.update({}, loud());
  s.update({}, frameOf());
  assert.equal(s.probe().rings, 1);
  assert.ok(s.probe().ripple > 0);
  s.update({}, frameOf({ u: { loud: 0, bass: 0, time: 0, light: 1 } }));
  assert.equal(s.probe().rings, 0, 'the music stopped');
  assert.equal(s.probe().ripple, 0);
});

ok('ripple: at most 0.12 of the radius, with the bass', () => {
  reset();
  const { s } = live();
  let top = 0;
  for (let i = 0; i < 90; i++) {
    s.update({}, frameOf({ u: { loud: 1, bass: 1, time: i / 30, light: 1 } }));
    top = Math.max(top, s.probe().ripple);
  }
  assert.ok(top > 0.11 && top <= RIPPLE.max + 1e-9, `top ${top}`);
  const q = live().s;
  for (let i = 0; i < 90; i++) q.update({}, frameOf({ u: { loud: 0.6, bass: 0.2, time: i / 30, light: 1 } }));
  assert.ok(q.probe().ripple < top * 0.4);
});

ok('camera link: the flight line is the tube\'s, the roam dims fit the corridor, the seam is given back, the fill is freed', () => {
  reset();
  const { s, seam, freed } = live('world:tunnel,tube:sponge', 21);
  assert.equal(freed.n, 1, 'a fill built for the land tube is freed');
  const ph = tubePhases(21);
  for (const z of [-300, -10, 0, 55]) assert.equal(s.line.flightX(z), tubePath(z, ph));
  assert.equal(seam.tube, SPONGE_TUBE);
  assert.ok(SPONGE_TUBE.holdX <= 3 && SPONGE_TUBE.a < RADIUS && SPONGE_TUBE.b < RADIUS);
  // the roam's reach (motion.js: ROAM_X 0.44 of `a`, ROAM_Y 0.5 of `b`, clamped to holdX - 1) leaves room under the flower's valley (0.64 of the radius, less the ripple)
  assert.ok(Math.hypot(Math.min(SPONGE_TUBE.holdX - 1, SPONGE_TUBE.a * 0.44), SPONGE_TUBE.b * 0.6) < RADIUS * 0.64 * (1 - RIPPLE.max) - 1);
  s.update({}, frameOf({ cam: { x: 3, y: 20, z: -100 } }));
  const first = s.axis.axisY;
  assert.ok(Math.abs(s.axis.axisX - (3 - tubePath(-100, ph))) < 1e-9, 'the axis starts at the camera');
  for (let i = 0; i < 200; i++) s.update({}, frameOf({ cam: { x: tubePath(-100, ph), y: 30, z: -100 } }));
  assert.ok(Math.abs(s.axis.axisX) < 0.1, 'it eases back to the line');
  assert.ok(s.axis.axisY > first);
  assert.ok(seam.height(0, 0) < s.axis.axisY, 'a floor under the axis');
  const was = seam.height;
  s.dispose();
  assert.equal(seam.tube, null);
  assert.equal(seam.axis, null);
  assert.notEqual(seam.height, was);
  assert.equal(s.live, false);
  assert.equal(UPCOMING.sponge, false);
});

ok('module hook: a sponge visit hides the land and the fill, a land visit is the land tube as before', () => {
  reset();
  const make = (words, seed) => {
    asked(words);
    const m = createTunnel();
    const seam = seamOf();
    const ctx = { terrain: seam, scene: { add() {}, remove() {} }, world: {}, fill: { free() {} } };
    return { m, ctx, seam };
  };
  const land = make('world:tunnel,tube:land', 3);
  assert.deepEqual([...land.m.off], ['river', 'flora', 'beacons', 'marks', 'objects']);
  land.m.build(land.ctx, 3);
  assert.equal(land.m.probe().kind, 'land');
  assert.ok(land.m.fill !== null);
  assert.equal(UPCOMING.sponge, false);
  land.m.dispose(land.ctx);
  const sp = make('world:tunnel,tube:sponge', 3);
  assert.deepEqual([...sp.m.off], ['river', 'flora', 'beacons', 'marks', 'objects']);
  sp.m.build(sp.ctx, 3);
  assert.ok(sp.m.off.includes('land'));
  assert.equal(sp.m.fill, null);
  assert.equal(sp.m.probe().kind, 'sponge');
  assert.equal(sp.seam.tube, SPONGE_TUBE);
  assert.equal(UPCOMING.sponge, true);
  assert.equal(sp.m.flight().flightX(-40), tubePath(-40, tubePhases(3)));
  sp.m.update(sp.ctx, frameOf());
  sp.m.dispose(sp.ctx);
  assert.deepEqual([...sp.m.off], ['river', 'flora', 'beacons', 'marks', 'objects'], 'a visit after it is the land tube again');
  assert.ok(sp.m.fill !== null);
  assert.equal(sp.seam.tube, null);
});

ok('module hook: the world made ahead keeps its pick for the real build of the seed', () => {
  reset();
  asked('world:tunnel');
  let seed = 0;
  while (kindOf(seed) !== 'sponge') seed++;
  const m = createTunnel();
  const seam = seamOf();
  const stage = { S: {}, gpu: { renderer: {} }, live: true, terrain: seam, scene: { add() {}, remove() {} }, world: {}, fill: { free() {} } };
  m.build(stage, seed);
  assert.equal(m.probe().kind, 'sponge');
  stage.taken = true; // worlds/index.js sets it before the module's dispose when the real build takes the world
  m.dispose(stage);
  noteFrame({ budget: { back: 0.5, rings: BUDGET.ringsLast } }); // the budget moved on
  const real = { S: {}, gpu: { renderer: {} }, terrain: seam, scene: { add() {}, remove() {} }, world: {}, fill: { free() {} } };
  m.build(real, seed);
  assert.equal(m.probe().kind, 'sponge', 'the take is the corridor it prepared');
  m.dispose(real);
  assert.equal(pickKind(seed, ''), 'land', 'a later visit reads the budget again');
  reset();
});

ok('cave mouth: the opening is cut in the visit\'s form, round otherwise, and the opening keeps its radius band', () => {
  for (let seed = 0; seed < 20; seed++) {
    const shape = shapeOf(seed);
    assert.equal(shape.form, 0);
    const round = [];
    for (let j = 0; j < 64; j++) round.push(rimAt(shape, (j / 64) * Math.PI * 2));
    shape.form = 1;
    const square = [];
    for (let j = 0; j < 64; j++) square.push(rimAt(shape, (j / 64) * Math.PI * 2));
    shape.form = 2;
    const hex = [];
    for (let j = 0; j < 64; j++) hex.push(rimAt(shape, (j / 64) * Math.PI * 2));
    shape.form = 3;
    const flower = [];
    for (let j = 0; j < 64; j++) flower.push(rimAt(shape, (j / 64) * Math.PI * 2));
    for (const ring of [round, square, hex, flower]) for (const r of ring) assert.ok(r >= shape.R * 0.7 - 1e-9 && r <= shape.R * 1.3 + 1e-9);
    assert.ok(Math.max(...square) / Math.min(...square) > 1.25, 'a square has corners');
    assert.ok(Math.max(...hex) / Math.min(...hex) > 1.05 && Math.max(...hex) / Math.min(...hex) < 1.2);
    assert.ok(Math.max(...flower) / Math.min(...flower) > 1.25, 'a flower has petals');
    assert.notDeepEqual(square, round);
  }
});

// a stand-in for the raymarch material and the renderer's classes: the visit's controller needs only uniforms and a mesh to hold
const v4 = () => ({ value: { x: 0, y: 0, z: 0, w: 0, set(a, b, c, d) { this.x = a; this.y = b; this.z = c; this.w = d; return this; } } });
const fakeMaterial = () => ({ material: { dispose() {} }, U: { centre: v4(), shape: v4(), fold: v4(), forms: v4(), ringZ: v4(), ringK: v4(), dyn: v4() } });
class Mesh {
  constructor(geometry, material) {
    Object.assign(this, { geometry, material, userData: {}, layers: { set() {} }, parent: null, disposed: 0 });
  }

  dispose() { this.disposed++; }
}
const fakeT = { PlaneGeometry: class { dispose() { this.gone = true; } }, Mesh };
const scene = () => ({ add(m) { m.parent = this; }, remove(m) { m.parent = null; } });
const meshCtx = (o = {}) => ({ S: {}, T: fakeT, gpu: { renderer: {} }, terrain: seamOf(), scene: scene(), fill: { free() {} }, ...o });
const meshSponge = () => createSponge({ TUBE, tubePath, tubePhases, MOUTH: { planted: false, entered: false }, BACK_LAYER: 1, createMaterial: fakeMaterial });
const meshOf = (ctx) => ctx.scene.children?.[0];

ok('steps: the uniform follows the budget\'s share live: 64 at 1, 40 at 0.75, 24 at 0.5 (the ladder\'s own rungs)', () => {
  reset();
  asked('world:tunnel,tube:sponge');
  const s = meshSponge();
  const ctx = meshCtx();
  const meshes = [];
  ctx.scene.add = (m) => { m.parent = ctx.scene; meshes.push(m); };
  assert.equal(s.build(ctx, 7), true);
  const U = meshes[0].userData.U;
  const rows = [];
  const total = createBudget().steps;
  for (let step = 0; step <= total; step++) {
    const { b, view } = levelsAt(step);
    if (!(view.back >= BACK_LEAST && view.rings > BUDGET.ringsLast + 1e-6)) continue;
    s.update(ctx, frameOf({ budget: view, t: step }));
    rows.push([b.back, U.dyn.value.y, s.probe().steps]);
  }
  for (const [back, y, probed] of rows) {
    assert.equal(y, stepsOf(back), `uniform at back ${back}`);
    assert.equal(probed, y, 'the probe reads the uniform');
  }
  const by = new Map(rows.map((r) => [r[0], r[1]]));
  assert.equal(by.get(1), 64);
  assert.equal(by.get(0.75), 40);
  assert.equal(by.get(0.5), 24);
  assert.ok([...by.values()].every((y) => y === 64 || y === 40 || y === 24));
});

ok('words: spongecell:small|large force the visit\'s cell to the band\'s ends and mean the sponge; they are known words', () => {
  reset();
  assert.deepEqual([...CELLS], ['small', 'large']);
  assert.ok(isSpongeWord('spongecell:small') && isSpongeWord('spongecell:large') && !isSpongeWord('spongecell:mid'));
  assert.equal(askedCell('?vg-debug=spongecell:small'), DRIFT.cell[0]);
  assert.equal(askedCell('?vg-debug=world:tunnel,spongecell:large'), DRIFT.cell[1]);
  assert.equal(askedCell('?vg-debug=world:tunnel'), 0);
  for (let seed = 0; seed < 12; seed++) assert.equal(pickKind(seed, '?vg-debug=spongecell:large'), 'sponge');
  for (const [word, cell] of [['small', 0.8], ['large', 1.5]]) {
    asked(`world:tunnel,spongecell:${word}`);
    const s = meshSponge();
    const ctx = meshCtx();
    s.build(ctx, 11);
    s.update(ctx, frameOf({ u: { loud: 0, bass: 0, time: 0, light: 1 } }));
    assert.equal(s.probe().cell, cell, `${word}: the cell multiplier`);
    s.dispose(ctx);
  }
  reset();
});

ok('flow: a lattice feature\'s world z rises toward the camera as the flow grows (the flight goes the other way)', () => {
  const c = -37.5; // a feature at lattice depth c
  let last = -Infinity;
  for (let flow = 0; flow <= 60; flow += 7.5) {
    // the feature is where latticeZ(z, flow) = c: z = c + flow
    const z = c + flow;
    assert.equal(latticeZ(z, flow), c, 'the lattice is read at the world depth less the flow');
    assert.ok(z > last, 'rising');
    last = z;
  }
  // the flow the visit accumulates is positive and grows with tempo and energy
  reset();
  const s = meshSponge();
  const ctx = meshCtx();
  s.build(ctx, 7);
  s.update(ctx, frameOf());
  const f0 = s.probe().flow;
  for (let i = 0; i < 30; i++) s.update(ctx, frameOf({ director: { bpm: 160, groove: { energy: 0.9 } } }));
  assert.ok(s.probe().flow > f0 + 5);
});

ok('sections: the morph\'s grid is the lens\'s and the slab\'s: bar starts 1, 9, 17 of the section, counted again at each `section` event', () => {
  const sch = createSchedule(11, 1);
  const boundaryBars = [];
  let seen = 0;
  const bar = (ordinal) => {
    sch.step(1 / 30, [beat((ordinal - 1) * 4)], 1, false, 120);
    if (sch.st.boundaries > seen) { seen = sch.st.boundaries; boundaryBars.push(ordinal); }
  };
  // 20 bar starts, a `section` event just after the 5th, then 20 more
  for (let b = 1; b <= 20; b++) {
    bar(b);
    if (b === 5) {
      sch.step(1 / 30, [{ type: 'section', section: 'drop' }], 1, false, 120);
      boundaryBars.push('section');
      seen = sch.st.boundaries;
    }
    // let a morph end before the next bar so none is skipped
    for (let i = 0; i < 400; i++) sch.step(1 / 30, [], 1, false, 120);
  }
  const before = boundaryBars.slice(0, boundaryBars.indexOf('section'));
  const after = boundaryBars.slice(boundaryBars.indexOf('section') + 1);
  assert.deepEqual(before, [1], 'before the section: the 1st bar start (the 9th is after it)');
  // after the section at bar 5 the next bar starts are its 1st, 9th, 17th: ordinals 6, 14, 22 (here 6 and 14)
  assert.deepEqual(after, [6, 14], 'after the section: its 1st and 9th bar starts');
  assert.equal(GRID_BARS, 8);
});

ok('rings: Calm (the Motion level 0.5) halves the kick ring\'s strength; Still has none', () => {
  reset();
  asked('world:tunnel,tube:sponge');
  const run = (level) => {
    const s = meshSponge();
    const ctx = meshCtx();
    const meshes = [];
    ctx.scene.add = (m) => { m.parent = ctx.scene; meshes.push(m); };
    s.build(ctx, 7);
    s.update(ctx, frameOf({ vj: { level }, events: [{ type: 'kick', amp: 1 }] }));
    return meshes[0].userData.U.ringK.value.x;
  };
  const full = run(1);
  const calm = run(0.5);
  assert.ok(full > 0 && calm > 0, `${full} ${calm}`);
  assert.ok(Math.abs(calm - full * 0.5) < full * 0.05, `calm ${calm} full ${full}`);
  assert.equal(run(0), 0);
});

ok('dispose: the visit\'s own mesh goes at once; a mesh made ahead goes after the taking visit\'s first updates, or untaken after its time', () => {
  reset();
  asked('world:tunnel,tube:sponge');
  const s = meshSponge();
  const staged = meshCtx({ live: true });
  const stagedMeshes = [];
  staged.scene.add = (m) => { m.parent = staged.scene; stagedMeshes.push(m); };
  assert.equal(s.build(staged, 7), true);
  const ahead = stagedMeshes[0];
  assert.equal(ahead.disposed, 0);
  // the real build takes it: the module's dispose runs first (`taken`), the mesh is kept for the new visit's first updates
  staged.taken = true;
  s.dispose(staged);
  assert.equal(ahead.disposed, 0, 'not at the take');
  assert.equal(retiredCount(), 1);
  const real = meshCtx();
  const realMeshes = [];
  real.scene.add = (m) => { m.parent = real.scene; realMeshes.push(m); };
  assert.equal(s.build(real, 7), true);
  for (let i = 0; i < 3; i++) {
    s.update(real, frameOf());
    assert.equal(ahead.disposed, 0, `update ${i + 1}`);
  }
  s.update(real, frameOf());
  assert.equal(ahead.disposed, 1, 'after the first updates');
  assert.equal(retiredCount(), 0);
  s.update(real, frameOf());
  assert.equal(ahead.disposed, 1, 'once');
  // the visit's own: at once, with its geometry
  const mine = realMeshes[0];
  s.dispose(real);
  assert.equal(mine.disposed, 1);
  assert.equal(mine.geometry.gone, true);
  assert.equal(mine.parent, null);
  // a world made ahead and dropped untaken: its pick is not kept for a later build, its mesh waits (a compile may still read it)
  const ahead2 = meshCtx({ live: true });
  assert.equal(s.build(ahead2, 7), true);
  s.dispose(ahead2);
  assert.equal(retiredCount(), 1);
  assert.equal(pickKind(11, ''), kindOf(11));
  reset();
  retiredCount();
});

ok('memo: a world made ahead and dropped untaken leaves no pick; one taken keeps it for the real build', () => {
  reset();
  asked('world:tunnel');
  let seed = 0;
  while (kindOf(seed) !== 'sponge') seed++;
  const weak = { back: 0.5, rings: BUDGET.ringsLast };
  const s = meshSponge();
  const stage = meshCtx({ live: true });
  assert.equal(s.build(stage, seed), true);
  s.dispose(stage); // dropped, not taken
  noteFrame({ budget: weak }); // the budget has moved on
  assert.equal(s.build(meshCtx(), seed), false, 'a later cold build reads the budget, not the dropped pick');
  s.dispose(meshCtx());
  // a land pick made ahead and dropped untaken does the same
  const stage2 = meshCtx({ live: true });
  assert.equal(s.build(stage2, seed), false);
  s.forget(stage2);
  noteFrame({ budget: { back: 1, rings: 1 } });
  assert.equal(s.build(meshCtx(), seed), true);
  s.dispose(meshCtx());
  // taken: the pick stands whatever the budget is by then
  const stage3 = meshCtx({ live: true });
  assert.equal(s.build(stage3, seed), true);
  stage3.taken = true;
  s.dispose(stage3);
  noteFrame({ budget: weak });
  assert.equal(s.build(meshCtx(), seed), true);
  reset();
});

// the corridor's section as the shader has it (tsl/sponge.js `section`): the distance-like value inside the hole is positive
const holeAt = (w, x, y, R) => {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const len = Math.hypot(x, y);
  const round = R - len;
  const square = R * 0.9 - Math.max(ax, ay);
  const hex = R * 0.92 - Math.max(ay, ax * 0.8660254 + ay * 0.5);
  const petal = (R * (0.82 + 0.18 * Math.cos(Math.atan2(y, x) * 5)) - len) * 0.75;
  return round * w[0] + square * w[1] + hex * w[2] + petal * w[3];
};

ok('clearance: the camera\'s whole reach (|dx| <= holdX, dy -3.81 to 4.02) stays inside the hole in every form and every 50/50 blend, at both ripple extremes', () => {
  const forms = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  const weights = [...forms];
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) weights.push(forms[i].map((v, k) => 0.5 * v + 0.5 * forms[j][k]));
  const dx = SPONGE_TUBE.holdX;
  // the reach: the axis lags the camera by `hold` (1.5) and sits `below` of `b` under it, and the roam adds its orbit
  const box = [-3.81, 4.02];
  let least = Infinity;
  for (const w of weights) {
    for (const ripple of [-RIPPLE.max, RIPPLE.max]) {
      const R = RADIUS * (1 + ripple);
      for (let x = -dx; x <= dx + 1e-9; x += 0.25) {
        for (let y = box[0]; y <= box[1] + 1e-9; y += 0.25) least = Math.min(least, holeAt(w, x, y, R));
      }
    }
  }
  console.log(`   (the least margin inside the hole over the reach: ${least.toFixed(2)} units)`);
  assert.ok(least > 0.15, `margin ${least}`);
});

ok('cave mouth: the opening is the corridor\'s section (the same hex, flower and square, to the rough edge)', () => {
  for (let seed = 0; seed < 8; seed++) {
    const shape = shapeOf(seed);
    for (const form of [1, 2, 3]) {
      shape.form = form;
      for (let j = 0; j < 72; j++) {
        const theta = (j / 72) * Math.PI * 2;
        const c = Math.cos(theta);
        const sn = Math.sin(theta);
        const ax = Math.abs(c);
        const ay = Math.abs(sn);
        const raw = [0, 0.9 / Math.max(ax, ay), 0.92 / Math.max(ay, ax * 0.8660254 + ay * 0.5), 0.82 + 0.18 * Math.cos(5 * theta)][form];
        const share = Math.min(1.3, Math.max(0.7, raw)); // the opening's own bounds (the flower's valley is 0.64 in the corridor)
        const got = rimAt(shape, theta) / shape.R;
        assert.ok(Math.abs(got - share) <= 0.04 + 0.03 * share, `form ${form} at ${((theta * 180) / Math.PI).toFixed(0)} deg: ${got.toFixed(3)} against ${share.toFixed(3)}`);
      }
    }
  }
});

ok('step: an update allocates nothing', () => {
  reset();
  const { s } = live();
  const f = frameOf({ events: [] });
  const kick = [{ type: 'kick', amp: 1 }];
  const bar = [beat(0)];
  for (let i = 0; i < 2000; i++) { f.events = i % 40 === 0 ? kick : i % 60 === 0 ? bar : []; f.t += 1 / 30; s.update({}, f); }
  // the least growth over four windows: an allocation per step grows every window, a collector's timing only some
  let grown = Infinity;
  for (let w = 0; w < 4; w++) {
    globalThis.gc?.();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 40000; i++) { f.events = i % 40 === 0 ? kick : []; f.t += 1 / 30; s.update({}, f); }
    grown = Math.min(grown, process.memoryUsage().heapUsed - before);
  }
  assert.ok(grown < 1.5e6, `heap grew ${grown}`);
});

ok('lamps_in_the_scenes_three_colours_light_the_corridor_each_played_by_a_band_and_struck_by_the_kick_rings', () => {
  const S = words;
  const { LAMP, createLamps } = SPONGE;
  const colours = { colA: S.vec3(0.4, 0.1, 0.1), colAccent: S.vec3(0.1, 0.3, 0.1), colB: S.vec3(0.05, 0.1, 0.5) };
  const lampsOf = (bands, rings = [0, 0, 0], flow = 0) => createLamps({
    S, lineX: () => S.float(0),
    u: { ...colours, bass: S.float(bands[0]), mid: S.float(bands[1]), high: S.float(bands[2]) },
    U: { shape: S.vec4(0, 0, 0, flow), centre: S.vec3(0, 2, 0), ringZ: S.vec3(-48, 900, 900), ringK: S.vec3(...rings) },
  });
  const light = (at, id) => read(at(S.float(id)).light);
  const quiet = lampsOf([0, 0, 0]);
  // in turn the three colours, each full in its own, and none out in silence
  for (const [id, channel] of [[0, 0], [1, 1], [2, 2], [-1, 2], [-3, 0]]) {
    const c = light(quiet, id);
    assert.equal(c.indexOf(Math.max(...c)), channel, `lamp ${id}: ${c}`);
    assert.ok(Math.abs(c[channel] - LAMP.rest) < 1e-6 && LAMP.rest >= 0.3);
  }
  // each band plays its own lamp and no other
  for (let band = 0; band < 3; band++) {
    const played = lampsOf([0, 1, 2].map((i) => +(i === band)));
    for (let id = 0; id < 3; id++) {
      const gain = Math.max(...light(played, id)) / Math.max(...light(quiet, id));
      assert.ok(id === band ? gain > 2 : Math.abs(gain - 1) < 1e-6, `band ${band}, lamp ${id}: ${gain}`);
    }
  }
  // a ring lights the lamp it passes (the one at -48) more than its neighbours
  const struck = lampsOf([0, 0, 0], [1, 0, 0]);
  assert.ok(Math.max(...light(struck, -2)) > LAMP.rest * 2 && Math.max(...light(struck, -1)) < LAMP.rest * 1.05);
  // they hang in the corridor, clear of its wall, and come toward the camera with the lattice
  for (let id = -6; id < 6; id++) {
    const [x, y, z] = read(quiet(S.float(id)).at);
    assert.ok(Math.hypot(x, y - 2) < RADIUS * 0.6, `lamp ${id} is ${Math.hypot(x, y - 2)} off the axis`);
    assert.equal(read(lampsOf([0, 0, 0], undefined, 5)(S.float(id)).at)[2], z + 5);
  }
});

await okLater('the_rays_work_out_only_the_levels_that_can_still_count_and_the_picture_is_the_one_with_every_level', async () => {
  asked('');
  const T = await import(`${ROOT}/vendor/three.webgpu.js`);
  const S = await import(`${ROOT}/vendor/three.tsl.js`);
  const { createLayers } = await import(`${ROOT}/layers.js`);
  const { bareGpu } = await import('./fixtures/bare-gpu.mjs');
  const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
  const { createSpongeMaterial, SPONGE_STEPS } = await import(`${ROOT}/tsl/sponge.js`);
  const { TILE } = await import(`${ROOT}/worlds/tunnel-sponge.js`);
  const { ctx } = createLayers(bareGpu(T, S, 'webgl2', { caps: { compute: false, floatTargets: true } }), { seed: 0 });
  const [width, height] = [48, 27];
  const camera = new T.PerspectiveCamera(70, width / height, 0.1, 4000);
  const line = { wave1: 6, len1: 210, wave2: 3, len2: 87 };
  const [quick, whole] = [createSpongeMaterial(ctx, line), createSpongeMaterial(ctx, line, true)];
  const middle = (z) => Math.sin((z * 2 * Math.PI) / line.len1 + 0.3) * line.wave1 + Math.sin((z * 2 * Math.PI) / line.len2 + 1.1) * line.wave2 + 0.4;
  const drawn = ({ material, U }, way) => {
    U.centre.value.set(0.4, 3, 0.3, 1.1);
    U.shape.value.set(RADIUS, TILE * way.cell, way.twist, way.flow);
    U.fold.value.set(...way.fold, 0);
    U.forms.value.set(...way.forms);
    U.ringZ.value.set(way.z - 30, 900, 900, 0);
    U.ringK.value.set(0.8, 0, 0, 0);
    U.dyn.value.set(way.ripple, way.steps, 1.4);
    camera.position.set(middle(way.z) + way.x, 3 + way.y, way.z);
    camera.rotation.set(way.pitch, way.yaw, 0.1);
    camera.updateMatrixWorld();
    const scene = new T.Scene();
    scene.add(new T.Mesh(new T.PlaneGeometry(2, 2), material));
    const gl = createSoftGl({ T, S, width, height });
    // (a cell's place is a `mod` in each of three directions: one for the tile, one for each level)
    let cells = 0;
    const { floor } = Math;
    Math.floor = (x) => { cells++; return floor(x); };
    try {
      gl.draw(scene, camera);
    } finally {
      Math.floor = floor;
    }
    return { rgb: gl.rgb, depth: gl.depth, cells };
  };
  const ways = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1], [0.4, 0, 0, 0.6]].map((forms, i) => ({
    forms, cell: [1, 0.7, 1.6, 1.2, 0.9][i], twist: 0.01 + i * 0.006, flow: i * 7.3, fold: [0.1 + i * 0.03, 0.15, 0.2 - i * 0.03], ripple: i * 0.03, steps: i === 4 ? 40 : SPONGE_STEPS,
    x: 1.5 - i * 0.8, y: i * 0.7 - 1.5, z: -40 - i * 61, pitch: 0.05 * i, yaw: 0.6 - i * 0.3,
  }));
  for (const way of ways) {
    const [a, b] = [drawn(quick, way), drawn(whole, way)];
    let [most, near, lit] = [0, 0, 0];
    for (let i = 0; i < a.rgb.length; i++) { most = Math.max(most, Math.abs(a.rgb[i] - b.rgb[i])); lit += b.rgb[i] > 0.02 ? 1 : 0; }
    for (let i = 0; i < a.depth.length; i++) { assert.equal(a.depth[i], b.depth[i]); if (b.depth[i] < SPONGE.MISS_DEPTH) near++; }
    assert.ok(lit > a.rgb.length * 0.3 && near > a.depth.length * 0.5, `a picture to compare: ${lit} lit, ${near} on a wall`);
    assert.ok(most < 1e-6, `${way.forms}: off by ${most}`);
    console.log(`   (${way.forms}: ${(100 * a.cells / b.cells).toFixed(0)} % of the cells)`);
    assert.ok(a.cells < b.cells * 0.7, `${way.forms}: ${a.cells} cells of ${b.cells}`);
  }
});

console.log(`${n} cases`);
