/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's underwater and mirror worlds (worlds/underwater.js,
// worlds/mirror.js, tsl/underwater.js, tsl/mirror.js): the seabed is the land's own river-less ground sunk, the kelp strands are a
// pure function of the seed and a window that follows the camera without allocating, the dive and the flip hand the
// camera through continuously and end where they began, the mirror's horizon follows the camera's pitch (y down),
// and the modules set their hooks as the worlds contract says: the underwater post only while `wfx` allows it.
// Run: node voidgarden-water.mjs [part of a case's name]
import assert from 'node:assert/strict';
import {
  DIVE_DEPTH, FADE, GRADE, KELP, PIECE_MOST, PIECE_WIDE, SEABED, SURFACE_RISE, RAYS, VARY, createKelpWindow, dropFar, edgeOf, kelpRow, lifeColour, plainDepth, seabedY, setVary, setWater, pieceAt, varyOf, waterBag, waterColour, waterlineOf,
} from '../../../bins/svolderd/web/themes/voidgarden/tsl/underwater.js';
import { LINE_MAX, LINE_MIN, horizonY, lineY, mirrorSide } from '../../../bins/svolderd/web/themes/voidgarden/tsl/mirror.js';
import { SURFACE_SIZE, createUnderwater, diveMove } from '../../../bins/svolderd/web/themes/voidgarden/worlds/underwater.js';
import { createMirror, FLIP_TURN, flipMove } from '../../../bins/svolderd/web/themes/voidgarden/worlds/mirror.js';
import { IDENTITY, createWorldRuntime, moduleOf } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import {
  CLEAR, FLOOR_EASE, JOURNEYS, MOVES, createJourney, createJourneyCam, journeyPose,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/journey.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { FORMS, createTerrain, dryForm, formOf, wetLine } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';
import { readFileSync } from 'node:fs';
import { SEABED as BEDS, WATER_MOODS, waterLook } from '../../../bins/svolderd/web/themes/voidgarden/worlds/looks.js';
import { ROLES, tonesOf } from '../../../bins/svolderd/web/themes/voidgarden/tones.js';
import { oklchLinear } from '../../../bins/svolderd/web/themes/voidgarden/palette.js';
import { stageOf } from './fixtures/stand-ins.mjs';
import { journeyTurn, synth } from './fixtures/hand-director.mjs';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);

/** A stand-in for the vendored namespaces: every call, member and construction answers another stand-in, so a
 * module's build runs without a GPU. */
const fake = () => {
  const target = function stand() {};
  return new Proxy(target, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : fake()),
    apply: () => fake(),
    construct: () => fake(),
    set: () => true,
  });
};
const TAU = Math.PI * 2;

/** A layers context as a world is handed: the namespaces, a scene that remembers what is added, the hooks. */
const makeCtx = () => {
  const { added, scene, Group } = stageOf({ was: true });
  const T = new Proxy(fake(), { get: (t, k) => (k === 'Group' ? Group : t[k]) });
  const applied = [];
  const ctx = {
    T, S: fake(), lib: { freeWith() {}, cpuBuffer: () => ({ element: () => fake(), value: { array: new Float32Array(4096), needsUpdate: false } }), tones: () => ({ main: { value: { r: 0.1, g: 0.2, b: 0.3 } }, second: { value: { r: 0.1, g: 0.3, b: 0.3 } }, accent: { value: { r: 0.8, g: 0.9, b: 0.9 } }, dark: { value: { r: 0, g: 0, b: 0.1 } }, drop() {} }), upload() {}, spr: fake(), finish: fake(), vn: () => fake(), h11: () => fake(), h13: () => fake() },
    sprites: { make: () => fake() }, scene, u: fake(), added, applied,
    terrain: { height: (x, z) => 3 + Math.sin(x * 0.1) + Math.cos(z * 0.07), flightX: (z) => z * 0.01, flightY: () => 0, riverX: (z) => z * 0.01 },
    chain: { applyWorld: () => applied.push('chain') },
    land: { applyWorld: () => applied.push('land') },
  };
  return ctx;
};
const frameAt = (z, wfx, t = 1) => ({
  t, cam: { x: 0, y: 4, z, lookX: 0, lookY: 3, lookZ: z - 30, roll: 0, fov: 55, aspect: 1.6 }, wfx, budget: { wfx },
});

ok('the_seabed_is_the_lands_own_relief_sunk_by_a_fixed_drop_and_never_above_the_lands_dry_level', () => {
  let last = -Infinity;
  for (let y = -40; y <= 90; y += 0.5) {
    const s = seabedY(y);
    assert.ok(s <= Math.max(y, 0) + 1e-9, `the seabed at ${y} is ${s}`);
    assert.ok(s >= last, 'monotone: the land keeps its order');
    last = s;
    if (y >= 0) assert.ok(Math.abs(s - (y - SEABED.drop)) < 1e-9, 'the relief is the land\'s own: no flattening');
  }
  assert.ok(seabedY(60) > 40, 'a tall hill is as tall as the land made it');
  assert.ok(seabedY(0) < -2, 'the shore is under the surface');
});

