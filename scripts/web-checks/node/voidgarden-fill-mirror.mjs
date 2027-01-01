/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the mirror world's forms (themes/voidgarden/worlds/fill/mirror.js, worlds/mirror.js, tsl/mirror.js): the
// mirror's fill is its four forms (horizon, side, four, kaleido), run along the flight by the fill kit's schedule and drawn
// by one post hook from uniforms. The pure fold (`foldPoint`, the JS twin of the TSL) has the symmetries each form is named
// for; the module wires the uniforms from the kit's run, turns the kaleido at the Motion level, is made ahead through the
// real world runtime and adopted at a take without building, and a dropped prepare frees only its own build.
// Run: node voidgarden-fill-mirror.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  fillOf, pieceNames, registerFill, surfaceNames, surfaceWord,
} from '../../../bins/svolderd/web/themes/voidgarden/worlds/fill.js';
import {
  FOLDS, FORMS, SLICES, createMirrorHook, foldIn, foldPoint, mirrorSide,
} from '../../../bins/svolderd/web/themes/voidgarden/tsl/mirror.js';
import { TURN_RATE, createMirror } from '../../../bins/svolderd/web/themes/voidgarden/worlds/mirror.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { IDENTITY, createWorldRuntime, moduleOf } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import { coverOf } from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import { cases, n } from './tally.mjs';
import { Node3 } from './fixtures/stand-ins.mjs';
import { blockOf } from './fixtures/alloc-scan.mjs';

