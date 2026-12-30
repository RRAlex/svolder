/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the live VJ's integration: the conductor's V read by the
// stages and the camera it was written for. Hit lengths come from tsl/hits.js's HIT_SPEC (a bar for the
// inverse and blackout moments), k always set by the conductor and Calm's halving owned by it alone
// (read at every stage), a timewarp that never goes NaN without a k, and the fog of war (no
// allocation per step and raster). Run: node voidgarden-vj-integration.mjs
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import v8 from 'node:v8';
import { cases, n } from './tally.mjs';

const THEME = '../../../bins/svolderd/web/themes/voidgarden';
const load = (path) => import(`${THEME}/${path}`);

const { okLater: ok } = cases(process.argv[2]);

const { createVj } = await load('vj/conductor.js');
const { createMemory } = await load('vj/memory.js');
const { HITS, JERKY, createV } = await load('vj/state.js');
const hits = await load('tsl/hits.js');
const { createFog, rasterize } = await load('layers/fogwar.js');
const moments = await load('tsl/moments.js');
const { SWING_PIVOT, createTimewarp } = await load('vj/timewarp.js');
const { HIT_SPEC, FREEZE, createHitStage, hitEnvelope } = hits;

const ALL = Object.freeze({ drift: 1, vjfx: true });

/** The conductor on a hand-made director at `bpm`, stepped at 60 a second (the loop's own steps, no
 * audio): `until(fn, seconds)` steps until `fn()` is true. Forced words fire on the next downbeat. */
function synth({ force, level = 1, bpm = 120, seed = 5 } = {}) {
  const vj = createVj({ seed, force, memory: createMemory() });
  const d = {
    seed, beat: 0.01, bpm, section: 'groove', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy: 0.5, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => seed + w * 1.3,
  };
  const values = { loud: 0.6, flux: 0.2 };
  const jumps = [];
  const s = {
    vj, d, V: vj.V, jumps, level,
    step(dt = 1 / 60) {
      d.beat += (dt * d.bpm) / 60;
      vj.step(dt, {
        director: d, values, events: [], level: s.level, afford: ALL, wallMs: 0, gapS: 0, jump: (i, c) => jumps.push({ i, c }),
      });
    },
    until(fn, seconds = 40) {
      for (let i = 0; i < seconds * 60 && !fn(); i++) s.step();
      return fn();
    },
  };
  return s;
}

/** The V slot `cat` of a conductor with the word `kind` forced, at the moment it started. */
function started(cat, kind, opts = {}) {
  const s = synth({ ...opts, force: { [cat]: kind } });
  assert.ok(s.until(() => s.V[cat].kind === kind), `${cat}:${kind} fired`);
  return s;
}

await ok('hit_lengths_come_from_hit_spec', async () => {
  for (const bpm of [80, 120, 174]) {
    for (const level of [1, 0.5]) {
      for (const kind of HITS) {
        if (level < 1 && JERKY.includes(kind)) continue;
        const s = started('hit', kind, { bpm, level });
        const spb = 60 / bpm;
        const stretch = level < 1 ? 1.5 : 1;
        let want;
        if (kind === 'plug') {
          want = (4 - (s.d.beat % 4)) * spb;
          assert.ok(want <= Math.min(spb, 0.5) + 1e-9 && want > Math.min(spb, 0.5) - 1 / 60 - 1e-9, `a plug at ${bpm} begins ${want.toFixed(3)} s before the downbeat`);
        } else if (kind === 'freeze') {
          want = Math.max(FREEZE.spanMinS, HIT_SPEC.freeze.beats * spb * stretch);
        } else {
          want = HIT_SPEC[kind].beats * spb * stretch;
        }
        assert.ok(Math.abs(s.V.hit.dur - want) < 1e-9, `${kind} at ${bpm} bpm level ${level}: ${s.V.hit.dur} vs ${want}`);
      }
    }
  }
});

await ok('a_plug_is_a_pull_on_the_last_beat_and_the_picture_is_back_on_the_downbeat', async () => {
  for (const bpm of [60, 96, 128, 174, 210]) {
    for (const rate of [20, 60, 144]) {
      const s = synth({ bpm, force: { hit: 'plug' } });
      const runs = [];
      for (let i = 0; i < 40 * rate; i++) {
        const was = s.V.hit.kind;
        s.step(1 / rate);
        if (s.V.hit.kind && !was) runs.push({ from: s.d.beat, s: 0 });
        if (s.V.hit.kind) runs.at(-1).s += 1 / rate;
        if (!s.V.hit.kind && was) runs.at(-1).to = s.d.beat;
      }
      const whole = runs.filter(({ to }) => to !== undefined);
      assert.ok(whole.length >= 2, `${bpm} bpm, ${rate} a second: ${whole.length} plugs`);
      for (const { from, to, s: long } of whole) {
        const where = `${bpm} bpm, ${rate} a second, from beat ${from.toFixed(2)} to ${to.toFixed(2)}`;
        assert.ok(from % 4 >= 3 - 1e-9, `${where}: it begins on the bar's last beat`);
        assert.ok(long <= 0.5 + 1e-9, `${where}: ${long.toFixed(2)} s`);
        assert.ok(to % 4 < (bpm / 60 / rate) + 1e-9, `${where}: the picture is back on the downbeat's own step`);
      }
    }
  }
});