ok('the_seabed_is_the_land_of_a_river_less_form_with_no_channel_under_the_flight_line', () => {
  const wet = FORMS.filter((f) => !formOf(1, FORMS.indexOf(f)).none).map((f) => f.name);
  assert.ok(wet.length >= 3, 'some forms carry a river');
  let wetSeeds = 0;
  let belowLine = 0;
  let along = 0;
  for (let k = 0; k < 80; k++) {
    const seed = k * 1.37 + 0.2;
    const natural = formOf(seed, -1);
    const force = dryForm(seed, -1);
    const f = formOf(seed, force);
    assert.equal(f.none, 1, `seed ${seed}: the sea's ground has no river (${f.name})`);
    if (natural.none) assert.equal(force, -1, 'a river-less ground keeps its own form');
    else { wetSeeds++; assert.equal(f.name, 'plains', 'a ground with a river is its plains form'); }
    const t = createTerrain(seed, { forceForm: force });
    assert.equal(t.params.form.none, 1);
    // the seabed's height is the land's own height of that form
    const line = (z) => t.groundX(z);
    for (let z = 0; z > -900; z -= 9) {
      const h = t.height(line(z), z, 4);
      assert.equal(seabedY(h), Math.max(h, 0) - SEABED.drop);
      along++;
      if (h < -0.05) belowLine++;
    }
  }
  assert.ok(wetSeeds > 20, `enough seeds had a river to turn off (${wetSeeds})`);
  assert.ok(belowLine / along < 0.02, `no channel under the flight line: ${belowLine} of ${along} samples under the water line`);
  // a forced river-less form is kept, a forced river form becomes plains
  assert.equal(dryForm(3, FORMS.findIndex((x) => x.name === 'open')), FORMS.findIndex((x) => x.name === 'open'));
  assert.equal(dryForm(3, FORMS.findIndex((x) => x.name === 'follow')), FORMS.findIndex((x) => x.name === 'plains'));
  // the land takes the form for the underwater world at its build and at its warm
  const land = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/layers/land.js', import.meta.url), 'utf8');
  assert.match(land, /ctx\.world\?\.kind === 'underwater'/);
  assert.match(land, /hooks\.vertex\?\.dry === true/);
});

ok('the_journey_floor_is_the_seabed_and_the_camera_clears_it_over_the_dry_ground', () => {
  const m = createUnderwater();
  for (let k = 0; k < 24; k++) {
    const seed = k * 2.31 + 0.5;
    const t = createTerrain(seed, { forceForm: dryForm(seed, -1) });
    const terrain = { height: (x, z, oct) => t.height(x, z, oct), ground: { flightX: (z) => t.groundX(z), groundY: (z) => t.groundY(z) }, riverX: (z) => t.riverX(z) };
    const f = m.flight(terrain);
    for (let z = 0; z > -900; z -= 11) {
      const x = f.flightX(z);
      const land = t.height(x, z, 4);
      assert.equal(f.floorAt(x, z), seabedY(land));
      // the rig keeps the camera 1.3 over the land's height and lifts it by flightY: always over the floor
      const cam = Math.max(land, 0) + 1.3 + Math.min(0, f.flightY(z) + 1.5);
      assert.ok(f.floorAt(x, z) < cam, `the floor ${f.floorAt(x, z)} is under the camera ${cam}`);
    }
  }
});

/** A numeric stand-in for the TSL namespace: a node is a lazy vector (uniforms read when asked), so the colour a shader
 * function draws can be computed for a place, here in the checks. Only what the water's functions use. */
const numeric = () => {
  class N {
    constructor(f) { this.f = f; }
    get v() { return this.f(); }
    get x() { return new N(() => [this.v[0]]); }
    get y() { return new N(() => [this.v[1]]); }
    get z() { return new N(() => [this.v[2]]); }
    get rgb() { return new N(() => this.v.slice(0, 3)); }
    mul(o) { return bin(this, o, (a, b) => a * b); }
    add(o) { return bin(this, o, (a, b) => a + b); }
    sub(o) { return bin(this, o, (a, b) => a - b); }
    div(o) { return bin(this, o, (a, b) => a / b); }
    negate() { return new N(() => this.v.map((a) => -a)); }
    greaterThan(o) { return bin(this, o, (a, b) => +(a > b)); }
    lessThan(o) { return bin(this, o, (a, b) => +(a < b)); }
    toVar() { const now = this.v; return new N(() => now); }
    assign(o) { const now = n(o).v; this.f = () => now; }
  }
  const n = (o) => (o instanceof N ? o : new N(() => [o]));
  const bin = (a, b, f) => new N(() => {
    const x = a.v;
    const y = n(b).v;
    const len = Math.max(x.length, y.length);
    return Array.from({ length: len }, (_, i) => f(x[x.length === 1 ? 0 : i], y[y.length === 1 ? 0 : i]));
  });
  const map = (f) => (a) => new N(() => n(a).v.map(f));
  const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  const S = {
    N,
    uniform: (v) => { const u = new N(() => [u.value]); u.value = v; return u; },
    vec3: (...a) => new N(() => a.flatMap((o) => n(o).v).slice(0, 3).concat(a.length === 1 ? [n(a[0]).v[0], n(a[0]).v[0]] : []).slice(0, 3)),
    vec4: (...a) => new N(() => a.flatMap((o) => n(o).v)),
    vec2: (...a) => new N(() => a.flatMap((o) => n(o).v)),
    atan: (a, b) => bin(n(a), n(b), Math.atan2),
    float: (v) => n(v),
    mix: (a, b, t) => bin(bin(n(a), n(t), (x, k) => x * (1 - k)), bin(n(b), n(t), (x, k) => x * k), (x, y) => x + y),
    exp: map(Math.exp),
    sin: map(Math.sin),
    abs: map(Math.abs),
    pow: (a, b) => bin(n(a), n(b), Math.pow),
    max: (a, b) => bin(n(a), n(b), Math.max),
    min: (a, b) => bin(n(a), n(b), Math.min),
    length: (a) => new N(() => [Math.hypot(...n(a).v)]),
    smoothstep: (a, b, x) => new N(() => [smooth(a, b, n(x).v[0])]),
    clamp: (a, lo, hi) => new N(() => [Math.min(hi, Math.max(lo, n(a).v[0]))]),
    Fn: (f) => () => f(),
    If: (when, f) => { if (n(when).v[0]) f(); },
    positionWorld: null,
    cameraPosition: null,
  };
  return S;
};