const { ok, okLater } = cases(process.argv[2]);
const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const TAU = Math.PI * 2;
const close = (a, b, why, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${why}: ${a} against ${b}`);

// ---------------------------------------------------------------- the forms

ok('the_mirror_registers_four_forms_as_its_surfaces_and_no_pieces', () => {
  assert.deepEqual([...FORMS], ['horizon', 'side', 'four', 'kaleido']);
  assert.deepEqual([...surfaceNames('mirror')], [...FORMS], 'the fill\'s surfaces are the forms, in order');
  assert.deepEqual([...pieceNames('mirror')], [], 'no pieces');
  assert.deepEqual(fillOf('mirror').life, [], 'no life');
  assert.equal(SLICES, 6);
  assert.equal(createMirror().fill, fillOf('mirror'), 'the module exposes it');
  for (const f of FORMS) assert.equal(typeof fillOf('mirror').surfaces[f], 'function');
});

ok('each_form_has_its_debug_word_and_an_unknown_one_forces_nothing', () => {
  for (const f of FORMS) {
    assert.deepEqual(surfaceWord(`mirror:${f}`), { world: 'mirror', surface: f });
    const asked = debugOf(`?vg-debug=world:mirror,mirror:${f}`);
    assert.deepEqual(asked.surface, { world: 'mirror', surface: f });
    assert.equal(asked.world, 'mirror');
    assert.deepEqual(asked.unknown, [], 'a known word');
  }
  assert.equal(surfaceWord('mirror:nope'), null);
  assert.deepEqual(debugOf('?vg-debug=world:mirror,mirror:nope').unknown, ['mirror:nope']);
  assert.equal(debugOf('?vg-debug=world:mirror,mirror:nope').surface, null);
});

ok('the_horizon_form_is_the_mirror_of_the_horizon', () => {
  for (const h of [0.28, 0.5, 0.72]) {
    for (const roll of [0, 0.4, -1.1, 2.5]) {
      for (let x = 0.05; x < 1; x += 0.19) {
        for (let y = 0.03; y < 1; y += 0.17) {
          const side = mirrorSide(x, y, h, roll, 1.6);
          const f = foldPoint('horizon', x, y, h, roll, 1.6, 0);
          if (side.d < 0) {
            close(f.x, side.x, 'x');
            close(f.y, side.y, 'y');
            assert.equal(f.refl, 1);
            close(f.dist, -side.d, 'dist');
          } else {
            close(f.x, x, 'x kept');
            close(f.y, y, 'y kept');
            assert.equal(f.dist, 0);
          }
          close(f.line, Math.abs(side.d), 'the line');
        }
      }
    }
  }
});

ok('side_is_left_right_symmetric_four_in_both_and_each_reads_the_drawn_part_as_it_is', () => {
  for (let x = 0.02; x < 1; x += 0.07) {
    for (let y = 0.02; y < 1; y += 0.07) {
      const a = foldPoint('side', x, y, 0.5, 0, 1.6, 0);
      const b = foldPoint('side', 1 - x, y, 0.5, 0, 1.6, 0);
      close(a.x, b.x, 'side x');
      close(a.y, b.y, 'side y');
      if (x > 0.5) {
        close(a.x, x, 'the right half is as drawn');
        assert.equal(a.refl, 0);
      } else if (x < 0.5 - 1e-9) {
        assert.equal(a.refl, 1);
      }
      for (const h of [0.4, 0.5, 0.65]) {
        const q = foldPoint('four', x, y, h, 0, 1.6, 0);
        const qx = foldPoint('four', 1 - x, y, h, 0, 1.6, 0);
        close(q.x, qx.x, 'four x');
        close(q.y, qx.y, 'four y');
        // about the horizon line: the point and its reflection read the same
        const yr = 2 * h - y;
        const qy = foldPoint('four', x, yr, h, 0, 1.6, 0);
        close(q.x, qy.x, 'four x about the line');
        close(q.y, qy.y, 'four y about the line');
        if (x > 0.5 && y > h) {
          close(q.x, x, 'the lower right quarter is as drawn');
          close(q.y, y, '..');
          assert.equal(q.refl, 0);
        } else if (x < 0.5 - 1e-9 && y < h - 1e-9) assert.equal(q.refl, 1);
      }
    }
  }
});

ok('the_kaleido_has_six_mirrored_slices_that_turn_and_stays_inside_the_picture', () => {
  const slice = TAU / SLICES;
  for (const aspect of [0.46, 1, 1.6, 2.4]) {
    for (let x = 0; x <= 1; x += 0.05) {
      for (let y = 0; y <= 1; y += 0.05) {
        for (const roll of [0, 0.4, 0.9, Math.PI / 2, 2, Math.PI, -1.2]) {
          const f = foldPoint('kaleido', x, y, 0.5, roll, aspect, 0);
          assert.ok(f.x >= -1e-9 && f.x <= 1 + 1e-9 && f.y >= -1e-9 && f.y <= 1 + 1e-9, `reads inside the picture: ${f.x}, ${f.y} (roll ${roll})`);
        }
      }
    }
  }
  // a point at angle a (of the middle, y down) and radius r reads like the points a whole slice-pair round and like its
  // mirror across a fold line; the aspect is 1 so turning a point is a turn
  const at = (r, a, turn = 0, roll = 0) => foldPoint('kaleido', 0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a), 0.5, roll, 1, turn);
  for (let k = 0; k < 40; k++) {
    const a = 0.17 + k * 0.151;
    const r = 0.1 + (k % 7) * 0.05;
    const base = at(r, a);
    const pair = at(r, a + 2 * slice);
    close(base.x, pair.x, 'two slices round: x');
    close(base.y, pair.y, 'two slices round: y');
    // the mirror across the fold line at angle 0 (turn 0): a to -a
    const mirrored = at(r, -a);
    close(base.x, mirrored.x, 'mirrored across a fold: x');
    close(base.y, mirrored.y, 'mirrored across a fold: y');
    // a slice round reads the mirror image (the same distance from the middle, the other way across the fold)
    assert.notEqual(Math.round(at(r, a + slice).refl), Math.round(base.refl), 'neighbours: one is drawn as it is, the next reflected');
    // the turn and the roll both turn the slices, the same way, and only the kaleido's slices
    const t = at(r, a, 0.3);
    const u = at(r, a - 0.3);
    close(t.x, u.x, 'the turn is a turn of the slices: x');
    close(t.y, u.y, 'y');
    // the roll takes the slice that is read along: a camera that turned over still shows the ground's side of the picture
    const ro = at(r, a, 0, 0.3);
    const back = (p) => {
      const x = p.x - 0.5;
      const y = p.y - 0.5;
      return { x: x * Math.cos(0.3) + y * Math.sin(0.3) + 0.5, y: y * Math.cos(0.3) - x * Math.sin(0.3) + 0.5 };
    };
    close(back(ro).x, t.x, 'the roll turns the slices like the turn, and the slice that is read: x');
    close(back(ro).y, t.y, 'y');
  }
  for (const f of ['horizon', 'side', 'four']) {
    const a = foldPoint(f, 0.3, 0.2, 0.5, 0.2, 1.6, 0);
    const b = foldPoint(f, 0.3, 0.2, 0.5, 0.2, 1.6, 2.2);
    assert.deepEqual([a.x, a.y], [b.x, b.y], `${f}: the turn is the kaleido's alone`);
  }
});

