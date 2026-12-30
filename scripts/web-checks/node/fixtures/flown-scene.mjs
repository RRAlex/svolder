/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the two flown scenes of the node checks share (kind-scene.mjs, land-scene.mjs): the made-up 124 bpm track, the page's own stage without a page, the flight along it,
// and the picture by the software renderer of soft-gl.mjs in place of the GPU.
//
//   trackAt(t, dt)       the track at `t`: `{ events, features, director }`, and the parts of its beat `{ kick, snare, hat, note, halves }` (`halves`: a half beat has begun)
//   loudAt(track, x, i, { step, narrow, tall })   the spectrum at `x` of 1, band `i`: how fast the hiss changes from band to band, how narrow and tall the voice's peak is
//   stageOf(search)      the modules and the bare stage: `{ load, T, S, lib, ctx, worlds(), createRig, hexesOf }`; `search` are the address's debug words (read once a run)
//   flierOf(scene, { seam, musicAt, live, hero, quiet, after })   -> `fly(seconds, options)`: the rig's steps, the frame and the world's update, `each(rig, t, frame)` after each
//   painterOf(ctx, blockOf)   -> `draw(width, height)`: display-referred bytes, `{ gl, stats, bad, ms, rgb8 }`
//   sameAhead(scene, word, { from, seed, forget, mine })   the place `word` made ahead of a visit and the one built where it is shown are the same picture, on the
//                        meshes the compile saw, every material among what it saw drawn; `from` is the world before it, `mine()` its meshes, `forget()` clears what the page keeps from visit to visit
//   distance(p, a, b, c)   from the point `p` to the triangle; `sub` and `dot` of two vectors

import assert from 'node:assert/strict';
import { createSoftGl } from './soft-gl.mjs';