ok('the_sea_grade_darkens_the_drawn_colours_to_at_most_sixty_percent', () => {
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  assert.ok(FADE.from === 60 && FADE.to === 260, 'a soft depth fog from 60 to 260 units');
  assert.ok(SURFACE_RISE >= 40 && SURFACE_RISE <= 60, `the surface is far above (${SURFACE_RISE})`);
  assert.ok(GRADE.deep <= 0.6 && GRADE.lit <= 0.6 && GRADE.life <= 0.6, `the grade keeps ${JSON.stringify(GRADE)}`);
  const world = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/worlds/underwater.js', import.meta.url), 'utf8');
  const fillTsl = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/underwater-fill.js', import.meta.url), 'utf8');
  assert.match(world, /l\.deep\[i\] \*= GRADE\.deep;\s+l\.mid\[i\] \*= GRADE\.deep/, 'paint applies the grade to the deep colour and the background');
  assert.equal((world.match(/lifeColour\(S, /g) ?? []).length, 4, 'the bubbles, kelp, jellyfish and flecks are graded');
  assert.match(fillTsl, /lifeColour\(S, tone\.mul/, 'the glints are graded');
  // the colour the seabed draws (waterColour on real land colours, in each mood's water, over the distances the fog covers),
  // against the same call with the old grade (nothing kept) and the mood's own deep colour
  const pal = [['#3050a0', '#e0a040', '#ffe0a0', '#101428'], ['#802040', '#40c0a0', '#c0f0ff', '#180810'], ['#204030', '#c0c0ff', '#ffd0e0', '#081410']];
  const tones = (hexes, key, spec) => Object.fromEntries(tonesOf(hexes, key, 0, spec).map((t, i) => {
    const [r, g, b] = oklchLinear(...t);
    return [ROLES[i], { value: { r, g, b } }];
  }));
  const land = [[0.05, 0.12, 0.06], [0.3, 0.25, 0.15], [0.7, 0.6, 0.4], [0.15, 0.2, 0.35]];
  const draw = (grade, m, p, colour, dist) => {
    const S = numeric();
    S.positionWorld = S.vec3(0, -3, dist);
    S.cameraPosition = S.vec3(0, 0, 0);
    const bag = waterBag(S);
    const l = waterLook(WATER_MOODS[m].name, tones(p, `sea:${m}`, WATER_MOODS[m].spec), tones(p, `life:${m}`, {}), tones(p, `bed:${m}`, BEDS), {});
    for (const k of ['deep', 'mid']) setWater(bag, k, l[k].map((v) => v * grade.deep));
    for (const k of ['light', 'glow', 'absorb']) setWater(bag, k, l[k]);
    return waterColour(S, { time: S.uniform(3), bass: S.uniform(0) }, S.vec4(S.vec3(...colour), 1), grade).v;
  };
  const OLD = { deep: 1, lit: 1, life: 1 };
  let before = 0;
  let after = 0;
  for (let m = 0; m < WATER_MOODS.length; m++) {
    for (const p of pal) {
      for (const c of land) {
        for (const d of [8, 20, 40, 70, 110, 170]) {
          before += lum(draw(OLD, m, p, c, d));
          after += lum(draw(GRADE, m, p, c, d));
        }
      }
    }
  }
  assert.ok(after <= 0.6 * before, `the drawn sea's mean luminance ${after.toFixed(4)} against ${before.toFixed(4)} (${(after / before).toFixed(3)})`);
  // a life colour under the grade
  const S = numeric();
  assert.ok(lum(lifeColour(S, S.vec3(0.5, 0.9, 1)).v) <= 0.6 * lum([0.5, 0.9, 1]), 'a sprite keeps at most 60 % of its colour');
});

ok('the_abyss_seabed_glows_in_pools_that_swell_with_the_bass_and_no_other_surface_does', () => {
  const lum = (v) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  const S = numeric();
  const bag = waterBag(S);
  for (const [k, v] of [['glow', [0.8, 0.2, 0.1]], ['light', [0.1, 0.4, 0.9]], ['deep', [0.01, 0.03, 0.04]], ['mid', [0.02, 0.05, 0.06]], ['absorb', [0.01, 0.01, 0.01]]]) setWater(bag, k, v);
  S.cameraPosition = S.vec3(0, 0, 0);
  const at = (x, z, abyss, bass) => {
    bag.amount.abyss.value = abyss;
    S.positionWorld = S.vec3(x, -3, z);
    return waterColour(S, { time: S.uniform(3), bass: S.uniform(bass) }, S.vec4(S.vec3(0.1, 0.1, 0.1), 1), GRADE).v;
  };
  const gains = [];
  const lean = [];
  for (let x = -40; x <= 40; x += 4) {
    for (let z = 6; z <= 60; z += 4) {
      const [quiet, loud] = [at(x, z, 1, 0), at(x, z, 1, 1)];
      gains.push(lum(loud) - lum(quiet));
      const own = loud.map((v, i) => v - quiet[i]);
      if (lum(own) > 0.01) lean.push(own[0] > own[2]);
      assert.deepEqual(at(x, z, 0, 1), at(x, z, 0, 0), `the bass moves the light of a seabed that is none of the abyss's at ${x}, ${z}`);
    }
  }
  gains.sort((a, b) => a - b);
  assert.ok(gains[0] >= -1e-9 && gains[Math.floor(gains.length / 4)] < 0.25 * gains.at(-1) && gains.at(-1) > 0.02, `pools: from ${gains[0]} over ${gains[Math.floor(gains.length / 4)]} to ${gains.at(-1)}`);
  const warm = lean.filter(Boolean).length / lean.length;
  assert.ok(warm > 0.2 && warm < 0.8, `both colours light it: ${warm}`);
});

ok('the_caustic_nets_and_the_shaft_rays_differ_by_visit_and_are_pure_in_the_seed', () => {
  assert.deepEqual(varyOf(7), varyOf(7), 'the same seed, the same light');
  const seen = { scale: new Set(), turn: new Set(), rays: new Set() };
  for (let seed = 0; seed < 50; seed++) {
    const v = varyOf(seed);
    assert.ok(v.scale >= VARY.scale[0] && v.scale <= VARY.scale[1], `scale ${v.scale}`);
    assert.ok(v.turn >= 0 && v.turn < Math.PI * 2, `turn ${v.turn}`);
    assert.ok(Number.isInteger(v.rays) && v.rays >= RAYS.lo && v.rays <= RAYS.hi, `rays ${v.rays}`);
    seen.scale.add(v.scale.toFixed(2));
    seen.turn.add(v.turn.toFixed(2));
    seen.rays.add(v.rays);
  }
  assert.ok(seen.scale.size > 30 && seen.turn.size > 30 && seen.rays.size >= 8, `the visits differ: ${seen.scale.size} scales, ${seen.turn.size} turns, ${seen.rays.size} ray counts`);
  // the world writes a visit's own into the bag at its build
  const bag = waterBag(numeric());
  setVary(bag, varyOf(11));
  const v = varyOf(11);
  assert.equal(bag.vary.scale.value, v.scale);
  assert.ok(Math.abs(bag.vary.cos.value - Math.cos(v.turn)) < 1e-12 && Math.abs(bag.vary.sin.value - Math.sin(v.turn)) < 1e-12);
  assert.equal(bag.vary.rays.value, v.rays);
  const world = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/worlds/underwater.js', import.meta.url), 'utf8');
  assert.match(world, /setVary\(bag, varyOf\(seed\)\)/, 'build seeds the light of the visit');
});

ok('the_waterline_never_cuts_the_centre_piece_the_sea_holds_it_whole_in_a_drop', () => {
  const S = numeric();
  const bag = waterBag(S);
  const aspect = 16 / 9;
  const at = (u, v, t, beat) => waterlineOf(S, S.vec2(u, v), S.float(t), S.float(aspect), S.float(beat));
  const inAir = (u, v, t, beat) => Number(edgeOf(S, at(u, v, t, beat).depth).above.v[0]);
  for (const [x, y, r] of [[0.5, 0.42, 0.2], [0.4, 0.3, 0.25], [0.6, 0.2, 0.15], [0.5, 0.6, 0.3]]) {
    bag.piece.x.value = x;
    bag.piece.y.value = y;
    bag.piece.r.value = r;
    // (the piece itself is `1 / PIECE_WIDE` of the drop)
    for (let k = 0; k < 24; k++) {
      for (const out of [0, 0.5, 1]) {
        const a = (k / 24) * TAU;
        const own = (r / PIECE_WIDE) * 1.2 * out;
        for (const t of [0, 1.3, 7.7]) {
          for (const beat of [0, 1]) {
            assert.ok(inAir(x + (Math.cos(a) * own) / aspect, y + Math.sin(a) * own, t, beat) < 0.01, `the piece at ${x}, ${y} is cut at ${a.toFixed(2)}`);
          }
        }
      }
    }
  }
  // beyond the drop's reach the plain line is the whole waterline (the shader works the drop out only within it)
  let [within, beyond] = [0, 0];
  for (const [x, y, r] of [[0.5, 0.42, 0.2], [0.4, 0.3, 0.36], [0.6, 0.2, 0.03]]) {
    [bag.piece.x.value, bag.piece.y.value, bag.piece.r.value] = [x, y, r];
    for (let i = 0; i <= 60; i++) {
      for (let j = 0; j <= 60; j++) {
        const uv = S.vec2(i / 60, j / 60);
        if (Number(dropFar(S, uv, S.float(aspect)).v[0]) < 0) { within++; continue; }
        beyond++;
        const [whole, plain] = [at(i / 60, j / 60, 2.4, 1), edgeOf(S, plainDepth(S, uv, S.float(2.4), S.float(1)))];
        const own = edgeOf(S, whole.depth);
        for (const part of ['above', 'seam']) assert.ok(Math.abs(own[part].v[0] - plain[part].v[0]) < 0.03, `${part} at ${i / 60}, ${j / 60}`);
        assert.ok(Math.abs(whole.wet.v[0]) < 1e-6 && Math.abs(whole.bend.v[0]) + Math.abs(whole.bend.v[1]) < 1e-6, `light or bend at ${i / 60}, ${j / 60}`);
      }
    }
  }
  assert.ok(within > 300 && beyond > 3000, `${within} within, ${beyond} beyond`);
  // beside it the air is where it was, and with no piece the line is a plain one
  assert.ok(inAir(0.05, 0.1, 1, 0) > 0.99 && inAir(0.05, 0.8, 1, 0) < 0.01);
  bag.piece.r.value = 0;
  for (const u of [0.1, 0.5, 0.9]) assert.ok(inAir(u, 0.38, 2, 0) > 0.99 && inAir(u, 0.47, 2, 0) < 0.01);
});

ok('the_piece_is_found_on_the_picture_whichever_way_the_camera_is_turned', () => {
  const S = numeric();
  const bag = waterBag(S);
  const f = 1 / Math.tan((55 * Math.PI) / 360);
  const camera = (roll) => ({
    matrixWorld: { elements: [Math.cos(roll), Math.sin(roll), 0, 0, -Math.sin(roll), Math.cos(roll), 0, 0, 0, 0, 1, 0, 1, 2, 3, 1] },
    projectionMatrix: { elements: [f / 1.6, 0, 0, 0, 0, f, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0] },
  });
  const hero = { x: 3, y: 5, z: -17, size: 4 };
  const r = pieceAt(bag, hero, camera(0), { x: 1, y: 0, z: 1.6 }, 0, 1);
  const level = [bag.piece.x.value, bag.piece.y.value];
  assert.ok(Math.abs(level[0] - (0.5 + ((2 * f) / 1.6 / 20) * 0.5)) < 1e-9 && Math.abs(level[1] - (0.5 - ((3 * f) / 20) * 0.5)) < 1e-9, `${level}`);
  assert.ok(Math.abs(r - Math.min(PIECE_MOST, (4 * PIECE_WIDE * f * 0.5) / 20)) < 1e-9, `${r}`);
  // behind the camera, with no piece, or one of no size: it goes, and over some frames
  assert.equal(pieceAt(bag, { ...hero, z: 30 }, camera(0), null, 0.2, 0.25), 0.15000000000000002);
  assert.equal(pieceAt(bag, null, camera(0), null, 0.2, 1), 0);
  assert.equal(pieceAt(bag, { ...hero, size: 0 }, camera(0), null, 0.2, 1), 0);
  assert.equal(bag.piece.r.value, 0);
  // a picture without time while the camera swings on: it keeps the share it had of the size it should have there
  const [near, far] = [{ ...hero, size: 2 }, { ...hero, size: 2, z: -37 }];
  const full = pieceAt(bag, near, camera(0), null, 0, 1);
  assert.ok(Math.abs(pieceAt(bag, far, camera(0), null, full, 0) - full / 2) < 1e-9, 'whole, and half as large twice as far off');
  assert.equal(pieceAt(bag, { ...near, z: 30 }, camera(0), null, full, 0), 0, 'gone behind the camera');
  const half = pieceAt(bag, near, camera(0), null, 0, 0.5);
  assert.ok(Math.abs(half - full / 2) < 1e-9 && Math.abs(pieceAt(bag, near, camera(0), null, half, 0) - half) < 1e-9, 'under way, it is held there');
  assert.ok(Math.abs(pieceAt(bag, far, camera(0), null, half, 0) - full / 4) < 1e-9);
});

ok('the_kelp_rows_are_pure_in_the_seed_and_follow_the_camera_without_allocating', () => {
  const height = (x, z) => 2 + Math.sin(x * 0.2) * Math.cos(z * 0.2);
  const line = (z) => z * 0.01;
  const a = createKelpWindow();
  const b = createKelpWindow();
  assert.equal(a.buffer.length, KELP.rows * KELP.perRow * 4);
  assert.equal(a.update(-500, 7, height, line), true, 'the first update fills the window');
  assert.equal(a.update(-500, 7, height, line), false, 'nothing moved: nothing to send');
  b.update(-500, 7, height, line);
  assert.deepEqual([...a.buffer], [...b.buffer], 'the same seed and place: the same strands');
  const c = createKelpWindow();
  c.update(-500, 8, height, line);
  assert.notDeepEqual([...a.buffer], [...c.buffer], 'another seed: other strands');
  for (let z = -500; z > -3000; z -= 7.3) {
    a.update(z, 7, height, line);
    for (let i = 0; i < a.buffer.length; i += 4) {
      const sz = a.buffer[i + 2];
      assert.ok(sz <= z + KELP.behind + KELP.rowStep && sz >= z - KELP.ahead - KELP.rowStep, `strand at ${sz} for a camera at ${z}`);
      assert.ok(a.buffer[i + 1] <= seabedY(height(a.buffer[i], sz)) + 1e-6 + 0.01, 'rooted in the seabed');
      assert.ok(a.buffer[i + 3] >= 0 && a.buffer[i + 3] <= 1);
    }
  }
  // the window reached the same place two ways: the same strands
  const d = createKelpWindow();
  d.update(-3000, 7, height, line);
  a.update(-3000, 7, height, line);
  assert.deepEqual([...a.buffer], [...d.buffer], 'a window is a function of where the camera is, not of the way there');
  const row = new Float32Array(KELP.perRow * 4);
  kelpRow(7, 12, row, 0, height, line);
  assert.ok(row.every((v) => Number.isFinite(v)));
  const body = String(a.update);
  assert.ok(!/\bnew\b|=>|\.map\(|\.slice\(|\[\s*\.\.\.|Array\.from|\bfunction\b/.test(body), 'the step makes no object, array or closure');
});

ok('the_dive_is_continuous_and_ends_where_it_began', () => {
  assert.equal(MOVES.dive, diveMove, 'the journey table runs the world\'s own move');
  const cam = { x: 1, y: 4, z: -40, lookX: 1, lookY: 3, lookZ: -70, roll: 0.01, fov: 55 };
  for (const reverse of [false, true]) {
    const at = (k) => ({ ...journeyPose(cam, { kind: 'dive', k, reverse }, 0) });
    assert.deepEqual(at(0), cam, 'no offset at the start');
    assert.deepEqual(at(1), cam, 'none at the end');
    const mid = at(0.5);
    assert.ok(Math.abs(cam.y - mid.y - DIVE_DEPTH) < 1e-9, 'the deepest point is the dive\'s depth');
    assert.ok(mid.lookY < cam.lookY, 'the view tips down');
  }
  // through the runner at 30 fps with the camera flying on
  const J = createJourney();
  let prev = null;
  let worst = 0;
  for (let i = 0; i <= 5 * 30 + 2; i++) {
    const t = i / 30;
    const out = J.step(1 / 30, { from: 'ground', to: 'underwater', cam: { ...cam, z: cam.z - 30 * t, lookZ: cam.lookZ - 30 * t }, t });
    if (prev) worst = Math.max(worst, Math.hypot(out.cam.x - prev.x, out.cam.y - prev.y, out.cam.z - prev.z));
    prev = { ...out.cam };
  }
  assert.ok(worst < 2, `the camera moves ${worst} u in a 30th of a second`);
});

ok('the_flip_is_one_full_turn_of_the_roll_and_does_not_move_the_camera', () => {
  assert.equal(MOVES.flip, flipMove);
  assert.ok(Math.abs(FLIP_TURN - TAU) < 1e-9);
  const cam = { x: 1, y: 4, z: -40, lookX: 1, lookY: 3, lookZ: -70, roll: 0.05, fov: 55 };
  const at = (k, reverse = false) => ({ ...journeyPose(cam, { kind: 'flip', k, reverse }, 0) });
  assert.deepEqual(at(0), cam);
  const end = at(1);
  assert.ok(Math.abs(end.roll - cam.roll - TAU) < 1e-9, 'a full turn');
  assert.ok(Math.abs(at(1, true).roll - cam.roll + TAU) < 1e-9, 'the other way round when reversed');
  assert.ok(Math.abs(at(0.5).roll - cam.roll - Math.PI) < 1e-9, 'upside down at the middle, under the cover');
  let worst = 0;
  let last = at(0).roll;
  for (let i = 1; i <= 90; i++) {
    const r = at(i / 90).roll;
    worst = Math.max(worst, Math.abs(r - last));
    last = r;
    assert.equal(at(i / 90).x, cam.x);
    assert.equal(at(i / 90).y, cam.y);
  }
  assert.ok(worst < 0.2, `the roll steps ${worst} rad a 30th of a second`);
});

ok('the_mirror_horizon_follows_the_pitch_with_y_down', () => {
  const level = { x: 0, y: 4, z: 0, lookX: 0, lookY: 4, lookZ: -30, fov: 55 };
  assert.ok(Math.abs(horizonY(level) - 0.5) < 1e-9, 'level: the horizon is the middle');
  const up = { ...level, lookY: 4 + 30 * Math.tan(0.2) };
  const down = { ...level, lookY: 4 - 30 * Math.tan(0.2) };
  assert.ok(horizonY(up) > 0.5, 'looking up: the horizon sinks down the screen (y grows)');
  assert.ok(horizonY(down) < 0.5, 'looking down: the horizon climbs (y shrinks)');
  const edge = { ...level, lookY: 4 + 30 * Math.tan((55 / 2) * Math.PI / 180) };
  assert.ok(Math.abs(horizonY(edge) - 1) < 1e-6, 'looking up by half the field of view: the horizon is the bottom edge');
  assert.ok(Math.abs(horizonY(up) - 0.5 - Math.tan(0.2) / (2 * Math.tan(27.5 * Math.PI / 180))) < 1e-9);
  const steep = { ...level, lookY: 4 - 30 * Math.tan(0.7) };
  assert.ok(horizonY(steep) < 0, 'looking steeply down the horizon is off the top');
  assert.equal(lineY(steep), LINE_MIN, 'the mirror line stays on the screen');
  assert.equal(lineY({ ...level, lookY: 4 + 30 * Math.tan(0.7) }), LINE_MAX);
  assert.equal(lineY(level), 0.5);
  // the line through the horizon, turned by the roll (aspect corrected): which side a point is on and where it
  // reflects to
  const under = mirrorSide(0.5, 0.9, 0.5, 0, 1.6);
  const over = mirrorSide(0.5, 0.2, 0.5, 0, 1.6);
  assert.ok(under.d > 0 && over.d < 0, 'a point under the horizon (y bigger) is on the positive side');
  const r = mirrorSide(0.3, 0.8, 0.5, 0, 1.6);
  assert.ok(Math.abs(r.x - 0.3) < 1e-9 && Math.abs(r.y - 0.2) < 1e-9, 'level: the reflection is the flip about y = 0.5');
  const turned = mirrorSide(0.5, 0.2, 0.5, Math.PI, 1.6);
  assert.ok(turned.d > 0, 'turned half way round, the sides swap');
  const q = mirrorSide(0.8, 0.3, 0.5, 0.4, 1.6);
  const back = mirrorSide(q.x, q.y, 0.5, 0.4, 1.6);
  assert.ok(Math.abs(back.x - 0.8) < 1e-9 && Math.abs(back.y - 0.3) < 1e-9, 'reflecting twice is the point again');
});

ok('the_underwater_module_sets_its_hooks_and_the_haze_from_the_build_unless_wfx_is_shed', () => {
  const m = createUnderwater();
  assert.ok(Object.isFrozen(m));
  assert.deepEqual(m.journey, { from: 'ground', kind: 'dive' });
  assert.ok(['sky', 'river', 'flora'].every((l) => m.off.includes(l)), 'the sky, the river and the trees give way');
  assert.ok(!m.off.includes('land'), 'the land is the seabed');
  for (const wfx of [true, false]) {
    const ctx = makeCtx();
    const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), underwater: createUnderwater() });
    rt.select('underwater');
    rt.build(5);
    assert.equal(typeof ctx.world.vertex, 'function');
    assert.notEqual(ctx.world.vertex, IDENTITY, 'the seabed hook');
    assert.notEqual(ctx.world.colour, IDENTITY, 'the water\'s colour hook');
    const haze = ctx.world.post;
    assert.notEqual(haze, IDENTITY, 'the first visit builds with the haze in force (one compile)');
    assert.ok(ctx.added.length >= 2, 'the surface and the bubbles and the kelp are in the scene');
    ctx.applied.length = 0;
    rt.update(frameAt(-100, wfx));
    if (wfx) {
      assert.equal(ctx.world.post, haze, 'haze and ripples while the rung allows');
      assert.deepEqual(ctx.applied, [], 'the chain is not touched: nothing swaps at the first frame');
    } else {
      assert.equal(ctx.world.post, IDENTITY, 'rung shed: the first frame takes the haze away, the plain render');
      assert.deepEqual(ctx.applied, ['chain'], 'and the chain is told once');
    }
    const hook = ctx.world.post;
    ctx.applied.length = 0;
    rt.update(frameAt(-130, !wfx));
    assert.equal(ctx.world.post, hook, 'wfx is read once a visit');
    assert.deepEqual(ctx.applied, []);
    // the next visit builds with what the last one settled on
    rt.select('underwater');
    rt.build(5);
    assert.equal(ctx.world.post, wfx ? haze : IDENTITY, 'the build follows the last visit\'s wfx');
    rt.select('ground');
    assert.equal(ctx.added.length, 0, 'leaving frees what build added');
  }
});

ok('a_wfx_flip_keeps_the_atmospheres_hook_composed_after_the_waters', () => {
  const ctx = makeCtx();
  // the atmosphere's compose: a hook that remembers the world's hook it wraps
  ctx.atmo = { compose: (h) => Object.assign((c) => c, { of: h }) };
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), underwater: createUnderwater() });
  rt.select('underwater');
  rt.build(5);
  const haze = ctx.world.post.of;
  assert.notEqual(haze, IDENTITY, 'built composed with the haze');
  rt.update(frameAt(-100, false));
  assert.ok(ctx.world.post.of, 'the shed frame still wears the atmosphere\'s hook');
  assert.equal(ctx.world.post.of, IDENTITY, 'over the plain render');
});