await ok('inverse_and_blackout_last_a_bar', async () => {
  for (const bpm of [80, 120, 174]) {
    for (const kind of ['inverse', 'blackout']) {
      const s = started('moment', kind, { bpm });
      assert.ok(Math.abs(s.V.moment.dur - 4 * (60 / bpm)) < 1e-9, `${kind} at ${bpm}: ${s.V.moment.dur} is a bar`);
      assert.equal(HIT_SPEC[kind].beats, 4, 'the spec says a bar');
      // and it ends on the downbeat after its bar
      assert.ok(s.until(() => !s.V.moment.kind, 10), `${kind} ends`);
      const beat = s.d.beat;
      assert.ok(Math.abs(beat / 4 - Math.round(beat / 4)) < 0.1, `${kind} ended on a downbeat (${beat})`);
    }
  }
  // Calm stretches it to whole bars
  const calm = started('moment', 'blackout', { bpm: 120, level: 0.5 });
  const bars = calm.V.moment.dur / 2;
  assert.ok(bars >= 1 && Math.abs(bars - Math.round(bars)) < 1e-9, `whole bars at Calm (${bars})`);
});

await ok('k_is_always_set_by_the_conductor_and_owns_calms_halving', async () => {
  const cases = [['hit', 'white'], ['hit', 'negative'], ['moment', 'inverse'], ['moment', 'planet'], ['moment', 'bullet'],
    ['warp', 'portal'], ['warp', 'fold'], ['warp', 'streaks'], ['warp', 'drift'], ['moment', 'drift']];
  for (const [cat, kind] of cases) {
    for (const level of [1, 0.5]) {
      const s = started(cat, kind, { level });
      assert.equal(s.V[cat].k, level < 1 ? 0.5 : 1, `${cat}:${kind} level ${level}: k is Calm's 0.5 or 1`);
      if (kind === 'drift') assert.equal(s.V.drift.k, level < 1 ? 0.5 : 1, 'the drift slot too');
      if (kind === 'streaks' || kind === 'portal' || kind === 'fold' || kind === 'drift') assert.ok(Number.isFinite(s.V.warp.seed));
    }
  }
});

/** A `fakeParts` for the stages that need no GPU. */
const fakeParts = () => ({ S: { uniform: (value) => ({ value }) }, held: [] });

await ok('calm_halves_once_at_every_stage_reading_the_conductors_v', async () => {
  // hits: the white hit's strength is k times the full-level envelope, not a quarter of it
  {
    const s = started('hit', 'white', { level: 0.5 });
    s.until(() => s.V.hit.age > 0.05);
    const stage = createHitStage(fakeParts());
    stage.update(s.V, {}, null);
    const full = hitEnvelope('white', s.V.hit.age, s.V.hit.dur, 1);
    assert.ok(full > 0.5);
    assert.ok(Math.abs(stage.strengths.white.value - 0.5 * full) < 1e-9, `white at Calm ${stage.strengths.white.value} vs ${0.5 * full}`);
  }
  // the inverse moment is drawn by the hit stage, with the moment's k
  {
    const s = started('moment', 'inverse', { level: 0.5, bpm: 120 });
    s.until(() => s.V.moment.age > s.V.moment.dur * 0.4);
    const stage = createHitStage(fakeParts());
    stage.update(s.V, {}, null);
    const full = hitEnvelope('inverse', s.V.moment.age, s.V.moment.dur, 1);
    assert.ok(Math.abs(stage.strengths.inverse.value - 0.5 * full) < 1e-9, 'inverse at Calm is one halving');
  }
  // moments: a planet's strength is k times its life, and a portal's the same after the switch
  for (const [cat, kind] of [['moment', 'planet'], ['moment', 'wire'], ['warp', 'portal'], ['warp', 'fold']]) {
    const half = started(cat, kind, { level: 0.5 });
    half.until(() => (cat === 'warp' ? half.V.warp.switched && half.V.warp.age > half.V.warp.switchAt + 0.3 : half.V[cat].age > half.V[cat].dur * 0.4));
    const out = moments.createLooks();
    moments.looksOf(half.V, true, out);
    const one = JSON.parse(JSON.stringify(half.V));
    one.moment.k = 1;
    one.warp.k = 1;
    const outFull = moments.createLooks();
    moments.looksOf(one, true, outFull);
    assert.ok(outFull[kind] > 0.1, `${kind} is drawn (${outFull[kind]})`);
    assert.ok(Math.abs(out[kind] - 0.5 * outFull[kind]) < 1e-9, `${kind}: Calm ${out[kind]} is half of ${outFull[kind]}, once`);
  }
  // the camera: the portal's dolly and the bullet's swing are half of what k = 1 gives
  for (const [cat, kind] of [['warp', 'portal'], ['moment', 'bullet'], ['moment', 'planet'], ['warp', 'streaks']]) {
    const s = started(cat, kind, { level: 0.5 });
    s.until(() => (cat === 'warp' ? s.V.warp.age > s.V.warp.switchAt * 0.8 : s.V.moment.age > s.V.moment.dur * 0.6));
    const cam = {
      x: 1, y: 6, z: -3, lookX: 0, lookY: 3.6, lookZ: -34, fov: 55, roll: 0, aspect: 1.6,
    };
    const u = { time: 12.5, gt: 3 };
    const reach = (V) => {
      const tw = createTimewarp();
      tw.step(1 / 60, { cam, u, t: 12.5, V });
      const o = tw.step(1 / 60, { cam, u, t: 12.52, V });
      if (kind === 'streaks') return o.cam.fov - cam.fov;
      if (kind === 'planet') return o.cam.y - cam.y;
      if (kind === 'portal') return Math.hypot(o.cam.x - cam.x, o.cam.z - cam.z);
      // the bullet: the angle swung about its pivot
      const len = Math.hypot(cam.lookX - cam.x, cam.lookZ - cam.z);
      const px = cam.x + ((cam.lookX - cam.x) / len) * SWING_PIVOT;
      const pz = cam.z + ((cam.lookZ - cam.z) / len) * SWING_PIVOT;
      return Math.abs(Math.atan2(o.cam.z - pz, o.cam.x - px) - Math.atan2(cam.z - pz, cam.x - px));
    };
    const copy = JSON.parse(JSON.stringify(s.V));
    copy.moment.k = 1;
    copy.warp.k = 1;
    // a bullet swings past half a turn: the angle is read early in the swing, before it wraps
    if (kind === 'bullet') { s.V.moment.age = s.V.moment.dur * 0.25; copy.moment.age = s.V.moment.age; }
    const half = reach(s.V);
    const full = reach(copy);
    assert.ok(full > 0.5, `${kind} moves the camera at k 1 (${full})`);
    assert.ok(Math.abs(half - 0.5 * full) < 0.02 * full, `${kind}: Calm moves ${half} of ${full}, once`);
  }
  // the drift: its slot carries Calm's half and the stage multiplies it by the envelope only
  // (tsl/drift.js `update`: `env.hold * d.k`); its own harness checks the draw
  {
    const s = started('warp', 'drift', { level: 0.5 });
    assert.equal(s.V.drift.k, 0.5);
    assert.equal(s.V.warp.k, 0.5);
  }
});

