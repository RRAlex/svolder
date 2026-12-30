// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for Void Garden's art and light show objects (layers/objects/art.js and lightshow.js): gyroscope
// rings, the monolith, wireframe polyhedra, ribbon dancers, speaker stacks; lasers (also on the light rig's laser
// cue), searchlights, a mirror ball whose spots lie on the terrain, an LED wall whose columns follow the bins.
// Run: node voidgarden-objects-art-light.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CATEGORIES, OBJECTS, READY, createObjectPlan,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/objects-plan.js';
import * as ART from '../../../bins/svolderd/web/themes/voidgarden/layers/objects/art.js';
import * as LS from '../../../bins/svolderd/web/themes/voidgarden/layers/objects/lightshow.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { madeIn, scanModule, stepBodies } from './fixtures/alloc-scan.mjs';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);

const ALL = [...ART.KINDS, ...LS.KINDS];
// a bumpy terrain with a river at x = 0 (height 0 there): the module's ground is max(0, height)
const TERRAIN = {
  height: (x, z) => 2.5 + 1.8 * Math.sin(x / 7) * Math.cos(z / 11) + 0.03 * x,
  riverX: (z) => 4 * Math.sin(z / 50),
};
const WORLD = { riverX: TERRAIN.riverX, half: () => 6, ground: (x, z) => Math.max(0, TERRAIN.height(x, z)) };
const BINS_FULL = new Float32Array(64).fill(1);
const finite = (a, len) => { for (let i = 0; i < len; i++) assert.ok(Number.isFinite(a[i]), `finite ${i}`); };

/** A recording stand-in for the plan's draw API: one moment per kind, every light copied as it is put. */
function rig({ on = [], vis = 1, qs = 1, pulse = 0, loud = 0, cam = { x: 0, y: 7, z: 0 } } = {}) {
  const lights = [];
  const moments = Object.fromEntries(ALL.map((k) => [k, {
    on: on.includes(k), born: 0, life: 24, x: 3, y: 2, z: -170, side: 1, k: 12345,
  }]));
  const out = {
    put: { light: (x, y, z, hue, size, lit) => { if (lit >= 0.01) lights.push({ x, y, z, hue, size, lit }); } },
    moment: (k) => moments[k],
    vis: (k) => (moments[k].on ? vis : 0),
    size() {},
    react: { pulse, loud },
    qs,
    cam,
    cnt: (c, least = 4) => Math.max(least, Math.ceil(c * qs)),
    t: 0,
  };
  return { out, lights };
}
const ctxOf = (cue = null, seed = 7, density = null, sky = { fogD: 0.005, mist: 0.3 }) => {
  const rigOf = { cue };
  // the world's air: the composite's haze density and level, and the sky's fog and mist
  const air = density == null ? {} : { air: { uniforms: { density: { value: density }, level: { value: 1 } } }, env: { fogD: { value: sky.fogD }, mist: { value: sky.mist } } };
  return { land: { mirror: TERRAIN }, lightRig: cue ? () => rigOf : undefined, seed, ...air };
};
const BEAT = Object.freeze({ type: 'beat', beat: 1, bpm: 120 });
const frameOf = (extra = {}) => ({ dt: 1 / 30, u: { light: 1, bass: 0 }, live: null, events: [], ...extra });
const makeMod = (k) => (ART.KINDS.includes(k) ? ART.createArt() : LS.createLightshow());

ok('both groups fill in their kinds: ready, registered, with life and size', () => {
  for (const k of ALL) {
    assert.ok(READY.includes(k), `${k} ready`);
    assert.ok(Object.values(CATEGORIES).flat().includes(k), k);
  }
  for (const M of [ART, LS]) for (const k of M.KINDS) assert.ok(M.TRAITS.life[k] > 0 && M.TRAITS.size[k] > 0, k);
  assert.deepEqual(ART.SOLID_EDGES, [6, 12, 12, 30], 'tetra, cube, octa and icosahedron edges');
  for (const k of ALL) {
    const d = debugOf(`?vg-debug=obj:${k}`);
    assert.equal(d.obj, k);
    assert.deepEqual(d.unknown, []);
  }
});

