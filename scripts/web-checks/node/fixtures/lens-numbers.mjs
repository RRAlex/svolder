/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A lens of Void Garden on plain numbers: the shader's own text (tsl/lens.js `apply`, one style's branch) worked out pixel by pixel over a made-up picture
// (fixtures/tsl-numbers.mjs), with the numbers the real director gives it. Not a harness itself.
//   `await lensOn(THEME, style)`   for the theme at the address `THEME`:
//      `player({ seed, shape, bpm, level, rate, anchor, aspect, height })`   a lens held on `style` (its middle at `anchor`, else it drifts) in a picture `aspect` times as wide as
//                                      tall and `height` pixels high (0: not told): `step(dt, music)` and `run(seconds, music, each)` play it a song
//      `screen(w, h, { px, plain })`   a picture `w` by `h` (one colour all over: `plain`): `take(state, slots)` hands the director's slots over, `colour(x, y, slot)`
//                                      is a pixel with that slot's lens over the picture, `count` where and how often it read it, `hides(style, much)`
//      `net(p, { gap, to, slot })`     the picture at points `gap` pixels apart: `[x, y, colour]` each
//   `changed(a, b, by)`, `share(a, b, by)`   the points of two nets that differ by more than `by`, and their share

import { read, words } from './tsl-numbers.mjs';
import { quiet } from './stand-ins.mjs';

export const apart = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
export const changed = (a, b, by = 0.02) => a.filter((q, i) => apart(q[2], b[i][2]) > by);
export const share = (a, b, by) => changed(a, b, by).length / a.length;
export const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

const NONE = Object.freeze([]);
const S = new Proxy(words, { get: (o, key) => (key in o ? o[key] : quiet()) });
class V2 { constructor(x, y) { this.set(x, y); } set(x, y) { this.x = x; this.y = y; return this; } }
class V4 {
  constructor(x, y, z, w) { this.set(x, y, z, w); }
  set(x, y, z, w) { Object.assign(this, { x, y, z, w }); return this; }
  copy(v) { return this.set(v.x, v.y, v.z, v.w); }
  multiplyScalar(k) { return this.set(this.x * k, this.y * k, this.z * k, this.w * k); }
}
const T = new Proxy({ Vector2: V2, Vector4: V4 }, { get: (o, key) => (key in o ? o[key] : quiet()) });
const { vec2, vec3, vec4, float } = words;
const fr = (x) => x - Math.floor(x);
const h13 = (p) => {
  const a = read(p).map((x) => fr(x * 0.1031));
  const d = a[0] * (a[2] + 31.32) + a[1] * (a[1] + 31.32) + a[2] * (a[0] + 31.32);
  return float(fr((a[0] + d + a[1] + d) * (a[2] + d)));
};
const h11 = (p) => { const a = fr(read(p)[0] * 0.1031); const b = a * (a + 33.33); return float(fr(b * (b + b))); };
/** The picture under the lens: a slow run of colours. */
const under = (x, y) => [0.42 + 0.2 * Math.sin(3 * x + y), 0.4 + 0.2 * Math.cos(2 * y - x), 0.45 + 0.2 * Math.sin(2.2 * (x + y))];

const COLOURS = [{ r: 0.1, g: 0.8, b: 1 }, { r: 1, g: 0.3, b: 0.1 }, { r: 1, g: 0.9, b: 0.2 }];
const rgb = ({ r, g, b }) => vec3(r, g, b);

