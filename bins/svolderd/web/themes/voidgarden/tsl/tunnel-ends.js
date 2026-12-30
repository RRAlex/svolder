/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What stands in the tunnel's vanishing point, one thing for each wall (SURFACE_ORDER of ./tunnel.js):
//
//   rings    hoops of neon to the end of sight, and one more thrown out of the middle by every beat
//   hex      a shutter of six-sided plates that opens from the middle on the beat, the light behind it
//   veins    an eye: the fibres of its iris, a pupil that widens with the bass; it blinks now and then
//   data     one large letter made of small running ones, another on every beat
//   carved   a dial of stone: rings of runes that turn against each other by a notch a beat, light in their joints
//   vents    a turbine before a lamp, its speed the bass
//   geode    a star of crystal, its facets the bands of the spectrum
//   led      a round screen: the spectrum as rays of lamps
//   ice      a low sun behind thick ice, which a kick cracks
//   glass    the tube bends away and shows a dark sun, its corona the spectrum
//   liquid   a whirlpool with light at its bottom
//
//   endMaterial(ctx, U, { place, q, band })   the material of the round it is drawn on. `q` (a varying vec2) is the place on it, the wall at
//            length 1, y up; `band(k)` the level of band `k` (0 the bass to 31), read in the fragment. `U`:
//     kinds    x the wall's number at the end, y the one that takes its place, z how far that has come from the middle outward (0 to 2)
//     hue      the colour of the beat on show, its largest part 1; `haze` what the far walls fade into
//     hits     glow, kick, snare, hat (0 to 1), `ages` the seconds since the last four beats
//     run      notch, wheel, flow, turn (./../worlds/fill/tunnel-music.js)
//     deep     where the tube's middle has gone to twice as far out, in the round's own measure: what stands further off moves against its rim
//     away     how far ahead the round stands (END_AT but on the way out, where it comes nearer and the outside opens in it: ../layers/outside.js)
//
// Only the ends on show are worked out: the choice is made for each pixel before anything is drawn.

import { hash21 } from './code-text.js';
import { SURFACE_ORDER, outsideOf } from './tunnel.js';
import { oneOf } from './tunnel-walls.js';
import { reliefOf } from '../proto/kind-kit.js';
import { ATLAS } from '../layers/marks-plan.js';
import { sstOf, wholeMod } from './lib.js';

const TAU = Math.PI * 2;
/** How far ahead of the camera the round stands (units), and the tube's half width and height in the measure things on it are drawn in. */
export const END_AT = 160;
export const HALF = Object.freeze([34 / 28, 22 / 28]);
/** The shutter of the honeycomb: how far it is open, how bright the light behind it, its heart and the plates' rims are between two beats, and what a
 * beat adds to each. */
export const SHUTTER = Object.freeze({ open: Object.freeze([0.3, 0.47]), light: Object.freeze([1.3, 1.4]), heart: Object.freeze([0.75, 0.8]), rim: Object.freeze([0.7, 1.3]) });