await ok('a_timewarp_and_the_moment_looks_without_a_k_never_go_nan', async () => {
  const V = createV();
  V.level = 1;
  const cam = {
    x: 1, y: 6, z: -3, lookX: 0, lookY: 3.6, lookZ: -34, fov: 55, roll: 0, aspect: 1.6,
  };
  const u = { time: 12.5, gt: 3 };
  for (const [slot, kind] of [['moment', 'bullet'], ['moment', 'planet'], ['moment', 'rewind'], ['warp', 'portal'], ['warp', 'streaks'], ['warp', 'fold']]) {
    const v = createV();
    v[slot].kind = kind;
    v[slot].dur = 3;
    v[slot].switchAt = 1.5;
    v[slot].seed = 4;
    delete v[slot].k;
    const tw = createTimewarp();
    for (let i = 0; i < 40; i++) {
      v[slot].age = i / 20;
      const o = tw.step(1 / 20, { cam, u, t: 12.5 + i / 20, V: v });
      for (const key of ['x', 'y', 'z', 'lookX', 'lookY', 'lookZ', 'fov', 'roll']) {
        assert.ok(Number.isFinite(o.cam[key]), `${slot}:${kind}: cam.${key} is finite (${o.cam[key]})`);
      }
    }
    const out = moments.createLooks();
    v.warp.switched = true;
    moments.looksOf(v, true, out);
    for (const name of moments.MOMENT_STRENGTHS) assert.ok(Number.isFinite(out[name]), `${slot}:${kind}: looks.${name} is finite`);
  }
});

await ok('the_fog_allocates_nothing_per_step_and_raster', async () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc');
  const fog = createFog();
  const packed = new Uint8Array(4 * hits.OPEN_W * hits.OPEN_H);
  const events = [{ type: 'kick', amp: 0.9 }, { type: 'hat', amp: 0.7 }];
  const input = {
    on: true, level: 1, still: false, events, bpm: 120, bass: 0.5, age: 1, seed: 9,
  };
  let frames = 0;
  const frame = (raster) => {
    input.age += 1 / 60;
    frames++;
    input.events = frames % 4 === 0 ? events : null;
    fog.step(1 / 60, input);
    if (raster) rasterize(fog.out, fog.hat, packed, hits.OPEN_W, hits.OPEN_H, 16 / 9);
  };
  // the tier-up of a rarely hot path allocates once: the steps run long before the measure, the raster (a hot loop) a while
  for (let i = 0; i < 20000; i++) frame(i % 50 === 0);
  for (let i = 0; i < 300; i++) frame(true);
  gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 4000; i++) frame(true);
  const grown = process.memoryUsage().heapUsed - before;
  assert.ok(grown < 150000, `4000 steps and rasters grew the heap by ${grown} bytes`);
});

console.log(`voidgarden-vj-integration: ${n} ok`);
