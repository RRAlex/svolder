/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The clock tower, in four forms (./tower-forms.js), of which a visit has two (./meeting.js), and it runs on the beat: every beat lets the works go one
// step, a little past the mark and back, and they stand still between steps. This file holds what it plays, the works and faces all forms are
// built of, and puts a visit's two forms together.
//
// What it makes of the song (`createPlay`, act-row.js):
//   groove   the works go a step on, each step done ON the beat; a snare knocks them back a tooth
//   build    the day goes from the windows, the steps come twice and four times a beat, and the hands of every clock close on twelve
//   breath   every wheel stands, every clock says twelve
//   drop     a row of acts: `bell` the great bells ring over the way, and their light runs down the hall; `stair` the wheels leave the walls and
//            climb and fall on both sides of the way; `sphere` the toothed rings turn about the centre piece, one inside the other; `face` a window of coloured glass, a
//            clock that lights hour by hour; `days` the sun goes round the tower, and the clocks of light fly over the floor
//   break    the works rest in the half dark, and a row of long pendulums swings through the hall like one wave
//
// The room's numbers (./tower-forms.js): y 0 the flight's axis, the floor at `FLOOR`, the walls at `WALL` from the middle.

import { createPoses, landing, stepped } from './act-row.js';
import { shapesOf } from './kind-kit.js';
import { all } from './kit.js';
import { createMeeting, shapeSteps } from './meeting.js';
import { MIDDLE } from './mood.js';
import { actThings } from './tower-acts.js';
import apart from './tower-apart.js';
import bells from './tower-bells.js';
import {
  FORMS as TOWERS, DIAL, MODULE, RINGTEETH, STEP, TAU, TEETH, sizesOf,
} from './tower-forms.js';
import hallForm from './tower-hall.js';
import orrery from './tower-orrery.js';
import { frac as wrap1, near as nearTo } from '../num.js';
import { geometryOf } from '../shapes.js';

/** The sun's way down: how far across for one down. */
const SUN = Object.freeze([1.25, -0.16]);

/** What the tower is at a moment: how far the works go in a beat, how near the clocks are to twelve; the day in the windows, the light of the hall,
 * the light of the works themselves; then how much of each thing is there: the bells, the stair of wheels, the rings about the centre piece, the
 * window, the sun that goes round, the pendulums. */
export const POSE = Object.freeze(['gear', 'noon', 'sun', 'hall', 'glow', 'bell', 'stair', 'sphere', 'face', 'days', 'pend']);
const K = Object.freeze(Object.fromEntries(POSE.map((k, i) => [k, i])));
const pose = (o = {}) => Object.freeze(POSE.map((k) => ({ gear: 1, noon: 0, sun: 1, hall: 1, glow: 1, bell: 0, stair: 0, sphere: 0, face: 0, days: 0, pend: 0, ...o })[k]));
export const PARTS = Object.freeze({
  quiet: pose(),
  groove: pose({ glow: 1.5 }),
  build: pose({ noon: 1, sun: 0.16, hall: 0.4, glow: 2.4 }),
  rest: pose({ gear: 0, sun: 0.42, hall: 0.3, glow: 0.3, pend: 1 }),
});
export const FORMS = Object.freeze({
  bell: pose({ gear: 2, sun: 0.7, hall: 0.8, glow: 2.2, bell: 1 }),
  stair: pose({ gear: 1.5, sun: 0.9, hall: 1, glow: 1.7, stair: 1 }),
  sphere: pose({ sun: 0.34, hall: 0.5, glow: 2, sphere: 1 }),
  face: pose({ sun: 0.2, hall: 0.4, glow: 1.2, face: 1 }),
  days: pose({ sun: 2.2, hall: 0.8, glow: 0.7, days: 1 }),
});
/** The music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  bell: { kick: 1, hats: 0 }, // a bare kick without hats: the great bells
  stair: { climb: 1, dense: 1 }, // a melody that rises over many hits: the wheels climb
  sphere: { hum: 1, bass: 1 }, // long, heavy bass notes: the great rings turn
  face: { tune: 1, minor: 1 }, // a clear tune in minor: the coloured window
  days: { bright: 1, minor: 0 }, // bright and in major: the sun
});

/** How far ahead a thing of an act hangs when it comes, and how near the flight ever gets to it. */
const HANG = Object.freeze([46, 28]);

