/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The second colour of a drawn place. The haze wears the sky's low band, so under a red sky everything behind it is red. Here what lies in
// shade, and the haze between the near and the far, turns to the colour of the track's set that stands furthest from the sky's; what the sun
// lights keeps the sun's, and the far end keeps the sky's, so the land still ends in it. Only the hue goes over, the brightness stays.
//
//   opposite(to, from, list)   writes into `to` the colour of `list` whose hue stands furthest from that of `from` (a dull one counts less), at a
//                          brightness of one; between two that stand equally far it goes over smoothly
//   createShades(kit)      `{ other, finish(col, p, V, dist, mist, alpha, most) }`: `other` the colour as a node, at a brightness of one;
//                          `finish` is the kit's with the second colour in it, `most` how much of it at most
//   snowTones(light, list, out)   the colours of snow under the light `light` in a scene of the colours `list` (all linear `{ r, g, b }`): five steps
//                          `[L, C, h]` from its deepest shade to what the light falls on. Snow has no colour of its own: what is lit has the light's,
//                          what is not has the colour of the set that stands furthest from it, as cold as a shade on snow is, and between the two it goes
//                          round the wheel, so nothing between them is grey
//   createSnow(kit, light, list)  the same as a node: `ramp(t)`, 0 the deepest shade to 1 full light (`light`), at a brightness of one; `light()` and `list()` give the
//                          colours as they are when it is drawn
//   iceTones(first, second)   the two hues of ice in a scene of the colours `first` and `second`: the first one's among the cold hues, the second one's a good way
//                          from it, up to mint and rose
//   caveTones(list)        the hues of an ice cave in a scene of the colours `list`: two ices far from each other, emerald to violet, a warm one for the lamps
//                          behind them, and the snow's
//   createCaveIce(kit, list)  `{ nodes, step(t), rest() }`: the same as four nodes, worked out at each step; `t` the place's time, `rest` for a visit's beginning
//   `createIce` and `createSnow` too go over to new colours within a second: `step(dt)` every frame, `rest()` for a visit's beginning
//   createDyed(kit, first, second)  the colour `first`, or `second` where that one is pale, as a node
//   vivid(S, c, k)         `c` as bright as it is, with `k` times the colour
//   held(S, c, k)          `c` no brighter than the screen shows it in its colour
//   createIce(kit, first, second)  the same as two nodes: what the ice lets through a unit deep, the strongest channel at one
//
import { hueGap, hueTurn, linearToLab, luma, oklchLinear, wrap } from '../palette.js';
import { mod } from '../num.js';

/** How much of the shade goes over at most; under which brightness all of it is shade and over which none; where the far end begins and is whole, units;
 * how dull the colour is made; how sharply the furthest is chosen. */
export const SHADES = Object.freeze({ most: 0.68, dark: 0.02, light: 0.36, near: 150, far: 330, white: 0.2, sharp: 10 });

function hueOf({ r, g, b }) {
  const hi = Math.max(r, g, b);
  const d = hi - Math.min(r, g, b);
  if (d < 1e-6) return { hue: 0, dull: 1 };
  const hue = hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d;
  return { hue: mod(hue / 6, 1), dull: 1 - d / hi };
}
export function opposite(to, from, list) {
  const at = hueOf(from).hue;
  let sum = 0;
  to.x = 0;
  to.y = 0;
  to.z = 0;
  for (const c of list) {
    const { hue, dull } = hueOf(c);
    const away = Math.abs((((hue - at) % 1) + 1.5) % 1 - 0.5) * 2 * (1 - 0.7 * dull);
    const w = away ** SHADES.sharp + 1e-12;
    const k = w / Math.max(luma(c), 1e-4);
    to.x += c.r * k;
    to.y += c.g * k;
    to.z += c.b * k;
    sum += w;
  }
  const { white } = SHADES;
  for (const n of ['x', 'y', 'z']) to[n] = (to[n] / sum) * (1 - white) + white;
  return to;
}

export function createShades(kit) {
  const { S, T, sh: { env }, u, sst } = kit;
  const { dot, float, mix, vec3, vec4 } = S;
  const LUMA = vec3(0.2126, 0.7152, 0.0722);
  const haze = new T.Color();
  // (read when it is drawn: the sky sets a visit's light after the land's own step)
  const other = S.uniform(new T.Vector3(1, 1, 1)).onRenderUpdate((_, self) => {
    haze.copy(env.horC.value).lerp(env.midC.value, 0.4);
    opposite(self.value, haze, [u.colAccent.value, u.colA.value, u.colB.value, env.light2C.value]);
  });
  return {
    other,
    finish(col, p, V, dist, mist, alpha = null, most = SHADES.most) {
      const seen = kit.finish(col, p, V, dist, mist, alpha).toVar();
      const lum = dot(seen.xyz, LUMA).toVar();
      const share = sst(SHADES.light, SHADES.dark, lum).mul(sst(SHADES.far, SHADES.near, dist)).mul(float(most));
      return vec4(mix(seen.xyz, other.mul(lum), share), seen.w);
    },
  };
}

