/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's liquid blobs (themes/voidgarden/layers/liquid.js, liquid-kinds.js): a share of the
// visits to a river carry them and each visit differs; they begin only on a beat, hold under Still and pause, and are
// pulled together by the bass, split by a snare and thrown by a drop; the pass is made only while a visit shows them and
// a still is the same every time. Run: node voidgarden-liquid.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { cases, n } from './tally.mjs';

const WEB = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const T = await import(new URL('vendor/three.webgpu.js', WEB).href);
const S = await import(new URL('vendor/three.tsl.js', WEB).href);
const { createLayers } = await import(new URL('layers.js', WEB).href);
const { liquidLayer } = await import(new URL('layers/liquid.js', WEB).href);
const K = await import(new URL('layers/liquid-kinds.js', WEB).href);
const { createTerrain } = await import(new URL('layers/land.js', WEB).href);
const { createMirror } = await import(new URL('worlds/mirror.js', WEB).href);
const { FORMS: FOLDS } = await import(new URL('tsl/mirror.js', WEB).href);
const { mulberry } = await import(new URL('rng.js', WEB).href);

const { ok } = cases(process.argv[2]);

ok('a share of the river visits carry the blobs, none elsewhere, each visit its own', () => {
  const picks = Array.from({ length: 3000 }, (_, i) => K.pickLiquid(i, 'ground', true));
  const share = picks.filter((p) => p.shown).length / picks.length;
  assert.ok(share > 0.3 && share < 0.6, `share ${share}`);
  for (const kind of ['sky', 'space', 'underwater', 'tunnel', 'grid', 'data']) {
    assert.equal(K.pickLiquid(2, kind, true).shown, false, kind);
  }
  assert.ok(Array.from({ length: 200 }, (_, i) => K.pickLiquid(i, 'ground', false)).every((p) => !p.shown), 'no river, none');
  assert.equal(new Set(picks.map((p) => p.finishes)).size, K.FINISHES.length);
  assert.equal(new Set(picks.map((p) => p.forms)).size, K.FORMS.length);
  assert.ok(new Set(picks.map((p) => p.count)).size > 1 && new Set(picks.map((p) => Math.round(p.size * 10))).size > 3);
  const ep = [0, 1, 2].map((i) => K.episodeOf(picks[0], i));
  assert.equal(new Set(ep.map((e) => e.finish)).size, 3, 'one rising after another changes its finish');
  assert.equal(new Set(ep.map((e) => e.form)).size, 3);
});

const base = { age: 8, t: 4, bass: 0, split: 0, squeeze: 0, lift: -1 };
const ballsOf = (over, pick = K.pickLiquid(3, 'ground', true)) => {
  const out = new Float32Array(K.LIQUID.most * 4);
  const count = K.shapeOf(pick, K.episodeOf(pick, 0), { ...base, ...over }, out);
  return { out, count, core: [out[0], out[1], out[2], out[3]] };
};
const spread = (over) => {
  const { out, count, core } = ballsOf(over);
  let sum = 0;
  for (let i = K.LIQUID.fixed; i < count; i++) sum += Math.hypot(out[i * 4] - core[0], out[i * 4 + 1] - core[1], out[i * 4 + 2] - core[2]);
  return sum / (count - K.LIQUID.fixed);
};

ok('the body comes up out of the water on a neck that pinches off, and goes back', () => {
  assert.ok(ballsOf({ age: 0 }).core[1] < 0, 'it starts under the river');
  assert.ok(ballsOf({ age: K.LIQUID.life }).core[1] < 0, 'and ends there');
  assert.ok(ballsOf({ age: 8 }).core[1] > 3);
  const neck = (age) => ballsOf({ age }).out[2 * 4 + 3];
  assert.ok(neck(1.1) > 0.5, `neck while rising ${neck(1.1)}`);
  assert.ok(neck(8) < 0.15, `pinched off when up ${neck(8)}`);
  assert.deepEqual(ballsOf({ age: 5 }).out, ballsOf({ age: 5 }).out);
});