/** The acts whose things hang at a place of their own: each keeps it from when it comes until it comes again. */
const HUNG = Object.freeze(['bell', 'face', 'stair']);

/** What the tower plays: `{ pose, acts, light, turn, hang, hop, swing, step(song, own, z) }`: `light` the day in the windows, the hall's, the works'
 * own, and how near the clocks are to twelve; `turn` the steps the works have gone (`own` the kit's, which they go by in music without a beat), `hang` the
 * world z of each thing of `HUNG`, `hop` the beats of the drop, stepped, `swing` the beats of the pendulums. */
export function createPlay(seed) {
  const poses = createPoses({ seed, name: 'machine', parts: PARTS, forms: FORMS, calls: CALLS, first: 'bell', clocks: 2 + HUNG.length });
  const { acts } = poses;
  const now = poses.pose;
  const was = { pos: null, own: null, act: '' };
  const at = { own: 0, z: 0 };
  const run = (c, dt, song) => {
    const beat = song.beat * song.level;
    // (a build doubles the steps, and doubles them again)
    const teeth = song.build > 0.5 ? 4 : song.build > 0.22 ? 2 : 1;
    const beats = was.pos === null ? 0 : song.pos - was.pos;
    const step = was.pos === null || beats < 0 || beats > 1 ? 0 : stepped(song.pos * teeth) - stepped(was.pos * teeth);
    const own = was.own === null ? 0 : at.own - was.own;
    was.pos = song.pos;
    was.own = at.own;
    const free = acts.drop * 7 * Math.exp(-acts.age * 2.4);
    c[0] += own * (1 - beat) * (1 - song.rest) + step * beat * now[K.gear] * (1 - song.breath) + free * dt;
    // (a new act hangs its thing out ahead)
    const key = `${song.drop.no}:${acts.no}`;
    if (acts.drop > 0 && key !== was.act) {
      was.act = key;
      const k = HUNG.indexOf(acts.to);
      if (k >= 0) c[2 + k] = at.z - HANG[0];
    }
    // (the pendulums keep the song's own beats: what they are off by goes slowly)
    c[1] += beats > 0 && beats < 1 ? beats * (1 - song.breath) : 0;
    const off = song.pos - c[1];
    c[1] += (off - Math.round(off)) * nearTo(dt, 2);
  };
  const light = [1, 1, 1, 0];
  const self = { pose: now, acts, light, turn: 0, hang: new Float64Array(HUNG.length), hop: 0, swing: 0, step: null, reset: null };
  self.step = (song, own = 0, z = 0) => {
    if (song.run !== was.run) { was.run = song.run; was.pos = null; was.own = null; was.act = ''; }
    at.own = own;
    at.z = z;
    poses.step(song, run);
    const beat = song.beat * song.level;
    // (the snare: a tooth back, and on again)
    const knock = Math.max(0, song.strength(song.snares[0])) * beat * (1 - song.rest) * Math.sin(Math.min(1, Math.max(0, song.snares[0].age) / 0.16) * Math.PI);
    self.turn = acts.clock[0] - knock * 0.16;
    self.swing = acts.clock[1];
    for (let k = 0; k < HUNG.length; k++) self.hang[k] = Math.min(acts.clock[2 + k], z - HANG[1]);
    self.hop = stepped(acts.beat);
    // (the breath: every clock says twelve, and the day is nearly gone; the hit: it is there at once)
    const breath = 1 - 0.7 * song.breath;
    const blow = acts.drop * Math.exp(-acts.age * 2.6);
    light[0] = now[K.sun] * breath + 1.4 * blow;
    light[1] = now[K.hall] * breath + 0.9 * blow;
    light[2] = now[K.glow] * breath + blow;
    light[3] = Math.min(1, Math.max(0, now[K.noon], song.breath * (1 - song.rest) * beat));
    return self;
  };
  self.reset = () => { acts.reset(); was.pos = null; was.own = null; was.act = ''; };
  return self;
}

