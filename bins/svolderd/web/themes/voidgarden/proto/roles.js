/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Which of the scene's colours does what in one form of a drawn place. A set has colours that stand far apart; here two that do are given the two
// widest things of a picture, what is high and what is low (or far and near, or the one side and the other), the light is warm where neither of
// them is, and the third is left to the small lights. Between the two the colours walk round the wheel, so nothing between them is grey.
//
//   byMusic(mood, a, b)   what the song says of them (`mood`: ./mood.js; `a`, `b` the visit's two numbers, which shift a little and part what the
//                     music leaves alike): `{ deal, lean, at }`. `at` goes by how bright the song is among those before it (`mood.usual`),
//                     so `ways` are listed from the darkest to the lightest, and each takes about its share of the list of the visits;
//                     `lean` by the key, 1 major to -1 minor
//   dealt(hues, { deal, lean, ways, at, wood, clear })   the plan as numbers: `hues` the set's three in degrees, `deal` 0 to 1 (who gets what), `ways` names of `WAYS`,
//                     `at` 0 to 1 (which of them), `wood` the hue of what the place is made of. Gives `{ way, stops: [[L, C, h] x 4], light, high,
//                     low, small, other }`, all OKLCH; `other` is the one of them that stands furthest from `wood`,
//                     with `clear` from what is high as well
//   createRoles(kit, { deal, lean, ways, at, wood, clear })   the same as nodes that follow the scene's colours:
//     `ramp(t)`       0 what is high, 1 what is low, as bright as the way has it
//     `high`, `low`, `small`, `other`    the two, the third and the other one, each at one brightness (as `u.colB`, `u.colA` and `u.colAccent` are)
//     `light`         what the sun, the moon or the lamps give
//     `tone(k, small)`          on the CPU: from `low` to `high` by `k`, toward the third by `small`
//     `step(dt)`      every frame: follows the scene's colours, over about a second; the first time, and after `rest()`, at once
//     `rest()`        for a visit's beginning

import { hueGap, hueTurn, oklchLinear, oklchOf, wrap } from '../palette.js';
import { HOUR } from './mood.js';
import { clamp } from '../num.js';

/** How fast the roles go over to a new deal, a second. A turn of the colours can change which of them is high, which then is another hue at once. */
const EASE = 3;
/** How much a hue is of the violet and pink family, 0 to 1: it lies on everything soonest, so it is not given what fills the picture if another can be. */
export const violet = (h) => Math.exp(-((hueGap(h, 318) / 34) ** 2));
/** How warm a hue is, 0 to 1. */
export const warm = (h) => clamp(1.25 - hueGap(h, 55) / 60);

/** How light and how strong the four steps from high to low are. */
export const WAYS = Object.freeze({
  evening: Object.freeze([[0.26, 0.095], [0.37, 0.1], [0.55, 0.1], [0.78, 0.105]]),
  night: Object.freeze([[0.15, 0.055], [0.23, 0.075], [0.36, 0.09], [0.6, 0.1]]),
  morning: Object.freeze([[0.46, 0.1], [0.58, 0.09], [0.72, 0.075], [0.86, 0.07]]),
  storm: Object.freeze([[0.72, 0.1], [0.52, 0.12], [0.36, 0.11], [0.3, 0.09]]),
});

/** The way from `a` to `b` round the wheel, degrees: the shorter one, or the other when that leaves the violets out and is not much longer. */
export function arc(a, b) {
  const short = hueTurn(a, b);
  const long = short - 360 * (Math.sign(short) || 1);
  const cost = (d) => { let v = 0; for (let k = 1; k < 8; k++) v += violet(wrap(a + (d * k) / 8)); return Math.abs(d) + 9 * v; };
  return cost(long) < cost(short) ? long : short;
}

/** Where `x` spreads about lies, 0 to 1, among what is spread about 0 by 1: songs stand close together with a few far out, so the way is steep about the middle. */
const among = (x) => 1 / (1 + Math.exp(-2.1 * x));
export function byMusic(mood, a = 0.5, b = 0.5) {
  const { mid, spread } = mood?.usual ?? HOUR;
  return { deal: a, lean: clamp((0.5 - (mood?.minor ?? 0.5)) * 2, -1, 1), at: clamp(among(((mood?.bright ?? mid) - mid) / spread) + 0.06 * (b - 0.5), 0, 0.999) };
}