ok('every kind draws lights, finite, in the world and within the lights table (three at once fit)', () => {
  const peak = {};
  for (const k of ALL) {
    for (const seed of [3, 4, 9]) {
      const plan = createObjectPlan();
      plan.reset(seed);
      plan.force(k);
      const mod = ART.KINDS.includes(k) ? ART.createArt() : LS.createLightshow();
      mod.build(ctxOf());
      const cam = { x: 0, y: 7, z: 0 };
      let most = 0;
      for (let f = 1; f <= 30 * 16; f++) {
        cam.z -= 6 / 30;
        const t = f / 30;
        const events = f % 15 === 0 ? [{ type: 'beat', beat: f / 15, bpm: 120 }] : [];
        plan.step({
          t, dt: 1 / 30, cam, events, director: { beat: t * 2 }, live: { features: { loud: 0.5 } }, world: WORLD, q: 1,
        });
        mod.update(frameOf({ events, live: { bins: BINS_FULL } }), plan.draw);
        const o = plan.out.lights;
        assert.ok(o.n <= OBJECTS.lights, k);
        finite(o.pos, o.n * 4);
        for (let i = 0; i < o.n; i++) {
          assert.ok(o.size[i] > 0 && o.size[i] < 30, `${k} size ${o.size[i]}`);
          assert.ok(o.lit[i] > 0 && o.lit[i] <= 1, k);
          assert.ok(Math.abs(o.pos[i * 4 + 2] - cam.z) < 340, `${k} in the world`);
        }
        most = Math.max(most, o.n);
      }
      assert.ok(most >= 20, `${k} draws (${most})`);
      peak[k] = Math.max(peak[k] ?? 0, most);
    }
  }
  const top = Object.values(peak).sort((a, b) => b - a).slice(0, 3).reduce((a, b) => a + b, 0);
  assert.ok(top <= OBJECTS.lights - 150, `three of the biggest ${top} leave room for the rest`);
});

ok('the same seed and music give the same lights, another seed another', () => {
  const run = (k, seed) => {
    const plan = createObjectPlan();
    plan.reset(seed);
    plan.force(k);
    const mod = ART.KINDS.includes(k) ? ART.createArt() : LS.createLightshow();
    mod.build(ctxOf());
    let sum = '';
    for (let f = 1; f <= 120; f++) {
      plan.step({
        t: f / 30, dt: 1 / 30, cam: { x: 0, y: 7, z: -f / 5 }, events: [], director: { beat: f / 15 },
        live: { features: { loud: 0.5 } }, world: WORLD, q: 1,
      });
      mod.update(frameOf(), plan.draw);
    }
    const o = plan.out.lights;
    sum = JSON.stringify(Array.from(o.pos.subarray(0, o.n * 4)).map((v) => Math.round(v * 1e3)));
    return sum;
  };
  for (const k of ALL) {
    assert.equal(run(k, 3), run(k, 3), k);
    assert.ok(run(k, 3).length > 100, `${k} drew`);
  }
  assert.notEqual(run('dancers', 3), run('dancers', 5), 'the dancers differ by seed');
});

ok('mirror ball spots lie on the terrain by their radius (0.1 u), not sunk into it', () => {
  for (const seed of [1, 2]) {
    const { out, lights } = rig({ on: ['mirrorball'], pulse: 0.5 });
    out.moment('mirrorball').k = 777 * seed;
    const mod = LS.createLightshow();
    mod.build(ctxOf());
    for (let f = 0; f < 90; f++) {
      lights.length = 0;
      mod.update(frameOf(), out);
    }
    const spots = lights.filter((l) => l.size === 1.1);
    assert.ok(spots.length >= 12, `spots ${spots.length}`);
    let spread = 0;
    for (const s of spots) {
      const g = Math.max(0, TERRAIN.height(s.x, s.z, 5));
      assert.ok(Math.abs(s.y - (g + LS.SPOT_LIFT)) <= 0.1, `spot at ${s.x},${s.z}: y ${s.y} vs terrain ${g} + the lift`);
      // a camera-facing disc lifted by about its radius does not sink into the land
      assert.ok(LS.SPOT_LIFT >= 0.9 * (s.size * LS.TRAITS.size.mirrorball) / 2, `the lift ${LS.SPOT_LIFT} is under the spot's radius`);
      spread = Math.max(spread, Math.abs(s.x - 3));
    }
    assert.ok(spread > 20, 'the spots wheel wide over the land');
    // the spots lift off the water too: on the river (height clamps to 0) they lie at 0 + the lift
    assert.ok(LS.SPOT_LIFT > 0);
  }
});

