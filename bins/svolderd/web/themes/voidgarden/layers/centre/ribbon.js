/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre kind `ribbon`: the live waveform as a long flat band in the air beside the flight line, from beside the
// camera out to 150 units. The scope's traces (the head and its afterglow, scope.js) are laid end to end down the line,
// the newest nearest the camera and the older ones trailing into the distance, each fading with its age from one palette
// colour toward the other, with a bright thin core down its middle. The left channel lifts the band, the right one
// pushes it sideways, and its face stays mostly upright, rocking slowly about its own length. The
// geometry is built once; each frame only the amplitude attribute is rewritten in place, and the position, the twist
// and the reach are uniforms and the mesh's own place.
//
//   COLS, TRACES, LENGTH, NEAR        the ribbon's numbers
//   layoutAmps(traces, out)           the traces' samples into `out` (a column's left, right and weight), newest first
//   ribbonKind(ctx)                   the kind `{ name, group, object, build, update, dispose, record, free }`

import { hashStr, mulberry } from '../../rng.js';
import { SCOPE } from '../../scope.js';
import { SPOT_AHEAD, easeTo, spotOf } from './flight-spot.js';

/** Columns a trace is drawn with (its 256 samples, averaged in fours), the traces laid end to end. */
export const COLS = 64;
export const TRACES = SCOPE.TRACES;
/** The ribbon's length down the flight line and how far toward the camera it starts from the spot (it starts at the
 * camera's own place on the line). */
export const LENGTH = 150;
export const NEAR = SPOT_AHEAD + 1;
/** The ribbon's reach in world units: its lift, its sideways push and half its width. */
const LIFT = 1;
const PUSH = 0.35;
const WIDTH = 0.24;
const SIDE = 2.3;
/** How far below the spot's height the band runs, and the share of its lift the far end keeps. */
const DROP = 1.6;
const FAR_LIFT = 0.45;
/** Turns the face's rocking makes along the whole length, and its reach in radians. */
const TURNS = 0.2;
const ROCK = 0.5;
const TAU = Math.PI * 2;
const TOTAL = COLS * TRACES;
const STRIDE = SCOPE.N / COLS;

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

/** The traces' samples into `out` (`Float32Array(TOTAL * 3)`: left, right, weight a column): trace `k` fills the
 * columns `k * COLS` on, its first sample the farthest of them, so a ribbon reads as one run of time going away from
 * the camera. A missing trace is a flat, weightless stretch. Nothing is allocated. */
export function layoutAmps(traces, out) {
  for (let k = 0; k < TRACES; k++) {
    const tr = traces && k < traces.length ? traces[k] : null;
    for (let c = 0; c < COLS; c++) {
      const at = (k * COLS + (COLS - 1 - c)) * 3;
      if (!tr?.l) {
        out[at] = 0;
        out[at + 1] = 0;
        out[at + 2] = 0;
        continue;
      }
      let l = 0;
      let r = 0;
      for (let i = 0; i < STRIDE; i++) {
        l += tr.l[c * STRIDE + i];
        r += tr.r[c * STRIDE + i];
      }
      out[at] = l / STRIDE;
      out[at + 1] = r / STRIDE;
      out[at + 2] = clamp(tr.weight ?? 0);
    }
  }
  return out;
}