/** Snow's five steps: how light and how strong each is, how far it is on the way from the shade's hue (0) to the light's (1); how far apart the two stand
 * at the least, degrees; the hues a shade on snow can have (a brown one is sand, a green one grass): `reach` to each side of `cold`. */
export const SNOW = Object.freeze({
  steps: Object.freeze([[0.5, 0.12, -0.05], [0.6, 0.115, 0.1], [0.7, 0.11, 0.42], [0.8, 0.1, 0.74], [0.87, 0.094, 1]]), apart: 75, cold: 268, reach: 62, sharp: 6,
});
/** The hue a light gives snow by its own: a gold gives rose (a golden snow is sand), a green mint (or it is a meadow), what lies between the two a violet or a blue. */
const LIT = Object.freeze([[0, 356], [35, 352], [80, 346], [98, 336], [126, 160], [150, 166], [180, 180], [345, 345], [360, 356]]);
/** `[C, h]` in OKLCH of a linear colour, whatever its brightness: that of the same colour at a brightness of a half. */
function hueAt({ r, g, b }) {
  const k = 0.5 / Math.max(luma({ r, g, b }), 1e-5);
  const [, x, y] = linearToLab(k * r, k * g, k * b, []);
  return [Math.hypot(x, y), wrap((Math.atan2(y, x) * 180) / Math.PI)];
}
/** Where on the wheel the hues lie, each `[weight, hue]`. */
const middle = (list) => {
  let [x, y] = [0, 0];
  for (const [w, h] of list) { x += w * Math.cos((h * Math.PI) / 180); y += w * Math.sin((h * Math.PI) / 180); }
  return wrap((Math.atan2(y, x) * 180) / Math.PI);
};
/** The shade a colour of the hue `h` gives on snow: its own among the cold ones and up to the rose, what is warm the nearer end of them, a yellow the blue across from it. */
const cooled = (h, reach = SNOW.reach) => { const d = hueTurn(SNOW.cold, h); return SNOW.cold + Math.sign(d) * Math.min(Math.abs(d), reach, ((180 - Math.abs(d)) / 50) * reach); };
export function snowTones(light, list, out = []) {
  const [, sun] = hueAt(light);
  const next = Math.max(1, LIT.findIndex(([from]) => from >= sun));
  const [[from, to], [from1, to1]] = [LIT[next - 1], LIT[next]];
  const lit = wrap(to + ((to1 - to) * (sun - from)) / (from1 - from));
  const own = list.map(hueAt);
  let shade = cooled(middle(own.map(([C, h]) => [(hueGap(h, lit) / 180) ** SNOW.sharp * Math.min(1, C / 0.09) + 1e-9, h])));
  const gap = hueTurn(lit, shade);
  if (Math.abs(gap) < SNOW.apart) {
    // (to the side it is on, or if no cold hue is there to the other)
    const to = [1, -1].map((side) => lit + side * SNOW.apart).sort((a, b) => Math.abs(hueTurn(shade, a)) - Math.abs(hueTurn(shade, b)));
    shade = to.find((h) => hueGap(h, SNOW.cold) <= SNOW.reach) ?? to[0];
  }
  // (the shorter way round from the shade to the light, but not over the greens and yellows if the other one is not much longer)
  let over = hueTurn(shade, lit);
  const back = over - 360 * (Math.sign(over) || 1);
  if (over * hueTurn(shade, 115) > 0 && Math.abs(hueTurn(shade, 115)) < Math.abs(over) && Math.abs(back) < 250) over = back;
  const strong = Math.min(1.15, Math.max(0.85, 0.7 + 3 * (own.reduce((sum, [C]) => sum + C, 0) / own.length)));
  SNOW.steps.forEach(([L, C, k], i) => {
    const h = wrap(shade + over * k);
    // (a green or a yellow between the two is only a breath; where the light itself is mint it has to be a full one, or it is white)
    const mint = k < 1 ? 0 : Math.max(0, 1 - hueGap(h, 160) / 40);
    out[i] = [L - 0.05 * mint, C * strong * (k < 1 ? 1 - 0.45 * Math.max(0, 1 - hueGap(h, 120) / 55) : 1.08 + 0.4 * mint), h];
  });
  return out;
}