ok('the_underwater_module_keeps_its_state_per_mount_and_its_hooks_stable', () => {
  const a = createUnderwater();
  const b = createUnderwater();
  assert.notEqual(a, b);
  const ctx = makeCtx();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), underwater: a });
  rt.select('underwater');
  rt.build(1);
  const v = ctx.world.vertex;
  const c = ctx.world.colour;
  rt.select('underwater');
  rt.build(1);
  assert.equal(ctx.world.vertex, v, 'the same hook each build: the land does not rewire');
  assert.equal(ctx.world.colour, c, 'the same seed starts on the same pair, whose hook the fill kit keeps');
  rt.select('underwater');
  rt.build(2);
  assert.equal(ctx.world.vertex, v, 'the seabed hook is the same for every seed');
  // the surface follows the camera
  const surface = ctx.added[0];
  assert.ok(surface !== undefined);
  assert.ok(SURFACE_RISE > 2);
});

ok('the_mirror_module_draws_its_picture_twice_through_a_post_hook', () => {
  const m = createMirror();
  assert.ok(Object.isFrozen(m));
  assert.deepEqual(m.journey, { from: 'ground', kind: 'flip' });
  assert.deepEqual([...m.off], [], 'the land stays: it is what is drawn twice');
  const ctx = makeCtx();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), mirror: m });
  rt.select('mirror');
  rt.build(3);
  const hook = ctx.world.post;
  assert.notEqual(hook, IDENTITY, 'the mirror is the body: in force from the build (a still has no frame)');
  ctx.applied.length = 0;
  rt.update(frameAt(-100, false));
  assert.equal(ctx.world.post, hook, 'wfx shed: the same one hook (its `rich` uniform goes to 0)');
  assert.deepEqual(ctx.applied, [], 'and the chain is not told again');
  rt.select('mirror');
  rt.build(3);
  assert.equal(ctx.world.post, hook, 'the same hook each build');
  ctx.applied.length = 0;
  rt.update(frameAt(-100, true));
  assert.equal(ctx.world.post, hook, 'wfx: still the one hook: the first frame never swaps it (one compile)');
  assert.deepEqual(ctx.applied, []);
  rt.select('ground');
  assert.equal(ctx.world.post, IDENTITY);
});

