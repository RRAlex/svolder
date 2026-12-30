/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The passes of the `ink` transition (its plan: layers/ink-plan.js). Drops of ink land in the picture as in water: they push
// it aside, sink, roll up and drag the scene along with them; from the change on the new scene wells up in their hearts, and
// the wash carries everything else out past the edges.
//
// What is simulated, each step `STEP` seconds long:
//   the water    its speed on a coarse grid: carried by itself, curled (vorticity kept up), weighed down by the ink in it,
//                stirred, made free of sources by some rounds of pressure; what the drops push out and the wash are added after
//                that. `flow.xy` is the water's own speed, `flow.zw` all of it, in picture heights a second
//   the ink      `dye`: r how much, g its colour (0 the old scene's ink, 1 the new one's), b the new scene's share, a the ink
//                that lies deeper: it goes by slower and is drawn soft
//   the drag     `map`: where the picture's points came from, xy since the start (it drags the old scene), zw over the last
//                second (the threads of the ink are laid along it, so they are drawn out but never smeared away)
// and what is drawn, once a frame, over the post chain's finished picture:
//   soft         the ink at half size with its smaller copies: its shadow, its depth and its glow are read from those
//   light        the picture behind the ink, blurred, with the light in the closed hearts: what shines through the ink and
//                on it, so it is lit by the scene it lies in and, at the hearts, by the one that is coming
//   show         the two scenes, the deep ink, the ink: what light it takes away (its own colour the least), what comes
//                through from behind, what falls on it from where the scene is brightest, less what the ink on the way took
//
// The ink is a function of its drops and of the number of steps: the same seed at the same age is the same ink, whatever the
// frame rate. Between two steps the picture is moved on along the flow, so it runs smoothly at any rate. Its own sizes do not
// follow the canvas: a canvas that changes size (the budget's, the window's) goes on with the same ink.
//
//   STEP, QUALITY             the seconds of a step; the sizes of the two forms, `full` and `light`
//   createInk(T, S, { quality, camera, depth })
//                             `{ state, ready, warmSteps(renderer, picture), before(renderer), draw(renderer, picture),
//                             probe(), dispose() }`; `state` is the caller's to write: `{ on, seed, drops, age, change, beat,
//                             switched, strength, hold, colours, whole }` (`age` and `beat` in seconds, `change` in
//                             beats, `hold` 1 the whole ink to 0 let go of, `whole`: a still, which steps all it is owed);
//                             `camera` and `depth()` (the depth texture of the scene drawn last) let the full form's drops
//                             light the land
//
// y convention: `screenUV`, places and speeds have y down.

import { hashStr, mulberry } from '../rng.js';
import { SLOTS, createDrive, drive } from '../layers/ink-plan.js';

export const STEP = 1 / 32;
/** `sim`: the water's grid, `dye`: the ink's, both in rows; `rounds` of pressure; `fine`: threads at the smallest size, the
 * bend at the edge of the opening and the farthest shadow. */
export const QUALITY = Object.freeze({
  full: Object.freeze({ sim: 160, dye: 720, rounds: 12, fine: true }),
  light: Object.freeze({ sim: 112, dye: 432, rounds: 9, fine: false }),
});
/** The most steps a live frame runs: a page slower than this many steps a frame lets the ink lag. */
const STEPS_MOST = 8;
/** The size of the noise tiles and of the light's picture. */
const TILE = 256;
const LIGHT_ROWS = 90;

/** The water: its drag, the curl kept up, the ink's weight, the stir, the finest curls; the ink's thinning a second, in the
 * wash, what the wash takes from the thin places, and how it opens the old picture there; the seconds the threads remember. */
const WATER = Object.freeze({
  drag: 0.55, curl: 3, sink: 0.55, stir: 1.4, fine: 0.05, thin: 0.12, washThin: 1.1, veins: 0.25, opens: 0.35, relax: 0.8,
});
/** The look: how dense the ink and the deep ink are, the least and the range the threads give, how deep the light goes, the rim,
 * the ink where two scenes meet, and the light of its own: the least it has, so it is a colour in a dark scene too, and a beat's; more of it
 * for a warm ink; what it throws on the scene round it, the glow there, and how dark its shadow is. */
const LOOK = Object.freeze({
  dense: 3, deep: 1.3, plain: 0.18, threads: 1.5, through: 0.55, shade: 1.1, rim: 1.6, seam: 0.3, own: 0.2, beat: 0.12, warm: 1.2, cast: 1.4, glow: 0.045, shadow: 0.5,
});
/** A drop as a lamp: how far before the camera it hangs and how far it reaches, in the world's units; how much brighter the land
 * gets by its own colour, and the least where it is black. */
const LAMP = Object.freeze({ away: 11, reach: 9, lit: 5, bare: 0.12 });

/** One tile of smooth noise, `cells` to a side, three octaves, into channel `ch` of `out` (bytes). */
function noiseInto(out, ch, cells, rng) {
  const sum = new Float32Array(TILE * TILE);
  let amp = 0.55;
  for (let o = 0; o < 3; o++) {
    addField(sum, cells << o, amp, rng);
    amp *= 0.55;
  }
  for (let i = 0; i < sum.length; i++) out[i * 4 + ch] = Math.round(Math.min(1, sum[i] / 1.02) * 255);
}

