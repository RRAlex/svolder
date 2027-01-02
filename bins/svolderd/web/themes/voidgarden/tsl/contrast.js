/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The picture's contrast, the last step before the grain. Only the light changes: every colour, shade and detail stays.
//   - The veil comes off as light: what lies over everything in a place, its darkest points too (haze, bloom,
//     halation). Black is black.
//   - One smooth curve for the whole picture: its lights hold, what lies below them sinks toward `AIM`. It follows two
//     numbers of the picture (where its lights are, its middle) over about a second, so a flash on the beat stays a
//     flash; the curve is worked out at each point itself, so nothing gets a halo.
//   - The sky and the far distance sink a little further where little is drawn in them; a large quiet bright area steps
//     back a little.
//   - The fine details of the dark get back what the flat foot of the curve would take from them.
// With `one` above 0 the same picture goes darker and keeps one colour (`one` 1: that alone): the first of `colours`,
// or where the picture hardly has that one the other of them it has most of.
//
// A hit that gives the whole frame its colour (a white flash) goes out as it came: `full` says how far it does.
//
//   createContrast({ T, S, renderer, picture, depth, camera, colours, full })
//     `follow({ on, one, dt, fresh })`   before a draw: `on` (false: the picture goes out as it came), `one` (0 to 1),
//                       `dt` the seconds since the last draw (null: a still, which takes its own numbers at once),
//                       `fresh` on a new scene's first picture (the next 2 s follow faster: the change itself may have
//                       hidden the picture). A nearly black or white picture tells nothing: the numbers stay as they
//                       were.
//     `draw(w, h)`      the small maps of the picture (`w` x `h` points), before the last pass reads them
//     `finish(c, p)`    the node: the colour the screen gets for the colour `c` of the picture at `p`
//     `read()`          for the checks: a promise of `{ top, middle, bend, kept, sizes }` of the last draw
//     `uniforms`, `dispose()`
//   PACE, mapSizes(w, h)
//
// The maps are as large whatever the picture's size, so their cost is fixed: `small` (the longer side 240 points: the
// light of a block, the darkest in it, how much is drawn in it, how much of it is far away), `near` (120: the same,
// softened over 3 % of the picture's longer side), `wide` (30: over 12 %, and the block's light to the eighth power),
// `key` (one point: the two numbers and the curve's exponent), `place` (120: what the last pass needs of them all),
// `kept` (one point: the hue that stays, `pick` the one it turns to).
// Light is OKLab's lightness, a cube root: `LUM` are the weights that give it from linear colour to within 0.005.

import { near as part } from '../num.js';

const LONG = 240;
const AIM = 0.33;
const LUM = Object.freeze([0.2503, 0.6564, 0.0933]);
/** The near map's 8 x 8 reads, 2.3 points of `small` apart, a bell of 4.21 points. */
const NEAR = Object.freeze({ taps: 8, step: 2.3, soft: 0.02821 });
/** The wide map's 12 x 12 reads, 3.2 points of `near` apart, a bell of 8.42 points. */
const WIDE = Object.freeze({ taps: 12, step: 3.2, soft: 0.00705 });

/** How fast the two numbers follow the picture (e-folds a second), how fast in a new scene's first seconds, and how
 * fast the kept hue turns. */
export const PACE = Object.freeze({ follow: 1.1, fresh: 6, freshS: 2, turn: 2 });
/** The share of the picture that has to wear the first colour for it to be the one that stays, and under which the one
 * that stays is let go. */
const WORN = 0.05;
const GONE = 0.015;

/** The sizes of the maps of a picture of `w` x `h` points, as [width, height]. */
export function mapSizes(w, h) {
  const long = Math.max(w, h, 1);
  const size = (most) => [Math.max(1, Math.round((most * w) / long)), Math.max(1, Math.round((most * h) / long))];
  return { small: size(LONG), near: size(LONG / 2), wide: size(LONG / 8) };
}