ok('the_mirror_line_turns_about_the_screen_centre_like_the_true_horizon', () => {
  const aspect = 1.6;
  for (const h of [0.28, 0.4, 0.5, 0.65, 0.72]) {
    for (const roll of [0, 0.3, -0.5, 1.2, Math.PI / 2, 2.4, Math.PI, 4, -2.9]) {
      // the horizon of a camera rolled by `roll`: the line at distance (h - 0.5) from the centre along the
      // turned screen-down direction, in aspect-corrected units, y down
      const dx = -Math.sin(roll);
      const dy = Math.cos(roll);
      const x = 0.5 + ((h - 0.5) * dx) / aspect;
      const y = 0.5 + (h - 0.5) * dy;
      const side = mirrorSide(x, y, h, roll, aspect);
      assert.ok(Math.abs(side.d) < 1e-9, `h ${h} roll ${roll}: a horizon point is ${side.d} off the line`);
      assert.ok(Math.abs(side.x - x) < 1e-9 && Math.abs(side.y - y) < 1e-9, 'and is its own reflection');
      // the centre of the screen is the distance (h - 0.5) from it
      assert.ok(Math.abs(mirrorSide(0.5, 0.5, h, roll, aspect).d + (h - 0.5)) < 1e-9, 'the centre keeps its distance from the line');
    }
  }
});