/** A lattice of `cells` random values to a side, smoothed over the tile, times `amp`, added to `sum`. */
function addField(sum, cells, amp, rng) {
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  const at = new Int32Array(TILE);
  const w = new Float32Array(TILE);
  for (let i = 0; i < TILE; i++) {
    const s = (i * cells) / TILE;
    at[i] = Math.floor(s);
    const f = s - at[i];
    w[i] = f * f * f * (f * (f * 6 - 15) + 10);
  }
  for (let y = 0; y < TILE; y++) {
    const y0 = at[y] * cells;
    const y1 = ((at[y] + 1) % cells) * cells;
    for (let x = 0; x < TILE; x++) {
      const x0 = at[x];
      const x1 = (x0 + 1) % cells;
      const a = g[y0 + x0] + (g[y0 + x1] - g[y0 + x0]) * w[x];
      const b = g[y1 + x0] + (g[y1 + x1] - g[y1 + x0]) * w[x];
      sum[y * TILE + x] += (a + (b - a) * w[y]) * amp;
    }
  }
}

/** The curl of a smooth field (a flow with no source in it), of mean speed 1, into channels `ch` and `ch + 1` of `out`. */
function curlInto(out, ch, rng, half) {
  const f = new Float32Array(TILE * TILE);
  addField(f, 16, 1, rng);
  addField(f, 32, 0.5, rng);
  const at = (x, y) => f[((y + TILE) % TILE) * TILE + ((x + TILE) % TILE)];
  const v = new Float32Array(TILE * TILE * 2);
  let sum = 0;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const i = (y * TILE + x) * 2;
      v[i] = at(x, y + 1) - at(x, y - 1);
      v[i + 1] = at(x - 1, y) - at(x + 1, y);
      sum += v[i] * v[i] + v[i + 1] * v[i + 1];
    }
  }
  const k = 1 / Math.sqrt(sum / (TILE * TILE));
  for (let i = 0; i < TILE * TILE; i++) {
    out[i * 4 + ch] = half(v[i * 2] * k);
    out[i * 4 + ch + 1] = half(v[i * 2 + 1] * k);
  }
}

