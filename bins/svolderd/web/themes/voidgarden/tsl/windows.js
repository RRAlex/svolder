/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The `windows` transition (vj/state.js WARPS): the world changes at its start, the old picture is held and keeps flying, a few
// floating windows open in it onto the live new world, and the camera dives into the nearest until the new world is all there is.
//
// It is a pass of its own over the post chain's finished picture, made while the warp runs: a full-screen quad with the held
// picture (pushed forward, dimmed and greyed a little) and, in front of it, the windows: thick tumbling slabs seen by the pass's
// own camera, each one's face a view of the live world through its own offset, with a lit rim in the palette.
//
//   WINDOWS                        the timeline, in beats of the warp (`beats` long, the world changes at `switchAt` beats, window
//                                  `i` comes in on beat `i + 1`, the dive starts on beat `dive` and lasts `diveLen`) and the beat's
//                                  seconds `beatS` (from, to)
//   windowOutline(form, seed, n)   a window's outline: `n` points `[x, y]` (y up) counter-clockwise, star-shaped about the origin
//   inradiusOf(outline)            the origin's distance to the nearest edge
//   windowsPlan(seed)              the windows of one warp: `{ count, target, list: [{ form, x, y, r, z, ... }] }`, `x` a share of
//                                  the screen's half width, `y` and `r` in screen heights, farthest first (the order they come in),
//                                  the last one the nearest: the one dived into
//   windowsTimeline(age, dur, switchAt, count, out)
//                                  the warp at `age`: `{ since, push, dim, dive, punch, appear[] }`
//   windowsCamera(plan, T, aspect, k, out)
//                                  the pass's camera for the timeline `T`: `{ x, y, z, fov, roll }`, looking down -z
//   createWindows(T, S)            the pass: `{ state, ready(), warmSteps(renderer, target), before(renderer), draw(renderer, target),
//                                  dispose() }`; `state` is written by the caller
//                                  (`{ on, seed, age, dur, switchAt, switched, k, colours }`, `colours` three linear colours)
//
// y convention: the layout and the meshes have y up; `screenUV` (y down) is used for what is read from the pictures.

import { hashStr, mulberry, shuffle } from '../rng.js';
import { clamp, ease, lerp as mix, sst as smooth } from '../num.js';
import { geometryOf } from '../shapes.js';
import { createHeld } from './held.js';

export const WINDOWS = Object.freeze({
  beats: 9.5, switchAt: 0.5, dive: 8, diveLen: 1.35, beatS: Object.freeze([0.3, 0.8]), rise: 0.7,
});
export const FORMS = Object.freeze(['hexagon', 'leaf', 'shard', 'blob', 'ring', 'triangle']);
const SLOTS = 6;
const POINTS = 144;
const FOV = 50;
/** The camera's distance from the nearest window's plane, in screen heights. */
const DIST = 0.5 / Math.tan((FOV * Math.PI) / 360);
const FOV_PUNCH = 16;
const PUSH_Z = 0.16;
const THICK = 0.3;

/** A rise to 1 that goes a little past it and settles. */
const settle = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2);

/** The distance from the origin, along the angle `a`, to the line `h` away from the origin toward `phi`. */
const toPlane = (a, phi, h) => {
  const c = Math.cos(a - phi);
  return c > 1e-3 ? h / c : 10;
};
/** The distance along `a` to the far side of the circle of radius `R` centred `cy` up the y axis. */
const toCircle = (a, cy, R) => cy * Math.sin(a) + Math.sqrt(R * R - (cy * Math.cos(a)) ** 2);