ok('the bass pulls the drops in, a snare splits them, a drop throws them and they fall back', () => {
  assert.ok(spread({ bass: 1 }) < spread({ bass: 0 }) * 0.75);
  assert.ok(spread({ split: 1 }) > spread({ split: 0 }) * 1.4);
  const y = (lift) => ballsOf({ lift }).out[(K.LIQUID.fixed + 1) * 4 + 1];
  const s = { x: 0, v: 0 };
  K.hit(s, 12);
  for (let i = 0; i < 12; i++) K.settle(s, 5, 1 / 60);
  const [x, v] = [s.x, s.v];
  assert.ok(x > 0.7 && x < 1, `a hit peaks ${x}`);
  K.hit(s, 12);
  assert.equal(s.x, x, 'a second hit pushes from where the answer is');
  assert.ok(s.v > v);
  for (let i = 0; i < 300; i++) K.settle(s, 5, 1 / 60);
  assert.ok(s.x < 0.01, 'and it comes back to rest');
  assert.ok(y(0.6) > y(-1) + 2.5, 'thrown up');
  assert.ok(Math.abs(y(2.9) - y(-1)) < 1e-6, 'and back');
});

const calls = { draws: 0 };
const gpu = bareGpu(T, S, 'webgl2', { compile: undefined, renderer: { render() { calls.draws++; } } }); // (nothing is compiled ahead)

/** The layer on a ground with a river, and a frame maker. */
function layered(asked = 'on') {
  const layers = createLayers(gpu, { seed: 1 });
  const { ctx } = layers;
  ctx.world.kind = 'ground';
  // a straight river under a straight flight line, whatever the seed's own ground form
  Object.defineProperty(ctx, 'terrain', { value: { ...ctx.terrain, flightX: () => 0 }, configurable: true });
  const mirror = { params: { form: { none: false } }, riverX: () => 0, riverS: () => 0 };
  Object.defineProperty(ctx, 'land', { value: { mirror }, configurable: true });
  const layer = liquidLayer(ctx, { asked });
  layer.build(1);
  const camera = new T.PerspectiveCamera(55, 16 / 9, 0.05, 400);
  camera.position.set(0, 8, 0);
  camera.lookAt(0, 4, -20);
  camera.updateMatrixWorld();
  let t = 0;
  const frame = (over = {}) => {
    const dt = over.dt ?? 0.1;
    t += dt;
    return {
      t, dt, camera, budget: { wfx: true }, events: [], cues: {}, ...over,
    };
  };
  const run = (count, over = () => ({})) => {
    for (let i = 0; i < count; i++) layer.update(frame(over(i)));
  };
  return {
    layer, run, frame, ctx, camera,
  };
}
const beat = (i) => ({ events: [{ type: 'beat', beat: i }] });

ok('nothing rises without a beat, under Still or paused; a rising begins on a phrase', () => {
  const a = layered('chrome');
  a.run(80);
  assert.equal(a.layer.state.age, -1, 'no beats, nothing');
  const still = layered('chrome');
  still.run(80, (i) => ({ ...beat(i), u: { light: 0 } }));
  assert.equal(still.layer.state.age, -1, 'Still');
  const paused = layered('chrome');
  paused.run(80, (i) => ({ ...beat(i), cues: { pause: true } }));
  assert.equal(paused.layer.state.age, -1, 'pause');
  a.run(1, () => beat(3));
  assert.ok(a.layer.state.age >= 0, 'the first forced rising takes a beat');
  const before = a.layer.state.age;
  a.run(20, () => ({ cues: { pause: true } }));
  assert.equal(a.layer.state.age, before, 'held by pause');
  a.run(200, () => ({}));
  assert.equal(a.layer.state.age, -1, 'the rising ends');
  a.run(1, () => beat(5));
  assert.equal(a.layer.state.age, -1, 'the next waits for a phrase');
  a.run(20);
  a.run(1, () => beat(K.LIQUID.phrase * 2));
  assert.ok(a.layer.state.age >= 0 && a.layer.state.episode === 1);
});

ok('nothing rises in a scene that may change before it has been seen', () => {
  const a = layered('chrome');
  const scene = (bars) => (i) => ({ ...beat(i), director: { bpm: 120 }, vj: { sceneLeft: bars } });
  a.run(100, scene(3));
  assert.equal(a.layer.state.age, -1, 'the scene may change in 6 s');
  a.run(40, scene(5));
  assert.ok(a.layer.state.age >= 0, 'it stays 10 s or more');
});