export function createInk(T, S, { quality = 'full', camera = null, depth = null } = {}) {
  const Q = QUALITY[quality];
  const {
    vec2, vec3, vec4, float, uniform, uniformArray, screenUV, smoothstep, mix, length, exp, min, max, sqrt, texture, dot, abs, clamp: cl, sin, cos,
  } = S;
  const state = {
    on: false, seed: null, drops: null, age: 0, change: 4, beat: 0.5, switched: false, strength: 1, hold: 1, colours: null, whole: false,
  };
  const target = (type, mips = false) => new T.RenderTarget(1, 1, {
    depthBuffer: false, type, magFilter: T.LinearFilter, minFilter: mips ? T.LinearMipmapLinearFilter : T.LinearFilter, generateMipmaps: mips,
  });
  const pair = () => ({ a: target(T.HalfFloatType), b: target(T.HalfFloatType) });
  const flow = pair();
  const press = pair();
  const dye = pair();
  const map = pair();
  const curl = target(T.HalfFloatType);
  const div = target(T.HalfFloatType);
  const soft = target(T.HalfFloatType, true);
  const light = target(T.HalfFloatType, true);
  // the live picture and the old scene's last one: their smaller copies are read where the drag presses the picture together
  const live = target(T.UnsignedByteType, true);
  const old = target(T.UnsignedByteType, true);
  for (const t of [live, old]) {
    t.texture.wrapS = T.MirroredRepeatWrapping;
    t.texture.wrapT = T.MirroredRepeatWrapping;
  }
  const targets = [flow.a, flow.b, press.a, press.b, dye.a, dye.b, map.a, map.b, curl, div, soft, light, live, old];
  const list = () => uniformArray(Array.from({ length: SLOTS }, () => new T.Vector4()), 'vec4');
  const U = {
    asp: uniform(new T.Vector2(1.78, 1)), cell: uniform(new T.Vector2(1, 1)), rows: uniform(Q.sim), t: uniform(0),
    wash: uniform(0), erode: uniform(0), over: uniform(0), eye: uniform(new T.Vector2(0.5, 0.5)),
    // where in the noise this ink lies, so no two are torn alike
    salt: uniform(new T.Vector2()),
    ink: list(), push: list(), shape: list(), lamp: list(),
    // the camera: how far a picture's half reaches at one unit, across and up, and its nearest and farthest
    view: uniform(new T.Vector4(1, 1, 0.1, 1000)),
    // kick: x the beat's light, w 1 once the world has changed (nothing of a new scene shows before)
    rest: uniform(0), hold: uniform(1), kick: uniform(new T.Vector4()), a: uniform(new T.Color()), b: uniform(new T.Color()),
  };
  const drives = createDrive();
  const clearColour = new T.Color();
  const noiseData = new Uint8Array(TILE * TILE * 4);
  const curlData = new Uint16Array(TILE * TILE * 4);
  let noiseTex = null;
  let curlTex = null;
  const quads = {};
  const n = {};
  let built = false;
  let running = null; // the seed of the ink on show
  let steps = 0;
  let fresh = false; // `live` holds the picture of the last draw
  let held = false; // `old` holds the one of the last draw before the change

  const quadOf = (name, node) => {
    const material = new T.NodeMaterial();
    material.name = `vg-ink-${name}`;
    material.fragmentNode = node;
    material.depthTest = false;
    material.depthWrite = false;
    material.blending = T.NoBlending;
    quads[name] = new T.QuadMesh(material);
  };

  function tiles() {
    if (noiseTex) return;
    noiseTex = new T.DataTexture(noiseData, TILE, TILE, T.RGBAFormat, T.UnsignedByteType);
    curlTex = new T.DataTexture(curlData, TILE, TILE, T.RGBAFormat, T.HalfFloatType);
    for (const tex of [noiseTex, curlTex]) {
      tex.wrapS = T.RepeatWrapping;
      tex.wrapT = T.RepeatWrapping;
      tex.magFilter = T.LinearFilter;
      tex.minFilter = T.LinearFilter;
      tex.colorSpace = T.NoColorSpace;
    }
    noiseTex.generateMipmaps = true;
    noiseTex.minFilter = T.LinearMipmapLinearFilter;
    noiseTex.needsUpdate = true;
    curlTex.needsUpdate = true;
  }

  function build(picture) {
    if (built) return;
    built = true;
    tiles();
    const uv = screenUV;
    // a node of its own for each read of a pair, so its texture can be changed between two draws. Two nodes of one shader must hold
    // different textures here: three gives nodes that hold the same one when the shader is made a single binding
    const read = (key, t) => { n[key] = texture(t.texture); return n[key]; };
    const at = (t, x = 0, y = 0) => t.sample(uv.add(vec2(x, y).mul(U.cell))).level(0);
    const noise = texture(noiseTex);
    const curls = texture(curlTex);
    /** A flow with no source, `size` tiles to a picture height, turning into another one in time. */
    const eddy = (p, size, rate, x = 0, y = 0) => {
      const c = curls.sample(p.mul(size).add(vec2(x, y))).level(0);
      const w = U.t.mul(rate);
      return c.xy.mul(cos(w)).add(c.zw.mul(sin(w)));
    };
    const falls = (from, to, x) => float(1).sub(smoothstep(from, to, x));

    const curlIn = read('curlIn', flow.a);
    quadOf('curl', vec4(
      at(curlIn, 1, 0).y.sub(at(curlIn, -1, 0).y).sub(at(curlIn, 0, 1).x).add(at(curlIn, 0, -1).x).mul(U.rows.mul(0.5)), 0, 0, 1,
    ));

    const speedIn = read('speedIn', flow.a);
    const curlTexIn = texture(curl.texture);
    const speedDye = read('speedDye', dye.a);
    quadOf('speed', S.Fn(() => {
      const p = uv.mul(U.asp).toVar();
      const here = speedIn.sample(uv).level(0).zw.toVar();
      const v = speedIn.sample(uv.sub(here.mul(STEP).div(U.asp))).level(0).xy.mul(Math.exp(-WATER.drag * STEP)).toVar();
      const g = vec2(abs(at(curlTexIn, 1, 0).x).sub(abs(at(curlTexIn, -1, 0).x)), abs(at(curlTexIn, 0, 1).x).sub(abs(at(curlTexIn, 0, -1).x))).toVar();
      const w = g.div(length(g).add(0.5));
      const c = curlTexIn.sample(uv).level(0).x;
      v.addAssign(vec2(w.y.mul(c), w.x.mul(c).negate()).mul(WATER.curl * STEP).div(U.rows));
      const d = speedDye.sample(uv).level(0).toVar();
      const heavy = min(d.r, 1.2).mul(falls(0.3, 0.7, d.b)).toVar();
      v.y.addAssign(heavy.mul(WATER.sink * STEP));
      // the stir follows what the drops move, not the wash: it would turn the wash round and draw ink back in
      const own = length(here.sub(p.sub(U.eye.mul(U.asp)).mul(U.wash)));
      v.addAssign(eddy(p, 0.32, 0.7, U.salt.x, U.salt.y).mul(own.mul(1.2).add(0.02).add(heavy.mul(0.12))).mul(WATER.stir * STEP).div(U.wash.add(1)));
      for (let i = 0; i < SLOTS; i++) {
        const q = p.sub(U.push.element(i).xy.mul(U.asp)).toVar();
        const s = U.shape.element(i);
        v.addAssign(s.zw.mul(exp(dot(q, q).div(s.x.mul(s.x).mul(1.9).add(1e-6)).negate())).mul(STEP));
      }
      return vec4(cl(v, -3, 3), 0, 1);
    })());

    const divIn = read('divIn', flow.a);
    quadOf('div', vec4(
      at(divIn, 1, 0).x.sub(at(divIn, -1, 0).x).add(at(divIn, 0, 1).y).sub(at(divIn, 0, -1).y).div(U.rows).mul(0.5), 0, 0, 1,
    ));

    const pressIn = read('pressIn', press.a);
    const divTex = texture(div.texture);
    quadOf('press', vec4(
      at(pressIn, 1, 0).x.add(at(pressIn, -1, 0).x).add(at(pressIn, 0, 1).x).add(at(pressIn, 0, -1).x)
        .sub(divTex.sample(uv).level(0).x).mul(0.25), 0, 0, 1,
    ));

    const freeIn = read('freeIn', flow.a);
    const freePress = read('freePress', press.a);
    quadOf('free', S.Fn(() => {
      const v = freeIn.sample(uv).level(0).xy.sub(vec2(
        at(freePress, 1, 0).x.sub(at(freePress, -1, 0).x), at(freePress, 0, 1).x.sub(at(freePress, 0, -1).x),
      ).mul(U.rows.mul(0.5))).toVar();
      const p = uv.mul(U.asp).toVar();
      const all = v.toVar();
      for (let i = 0; i < SLOTS; i++) {
        const a = U.push.element(i);
        const core = U.shape.element(i).x.mul(1.1);
        const q = p.sub(a.xy.mul(U.asp)).toVar();
        const rr = dot(q, q).toVar();
        const way = q.div(sqrt(rr).add(1e-3));
        // uneven round the heart; an open one is a calmer window
        const at0 = U.salt.add(vec2(i * 0.37, i * 0.21)).toVar();
        // a closed one leans to a side or two and is torn by the place it lies in, so it is a plume and never a star
        const leans = smoothstep(0.3, 0.7, noise.sample(way.mul(0.045).add(at0).add(vec2(0, U.t.mul(0.03)))).level(0).r).mul(1.3).add(0.3);
        const torn = smoothstep(0.25, 0.75, noise.sample(p.mul(1.15).add(at0).add(vec2(U.t.mul(0.21), U.t.mul(-0.16)))).level(0).r).mul(1.9).add(0.1);
        const arms = leans.mul(torn);
        const calm = noise.sample(way.mul(0.11).add(at0).add(vec2(0, U.t.mul(0.03)))).level(0).r.mul(1.3).add(0.35);
        const lobes = mix(arms, calm, U.ink.element(i).z);
        all.addAssign(q.add(vec2(q.y.negate(), q.x).mul(a.w.mul(0.35))).mul(a.z).mul(lobes).div(rr.add(core.mul(core)).add(1e-6)));
      }
      all.addAssign(p.sub(U.eye.mul(U.asp)).mul(U.wash));
      return vec4(v, all);
    })());

    const dyeFlow = read('dyeFlow', flow.a);
    const dyeIn = read('dyeIn', dye.a);
    quadOf('dye', S.Fn(() => {
      const p = uv.mul(U.asp).toVar();
      const v = dyeFlow.sample(uv).level(0).zw.toVar();
      const fine = eddy(p, 0.9, 1.3).mul(0.6).add(eddy(p, 2.3, -1.9, 0.3, 0.7).mul(0.4));
      v.addAssign(fine.mul(min(length(v).mul(2), 1).mul(WATER.fine).add(0.006)).div(U.wash.mul(1.5).add(1)));
      const step = v.mul(STEP).div(U.asp).toVar();
      const from = uv.sub(step).toVar();
      const c = dyeIn.sample(from).level(0).toVar();
      c.a.assign(dyeIn.sample(uv.sub(step.mul(0.62))).level(0).a);
      // no ink flows in over the picture's edges
      const beyond = smoothstep(0.5, 0.501, max(abs(from.x.sub(0.5)), abs(from.y.sub(0.5))));
      c.assign(mix(c, vec4(0, c.g, U.over, 0), beyond));
      const thin = exp(U.wash.mul(WATER.washThin).add(WATER.thin).mul(-STEP));
      // the finer noise is read through the coarser one: its cells lie in rows, and drawn out they would be the teeth of a comb
      const large = noise.sample(p.mul(1.7).add(U.salt).add(vec2(U.t.mul(0.11), U.t.mul(-0.07)))).level(0).toVar();
      const q = p.add(large.gb.sub(0.5).mul(0.22)).toVar();
      const wob = large.r.mul(1.5).add(noise.sample(q.mul(3.1).add(vec2(U.t.mul(-0.4), U.t.mul(0.31)))).level(0).g.mul(0.7)).sub(1.1).toVar();
      const strands = smoothstep(0.3, 0.75, noise.sample(q.mul(0.95).add(vec2(U.t.mul(0.35), U.t.mul(-0.27)))).level(0).a).mul(1.5).add(0.25).toVar();
      // the wash eats it from its thin places, so it goes as veins
      c.r.assign(max(c.r.mul(thin).sub(U.wash.mul(WATER.veins * STEP).mul(strands)), 0));
      c.a.assign(max(c.a.mul(thin).sub(U.wash.mul(WATER.veins * STEP)), 0));
      // and the old picture opens in the same places: what lies near the eye would only grow under the wash and never leave
      c.b.assign(min(c.b.add(U.wash.mul(WATER.opens * STEP).mul(strands)), 1));
      for (let i = 0; i < SLOTS; i++) {
        const e = U.ink.element(i);
        const r = U.shape.element(i).x;
        const far = length(p.sub(U.push.element(i).xy.mul(U.asp))).add(mix(wob.mul(2.1), large.r.sub(0.5).mul(0.7), e.z).mul(r)).div(max(r, 1e-4)).toVar(); // a closed heart is ragged, an open one is a window
        const much = e.x.mul(strands);
        c.assign(mix(c, vec4(much, e.y, e.z, c.a), falls(0.25, 1, far).mul(e.w)));
        c.a.assign(mix(c.a, much.mul(0.8), falls(0, 1.5, far).mul(e.w).mul(0.8)));
      }
      return c;
    })());

    const mapFlow = read('mapFlow', flow.a);
    const mapIn = read('mapIn', map.a);
    quadOf('map', S.Fn(() => {
      const v = mapFlow.sample(uv).level(0).zw.mul(STEP).div(U.asp).toVar();
      const m = mapIn.sample(uv.sub(v)).level(0).sub(v.xyxy);
      return vec4(m.xy, m.zw.mul(Math.exp(-STEP / WATER.relax)));
    })());

    const softIn = read('softIn', dye.a);
    quadOf('soft', softIn.sample(uv).level(0));
    quadOf('copy', texture(picture.texture).sample(uv).level(0));
    quadOf('keep', texture(live.texture).sample(uv).level(0));

    const liveTex = texture(live.texture);
    const squared = (c) => c.mul(c);
    const softTex = texture(soft.texture);
    /** How the drag moves the old picture: whole for a small one, never far. */
    const pullOf = (m) => m.div(length(m).mul(2.2).add(1)).mul(U.hold);
    /** Where the new scene shows, from its share `b`: the old one is eaten from its thin places, and goes when the ink is let go of. */
    const openOf = (b, hole) => max(
      smoothstep(0.18, 0.82, b.add(U.erode.mul(hole.mul(1.3).add(0.35)))),
      smoothstep(0, 0.6, float(1).sub(U.hold).mul(1.6).sub(hole.mul(0.6))),
    );
    /** The two inks as they are lit: a palette's bright colours are deeper as ink. */
    const inkOf = (g) => mix(U.a, U.b, smoothstep(0.2, 0.8, g));

    const lightOld = read('lightOld', old);
    const lightMap = read('lightMap', map.a);
    quadOf('light', S.Fn(() => {
      const m = lightMap.sample(uv).level(0).xy.toVar();
      const pull = pullOf(m).toVar();
      const open = openOf(softTex.sample(uv).level(1).b, noise.sample(uv.add(m.mul(0.8)).mul(U.asp).mul(1.3)).level(2).r).mul(U.kick.w);
      const sum = vec3(0).toVar();
      const px = vec2(1).div(vec2(U.asp.x.mul(LIGHT_ROWS), LIGHT_ROWS));
      for (const [x, y] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) {
        const q = uv.add(px.mul(vec2(x, y)));
        sum.addAssign(mix(squared(lightOld.sample(q.add(pull)).level(3).rgb), squared(liveTex.sample(q).level(3).rgb), open));
      }
      const c = sum.mul(0.25).toVar();
      for (let i = 0; i < SLOTS; i++) {
        const q = uv.sub(U.push.element(i).xy).mul(U.asp);
        c.addAssign(U.b.mul(exp(dot(q, q).mul(-55)).mul(U.shape.element(i).y).mul(U.hold)));
      }
      return vec4(c, 1);
    })());

    const lightTex = texture(light.texture);
    const showDye = read('showDye', dye.a);
    const showMap = read('showMap', map.a);
    const showFlow = read('showFlow', flow.a);
    const showOld = read('showOld', old);
    const landDepth = Q.fine && camera && depth?.() ? read('showDepth', { texture: depth() }) : null;
    quadOf('show', S.Fn(() => {
      // the time since the last step, along the flow
      const here = uv.sub(showFlow.sample(uv).level(0).zw.mul(U.rest).div(U.asp)).toVar();
      const s = (x, y, l) => softTex.sample(here.add(vec2(x, y).div(U.asp))).level(l);
      const m = showMap.sample(here).level(0).toVar();
      const pull = pullOf(m.xy);
      const wide = s(0, 0, 1.2).toVar();
      const far = s(0, 0.006, 2).toVar();

      // the two scenes
      const sharp = showDye.sample(here).level(0).toVar();
      // read at the size the drag has left it; where the drag has drawn it out most it is even, or it is a row of teeth there
      const torn = uv.add(m.xy.mul(0.8)).mul(U.asp).toVar();
      const drawn = smoothstep(2, 7, length(S.fwidth(torn)).div(length(S.fwidth(uv.mul(U.asp))))).toVar();
      const hole = mix(noise.sample(torn.mul(1.3)).r, float(0.5), drawn);
      const open = openOf(mix(sharp.b, wide.b, 0.5), hole).mul(U.kick.w).toVar();
      let bend = vec2(0);
      if (Q.fine) {
        const e = 0.004;
        bend = vec2(s(-e, 0, 0.5).r.sub(s(e, 0, 0.5).r), s(0, -e, 0.5).r.sub(s(0, e, 0.5).r)).mul(0.03).mul(U.hold);
      }
      const c = mix(squared(showOld.sample(uv.add(pull)).rgb), squared(liveTex.sample(uv.add(bend)).level(0).rgb), open).toVar();

      // what lies round the ink takes its colour, and a thin glow of it hangs there
      if (Q.fine) {
        const cast = vec3(0).toVar();
        for (const [x, y] of [[0.05, 0.02], [-0.05, -0.02], [-0.02, 0.05], [0.02, -0.05]]) {
          const k = s(x, y, 3.2).toVar();
          cast.addAssign(inkOf(k.g).mul(min(k.r, 1)));
        }
        cast.mulAssign(U.hold.mul(0.25));
        c.assign(c.mul(cast.mul(LOOK.cast).add(1)).add(cast.mul(U.kick.x.mul(0.5).add(1)).mul(LOOK.glow)));
      }

      // a drop is a lamp in the scene, some way before the camera: the land under it takes its light, less with the distance and where
      // it turns away. After the change the depth is the new scene's, so the old picture takes none
      if (landDepth) {
        const spot = cl(uv.add(mix(pull, bend, open)), 0, 1).toVar();
        const { z: near0, w: far0 } = U.view;
        const ray = (v) => vec3(v.x.sub(0.5).mul(2).mul(U.view.x), float(0.5).sub(v.y).mul(2).mul(U.view.y), 1);
        const landAt = (v) => ray(v).mul(near0.mul(far0).div(far0.sub(landDepth.sample(v).level(0).x.mul(far0.sub(near0)))));
        const land = landAt(spot).toVar();
        // which way it faces, from two places beside it: they are texels apart, whatever the drag has done to the picture
        const beside = vec2(1).div(U.asp).mul(1 / 240).toVar();
        const face = S.normalize(S.cross(landAt(spot.add(vec2(beside.x, 0))).sub(land), landAt(spot.add(vec2(0, beside.y))).sub(land)).add(vec3(0, 1e-6, 0))).toVar();
        const sum = vec3(0).toVar();
        for (let i = 0; i < SLOTS; i++) {
          const l = U.lamp.element(i);
          const way = ray(l.xy).mul(LAMP.away).sub(land).toVar();
          const rr = dot(way, way).toVar();
          const near1 = float(1).div(rr.div(LAMP.reach * LAMP.reach).add(1));
          sum.addAssign(inkOf(l.w).mul(l.z).mul(near1.mul(near1)).mul(abs(dot(face, way)).div(sqrt(rr).add(1e-3)).mul(0.85).add(0.15)));
        }
        c.addAssign(sum.mul(c.mul(LAMP.lit).add(LAMP.bare)).mul(U.hold).mul(float(1).sub(U.kick.w.mul(float(1).sub(open)))));
      }

      // the light: behind the ink, wide round it, and where the scene is brightest from here (from above when it is even)
      const near = lightTex.sample(uv).level(1.5).rgb.toVar();
      const round = lightTex.sample(uv).level(3.5).rgb.toVar();
      const lum = (x, y) => dot(lightTex.sample(uv.add(vec2(x, y))).level(3).rgb, vec3(0.25, 0.6, 0.15));
      const to = vec2(lum(0.06, 0).sub(lum(-0.06, 0)), lum(0, 0.06).sub(lum(0, -0.06))).mul(6).add(vec2(0, -0.35)).toVar();
      to.divAssign(length(to).add(0.15));

      // the threads of the ink, along the way it was drawn out: ridges of noise at three sizes
      const q = uv.add(m.zw).mul(U.asp).toVar();
      // each size is read through the one before it and turned: the noise lies in rows, and rows drawn out are ribs
      const n1 = noise.sample(q.mul(0.8).add(U.salt)).toVar();
      const ridge = (v) => float(1).sub(abs(v.mul(2).sub(1)));
      const turned = (v) => vec2(v.x.mul(0.8).sub(v.y.mul(0.6)), v.x.mul(0.6).add(v.y.mul(0.8)));
      const q1 = turned(q.add(n1.xy.sub(0.5).mul(0.24))).toVar();
      const n2 = noise.sample(q1.mul(1.9).add(vec2(0.7, 0.1))).toVar();
      const q2 = turned(q1.add(n2.xy.sub(0.5).mul(0.1))).toVar();
      const r1 = ridge(n2.g);
      const r2 = ridge(noise.sample(q2.mul(2.4).add(vec2(0.3, 0.6))).r);
      const threads = smoothstep(0.35, 1, r1).mul(0.6).add(smoothstep(0.4, 1, r2).mul(0.4)).toVar();
      if (Q.fine) threads.addAssign(smoothstep(0.5, 1, ridge(noise.sample(q2.mul(6.1).add(vec2(0.1, 0.2))).g)).mul(0.22));

      // some of it lies deeper and is out of focus; ink gathers where the two scenes meet
      const depth = smoothstep(0.35, 0.7, n1.b).toVar();
      const much = mix(mix(sharp.r, wide.r, 0.35), far.r, depth.mul(0.8))
        .add(open.mul(float(1).sub(open)).mul(4 * LOOK.seam).mul(float(1).sub(U.erode.mul(0.6))).mul(smoothstep(0.25, 0.75, n1.a).mul(0.85).add(0.15)).mul(float(1).sub(drawn.mul(0.8))));
      const thick = much.mul(threads.mul(LOOK.threads).add(LOOK.plain)).mul(mix(float(1), float(0.7), depth)).mul(LOOK.dense).mul(U.hold).toVar();
      const deep = far.a.mul(n1.a.mul(1.1).add(0.4)).mul(LOOK.deep).mul(U.hold).toVar();
      const ink = inkOf(wide.g).toVar();
      const inkDeep = inkOf(far.g);

      // what the ink between here and the light takes
      const way = (k, l) => s(to.x.mul(k), to.y.mul(k), l).r;
      const between = way(0.01, 0.2).mul(0.55).add(way(0.028, 1.5).mul(0.6)).toVar();
      if (Q.fine) between.addAssign(way(0.07, 3).mul(0.6));
      const lit = exp(between.mul(-LOOK.shade)).toVar();

      // the ink's shadow on the scene, on the side away from the light
      c.mulAssign(mix(float(1), lit, LOOK.shadow));
      c.assign(c.mul(exp(deep.negate().mul(vec3(1.1).sub(inkDeep.mul(0.7)))))
        .add(inkDeep.mul(round.mul(0.8).add(0.02)).mul(float(1).sub(exp(deep.negate()))).mul(exp(deep.mul(-0.7)))));
      // where it is thick its colour is deeper and purer, not darker
      const rich = ink.pow(vec3(thick.mul(0.35).add(0.75))).toVar();
      const through = near.mul(0.55).add(round.mul(0.75)).mul(exp(thick.mul(-LOOK.through)));
      // a warm ink needs more of it, or it is brown
      const own = U.kick.x.mul(LOOK.beat).add(LOOK.own).mul(max(ink.r.sub(ink.b), 0).mul(LOOK.warm).add(1));
      const on = round.mul(0.35).add(own).mul(lit).mul(1.3).mul(threads.sub(0.45).mul(0.9).add(1));
      c.assign(c.mul(exp(thick.negate().mul(vec3(1.2).sub(ink.mul(0.75)))))
        .add(rich.mul(through.add(on)).mul(float(1).sub(exp(thick.negate())))));
      c.addAssign(near.mul(mix(ink, vec3(1), 0.3)).mul(thick.mul(exp(thick.mul(-2.2)))).mul(lit).mul(LOOK.rim));
      // half a step of the picture's eight bits, so a soft shade has no bands
      const grain = S.fract(S.sin(dot(uv, vec2(1291.9, 7823.3))).mul(43758.5453)).sub(0.5).div(255);
      return vec4(sqrt(cl(c, 0, 1)).add(grain), 1);
    })());
  }

  const draw = (renderer, name, to) => {
    renderer.setRenderTarget(to);
    quads[name].render(renderer);
  };
  const swap = (p) => {
    const { a } = p;
    p.a = p.b;
    p.b = a;
  };

  /** The ink's own sizes, once, from the picture's shape. */
  function size(picture) {
    if (dye.a.width > 1) return;
    const aspect = picture.width / Math.max(1, picture.height);
    const wide = (rows) => Math.max(2, Math.round(rows * aspect));
    const rows = Math.min(Q.dye, picture.height);
    for (const t of [flow.a, flow.b, press.a, press.b, curl, div]) t.setSize(wide(Q.sim), Q.sim);
    for (const t of [dye.a, dye.b]) t.setSize(wide(rows), rows);
    for (const t of [soft, map.a, map.b]) t.setSize(wide(rows / 2), Math.max(2, Math.round(rows / 2)));
    light.setSize(wide(LIGHT_ROWS), LIGHT_ROWS);
    U.cell.value.set(1 / flow.a.width, 1 / Q.sim);
  }

  /** Still water, no ink. */
  function clear(renderer) {
    renderer.getClearColor(clearColour);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    for (const t of [flow.a, press.a, dye.a, map.a]) {
      renderer.setRenderTarget(t);
      renderer.clear();
    }
    renderer.setClearColor(clearColour, alpha);
  }

  const put = (list, from) => {
    for (let i = 0; i < SLOTS; i++) list.array[i].set(from[i * 4], from[i * 4 + 1], from[i * 4 + 2], from[i * 4 + 3]);
  };

  /** One step of the water and the ink. */
  function step(renderer) {
    steps++;
    const t = steps * STEP;
    drive(drives, state.drops, t / state.beat, state.change, state.strength);
    put(U.ink, drives.ink);
    put(U.push, drives.push);
    put(U.shape, drives.shape);
    put(U.lamp, drives.lamp);
    U.t.value = t;
    U.wash.value = drives.wash / state.beat;
    U.erode.value = drives.erode;
    U.over.value = drives.over;
    U.eye.value.set(drives.eye[0], drives.eye[1]);
    n.curlIn.value = flow.a.texture;
    draw(renderer, 'curl', curl);
    n.speedIn.value = flow.a.texture;
    n.speedDye.value = dye.a.texture;
    draw(renderer, 'speed', flow.b);
    swap(flow);
    n.divIn.value = flow.a.texture;
    draw(renderer, 'div', div);
    for (let i = 0; i < Q.rounds; i++) {
      n.pressIn.value = press.a.texture;
      draw(renderer, 'press', press.b);
      swap(press);
    }
    n.freeIn.value = flow.a.texture;
    n.freePress.value = press.a.texture;
    draw(renderer, 'free', flow.b);
    swap(flow);
    n.dyeFlow.value = flow.a.texture;
    n.dyeIn.value = dye.a.texture;
    draw(renderer, 'dye', dye.b);
    swap(dye);
    n.mapFlow.value = flow.a.texture;
    n.mapIn.value = map.a.texture;
    draw(renderer, 'map', map.b);
    swap(map);
  }

  return {
    state,
    /** Set by the caller once `warmSteps` have compiled: nothing is drawn before. */
    ready: false,
    /** What makes the ink ready, one part a function, each run under a compile's renderer: the noise tiles, then the draw of
     * each material into the kind of target it draws to. */
    warmSteps(renderer, picture) {
      const rng = mulberry(hashStr('ink:tiles'));
      const makes = [
        ...[16, 16, 8, 32].map((cells, ch) => () => noiseInto(noiseData, ch, cells, rng)),
        ...[0, 2].map((ch) => () => curlInto(curlData, ch, rng, T.DataUtils.toHalfFloat)),
        () => { build(picture); size(picture); },
      ];
      const into = {
        curl, speed: flow.b, div, press: press.b, free: flow.b, dye: dye.b, map: map.b, soft, copy: live, keep: old, light, show: picture,
      };
      return [...makes, ...Object.keys(into).map((name) => () => draw(renderer, name, into[name]))];
    },
    /** Before the chain draws over the last picture: at the change, hold it. */
    before(renderer) {
      if (!state.on || !state.switched) {
        held = false;
        return;
      }
      if (held || !fresh || !this.ready) return;
      if (old.width !== live.width || old.height !== live.height) old.setSize(live.width, live.height);
      draw(renderer, 'keep', old);
      renderer.setRenderTarget(null);
      held = true;
    },
    /** After the chain drew its picture into `picture`: the ink over it. */
    draw(renderer, picture) {
      if (!state.on || !this.ready || !state.drops || (state.switched && !held)) {
        fresh = false;
        running = null;
        return;
      }
      const { autoClear } = renderer;
      renderer.autoClear = false;
      U.asp.value.set(picture.width / Math.max(1, picture.height), 1);
      U.hold.value = state.hold;
      const beats = state.age / state.beat;
      U.kick.value.set(Math.exp(-(beats - Math.floor(beats)) * 4.5) * state.strength, 0, 0, state.switched ? 1 : 0);
      U.a.value.copy(state.colours[0]);
      U.b.value.copy(state.colours[1]);
      const owed = Math.floor(state.age / STEP + 1e-6);
      // another ink, or an earlier moment of this one: from the start
      if (running !== state.seed || owed < steps) {
        running = state.seed;
        const rng = mulberry(hashStr(`ink:salt:${state.seed}`));
        U.salt.value.set(rng(), rng());
        steps = 0;
        clear(renderer);
      }
      for (let i = 0; steps < owed && (state.whole || i < STEPS_MOST); i++) step(renderer);
      U.rest.value = Math.min(STEP, Math.max(0, state.age - steps * STEP));
      if (live.width !== picture.width || live.height !== picture.height) live.setSize(picture.width, picture.height);
      draw(renderer, 'copy', live);
      const behind = state.switched ? old.texture : live.texture;
      n.softIn.value = dye.a.texture;
      draw(renderer, 'soft', soft);
      n.lightOld.value = behind;
      n.lightMap.value = map.a.texture;
      draw(renderer, 'light', light);
      n.showDye.value = dye.a.texture;
      n.showMap.value = map.a.texture;
      n.showFlow.value = flow.a.texture;
      n.showOld.value = behind;
      if (n.showDepth) {
        n.showDepth.value = depth() ?? n.showDepth.value;
        const m = camera.projectionMatrix.elements;
        U.view.value.set(1 / m[0], 1 / m[5], camera.near, camera.far);
      }
      draw(renderer, 'show', picture);
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(null);
      fresh = true;
    },
    /** For the checks: the steps run, whether the old picture is held, and the ink's target. */
    probe: () => ({ steps, held, running, quality, dye: dye.a, bytes: targets.reduce((sum, t) => sum + t.width * t.height * (t.texture.type === T.HalfFloatType ? 8 : 4), 0) }),
    dispose() {
      for (const quad of Object.values(quads)) quad.material.dispose();
      for (const t of targets) t.dispose();
      noiseTex?.dispose();
      curlTex?.dispose();
    },
  };
}