/** The outline of a tooth: how far along its pitch, how high; and the same with fewer points, for wheels that lie further off. */
const TOOTH = Object.freeze([[-0.5, -1.15], [-0.3, -1.1], [-0.235, -0.35], [-0.13, 0.85], [-0.09, 0.98], [0.09, 0.98], [0.13, 0.85], [0.235, -0.35], [0.3, -1.1]]);
const COARSE = Object.freeze([[-0.32, -1.12], [-0.12, 0.92], [0.12, 0.92], [0.32, -1.12]]);
/** A wheel cut from the solid, its axis along z: teeth outside, a bore inside, every edge bevelled. `web` draws spokes and a hub. */
function wheel(kit, teeth, { bore, thick, web = false, module = MODULE, tooth = TOOTH }) {
  const { T } = kit;
  const r = (module * teeth) / 2;
  const outline = [];
  for (let i = 0; i < teeth; i++) {
    for (const [a, h] of tooth) outline.push([((i + a) / teeth) * TAU, r + h * module]);
  }
  const circle = (radius, n) => Array.from({ length: n }, (_, i) => [((i - 0.5) / n) * TAU, radius]);
  const position = []; const normal = []; const index = [];
  const band = (a, za, b, zb, na, nb) => {
    const n = a.length;
    const base = position.length / 3;
    for (let i = 0; i <= n; i++) {
      for (const [list, z, nn] of [[a, za, na], [b, zb, nb]]) {
        const [t, q] = list[i % n];
        const [t0, q0] = list[(i + n - 1) % n]; const [t1, q1] = list[(i + 1) % n];
        const dx = Math.cos(t1) * q1 - Math.cos(t0) * q0; const dy = Math.sin(t1) * q1 - Math.sin(t0) * q0;
        const l = Math.hypot(dx, dy) || 1;
        position.push(Math.cos(t) * q, Math.sin(t) * q, z);
        const v = [(dy / l) * nn[0], (-dx / l) * nn[0], nn[1]];
        const m = Math.hypot(...v) || 1;
        normal.push(v[0] / m, v[1] / m, v[2] / m);
      }
      if (i < n) { const k = base + i * 2; index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
  };
  const inset = (list, d) => list.map(([t, q]) => [t, q - d]);
  const h = thick / 2;
  const e = Math.min(0.07, thick * 0.12);
  const ringOf = (outer, inner) => {
    const n = outer.length;
    const hole = Array.from({ length: n }, (_, i) => [outer[i][0], inner]);
    for (const s of [1, -1]) {
      band(inset(outer, e), s * h, hole.map(([t, q]) => [t, q + e]), s * h, [0, s], [0, s]);
      band(outer, s * (h - e), inset(outer, e), s * h, [1, s], [1, s]);
      band(hole, s * (h - e), hole.map(([t, q]) => [t, q + e]), s * h, [-1, s], [-1, s]);
    }
    band(outer, h - e, outer, e - h, [1, 0], [1, 0]);
    band(hole, h - e, hole, e - h, [-1, 0], [-1, 0]);
  };
  const root = r - 1.15 * module;
  ringOf(outline, bore ?? root - Math.max(0.5, r * 0.13));
  const parts = [];
  if (web) {
    const hub = Math.max(0.55, r * 0.2);
    ringOf(circle(hub, 40), hub * 0.42);
    parts.push([kit.turned([[0.001, h * 1.7], [hub * 0.36, h * 1.7], [hub * 0.42, h * 1.55], [hub * 0.42, -h * 1.5]], 18).rotateX(Math.PI / 2), 1]);
    const n = teeth > 24 ? 6 : 5;
    const from = hub * 0.9; const to = root - Math.max(0.5, r * 0.13) + 0.12;
    for (let i = 0; i < n; i++) {
      const spoke = kit.block(to - from, Math.max(0.3, r * 0.13), thick * 0.55, 0.07, 1);
      spoke.translate((from + to) / 2, 0, 0).rotateZ((i / n) * TAU);
      parts.push([spoke, 0]);
      const bolt = new T.CylinderGeometry(0.1, 0.12, 0.14, 6).rotateX(Math.PI / 2);
      parts.push([bolt.translate(hub * 0.72, 0, h).rotateZ(((i + 0.5) / n) * TAU), 1]);
    }
  }
  const g = geometryOf(T, { position, normal }, index);
  return [[g, 0], ...parts];
}

/** A clock face as a picture of distances: over 0.5 on the glass, under it on the iron, its edge at 0.5. One side is 2.2 radii. */
function* dialSteps(T) {
  if (dialShared) return;
  const N = 512;
  const data = new Uint8Array(N * N * 4);
  const seg = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax; const dy = by - ay;
    const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(px - ax - dx * t, py - ay - dy * t);
  };
  const figures = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].map((text) => {
    const wide = { I: 0.085, V: 0.17, X: 0.17 };
    let x = 0;
    const strokes = [];
    for (const c of text) {
      const w = wide[c];
      const [a, b] = [x + 0.02, x + w - 0.02];
      if (c === 'I') strokes.push([x + w / 2, 0, x + w / 2, 1, 0.017]);
      else if (c === 'V') strokes.push([a, 1, x + w / 2, 0, 0.018], [b, 1, x + w / 2, 0, 0.008]);
      else strokes.push([a, 1, b, 0, 0.018], [a, 0, b, 1, 0.008]);
      x += w;
    }
    return { strokes: strokes.map(([ax, ay, bx, by, w]) => [ax - x / 2, 0.64 + ay * 0.2, bx - x / 2, 0.64 + by * 0.2, w]), half: x / 2 - 0.005 };
  });
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) / N - 0.5) * 2.2; const y = ((j + 0.5) / N - 0.5) * 2.2;
      const r = Math.hypot(x, y); const a = Math.atan2(x, y);
      const ring = (at, w) => Math.abs(r - at) - w;
      const turn = (n) => { const b = a - Math.round((a / TAU) * n) * (TAU / n); return [Math.sin(b) * r, Math.cos(b) * r]; };
      let d = Math.min(ring(0.96, 0.012), ring(0.885, 0.006), ring(0.59, 0.012), ring(0.3, 0.009), r - 0.075);
      // the minutes, every fifth a lozenge
      const [mx, my] = turn(60);
      if (my > 0) d = Math.min(d, Math.max(Math.abs(mx) - 0.006, Math.abs(my - 0.922) - 0.04));
      const [hx, hy] = turn(12);
      if (hy > 0) {
        d = Math.min(d, (Math.abs(hx) * 1.5 + Math.abs(hy - 0.922) - 0.034) * 0.6, Math.max(Math.abs(hx) - 0.007, Math.abs(hy - 0.445) - 0.15));
        const f = figures[(Math.round((a / TAU) * 12) + 12) % 12];
        for (const [ax, ay, bx, by, w] of f.strokes) d = Math.min(d, seg(hx, hy, ax, ay, bx, by) - w);
        for (const at of [0.64, 0.84]) d = Math.min(d, seg(hx, hy, -f.half, at, f.half, at) - 0.006);
      }
      // the tracery inside: petals between the bars
      const [px, py] = turn(12);
      if (py > 0) d = Math.min(d, Math.abs(Math.hypot(px, py - 0.445) - 0.112) - 0.006);
      const k = (j * N + i) * 4;
      const v = Math.round(127.5 + Math.min(1, Math.max(-1, d / 0.08)) * 127.5);
      data[k] = v; data[k + 1] = v; data[k + 2] = v; data[k + 3] = 255;
    }
    if (j % 8 === 7) yield;
  }
  const t = new T.DataTexture(data, N, N, T.RGBAFormat, T.UnsignedByteType);
  t.minFilter = T.LinearMipmapLinearFilter;
  t.magFilter = T.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  dialShared ??= t;
}
let dialShared = null;