ok('the pass exists only while a visit shows the blobs and the budget keeps the worlds\' effects', () => {
  const off = layered('off');
  off.run(80, beat);
  assert.equal(off.layer.state.made, 0);
  assert.equal(off.layer.object.children.length, 0);
  const shown = layered(null);
  // a seed whose pick shows them
  const seed = [...Array(200).keys()].find((s) => K.pickLiquid(s, 'ground', true, 'webgl2').shown);
  shown.layer.build(seed);
  shown.run(80, beat);
  assert.equal(shown.layer.state.made, 1);
  assert.equal(shown.layer.object.children.length, 2);
  const hidden = [...Array(200).keys()].find((s) => !K.pickLiquid(s, 'ground', true, 'webgl2').shown);
  shown.layer.build(hidden);
  assert.equal(shown.layer.object.children.length, 0, 'let go with a visit that has none');
  const shed = layered(null);
  shed.layer.build(seed);
  shed.run(80, (i) => ({ ...beat(i), budget: { wfx: false } }));
  assert.equal(shed.layer.state.made, 0, 'the budget gave the effects up');
});

ok('a still is one moment its time picks: the same balls every time', () => {
  const a = layered('oil');
  const at = () => ({
    t: 8, dt: 0, whole: true, camera: a.frame().camera, budget: { wfx: true }, events: [], cues: {},
  });
  a.layer.update(at());
  const first = { ...a.layer.state };
  assert.equal(first.built, true);
  assert.ok(first.count > 5);
  a.run(30, beat);
  a.layer.update(at());
  assert.deepEqual({ ...a.layer.state, made: first.made }, first);
  assert.ok(calls.draws > 0);
});

const DT = 1 / 60;
/** A layer with a rising up (`age` seconds old), drawn at 60 a second. */
function risen(age = 6, asked = 'chrome') {
  const a = layered(asked);
  a.run(40);
  a.run(1, () => beat(0));
  assert.ok(a.layer.state.age >= 0, 'a rising began');
  a.run(Math.round(age / DT), () => ({ dt: DT }));
  return a;
}
/** The balls the march reads, `null` where the slot is off. */
const written = (a) => a.layer.state.uniforms.balls.array.map((b) => (b.y < -900 ? null : [b.x, b.y, b.z, b.w]));
const coreOf = (a) => written(a)[0];
const reachOf = (a) => {
  const list = written(a);
  const c = list[0];
  const sats = list.slice(K.LIQUID.fixed).filter(Boolean);
  return sats.reduce((sum, b) => sum + Math.hypot(b[0] - c[0], b[1] - c[1], b[2] - c[2]), 0) / sats.length;
};

ok('nothing jumps: snares 0.2 s apart, kicks, drops and the drips move every drop a little each frame', () => {
  const a = risen(0.1);
  let before = written(a);
  let most = 0;
  let grew = 0;
  for (let i = 1; i < 17 / DT; i++) {
    const events = [];
    if (i % 12 === 0) events.push({ type: 'snare' });
    if (i % 29 === 0) events.push({ type: 'kick' });
    if (i % 100 === 0) events.push({ type: 'vj-part', part: 'drop' });
    a.run(1, () => ({ dt: DT, events }));
    if (a.layer.state.age < 0) break;
    const now = written(a);
    now.forEach((b, j) => {
      const was = before[j];
      if (b && was) most = Math.max(most, Math.hypot(b[0] - was[0], b[1] - was[1], b[2] - was[2]));
      // the drip (slot 4) comes and goes at next to no size
      if (j === 4) grew = Math.max(grew, Math.abs((b?.[3] ?? 0) - (was?.[3] ?? 0)));
    });
    before = now;
  }
  assert.ok(most > 0.1 && most < 1.2, `largest move in a frame ${most}`);
  assert.ok(grew < 0.12, `largest change of the drip in a frame ${grew}`);
});