ok('the_roll_turns_every_form_about_the_middle_like_the_true_horizon', () => {
  // aspect 1: the fold rotated by `roll` reads the rotated point's own, rotated back
  const rot = (x, y, a) => [0.5 + (x - 0.5) * Math.cos(a) - (y - 0.5) * Math.sin(a), 0.5 + (x - 0.5) * Math.sin(a) + (y - 0.5) * Math.cos(a)];
  for (const form of ['horizon', 'side', 'four']) {
    for (const roll of [0.4, -0.9, 1.9]) {
      for (let k = 0; k < 30; k++) {
        const x = 0.1 + (k * 0.137) % 0.8;
        const y = 0.1 + (k * 0.211) % 0.8;
        const [rx, ry] = rot(x, y, roll);
        const turned = foldPoint(form, rx, ry, 0.5, roll, 1, 0);
        const plain = foldPoint(form, x, y, 0.5, 0, 1, 0);
        const [bx, by] = rot(plain.x, plain.y, roll);
        close(turned.x, bx, `${form} x`, 1e-7);
        close(turned.y, by, `${form} y`, 1e-7);
        close(turned.dist, plain.dist, `${form} dist`, 1e-7);
      }
    }
  }
});

ok('the_forms_read_different_pictures_from_each_other', () => {
  // the mean distance between the points two forms read, over the screen: every pair differs by a clear margin
  const grid = [];
  for (let x = 0.03; x < 1; x += 0.06) for (let y = 0.03; y < 1; y += 0.06) grid.push([x, y]);
  const mean = (a, b) => grid.reduce((s, [x, y]) => {
    const p = foldPoint(a, x, y, 0.5, 0, 1.6, 0.4);
    const q = foldPoint(b, x, y, 0.5, 0, 1.6, 0.4);
    return s + Math.hypot(p.x - q.x, p.y - q.y);
  }, 0) / grid.length;
  for (let i = 0; i < FORMS.length; i++) {
    for (let j = i + 1; j < FORMS.length; j++) assert.ok(mean(FORMS[i], FORMS[j]) > 0.1, `${FORMS[i]} against ${FORMS[j]}: ${mean(FORMS[i], FORMS[j])}`);
  }
});

/** A numeric stand-in for the TSL nodes the folds use: a node is a number with the operators the folds call, so a fold built
 * from `FOLDS` evaluates at a point and can be held against `foldPoint`. */
const num = (v) => ({
  v,
  add: (o) => num(v + val(o)),
  sub: (o) => num(v - val(o)),
  mul: (o) => num(v * val(o)),
  div: (o) => num(v / val(o)),
  negate: () => num(-v),
});
const val = (o) => (typeof o === 'number' ? o : o.v);
const NS = {
  sin: (a) => num(Math.sin(val(a))),
  cos: (a) => num(Math.cos(val(a))),
  step: (e, x) => num(val(x) >= val(e) ? 1 : 0),
  min: (a, b) => num(Math.min(val(a), val(b))),
  max: (a, b) => num(Math.max(val(a), val(b))),
  abs: (a) => num(Math.abs(val(a))),
  atan: (y, x) => num(Math.atan2(val(y), val(x))),
  floor: (a) => num(Math.floor(val(a))),
  sqrt: (a) => num(Math.sqrt(val(a))),
  float: (a) => num(a),
};

