/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The shading functions the layers share, written in TSL: the hashes and value noise, the frost,
// the heat haze, the sprite's falloff and its circle of
// confusion; the palette's colours; the scene's uniform block; the audio buffers; and
// the one way to read a buffer at another element's index. The module imports only the pure harmonyFor (palette.js): it is
// handed the two vendored namespaces (`T` three.webgpu.js, `S` three.tsl.js) by whoever loaded them
// (gpu.js), so evaluating it touches no GPU and the other themes load none of it.
//
//   createLib(T, S, tier)   `tier` 'webgpu' or 'webgl2' (gpu.js): where the audio lives
//                     -> { colour, uniformBlock, setUniforms, cpuBuffer, computeBuffer,
//                          upload, audio,
//                          neighbours, h11, h13, vn, frost, haze, spr, finish, dimSky, dimLand,
//                          psz, coc, BANDS, SPECTRUM }

import { harmonyFor } from '../palette.js';

/** The bands of one side of the analysis and the spectrum's log bins. */
export const BANDS = 240;
export const SPECTRUM = 64;

/** The rig's numbers the layers read as uniforms (motion.js `u`). */
const NUMBERS = [
  'time', 'gt', 'bass', 'mid', 'high', 'l', 'r', 'width', 'loud', 'flux', 'cent', 'flat', 'peak',
  'shock', 'morph', 'frost', 'haze', 'cross', 'grain', 'static', 'tear', 'tearY', 'fade',
  'calm', 'volume',
];

/**
 * `base` with its hue turned by `turns` (whole turns change nothing), written into `out` (a three
 * Color; `hsl` is a scratch `{ h, s, l }`). No turn, or whole ones, copies `base` exactly. Nothing is allocated.
 */
export function turnColour(out, base, turns, space, hsl) {
  if (Math.abs(turns - Math.round(turns)) < 1e-6) return out.copy(base);
  base.getHSL(hsl, space);
  const h = hsl.h + turns;
  return out.setHSL(h - Math.floor(h), hsl.s, hsl.l, space);
}