ok('the layer hears the music: a snare splits, a kick swells, a drop throws, mute holds, a still hears none', () => {
  const hear = (event, seconds) => {
    const a = risen();
    const b = risen();
    a.run(1, () => ({ dt: DT, events: [event] }));
    b.run(1, () => ({ dt: DT }));
    for (const x of [a, b]) x.run(Math.round(seconds / DT), () => ({ dt: DT }));
    return [a, b];
  };
  const [snare, plain] = hear({ type: 'snare' }, 0.2);
  assert.ok(reachOf(snare) > reachOf(plain) * 1.2, 'snare');
  const [kick, plain2] = hear({ type: 'kick' }, 0.08);
  assert.ok(coreOf(kick)[3] > coreOf(plain2)[3] * 1.05, 'kick');
  for (const event of [{ type: 'section', section: 'drop' }, { type: 'vj-part', part: 'drop' }]) {
    const [drop, plain3] = hear(event, 0.5);
    const top = (x) => Math.max(...written(x).slice(K.LIQUID.fixed).filter(Boolean).map((v) => v[1]));
    assert.ok(top(drop) > top(plain3) + 1.5, event.type);
  }
  const muted = risen();
  const age = muted.layer.state.age;
  const was = JSON.stringify(written(muted));
  muted.run(30, () => ({ dt: DT, cues: { mute: true }, events: [{ type: 'snare' }] }));
  assert.equal(muted.layer.state.age, age, 'mute holds the rising');
  assert.equal(JSON.stringify(written(muted)), was, 'and its drops');
  const still = (bass) => {
    const a = risen();
    a.ctx.u.bass.value = bass;
    a.run(60, () => ({ dt: DT, events: [{ type: 'snare' }, { type: 'kick' }] }));
    a.layer.update(a.frame({ t: 8, dt: 0, whole: true }));
    return JSON.stringify(written(a));
  };
  assert.equal(still(0), still(1), 'a still is not the live bass');
});

ok('the budget giving the effects up sinks a risen cluster within about a second and keeps it off', () => {
  const a = risen(6, null);
  const low = () => Math.max(...written(a).filter(Boolean).map((v) => v[1]), -99);
  const top = low();
  a.run(30, () => ({ dt: DT, budget: { wfx: false } }));
  assert.ok(a.layer.state.built && low() < top - 0.5, 'going under, not gone in one frame');
  a.run(45, () => ({ dt: DT, budget: { wfx: false } }));
  assert.equal(a.layer.state.built, false, 'let go');
  assert.equal(a.layer.object.children.length, 0);
  a.run(120, beat);
  assert.equal(a.layer.state.made, 1, 'not made again when the budget is back');
});

ok('the box holds the whole surface at full bass', () => {
  const smoothingField = (list, k, x, y, z) => list.reduce((d, b) => {
    if (!b) return d;
    const e = Math.hypot(x - b[0], y - b[1], z - b[2]) - b[3];
    const ki = K.smoothingOf(k, b[3]);
    const h = Math.min(1, Math.max(0, 0.5 - (0.5 * (e - d)) / ki));
    return d + (e - d) * h - ki * h * (1 - h);
  }, 1e3);
  const rand = mulberry(5);
  let worst = 99;
  let looked = 0;
  for (const seed of [3, 8, 11, 20, 31]) {
    const a = risen(1);
    a.layer.build(seed);
    a.ctx.u.bass.value = 1;
    a.run(40);
    a.run(1, () => beat(0));
    for (let i = 0; i < 40; i++) {
      a.run(20, () => ({ dt: DT, events: rand() < 0.1 ? [{ type: 'kick' }] : [] }));
      if (a.layer.state.age < 0) break;
      looked++;
      const u = a.layer.state.uniforms;
      const [lo, hi] = [u.lo.value.toArray(), u.hi.value.toArray()];
      const list = written(a);
      for (let axis = 0; axis < 3; axis++) {
        for (const side of [lo, hi]) {
          if (axis === 1 && side === lo) continue; // the water cuts it there
          for (let j = 0; j < 150; j++) {
            const p = lo.map((v, c) => (c === axis ? side[c] : v + (hi[c] - v) * rand()));
            worst = Math.min(worst, smoothingField(list, u.k.value, ...p) - u.wobble.value);
          }
        }
      }
    }
  }
  assert.ok(looked > 100 && worst > 0 && worst < 99, `the surface comes to ${worst} of a face (${looked} looks)`);
});

ok('a rising stands clear of the centre piece on screen and inside the frame, or waits', () => {
  const rise = (hero) => {
    const a = layered(null);
    a.ctx.hero = hero && { at: hero };
    a.layer.build([...Array(200).keys()].find((s) => K.pickLiquid(s, 'ground', true, 'webgl2').shown));
    a.ctx.hero = hero && { at: hero };
    a.run(80, beat);
    return a;
  };
  const hero = {
    x: 0, y: 6, z: -28, size: 1.7,
  };
  const a = rise(hero);
  assert.ok(a.layer.state.age >= 0);
  const at = (x, y, z) => new T.Vector3(x, y, z).project(a.camera);
  const [cx, cy, cz] = coreOf(a);
  const h = at(hero.x, hero.y, hero.z);
  const c = at(cx, cy, cz);
  assert.ok(Math.hypot((c.x - h.x) * (16 / 9), c.y - h.y) > 0.3, `clear of it: ${c.x}, ${c.y}`);
  assert.ok(Math.abs(c.x) < 0.9 && c.y > -0.9, 'in the frame');
  const full = rise({ ...hero, size: 60, z: -12 });
  assert.equal(full.layer.state.age, -1, 'no room, no rising');
});