ok('the_tsl_folds_evaluate_to_the_js_twin_everywhere_the_drawn_side_included', () => {
  for (const aspect of [0.46, 1, 1.6]) {
    for (const h of [0.3, 0.5, 0.7]) {
      for (const roll of [0, 0.7, -2]) {
        for (const turn of [0, 1.3]) {
          for (let x = 0.01; x < 1; x += 0.11) {
            for (let y = 0.02; y < 1; y += 0.13) {
              const parts = { h: num(h), roll: num(roll), aspect: num(aspect), turn: num(turn) };
              for (const form of FORMS) {
                const f = FOLDS[form](NS, { x: num((x - 0.5) * aspect), y: num(y - 0.5) }, parts);
                const t = foldPoint(form, x, y, h, roll, aspect, turn);
                const at = `${form} aspect ${aspect} h ${h} roll ${roll} (${x}, ${y})`;
                close(f.x.v / aspect + 0.5, t.x, `${at} x`, 1e-9);
                close(f.y.v + 0.5, t.y, `${at} y`, 1e-9);
                close(f.dist.v, t.dist, `${at} dist`, 1e-9);
                close(f.refl.v, t.refl, `${at} refl`, 1e-9);
                close(f.line.v, t.line, `${at} line`, 1e-9);
                if (f.read) close(f.read.v, t.read, `${at} read`, 1e-9);
              }
            }
          }
        }
      }
    }
  }
});

ok('the_kaleido_reads_inside_the_picture_at_every_turn_and_at_the_phone_s_aspect', () => {
  for (const aspect of [0.4, 0.46, 0.5, 1, 1.6, 2.4]) {
    for (let turn = 0; turn < TAU; turn += 0.07) {
      for (let x = 0; x <= 1; x += 0.02) {
        for (let y = 0; y <= 1; y += 0.02) {
          const f = foldPoint('kaleido', x, y, 0.5, 0, aspect, turn);
          assert.ok(f.x >= -1e-9 && f.x <= 1 + 1e-9 && f.y >= -1e-9 && f.y <= 1 + 1e-9, `aspect ${aspect} turn ${turn}: reads ${f.x}, ${f.y}`);
        }
      }
    }
  }
});

// ---------------------------------------------------------------- the module over the real runtime

/** A uniform stand-in: `value` is a plain number, every other member another stand-in (a node graph with no GPU). */
const fake = () => new Proxy(function stand() {}, {
  get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : fake()),
  apply: () => fake(),
  construct: () => fake(),
  set: () => true,
});
const uniformOf = (value) => {
  const node = { value };
  return new Proxy(node, {
    get: (t, key) => (key === 'value' ? t.value : key === 'then' || typeof key === 'symbol' ? undefined : fake()),
    set: (t, key, v) => { t[key] = v; return true; },
  });
};


/** A runtime with the real mirror module (and a fake host world with a fill of its own, for the world on show). */
function rig({ host = true } = {}) {
  const made = { groups: 0, uniforms: [], compiles: 0, removed: [] };
  const T = {
    Scene: class extends Node3 {},
    Color: class { copy() { return this; } }, Vector2: class {}, Vector4: class {},
    Group: class extends Node3 { constructor() { super(); made.groups++; this.id = made.groups; } },
    InstancedMesh: class extends Node3 {},
  };
  const S = new Proxy({}, {
    get: (_, key) => {
      if (key === 'uniform') return (v) => { const node = uniformOf(v); made.uniforms.push(node); return node; };
      return key === 'then' || typeof key === 'symbol' ? undefined : (...a) => fake()(...a);
    },
  });
  const scene = new T.Scene();
  const gate = {};
  const pending = new Promise((resolve) => { gate.open = resolve; });
  const ctx = {
    T, S, u: fake(), scene, camera: {}, terrain: { riverX: () => 0, height: () => 0, flightX: () => 0 },
    land: { applyWorld() {}, warmWorld() { return []; }, releaseWorld() {} },
    chain: { applyWorld() {}, warmWorld() { return Promise.resolve(); }, releaseWorld() {} },
    gpu: { compile: () => { made.compiles++; return pending; } },
    lib: { ...fake(), tones: () => ({ main: { value: {} }, drop() {} }) },
  };
  const mirror = createMirror();
  const hostCounts = { dispose: 0 };
  const hostSpec = {
    surfaces: { p: () => 0, q: () => 0, r: () => 0 }, pieces: {}, life: [() => ({ name: 'host-life', dispose() { hostCounts.dispose++; } })],
  };
  const hostMod = {
    name: 'hostworld', off: [], fill: hostSpec, flight: () => null, build() {}, update() {}, dispose() {},
  };
  registerFill('hostworld', hostSpec);
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), mirror, ...(host ? { hostworld: hostMod } : {}) });
  return {
    ctx, rt, mirror, made, gate, hostMod, hostSpec, hostCounts,
  };
}