export async function lensOn(THEME, style) {
  const { createLens, STYLES } = await import(`${THEME}layers/lens.js`);
  const { createLens: createPass, createLensUniforms } = await import(`${THEME}tsl/lens.js`);
  const { writeForms } = await import(`${THEME}tsl/lens-forms.js`);
  const { writeMosaic } = await import(`${THEME}tsl/lens-mosaic.js`).catch(() => ({ writeMosaic() {} }));
  const { writePanes } = await import(`${THEME}tsl/lens-panes.js`).catch(() => ({ writePanes() {} }));

  function screen(w, h, { px = Math.max(0.7, h / 800), plain = null } = {}) {
    const L = createLensUniforms(T, S);
    const count = { reads: 0, at: null };
    const sceneTex = {};
    const prevTex = {};
    const bloomTex = {};
    const res = vec2(w, h);
    const at = (tex, p) => { count.reads++; const [x, y] = read(p); if (tex === sceneTex) count.at = [x, y]; return tex === sceneTex ? vec4(...(plain ?? under(x, y)), 1) : vec4(0, 0, 0, 0); };
    const lit = (tex) => (p) => at(tex, p).rgb.add(at(bloomTex, p).rgb);
    const strength = words.uniform(1);
    const pass = createPass({
      S, L, res, sceneTex, prevTex, st: { lens: strength }, px: float(px), barSeed: float(0),
      lib: { h11, h13, own: () => ({ dark: vec3(0, 0, 0), second: vec3(0, 0, 0), main: vec3(0, 0, 0), accent: vec3(0, 0, 0) }) },
      u: { time: float(0), gt: float(0), colA: rgb(COLOURS[0]), colB: rgb(COLOURS[1]), colAccent: rgb(COLOURS[2]), colBase: vec3(0, 0, 0) },
      encode: (c) => c, lum: (c) => words.dot(c, vec3(0.2126, 0.7152, 0.0722)), bayer4: () => float(0),
      at,
    });
    const reads = { now: lit(sceneTex), bare: lit(sceneTex), was: lit(prevTex) };
    /** The colour at the pixel (`x`, `y`) with slot `slot`'s lens over the picture. */
    const colour = (x, y, slot = 0) => {
      const uv = vec2((x + 0.5) / w, (y + 0.5) / h);
      const toned = vec3(...(plain ?? under((x + 0.5) / w, (y + 0.5) / h)));
      pass.apply(toned, float(1), reads, uv, slot, STYLES.indexOf(style));
      return read(toned);
    };
    /** The director's slots handed over, as the post chain's update does. */
    const take = (state, slots) => {
      [state, ...slots].forEach((o, i) => {
        if (i === 0) {
          L.shape.value = o.shape; L.r.value = o.r; L.c.value.set(o.cx, o.cy); L.rot.value = o.rot; L.ph.value = o.ph; L.pulse.value = o.pulse; L.seed.value = o.sd;
          return;
        }
        const A = L.slots;
        A.shape.array[i] = o.shape; A.r.array[i] = o.r; A.c.array[i].set(o.cx, o.cy); A.rot.array[i] = o.rot; A.ph.array[i] = o.ph; A.pulse.array[i] = o.pulse; A.seed.array[i] = o.sd;
      });
      writeForms(L.form, state, slots);
      writeMosaic(L.mosaic, state, slots, { w, h, colours: COLOURS });
      writePanes(L.mosaic, state, slots, { w, h, colours: COLOURS });
    };
    /** Whether a lens of the style `style` in slot 1, as strong as `much`, lets the chain leave out what lies under it (null: never). */
    const hides = (style, much) => { strength.value = much; const is = pass.hides(STYLES.indexOf(style)); return is === null ? null : read(is)[0] > 0; };
    return { colour, take, count, hides, w, h };
  }

  /** A lens kept on the style in the shape `shape`, and `run(seconds, more)`: a song of `bpm` with the hits `kicks` and `snares` (beats of the bar) at `energy`. */
  function player({ seed = 3, shape = 'full', bpm = 120, level = 1, rate = 60, anchor = null, aspect = 1.6, height = 0 } = {}) {
    const lens = createLens();
    lens.reset(seed);
    lens.force(style, shape, false, anchor);
    const vj = {
      level, part: 'groove', tension: 0, moment: { kind: null }, hit: { kind: null }, warp: { kind: null }, journey: { kind: null }, heard: () => null, room: null,
      fresh: (_, ranked) => ranked[0], seen() {},
    };
    const p = { lens, beat: 0, t: 0, was: -1 };
    p.step = (dt, { energy = 0.2, kicks = NONE, snares = NONE, bars = true, hits = NONE, still = false, kick = 0, sphere = null } = {}) => {
      const events = [...hits];
      p.beat += (dt * bpm) / 60;
      p.t += dt;
      const whole = Math.floor(p.beat + 1e-9);
      let bar = false;
      if (whole !== p.was && dt > 0) {
        p.was = whole;
        const at = whole % 4;
        bar = bars && at === 0;
        events.push({ type: 'beat', beat: whole });
        if (kicks.includes(at)) events.push({ type: 'kick', amp: 1 });
        if (snares.includes(at)) events.push({ type: 'snare', amp: 1 });
      }
      lens.step(dt, { section: 'build', bpm, energy, flat: 0.2, flux: energy * 0.3, bar, kick, events, vj: still ? null : vj, aspect, height, sphere });
      return bar;
    };
    p.run = (seconds, more, each = null) => {
      for (let i = 0, last = Math.round(seconds * rate); i < last; i++) { const bar = p.step(1 / rate, more); each?.(i / rate, bar); }
      return p;
    };
    return p;
  }

  /** The picture at a coarse net of points, for what changed and where. */
  function net(p, { gap = 10, to, slot = 0 }) {
    to.take(p.lens.state, p.lens.slots);
    const out = [];
    for (let y = 4; y < to.h; y += gap) for (let x = 4; x < to.w; x += gap) out.push([x, y, to.colour(x, y, slot)]);
    return out;
  }
  return { screen, player, net };
}