const VG = new URL('../../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const BPM = 124;
const frac = (x) => x - Math.floor(x);
const rnd = (k) => frac(Math.sin(k * 127.1 + 3.7) * 43758.5453);

export function trackAt(t, dt) {
  const beat = (t * BPM) / 60;
  const prev = ((t - dt) * BPM) / 60;
  const events = [];
  const n = Math.floor(beat);
  if (Math.floor(prev) !== n) {
    events.push({ type: 'beat', beat: n, bpm: BPM }, { type: 'kick', amp: 1 });
    if (n % 2 === 1) events.push({ type: 'snare', amp: 0.8 });
  }
  const kick = Math.exp(-frac(beat) * 5);
  const hat = Math.exp(-frac(beat * 2) * 8);
  const snare = n % 2 === 1 ? kick : 0;
  return {
    events, kick, hat, snare, note: Math.floor(beat * 2), halves: Math.floor(prev * 2) !== Math.floor(beat * 2),
    features: {
      bass: 0.25 + 0.7 * kick, mid: 0.4 + 0.35 * snare, high: 0.2 + 0.6 * hat, l: 0.4 + 0.3 * kick, r: 0.4 + 0.3 * kick, width: 0.6,
      loud: 0.65, flux: snare, cent: 0.45, flat: 0.2,
    },
    director: { beat, bpm: BPM, section: 'build', groove: { energy: 0.7, bar: frac(beat / 4), kick, snare, hat } },
  };
}

export const loudAt = ({ kick, snare, hat, note }, x, i, { step, narrow, tall }) => Math.exp(-x * 9) * (0.25 + 0.75 * kick)
  + (0.2 + 0.25 * rnd(i * step + note)) * (1 - x * 0.6) * 0.7 + Math.max(0, 1 - Math.abs(x - 0.2 - 0.5 * rnd(note + 9)) * narrow) * tall
  + hat * x * 0.6 + 0.3 * snare * Math.exp(-(((x - 0.45) * 5) ** 2));

export async function stageOf(search) {
  globalThis.location = { search };
  const load = (path) => import(`${VG}${path}`);
  const T = await load('vendor/three.webgpu.js');
  const S = await load('vendor/three.tsl.js');
  const { createLib } = await load('tsl/lib.js');
  const { shading } = await load('layers/sky.js');
  const { createWorldRuntime } = await load('worlds/index.js');
  const { createRig } = await load('motion.js');
  const { hexesOf } = await load('palette.js');
  const lib = createLib(T, S, 'webgl2');
  const ctx = {
    T, S, lib, u: lib.uniformBlock(), caps: { tier: 'webgl2' }, gpu: { tier: 'webgl2' }, scene: new T.Scene(), camera: new T.PerspectiveCamera(55, 16 / 9, 0.05, 400), audio: lib.audio(),
  };
  ctx.camera.layers.enable(1);
  shading(ctx);
  return { load, T, S, lib, ctx, worlds: () => createWorldRuntime(ctx), createRig, hexesOf };
}

/** The camera where the rig's pose has it. */
function aim(camera, cam) {
  camera.position.set(cam.x, cam.y, cam.z);
  camera.up.set(0, 1, 0);
  camera.lookAt(cam.lookX, cam.lookY, cam.lookZ);
  camera.rotateZ(cam.roll);
  camera.fov = Math.min(cam.fov, 120);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

/** `fly` of `scene` (`{ ctx, lib, worlds, rig, hexes, seed, t, frame }`). `silent`: no sound, `light`: the Motion level, 0 at Still, `update: false`: the world stands. */
export const flierOf = (scene, { seam, musicAt, live, hero, quiet, after = null }) => (seconds, { silent = false, section = 'build', each = null, dt = 1 / 30, light = 1, update = true } = {}) => {
  const { ctx, lib } = scene;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    scene.t += dt;
    const m = musicAt(scene.t, dt);
    const director = { ...m.director, section };
    const events = silent ? [] : m.events;
    const { u, cam } = scene.rig.step(dt, {
      motion: 'full', aspect: 16 / 9, terrain: seam, features: silent ? quiet : m.features, cues: { volume: 0.5 }, director, events,
    });
    const frame = {
      cam, u: { ...u, light }, dt, events, director, section, cues: {}, budget: { wfx: true }, live: live(m, silent), palette: scene.hexes, seed: scene.seed, t: scene.t,
    };
    scene.frame = frame;
    aim(ctx.camera, cam);
    lib.setUniforms(ctx.u, { ...frame.u, colRate: 1 }, scene.hexes, '');
    ctx.hero = { pos: hero(cam), hs: 2 };
    if (update) scene.worlds.update({ ...frame, camera: ctx.camera, caps: ctx.caps });
    after?.(frame);
    each?.(scene.rig, scene.t, frame);
  }
  return scene;
};

export const painterOf = (ctx, blockOf) => (width, height) => {
  const gl = createSoftGl({ T: ctx.T, S: ctx.S, width, height });
  ctx.camera.aspect = width / height;
  const began = performance.now();
  const stats = gl.draw(ctx.scene, ctx.camera);
  return { gl, stats, bad: gl.bad, ms: performance.now() - began, rgb8: develop(gl.rgb, width, height, blockOf(width)) };
};

/** The scene's linear light as the post chain shows it: the bloom of what is over 0.9, the tone curve, the S-curve. The bloom is worked out on blocks of `q` pixels. */
function develop(rgb, w, h, q) {
  const bw = Math.ceil(w / q);
  const bh = Math.ceil(h / q);
  let b = new Float32Array(bw * bh * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const l = Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
      if (l <= 0.9) continue;
      const k = Math.min((l - 0.9) / l, 1) / (q * q);
      const j = (Math.floor(y / q) * bw + Math.floor(x / q)) * 3;
      for (let c = 0; c < 3; c++) b[j + c] += Math.min(rgb[i + c], 8) * k;
    }
  }
  const G = [0.2, 0.17, 0.12, 0.07, 0.03, 0.01];
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 0], [0, 1]]) {
    const o = new Float32Array(b.length);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        for (let k = -5; k <= 5; k++) {
          const xx = Math.min(bw - 1, Math.max(0, x + dx * k));
          const yy = Math.min(bh - 1, Math.max(0, y + dy * k));
          for (let c = 0; c < 3; c++) o[(y * bw + x) * 3 + c] += b[(yy * bw + xx) * 3 + c] * G[Math.abs(k)];
        }
      }
    }
    b = o;
  }
  const out = new Uint8Array(w * h * 3);
  const aces = (x) => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const j = (Math.min(bh - 1, Math.floor(y / q)) * bw + Math.min(bw - 1, Math.floor(x / q))) * 3;
      const t = [0, 1, 2].map((c) => aces(Math.max(0, rgb[i + c] + b[j + c] * 0.7)));
      const l = 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
      const s = Math.min(1, Math.max(0, (l - 0.55) / 0.45));
      const roll = s * s * (3 - 2 * s) * 0.35;
      for (let c = 0; c < 3; c++) {
        const e = (t[c] + (l - t[c]) * roll) ** 0.4545;
        out[i + c] = Math.round(255 * (e + (e * e * (3 - 2 * e) - e) * 0.3));
      }
    }
  }
  return out;
}