const camAt = (z) => ({
  x: 0, y: 4, z, lookX: 0, lookY: 3, lookZ: z - 30, roll: 0, fov: 55, aspect: 1.6,
});
const frameAt = (z, extra = {}) => ({
  t: 1,
  dt: 0.05,
  cam: camAt(z),
  wfx: true,
  budget: { wfx: true },
  u: { time: 1, loud: 0.5 },
  director: { groove: { energy: 0.5 }, sections: 0 },
  vj: { level: 1 },
  ...extra,
});
// the uniforms the module makes, in the order its build creates them
const UN = {
  h: 0, roll: 1, aspect: 2, tint: 3, rich: 4, formA: 5, formB: 6, blend: 7, turn: 8,
};

ok('a_visit_starts_on_its_first_form_and_the_flight_changes_form_with_a_blend', () => {
  for (const seed of [1, 2, 3, 5, 8]) {
    const g = rig({ host: false });
    g.rt.select('mirror');
    g.rt.build(seed);
    const u = (k) => g.made.uniforms[UN[k]].value;
    const first = g.ctx.fill.initialPair('mirror', seed);
    const startA = first.a;
    assert.equal(u('formA'), first.a, 'the build wires the first run');
    assert.equal(u('formB'), first.b);
    assert.equal(u('blend'), 0);
    const seen = new Set();
    let blended = 0;
    let t = 1;
    for (let z = -20; z > -3000; z -= 6) {
      t += 0.05;
      g.rt.update(frameAt(z, { u: { time: t, loud: 0.5 } }));
      const s = g.ctx.fill.surface;
      assert.equal(u('formA'), s.a);
      assert.equal(u('formB'), s.b);
      assert.equal(u('blend'), s.mix);
      seen.add(s.a);
      if (s.mix > 0 && s.mix < 1) blended++;
    }
    assert.ok(seen.size >= 3, `seed ${seed}: a flight of 3000 units shows ${[...seen]}`);
    assert.ok(blended > 0, 'a form morphs into the next');
    assert.ok(seen.has(startA));
  }
});

ok('every_form_comes_up_across_seeds_and_a_forced_word_holds_one', () => {
  const firsts = new Set();
  for (let seed = 0; seed < 200; seed++) {
    const g = rig({ host: false });
    g.rt.select('mirror');
    g.rt.build(seed);
    firsts.add(g.made.uniforms[UN.formA].value);
  }
  assert.deepEqual([...firsts].sort(), [0, 1, 2, 3], 'each form starts some visit');
  const was = globalThis.location;
  try {
    for (let k = 0; k < FORMS.length; k++) {
      globalThis.location = { search: `?vg-debug=world:mirror,mirror:${FORMS[k]}` };
      const g = rig({ host: false });
      g.rt.select('mirror');
      g.rt.build(4);
      let t = 1;
      for (let z = -20; z > -2500; z -= 25) {
        t += 0.1;
        g.rt.update(frameAt(z, { u: { time: t, loud: 0.5 } }));
        const un = (key) => g.made.uniforms[UN[key]].value;
        assert.deepEqual([un('formA'), un('formB'), un('blend')], [k, k, 0], `mirror:${FORMS[k]} holds the form`);
      }
    }
  } finally {
    globalThis.location = was;
  }
});