export function windowOutline(form, seed, n = POINTS) {
  const rng = mulberry(hashStr(`windows:${form}:${seed}`));
  let radius;
  if (form === 'hexagon') {
    radius = (a) => {
      let r = 10;
      for (let i = 0; i < 6; i++) r = Math.min(r, toPlane(a, (i * Math.PI) / 3, 0.9));
      return r;
    };
  } else if (form === 'leaf') {
    radius = (a) => 1.12 * Math.min(toCircle(a, 0.62, 1.22), toCircle(a, -0.62, 1.22));
  } else if (form === 'blob') {
    const p = rng() * 7;
    const q = rng() * 7;
    radius = (a) => 0.88 * (1 + 0.17 * Math.sin(3 * a + p) + 0.08 * Math.sin(5 * a + q));
  } else if (form === 'triangle' || form === 'shard') {
    const count = form === 'triangle' ? 3 : 5;
    const planes = [];
    for (let i = 0; i < count; i++) {
      const jitter = form === 'shard' ? (rng() - 0.5) * 0.55 : 0;
      planes.push([((i + jitter) * 2 * Math.PI) / count, form === 'shard' ? mix(0.5, 0.85, rng()) : 0.64]);
    }
    radius = (a) => {
      let r = 1.18;
      for (const [phi, h] of planes) r = Math.min(r, toPlane(a, phi, h));
      return r;
    };
  } else {
    radius = () => 0.92;
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    const r = radius(a);
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}

export function inradiusOf(outline) {
  let best = Infinity;
  for (let i = 0; i < outline.length; i++) {
    const [ax, ay] = outline[i];
    const [bx, by] = outline[(i + 1) % outline.length];
    const dx = bx - ax;
    const dy = by - ay;
    const t = clamp(-(ax * dx + ay * dy) / Math.max(dx * dx + dy * dy, 1e-12));
    best = Math.min(best, Math.hypot(ax + dx * t, ay + dy * t));
  }
  return best;
}

export function windowsPlan(seed) {
  const rng = mulberry(hashStr(`windows:plan:${seed}`));
  const count = 3 + Math.floor(rng() * 4);
  const forms = shuffle([...FORMS], rng);
  const colourFrom = Math.floor(rng() * 3);
  // where they go, in the units of a 16:9 screen: the nearest first (a side of the screen), then each other one the
  // candidate with the most room left
  const HALF = 0.889;
  const placed = [{
    x: (rng() < 0.5 ? -1 : 1) * mix(0.18, 0.42, rng()), y: (rng() - 0.5) * 0.2, r: mix(0.22, 0.26, rng()),
  }];
  for (let i = 1; i < count; i++) {
    const r = mix(0.13, 0.2, rng());
    let best = null;
    let room = -Infinity;
    for (let c = 0; c < 40; c++) {
      const x = (rng() * 2 - 1) * (1 - (r * 0.9) / HALF);
      const y = (rng() * 2 - 1) * (0.5 - r * 0.85);
      let free = Infinity;
      for (const o of placed) free = Math.min(free, Math.hypot((x - o.x) * HALF, y - o.y) - (r + o.r));
      if (free > room) {
        room = free;
        best = { x, y, r };
      }
    }
    placed.push(best);
  }
  // depths: the nearest at 0, the others spread behind it, the smaller ones the farther
  const others = placed.slice(1).sort((a, b) => a.r - b.r);
  // what each looks out at: parts of the world far apart from one another, dealt to them in a seeded order; the nearest looks
  // down the middle, where the dive ends up
  const views = shuffle([0.2, 0.34, 0.66, 0.8, 0.27, 0.73].slice(0, count - 1), rng);
  const list = [...others, placed[0]].map((p, i) => {
    const near = i === count - 1;
    const form = forms[i];
    const spin = rng() * 2 * Math.PI;
    return {
      ...p,
      form,
      z: near ? 0 : mix(-0.85, -0.12, (i + rng() * 0.6) / count),
      spin,
      spinRate: (rng() < 0.5 ? -1 : 1) * mix(0.08, 0.28, rng()),
      tiltAxis: rng() * Math.PI,
      tiltAmp: mix(0.45, 0.8, rng()),
      tiltRate: mix(0.7, 1.4, rng()),
      tiltPhase: rng() * 2 * Math.PI,
      // the view through it: how much of the world it takes in, and which part
      q: near ? mix(1.25, 1.4, rng()) : mix(1.05, 1.4, rng()),
      fx: near ? 0.5 + (rng() - 0.5) * 0.08 : views[i],
      fy: near ? 0.5 : mix(0.46, 0.62, rng()),
      colour: (colourFrom + i) % 3,
      seed: Math.floor(rng() * 1e6),
    };
  });
  // the dive banks one way and levels out again
  const roll = (rng() < 0.5 ? -1 : 1) * mix(0.1, 0.42, rng());
  return { count, target: count - 1, list, roll };
}

export function windowsTimeline(age, dur, switchAt, count, out = { appear: [] }) {
  const beat = dur / WINDOWS.beats;
  const since = Math.max(0, age - switchAt);
  const p = clamp((age - WINDOWS.dive * beat) / (WINDOWS.diveLen * beat));
  out.beat = beat;
  out.since = since;
  out.push = smooth(switchAt, dur, age);
  out.dim = smooth(0, beat, since);
  out.dive = ease(p);
  out.punch = Math.sin(Math.PI * p);
  for (let i = 0; i < count; i++) out.appear[i] = settle((age - (i + 1) * beat) / (WINDOWS.rise * beat));
  return out;
}

/** The window `w` at the time `t` into the warp: its centre and size in the pass's world (screen heights at the nearest plane),
 * for a picture `aspect` wide. A narrow picture makes the windows smaller. */
function placeOf(w, aspect, t, out) {
  const back = (DIST - w.z) / DIST;
  out.x = w.x * (aspect / 2) * back + 0.012 * Math.sin(t * 0.9 + w.tiltPhase);
  out.y = w.y * back + 0.012 * Math.cos(t * 0.7 + w.spin);
  out.z = w.z;
  out.r = w.r * Math.min(1, 0.35 + aspect * 0.45) * back;
  return out;
}

export function windowsCamera(plan, T, aspect, k, out = {}) {
  const w = plan.list[plan.target];
  const at = placeOf(w, aspect, T.since, {});
  const inr = w.inradius ?? (w.inradius = inradiusOf(windowOutline(w.form, w.seed)));
  // the distance at which the window's face covers the whole picture, past its rim
  const cover = Math.hypot(aspect / 2, 0.5) * 1.3;
  const end = (at.r * inr * DIST) / cover;
  const z0 = DIST - PUSH_Z * k * T.push;
  const from = z0 - at.z;
  const dist = from * (end / from) ** T.dive;
  const u = (1 - dist / from) / (1 - end / from);
  out.x = at.x * u;
  out.y = at.y * u;
  out.z = at.z + dist;
  out.fov = FOV + FOV_PUNCH * k * T.punch;
  out.roll = plan.roll * k * T.punch;
  return out;
}

/** A window's three meshes' geometry (the face, its side walls, the glow round it), sized once and refilled a warp. */
function ringsOf(T, verts, index) {
  return geometryOf(T, { position: new Float32Array(verts * 3), aEdge: new Float32Array(verts), aNorm: [new Float32Array(verts * 2), 2] }, index);
}

/** The face's rings, as shares of the outline, and the glow's. */
const RINGS = [1, 0.95, 0.9, 0.82, 0.68, 0.45];
const GLOW = [1, 1.07, 1.16, 1.3, 1.45];

function ringsIndex(n, rings, outward) {
  const index = [];
  for (let l = 0; l < rings - 1; l++) {
    for (let i = 0; i < n; i++) {
      const a = l * n + i;
      const b = l * n + ((i + 1) % n);
      const c = a + n;
      const d = b + n;
      if (outward) index.push(a, c, d, a, d, b);
      else index.push(a, b, d, a, d, c);
    }
  }
  return index;
}

function fill(geometry, outline, scales, z, edgeOf) {
  const n = outline.length;
  const pos = geometry.attributes.position.array;
  const edge = geometry.attributes.aEdge.array;
  const norm = geometry.attributes.aNorm.array;
  for (let l = 0; l < scales.length; l++) {
    for (let i = 0; i < n; i++) {
      const v = l * n + i;
      const [x, y] = outline[i];
      const prev = outline[(i + n - 1) % n];
      const next = outline[(i + 1) % n];
      const len = Math.hypot(next[0] - prev[0], next[1] - prev[1]) || 1;
      pos.set([x * scales[l], y * scales[l], z ? z[l] : 0], v * 3);
      edge[v] = edgeOf(l);
      norm.set([(next[1] - prev[1]) / len, -(next[0] - prev[0]) / len], v * 2);
    }
  }
}

export function createWindows(T, S) {
  const {
    vec2, vec3, vec4, float, mix: mx, abs, mod, max, smoothstep, clamp: cl, screenUV, texture, attribute, pow,
  } = S;
  const state = {
    on: false, seed: 0, age: 0, dur: 1, switchAt: 0, switched: false, k: 1, colours: null,
  };
  const target = () => new T.RenderTarget(1, 1, { depthBuffer: false });
  const live = target();
  const old = target();
  const U = {
    push: S.uniform(0), blur: S.uniform(0), dim: S.uniform(0), centre: S.uniform(new T.Vector2(0.5, 0.5)),
    drift: S.uniform(new T.Vector2()), aspect: S.uniform(1.6), still: S.uniform(0),
  };
  /** A uniform each mesh gives its own value of (`userData[name]`). */
  const own = (name, value) => S.uniform(value).onObjectUpdate(({ object }) => object.userData[name]);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(FOV, 1.6, 0.005, 20);
  const slots = [];
  const made = [];
  let copy = null;
  let keep = null;
  let show = null;
  let built = false;
  let warm = false;
  const kept = createHeld(live, old, (renderer) => draw(renderer, keep, old));
  let planned = null;
  let plan = null;
  const time = { appear: [] };
  const cam = {};
  const at = {};
  const q = new T.Quaternion();
  const qSpin = new T.Quaternion();
  const axis = new T.Vector3();
  const projected = new T.Vector3();

  const quadOf = (from) => {
    const material = new T.NodeMaterial();
    material.fragmentNode = texture(from.texture, screenUV).level(0);
    made.push(material);
    return new T.QuadMesh(material);
  };
  const materialOf = (fragment) => {
    const material = new T.NodeMaterial();
    material.fragmentNode = fragment;
    material.depthTest = false;
    material.depthWrite = false;
    material.transparent = true;
    material.side = T.FrontSide;
    made.push(material);
    return material;
  };

  const build = (picture) => {
    if (built) return;
    built = true;
    copy = quadOf(picture);
    keep = quadOf(live);
    show = quadOf(old);
    const oldTex = texture(old.texture);
    const liveTex = texture(live.texture);

    // the held picture: flown into (the edges rush out faster than the middle), streaked a little along the way, dimmed and greyed
    const back = materialOf(S.Fn(() => {
      const d = screenUV.sub(U.centre).mul(vec2(U.aspect, 1));
      const r2 = d.dot(d);
      const zoom = U.push.mul(r2.mul(0.5).add(0.75)).add(1);
      const uv = U.centre.add(screenUV.sub(U.centre).div(zoom)).add(U.drift);
      const sum = vec3(0).toVar();
      for (let i = 0; i < 5; i++) {
        const p = uv.sub(uv.sub(U.centre).mul(U.blur.mul(i / 4)));
        sum.addAssign(oldTex.sample(cl(p, 0, 1)).level(0).rgb);
      }
      const now = liveTex.sample(screenUV).level(0).rgb;
      const c = mx(sum.div(5), now, U.still);
      const grey = c.dot(vec3(0.2126, 0.7152, 0.0722));
      return vec4(mx(c, vec3(grey), U.dim.mul(0.45)).mul(float(1).sub(U.dim.mul(0.48))), 1);
    })());
    back.vertexNode = vec4(S.positionGeometry.xy.mul(2), 0, 1);
    const bg = new T.Mesh(new T.PlaneGeometry(1, 1), back);
    bg.frustumCulled = false;
    bg.renderOrder = -1;
    scene.add(bg);

    const colour = own('colour', new T.Color());
    const cen = own('cen', new T.Vector2());
    const view = own('view', new T.Vector4(1, 0.5, 0.5, 0));
    const turn = own('turn', new T.Vector2(1, 0));
    const look = own('look', new T.Vector4(0, 1, 0, 0));
    const edge = attribute('aEdge', 'float');
    const n2 = attribute('aNorm', 'vec2');
    // the outline's normal turned with the window's spin
    const normal = vec2(n2.x.mul(turn.x).sub(n2.y.mul(turn.y)), n2.x.mul(turn.y).add(n2.y.mul(turn.x)));
    // look: x the rim's strength (gone as the window fills the picture), y the dim of a far one, z the flash of its arrival,
    // w whether it has the second ring
    const vn = normal.toVarying('vWinNorm');

    const face = materialOf(S.Fn(() => {
      const bevel = pow(max(float(1).sub(edge.div(0.18)), 0), float(2)).mul(look.x);
      // a little refraction at the rim: the view bends inward along the outline's normal
      const bend = vec2(vn.x.div(U.aspect), vn.y.negate()).mul(bevel.mul(-0.05));
      // the view through the window: its own part of the world, mirrored at the world's edges
      const uv = view.yz.add(screenUV.sub(cen).mul(view.x)).add(bend);
      const inside = float(1).sub(abs(float(1).sub(mod(uv, vec2(2)))));
      const c = liveTex.sample(inside).level(0).rgb.mul(float(1).sub(look.y)).toVar();
      // the wall's shadow on the far side of the opening, the glow and the lit line of the rim: mixes, never added light
      const lit = vn.dot(vec2(-0.6, 0.8)).mul(0.5).add(0.5);
      c.mulAssign(float(1).sub(bevel.mul(float(1).sub(lit)).mul(0.6)));
      c.assign(mx(c, colour, bevel.mul(lit.mul(0.5).add(0.25)).add(look.z.mul(0.55)).clamp(0, 0.85)));
      const line = float(1).sub(smoothstep(0.025, 0.05, edge)).mul(look.x);
      c.assign(mx(c, mx(colour, vec3(1), lit.mul(0.35)), line));
      return vec4(c, 1);
    })());

    const wall = materialOf(S.Fn(() => {
      const lit = vn.dot(vec2(-0.6, 0.8)).mul(0.5).add(0.5);
      const c = colour.mul(lit.mul(0.6).add(0.14)).mul(float(1).sub(edge.mul(0.55)));
      // the front and the back edges are lit
      const rims = max(float(1).sub(smoothstep(0, 0.14, edge)), smoothstep(0.86, 1, edge).mul(0.55));
      return vec4(mx(c, colour, rims).mul(float(1).sub(look.y)), 1);
    })());

    const glow = materialOf(S.Fn(() => {
      const fade = pow(max(float(1).sub(edge), 0), float(2)).mul(0.5);
      const ring = float(1).sub(smoothstep(0.03, 0.09, abs(edge.sub(0.66)))).mul(look.w);
      const a = max(fade, ring.mul(0.95)).mul(look.z.mul(0.8).add(1)).mul(look.x).clamp(0, 0.95);
      return vec4(colour.mul(float(1).sub(look.y)), a);
    })());

    const faceIndex = ringsIndex(POINTS, RINGS.length, false);
    const centre = RINGS.length * POINTS;
    for (let i = 0; i < POINTS; i++) faceIndex.push((RINGS.length - 1) * POINTS + i, (RINGS.length - 1) * POINTS + ((i + 1) % POINTS), centre);
    const shapes = [
      [glow, () => ringsOf(T, GLOW.length * POINTS, ringsIndex(POINTS, GLOW.length, true))],
      [wall, () => ringsOf(T, 2 * POINTS, ringsIndex(POINTS, 2, true))],
      [face, () => ringsOf(T, centre + 1, faceIndex)],
    ];
    for (let s = 0; s < SLOTS; s++) {
      const data = {
        colour: new T.Color(), cen: new T.Vector2(), view: new T.Vector4(1, 0.5, 0.5, 0), turn: new T.Vector2(1, 0),
        look: new T.Vector4(0, 0, 0, 0),
      };
      const meshes = shapes.map(([material, geometry]) => {
        const mesh = new T.Mesh(geometry(), material);
        mesh.userData = data;
        mesh.frustumCulled = false;
        scene.add(mesh);
        return mesh;
      });
      const g = meshes[2].geometry;
      g.attributes.aEdge.array[centre] = 1;
      slots.push({ data, meshes });
    }
  };

  /** The geometry of this warp's windows. */
  const shape = () => {
    if (planned === state.seed) return;
    planned = state.seed;
    plan = windowsPlan(state.seed);
    for (let i = 0; i < plan.count; i++) {
      const w = plan.list[i];
      const [glowMesh, wallMesh, faceMesh] = slots[i].meshes;
      const outline = windowOutline(w.form, w.seed);
      fill(glowMesh.geometry, outline, GLOW, null, (l) => (GLOW[l] - 1) / (GLOW[GLOW.length - 1] - 1));
      fill(wallMesh.geometry, outline, [1, 1], [0, -THICK], (l) => l);
      fill(faceMesh.geometry, outline, RINGS, null, (l) => 1 - RINGS[l]);
      faceMesh.geometry.attributes.aEdge.array[RINGS.length * POINTS] = 1;
      for (const mesh of slots[i].meshes) {
        for (const a of Object.values(mesh.geometry.attributes)) a.needsUpdate = true;
      }
    }
  };

  const update = (picture) => {
    shape();
    const aspect = picture.width / Math.max(1, picture.height);
    const Tm = windowsTimeline(state.age, state.dur, state.switchAt, plan.count, time);
    windowsCamera(plan, Tm, aspect, state.k, cam);
    camera.position.set(cam.x, cam.y, cam.z);
    camera.fov = cam.fov;
    camera.aspect = aspect;
    camera.rotation.z = cam.roll;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const m = Tm.dive;
    // the rims beat with the music's beat, on top of each window's arrival
    const pulse = state.age > state.switchAt ? Math.exp(-((state.age / Tm.beat) % 1) * 5) : 0;
    // the held picture: it rushes toward where the camera is bound
    placeOf(plan.list[plan.target], aspect, Tm.since, at);
    U.aspect.value = aspect;
    U.centre.value.set(0.5 + (at.x / aspect) * 0.6, 0.5 - at.y * 0.6);
    const flying = state.switched && kept.on;
    U.push.value = flying ? state.k * (0.16 * Tm.push + 0.5 * m) : 0;
    U.blur.value = flying ? state.k * (0.012 * Tm.push + 0.07 * Tm.punch) : 0;
    U.dim.value = flying ? Tm.dim : 0;
    U.drift.value.set(
      flying ? 0.012 * state.k * Math.sin(Tm.since * 0.8) * Tm.dim : 0,
      flying ? 0.008 * state.k * Math.sin(Tm.since * 1.3) * Tm.dim : 0,
    );
    // with no picture held (a gap over the switch) the backdrop is the live picture
    U.still.value = flying ? 0 : 1;
    for (let i = 0; i < SLOTS; i++) {
      const slot = slots[i];
      const w = i < plan.count ? plan.list[i] : null;
      const size = w && state.switched ? Tm.appear[i] : 0;
      const near = w && i === plan.target;
      for (const mesh of slot.meshes) mesh.visible = size > 0 && (near || m < 0.999);
      if (!(size > 0)) continue;
      placeOf(w, aspect, Tm.since, at);
      const t = Tm.since;
      const face = near ? 1 - m : 1;
      const tilt = w.tiltAmp * Math.sin(w.tiltPhase + w.tiltRate * t) * face;
      const spin = w.spin + w.spinRate * t + (1 - clamp(size)) * 1.6;
      axis.set(Math.cos(w.tiltAxis), Math.sin(w.tiltAxis), 0);
      q.setFromAxisAngle(axis, tilt);
      axis.set(0, 0, 1);
      q.multiply(qSpin.setFromAxisAngle(axis, spin));
      const data = slot.data;
      data.colour.copy(state.colours[w.colour]).convertLinearToSRGB();
      data.turn.set(Math.cos(spin), Math.sin(spin));
      const grow = near ? m : 0;
      projected.set(at.x, at.y, at.z).project(camera);
      data.cen.set(0.5 + projected.x / 2, 0.5 - projected.y / 2);
      data.cen.x = mix(data.cen.x, 0.5, grow);
      data.cen.y = mix(data.cen.y, 0.5, grow);
      data.view.set(mix(w.q, 1 / (1 + 0.12 * state.k * Tm.punch), grow), mix(w.fx, 0.5, grow), mix(w.fy, 0.5, grow), 0);
      const flash = 1 - smooth(0, 1.1 * Tm.beat, state.age - (i + 1) * Tm.beat);
      data.look.set(
        near ? 1 - smooth(0.6, 0.93, m) : 1,
        near ? 0 : -w.z * 0.3,
        Math.max(flash, 0.35 * pulse) * (near ? 1 - m : 1),
        w.form === 'ring' ? 1 : 0,
      );
      slot.meshes.forEach((mesh, layer) => {
        mesh.position.set(at.x, at.y, at.z);
        mesh.quaternion.copy(q);
        mesh.scale.setScalar(at.r * size);
        mesh.renderOrder = i * 3 + layer;
      });
    }
  };

  const draw = (renderer, quad, to) => {
    renderer.setRenderTarget(to);
    quad.render(renderer);
  };

  return {
    state,
    ready: () => warm,
    /** The draws that compile the pass's materials, one a function: each run under a compile's renderer. */
    warmSteps(renderer, picture) {
      build(picture);
      return [
        () => draw(renderer, copy, live), () => draw(renderer, keep, old), () => draw(renderer, show, picture),
        () => { renderer.setRenderTarget(picture); renderer.render(scene, camera); },
      ];
    },
    warmed() { warm = true; },
    /** Before the chain draws over the last picture: at the switch, hold it. */
    before(renderer) {
      kept.before(renderer, state.on && state.switched);
    },
    /** After the chain drew its picture into `picture`: the backdrop and the windows over it. Until the pass is compiled the
     * picture stands (the held one once the world has changed). */
    draw(renderer, picture) {
      kept.fresh = state.on;
      if (!kept.fresh) return;
      build(picture);
      if (live.width !== picture.width || live.height !== picture.height) live.setSize(picture.width, picture.height);
      draw(renderer, copy, live);
      if (!warm) {
        if (state.switched && kept.on) draw(renderer, show, picture);
      } else {
        update(picture);
        renderer.setRenderTarget(picture);
        renderer.render(scene, camera);
      }
      renderer.setRenderTarget(null);
    },
    dispose() {
      for (const material of made) material.dispose();
      for (const slot of slots) for (const mesh of slot.meshes) mesh.geometry.dispose();
      scene.children[0]?.geometry.dispose();
      live.dispose();
      old.dispose();
    },
  };
}