export const ribbonKind = (ctx) => {
  const { T, S, lib, u } = ctx;
  const {
    float, vec3, vec4, mix, exp, smoothstep, sin, cos, pow, uniform,
  } = S;
  const object = new T.Group();
  const amps = new Float32Array(TOTAL * 3);
  const spot = { x: 0, y: 0, z: 0 };
  const pub = {
    t: 0, sdt: 0, x: 0, y: 0, z: 0, size: LIFT + SIDE + 1,
  };
  const reach = { lift: float(LIFT), push: float(PUSH) };
  const twist = { phase: uniform(0), gain: uniform(1), level: uniform(0) };
  let geometry = null;
  let material = null;
  let mesh = null;
  let ampAttr = null;
  let state = null;
  let first = true;
  let placed = false;
  let lastTime = null;

  const make = () => {
    const verts = TOTAL * 2;
    const position = new Float32Array(verts * 3);
    const along = new Float32Array(verts * 2);
    const index = new Uint16Array((TOTAL - 1) * 6);
    for (let i = 0; i < TOTAL; i++) {
      for (let s = 0; s < 2; s++) {
        along[(i * 2 + s) * 2] = i / (TOTAL - 1);
        along[(i * 2 + s) * 2 + 1] = s * 2 - 1;
      }
      if (i < TOTAL - 1) {
        const a = i * 2;
        index.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(position, 3));
    g.setAttribute('aS', new T.BufferAttribute(along, 2));
    const dyn = new T.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(T.DynamicDrawUsage);
    g.setAttribute('aA', dyn);
    g.setIndex(new T.BufferAttribute(index, 1));
    return { g, dyn };
  };

  /** The material: the vertex rides the centre line (the channels' lift and push) and spreads a flat width turned by
   * the twist; the colour runs from one palette colour to the other down the length, fading with the trace's weight
   * and the distance. */
  const makeMaterial = () => {
    const m = new T.MeshBasicNodeMaterial();
    m.transparent = true;
    m.depthWrite = false;
    m.blending = T.AdditiveBlending;
    m.side = T.DoubleSide;
    const a = S.attribute('aA', 'vec3');
    const p = S.attribute('aS', 'vec2');
    const s = p.x;
    const side = p.y;
    // the face stands upright (its width runs up) and rocks a little
    const ang = sin(s.mul(TURNS * TAU).add(twist.phase)).mul(ROCK).add(Math.PI / 2);
    const half = float(WIDTH).mul(side);
    const fall = float(1).sub(s.mul(FAR_LIFT));
    const centre = vec3(
      a.y.mul(reach.push).mul(twist.gain).mul(fall), a.x.mul(reach.lift).mul(twist.gain).mul(fall), s.mul(-LENGTH),
    );
    m.positionNode = centre.add(vec3(cos(ang), sin(ang), 0).mul(half));
    const wt = S.varying(a.z);
    const vs = S.varying(s);
    const vside = S.varying(side);
    const dist = S.positionView.z.negate();
    const fog = exp(dist.mul(-0.004));
    // older waves fade from the first palette colour toward the second
    const hue = mix(u.colA, u.colB, smoothstep(0, 1, vs));
    const fade = pow(float(1).sub(vs), 0.6).mul(0.85).add(0.06);
    const glow = twist.level.mul(0.6).add(0.7);
    const body = hue.mul(fade).mul(wt.mul(0.4).add(0.6)).mul(glow).mul(0.9);
    const core = vec3(0.92, 0.98, 1).mul(exp(vside.mul(vside).mul(-12))).mul(pow(float(1).sub(vs), 0.5)).mul(wt.mul(0.4).add(0.6)).mul(0.3);
    m.colorNode = vec4(lib.finish(body.add(core).mul(fog), u), 1);
    return m;
  };

  return {
    name: 'ribbon',
    group: 'base',
    object,
    /** What a test reads: the live numbers. */
    probe: () => ({ amps, spot, pub, mesh, geometry, material, get state() { return state; } }),
    build(_ctx, seed) {
      const rng = mulberry(hashStr(`ribbon:${seed}`));
      state = { side: rng() < 0.5 ? -1 : 1, turn: rng() * TAU, spin: 0.12 + rng() * 0.1 };
      first = true;
      placed = false;
      lastTime = null;
      if (!mesh) {
        const made = make();
        geometry = made.g;
        ampAttr = made.dyn;
        material = makeMaterial();
        mesh = new T.Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.renderOrder = 4;
        object.add(mesh);
      }
    },
    update(_ctx, frame) {
      const uu = frame.u ?? {};
      const time = Number.isFinite(uu.time) ? uu.time : 0;
      const sdt = lastTime === null ? 0 : clamp(time - lastTime, 0, 0.25);
      lastTime = time;
      const snap = first || frame.dt === 0;
      first = false;
      const lv = uu.light ?? 1;
      spotOf(frame.cam, ctx.terrain, spot);
      // the spot's height eases like the sphere's, a still takes it at once
      pub.y = snap || !placed ? spot.y : easeTo(pub.y, spot.y, 1 - Math.exp(-Math.max(0, frame.dt || 0) * 1.2));
      placed = true;
      pub.x = spot.x + state.side * SIDE;
      pub.z = spot.z;
      mesh.position.set(pub.x, pub.y - DROP, pub.z + NEAR);
      const sc = frame.scope;
      layoutAmps(sc?.traces ?? null, amps);
      const arr = ampAttr.array;
      for (let i = 0, o = 0; i < TOTAL; i++, o += 3) {
        arr[i * 6] = amps[o];
        arr[i * 6 + 1] = amps[o + 1];
        arr[i * 6 + 2] = amps[o + 2];
        arr[i * 6 + 3] = amps[o];
        arr[i * 6 + 4] = amps[o + 1];
        arr[i * 6 + 5] = amps[o + 2];
      }
      ampAttr.needsUpdate = true;
      twist.gain.value = clamp(sc?.gain ?? 1, 1, 3) * 0.8;
      twist.level.value = clamp((uu.loud ?? 0) * 0.8 + (uu.bass ?? 0) * 0.5);
      // the turn about its own length: a seeded start, then a slow spin at the Motion level
      state.turn += sdt * state.spin * lv;
      twist.phase.value = state.turn + Math.sin(time * 0.17) * 0.5 * lv;
      pub.t = frame.t ?? 0;
      pub.sdt = sdt;
    },
    record(out) {
      out.t = pub.t;
      out.sdt = pub.sdt;
      out.at.x = pub.x;
      out.at.y = pub.y;
      out.at.z = pub.z;
      out.at.size = pub.size;
      out.pos[0] = pub.x;
      out.pos[1] = pub.y;
      out.pos[2] = pub.z;
      out.hs = pub.size;
      out.form = 0;
      out.swarm = 0;
      out.kick = 0;
      out.lift = 0;
      out.px = 1;
      out.foc = 1;
    },
    dispose(_ctx) {
      if (mesh) object.remove(mesh);
      geometry?.dispose();
      material?.dispose();
      mesh = null;
      geometry = null;
      material = null;
      ampAttr = null;
    },
  };
};