/** Ice: how light and how strong what it lets through is, how far its two hues may go to each side of the cold ones (a deep green is no ice, nor is a red), and how
 * far apart they stand at the least. */
export const ICE = Object.freeze({ tone: Object.freeze([0.74, 0.125]), reach: Object.freeze([54, 88]), apart: 80 });
export function iceTones(first, second) {
  const one = cooled(hueAt(first)[1], ICE.reach[0]);
  let two = cooled(hueAt(second)[1], ICE.reach[1]);
  const gap = hueTurn(one, two);
  if (Math.abs(gap) < ICE.apart) two = one + (gap >= 0 ? 1 : -1) * ICE.apart;
  if (hueGap(two, SNOW.cold) > ICE.reach[1]) two = one - (gap >= 0 ? 1 : -1) * ICE.apart;
  return [wrap(one), wrap(two)];
}

/** What a colour of the set gives the ice of a cave: `[its hue, the ice's, how readily]`. A green gives emerald to jade, a cold hue itself, a magenta is a rare ice, and
 * a warm one gives none: it is a lamp's. */
const DEEP = Object.freeze([[0, 332, 0], [88, 170, 0], [112, 171, 0.7], [135, 173, 1], [185, 188, 1], [285, 284, 1], [308, 298, 0.95], [325, 312, 0.55], [348, 330, 0.3], [360, 332, 0]]);
/** How far apart two colours of the set have to stand to give both ices, degrees (a partner made for one stands at 64 at the least); the hues of a lamp behind them, coral to gold; how light and how strong it is;
 * the hues of the snow, and the same of it. */
export const CAVE = Object.freeze({ apart: 72, warm: Object.freeze([36, 88]), lamp: Object.freeze([0.8, 0.15]),
  snow: Object.freeze([205, 260]), frost: Object.freeze([0.84, 0.125]) });
/** The four hues of an ice cave in a scene of the colours `list`: the ice most of it is, a second one far from it, the lamps' warm one and the snow's. */
export function caveTones(list) {
  const own = list.map(hueAt).map(([C, h]) => {
    const i = Math.max(1, DEEP.findIndex(([from]) => from >= h));
    const [a, b] = [DEEP[i - 1], DEEP[i]];
    const k = (h - a[0]) / (b[0] - a[0]);
    return { h, C: Math.min(1, C / 0.09), ice: a[1] + (b[1] - a[1]) * (Math.abs(b[1] - a[1]) > 100 ? Math.round(k) : k), fit: (a[2] + (b[2] - a[2]) * k) * Math.min(1, C / 0.09) };
  });
  const lead = own.reduce((best, one) => (one.fit > best.fit + 0.15 ? one : best));
  // (the nearest to amber among the warm ones, or what stands across from the ice)
  const hot = own.filter(({ h, C }) => hueGap(h, 50) < 56 && C > 0.4).sort((a, b) => hueGap(a.h, 55) - hueGap(b.h, 55))[0];
  const one = lead.fit > 0.2 ? lead.ice : hueGap(hot?.h ?? 40, 40) < 30 ? 232 : 262;
  const far = own.filter(({ fit }) => fit > 0.25).sort((a, b) => hueGap(b.ice, one) * b.fit - hueGap(a.ice, one) * a.fit)[0];
  // (nothing far enough in the set: an emerald ice has an azure one behind it, a jade one indigo, a violet one turquoise, a cyan one a deep blue to violet, a blue
  // one jade to turquoise, the deeper it is)
  const two = far && hueGap(far.ice, one) >= CAVE.apart ? far.ice : one < 192 ? 238 + (one - 171) * 3 : one > 282 ? 191 : one < 232 ? one + 70 : Math.max(168, one - 70);
  const across = hueTurn(55, one + 180);
  const warm = 55 + (hot ? hueTurn(55, hot.h) : across);
  // (snow on a green ice would be a lawn: it has the hue of the bluer one)
  const cold = Math.min(CAVE.snow[1], Math.max(CAVE.snow[0], hueGap(one, SNOW.cold) < hueGap(two, SNOW.cold) ? one : two));
  return [one, two, Math.min(CAVE.warm[1], Math.max(CAVE.warm[0], warm)), cold];
}

/** How fast ice and snow go over to new colours, a second: a turn of the set can bring another of its colours to the front at once. */
const EASE = 3;
/** How far to go at a drawing: `step(dt)` gathers the frames' time, `take()` uses it up. All the way at the first drawings, until a frame has been stepped and drawn. */
function easing() {
  let fresh = true;
  let passed = 0;
  return {
    step(dt) { passed += dt; },
    rest() { fresh = true; passed = 0; },
    take() {
      const k = fresh ? 1 : 1 - Math.exp(-EASE * passed);
      if (passed > 0) fresh = false;
      passed = 0;
      return k;
    },
  };
}