ok('the_mirror_follows_a_rolled_camera_on_the_real_rig_horizon', () => {
  // three.js: a camera of fov 55 rolled about its view axis, the horizon seen in screen y (down) at the centre column
  const fov = 55;
  const k = 1 / (2 * Math.tan((fov / 2) * Math.PI / 180));
  for (const pitch of [-0.1, 0.05, 0.15]) {
    const cam = { x: 0, y: 4, z: 0, lookX: 0, lookY: 4 + 30 * Math.tan(pitch), lookZ: -30, fov };
    const h = horizonY(cam);
    assert.ok(Math.abs(h - (0.5 + Math.tan(pitch) * k)) < 1e-9);
    for (const roll of [0.5, 1.5, Math.PI]) {
      // a world point on the horizon at the roll: pixel = centre + R(roll) * (0, h - 0.5)
      const x = 0.5 + ((h - 0.5) * -Math.sin(roll)) / 1.6;
      const y = 0.5 + (h - 0.5) * Math.cos(roll);
      assert.ok(Math.abs(mirrorSide(x, y, h, roll, 1.6).d) < 1e-9);
    }
  }
});

ok('the_underwater_horizon_fades_to_the_background_not_a_strip', () => {
  const ctx = makeCtx();
  const seen = [];
  ctx.scene.background.set = (...rgb) => seen.push(rgb);
  const sea = createUnderwater();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), underwater: sea });
  rt.select('underwater');
  rt.build(5);
  assert.deepEqual(seen[0], sea.probe().look.deep, 'the scene background is the deep colour the water fades to');
  assert.ok(FADE.to <= SURFACE_SIZE / 2 - 10, 'the land is fully the deep colour before the surface plane ends');
  assert.ok(FADE.from < FADE.to);
  // waterColour mixes the land toward the deep colour over FADE
  const calls = [];
  const rec2 = (name) => new Proxy(function f() {}, {
    get: (_, k) => (k === 'then' || typeof k === 'symbol' ? undefined : rec2(k)),
    apply: (_, __, a) => { calls.push([name, ...a]); return rec2(name); },
  });
  const S = new Proxy({}, { get: (_, k) => (k === 'Fn' ? (f) => () => f() : k === 'If' ? (_when, f) => f() : rec2(k)) });
  waterColour(S, { time: rec2(), colA: rec2(), bass: rec2() }, rec2());
  const sm = calls.find((c) => c[0] === 'smoothstep' && c[1] === FADE.from && c[2] === FADE.to);
  assert.ok(sm, 'smoothstep(FADE.from, FADE.to, distance) fades the land to the deep colour');
});