export function dealt(hues, { deal = 0.5, lean = 0, ways = ['evening'], at = 0, wood = 55, clear = false } = {}) {
  const pairs = [];
  hues.forEach((a, i) => hues.forEach((b, j) => {
    if (i === j) return;
    const own = (Math.sin((i * 3 + j) * 12.9898 + deal * 78.233) * 43758.5453) % 1;
    // (far apart first; the violets rather high than low, and rather neither; a yellow is low, dark it is mud)
    // (in a major key the warmer one rather high, in a minor one the cooler; the seed has less to say the surer the key is)
    pairs.push({ a, b, k: 3 - i - j, sum: Math.min(hueGap(a, b), 130) / 130 - 0.55 * violet(b) - 0.2 * violet(a) - 0.45 * Math.max(0, 1 - hueGap(a, 98) / 45) + 0.5 * lean * (warm(a) - warm(b)) + (0.34 - 0.24 * Math.abs(lean)) * Math.abs(own) });
  }));
  pairs.sort((p, q) => q.sum - p.sum);
  const { a: high, b, k } = pairs[0];
  const low = hueGap(high, b) >= 70 ? b : wrap(high + ((lean || deal - 0.5) > 0 ? 140 : -140));
  let small = hues[k];
  if (hueGap(small, low) < 35 && hueGap(small, high) < 35) small = wrap(low + 120);
  const way = ways[Math.min(ways.length - 1, Math.floor(at * ways.length))];
  const over = arc(high, low);
  const stops = WAYS[way].map(([L, C], i) => {
    const at = wrap(high + over * [0, 0.3, 0.66, 1][i]);
    // (a dim yellow is mud: what is dim goes to the orange or to the green beside it, what is light is lifted; a blue is let down)
    const yellow = Math.max(0, 1 - hueGap(at, 98) / 42);
    const dim = clamp((0.74 - L) / 0.14);
    const h = wrap(at + dim * yellow * (at < 100 ? -40 : 46));
    return [clamp(L + yellow * (1 - dim) * 0.1 - 0.04 * Math.max(0, 1 - hueGap(h, 268) / 40), 0, 0.96), C, h];
  });
  const warmest = Math.max(warm(high), warm(low));
  const light = warm(low) > 0.5 ? [0.92, 0.075, low] : warmest > 0.5 ? [0.93, 0.05, low] : [0.91, 0.085, 72];
  const off = (h) => hueGap(h, wood) - 35 * violet(h);
  // (`clear`: off the sky's colour too, and if the set has none that is, a third part of the wheel from it)
  const free = ([h, own]) => Math.min(hueGap(h, high), 80) + Math.min(hueGap(h, wood), 80) - 45 * violet(h) + own;
  const other = clear
    ? [[low, 0], [small, 0], [wrap(high + 125), -30], [wrap(high - 125), -30]].reduce((best, c) => (free(c) > free(best) ? c : best))[0]
    : [high, low, small].reduce((best, h) => (off(h) > off(best) ? h : best));
  return { way, stops, light, high, low, small, other };
}

export function createRoles(kit, { deal = 0.5, lean = 0, ways = ['evening'], at = 0, wood = 55, clear = false } = {}) {
  const { S, T, u } = kit;
  const row = Array.from({ length: 4 }, () => new T.Vector3());
  const stops = row.map((v) => S.uniform(v));
  const [high, low, small, light, other] = [0, 1, 2, 3, 4].map(() => S.uniform(new T.Color()));
  const seen = [new T.Color(-1, 0, 0), new T.Color(), new T.Color()];
  const from = [u.colA, u.colB, u.colAccent];
  const tint = new T.Color();
  const v = [0, 0, 0];
  // where the nodes are going: the four stops, then the five colours
  const want = [...row.map(() => new T.Vector3()), ...[high, low, small, light, other].map(() => new T.Color())];
  const have = [...row, high.value, low.value, small.value, light.value, other.value];
  let fresh = true;
  const level = (to, L, C, h, bright) => {
    oklchLinear(L, C, h, v);
    const l = 0.5 * (0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]) + 0.5 * Math.max(...v);
    to.setRGB(...v.map((x) => (x * bright) / Math.max(l, 0.02)));
  };
  const self = {
    high, low, small, light, other, plan: null,
    ramp: (t) => S.mix(S.mix(S.mix(stops[0], stops[1], S.smoothstep(0, 0.36, t)), stops[2], S.smoothstep(0.3, 0.72, t)), stops[3], S.smoothstep(0.66, 1, t)),
    tone: (k, more = 0) => tint.copy(low.value).lerp(high.value, k).lerp(small.value, more),
    rest() { fresh = true; },
    step(dt = 0) {
      if (!from.every((c, i) => Math.abs(c.value.r - seen[i].r) + Math.abs(c.value.g - seen[i].g) + Math.abs(c.value.b - seen[i].b) < 1e-4)) redeal();
      const k = fresh ? 1 : 1 - Math.exp(-EASE * dt);
      if (dt > 0) fresh = false;
      for (let i = 0; i < have.length; i++) have[i].lerp(want[i], k);
    },
  };
  function redeal() {
    from.forEach((c, i) => seen[i].copy(c.value));
    const plan = dealt(from.map((c) => oklchOf(`#${tint.copy(c.value).multiplyScalar(1 / Math.max(1, c.value.r, c.value.g, c.value.b)).getHexString()}`)[2]), { deal, lean, ways, at, wood, clear });
    self.plan = plan;
    plan.stops.forEach((s, i) => { oklchLinear(...s, v); want[i].set(...v); });
    level(want[4], 0.55, 0.15, plan.high, 0.5);
    level(want[8], 0.55, 0.15, plan.other, 0.5);
    level(want[5], 0.8, 0.13, plan.low, 0.7);
    level(want[6], 0.74, 0.17, plan.small, 0.66);
    level(want[7], ...plan.light, 0.8);
  }
  self.step();
  return self;
}