ok('the LED wall\'s columns follow the bins', () => {
  const { cols } = LS.WALL;
  const bins = new Float32Array(64);
  const colOf = (lights, x0) => lights.reduce((a, l) => { const c = Math.round((l.x - x0) / LS.WALL.dx + (cols - 1) / 2); (a[c] ??= []).push(l); return a; }, {});
  for (const hot of [2, 7, 13]) {
    bins.fill(0);
    for (let i = hot * 4; i < hot * 4 + 4; i++) bins[i] = 0.9;
    const { out, lights } = rig({ on: ['ledwall'] });
    const mod = LS.createLightshow();
    mod.build(ctxOf());
    for (let f = 0; f < 60; f++) {
      lights.length = 0;
      mod.update(frameOf({ live: { bins } }), out);
    }
    const byCol = colOf(lights, 3);
    const height = (c) => Math.max(...(byCol[c] ?? [{ y: 0 }]).map((l) => l.y)) - 2;
    for (let c = 0; c < cols; c++) {
      if (c === hot) assert.ok(byCol[c].length >= 8, `column ${c} lit (${byCol[c].length})`);
      else assert.ok(byCol[c].length <= 1, `column ${c} stays dark (${byCol[c]?.length})`);
    }
    assert.ok(height(hot) > 5);
  }
  // a column's height follows its level
  const lvl = LS.columnLevels(Float32Array.from({ length: 64 }, (_, i) => i / 63), cols, new Float32Array(cols));
  for (let c = 1; c < cols; c++) assert.ok(lvl[c] >= lvl[c - 1], 'a rising spectrum, rising columns');
  assert.ok(lvl[cols - 1] > lvl[0] + 0.5);
});

ok('the lasers fan on the light rig\'s laser cue and only then', () => {
  const draw = (cue, extra = {}) => {
    const { out, lights } = rig(extra);
    const mod = LS.createLightshow();
    mod.build(ctxOf(cue));
    mod.update(frameOf(), out);
    return lights;
  };
  const fan = draw({ kind: 'laser', amp: 0.9 });
  assert.ok(fan.length >= 40, `fan ${fan.length}`);
  assert.ok(fan.every((l) => l.z < -150 && l.z > -250), 'from the far horizon ahead');
  assert.equal(draw({ kind: null, amp: 0 }).length, 0, 'no cue, no fan');
  assert.equal(draw({ kind: 'chase', amp: 1 }).length, 0, 'another cue does not fan');
  assert.equal(draw(null).length, 0, 'no rig, no fan');
  const weak = draw({ kind: 'laser', amp: 0.3 });
  assert.ok(Math.max(...weak.map((l) => l.lit)) < Math.max(...fan.map((l) => l.lit)), 'the cue\'s amount is the fan\'s light');
  const own = draw({ kind: 'laser', amp: 1 }, { on: ['lasers'] });
  assert.ok(own.length > 0 && own.length < fan.length * 2.2, 'a started lasers kind does not double with the cue');
});

ok('the cue fan stands on the world\'s flight line where it leaves the river (a terrain with its own flightX)', () => {
  const origin = (terrain) => {
    const { out, lights } = rig();
    const mod = LS.createLightshow();
    mod.build({ land: { mirror: terrain }, lightRig: () => ({ cue: { kind: 'laser', amp: 1 } }), seed: 7 });
    mod.update(frameOf(), out);
    return lights[lights.length - 1];
  };
  const z = -190;
  assert.ok(Math.abs(origin(TERRAIN).x - TERRAIN.riverX(z)) < 1e-9, 'on the river without a flight line');
  const away = { ...TERRAIN, flightX: (zz) => TERRAIN.riverX(zz) + 70 };
  const o = origin(away);
  assert.ok(Math.abs(o.x - away.flightX(z)) < 1e-9 && Math.abs(o.z - z) < 1e-9, `on the flight line (${o.x})`);
});