export function createLib(T, S, tier = 'webgpu') {
  const {
    float, vec3, vec4, fract, floor, dot, mix, step, max, min, abs, exp, clamp,
    uniform, instancedArray, screenCoordinate, uv,
  } = S;

  /**
   * A colour from a hex string, the way the scene's colours are all made: through three's colour
   * management (`new Color(hex)`), so the output reads as the hex did. Never `hex / 255` raw
   * floats: those read 73/255 too bright under the default output.
   */
  const colour = (hex) => S.color(new T.Color(hex));

  /** The scene's uniforms: one per number of the rig and the two palette colours. */
  function uniformBlock() {
    const u = {};
    for (const k of NUMBERS) u[k] = uniform(k === 'fade' ? 1 : 0);
    u.colA = uniform(new T.Color('#7fe0ff'));
    u.colB = uniform(new T.Color('#ff7a4d'));
    // the cover's pair, eased; colA and colB are these turned by `palShift` (the light rig's palette
    // cue, written by the sky layer: whole hue turns, 0 at rest)
    u.baseA = new T.Color('#7fe0ff');
    u.baseB = new T.Color('#ff7a4d');
    // the accent (the 10 %) and the very dark base (the 60 %), the same way: colAccent and colBase are these turned
    u.colAccent = uniform(new T.Color('#ff7a4d'));
    u.colBase = uniform(new T.Color('#0b1a1f'));
    u.baseAccent = new T.Color('#ff7a4d');
    u.baseBase = new T.Color('#0b1a1f');
    u.palShift = 0;
    // the eclipse's dimming, 0 to 1 (0 at rest): the sky's light goes down and the land's goes cool (`dimSky`, `dimLand`)
    u.dim = uniform(0);
    return u;
  }

  const target = new T.Color();
  const hsl = { h: 0, s: 0, l: 0 };

  /** Move the block to the rig's numbers (`rig.u`), ease the cover's pair toward the palette's hexes by
   * `rig.u.colRate`, and turn it by the palette cue into the colours every layer reads. `palette` is the five hexes of
   * palette.js (`HEX`: lit base, secondary, accent, very dark base, split secondary; a shorter one leaves the roles it
   * lacks on the first two); `harmony` is the section the music is in: a drop takes the split secondary for `colB`.
   * Writes `colA` (the base's hue, lit), `colB` (the secondary), `colAccent`, `colBase`. */
  function setUniforms(u, rig, palette = null, harmony = '') {
    for (const k of NUMBERS) if (Number.isFinite(rig[k])) u[k].value = rig[k];
    if (palette) {
      const k = rig.colRate ?? 1;
      u.baseA.lerp(target.set(palette[0]), k);
      u.baseB.lerp(target.set(harmonyFor(harmony) === 'split' ? palette[4] ?? palette[1] : palette[1]), k);
      u.baseAccent.lerp(target.set(palette[2] ?? palette[1]), k);
      u.baseBase.lerp(target.set(palette[3] ?? palette[0]), k);
    }
    turnColour(u.colA.value, u.baseA, u.palShift, T.SRGBColorSpace, hsl);
    turnColour(u.colB.value, u.baseB, u.palShift, T.SRGBColorSpace, hsl);
    turnColour(u.colAccent.value, u.baseAccent, u.palShift, T.SRGBColorSpace, hsl);
    turnColour(u.colBase.value, u.baseBase, u.palShift, T.SRGBColorSpace, hsl);
  }

  /** The buffers the CPU writes: `neighbours` refuses them (see there). */
  const written = new WeakSet();

  /** A storage buffer of `n` elements of `type` ('float', 'vec4': a vec3 would be padded) that
   * compute passes write and the shaders read. */
  const computeBuffer = (n, type = 'float') => instancedArray(n, type);

  /** The same, for the CPU to write (`upload`); the shaders read it at their own element's
   * index. */
  const cpuBuffer = (n, type = 'float') => {
    const buffer = computeBuffer(n, type);
    written.add(buffer);
    return buffer;
  };

  /** Write `values` into a CPU buffer and tell the renderer. */
  function upload(buffer, values) {
    buffer.value.array.set(values);
    buffer.value.needsUpdate = true;
  }

  /** `n` floats the CPU writes (`write`) and any shader stage reads at any index (`read(i)`, `i` a
   * node): a storage buffer on WebGPU; on WebGL2, which has no storage buffer to read at an index
   * in a render, a float texture of `n` by 1 read with a texel fetch, re-sent whole at each
   * write; `dispose()` frees the texture (`texture` is it, on WebGL2 only). */
  function table(n) {
    if (tier === 'webgpu') {
      const buffer = cpuBuffer(n);
      return { read: (i) => buffer.element(i), write: (values) => upload(buffer, values), dispose() {} };
    }
    const data = new Float32Array(n);
    const texture = new T.DataTexture(data, n, 1, T.RedFormat, T.FloatType);
    texture.minFilter = T.NearestFilter;
    texture.magFilter = T.NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return {
      read: (i) => S.textureLoad(texture, S.ivec2(S.int(i), 0)).x,
      write(values) {
        data.set(values);
        texture.needsUpdate = true;
      },
      dispose: () => texture.dispose(),
      texture,
    };
  }

  /** The audio the shaders read, the same accessors on both tiers: both sides' 240 bands
   * (`bandL(i)`, `bandR(i)`) and the spectrum's 64 log bins (`spectrum(i)`), each written by
   * `set`. (The scope's trace is not here: its vertices are laid out on the CPU, scope.js.) */
  function audio() {
    const bands = table(BANDS * 2);
    const bins = table(SPECTRUM);
    const both = new Float32Array(BANDS * 2);
    return {
      bandL: (i) => bands.read(i),
      bandR: (i) => bands.read(S.int(i).add(BANDS)),
      spectrum: (i) => bins.read(i),
      set({ left, right, bins: spectrumValues }) {
        if (left && right) {
          both.set(left, 0);
          both.set(right, BANDS);
          bands.write(both);
        }
        if (spectrumValues) bins.write(spectrumValues);
      },
    };
  }

  /** A buffer a compute pass wrote, read at another element's index (a neighbour's, a previous
   * frame's): on the WebGL2 backend a plain read of another element returns the element's own value
   * without a word, so every such read goes through the buffer's texture path (`setPBO`). That
   * texture is refreshed after a compute pass and not by `upload`, so a buffer the CPU writes is
   * refused: copy it into a compute-written one first (a pass reading its own element's index).
   * The texture is made when the first pass that reads it is built, so a write that ran before that
   * is seen from the buffer's next write on: a pass that runs every frame has it from its second.
   * The audio is read through `audio()`, not through this. */
  const neighbours = (buffer) => {
    if (written.has(buffer)) throw new Error('neighbours: a CPU-written buffer is stale on WebGL2');
    // a view of its own: setPBO and toReadOnly change the node they are called on, and the pass
    // that writes the buffer needs its node as it was
    return S.storage(buffer.value, buffer.bufferType, buffer.bufferCount).setPBO(true).toReadOnly();
  };

  const h11 = (p) => {
    const a = fract(p.mul(0.1031));
    const b = a.mul(a.add(33.33));
    return fract(b.mul(b.add(b)));
  };
  const h13 = (p) => {
    const a = fract(p.mul(0.1031));
    const b = a.add(dot(a, a.zyx.add(31.32)));
    return fract(b.x.add(b.y).mul(b.z));
  };
  const vn = (p) => {
    const i = floor(p);
    const f0 = fract(p);
    const f = f0.mul(f0).mul(float(3).sub(f0.mul(2)));
    const at = (x, y, z) => h13(i.add(vec3(x, y, z)));
    return mix(
      mix(mix(at(0, 0, 0), at(1, 0, 0), f.x), mix(at(0, 1, 0), at(1, 1, 0), f.x), f.y),
      mix(mix(at(0, 0, 1), at(1, 0, 1), f.x), mix(at(0, 1, 1), at(1, 1, 1), f.x), f.y),
      f.z,
    );
  };

  /** The frost's pale blue-grey: a colour from its hex, so it reads as the hex does. */
  const PALE = colour('#b8dbff');

  /** The frost of a muted scene: colour toward a pale blue-grey of its own lightness. */
  const frost = (c, amount) => {
    const l = dot(c, vec3(0.3, 0.59, 0.11));
    return mix(c, PALE.mul(l.mul(1.3).add(0.012)), amount.mul(0.85));
  };

  /** The heat haze of a changed path: a position pushed by three noises over time. */
  const haze = (p, a, amount, time) => {
    const q = p.mul(1.7);
    const t = time.mul(0.3);
    const n = vec3(vn(q.add(t)), vn(q.add(11).add(t)), vn(q.add(23).sub(t)));
    return p.add(n.sub(0.5).mul(a).mul(amount));
  };

  /** A sprite's falloff over its own square (`uv` 0-1): a soft disc with a bright core. */
  const spr = () => {
    const d = uv().sub(0.5);
    const r = dot(d, d).mul(4);
    return max(float(0), float(1).sub(r)).mul(exp(r.mul(-6)).mul(0.75).add(0.25));
  };

  /** The scene's last colour step: frost, the static's speckle at the edges, the track change's
   * fade. */
  function finish(c, u, edge = float(0)) {
    const speck = step(0.7, h13(vec3(screenCoordinate.xy, floor(u.gt.mul(30)))));
    return frost(c, u.frost).add(edge.mul(u.static).mul(speck).mul(0.18)).mul(u.fade);
  }

  /** The sky's light at the eclipse's dimming `u.dim`: 1 at rest, nearly dark at 1. */
  const dimSky = (u) => float(1).sub(u.dim.mul(0.92));

  /** The land's light at the eclipse's dimming: unchanged at rest, darker and shifted toward blue at 1. */
  const dimLand = (u) => mix(vec3(1, 1, 1), vec3(0.16, 0.22, 0.42), u.dim);

  /** A sprite's size in pixels at view depth `z`: nearer is bigger, never under 1.6 px. */
  const psz = (base, z, px, grain) => max(
    float(1.6),
    base.mul(px).mul(mix(float(1.45), float(1), grain)).div(max(float(0.1), z)),
  );

  /** The circle of confusion of depth `z` (depth of field): `maxC` its cap, `aper` the aperture,
   * `focusD` the focus distance. */
  const coc = (z, { maxC, aper, focusD, px }) => min(
    maxC,
    aper.mul(abs(float(1).div(focusD).sub(float(1).div(max(z, float(0.3)))))).mul(60).mul(px),
  );

  return {
    colour,
    uniformBlock,
    setUniforms,
    cpuBuffer,
    computeBuffer,
    upload,
    table,
    audio,
    neighbours,
    h11,
    h13,
    vn,
    frost,
    haze,
    spr,
    finish,
    dimSky,
    dimLand,
    psz,
    coc,
    clamp,
    BANDS,
    SPECTRUM,
  };
}