ok('the_dive_keeps_the_camera_over_the_bank_through_the_journey_floor', () => {
  // the dip before the switch (k 0.5) is capped by how far the cover is up: little at k 0.25, the full depth under it
  const dip = (k) => { const p = { y: 4, lookY: 3 }; diveMove(p, k); return 4 - p.y; };
  assert.ok(dip(0.25) < 0.5, `dip at k 0.25 is ${dip(0.25)}`);
  assert.ok(dip(0.4) < DIVE_DEPTH * 0.8);
  assert.ok(Math.abs(dip(0.5) - DIVE_DEPTH) < 1e-9, 'the full depth at the switch');
  let last = 0;
  for (let k = 0; k <= 1; k += 0.01) {
    const v = dip(k);
    assert.ok(Math.abs(v - last) < 0.9, `smooth: ${v} after ${last}`);
    last = v;
  }
  assert.equal(dip(0), 0);
  assert.equal(dip(1), 0);
  // the real rig over the wet seeds through the page's journey camera and its floor (vj/journey.js createJourneyCam with
  // the land as the seam): never inside the land, and CLEAR over it once the floor's ease at the start is past
  const rigStep = (rig, terrain, i) => rig.step(1 / 30, {
    motion: 'full', features: { loud: 0.4 }, cues: {}, director: { section: 'build', groove: { energy: 0.3, bar: 0, kick: 0 }, beat: i / 15 }, events: [], aspect: 1.6, terrain,
  });
  let worst = -Infinity;
  let short = -Infinity;
  // the seeds a dive starts from: a ground with water under its flight line (the conductor warps from the others)
  let flown = 0;
  for (const a of [7, 8, 3, 12.34, 55.5, 21, 99, 2, 10, 22, 26]) {
    if (!wetLine(a)) continue;
    flown++;
    for (const dur of [5, 7.5]) {
      const rig = createRig({ seed: a });
      const t = createTerrain(a);
      const terrain = {
        height: t.height, riverX: t.riverX, flightX: t.groundX, flightY: () => 0, groundY: t.groundY, floorAt: null,
      };
      const cam = createJourneyCam();
      for (let i = 0; i < 90; i++) rigStep(rig, terrain, i);
      for (let i = 0; i < dur * 15; i++) {
        rigStep(rig, terrain, 90 + i);
        const k = i / 30 / dur;
        const o = cam.pose(rig.cam, { kind: 'dive', k, reverse: false }, i / 30, 0, terrain);
        const ground = terrain.height(o.x, o.z);
        worst = Math.max(worst, ground - o.y);
        if (k * JOURNEYS.dive.dur * 30 >= FLOOR_EASE) short = Math.max(short, ground + CLEAR - o.y);
      }
    }
  }
  assert.ok(flown >= 5, `${flown} seeds dive`);
  assert.ok(worst <= 0, `the camera is ${worst.toFixed(2)} u inside the land before the switch`);
  assert.ok(short <= 1e-9, `the camera is ${short.toFixed(2)} u under the floor's clearance before the switch`);
});