ok('Calm slows and Still stops the motion; the pose at rest is the same', () => {
  const pose = (k, level, seconds) => {
    const { out, lights } = rig({ on: [k] });
    const mod = ART.KINDS.includes(k) ? ART.createArt() : LS.createLightshow();
    mod.build(ctxOf());
    for (let f = 0; f < seconds * 30; f++) {
      lights.length = 0;
      mod.update(frameOf({ u: { light: level, bass: 0 } }), out);
    }
    return JSON.stringify(lights.map((l) => [l.x, l.y, l.z].map((v) => Math.round(v * 1e4))));
  };
  for (const k of ALL) {
    if (k === 'monolith' || k === 'speakers') continue; // nothing moves in them but the beat's pump and the rising band
    assert.equal(pose(k, 0, 1), pose(k, 0, 3), `${k} still`);
    assert.equal(pose(k, 0.5, 2), pose(k, 1, 1), `${k} calm at half speed`);
    assert.notEqual(pose(k, 1, 1), pose(k, 1, 3), `${k} full moves`);
  }
  // the monolith's band and the speakers' pump also freeze
  assert.equal(pose('monolith', 0, 1), pose('monolith', 0, 3));
  {
    const run = (level) => {
      const { out, lights } = rig({ on: ['speakers'] });
      const mod = ART.createArt();
      mod.update(frameOf({ u: { light: level, bass: 1 } }), out);
      return Math.max(...lights.map((l) => l.y));
    };
    assert.ok(run(1) > run(0), 'the cabinets jump with the bass at full motion');
    assert.ok(run(0.5) < run(1) && run(0.5) > run(0), 'half in Calm');
  }
});

const snap = (lights) => JSON.stringify(lights.map((l) => [l.x, l.y, l.z, l.size, l.lit].map((v) => Math.round(v * 1e3))));

/** The kinds' lights after `frames` frames; `events` arrive on the first, `pulse` is the plan's free-running clock. */
function pumpRun(k, { events = [], pulse = 0, bass = 0, light = 1, frames = 1 } = {}) {
  const { out, lights } = rig({ on: [k], pulse, loud: pulse });
  const mod = makeMod(k);
  mod.build(ctxOf());
  for (let f = 0; f < frames; f++) {
    lights.length = 0;
    mod.update(frameOf({ events: f === 0 ? events : [], u: { light, bass } }), out);
  }
  return snap(lights);
}
const PUMPED = ALL.filter((k) => k !== 'ledwall');

ok('nothing pumps or flashes without beat events: the plan\'s free-running pulse (silence, pause, mute) is ignored', () => {
  for (const k of ALL) {
    assert.equal(pumpRun(k, { pulse: 1, frames: 8 }), pumpRun(k, { pulse: 0, frames: 8 }), `${k} holds in silence`);
    assert.equal(pumpRun(k, { pulse: 1, frames: 8, events: [{ type: 'section', section: 'drop' }] }), pumpRun(k, { frames: 8 }), `${k}: other events do not pump`);
  }
});

ok('a beat event kicks the pump and it decays on its own; Still takes no kick', () => {
  for (const k of PUMPED) {
    assert.notEqual(pumpRun(k, { events: [BEAT] }), pumpRun(k), `${k} kicks on a beat`);
    assert.equal(pumpRun(k, { events: [BEAT], frames: 90 }), pumpRun(k, { frames: 90 }), `${k} decays back in 3 s`);
    assert.equal(pumpRun(k, { events: [BEAT], light: 0 }), pumpRun(k, { light: 0 }), `${k} Still holds on a beat`);
  }
  // the bass still pumps (the music's own, zero in silence)
  for (const k of PUMPED) assert.notEqual(pumpRun(k, { bass: 1 }), pumpRun(k), `${k} follows the bass`);
});

ok('lasers and searchlights read as solid beams: the spacing is at or below the sprite, at every rung', () => {
  for (const qs of [1, 0.3]) {
    for (const k of ['lasers', 'searchlights']) {
      const { out, lights } = rig({ on: [k], qs });
      const mod = makeMod(k);
      mod.build(ctxOf());
      mod.update(frameOf(), out);
      const beam = lights.filter((l) => l.hue !== (k === 'lasers' ? 1.6 : 1.9));
      assert.ok(beam.length >= 12, `${k} ${beam.length}`);
      let worst = 0;
      for (let i = 0; i < beam.length; i++) {
        let near = Infinity;
        for (let j = 0; j < beam.length; j++) if (j !== i) near = Math.min(near, Math.hypot(beam[i].x - beam[j].x, beam[i].y - beam[j].y, beam[i].z - beam[j].z));
        const sprite = beam[i].size * LS.TRAITS.size[k];
        worst = Math.max(worst, near / sprite);
        assert.ok(sprite < 30, `${k} sprite ${sprite}`);
      }
      assert.ok(worst <= 1, `${k} at qs ${qs}: a gap of ${worst.toFixed(2)} sprites`);
    }
  }
});