export async function sameAhead(scene, word, { from, seed, forget, mine }) {
  const { ctx } = scene;
  const { SCENE_MAX } = await import(`${VG}tsl/post.js`);
  const { loadPlaces } = await import(`${VG}proto/places.js`);
  await loadPlaces();
  const compiled = new Set();
  const ready = new Set(); // (a compile passes over what is hidden)
  ctx.gpu.compile = (stage) => {
    stage.traverse((o) => compiled.add(o));
    stage.traverseVisible((o) => ready.add(o.material));
    return Promise.resolve();
  };
  const shown = (ahead) => {
    scene.force = null;
    forget();
    scene.build(5, from);
    scene.fly(0.5);
    if (ahead) {
      const events = ['kick', 'snare', 'hat'].map((type) => ({ type, amp: 1 }));
      scene.worlds.prepare(word, seed, { ...scene.frame, events, camera: ctx.camera, caps: ctx.caps });
    }
    scene.build(seed, word);
    const own = mine();
    assert.ok(own.length > 0 && own.every((o) => compiled.has(o) === ahead), `${word}: ${ahead ? 'the meshes made ahead are shown' : 'built where it is shown'}`);
    if (ahead) for (const o of own) assert.ok(ready.has(o.material), `${word}: ${o.material.name} is compiled ahead`);
    scene.fly(3);
    return scene.draw(64, 36);
  };
  const cold = shown(false);
  const taken = shown(true);
  assert.ok(taken.rgb8.every((v, i) => v === cold.rgb8[i]), `${word}: made ahead it is the same picture`);
  assert.ok(taken.gl.rgb.every((v) => v >= 0 && v <= SCENE_MAX), `${word}: every pixel is 0 to ${SCENE_MAX}: ${Math.min(...taken.gl.rgb)} to ${Math.max(...taken.gl.rgb)}`);
}

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** From the point `p` to the triangle `a`, `b`, `c`. */
export function distance(p, a, b, c) {
  const to = (q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const edge = (u, v) => {
    const d = sub(v, u);
    const k = Math.min(1, Math.max(0, dot(sub(p, u), d) / (dot(d, d) || 1)));
    return to([u[0] + d[0] * k, u[1] + d[1] * k, u[2] + d[2] * k]);
  };
  const ab = sub(b, a); const ac = sub(c, a); const ap = sub(p, a);
  const d00 = dot(ab, ab); const d01 = dot(ab, ac); const d11 = dot(ac, ac); const d20 = dot(ap, ab); const d21 = dot(ap, ac);
  const den = d00 * d11 - d01 * d01;
  if (den > 1e-12) {
    const v = (d11 * d20 - d01 * d21) / den; const w = (d00 * d21 - d01 * d20) / den;
    if (v >= 0 && w >= 0 && v + w <= 1) return to([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]);
  }
  return Math.min(edge(a, b), edge(b, c), edge(c, a));
}