export function endMaterial(ctx, U, { place, q, band }) {
  const { S, T } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const {
    float, vec2, vec3, vec4, mix, step, floor, fract, abs, sin, cos, exp, max, min, pow, length, dot, atan, log, normalize, select, mod, clamp, fwidth, If, Fn,
  } = S;
  const accent = u.colAccent ?? u.colA;
  const sst = sstOf(S);
  const sq = (x) => x.mul(x);
  const bell = (x, w) => exp(sq(float(x).div(w)).negate());
  /** One of the scene's three colours, `k` a whole number. */
  const three = (k) => oneOf(S, k, u.colA, accent, u.colB);
  const h2 = (a, b) => hash21(S, float(a), float(b));
  const rel = (uv) => S.texture(reliefOf(T), uv).level(0);
  const spin = (p, a) => { const c = cos(a); const s = sin(a); return vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c))); };
  const { x: glow, y: kick, z: snare, w: hat } = U.hits;
  const { x: notch, y: wheel, z: flow, w: turn } = U.run;

  const m = new T.MeshBasicNodeMaterial();
  m.name = 'tunnel-end';
  m.side = T.DoubleSide;
  m.alphaTest = 0.5;
  m.positionNode = place;

  /** Of a field of cells at `g`: how far off the nearest point and the next one stand (squared), the nearest one's number (0 to 1), and the way to it
   * when `ways`. */
  const nearest = (g, ways = false) => {
    const i0 = floor(g).toVar(); const f0 = fract(g).toVar();
    const f1 = float(8).toVar(); const f2 = float(8).toVar(); const id = float(0).toVar(); const to = ways ? vec2(0).toVar() : null;
    for (let y = -1; y <= 1; y++) {
      for (let x = -1; x <= 1; x++) {
        const at = i0.add(vec2(x, y)).toVar();
        const v = vec2(x, y).add(vec2(h2(at.x, at.y), h2(at.y.add(17.3), at.x.add(5.1))).mul(0.8).add(0.1)).sub(f0).toVar();
        const d = dot(v, v).toVar();
        If(d.lessThan(f1), () => { f2.assign(f1); f1.assign(d); id.assign(h2(at.x.add(3.3), at.y.add(8.8))); to?.assign(v); }).Else(() => { f2.assign(min(f2, d)); });
      }
    }
    return { f1, f2, id, to };
  };
  const draw = {
    rings: ({ p, r, px, a }) => {
      // the hoops: evenly far apart down the tube, so 1 / r tells which
      const n = float(1.15).div(max(r, 0.01)).toVar();
      const wide = px.mul(1.15).div(sq(max(r, 0.01))).toVar();
      const at = n.add(flow.mul(0.9)).toVar();
      const off = abs(fract(at).sub(0.5)).toVar();
      const thick = float(0.045).add(wide.mul(0.7));
      const hoop = sst(thick.add(wide.mul(0.7)).add(0.02), thick.mul(0.4), off).mul(sst(0.42, 0.12, wide));
      const mine = three(floor(at));
      const run = pow(sin(floor(at).mul(0.9).add(notch.mul(1.7))).mul(0.5).add(0.5), 2);
      const col = mine.mul(hoop).mul(run.mul(1.3).add(0.35)).toVar();
      // the beats' own: out of the middle, faster the nearer
      for (const [i, axis] of ['x', 'y', 'z', 'w'].entries()) {
        const old = U.ages[axis];
        const way = float(0.05).div(max(float(1).sub(old.mul(0.62)), 0.035)).toVar();
        const w = way.mul(0.085).add(0.012);
        const on = step(old, 1.56).mul(sst(1.4, 0.5, way));
        col.addAssign(mix(three(turn.sub(i)), vec3(1), bell(r.sub(way), w.mul(0.35)).mul(0.6)).mul(bell(r.sub(way), w)).mul(on).mul(1.9));
      }
      const rays = pow(abs(cos(a.mul(6).add(notch.mul(Math.PI / 12)))), 40).mul(exp(r.mul(-5))).mul(glow.mul(0.9).add(0.12));
      col.addAssign(U.hue.mul(rays.add(exp(r.mul(-11)).mul(glow.mul(1.6).add(0.35)))));
      return col.add(vec3(1).mul(exp(sq(r).mul(-900)).mul(glow.mul(1.5).add(0.6))));
    },
    hex: ({ p, r, px, back }) => {
      const size = 0.17;
      const g = p.div(size).toVar();
      const s2 = vec2(1, 1.7320508);
      const ca = mod(g, s2).sub(s2.mul(0.5)).toVar();
      const cb = mod(g.sub(s2.mul(0.5)), s2).sub(s2.mul(0.5)).toVar();
      const gv = select(dot(ca, ca).lessThan(dot(cb, cb)), ca, cb).toVar();
      const mid = g.sub(gv).mul(size).toVar();
      const far = length(mid).toVar();
      const id = floor(g.sub(gv).mul(2).add(0.5)).toVar();
      const rnd = h2(id.x, id.y).toVar();
      const gq = abs(gv);
      const d = max(dot(gq, vec2(0.5, 0.8660254)), gq.x).toVar();
      // the middle first, the rest after it; what opens slides away under its neighbour
      const on = ([rest, more]) => glow.mul(more).add(rest);
      const wave = on(SHUTTER.open).add(rnd.sub(0.5).mul(0.09));
      const open = sst(wave.add(0.13), wave.sub(0.1), far).toVar();
      const half = mix(float(0.468), float(-0.03), open).toVar();
      const w = px.div(size);
      const plate = sst(half.add(w), half.sub(w), d).toVar();
      const bevel = sst(half.sub(0.13), half.sub(0.02), d).toVar();
      // a plate's face: turned metal, lit on its upper edge and by its open neighbour from behind
      const up = dot(normalize(gv.add(1e-4)), vec2(-0.35, 0.94));
      const own = three(floor(rnd.mul(9)));
      const level = band(floor(rnd.mul(31)));
      const face = mix(u.colA, u.colB, 0.5).mul(rel(p.mul(1.3)).x.mul(0.12).add(0.05))
        .add(own.mul(bevel).mul(max(up, 0).mul(0.35).add(0.06)))
        .add(own.mul(step(0.66, rnd)).mul(bell(d, 0.24)).mul(sq(level).mul(2.2).add(0.05)));
      const rim = U.hue.mul(bevel).mul(sst(wave.add(0.34), wave, far)).mul(on(SHUTTER.rim));
      const lamp = length(back(1.6)).toVar();
      const beams = pow(abs(cos(atan(p.y, p.x).mul(3).add(notch.mul(Math.PI / 6)))), 6).mul(0.5).add(0.6);
      const light = U.hue.mul(exp(lamp.mul(-1.7)).mul(beams)).mul(on(SHUTTER.light)).add(vec3(1).mul(exp(sq(lamp).mul(-26)).mul(on(SHUTTER.heart))));
      return mix(light, face.add(rim), plate);
    },
    veins: ({ p, r, px, a, back }) => {
      // it looks about: a place it holds for two beats, then the next
      const look = vec2(sin(floor(turn.div(2)).mul(2.4)), cos(floor(turn.div(2)).mul(3.9)).mul(0.6)).mul(0.05);
      const c = back(1.12).sub(look).toVar();
      const rc = length(c).toVar();
      const ac = atan(c.y, c.x).toVar();
      const pupil = float(0.15).add(u.bass.mul(0.1)).add(kick.mul(0.05)).toVar();
      const t = rc.sub(pupil).div(float(0.56).sub(pupil)).toVar();
      const f1 = rel(vec2(ac.div(TAU).mul(3), t.mul(0.09).add(0.2))).x.toVar();
      const f2 = rel(vec2(ac.div(TAU).mul(7).add(f1.mul(0.12)), t.mul(0.16).add(0.7))).x.toVar();
      const fibre = pow(clamp(f1.mul(0.9).add(f2.mul(0.8)).sub(0.32), 0, 1.4), 2).toVar();
      const collar = bell(t.sub(0.27).sub(f1.sub(0.5).mul(0.35)), 0.1);
      const tone = mix(mix(U.hue, accent, sst(0.05, 0.4, t)), u.colB, sst(0.45, 0.95, t));
      const iris = tone.mul(fibre.mul(1.7).add(0.07)).add(mix(tone, vec3(1), 0.35).mul(collar).mul(fibre.mul(1.1).add(0.12)))
        .mul(sst(1.02, 0.8, t)).mul(sst(0, 0.09, t).mul(0.9).add(0.1)).mul(glow.mul(0.75).add(0.75)).toVar();
      // the white of it: wet, dim, with the walls' own veins in it
      const lid = sst(0.6, 0.98, rc);
      const net = rel(vec2(ac.div(TAU).mul(2).add(rc.mul(0.13)), rc.mul(0.5))).toVar();
      const thread = bell(net.x.sub(0.5), 0.012).mul(sst(0.52, 0.72, rc));
      const white = mix(u.colA, vec3(1), 0.45).mul(0.12).mul(net.x.add(0.4)).add(U.hue.mul(thread).mul(kick.mul(1.4).add(0.4)));
      const ball = mix(iris, white.mul(lid.oneMinus().mul(0.8).add(0.2)), sst(0.96, 1.06, t)).toVar();
      // the pupil is deep: the beat's light lies on its floor
      const deep = length(back(1.9).sub(look));
      ball.assign(mix(ball, U.hue.mul(exp(sq(deep).mul(-22))).mul(glow.mul(0.75).add(0.03)), sst(pupil.add(px.mul(1.4)).add(0.008), pupil.sub(px), rc)));
      // two lamps mirrored on the wet front
      const wet = (x, y, w, h) => sst(1.15, 0.75, length(c.sub(vec2(x, y)).div(vec2(w, h))));
      ball.addAssign(vec3(1).mul(wet(-0.13, 0.17, 0.062, 0.045).mul(0.95).add(wet(0.15, -0.16, 0.025, 0.02).mul(0.5))));
      // the lids: a blink on one beat in sixteen
      const shut = bell(U.ages.x.sub(0.12), 0.085).mul(step(mod(turn, 16), 0.5)).toVar();
      const edge = float(0.6).sub(sq(p.x).mul(0.52)).mul(shut.mul(1.05).oneMinus()).toVar();
      const skin = tone.mul(0.1).mul(rel(p.mul(0.8)).x.add(0.3)).add(U.hue.mul(bell(abs(p.y).sub(edge), 0.025)).mul(0.5));
      return mix(skin, ball, sst(edge.add(0.012), edge.sub(0.012), abs(p.y)));
    },
    data: ({ p, r, px }) => {
      if (!ctx.atlas) return U.hue.mul(exp(r.mul(-4)));
      const n = 17;
      const cell = 1.36 / n;
      const g = p.div(cell).add(n / 2).toVar();
      const id = floor(g).toVar();
      const f = fract(g).toVar();
      const glyph = (k, uv) => {
        const c = mod(k, ATLAS.cols);
        const row = floor(k.div(ATLAS.cols));
        return S.texture(ctx.atlas, vec2(c.add(uv.x).div(ATLAS.cols), float(ATLAS.rows - 1).sub(row).add(uv.y).div(ATLAS.rows))).level(0).r;
      };
      const inside = step(0, id.x).mul(step(id.x, n - 1)).mul(step(0, id.y)).mul(step(id.y, n - 1)).toVar();
      // the large letter, read at the middle of each small one; the last one goes as the new one comes
      const mid = id.add(0.5).div(n).toVar();
      const large = (k) => sst(0.4, 0.56, glyph(floor(h2(k, 3.7).mul(36)), clamp(mid.sub(0.5).mul(vec2(1.02, 1)).add(0.5), 0.02, 0.98)));
      const cut = h2(id.x, id.y.add(9)).toVar();
      const on = mix(large(turn.sub(1)).mul(sst(0.3, 0, U.ages.x)), large(turn), step(cut.mul(0.22), U.ages.x)).mul(inside).toVar();
      // the small ones fall in their columns
      const speed = floor(h2(id.x, 4.4).mul(3)).add(1);
      const fall = floor(flow.mul(speed).mul(2.6)).toVar();
      const small = floor(h2(id.x.add(fall.mul(0)).add(17), id.y.add(fall)).mul(40)).toVar();
      const ink = sst(0.42, 0.56, glyph(small, clamp(f.sub(0.5).mul(1.12).add(0.5), 0, 1))).toVar();
      const drop = fract(id.y.add(flow.mul(speed).mul(2.6)).div(11).add(h2(id.x, 8.1))).toVar();
      const rain = pow(drop, 3).mul(step(0.35, h2(id.x, 2.2))).mul(sst(0.86, 0.35, r)).toVar();
      const lit = U.hue.mul(on).mul(glow.mul(2).add(1.5)).add(mix(u.colA, u.colB, h2(id.x, 6.6)).mul(rain).mul(0.5));
      const tile = on.mul(0.45).mul(sst(0.5, 0.42, max(abs(f.x.sub(0.5)), abs(f.y.sub(0.5)))));
      const halo = U.hue.mul(exp(r.mul(-3.6))).mul(glow.mul(0.4).add(0.08));
      return lit.mul(ink.add(tile)).add(mix(accent, vec3(1), 0.5).mul(ink).mul(step(0.94, drop)).mul(0.8).mul(sst(0.9, 0.4, r))).add(halo);
    },
    carved: ({ p, r, px, a }) => {
      const edges = [0.13, 0.29, 0.46, 0.64, 0.84];
      const ring = step(edges[1], r).add(step(edges[2], r)).add(step(edges[3], r)).toVar();
      const lo = mix(mix(mix(float(edges[0]), float(edges[1]), step(0.5, ring)), float(edges[2]), step(1.5, ring)), float(edges[3]), step(2.5, ring)).toVar();
      const hi = mix(mix(mix(float(edges[1]), float(edges[2]), step(0.5, ring)), float(edges[3]), step(1.5, ring)), float(edges[4]), step(2.5, ring)).toVar();
      const many = ring.mul(4).add(6).toVar();
      const way = mod(ring, 2).mul(2).sub(1);
      const turnd = a.div(TAU).mul(many).add(notch.mul(way)).add(ring.mul(0.37)).toVar();
      const cell = floor(turnd).toVar();
      const f = vec2(fract(turnd).sub(0.5), r.sub(lo).div(hi.sub(lo)).sub(0.5)).toVar();
      const arc = r.mul(TAU).div(many).toVar();
      const block = vec2(f.x.mul(arc), f.y.mul(hi.sub(lo))).toVar();
      const inX = arc.mul(0.5).sub(abs(block.x)).toVar();
      const inY = hi.sub(lo).mul(0.5).sub(abs(block.y)).toVar();
      const inn = min(inX.sub(0.004), inY.sub(0.009)).toVar();
      const rnd = h2(wholeMod(S, cell, many), ring.add(2)).toVar();
      // chiselled stone, its edges broken; light from above and from the middle
      const grit = rel(block.mul(1.4).add(vec2(rnd, ring.mul(0.31)))).toVar();
      const chip = inn.sub(grit.x.sub(0.45).mul(0.022)).toVar();
      const slab = sst(0, px.mul(1.5).add(0.004), chip).toVar();
      const bevel = sst(0.03, 0.002, chip).toVar();
      const out = p.div(max(r, 0.01)).toVar();
      const round = vec2(out.y, out.x.negate());
      const n2 = select(inX.lessThan(inY), round.mul(select(block.x.greaterThan(0), float(-1), float(1))), out.mul(select(block.y.greaterThan(0), float(1), float(-1)))).toVar();
      const slope = n2.mul(bevel).add(vec2(grit.y, grit.z).mul(0.5));
      const tint = mix(ctx.lib.own('wall').main, ctx.lib.own('wall').second, rnd.mul(0.7));
      const lit = max(dot(slope, vec2(-0.3, 0.95)).mul(0.9).add(0.26), 0.03);
      const stone = tint.mul(grit.x.mul(0.6).add(0.32)).mul(lit).add(U.hue.mul(max(dot(slope, out.negate()), 0)).mul(glow.mul(1.7).add(0.3)).mul(exp(r.mul(-1.7))));
      // a rune: a stave and two arms, another on every stone; they light one after the other round their ring
      const b = block.div(hi.sub(lo).mul(0.62)).toVar();
      const seg = (p0, p1) => { const e = p1.sub(p0); const v = b.sub(p0); return length(v.sub(e.mul(clamp(dot(v, e).div(max(dot(e, e), 1e-4)), 0, 1)))); };
      const k1 = floor(rnd.mul(3)).sub(1); const k2 = floor(fract(rnd.mul(7)).mul(3)).sub(1); const side = step(0.5, fract(rnd.mul(13))).mul(2).sub(1);
      const d = min(min(seg(vec2(0, -0.46), vec2(0, 0.46)), seg(vec2(0, k1.mul(0.16).add(0.12)), vec2(side.mul(0.3), k1.mul(0.16).add(0.36)))),
        min(seg(vec2(0, k2.mul(0.16).sub(0.16)), vec2(side.mul(-0.3), k2.mul(0.16).add(0.08))), seg(vec2(side.mul(0.3), k1.mul(0.16).add(0.36)), vec2(side.mul(0.3).mul(step(0.4, fract(rnd.mul(5)))), k1.mul(0.16).sub(0.05)))));
      const cutw = px.div(hi.sub(lo).mul(0.62)).mul(0.8).toVar();
      const rune = sst(cutw.add(0.085), float(0.045), d).toVar();
      const his = step(abs(mod(cell, 4).sub(mod(turn, 4))), 0.5);
      const fire = mix(three(ring), U.hue, his).mul(his.mul(glow).mul(2.6).add(band(ring.mul(7).add(2)).mul(0.9)).add(0.12));
      const col = mix(U.hue.mul(exp(r.mul(-1.2))).mul(glow.mul(2.1).add(0.55)), stone.mul(rune.mul(0.75).oneMinus()).add(fire.mul(rune)), slab).toVar();
      // the hole in the middle, and what lies outside the last ring
      const core = U.hue.mul(exp(sq(r).mul(-60)).mul(glow.mul(2).add(0.9))).add(vec3(1).mul(exp(sq(r).mul(-300)).mul(glow.add(0.4))));
      col.assign(mix(col, core, sst(edges[0] + 0.008, edges[0] - 0.008, r)));
      return mix(col, U.haze.add(U.hue.mul(bell(r.sub(edges[4]), 0.03)).mul(glow.mul(0.8).add(0.12))), sst(edges[4] - 0.004, edges[4] + 0.01, r));
    },
    vents: ({ p, r, px, back }) => {
      // the lamp behind, seen between the blades
      const l = back(1.7).toVar();
      const rl = length(l).toVar();
      const lamp = U.hue.mul(exp(rl.mul(-1.5)).mul(glow.mul(2.1).add(0.6))).add(vec3(1).mul(exp(sq(rl).mul(-14)).mul(glow.mul(1.1).add(0.3))))
        .mul(sst(0.03, 0.05, abs(fract(rl.mul(4.5)).sub(0.5))).mul(0.55).add(0.45)).toVar();
      // nine blades, swept back, each a curved sheet: its leading edge catches the light, its foot is in the hub's shade
      const b = back(1.15).toVar();
      const rb = length(b).toVar();
      const ab = atan(b.y, b.x).add(wheel.mul(1.6)).add(rb.mul(1.15)).toVar();
      const at = ab.div(TAU).mul(9).toVar();
      const f = fract(at).toVar();
      const wide = px.mul(9 / TAU).div(max(rb, 0.05)).add(0.012).toVar();
      const blade = sst(0, wide, f).mul(sst(0.6, float(0.6).sub(wide), f)).mul(sst(0.71, 0.69, rb)).toVar();
      const scratch = rel(vec2(rb.mul(2.1), floor(at).mul(0.17).add(f.mul(0.06)))).x;
      const metal = mix(ctx.lib.own('wall').main, vec3(0.55), 0.35);
      const sheet = metal.mul(sst(0.62, 0.05, f).mul(0.42).add(0.05)).mul(scratch.mul(0.7).add(0.5)).mul(sst(0.1, 0.45, rb).mul(0.8).add(0.2))
        .add(mix(U.hue, vec3(1), 0.3).mul(bell(f.sub(0.035), 0.035)).mul(glow.mul(1.4).add(0.4)));
      const col = mix(lamp, sheet, blade).toVar();
      // the ring it runs in, bolted down, and three struts before it
      const ring = sst(0.695, 0.7, r).mul(sst(0.86, 0.85, r)).toVar();
      const an = atan(p.y, p.x).toVar();
      const bolt = sst(0.026, 0.018, length(vec2(fract(an.div(TAU).mul(24)).sub(0.5).mul(r.mul(TAU / 24)), r.sub(0.78))));
      const lip = bell(r.sub(0.705), 0.012).mul(glow.mul(1.2).add(0.25)).add(bell(r.sub(0.845), 0.01).mul(0.25));
      const frame = metal.mul(rel(vec2(an.mul(0.9), r.mul(2))).x.mul(0.22).add(0.08)).mul(p.y.mul(0.5).add(0.75)).add(U.hue.mul(lip)).add(metal.mul(bolt).mul(0.4));
      const third = abs(fract(an.div(TAU).mul(3).add(0.08)).sub(0.5)).mul(r.mul(TAU / 3)).toVar();
      const strut = sst(0.034, 0.028, third).mul(sst(0.7, 0.69, r));
      const hub = sst(0.165, 0.16, r).toVar();
      const nose = metal.mul(p.y.mul(2.2).add(0.55).max(0.05)).mul(0.5).add(U.hue.mul(bell(fract(r.mul(9).sub(an.div(TAU)).sub(wheel.mul(0.5))).sub(0.5), 0.13)).mul(0.5).mul(glow.add(0.3))).add(U.hue.mul(bell(r.sub(0.155), 0.012)).mul(glow.mul(1.5).add(0.3)));
      col.assign(mix(col, metal.mul(0.06).add(U.hue.mul(bell(third.sub(0.03), 0.005)).mul(0.35)), strut));
      col.assign(mix(col, frame, ring));
      col.assign(mix(col, nose, hub));
      return mix(col, U.haze, sst(0.85, 0.87, r));
    },
    geode: ({ p, r, px, back }) => {
      // the star: one wedge of it, turned into six (a mirror between each two)
      const c = back(1.15).toVar();
      const rc = length(c).toVar();
      const ac = atan(c.y, c.x).add(notch.mul(Math.PI / 6)).toVar();
      const w = abs(mod(ac, Math.PI / 3).sub(Math.PI / 6)).toVar();
      const g = vec2(cos(w), sin(w)).mul(rc).mul(5.2).add(vec2(flow.mul(-0.22), 0)).toVar();
      const { f1, f2, id, to } = nearest(g, true);
      const edge = f2.sqrt().sub(f1.sqrt()).toVar();
      const line = sst(px.mul(5.2).mul(1.6).add(0.05), 0.0, edge);
      // each facet leans its own way: the light behind comes through one more than through the next
      const lean = dot(normalize(vec2(id.sub(0.5), fract(id.mul(7.7)).sub(0.5)).add(1e-3)), to).mul(0.8).add(0.55);
      const level = band(floor(id.mul(31)));
      const deep = exp(rc.mul(-2.4)).toVar();
      const col = three(floor(id.mul(9))).mul(lean).mul(deep.mul(glow.mul(1.1).add(0.7)).add(sq(level).mul(1.7)).add(0.03)).toVar();
      col.addAssign(mix(U.hue, vec3(1), 0.5).mul(line).mul(deep.mul(1.1).add(0.08)).mul(glow.mul(0.8).add(0.5)));
      // the heart: a cut stone of twelve points, and the light that breaks out of it
      const star = rc.mul(float(1).add(w.mul(2.1))).toVar();
      const heart = sst(0.2, 0.185, star);
      const table = sst(0.02, 0.2, star);
      col.assign(mix(col, mix(vec3(1), U.hue, table.mul(0.85)).mul(step(0.26, w).mul(0.5).add(0.6)).mul(glow.mul(1.5).add(0.55)), heart));
      col.addAssign(U.hue.mul(bell(w, float(0.012).div(max(rc, 0.05)))).mul(exp(rc.mul(-3.2))).mul(glow.mul(1.8).add(0.12)));
      const glint = step(0.9, fract(id.mul(13).add(floor(turn).mul(0.37)))).mul(glow).mul(sst(0.45, 0, f1.sqrt()));
      return col.add(vec3(1).mul(glint).mul(0.8)).mul(sst(1.0, 0.6, r));
    },
    led: ({ p, r, px, a }) => {
      const rays = 40;
      const rows = 9;
      const at = a.sub(Math.PI / 2).div(TAU).add(1).mul(rays).add(0.5).toVar();
      const ray = mod(floor(at), rays).toVar();
      const row = r.sub(0.2).div(0.6).mul(rows).toVar();
      const k = floor(row).toVar();
      const spot = vec2(fract(at).sub(0.5).mul(r.mul(TAU / rays)), fract(row).sub(0.5).mul(0.6 / rows)).toVar();
      const size = r.mul(0.052).add(0.006).toVar();
      const lamp = sst(size.add(px.mul(0.8)), size.sub(px.mul(0.8)), length(spot)).mul(step(0, k)).mul(step(k, rows - 1)).toVar();
      const bulge = sst(size, 0, length(spot)).mul(0.6).add(0.55);
      // the bass at the foot, both ways up to the treble; the last lamp of a ray stands a moment longer
      const level = band(abs(ray.sub(rays / 2)).mul(-31 / (rays / 2)).add(31)).mul(1.25).mul(rows).toVar();
      const on = step(k.add(0.35), level).toVar();
      const top = step(k.sub(0.65), level).mul(on.oneMinus());
      const hue = mix(mix(u.colB, u.colA, sst(1, 5, k)), accent, sst(5, 8, k));
      const col = hue.mul(on).mul(1.25).add(vec3(1).mul(top).mul(0.9)).add(hue.mul(0.035)).mul(lamp).mul(bulge).toVar();
      // in the middle a disc of lamps that fills with the beat
      const g = p.div(0.034).toVar();
      const small = sst(0.42, 0.3, length(fract(g).sub(0.5))).mul(sst(0.175, 0.165, r));
      const mid = length(floor(g).add(0.5)).mul(0.034);
      col.addAssign(mix(U.hue, vec3(1), glow.mul(0.4)).mul(small).mul(step(mid, glow.mul(0.15).add(0.035)).mul(1.7).add(0.06)));
      const flashRow = step(abs(k.sub(U.ages.x.mul(22))), 0.6);
      return col.add(U.hue.mul(flashRow).mul(lamp).mul(0.8)).add(U.hue.mul(exp(r.mul(-3))).mul(glow.mul(0.22).add(0.03)));
    },
    ice: ({ p, r, px, a, back }) => {
      const pale = ctx.lib.own('ice').main;
      const l = back(2.2).toVar();
      // blocks of ice, each bending what is behind it its own way
      const g = p.mul(4.4).toVar();
      const { f1, f2, id } = nearest(g);
      const fine = rel(p.mul(0.9)).toVar();
      const bend = vec2(id.sub(0.5), fract(id.mul(9.1)).sub(0.5)).mul(0.24).add(vec2(fine.y, fine.z).mul(0.12));
      const s = length(l.add(bend)).toVar();
      const warm = U.hue;
      const sun = warm.mul(exp(s.mul(-2.6)).mul(glow.mul(1.5).add(0.7))).add(mix(warm, vec3(1), 0.7).mul(exp(sq(s).mul(-13)).mul(glow.mul(1.1).add(0.8))));
      // the ring round a sun in ice, in the scene's three colours
      const hoop = length(l);
      const halo = u.colA.mul(bell(hoop.sub(0.95), 0.05)).add(accent.mul(bell(hoop.sub(1.05), 0.05))).add(u.colB.mul(bell(hoop.sub(1.16), 0.05))).mul(snare.mul(0.8).add(0.16));
      const joint = sst(0.09, 0, f2.sqrt().sub(f1.sqrt()));
      const body = pale.mul(fine.x.mul(0.3).add(0.05)).mul(sst(1.1, 0, r).mul(0.5).add(0.35)).add(sun.mul(fine.x.mul(0.5).add(0.62))).add(halo)
        .add(mix(pale, warm, 0.4).mul(joint).mul(exp(s.mul(-1.5)).mul(0.55).add(0.08))).toVar();
      // the kick's cracks: they shoot out from where it hit and heal
      const seed = floor(turn).toVar();
      const hit = vec2(h2(seed, 1.3).sub(0.5), h2(seed, 2.9).sub(0.5)).mul(0.5);
      const v = p.sub(hit).toVar();
      const rv = length(v).toVar();
      const many = 11;
      const av = atan(v.y, v.x).div(TAU).mul(many).add(rel(vec2(rv.mul(0.35), seed.mul(0.13))).x.sub(0.5).mul(1.5)).toVar();
      const spoke = abs(fract(av).sub(0.5)).mul(rv.mul(TAU / many));
      const reach = sst(0, 0.12, U.ages.x).mul(h2(floor(av), seed).mul(0.6).add(0.35)).toVar();
      const web = abs(fract(rv.mul(5.5).add(h2(floor(av), seed.add(4)))).sub(0.5)).mul(1 / 5.5);
      const crack = sst(px.mul(1.2).add(0.006), 0, min(spoke, web.add(0.003))).mul(sst(reach, reach.sub(0.08), rv)).mul(exp(U.ages.x.mul(-1.9)));
      return body.add(mix(warm, vec3(1), 0.6).mul(crack).mul(1.1));
    },
    glass: ({ p, r, px, a, back, P }) => {
      const open = outsideOf(ctx, P, U.hue).mul(1.5).toVar();
      const far = back(2.4).toVar();
      const rf = length(far).toVar();
      const af = atan(far.y, far.x).toVar();
      // stars behind it, a few of them on every beat brighter
      const g = far.mul(9).toVar();
      const id = floor(g);
      const star = h2(id.x, id.y).toVar();
      const spot = length(fract(g).sub(0.5).sub(vec2(fract(star.mul(31)).sub(0.5), fract(star.mul(57)).sub(0.5)).mul(0.6)));
      open.addAssign(vec3(1).mul(sst(0.16, 0.02, spot)).mul(step(0.7, star)).mul(glow.mul(step(0.86, star)).mul(1.4).add(0.45)));
      // the dark sun and its corona: long where its band is loud, in threads that lean
      const R = 0.62;
      const from = max(rf.sub(R), 0).toVar();
      const where = fract(af.sub(Math.PI / 2).div(TAU).add(1)).toVar();
      const both = abs(where.mul(2).sub(1)).mul(31).toVar();
      const level = mix(band(floor(both)), band(min(floor(both).add(1), 31)), fract(both)).toVar();
      const thread = rel(vec2(where.mul(4).add(from.mul(0.12)), from.mul(0.16).sub(flow.mul(0.03)))).x.mul(0.8).add(rel(vec2(where.mul(9).sub(from.mul(0.1)), 0.4)).x.mul(0.6)).toVar();
      const long = level.mul(1.5).add(glow.mul(0.35)).add(0.26);
      const corona = exp(from.div(long).mul(-2.7)).mul(pow(thread.add(0.18), 2)).toVar();
      const col = open.add(mix(U.hue, three(turn.add(1)), sst(0, 0.7, from)).mul(corona).mul(glow.mul(1.1).add(0.9))).toVar();
      const limb = bell(rf.sub(R), 0.035).mul(glow.mul(1.2).add(0.7));
      const disc = sst(R + 0.012, R - 0.012, rf);
      col.assign(mix(col, u.colA.mul(0.012), disc));
      col.addAssign(mix(U.hue, vec3(1), 0.55).mul(limb));
      // the last light on its rim, at another place on every beat
      const bead = vec2(cos(notch.mul(1.05)), sin(notch.mul(1.05))).mul(R);
      const db = far.sub(bead).toVar();
      col.addAssign(vec3(1).mul(exp(dot(db, db).mul(-60)).mul(1.6)).add(U.hue.mul(bell(db.y, 0.025).mul(exp(abs(db.x).mul(-3))).add(exp(length(db).mul(-5)).mul(0.6)))).mul(glow.mul(1.1).add(0.12)));
      // the tube's own struts run on, darker the further in
      const wall = length(p.div(vec2(...HALF))).toVar();
      const n = float(END_AT / 12).div(max(wall, 0.05)).toVar();
      const ring = sst(0.12, 0.05, abs(fract(n.add(U.deep.z)).sub(0.5))).mul(sst(0.66, 0.96, wall)).mul(sst(0.3, 0.06, px.mul(END_AT / 12).div(sq(max(wall, 0.05)))));
      const bar = sst(0.06, 0.03, abs(fract(atan(p.x.div(HALF[0]), p.y.div(HALF[1]).negate()).div(Math.PI / 6).add(0.5)).sub(0.5)).mul(wall)).mul(sst(0.62, 0.9, wall));
      return mix(col, U.haze.mul(1.6).add(U.hue.mul(0.05)), max(ring, bar).mul(0.85));
    },
    liquid: ({ p, r, px, back }) => {
      // a funnel: the further in, the deeper
      const c = back(1.25).toVar();
      const rc = max(length(c), 0.012).toVar();
      const ln = log(rc).toVar();
      const s = atan(c.y, c.x).div(TAU).add(ln.mul(0.42)).add(wheel.mul(0.21)).toVar();
      const w1 = rel(vec2(s.mul(2), ln.mul(0.2).add(wheel.mul(0.035)))).toVar();
      const w2 = rel(vec2(s.mul(5).add(w1.x.mul(0.2)), ln.mul(0.55).add(wheel.mul(0.07)).add(0.3))).toVar();
      const arm = pow(sin(s.mul(TAU * 3).add(w1.x.sub(0.5).mul(2.6))).mul(0.5).add(0.5), 3).toVar();
      const crest = sst(0.52, 0.78, w2.x.mul(0.55).add(arm.mul(0.5))).toVar();
      const body = mix(u.colB.mul(0.12), u.colA.mul(0.3), w1.x).mul(sst(0, 0.7, rc).mul(0.7).add(0.3));
      // the light at its bottom shines up through the water and along the crests
      const eye = exp(rc.mul(-5.4)).toVar();
      const col = body.add(U.hue.mul(eye).mul(glow.mul(2).add(0.8))).add(mix(U.hue, vec3(1), 0.5).mul(crest).mul(eye.mul(1.4).add(0.3)).mul(glow.mul(0.7).add(0.55))).toVar();
      const shine = pow(max(w2.y.mul(1.6).add(w1.z.mul(1.2)).add(0.32), 0), 6);
      col.addAssign(mix(u.colA, vec3(1), 0.6).mul(min(shine, 1.5)).mul(0.42));
      col.addAssign(vec3(1).mul(exp(sq(rc).mul(-420)).mul(glow.mul(1.4).add(0.6))));
      // a kick's ripple climbs out of it
      const way = U.ages.x.mul(1.15).toVar();
      col.addAssign(mix(accent, vec3(1), 0.35).mul(bell(rc.sub(way), 0.035)).mul(exp(way.mul(-2.4))).mul(w2.x.add(0.3)).mul(1.4));
      return col;
    },
  };

  m.userData.ends = Object.keys(draw);
  m.colorNode = Fn(() => {
    const p = q.mul(vec2(...HALF)).toVar();
    const px = length(fwidth(p)).mul(0.7).add(1e-4).toVar();
    const r = length(p).toVar();
    const wall = length(q).toVar();
    const a = atan(p.y, p.x).toVar();
    /** The place seen through the round on what stands `k` times as far out, in the round's measure there. */
    const back = (k) => p.sub(U.deep.xy.mul(2 - 2 / k)).mul(k);
    const seen = { p, px, r, a, back, P: S.varying(place, 'endP') };
    const edge = U.kinds.z.toVar();
    const kind = select(wall.lessThan(edge), U.kinds.y, U.kinds.x).toVar();
    const col = vec3(0).toVar();
    let chain = null;
    SURFACE_ORDER.forEach((name, i) => {
      if (!draw[name]) return;
      const here = () => { col.assign(draw[name](seen)); };
      chain = chain ? chain.ElseIf(kind.lessThan(i + 0.5), here) : If(kind.lessThan(i + 0.5), here);
    });
    // it goes over into the haze the walls fade into, and throws its light on that
    const far = sst(1.02, 0.66, wall);
    const air = U.haze.mul(exp(wall.mul(-1.3)).mul(1.5).add(1));
    col.assign(mix(air, col, far));
    // the new wall's end takes the old one's place behind a line of light
    col.addAssign(U.hue.mul(bell(wall.sub(edge), 0.05)).mul(step(0.01, edge)).mul(sst(1.3, 1, edge)).mul(1.4));
    const books = SURFACE_ORDER.indexOf('books');
    // (the bookshelves have an end of their own)
    return vec4(col.mul(u.fade), step(abs(kind.sub(books)), 0.5).oneMinus());
  })();
  return m;
}