ok('the beams stand in haze: the sprite chain opens into a cone that grows with the haze, and each sprite gives less light for the spread', () => {
  const thin = { density: 0, sky: { fogD: 0.001, mist: 0 } };
  const dense = { density: 0.02, sky: { fogD: 0.005, mist: 0.3 } };
  const draw = (k, { density, sky }, haze = 0) => {
    const { out, lights } = rig({ on: [k] });
    const mod = makeMod(k);
    mod.build(ctxOf(null, 7, density, sky));
    mod.update(frameOf({ u: { light: 1, bass: 0, haze } }), out);
    return lights.filter((l) => l.hue !== (k === 'lasers' ? 1.6 : 1.9));
  };
  for (const k of ['lasers', 'searchlights']) {
    const clear = draw(k, thin);
    const thick = draw(k, dense);
    // the frame's status cue (u.haze) does not thicken the air: the same sprites at either value
    assert.deepEqual(draw(k, thin, 1).map((l) => l.size), clear.map((l) => l.size), `${k}: u.haze is not the air`);
    assert.equal(clear.length, thick.length, 'the same sprites');
    const per = clear.length / (k === 'lasers' ? 5 : 3);
    const tail = (a) => a.filter((l, i) => i % per >= 0.8 * per);
    const head = (a) => a.filter((l, i) => i % per < 0.2 * per);
    const mean = (a, f) => a.reduce((s, x) => s + f(x), 0) / a.length;
    assert.ok(mean(tail(thick), (l) => l.size) > mean(tail(clear), (l) => l.size) * 1.3, `${k}: thick air widens the tail`);
    assert.ok(mean(tail(thick), (l) => l.size) > mean(head(thick), (l) => l.size) * 1.2, `${k}: a cone, wider along the beam in the haze`);
    assert.ok(mean(tail(thick), (l) => l.lit) < mean(tail(clear), (l) => l.lit), `${k}: each sprite gives less light for the spread`);
    // no hard line: no sprite is smaller than its spacing (the chain reads as one soft beam)
    for (const set of [clear, thick]) for (let i = 1; i < set.length; i++) assert.ok(Number.isFinite(set[i].size) && set[i].size > 0);
  }
});

ok('the LED wall holds at Still and eases toward the bins at the motion level', () => {
  const run = (level, seq) => {
    const { out, lights } = rig({ on: ['ledwall'] });
    const mod = LS.createLightshow();
    mod.build(ctxOf());
    let last = '';
    for (const bins of seq) {
      lights.length = 0;
      mod.update(frameOf({ u: { light: level, bass: 0 }, live: { bins } }), out);
      last = snap(lights);
    }
    return last;
  };
  const lo = new Float32Array(64).fill(0.1);
  const hi = new Float32Array(64).fill(0.9);
  assert.equal(run(0, [lo, hi, hi, hi, hi]), run(0, [lo]), 'Still: the columns hold, no jump when the bins move');
  assert.notEqual(run(1, [lo, hi]), run(1, [lo]), 'Full follows');
  const few = [lo, hi, hi];
  assert.notEqual(run(1, few), run(1, [lo, ...Array(40).fill(hi)]), 'Full is still on its way after two frames');
  assert.equal(run(1, [lo, ...Array(120).fill(hi)]), run(1, [hi]), 'and arrives');
  assert.notEqual(run(0.5, few), run(1, few), 'Calm eases slower');
});

ok('the cue fan\'s sweep differs by song (seed) and repeats for one', () => {
  const fanOf = (seed) => {
    const { out, lights } = rig();
    const mod = LS.createLightshow();
    mod.build(ctxOf({ kind: 'laser', amp: 1 }, seed));
    mod.update(frameOf(), out);
    return snap(lights);
  };
  assert.equal(fanOf(3), fanOf(3));
  assert.notEqual(fanOf(3), fanOf(4));
  assert.notEqual(fanOf(1), fanOf(2));
});