ok('the_kaleido_turns_at_the_motion_level_and_holds_still_at_still_mute_and_pause', () => {
  const run = (extra, steps = 40) => {
    const g = rig({ host: false });
    g.rt.select('mirror');
    g.rt.build(6);
    const turn = () => g.made.uniforms[UN.turn].value;
    const t0 = turn();
    for (let i = 0; i < steps; i++) g.rt.update(frameAt(-20, { dt: 0.1, ...extra }));
    return Math.abs(turn() - t0);
  };
  const full = run({});
  const calm = run({ vj: { level: 0.5 } });
  assert.ok(full > 0.3, `turns at Full: ${full}`);
  close(calm, full / 2, 'Calm is half the pace', 1e-9);
  assert.equal(run({ vj: { level: 0 } }), 0, 'Still: no turn');
  assert.equal(run({ cues: { mute: true } }), 0, 'muted: no turn');
  assert.equal(run({ cues: { pause: true } }), 0, 'paused: no turn');
  // the pace is TURN_RATE a second at rest (the loudness 0.5 gives 1.0 of it)
  close(full, 4 * TURN_RATE, 'about TURN_RATE a second', 1e-6);
  // a long gap in the clock is capped (a stalled tab never spins the slices)
  const g = rig({ host: false });
  g.rt.select('mirror');
  g.rt.build(6);
  const t0 = g.made.uniforms[UN.turn].value;
  g.rt.update(frameAt(-20, { dt: 5000 }));
  assert.ok(Math.abs(g.made.uniforms[UN.turn].value - t0) < 0.25 * TURN_RATE * 1.3 + 1e-9, 'a long frame is capped');
});

ok('fill_off_shows_the_horizon_whatever_the_visit_would_start_on', () => {
  const was = globalThis.location;
  try {
    let seed = 0;
    while (rig({ host: false }).ctx.fill.initialPair('mirror', seed).a === 0) seed++;
    globalThis.location = { search: '?vg-debug=world:mirror,fill:off' };
    const g = rig({ host: false });
    g.rt.select('mirror');
    g.rt.build(seed);
    assert.equal(g.ctx.fill.live, null, 'the kit built no fill');
    let t = 1;
    for (let z = -20; z > -2500; z -= 50) {
      t += 0.1;
      g.rt.update(frameAt(z, { u: { time: t, loud: 0.5 } }));
      const un = (key) => g.made.uniforms[UN[key]].value;
      assert.deepEqual([un('formA'), un('formB'), un('blend')], [0, 0, 0], 'the horizon, all along the flight');
    }
    globalThis.location = { search: '' };
    const h = rig({ host: false });
    h.rt.select('mirror');
    h.rt.build(seed);
    h.rt.update(frameAt(-20));
    assert.notEqual(h.made.uniforms[UN.formA].value, 0, 'the same seed without the word starts elsewhere');
  } finally {
    globalThis.location = was;
  }
});

ok('the_turn_starts_from_the_seed_and_a_visit_twice_is_the_same', () => {
  const start = (seed) => { const g = rig({ host: false }); g.rt.select('mirror'); g.rt.build(seed); return g.made.uniforms[UN.turn].value; };
  assert.equal(start(5), start(5));
  assert.notEqual(start(5), start(6));
  const run = (seed) => {
    const g = rig({ host: false });
    g.rt.select('mirror');
    g.rt.build(seed);
    let t = 1;
    for (let z = -20; z > -1500; z -= 10) { t += 0.05; g.rt.update(frameAt(z, { u: { time: t, loud: 0.4 } })); }
    return g.made.uniforms.slice(UN.formA, UN.turn + 1).map((x) => x.value);
  };
  assert.deepEqual(run(9), run(9));
});

