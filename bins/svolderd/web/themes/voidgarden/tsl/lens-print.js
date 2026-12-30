/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The printed looks of the lenses in TSL (layers/lens-print.js has the numbers and the pure twin): the scene in a few inks of
// the palette. All of them read the scene's own light, not the display's levels, so a dark scene fills the inks as a bright
// one does; the inks are the palette's colours as the page shows them, on its very dark base.
//
//   barNode(S, q, r, sd, ph)   the signed distance to the bar (`barSdf`)
//   printLightNode(S, near, mean, dev)   `printLight`
//   createPrints(parts)        `{ begin, posterize, dither, halftone, toon }`: `begin(c)` works out what the looks share (once,
//                              before them), each look `(c) => void` writes the lens's colour `c.lc` and its cover `c.sa` from
//                              the lens frame `c` (`sp`, `suv`, `sdv`, `dl`, `glassShift`, `picture`, and the
//                              lens's middle `centre` and size `r`)

import {
  BAR, BARS, DITHERS, DOTS, PRINT, PRINT_TAPS,
} from '../layers/lens-print.js';

export function barNode(S, q, r, sd, ph) {
  const {
    float, abs, max, sin, floor, fract, select,
  } = S;
  const form = floor(fract(sd.mul(11.3)).mul(BARS.length));
  const w = r.mul(fract(sd.mul(23.9)).mul(BAR.half[1]).add(BAR.half[0]));
  const L = r.mul(fract(sd.mul(41.7)).mul(BAR.reach[1]).add(BAR.reach[0]));
  const ends = abs(q.x).sub(L);
  const u = q.x.div(L);
  const blade = abs(q.y).sub(w.mul(1.35).mul(float(1).sub(u.mul(u))));
  const ribbon = max(abs(q.y.sub(w.mul(1.4).mul(sin(q.x.div(r).mul(2.2).add(ph.mul(0.8)))))).mul(0.8).sub(w.mul(0.6)), ends);
  const pair = max(abs(abs(q.y).sub(w)).sub(w.mul(0.4)), ends);
  const piece = w.mul(3.4);
  const x = q.x.div(piece).add(ph.mul(0.12));
  const tall = fract(floor(x).mul(0.61803399).add(sd)).mul(0.65).add(0.45);
  const broken = max(max(abs(q.y).sub(w.mul(tall)), abs(fract(x).sub(0.5)).sub(0.4).mul(piece)), ends);
  const arc = max(abs(q.y.add(u.mul(u).mul(L).mul(0.42)).sub(L.mul(0.14))).sub(w.mul(0.85)).mul(0.82), ends);
  return select(form.lessThan(0.5), blade, select(form.lessThan(1.5), ribbon, select(form.lessThan(2.5), pair,
    select(form.lessThan(3.5), broken, arc))));
}

export function printLightNode(S, near, mean, dev) {
  const own = near.sub(mean).mul(PRINT.reach).add(dev.mul((PRINT.middle - PRINT.bare) * 1.25)).div(dev.add(PRINT.floor)).add(PRINT.bare);
  return S.clamp(S.float(1).sub(S.exp(near.mul(-PRINT.fill))).mul(1 - PRINT.share).add(own.mul(PRINT.share)), 0, 1);
}