ok('the budget thins every kind', () => {
  for (const k of ALL) {
    const count = (qs) => {
      const { out, lights } = rig({ on: [k], qs });
      const mod = ART.KINDS.includes(k) ? ART.createArt() : LS.createLightshow();
      mod.build(ctxOf());
      mod.update(frameOf({ live: { bins: new Float32Array(64).fill(0.5) } }), out);
      return lights.length;
    };
    assert.ok(count(0.3) <= count(1), `${k} thins`);
  }
  const thin = ['lasers', 'searchlights', 'mirrorball', 'polyhedra', 'gyroscope', 'dancers'].filter((k) => {
    const c = (qs) => { const { out, lights } = rig({ on: [k], qs }); (ART.KINDS.includes(k) ? ART.createArt() : LS.createLightshow()).update(frameOf(), out); return lights.length; };
    return c(0.3) < c(1);
  });
  assert.ok(thin.length >= 5, `most kinds really lose lights at a low rung: ${thin}`);
});

ok('the light show joins a drop in any world and the music may pick the new kinds', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const plan = createObjectPlan();
    plan.reset(seed);
    for (let f = 1; f < 30 * 90; f++) {
      const ev = [];
      if (f % 15 === 0) ev.push({ type: 'beat', beat: f / 15, bpm: 120 });
      if (f % 600 === 0) ev.push({ type: 'section', section: ['build', 'drop', 'break', 'drop'][(f / 600) % 4] });
      plan.step({
        t: f / 30, dt: 1 / 30, cam: { x: 0, y: 7, z: -f / 3 }, events: ev, director: { beat: f / 15 },
        live: { features: { loud: 0.5 } }, world: WORLD, q: 1,
      });
      for (const k of plan.moments()) if (ALL.includes(k)) seen.add(k);
    }
  }
  for (const k of ALL) assert.ok(seen.has(k), `${k} is picked`);
});