ok('mirror_js_updates_allocate_nothing_and_stay_pure', () => {
  const text = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/worlds/mirror.js', import.meta.url), 'utf8');
  assert.doesNotMatch(text.replace(/\/\/.*$/gm, ''), /Math\.random|Date\.now|performance\.now|new Date/);
  for (const head of ['const forms = (ctx, frame) =>', '    update(ctx, frame) {']) {
    assert.doesNotMatch(blockOf(text, head), /\bnew\b|=>|function\b|[=(,]\s*[[{]|return\s*[[{]|\.slice\(|\.map\(|\.filter\(|\[\.\.\.|`/, `${head} allocates`);
  }
});

ok('the_hook_without_forms_is_the_horizon_alone_and_with_them_one_texture_read', () => {
  let reads = 0;
  const tex = { sample: () => { reads++; return fake(); } };
  const R = new Proxy({}, { get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : key === 'screenUV' ? fake() : (...a) => fake()(...a)) });
  const base = { h: fake(), roll: fake(), aspect: fake(), time: fake(), tint: fake(), rich: fake() };
  createMirrorHook(R, base)(tex);
  assert.equal(reads, 1);
  createMirrorHook(R, {
    ...base, formA: fake(), formB: fake(), blend: fake(), turn: fake(),
  })(tex);
  assert.equal(reads, 2, 'the four forms in the graph and still one read');
});

ok('the_fold_opens_as_the_flights_cloud_tears_and_closes_before_it_is_whole', () => {
  const cover = { strength: 0 };
  assert.deepEqual([foldIn(null), foldIn({ kind: null, k: 0 }), foldIn({ kind: 'dive', k: 0.6 })], [1, 1, 1], 'there in every frame of the scene itself');
  for (const reverse of [false, true]) {
    let was = null;
    for (let k = 0; k <= 1; k += 0.01) {
      const J = { kind: 'flip', k, reverse };
      const there = foldIn(J);
      const { strength } = coverOf(J, cover, 'post');
      // (over the change of scenes the cloud is whole, and the fold's line is never drawn on it)
      if (strength > 0.95) assert.ok(there < 0.12, `${there} at ${k}`);
      if (strength === 0 && (reverse ? k < 0.5 : k > 0.5)) assert.ok(there > 0.999, `${there} at ${k}`);
      if (was !== null) assert.ok(reverse ? there <= was : there >= was, 'one way');
      was = there;
    }
  }
  const g = rig();
  g.rt.select('mirror');
  g.rt.build(5);
  const { there } = g.ctx.world.folds;
  g.rt.update(frameAt(-40, { vj: { journey: { kind: 'flip', k: 0.52, reverse: false } } }));
  assert.equal(there.value, 0);
  g.rt.update(frameAt(-41));
  assert.equal(there.value, 1);
});

// ---------------------------------------------------------------- made ahead, taken, dropped, jumped into and out of

await okLater('the_mirror_is_prepared_through_the_real_record_and_a_take_adopts_it_building_nothing', async () => {
  const g = rig();
  g.rt.select('hostworld');
  g.rt.build(1);
  g.rt.update(frameAt(-40));
  const calls = [];
  const real = g.ctx.fill.prepare;
  g.ctx.fill.prepare = (module, seed, f, stage) => { const r = real(module, seed, f, stage); calls.push([module.name, r]); return r; };
  // (the world on show has made uniforms of its own: the mirror's come after them)
  const before = g.made.uniforms.length;
  const un = (key) => g.made.uniforms[before + UN[key]].value;
  g.rt.prepare('mirror', 7, frameAt(-40));
  assert.equal(calls.length, 1, 'the runtime reached the kit');
  assert.equal(calls[0][0], 'mirror');
  const record = calls[0][1];
  assert.ok(record && record.root && record.rec, 'the mirror\'s fill is prepared');
  assert.equal(record.module, g.mirror);
  assert.ok(g.made.compiles >= 1, 'compiled beside the world on show');
  const startA = g.ctx.fill.initialPair('mirror', 7).a;
  assert.equal(un('formA'), startA, 'the stage build wired the visit\'s first form');
  // the host world's run is on show while the stage updates: the mirror's uniforms never take it
  for (let i = 0; i < 4; i++) g.rt.update(frameAt(-40 - i * 400));
  assert.equal(un('formA'), startA, 'a world made ahead never reads the live world\'s run');
  assert.equal(un('blend'), 0);
  g.gate.open();
  await settle();
  const groups = g.made.groups;
  const uniforms = g.made.uniforms.length;
  g.rt.select('mirror');
  g.rt.build(7);
  assert.equal(g.made.groups, groups, 'builds at the take: 0 (no fill built)');
  assert.equal(g.made.uniforms.length, uniforms, 'and the hook\'s uniforms are the made ones');
  assert.equal(g.ctx.fill.live.root, record.root, 'adopted');
  assert.equal(g.ctx.fill.live.module, g.mirror);
  assert.equal(record.rec.freed, false);
  g.rt.update(frameAt(-20));
  assert.equal(un('formA'), g.ctx.fill.surface.a, 'live now: the kit\'s run');
});

await okLater('a_dropped_prepare_frees_only_its_own_build_and_never_the_live_world_s', async () => {
  const g = rig();
  g.rt.select('hostworld');
  g.rt.build(2);
  g.rt.update(frameAt(-60));
  const live = g.ctx.fill.live;
  const calls = [];
  const real = g.ctx.fill.prepare;
  g.ctx.fill.prepare = (module, seed, f, stage) => { const r = real(module, seed, f, stage); calls.push(r); return r; };
  g.rt.prepare('mirror', 3, frameAt(-60));
  const own = calls[0];
  assert.ok(own);
  assert.notEqual(own.rec, live);
  g.rt.prepare(null);
  assert.equal(own.rec.freed, true, 'the dropped build is freed');
  assert.equal(live.freed, false, 'the live one is not');
  assert.equal(g.ctx.fill.live, live);
  assert.equal(g.hostCounts.dispose, 0, 'the live world\'s life was not disposed');
  assert.deepEqual(own.release(), [], 'a second release hands back nothing');
  g.gate.open();
  await settle();
  assert.equal(g.hostCounts.dispose, 0);
  g.rt.update(frameAt(-80));
  assert.equal(g.ctx.fill.live, live, 'still the live one, still updating');
  // the mirror is built for real afterwards: its hook is the same one, its state its own
  g.rt.select('mirror');
  g.rt.build(3);
  assert.notEqual(g.ctx.world.post, IDENTITY);
  assert.equal(g.ctx.fill.live.module, g.mirror);
  g.rt.update(frameAt(-20));
  assert.equal(g.ctx.world.post.parts.formA.value, g.ctx.fill.surface.a);
});

await okLater('a_world_jump_into_and_out_of_the_mirror_wires_and_unwires_its_forms_and_hook', async () => {
  const g = rig();
  g.rt.select('hostworld');
  g.rt.build(4);
  g.rt.update(frameAt(-100));
  let hook = null;
  for (let round = 0; round < 3; round++) {
    // into the mirror (made ahead once, cold twice)
    if (round === 1) {
      g.rt.prepare('mirror', 10 + round, frameAt(-100));
      g.gate.open();
      await settle();
    }
    g.rt.select('mirror');
    g.rt.build(10 + round);
    assert.equal(g.ctx.world.kind, 'mirror');
    assert.notEqual(g.ctx.world.post, IDENTITY, 'the hook is in force from the build');
    hook ??= g.ctx.world.post;
    assert.equal(g.ctx.world.post, hook, 'the same hook each visit');
    assert.equal(g.ctx.fill.live.module, g.mirror, 'the mirror\'s fill is the live one');
    const start = g.ctx.fill.initialPair('mirror', 10 + round);
    assert.equal(g.ctx.world.post.parts.formA.value, start.a);
    let t = 1;
    for (let z = -20; z > -900; z -= 30) { t += 0.1; g.rt.update(frameAt(z, { u: { time: t, loud: 0.5 } })); }
    assert.equal(g.ctx.world.post.parts.formA.value, g.ctx.fill.surface.a);
    // out of it
    g.rt.select('hostworld');
    g.rt.build(20 + round);
    assert.equal(g.ctx.world.post, IDENTITY, 'the host\'s own post: no mirror');
    assert.equal(g.ctx.fill.live.module, g.hostMod, 'the host\'s fill is the live one');
    g.rt.update(frameAt(-100));
  }
  g.rt.dispose();
});

console.log(`${n} ok`);