/** `parts`: the lens's own (`S`, `u`, `sceneTex`, `res`, `px`, `encode`, `lum`, `bayer4`, `at`). */
export function createPrints(parts) {
  const {
    S, u, sceneTex, res, px, encode, lum, bayer4, at,
  } = parts;
  const {
    vec2, vec3, float, mix, clamp, abs, floor, fract, step, smoothstep, sin, cos, max, min, sqrt, length, select, dot,
  } = S;
  const white = vec3(1, 1, 1);

  /** The root of the scene's light at a point. */
  const rootAt = (c, p) => sqrt(max(lum(at(sceneTex, p.add(c.glassShift)).rgb), 0));
  /** The mean and the mean deviation of the light over the lens. */
  const levels = (c) => {
    const reach = min(c.r.mul(PRINT.spread), PRINT.wide);
    // in loops over a list: ten reads kept side by side, in the longest program of the page, take a software renderer forty
    // seconds to build
    const over = (each) => S.Loop({ start: 0, end: PRINT.taps, name: 'tap' }, ({ tap }) => each(tap));
    const lights = S.array('float', PRINT.taps).toVar();
    const mean = float(0).toVar();
    const dev = float(0).toVar();
    over((tap) => {
      const spot = S.array(PRINT_TAPS.map(([x, y]) => vec2(x, y))).element(tap);
      const light = lights.element(tap);
      light.assign(rootAt(c, clamp(c.centre.add(vec2(reach.mul(spot.x).mul(res.y).div(res.x), reach.mul(spot.y))), 0.01, 0.99)));
      mean.addAssign(light.div(PRINT.taps));
    });
    over((tap) => dev.addAssign(abs(lights.element(tap).sub(mean)).div(PRINT.taps)));
    return [mean, dev];
  };
  /** The light at the point: five taps close by, so grain is no detail. */
  const near = (c) => {
    const e = vec2(px.mul(PRINT.near).div(res.x), px.mul(PRINT.near).div(res.y));
    let sum = rootAt(c, c.suv);
    for (const [x, y] of [[1, 0.4], [-0.4, 1], [-1, -0.4], [0.4, -1]]) sum = sum.add(rootAt(c, c.suv.add(vec2(e.x.mul(x), e.y.mul(y)))));
    return sum.div(5);
  };

  /** A dark of the ink `c`, over-printed with plum: a plain dim orange or yellow is brown. */
  const dark = (c, k = 1) => c.mul(vec3(0.54 * k, 0.29 * k, 0.48 * k)).add(vec3(0.05 * k, 0, 0.13 * k));
  /** The inks of a use's seed as the page shows them, at full strength: the dark, the three lit colours in the seed's order,
   * the paper. */
  const inks = (sdv) => {
    const full = (c) => { const e = encode(max(c, 0)).toVar(); return clamp(mix(vec3(lum(e)), e, 1.35), 0, 1); };
    const lit = full(u.colA);
    const second = full(u.colB);
    const accent = full(u.colAccent);
    const f = fract(sdv.mul(5.7));
    const pick = (a, b, c) => select(f.lessThan(1 / 3), a, select(f.lessThan(2 / 3), b, c));
    const p = pick(second, lit, accent).toVar();
    const q = pick(lit, accent, second).toVar();
    const s = pick(accent, second, lit).toVar();
    const deep = mix(encode(max(u.colBase, 0)).mul(0.75), dark(p, 0.5), 0.6).toVar();
    return { deep, p, q, s, paper: mix(s, white, 0.55) };
  };
  /** The ink of a step `t` (0 to 1) of a run of colours. */
  const ramp = (list, t) => {
    let out = list[0];
    for (let i = 1; i < list.length; i++) out = mix(out, list[i], clamp(t.mul(list.length - 1).sub(i - 1), 0, 1));
    return out;
  };

  /** The levels, the light and the inks at the point, kept on the frame for the looks. */
  const begin = (c) => {
    c.levels = levels(c);
    c.light = printLightNode(S, near(c), ...c.levels).toVar();
    c.inks = inks(c.sdv);
    c.inks.paper = c.inks.paper.toVar();
  };

  // the poster: the scene in six flat inks
  function posterize(c) {
    const { deep, p, q, s, paper } = c.inks;
    const x = c.light.mul(PRINT.steps);
    const level = floor(x).add(smoothstep(0.5 - PRINT.soft, 0.5 + PRINT.soft, fract(x))).div(PRINT.steps);
    c.lc.assign(ramp([deep, dark(p), p.mul(0.94), q.mul(0.97), s, paper], level));
  }

  // the dither: four inks, each step to the next through one of five patterns
  function dither(c) {
    const { deep, p, q, paper } = c.inks;
    const { light } = c;
    const form = floor(fract(c.sdv.mul(9.17)).mul(DITHERS.length));
    const cell = px.mul(floor(fract(c.sdv.mul(13.9)).mul(PRINT.cell[1])).add(PRINT.cell[0]));
    const pitch = px.mul(floor(fract(c.sdv.mul(19.3)).mul(PRINT.pitch[1])).add(PRINT.pitch[0]));
    const tri = (v) => abs(fract(v).sub(0.5)).mul(2);
    const a = fract(c.sdv.mul(7.9)).mul(Math.PI);
    const lines = (turn) => c.sp.x.mul(cos(a.add(turn))).add(c.sp.y.mul(sin(a.add(turn)))).div(pitch);
    // the engraved lines bend over the light, as a burin follows a form
    const engraved = tri(lines(0).add(light.mul(1.6)));
    const woven = tri(lines(0)).add(tri(lines(1.2))).mul(0.5);
    const id = floor(c.sp.div(cell));
    const grain = fract(fract(dot(id, vec2(0.06711056, 0.00583715))).mul(52.9829189));
    const grooves = tri(c.dl.mul(res.y).div(pitch).add(light.mul(0.8)));
    const cut = select(form.lessThan(0.5), bayer4(c.sp.div(cell)), select(form.lessThan(1.5), engraved,
      select(form.lessThan(2.5), woven, select(form.lessThan(3.5), grain, grooves))));
    // a line's edge is a pixel wide, a cell's is hard
    const soft = select(form.lessThan(0.5).or(form.greaterThan(2.5).and(form.lessThan(3.5))), float(0.001), px.mul(1.2).div(pitch));
    const x = light.mul(PRINT.ditherSteps);
    const level = floor(x).add(smoothstep(cut.sub(soft), cut.add(soft), fract(x))).div(PRINT.ditherSteps);
    c.lc.assign(ramp([deep, dark(p, 1.4), q.mul(0.95), paper], level));
    c.sa.assign(0.96);
  }

  // the halftone: two plates of dots at two angles, sized by the light of the scene at each dot's centre
  function halftone(c) {
    const { deep, p, q, s } = c.inks;
    const cell = px.mul(fract(c.sdv.mul(17.3)).mul(PRINT.dots[1]).add(PRINT.dots[0]));
    const form = floor(fract(c.sdv.mul(12.7)).mul(DOTS.length));
    const turn = fract(c.sdv.mul(6.1)).mul(1.5708);
    const plate = (angle, shift, size) => {
      const ca = cos(angle);
      const sb = sin(angle);
      const rp = vec2(ca.mul(c.sp.x).add(sb.mul(c.sp.y)), ca.mul(c.sp.y).sub(sb.mul(c.sp.x))).div(cell).add(shift);
      const cid = floor(rp).add(0.5);
      const loc = rp.sub(cid);
      const back = cid.sub(shift);
      const centre = vec2(ca.mul(back.x).sub(sb.mul(back.y)), sb.mul(back.x).add(ca.mul(back.y))).mul(cell).div(res);
      const light = printLightNode(S, rootAt(c, centre), ...c.levels);
      const away = select(form.lessThan(0.5), length(loc),
        select(form.lessThan(1.5), abs(loc.x).add(abs(loc.y)).mul(0.8), abs(loc.y).mul(1.15)));
      const rad = sqrt(size(light)).mul(0.74);
      const edge = px.mul(0.8).div(cell);
      return float(1).sub(smoothstep(rad.sub(edge), rad.add(edge), away)).mul(step(0.02, rad));
    };
    const paper = step(fract(c.sdv.mul(3.7)), PRINT.paper);
    // on the dark: a plate of the mid tones under a plate of the lights; on coloured paper: a dark plate over a coloured one
    const mids = plate(turn.add(PRINT.plates), 0.37, (l) => mix(sqrt(l), float(1).sub(l).mul(0.7), paper));
    const lights = plate(turn, 0, (l) => mix(smoothstep(0.3, 1, l), float(1).sub(l).pow(1.6), paper));
    c.lc.assign(mix(mix(deep, p.mul(0.92), mids), mix(q, white, 0.15), lights)
      .mul(float(1).sub(paper))
      .add(mix(mix(mix(q, s, 0.25).mul(0.95), dark(p, 1.4), mids), deep, lights).mul(paper)));
    c.sa.assign(0.96);
  }

  // the toon's levels: the scene's own colours at five steps of the same light, a little of the palette in the darks
  function toon(c) {
    const x = c.light.mul(4);
    const level = floor(x).add(smoothstep(0.5 - PRINT.soft, 0.5 + PRINT.soft, fract(x))).div(4);
    const l = max(lum(c.picture), 0.03);
    const own = max(mix(vec3(l), c.picture, 1.5), 0).div(l);
    const tint = encode(max(u.colB, 0));
    return min(mix(tint.div(max(lum(tint), 0.1)), own, clamp(l.mul(6), 0.25, 0.85)).mul(level.mul(0.8).add(0.06)), 1);
  }

  return {
    begin, posterize, dither, halftone, toon,
  };
}