/** The share of the picture the march box's screen rectangle takes. */
function boxShare(a) {
  const { lo, hi } = a.layer.state.uniforms;
  const x = [];
  const y = [];
  for (let i = 0; i < 8; i++) {
    const p = new T.Vector3(i & 1 ? hi.value.x : lo.value.x, i & 2 ? hi.value.y : lo.value.y, i & 4 ? hi.value.z : lo.value.z).project(a.camera);
    x.push(p.x);
    y.push(p.y);
  }
  const span = (v) => Math.max(0, Math.min(1, Math.max(...v)) - Math.max(-1, Math.min(...v)));
  return (span(x) * span(y)) / 4;
}

ok('a roll of 8 snares 0.2 s apart spreads the drops little past one snare and the march box stays under half the picture', () => {
  let worst = 0;
  let wide = 0;
  for (const seed of [1, 3, 8, 11, 20]) {
    for (const age of [3, 6, 9, 11.5]) {
      const [one, roll, plain] = [0, 1, 2].map(() => {
        const a = risen(0.1);
        a.layer.build(seed);
        a.run(40);
        a.run(1, () => beat(0));
        a.run(Math.round(age / DT), () => ({ dt: DT }));
        return a;
      });
      one.run(1, () => ({ dt: DT, events: [{ type: 'snare' }] }));
      roll.run(1, () => ({ dt: DT, events: [{ type: 'snare' }] }));
      for (let i = 1; i < 130; i++) {
        const events = i % 12 === 0 && i < 96 ? [{ type: 'snare' }] : [];
        one.run(1, () => ({ dt: DT }));
        roll.run(1, () => ({ dt: DT, events }));
        plain.run(1, () => ({ dt: DT }));
        if (plain.layer.state.age < 0) break;
        wide = Math.max(wide, reachOf(roll) / reachOf(plain));
        worst = Math.max(worst, boxShare(roll));
      }
    }
  }
  assert.ok(wide > 1.4 && wide < 2.25, `the drops reach ${wide} times their rest`);
  assert.ok(worst > 0.1 && worst < 0.5, `the box takes ${worst} of the picture`);
});

/** A camera flying over `terrain` at depth `z`, as the flight does. */
function flying(a, terrain, z) {
  const x = terrain.groundX(z);
  const y = terrain.groundY(z) + 8;
  a.camera.position.set(x, y, z);
  a.camera.lookAt(terrain.groundX(z - 24), y - 4, z - 24);
  a.camera.updateMatrixWorld();
}

ok('the foot stands on water, live and in a still, on ground seed 21 and mirror seed 79', () => {
  for (const [kind, seed] of [['ground', 21], ['mirror', 79]]) {
    const terrain = createTerrain(seed);
    let stills = 0;
    let lives = 0;
    for (let z = 0; z > -900; z -= 45) {
      const a = layered('chrome');
      a.ctx.world.kind = kind;
      Object.defineProperty(a.ctx, 'land', { value: { mirror: terrain }, configurable: true });
      a.layer.build(seed);
      a.ctx.world.kind = kind;
      flying(a, terrain, z);
      const wet = (when) => {
        const [x, at] = a.layer.state.uniforms.pool.value.toArray();
        const h = terrain.height(x, at);
        assert.ok(h < 0, `${kind} ${seed} at ${z}, ${when}: land ${h} above the water at the foot`);
      };
      a.layer.update(a.frame({ t: 12, dt: 0, whole: true }));
      if (a.layer.state.built) {
        stills++;
        wet('still');
      }
      a.layer.build(seed);
      a.run(40);
      a.run(1, () => beat(0));
      if (a.layer.state.age >= 0) {
        lives++;
        wet('at the start');
        a.run(Math.round((K.LIQUID.life - 0.3) / DT), () => ({ dt: DT }));
        wet('at the near end');
      }
    }
    assert.ok(stills > 2 && lives > 2, `${kind} ${seed}: ${stills} stills and ${lives} risings stood`);
  }
});