/** The wheels, by what they are: the same in every visit, so a page cuts them once. */
const cut = new Map();
const WHEELS = Object.freeze({
  first: (kit) => wheel(kit, TEETH[0], { thick: TEETH[0] > 30 ? 0.95 : 1.15, web: true }),
  second: (kit) => wheel(kit, TEETH[1], { thick: TEETH[1] > 30 ? 0.95 : 1.15, web: true }),
  third: (kit) => wheel(kit, TEETH[2], { thick: TEETH[2] > 30 ? 0.95 : 1.15, web: true }),
  hoop: (kit) => [...wheel(kit, RINGTEETH, { bore: (RINGTEETH * MODULE) / 2 - 1.5, thick: 1.5, tooth: COARSE }), ...wheel(kit, TEETH[2], { thick: 1.7, web: true, tooth: COARSE }).map(([g, tag]) => [g, tag + 4])],
  ring: (kit) => [...wheel(kit, RINGTEETH, { bore: (RINGTEETH * MODULE) / 2 - 1.5, thick: 1.5 }), ...wheel(kit, TEETH[2], { thick: 1.7, web: true }).map(([g, tag]) => [g, tag + 4])],
});
const wheelOf = (kit, name) => {
  if (!cut.has(name)) cut.set(name, kit.merge(WHEELS[name](kit)));
  const { attributes, index } = cut.get(name);
  const g = new kit.T.BufferGeometry();
  for (const key of Object.keys(attributes)) g.setAttribute(key, new kit.T.BufferAttribute(attributes[key].array, attributes[key].itemSize));
  g.setIndex(new kit.T.BufferAttribute(index.array, 1));
  return kit.bound(g);
};

