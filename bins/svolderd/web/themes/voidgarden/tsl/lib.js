/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The shading functions the layers share, written in TSL: the hashes and value noise, the step, the face's slope, the frost, the heat haze, the sprite's falloff
// and its circle of confusion; the palette's colours; the scene's uniform block; the audio buffers; and the one way to read a buffer at another element's index.
// The module imports only what is pure (palette.js, tones.js): it is handed the two vendored namespaces (`T` three.webgpu.js, `S` three.tsl.js) by whoever
// loaded them (gpu.js), so evaluating it touches no GPU and the other themes load none of it.
//
//   createLib(T, S, tier)   `tier` 'webgpu' or 'webgl2' (gpu.js): where the audio lives. It gives
//       the scene's uniforms   uniformBlock, setUniforms, levelBlocks, setLevels
//       colours                colour, tones, tonesFor, own, ownFor, visit, field, waveColour, waveStart, waveSet, front
//       buffers                cpuBuffer, computeBuffer, freeWith, upload, table, audio, neighbours, BANDS, SPECTRUM
//       shading                h11, h13, vn, frost, haze, spr, finish, dimSky, dimLand, psz, coc, clamp
//   and beside it, for whoever has no lib at hand:
//       sstOf(S)               the step `sst(a, b, x)`; acesOf(S)  the tone curve; turnedBy(S)  `(q, v)`, a turn by a quaternion
//                              noiseOf(S, corner)  the noise with its slope; faceNormal(S, from)  the way the face at a pixel looks
//       turnColour(...)        a colour with its hue turned; FRONT_SQUEEZE, BANDS, SPECTRUM
//
//   tones(key, spec = {}, material = null)   the scene's own colours for one thing that must not have a fixed one: give a `key` that
//                     names the thing and its visit (`gas:veil:<seed>`) and read `.main`, `.second`, `.accent`, `.dark` as colour
//                     nodes (linear; `.main.value` is the three Color for a body that writes lights in JS). They are other roles of
//                     the set each visit, follow the scene's colours and the drop's wave, change places one after the other at a new part of
//                     the song (a part that returns has its own again) and slowly over a long visit; `setUniforms` moves them, nothing to call each frame. `spec` is `tonesOf`'s (tones.js): other
//                     lightness and chroma by role (`levels`), the thing's natural colours for one visit in three (`natural`),
//                     a role of the scene it always leads with (`lead`). `hue()` is the main colour's hue, for the `beside` of a
//                     thing that lies against this one (made after it); `against(hue)` tells a set the hue it lies against each
//                     frame, when that is drawn and not a set (the sky). `drop()` lets go of them: call it from the thing's
//                     dispose, or hand its `material`, whose dispose calls it
//   own(name), visit(seed)   the set of one of the things that stand as long as the page (tones.js `THINGS`: the heat, the moon...),
//                     one to a name; `visit` turns them all to another choice for a new visit (the layers' live build)

import { harmonyFor, hueGap, oklchLinear } from '../palette.js';
import { ROLES, THINGS, TURNS, mixTones, passed as passedInto, stepOf, tonesOf } from '../tones.js';

/** The bands of one side of the analysis and the spectrum's log bins. */
export const BANDS = 240;
export const SPECTRUM = 64;

/** The numbers of the block that follow the music, which a target of the patch bay has of its own. */
const LEVELS = Object.freeze(['bass', 'mid', 'high', 'l', 'r', 'loud', 'flux', 'cent', 'peak']);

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

/** The wave front's softness and how much it is squeezed sideways (a slight arc, not a ring). */
const FRONT_SOFT = 0.04;
export const FRONT_SQUEEZE = 0.14;

/** The way the face at a pixel looks, from the slope of `from` over the screen: `from` is a varying, the place as seen from the camera (far out the world's
 * own numbers are too coarse for the difference of two pixels). Up where two pixels hold the same place. The caller turns it towards the eye. */
export const faceNormal = (S, from) => S.normalize(S.cross(S.dFdx(from), S.dFdy(from)).add(S.vec3(0, 1e-12, 0)));

/** The step of the shading: `sst(a, b, x)` goes from 0 at `a` to 1 at `b`, slow at both ends, whichever is the larger (a reversed `smoothstep`
 * is defined in WGSL alone: GLSL ES leaves it undefined). Any of the three may be a plain number. */
export const sstOf = (S) => (a, b, x) => {
  const t = S.clamp(S.float(x).sub(a).div(S.float(b).sub(a)), 0, 1);
  return t.mul(t).mul(S.float(3).sub(t.mul(2)));
};