ok('between towers: no rising with one in its path, and a cluster goes under before one a faster flight brings', () => {
  /** A flight at 5 units a second, from 3 s on at `fast`, past a tower 1 wide on the foot's line at `z`. */
  const fly = (z, fast) => {
    const a = layered('chrome');
    let over = 99;
    let last = -1;
    a.ctx.city = true;
    a.ctx.cityGap = (x, at) => Math.abs(at - z) - 0.5;
    const step = (i, events = []) => {
      a.camera.position.z -= (i * DT < 3 ? 5 : fast) * DT;
      a.camera.updateMatrixWorld();
      a.run(1, () => ({ dt: DT, events }));
      if (a.layer.state.count > 0) over = Math.min(over, a.ctx.cityGap(0, a.layer.state.uniforms.pool.value.y) - coreOf(a)[3]);
      last = Math.max(last, a.layer.state.age);
    };
    for (let i = 0; i < 200; i++) step(0); // (a visit has none in its first 3 s)
    for (let i = 0; i < 18 / DT; i++) step(i, i === 0 ? [{ type: 'beat', beat: 0 }] : []);
    return { over, last };
  };
  assert.equal(fly(-60, 5).last, -1, 'a tower in the path: nothing rises');
  assert.ok(fly(-212, 5).last > K.LIQUID.life - 0.1, 'none in it: the whole rising');
  const { over, last } = fly(-212, 25);
  assert.ok(last > 3 && last < K.LIQUID.life - 2, `it gives way at ${last.toFixed(1)} s`);
  assert.ok(over > 0, `the body stays ${over.toFixed(1)} units clear`);
});

ok('a rising that begins in a fast flight lives faster, over about as much river, and is still up long enough to be seen', () => {
  const lasts = (speed) => {
    const a = layered('chrome');
    let up = 0;
    const step = (events = []) => {
      a.camera.position.z -= speed * DT;
      a.camera.updateMatrixWorld();
      a.run(1, () => ({ dt: DT, events }));
      if (a.layer.state.age >= 0) up += DT;
    };
    for (let i = 0; i < 200; i++) step();
    step([{ type: 'beat', beat: 0 }]);
    for (let i = 0; i < 18 / DT; i++) step();
    return up;
  };
  const [slow, cruise, rush] = [5, 40, 84].map(lasts);
  assert.ok(Math.abs(slow - K.LIQUID.life) < 0.2, `a slow flight has the whole ${slow.toFixed(1)} s`);
  assert.ok(cruise < slow - 3 && cruise > 8, `a cruise ${cruise.toFixed(1)} s`);
  assert.ok(rush <= cruise + 0.1 && rush > 8, `a rush ${rush.toFixed(1)} s`);
});

ok('in the mirror world the fold is read from the mirror itself, under an atmosphere that wraps the post hook', () => {
  const rise = (form) => {
    const a = layered('chrome');
    const { ctx } = a;
    ctx.world.kind = 'mirror';
    a.layer.build(1);
    createMirror().build(ctx, 1);
    ctx.world.folds.formA.value = FOLDS.indexOf(form);
    ctx.world.folds.h.value = 0.1; // the line high in the picture: the fold keeps what is under it
    // the atmosphere's post hook goes round the world's (worlds/index.js)
    const world = ctx.world.post;
    ctx.world.post = (node) => world(node);
    a.run(40);
    a.run(1, () => beat(0));
    const live = a.layer.state.age;
    // nor does a forced still take a place the fold hides
    a.layer.update(a.frame({ t: 8, dt: 0, whole: true }));
    assert.equal(a.layer.state.built, live >= 0, `${form}: a still`);
    return live;
  };
  assert.ok(rise(FOLDS[0]) >= 0, 'the horizon leaves what is under it as drawn');
  assert.equal(rise('kaleido'), -1, 'a kaleidoscope shows nothing as drawn');
});

ok('the pass is made ahead of a visit on the real layer list, where the atmosphere comes after the blobs', () => {
  const compiling = { ...gpu, compile: () => Promise.resolve() };
  const layers = createLayers(compiling, { seed: 1 });
  const seeds = [...Array(200).keys()];
  layers.build(seeds.find((s) => !K.pickLiquid(s, 'ground', true, 'webgl2').shown));
  const before = layers.ctx.liquid.made;
  const next = seeds.find((s) => K.pickLiquid(s, 'ground', true, 'webgl2').shown);
  layers.ctx.atmo.prepare('ground', next, { budget: { wfx: true }, events: [], cues: {} });
  assert.equal(before, 0);
  assert.equal(layers.ctx.liquid.made, 1);
});

console.log(`${n} cases`);