export function createContrast({
  T, S, renderer, picture, depth, camera, colours, full,
}) {
  const {
    Fn, If, Loop, abs, dot, exp, exp2, float, log2, max, min, smoothstep, uniform, uv, vec2, vec3, vec4,
  } = S;
  const uniforms = { on: uniform(1), one: uniform(0), rate: uniform(1), turn: uniform(1) };
  const cell = uniform(new T.Vector2(1 / LONG, 1 / LONG)); // a point of `small`, as a share of the picture
  const clamp = (x, a, b) => S.clamp(x, a, b);
  const at = (tex, p) => tex.sample(p).level(0);
  // c to the power 2.2, to within 0.002
  const linear = (c) => max(c.mul(c.mul(c.mul(0.2206).add(0.8068)).sub(0.0232)), 0);
  const cube = (x) => x.mul(x).mul(x);
  const root = (x) => S.pow(max(x, 0), 1 / 3);
  const veil = (floor) => cube(min(floor, 0.3).mul(0.8));

  const passes = [];
  const pass = (node, blend = false) => {
    const target = new T.RenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false });
    const material = new T.NodeMaterial();
    material.fragmentNode = Fn(node)();
    material.depthTest = false;
    material.depthWrite = false;
    material.transparent = blend;
    const made = { target, material, quad: new T.QuadMesh(material), texture: S.texture(target.texture) };
    passes.push(made);
    return made;
  };

  const small = pass(() => {
    const p = uv();
    const eighth = cell.mul(0.125);
    const lights = [[-3, -3], [-1, -1], [1, -3], [3, -1], [-3, 1], [-1, 3], [1, 1], [3, 3]]
      .map(([x, y]) => linear(at(picture, p.add(eighth.mul(vec2(x, y)))).rgb))
      .map((c) => root(dot(c, vec3(0.2126, 0.7152, 0.0722))).toVar());
    const mean = lights.reduce((a, b) => a.add(b)).mul(0.125).toVar();
    const { near: n, far: f } = camera;
    const away = [[-2, -2], [2, -2], [-2, 2], [2, 2]]
      .map(([x, y]) => at(depth, p.add(eighth.mul(vec2(x, y)))).x)
      .map((z) => smoothstep(0.4, 0.9, float(n).div(float(f).sub(z.mul(f - n)))))
      .reduce((a, b) => a.add(b)).mul(0.25);
    const spread = lights.map((l) => abs(l.sub(mean))).reduce((a, b) => a.add(b)).mul(0.125);
    return vec4(mean, lights.reduce((a, b) => min(a, b)), spread, away);
  });

  const near = pass(() => {
    const p = uv();
    const sum = vec3(0, 0, 0).toVar();
    const low = float(1).toVar();
    const drawn = float(0).toVar();
    const first = (NEAR.taps - 1) * 0.5 * NEAR.step;
    const over = [
      { start: 0, end: NEAR.taps, type: 'int', name: 'nx' },
      { start: 0, end: NEAR.taps, type: 'int', name: 'ny' },
    ];
    Loop(...over, ({ nx, ny }) => {
      const o = vec2(float(nx), float(ny)).mul(NEAR.step).sub(first).toVar();
      const t = at(small.texture, p.add(o.mul(cell))).toVar();
      sum.addAssign(vec3(t.r, t.a, 1).mul(exp(dot(o, o).mul(-NEAR.soft))));
      If(max(abs(o.x), abs(o.y)).lessThan(NEAR.step * 2), () => { // the sixteen in the middle
        low.assign(min(low, t.g));
        drawn.addAssign(t.b.mul(1.25 / 16));
      });
    });
    const soft = sum.xy.div(sum.z).toVar();
    // what is drawn: how far two points across from each other, taken together, are from the place's light
    // (an even slope, as in a sky, is none)
    Loop({ start: 0, end: 4, type: 'int', name: 'dx' }, { start: 0, end: 2, type: 'int', name: 'dy' }, ({ dx, dy }) => {
      const o = vec2(float(dx), float(dy)).sub(1.5).mul(cell.mul(NEAR.step)).toVar();
      const pair = at(small.texture, p.add(o)).r.add(at(small.texture, p.sub(o)).r);
      drawn.addAssign(abs(pair.sub(soft.x.mul(2))).mul(0.75 / 8));
    });
    return vec4(soft.x, low, drawn, soft.y);
  });

  const wide = pass(() => {
    const p = uv();
    const sum = vec4(0, 0, 0, 0).toVar();
    const first = (WIDE.taps - 1) * 0.5 * WIDE.step;
    const over = [
      { start: 0, end: WIDE.taps, type: 'int', name: 'wx' },
      { start: 0, end: WIDE.taps, type: 'int', name: 'wy' },
    ];
    Loop(...over, ({ wx, wy }) => {
      const o = vec2(float(wx), float(wy)).mul(WIDE.step).sub(first).toVar();
      sum.addAssign(vec4(at(near.texture, p.add(o.mul(cell).mul(2))).rgb, 1).mul(exp(dot(o, o).mul(-WIDE.soft))));
    });
    const own = float(0).toVar();
    for (const x of [-3, -1, 1, 3]) {
      for (const y of [-3, -1, 1, 3]) {
        own.addAssign(S.pow(at(small.texture, p.add(cell.mul(vec2(x, y)))).r, 8).mul(1 / 16));
      }
    }
    return vec4(sum.rgb.div(sum.w), own);
  });

  // where the picture's lights are (as a logarithm to the base 2), its middle, and the exponent that brings the middle
  // to `AIM` while the lights hold
  const key = pass(() => {
    const sum = vec2(0, 0).toVar();
    const over = [
      { start: 0, end: 16, type: 'int', name: 'kx' },
      { start: 0, end: 9, type: 'int', name: 'ky' },
    ];
    Loop(...over, ({ kx, ky }) => {
      const p = vec2(float(kx).add(0.5).div(16), float(ky).add(0.5).div(9)).toVar();
      const w = at(wide.texture, p).toVar();
      sum.addAssign(vec2(w.a, S.sqrt(root(cube(at(near.texture, p).r).sub(veil(w.g))))));
    });
    const mean = sum.div(144).toVar();
    const lights = S.pow(max(mean.x, 1e-6), 0.125).mul(1.155).toVar();
    const top = clamp(lights, 0.55, 0.97).toVar();
    const middle = max(mean.y.mul(mean.y).mul(0.99), 0.02).toVar();
    const bend = clamp(S.log(float(AIM).div(top)).div(S.log(min(middle.div(top), 0.97))), 1, 2.4);
    // (black and white tell nothing)
    const tells = smoothstep(0.25, 0.4, lights).mul(smoothstep(0.9, 0.97, middle).oneMinus());
    const now = S.select(uniforms.rate.greaterThanEqual(1), float(1), uniforms.rate.mul(tells));
    return vec4(log2(top), middle, S.select(middle.greaterThan(AIM), bend, float(1)), now);
  }, true);
  const keyNow = () => at(key.texture, vec2(0.5, 0.5));

  // the veil, the curve's exponent and its offset (the curve in logarithms: light' = exponent x light + offset), the
  // place's own light without the veil
  const place = pass(() => {
    const p = uv();
    const n = at(near.texture, p).toVar();
    const w = at(wide.texture, p).toVar();
    const k = keyNow().toVar();
    const off = veil(w.g).toVar();
    const base = max(root(cube(n.r).sub(off)), 0.001).toVar();
    const around = root(cube(w.r).sub(off)).toVar();
    const quiet = smoothstep(0.008, 0.042, w.b).oneMinus().toVar();
    const behind = quiet.mul(smoothstep(0.5, 1.1, around.div(max(k.y, 0.05))).mul(0.7).oneMinus());
    // (a planet's rings are far away too, but they are drawn: they keep their light)
    const sky = n.a.mul(quiet.mul(0.9).add(0.1)).toVar();
    const back = behind.mul(0.4).mul(min(k.z.sub(1).mul(2).add(0.3), 1));
    const all = k.z.add(back).add(sky.mul(0.45).mul(smoothstep(0.2, 0.34, k.y))).toVar();
    const e = all.add(all.mul(0.25).add(0.45).mul(uniforms.one)).toVar();
    const lb = log2(base).toVar();
    const curved = exp2(min(e.mul(lb.sub(k.x)).add(k.x), lb)).toVar();
    const want = curved.add(base.sub(around).mul(0.15).mul(smoothstep(0.02, 0.25, curved)))
      .mul(smoothstep(0.45, 0.85, around).mul(quiet.mul(0.12).add(sky.mul(0.2))).oneMinus());
    return vec4(off, e, k.x.mul(e.oneMinus()).add(clamp(log2(max(want, 0.001).div(max(curved, 0.001))), -1, 1)), base);
  });

  const TO_LMS = [
    vec3(0.4122214708, 0.5363325363, 0.0514459929),
    vec3(0.2119034982, 0.6806995451, 0.1073969566),
    vec3(0.0883024619, 0.2817188376, 0.6299787005),
  ];
  /** OKLab's two colour numbers of the linear colour `c`. */
  const hueOf = (c) => {
    const r = S.pow(max(vec3(...TO_LMS.map((row) => dot(c, row))), 0), vec3(1 / 3)).toVar();
    const a = dot(r, vec3(1.9779984951, -2.428592205, 0.4505937099));
    return vec2(a, dot(r, vec3(0.0259040371, 0.7827717662, -0.808675766)));
  };
  /** How much of a colour with the numbers `own` has the hue `kept` (a length of 1, or less while it turns): 1 the
   * same, 0 another or none. */
  const shares = (own, kept) => {
    const size = S.length(own).toVar();
    return smoothstep(0.35, 0.88, dot(own, kept).div(max(size, 1e-4))).mul(smoothstep(0.03, 0.1, size));
  };

  // the hue to stay: the one that stays already, as long as some of the picture wears it; else the first colour where
  // enough of it does, else the one most of it wears
  const pick = pass(() => {
    const was = at(kept.texture, vec2(0.5, 0.5)).xy.toVar();
    const hues = colours.map((c) => { const h = hueOf(c).toVar(); return h.div(max(S.length(h), 0.02)).toVar(); });
    const worn = vec4(0, 0, 0, 0).toVar();
    const over = [
      { start: 0, end: 16, type: 'int', name: 'hx' },
      { start: 0, end: 9, type: 'int', name: 'hy' },
    ];
    Loop(...over, ({ hx, hy }) => {
      const own = hueOf(linear(at(picture, vec2(float(hx).add(0.5).div(16), float(hy).add(0.5).div(9))).rgb)).toVar();
      worn.addAssign(vec4(...[...hues, was].map((h) => shares(own, h))).mul(1 / 144));
    });
    const other = S.select(worn.y.greaterThanEqual(worn.z), hues[1], hues[2]);
    const best = S.select(worn.x.greaterThan(WORN), hues[0], other);
    // (one on its way to another is shorter than 1 and is picked again, so that a turn goes all the way)
    const stays = uniforms.turn.lessThan(1).and(worn.w.greaterThan(GONE)).and(S.length(was).greaterThan(0.99));
    return vec4(S.select(stays, was.div(max(S.length(was), 0.02)), best), 0, 1);
  });
  const kept = pass(() => vec4(at(pick.texture, vec2(0.5, 0.5)).xy, 0, uniforms.turn), true);

  const finish = Fn(([c, p]) => {
    const out = c.toVar();
    If(uniforms.on.greaterThan(0), () => {
      const q = at(place.texture, p).toVar();
      const lin = linear(c).toVar();
      const light3 = max(dot(lin, vec3(...LUM)), 1e-6).toVar();
      const lv = log2(max(light3.sub(q.x), 1e-7)).div(3).toVar(); // the point's light without the veil, as a logarithm
      const here = exp2(lv).toVar();
      // the curve below the lights, the light itself above them
      const light = exp2(min(q.y.mul(lv).add(q.z), lv.add(q.z).sub(keyNow().x.mul(q.y.oneMinus())))).toVar();
      const fine = here.sub(q.w).toVar();
      light.addAssign(max(float(0.95).sub(q.y.mul(light).div(here)), 0).mul(fine).div(abs(fine).mul(10).add(1)));
      light.assign(clamp(light, 1e-4, 1));
      // the colour goes with the light, a little less far: both are powers of how much light the point keeps
      const ll = log2(light).toVar();
      const keeps = exp2(max(ll.sub(log2(light3).div(3)), -5.6).mul(0.4545)).toVar();
      const grey = cube(exp2(ll.mul(0.4545))).toVar(); // (the grey of this light, as the screen takes it)
      const mid = smoothstep(0.4, 0.65, light).mul(smoothstep(0.85, 0.97, light).oneMinus());
      const rich = mid.mul(0.08).add(1).div(keeps).toVar();
      If(uniforms.one.greaterThan(0), () => {
        const held = shares(hueOf(lin), at(kept.texture, vec2(0.5, 0.5)).xy);
        rich.mulAssign(held.mul(0.95).sub(0.88).mul(uniforms.one).add(1));
      });
      const far = c.mul(cube(keeps).mul(rich)).sub(grey.mul(rich)).toVar(); // how far the colour is from that grey
      // what the screen cannot show loses colour, not light
      const over = max(far.r, max(far.g, far.b));
      const under = min(far.r, min(far.g, far.b)).negate();
      const fits = min(grey.oneMinus().div(max(over, 1e-4)), grey.div(max(under, 1e-4)));
      out.assign(S.mix(clamp(far.mul(min(1, fits)).add(grey), 0, 1), c, full));
    });
    return out;
  });

  const maps = [small, near, wide, key, place];
  const hue = [pick, kept];
  let drawn = false;
  const picSize = { w: -1, h: -1 }; // the picture's size the maps have
  const fit = (made, [x, y]) => { if (made.target.width !== x || made.target.height !== y) made.target.setSize(x, y); };
  let age = Infinity; // seconds since the scene's first picture
  return {
    uniforms,
    follow({ on = true, one = 0, dt = null, fresh = false } = {}) {
      if (fresh) age = 0;
      const quick = age < PACE.freshS;
      age += dt ?? 0;
      uniforms.on.value = on ? 1 : 0;
      uniforms.rate.value = dt === null ? 1 : part(dt, quick ? PACE.fresh : PACE.follow);
      uniforms.turn.value = dt === null || uniforms.one.value <= 0 ? 1 : part(dt, quick ? PACE.fresh : PACE.turn);
      uniforms.one.value = one;
    },
    draw(w, h) {
      if (drawn && uniforms.on.value <= 0) return;
      if (!drawn) { uniforms.rate.value = 1; uniforms.turn.value = 1; } // (nothing to go on from)
      if (w !== picSize.w || h !== picSize.h) {
        Object.assign(picSize, { w, h });
        const size = mapSizes(w, h);
        fit(small, size.small);
        fit(near, size.near);
        fit(wide, size.wide);
        fit(place, size.near);
        cell.value.set(1 / size.small[0], 1 / size.small[1]);
      }
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      for (const made of maps) {
        renderer.setRenderTarget(made.target);
        made.quad.render(renderer);
      }
      if (uniforms.one.value > 0 || !drawn) { // (the first time it is only made ready)
        for (const made of hue) {
          renderer.setRenderTarget(made.target);
          made.quad.render(renderer);
        }
      }
      drawn = true;
      renderer.setRenderTarget(null);
      renderer.autoClear = auto;
    },
    finish,
    async read() {
      const one = async (made) => {
        const texel = await renderer.readRenderTargetPixelsAsync(made.target, 0, 0, 1, 1);
        return Array.from(texel).slice(0, 4).map((x) => T.DataUtils.fromHalfFloat(x));
      };
      const [[top, middle, bend], [a, b]] = [await one(key), await one(kept)];
      const size = ({ target }) => [target.width, target.height];
      const sizes = { small: size(small), near: size(near), wide: size(wide), place: size(place) };
      return { top: 2 ** top, middle, bend, kept: [a, b], sizes };
    },
    dispose() {
      for (const made of passes) {
        made.target.dispose();
        made.material.dispose();
      }
    },
  };
}