/** What is left of the whole number `i` after whole `n`s, 0 to `n` - 1. The `n`s are counted from the middle of a step: a graphics card may divide 7 by 7 to
 * just under 1, and `mod` then gives 7, a place there is none of. For an `n` a shader is told; `i` and `n` are nodes. */
export const wholeMod = (S, i, n) => i.sub(n.mul(S.floor(i.add(0.5).div(n))));

/** The scene's tone: the ACES-fitted curve of a linear colour. */
export const acesOf = (S) => (x) => S.clamp(x.mul(x.mul(2.51).add(0.03)).div(x.mul(x.mul(2.43).add(0.59)).add(0.14)), 0, 1);

/** `v` turned by the quaternion `q`. */
export const turnedBy = ({ cross }) => (q, v) => v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));

/** The noise in the shading with its slope, `vec3(value, d/dx, d/dy)` at a place (proto/noise.js `noise2` is the same on the processor). `corner(x, y, ...rest)`
 * is the hash of a lattice point; what is handed on after the place reaches it. */
export const noiseOf = (S, corner) => S.Fn(([x, ...rest]) => {
  const i = S.floor(x).toVar();
  const f = S.fract(x).toVar();
  const q = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10)).toVar();
  const dq = f.mul(f).mul(30).mul(f.mul(f.sub(2)).add(1)).toVar();
  const a = corner(i.x, i.y, ...rest);
  const b = corner(i.x.add(1), i.y, ...rest);
  const c = corner(i.x, i.y.add(1), ...rest);
  const d = corner(i.x.add(1), i.y.add(1), ...rest);
  const k = a.sub(b).sub(c).add(d);
  const value = a.add(b.sub(a).mul(q.x)).add(c.sub(a).mul(q.y)).add(k.mul(q.x).mul(q.y));
  const slope = dq.mul(S.vec2(b.sub(a), c.sub(a)).add(k.mul(q.yx)));
  return S.vec3(value, slope.x, slope.y);
});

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

  // the drop's colour wave: a front that sweeps out from the horizon over the screen. `front` is (horizon's height
  // on screen, radius, softness, the share a stage with no screen position has); at rest the radius passes every point
  const front = S.screenUV?.isNode ? uniform(new T.Vector4(0.5, 10, FRONT_SOFT, 1)) : null;
  const distance = () => S.length(S.vec2(S.screenUV.x.sub(0.5).mul(FRONT_SQUEEZE), S.screenUV.y.sub(front.x)));
  const passed = front && float(1).sub(S.smoothstep(front.y.sub(front.z), front.y.add(front.z), distance()));
  const eased = front && front.w;
  // The mix picks its amount as the code is written, not as the graph is set up: a colour a vertex stage reads is
  // set up from the fragment's flow (a varying), and only the writing stage says whether there is a screen position.
  const WaveNode = front && class extends T.Node {
    constructor(old, cur) {
      super('vec3');
      this.old = old;
      this.cur = cur;
      this.passed = passed;
      this.eased = eased;
    }

    generate(builder) {
      const amount = builder.shaderStage === 'fragment' ? this.passed : this.eased;
      return `mix( ${this.old.build(builder, 'vec3')}, ${this.cur.build(builder, 'vec3')}, ${builder.format(amount.build(builder, 'float'), 'float', 'vec3')} )`;
    }
  };
  /** The wave colours' uniforms, `[old, cur]`: `waveStart` keeps what is on show as the old one. */
  const pairs = new Set();

  /** A colour uniform the drop's wave sweeps: `.value` is the colour it goes to (written as any uniform's), the
   * colour before shows ahead of the front. A stage with no screen position (vertex, compute) eases as the front
   * passes. */
  function waveColour(value) {
    if (!front) return uniform(value);
    const cur = uniform(value);
    const old = uniform(value.clone());
    const node = new WaveNode(old, cur);
    Object.defineProperty(node, 'value', { get: () => cur.value, set: (v) => { cur.value = v; } });
    const pair = [old, cur];
    pairs.add(pair);
    node.letGo = () => pairs.delete(pair);
    return node;
  }

  /** A wave starts: the colours on show now are the old ones. */
  function waveStart() {
    for (const [old, cur] of pairs) old.value.copy(cur.value);
  }

  /** The front at the progress `k` (0-1; null: none) over a horizon at screen height `h` (`front.value`: x that height, y the
   * front's distance from it; tsl/seam.js draws the picture through it there). */
  function waveSet(k, h = 0.5) {
    if (!front) return;
    if (k === null) {
      front.value.set(h, 10, FRONT_SOFT, 1);
      return;
    }
    const reach = Math.hypot(0.5 * FRONT_SQUEEZE, Math.max(h, 1 - h)) + FRONT_SOFT;
    front.value.set(h, reach * k ** 1.4 - FRONT_SOFT, FRONT_SOFT, Math.min(1, Math.max(0, (k - 0.25) * 2)));
  }

  /** The scene's uniforms: one per number of the rig and the two palette colours. */
  function uniformBlock() {
    const u = {};
    for (const k of NUMBERS) u[k] = uniform(k === 'fade' ? 1 : 0);
    u.colA = waveColour(new T.Color('#7fe0ff'));
    u.colB = waveColour(new T.Color('#ff7a4d'));
    // the cover's pair, eased; colA and colB are these turned by `palShift` (the light rig's palette
    // cue, written by the sky layer: whole hue turns, 0 at rest)
    u.baseA = new T.Color('#7fe0ff');
    u.baseB = new T.Color('#ff7a4d');
    // the accent (the 10 %) and the very dark base (the 60 %), the same way: colAccent and colBase are these turned
    u.colAccent = waveColour(new T.Color('#ff7a4d'));
    u.colBase = waveColour(new T.Color('#0b1a1f'));
    u.baseAccent = new T.Color('#ff7a4d');
    u.baseBase = new T.Color('#0b1a1f');
    u.palShift = 0;
    // the eclipse's dimming, 0 to 1 (0 at rest): the sky's light goes down and the land's goes cool (`dimSky`, `dimLand`)
    u.dim = uniform(0);
    // the camera's turn about its view and the picture's aspect, for what is painted by its place on the screen (tsl/upright.js)
    u.turned = uniform(new T.Vector3(1, 0, 1.6));
    return u;
  }

  /** A block for each of `names` (the patch bay's targets, vj/patch.js): the scene's block `u` with music levels of its
   * own, and `bend`; everything else is read through to `u`. */
  function levelBlocks(u, names) {
    const blocks = {};
    for (const name of names) {
      const block = Object.create(u);
      for (const k of LEVELS) block[k] = uniform(0);
      block.bend = uniform(0);
      blocks[name] = block;
    }
    return blocks;
  }

  /** Write the levels `from` (the rig's numbers, or a cable's) into a block of `levelBlocks`. */
  function setLevels(block, from) {
    for (let i = 0; i < LEVELS.length; i++) if (Number.isFinite(from[LEVELS[i]])) block[LEVELS[i]].value = from[LEVELS[i]];
    block.bend.value = from.bend ?? 0;
  }

  const target = new T.Color();
  const hsl = { h: 0, s: 0, l: 0 };
  const lit = ['', '', ''];

  // the matching sets of the things on show (tones.js), moved with the palette's own colours
  const sets = new Set();
  const scene = {
    hexes: ['#7fe0ff', '#ff7a4d', '#ff7a4d', '#0b1a1f', '#ffe2c4'], stamp: 0, time: 0, shift: 0, turn: 0, from: 0, since: -Infinity,
  };
  // the scene's three bright colours in their plain places, eased and turned as the lights are: the wide areas' own (`field`)
  const plain = [0, 1, 2].map(() => ({ base: new T.Color(scene.hexes[0]), value: new T.Color(scene.hexes[0]) }));
  const share = [0, 0, 0, 0];
  /** The part of the song is `name` now: its arrangement of the colours takes over, `whole` at once. */
  function turnTo(name, whole) {
    const to = TURNS[name] ?? 0;
    if (to !== scene.turn) {
      scene.from = scene.turn;
      scene.turn = to;
      scene.since = whole ? -Infinity : scene.time;
    } else if (whole) scene.since = -Infinity;
  }
  /** For the areas that make their colours themselves (the sky): the three colours, the arrangement before and now, and how
   * far area `i` has passed from the one to the other. */
  const field = {
    colours: plain.map((p) => p.value),
    get from() { return scene.from; },
    get to() { return scene.turn; },
    passed: (i) => passedInto(scene.time - scene.since, i),
  };
  const at = { k: 0, m: 0 };
  const rgb = [0, 0, 0];
  /** The scene's `i`-th colour is `hex` now. */
  function take(i, hex) {
    if (scene.hexes[i] === hex) return;
    scene.hexes[i] = hex;
    scene.stamp++;
  }
  /** Move one set: its goal from the scene's colours and the time, `k` of the way there. */
  function moveSet(set, k) {
    stepOf(scene.time, set.key, at);
    const turned = set.turn !== scene.turn;
    const fresh = set.stamp !== scene.stamp || set.k !== at.k || turned;
    if (fresh) {
      if (turned) set.old = set.stamp < 0 ? null : set.now.map((t) => [...t]);
      set.from = tonesOf(scene.hexes, set.key, at.k + scene.turn, set.spec);
      set.to = tonesOf(scene.hexes, set.key, at.k + 1 + scene.turn, set.spec);
      set.stamp = scene.stamp;
      set.k = at.k;
      set.turn = scene.turn;
    }
    if (fresh || set.old || Math.abs(at.m - set.m) > 0.004 || (at.m === 0) !== (set.m === 0)) {
      set.m = at.m;
      mixTones(set.from, set.to, at.m, set.now);
      if (set.old) {
        for (let i = 0; i < ROLES.length; i++) share[i] = passedInto(scene.time - scene.since, i);
        if (share[ROLES.length - 1] === 1) set.old = null;
        else mixTones(set.old, set.now, share, set.now);
      }
      for (let i = 0; i < ROLES.length; i++) {
        oklchLinear(set.now[i][0], set.now[i][1], set.now[i][2], rgb);
        set.goal[i].setRGB(rgb[0], rgb[1], rgb[2]);
      }
    }
    for (let i = 0; i < ROLES.length; i++) {
      set.base[i].lerp(set.goal[i], k);
      turnColour(set.nodes[ROLES[i]].value, set.base[i], scene.shift, T.SRGBColorSpace, hsl);
    }
  }

  /** The matching set of one thing: `{ main, second, accent, dark }`, colour uniforms made from the scene's colours for
   * `key` (one text per thing and visit; `spec` as tones.js `tonesOf`), kept in step with the scene's colours, its chords,
   * its drops' wave and its palette cue until `drop()`. With a `material` it is dropped when that is disposed. */
  function tones(key, spec = {}, material = null) {
    const nodes = {};
    for (const role of ROLES) nodes[role] = waveColour(new T.Color());
    const four = () => ROLES.map(() => new T.Color());
    const set = {
      key: String(key), spec, nodes, base: four(), goal: four(), now: ROLES.map(() => [0, 0, 0]), from: null, to: null, old: null, stamp: -1, k: -1, m: -1, turn: scene.turn,
    };
    sets.add(set);
    moveSet(set, 1);
    nodes.visit = (next) => {
      if (next === set.key) return;
      set.key = next;
      set.stamp = -1;
    };
    nodes.hue = () => set.from[0][2];
    nodes.against = (hue) => {
      const first = set.against === undefined;
      if (!first && hueGap(hue, set.against) < 25) return;
      if (first) set.spec = { ...set.spec, beside: () => set.against };
      set.against = hue;
      set.stamp = -1;
      if (first) moveSet(set, 1);
    };
    nodes.drop = () => {
      sets.delete(set);
      for (const role of ROLES) nodes[role].letGo?.();
    };
    material?.addEventListener('dispose', nodes.drop);
    return nodes;
  }

  /** The set `tones` would give the thing `key` in a scene of the colours `hexes` (palette.js), as plain colours: what is coming has none on show yet. */
  function tonesFor(hexes, key, spec = {}) {
    const five = [hexes[0], hexes[1] ?? hexes[0], hexes[2] ?? hexes[1], hexes[3] ?? hexes[0], hexes[5] ?? hexes[2] ?? hexes[1]];
    const step = stepOf(scene.time, String(key), { k: 0, m: 0 });
    const now = ROLES.map(() => [0, 0, 0]);
    mixTones(tonesOf(five, String(key), step.k + scene.turn, spec), tonesOf(five, String(key), step.k + 1 + scene.turn, spec), step.m, now);
    return Object.fromEntries(ROLES.map((role, i) => {
      oklchLinear(now[i][0], now[i][1], now[i][2], rgb);
      return [role, new T.Color().setRGB(rgb[0], rgb[1], rgb[2])];
    }));
  }

  const things = new Map();
  let turn = '';
  const keyOf = (name, seed) => `${name}:${seed}`;
  function own(name) {
    if (!things.has(name)) things.set(name, tones(keyOf(name, turn), THINGS[name]));
    return things.get(name);
  }
  function visit(seed) {
    turn = String(seed);
    for (const [name, nodes] of things) nodes.visit(keyOf(name, turn));
  }
  /** The set `own(name)` will have on the visit `seed` to a scene of the colours `hexes`, as `tonesFor` gives one. */
  const ownFor = (hexes, name, seed) => tonesFor(hexes, keyOf(name, seed), THINGS[name]);

  /** Move the block to the rig's numbers (`rig.u`), ease the cover's pair toward the palette's hexes by
   * `rig.u.colRate`, and turn it by the palette cue into the colours every layer reads. `palette` is the six hexes of
   * palette.js (`HEX`: lit base, secondary, accent, very dark base, split secondary, spark; a shorter one leaves the roles it
   * lacks on the first two); `harmony` is the section the music is in: a drop turns the light to the split secondary
   * (`colA`) with the base's lit hue beside it (`colB`). `look` (vj/patch.js `LOOKS`) gives the three lit colours other
   * places: the indices of (light, second, accent) that `colA`, `colB` and the accent take; none is the plain order. A chord
   * moves only these lights; the wide areas (`tones`, `field`) change places with `part`, the part of the song.
   * Writes `colA` (the base's hue, lit), `colB` (the secondary), `colAccent`, `colBase`. */
  function setUniforms(u, rig, palette = null, harmony = '', look = null, part = null) {
    for (const k of NUMBERS) if (Number.isFinite(rig[k])) u[k].value = rig[k];
    if (Number.isFinite(rig.time)) scene.time = rig.time;
    if (part !== null) turnTo(part, (rig.colRate ?? 1) >= 1);
    if (palette) {
      const k = rig.colRate ?? 1;
      const split = harmonyFor(harmony) === 'split' && palette[4] !== undefined;
      lit[0] = split ? palette[4] : palette[0];
      lit[1] = split ? palette[0] : palette[1];
      lit[2] = palette[2] ?? palette[1];
      u.baseA.lerp(target.set(lit[look ? look[0] : 0]), k);
      u.baseB.lerp(target.set(lit[look ? look[1] : 1]), k);
      u.baseAccent.lerp(target.set(lit[look ? look[2] : 2]), k);
      u.baseBase.lerp(target.set(palette[3] ?? palette[0]), k);
      for (let i = 0; i < 3; i++) { // the areas keep their places on a chord: a new part moves them
        const hex = palette[i] ?? palette[1];
        take(i, hex);
        plain[i].base.lerp(target.set(hex), k);
      }
      take(3, palette[3] ?? palette[0]);
      take(4, palette[5] ?? palette[2] ?? palette[1]);
    }
    turnColour(u.colA.value, u.baseA, u.palShift, T.SRGBColorSpace, hsl);
    turnColour(u.colB.value, u.baseB, u.palShift, T.SRGBColorSpace, hsl);
    turnColour(u.colAccent.value, u.baseAccent, u.palShift, T.SRGBColorSpace, hsl);
    turnColour(u.colBase.value, u.baseBase, u.palShift, T.SRGBColorSpace, hsl);
    scene.shift = u.palShift;
    for (const p of plain) turnColour(p.value, p.base, scene.shift, T.SRGBColorSpace, hsl);
    for (const set of sets) moveSet(set, rig.colRate ?? 1);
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

  /** Give `buffers` back when `material`, which reads them, is disposed of: the renderer frees a geometry's
   * buffers with it and a storage buffer never, so what a visit makes would stay for the life of the page. */
  const freeWith = (material, ...buffers) => {
    material.addEventListener('dispose', () => { for (const buffer of buffers) buffer.value.dispose(); });
  };

  /** Write `values` into a CPU buffer and tell the renderer. */
  function upload(buffer, values) {
    buffer.value.array.set(values);
    buffer.value.needsUpdate = true;
  }

  /** `n` floats the CPU writes (`write`) and any shader stage reads at any index (`read(i)`, `i` a
   * node): a storage buffer on WebGPU; on WebGL2, which has no storage buffer to read at an index
   * in a render, a float texture of `n` by 1 read with a texel fetch, re-sent whole at each
   * write; `dispose()` frees the buffer or the texture (`texture` is it, on WebGL2 only). */
  function table(n) {
    if (tier === 'webgpu') {
      const buffer = cpuBuffer(n);
      return { read: (i) => buffer.element(i), write: (values) => upload(buffer, values), dispose: () => buffer.value.dispose() };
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
    tones,
    own,
    ownFor,
    visit,
    tonesFor,
    field,
    levelBlocks,
    setLevels,
    waveColour,
    waveStart,
    waveSet,
    front,
    cpuBuffer,
    computeBuffer,
    freeWith,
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