/** A conductor over a hand-made director for the flip: the world after the ground is the mirror. */
const synthFlip = (level) => synth({ kinds: ['ground', 'mirror', 'mirror', 'mirror', 'mirror'], energy: 0.05, memory: journeyTurn(), level });

ok('calm_reaches_the_mirror_by_a_cover_and_still_by_nothing', () => {
  for (const [level, journeys, covered] of [[1, 1, 0], [0.5, 0, 1], [0, 0, 0]]) {
    const s = synthFlip(level);
    s.run(50); // past the scene's least (vj/scenes.js): the drop after that one changes the world
    s.d.section = 'drop';
    s.run(14);
    const ofType = (t) => s.out.filter((e) => e.type === t);
    assert.equal(ofType('vj-journey').filter((e) => e.kind === 'flip').length, journeys, `level ${level}: flips`);
    assert.equal(ofType('vj-warp').length >= 1 ? 1 : 0, covered, `level ${level}: a covered change`);
    if (level === 0.5) assert.equal(s.d.worldKind, 'mirror', 'Calm still gets there');
    if (level === 0) assert.equal(s.jumps.length, 0, 'Still: no change at all');
  }
});

ok('a_dive_starts_and_ends_only_on_a_ground_with_water_under_its_line_and_the_others_reach_the_water_by_a_cover', () => {
  // seeds 22 (follow) and 2 (lake) have water under the line; 9 (open) and 7 (plains) have none, 8 (offset) has it off the line
  assert.deepEqual([22, 2, 9, 7, 8].map(wetLine), [true, true, false, false, false]);
  for (const [seed, wet] of [[22, true], [2, true], [9, false], [7, false], [8, false]]) {
    for (const down of [true, false]) {
      // down: from the ground into the water; up: from the water to the ground (the ground's seed decides both)
      const kinds = down ? ['ground', 'underwater'] : ['underwater', 'ground'];
      const { d, run, out } = synth({
        kinds, energy: 0.05, memory: journeyTurn(), kindAt: (w) => kinds[w === 0 ? 0 : 1], seedAt: () => seed,
      });
      run(50); // past the scene's least (vj/scenes.js)
      d.section = 'drop';
      run(14);
      const dives = out.filter((e) => e.type === 'vj-journey' && e.kind === 'dive').length;
      const warps = out.filter((e) => e.type === 'vj-warp').length;
      const at = `seed ${seed} ${down ? 'down' : 'up'}`;
      if (wet) assert.ok(dives >= 1, `${at}: a dive`);
      else assert.equal(dives, 0, `${at}: no dive into dry land`);
      if (!wet) assert.ok(warps >= 1, `${at}: a covered change`);
      assert.equal(d.worldKind, kinds[1], `${at}: it gets there`);
    }
  }
});

ok('the_two_worlds_are_in_the_themes_file_list', () => {
  const rs = readFileSync(new URL('../../../bins/svolderd/src/web/themes.rs', import.meta.url), 'utf8');
  for (const f of ['tsl/underwater.js', 'tsl/mirror.js']) assert.ok(rs.includes(f), `${f} is served`);
});

console.log(`${n} ok`);