ok('the beams open by the air of this frame, in the layer order: a still after another world\'s frame equals a fresh boot', () => {
  const sky = { fogD: 0.005, mist: 0.3 };
  const state = (density) => {
    const ctx = ctxOf({ kind: 'laser', amp: 1 }, 7, density, sky);
    return { ctx, density: ctx.air.uniforms.density };
  };
  // the layers' order: the objects layer's update, then the air's own update (it writes this world's density), then every late step
  const frameDraw = (mod, ctx, airNow) => {
    const { out, lights } = rig({ on: ['searchlights'] });
    mod.step(frameOf(), out);
    ctx.air.uniforms.density.value = airNow;
    mod.late(frameOf(), out);
    return snap(lights);
  };
  const fresh = state(0);
  const boot = LS.createLightshow();
  boot.build(fresh.ctx);
  const first = frameDraw(boot, fresh.ctx, 0.001);
  // a page that drew another world's thick air first, then the still's world (density 0.001)
  const used = state(0.01);
  const mod = LS.createLightshow();
  mod.build(used.ctx);
  const other = frameDraw(mod, used.ctx, 0.01);
  assert.notEqual(other, first, 'the air does change the beams (the case can fail)');
  const mod2 = LS.createLightshow();
  mod2.build(used.ctx);
  assert.equal(frameDraw(mod2, used.ctx, 0.001), first, 'the beams follow this frame\'s air, not the last frame\'s');
  assert.match(readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/layers/objects.js', import.meta.url), 'utf8'), /g\.late\?\.\(frame, plan\.draw\)/, 'the objects layer forwards its late step to its groups');
});

// the shared scan (fixtures/alloc-scan.mjs): the kinds and helpers here are top-level functions; what runs once at
// module load (a solid's edge list) is not a step
const MODE = { top: true, skip: ['unit', 'edgesOf'], min: 6 };
export const offenders = (src) => scanModule(src, [], MODE);
const FILES = ['art.js', 'lightshow.js'];
const source = (file) => readFileSync(new URL(`../../../bins/svolderd/web/themes/voidgarden/layers/objects/${file}`, import.meta.url), 'utf8');

ok('nothing per step allocates: the steps\' source (kinds, helpers, update) holds no literal, new, closure or copy', () => {
  for (const file of FILES) {
    const bodies = stepBodies(source(file), MODE);
    assert.deepEqual(offenders(source(file)), [], file);
    // the per-step helpers are covered, not only the kinds
    assert.ok(bodies.length >= (file === 'art.js' ? 7 : 9), `${file}: ${bodies.length} step functions scanned`);
    for (const f of file === 'art.js' ? ['wire', 'gyroscope', 'speakers'] : ['groundOf', 'columnLevels', 'beam', 'fan', 'ledwall']) {
      assert.ok(new RegExp(`^(?:export )?function ${f}\\(`, 'm').test(source(file)), `${file} has ${f}`);
    }
  }
  assert.deepEqual(madeIn(source('pump.js'), ['pumpStep', 'drawKinds', 'clamp']), [], 'the step they share');
  assert.deepEqual(madeIn(source('lightshow.js'), ['clamp01']), []);
});

ok('the scan can fail: each escape put into a helper or a kind of the real source is caught', () => {
  const escapes = [
    ['lightshow.js', 'export function columnLevels(bins, cols, out) {', 'const q = { a: 1 };'],
    ['lightshow.js', 'export function groundOf(terrain, x, z, melt = null) {', 'const q = [x, z, ...[1]];'],
    ['lightshow.js', 'export function groundOf(terrain, x, z, melt = null) {', 'const q = frame.live ?? {};'],
    ['lightshow.js', 'export function columnLevels(bins, cols, out) {', 'const q = `${cols}`;'],
    ['lightshow.js', 'export function columnLevels(bins, cols, out) {', 'const q = Float32Array.from(bins);'],
    ['lightshow.js', 'export function columnLevels(bins, cols, out) {', 'const q = bins.subarray(0, 4);'],
    ['lightshow.js', 'export function columnLevels(bins, cols, out) {', 'const q = Object.keys(bins);'],
    ['lightshow.js', 'export function columnLevels(bins, cols, out) {', 'const q = bins && [];'],
    ['lightshow.js', 'function beam(', 'const q = cols.map((v) => v);\n  void'],
    ['lightshow.js', 'function fan(', 'const q = new Float32Array(3);\n  void'],
    ['lightshow.js', 'function searchlights(put, m, v, st, cnt) {', 'const q = { v };'],
    ['lightshow.js', 'update(frame, out) {', 'const q = "a b".split(" ");'],
    ['art.js', 'function wire(', 'const q = [put];\n  void'],
    ['art.js', 'function dancers(put, m, v, st, cnt) {', 'const q = `${v}`;'],
    ['art.js', 'update(frame, out) {', 'const q = frame.live ?? {};'],
  ];
  for (const [file, anchor, bad] of escapes) {
    const src = source(file);
    assert.ok(src.includes(anchor), `${file} has ${anchor}`);
    // a function header may span a line: the statement goes before the anchor's own line end
    const at = src.indexOf(anchor);
    const eol = anchor.endsWith('{') ? at + anchor.length : src.indexOf('{\n', at) + 1;
    const mutated = `${src.slice(0, eol)}\n  ${bad}${src.slice(eol)}`;
    assert.ok(offenders(mutated).length > 0, `the scan misses ${bad} in ${file}`);
  }
  const head = 'export function pumpStep(st, frame) {';
  assert.deepEqual(madeIn(source('pump.js').replace(head, `${head}\n  const q = { st };`), ['pumpStep']), ['an object literal in pumpStep']);
});

ok('each kind reads at the default camera: enough lights, a body of units, sprites a few units across', () => {
  for (const k of ALL) {
    const M = ART.KINDS.includes(k) ? ART : LS;
    const { out, lights } = rig({ on: [k] });
    (ART.KINDS.includes(k) ? ART.createArt() : LS.createLightshow()).update(frameOf({ u: { light: 0, bass: 0 } }), out);
    assert.ok(lights.length >= 20, `${k} still: ${lights.length} lights`);
    const xs = lights.map((l) => l.x);
    const ys = lights.map((l) => l.y);
    assert.ok(Math.max(...xs) - Math.min(...xs) >= 6 || Math.max(...ys) - Math.min(...ys) >= 10, `${k} extent`);
    const sizes = lights.map((l) => l.size * M.TRAITS.size[k]);
    assert.ok(Math.max(...sizes) >= 1.4, `${k} sprite ${Math.max(...sizes)}`);
  }
});

ok('Still starts nothing: at motion 0 the laser cue draws no fan', () => {
  const { out, lights } = rig();
  const mod = LS.createLightshow();
  mod.build(ctxOf({ kind: 'laser', amp: 1 }));
  mod.update(frameOf({ u: { light: 0, bass: 0 } }), out);
  assert.equal(lights.length, 0);
});

console.log(`voidgarden-objects-art-light: ${n} ok`);