export function createIce(kit, first, second) {
  const { S, T } = kit;
  const v = [0, 0, 0];
  const to = [new T.Vector3(1, 1, 1), new T.Vector3(1, 1, 1)];
  const want = new T.Vector3();
  const ease = easing();
  const one = S.uniform(to[0]).onRenderUpdate(() => {
    const k = ease.take();
    iceTones(first(), second()).forEach((h, i) => { oklchLinear(...ICE.tone, h, v); to[i].lerp(want.set(...v).multiplyScalar(1 / Math.max(...v, 1e-4)), k); });
  });
  return Object.assign([one, S.uniform(to[1])], { step: ease.step, rest: ease.rest });
}

/** `caveTones` as four nodes, the strongest channel at one; `list()` gives the colours as they are at a `step`, which a place calls before it sets its lamps. The
 * hues go over within a second: the track's colours turn with the music, and another one can come to stand furthest. */
export function createCaveIce(kit, list) {
  const { S, T } = kit;
  const v = [0, 0, 0];
  const nodes = [0, 1, 2, 3].map(() => S.uniform(new T.Vector3(1, 1, 1)));
  const want = new T.Vector3();
  let last = null;
  return {
    nodes,
    rest() { last = null; },
    step(t) {
      const k = last === null ? 1 : 1 - Math.exp(-3 * Math.max(t - last, 0));
      last = t;
      caveTones(list()).forEach((h, i) => {
        oklchLinear(...[ICE.tone, ICE.tone, CAVE.lamp, CAVE.frost][i], h, v);
        const most = Math.max(...v, 1e-4);
        // (a green is far brighter than a blue of the same strength)
        const even = i < 2 ? Math.min(1, (0.6 * most) / luma({ r: v[0], g: v[1], b: v[2] })) ** 0.7 : 1;
        nodes[i].value.lerp(want.set(...v).multiplyScalar(even / most), k);
      });
    },
  };
}

/** The colour `first` where it is one, `second` in its place, as bright as it, the paler `first` is (a cream or a grey says nothing on ice): a node. */
export function createDyed(kit, first, second) {
  const { S, T } = kit;
  const to = new T.Vector3(1, 1, 1);
  return S.uniform(to).onRenderUpdate(() => {
    const [one, two] = [first(), second()];
    const pale = Math.min(1, Math.max(0, (0.085 - hueAt(one)[0]) / 0.04));
    const k = (pale * luma(one)) / Math.max(luma(two), 1e-4);
    to.set(...['r', 'g', 'b'].map((n) => one[n] * (1 - pale) + two[n] * k));
  });
}

/** `c` with `k` times the colour it has, as bright as it is. */
export const vivid = (S, c, k) => { const own = S.vec3(c).toVar(); return S.max(S.mix(S.vec3(S.dot(own, S.vec3(0.2126, 0.7152, 0.0722))), own, k), 0); };
/** The colour `c` as the screen still shows it: the brighter it is the less it gains, or a strong light bleaches it, a blue and a pink before a yellow. No channel
 * comes out over `1 / k`. */
export const held = (S, c, k = 1.5) => { const own = S.vec3(c).toVar(); return own.div(S.max(own.x, S.max(own.y, own.z)).mul(k).add(1)); };

export function createSnow(kit, light, list) {
  const { S, T } = kit;
  const steps = [];
  const v = [0, 0, 0];
  const stops = SNOW.steps.map(() => new T.Vector3(1, 1, 1));
  const want = new T.Vector3();
  const ease = easing();
  // (read when it is drawn, as above; the first of the five works all of them out)
  const nodes = stops.map((at, i) => (i ? S.uniform(at) : S.uniform(at).onRenderUpdate(() => {
    const by = ease.take();
    snowTones(light(), list(), steps).forEach((one, k) => {
      oklchLinear(...one, v);
      stops[k].lerp(want.set(...v).multiplyScalar(1 / Math.max(luma({ r: v[0], g: v[1], b: v[2] }), 1e-4)), by);
    });
  })));
  const { float, mix } = S;
  return {
    steps,
    step: ease.step,
    rest: ease.rest,
    light: nodes[4],
    ramp: (t) => {
      const at = float(t).toVar();
      const from = (a, b) => S.saturate(at.sub(a).mul(1 / (b - a)));
      return mix(mix(mix(mix(nodes[0], nodes[1], from(0.03, 0.21)), nodes[2], from(0.21, 0.43)), nodes[3], from(0.43, 0.68)), nodes[4], from(0.7, 0.96));
    },
  };
}