const BUILDS = Object.freeze({ hall: hallForm, orrery, bells, apart });

export default {
  name: 'machine',
  forms: TOWERS,
  room: Object.freeze({ a: 14, b: 6.6, below: 0.15, holdX: 6.5 }),
  path: Object.freeze({ wave1: 9, len1: 460, wave2: 2, len2: 187 }),
  dens: hallForm.dens,
  scatter: 0.003,
  beams: true,
  lit: true,
  beamLight: 0,
  beamGlow: 0.03,
  /** What it needs worked out, in steps small enough for a frame. */
  * steps(T) {
    yield* dialSteps(T);
    const kit = { T, ...shapesOf(T) };
    for (const name of Object.keys(WHEELS)) {
      wheelOf(kit, name);
      yield;
    }
    for (const form of Object.values(BUILDS)) if (form.shapes) yield* shapeSteps(T, form.shapes);
  },
  build(kit, seed = 1, random = null, names = null, mood = MIDDLE) {
    const { T, S, U, u, sst } = kit;
    const {
      float, vec2, vec3, max, min, abs, mix, dot, normalize, length, pow, exp, sin, cos, sqrt, floor, mod, select, clamp, atan,
    } = S;
    const world = (p) => kit.toWorld(p);
    const play = createPlay(seed);
    // the day in the windows, the hall's light, the works' own, how near the clocks are to twelve; the stair, the rings, the beats of the drop, a side
    const W0 = S.uniform(new T.Vector4(1, 1, 1, 0));
    const W1 = S.uniform(new T.Vector4(0, 0, 0, 1));
    // the bells, the window, the pendulums, how far the light of the day has gone toward the accent
    const W2 = S.uniform(new T.Vector4());
    // where the bells hang, their swing, how strong the light of the last stroke is and how far it has run
    const hang = S.uniform(new T.Vector4(0, 0, 0, 0));
    // where the window and the stair are
    const [windowZ, stairZ] = [S.uniform(0), S.uniform(0)];
    // the centre piece in the room; the beats of the pendulums
    const heart = S.uniform(new T.Vector4());
    const turn = S.uniform(0);
    // the centre piece is the lamp of the acts: how strongly it lights what stands behind it
    const lamp = S.uniform(0);
    const hitAge = S.uniform(9);
    const [sun, hall, glowing, noon] = [W0.x, W0.y, W0.z, W0.w];
    const ahead = (z) => max(U.cam.z.sub(z), 0).div(70);
    const view = (p) => kit.seen(p, 38, 8);
    const warm = mix(u.colA, vec3(1, 0.7, 0.38), 0.35);
    const day = mix(mix(u.colA, vec3(1, 0.82, 0.58), 0.55), u.colAccent, W2.w);
    const cool = mix(u.colB, vec3(0.42, 0.6, 0.85), 0.4);
    all(dialSteps(T));
    const TICK = STEP / 8;
    /** The angle of a hand that has gone `a`, as it is seen from behind, closing on twelve. */
    const toNoon = (a) => a.sub(floor(a.div(TAU).add(0.5)).mul(TAU)).mul(noon.oneMinus()).negate();
    /** The clock face at `q` (units from its middle, across and up as the room has them): 1 where the light comes through, `soft` its edge's width in radii. */
    const dial = (q0, soft, lod, hands0 = null) => {
      const q = q0.div(DIAL.r).toVar();
      const pic = S.texture(dialShared, q.div(2.2).add(0.5));
      const d = (lod ? pic.level(lod) : pic).x.sub(0.5).mul(0.16).toVar();
      // the hands, as they are seen from behind
      const hand = (a, long, wide) => {
        const w = vec2(sin(a), cos(a));
        const along = dot(q, w).toVar();
        const off = abs(q.x.mul(w.y).sub(q.y.mul(w.x)));
        const swell = sst(-0.2, long * 0.72, along).mul(sst(long, long * 0.72, along)).mul(wide).add(0.012);
        return max(off.sub(swell), max(along.sub(long), along.negate().sub(0.2)));
      };
      const hands = hands0 ? hand(hands0, 0.88, 0.035) : min(hand(toNoon(turn.mul(TICK)), 0.88, 0.03), hand(toNoon(turn.mul(TICK / 12).sub(2.2)), 0.56, 0.045));
      return sst(soft.negate(), soft, min(d, hands)).mul(sst(0.985, 0.955, length(q)));
    };
    /** The light of an act's own thing at the depth `z`: near where it hangs, and the ring of light of the last stroke, which runs off both ways. */
    const stroke = mix(u.colAccent, vec3(1, 0.8, 0.5), 0.4);
    const from = (z) => {
      const sum = float(0).toVar();
      S.If(W2.x.greaterThan(0.01), () => {
        const far = abs(z.sub(hang.x)).toVar();
        const front = far.sub(hang.w).div(5);
        sum.assign(exp(front.mul(front).negate()).mul(hang.z).mul(sst(3, 12, far)).add(exp(far.mul(-0.045)).mul(W2.x).mul(0.12)));
      });
      return sum;
    };
    /** The window's glass at `a` rounds from twelve and `r` radii out: its colour and how it is lit: the hour the hand has just gone over most of all. */
    const glassAt = (a, r) => {
      const petal = cos(a.mul(TAU * 12)).toVar();
      const zone = r.add(petal.mul(0.03)).toVar();
      const odd = mod(floor(a.mul(12).add(0.5)).add(24), 2);
      const tone = mix(mix(u.colAccent, u.colB, sst(0.33, 0.35, zone)), u.colA, sst(0.7, 0.72, zone).max(sst(0.17, 0.15, r)));
      const since = mod(W1.z.sub(a.mul(12)).add(120.02), 12);
      return mix(tone, u.colA, odd.mul(0.22)).mul(exp(since.mul(-0.4)).mul(1.7).add(0.26));
    };
    /** The centre piece's light on the metal: `to` the way it falls or is mirrored, `k` how sharp. It has no glow in the air. */
    const byHeart = (to, p, k) => {
      const sum = float(0).toVar();
      S.If(lamp.greaterThan(0.01), () => {
        const way = world(vec3(heart.x, heart.y.add(3), heart.z.add(5))).sub(p).toVar();
        const far2 = dot(way, way).toVar();
        sum.assign(pow(max(dot(to, way.div(sqrt(far2))), 0), k).mul(lamp).div(far2.div(520).add(1)));
      });
      return warmth.mul(sum);
    };
    const warmth = mix(u.colA, vec3(1, 0.82, 0.6), 0.6);
    /** What the acts' own things throw on a place, and what the metal sees of them. */
    const actAmb = (n, p) => {
      const glass = vec3(0).toVar();
      // the window throws its colours round it on the hall
      S.If(W2.y.greaterThan(0.01), () => {
        const q = kit.toRoom(p).sub(vec3(0, 1.3, 0)).toVar();
        glass.assign(glassAt(atan(q.x, q.y).div(TAU), float(0.5)).mul(exp(abs(p.z.sub(windowZ)).mul(-0.04))).mul(W2.y).mul(max(dot(n, normalize(vec3(q.xy.negate(), -6))), 0).add(0.15)).mul(0.8));
      });
      return stroke.mul(from(p.z)).add(glass).add(byHeart(n, p, 1).mul(0.55));
    };
    const actEnv = (r, p) => stroke.mul(from(p.z)).mul(0.7).add(byHeart(r, p, 5).mul(2.4)).add(day.mul(sst(0.5, 1, r.z)).mul(W1.x.add(W1.y)).mul(0.5));
    /** Worked metal at `q` (its own place): `kind` 0 steel, 1 brass. Edges are worn bright by `edge`, hollows hold oil and dust. */
    const metal = (p, q, n0, V, kindOf, edge, near) => {
      const r = kit.rough3(q, n0, float(0.11), near.mul(0.05).add(0.02));
      const fine = kit.rel(q.xy.mul(0.55).add(q.z)).toVar();
      const steel = mix(vec3(0.42, 0.44, 0.47), u.colA.mul(0.4).add(0.12), 0.22);
      const brass = mix(vec3(0.92, 0.62, 0.26), u.colAccent.mul(0.8).add(0.12), 0.2);
      const grime = sst(0.36, 0.7, r.h.mul(0.7).add(fine.x.mul(0.3))).oneMinus();
      const f0 = mix(steel, brass, kindOf).mul(grime.mul(-0.6).add(1)).mul(edge.mul(0.5).add(0.85));
      return { n: r.n, f0, alb: mix(vec3(0.035), vec3(0.055, 0.035, 0.02), kindOf).mul(grime.add(0.4)), rough: clamp(float(0.3).add(grime.mul(0.32)).add(fine.x.sub(0.5).mul(0.2)).sub(edge.mul(0.12)), 0.14, 0.9) };
    };

    const tools = {
      W0, W1, W2, hang, windowZ, stairZ, heart, turn, lamp, hitAge, sun, hall, glowing, noon, ahead, view, warm, day, cool, stroke, toNoon, dial, glassAt, actAmb, actEnv, metal,
      wheelOf: (name) => wheelOf(kit, name),
      sign0: (v) => select(v.greaterThan(0), float(1), float(-1)),
      /** The angle of the wheel of `nb` teeth that a wheel of `na` at the angle `a` drives, the way `phi` from it. */
      mesh2: (a, na, phi, nb) => phi.add(Math.PI).add(phi.sub(a).mul(na).sub(Math.PI).div(nb)),
    };

    const [first, second] = names ?? ['hall', 'hall'];
    const meeting = createMeeting(kit, [first, second], BUILDS);
    const { words } = meeting;
    const size = sizesOf(mood);
    const of = {};
    const things = {};
    for (const word of words) {
      const side = meeting.side(word);
      of[word] = BUILDS[word].build({ kit: side.kit, side, tools, size, seed, mood });
      // (each form has its own of them, under a name of its own: a body is found by its name)
      things[word] = actThings({ kit: side.kit, side, tools, sunAt: of[word].sunAt, ring: of[word].ring ?? 1, called: word === first ? 'machine' : 'machine-next' });
      meeting.add(word, [...of[word].objects, ...things[word].objects]);
      if (of[word].mouth) meeting.mouth(word, of[word].mouth);
    }
    const dome = meeting.dome();
    meeting.shared([dome]);
    meeting.cutBy(of);
    dome.userData.plays = play;

    return {
      objects: meeting.objects,
      meeting,
      /** For the checks: the two forms, as they were built. */
      of,
      rest() {
        play.reset();
        for (const word of words) of[word].rest?.();
      },
      dispose() { for (const word of words) of[word].dispose?.(); },
      /** For the checks: what it plays. */
      play,
      update(s) {
        const { m, song } = kit;
        play.step(song, m.turn, s.z);
        const { pose: now, acts } = play;
        turn.value = play.turn;
        W0.value.fromArray(play.light);
        W1.value.set(now[K.stair], Math.max(0, now[K.sphere]), play.hop, acts.way);
        // the sun goes an eighth of its round on every beat
        const day = play.hop * TAU / 8;
        const days = Math.min(1, Math.max(0, now[K.days]));
        U.tilt.value.set(SUN[0] + days * 0.75 * Math.cos(day), SUN[1] + days * 1.15 * Math.sin(day) * acts.way);
        W2.value.set(Math.max(0, now[K.bell]), Math.max(0, now[K.face]), Math.max(0, now[K.pend]), days * (0.42 - 0.42 * Math.cos(day)));
        // the bells hang over to one side ON the beat, and strike there; their light runs down the hall till the next stroke
        const since = acts.drop > 0 ? wrap1(acts.beat) / song.bps : 9;
        hang.value.set(play.hang[0], Math.cos(acts.beat * Math.PI) * 0.62 * acts.drop, 3.4 * acts.drop * Math.min(1, W2.value.x) * Math.exp(-since * 2.3), 4 + since * 70);
        windowZ.value = play.hang[1] - 5;
        stairZ.value = play.hang[2];
        hitAge.value = acts.drop > 0 ? acts.age : 9;
        const at = m.hero;
        lamp.value = Math.min(1.1, now[K.stair] + now[K.bell] + 0.7 * now[K.sphere] + 0.45 * now[K.pend]) * (0.75 + 0.5 * m.loud);
        if (at) heart.value.set(at[0] - s.path(at[2]) - s.axisX, at[1] - s.axisY, at[2], play.swing);
        else heart.value.set(s.x - s.path(s.z) - s.axisX, s.y - s.axisY, s.z - 23, play.swing);
        meeting.step(s);
        const state = { play, song };
        for (const word of words) {
          of[word].update?.(s, state);
          things[word].update(play, song);
        }
        meeting.lights(s, of, state);
      },
      solid: (x, y, z) => {
        const word = z < meeting.front.value ? second : first;
        return of[word].solid(x, y, z) || things[word].solid(x, y, z);
      },
    };
  },
};
