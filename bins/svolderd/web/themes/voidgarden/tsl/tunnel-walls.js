/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tunnel's walls: what each surface of ./tunnel.js is made of. A surface is `(ctx, w) -> colour` over the wall's coordinates `w`:
//
//   zc, sc, ang, round   along the flight and round the wall in units (`SC` to one radian), the angle, 0 the floor to 1 the roof
//   pulse, lamp, tint, tri, accent   the loudness in the lights, the lamps' colour, the wall's own, the third, the scene's accent
//   P, dist              the pixel's place and how far off it is
//   lit(z, ang, up)      how lit the cell there is, a vec2: by the kicks, by the snares (./tunnel-row.js)
//   shine({ alb, gz, gs, rough, mirror })   the two lamps on the flight on a face whose height rises by `gz` a unit along the flight and by `gs` a
//                        unit round the wall
//
// Every surface is cut into cells of its own (hoops, tiles, blocks, screens, plates, facets) and asks `lit` for the middle of the cell, so the
// kicks and snares run through all of them in step with what stands on the wall. At rest a cell keeps a little light of its own.

import { codeCell, hash21, inkOf } from './code-text.js';
import { reliefOf } from '../proto/kind-kit.js';

const TAU = Math.PI * 2;
/** Units of `sc` to one radian. */
export const SC = 26;
const GIRTH = TAU * SC;
const sq = (x) => x.mul(x);

/** The two lamps on the flight, as light on the wall: `lamps` is [{ at, colour, reach }]; `inward` and `across` the wall's way in and its way round. */
export const shineOf = (S, { P, dist, inward, across, lamps, air }) => ({ alb, gz = S.float(0), gs = S.float(0), rough = 0.5, mirror = 0 }) => S.Fn(() => {
  const { vec3, float, max, pow, dot, normalize, inverseSqrt, mix, min, cameraPosition } = S;
  const see = P.sub(cameraPosition).div(max(dist, 1e-3));
  const n = normalize(inward.sub(vec3(0, 0, 1).mul(gz)).sub(across.mul(gs))).toVar();
  const r = float(rough);
  const gleam = float(2).div(max(sq(sq(r)), 0.0008)).toVar();
  const f0 = mix(vec3(0.04), alb.mul(1.6).add(0.12), float(mirror)).toVar();
  const sum = alb.mul(air).toVar();
  for (const { at, colour, reach } of lamps) {
    const to = at.sub(P).toVar();
    const d2 = dot(to, to).toVar();
    const l = to.mul(inverseSqrt(d2)).toVar();
    const spec = pow(max(dot(n, normalize(l.sub(see))), 0), gleam).mul(min(gleam.add(2).mul(0.04), 24));
    const falls = float(reach * reach).div(d2.add(reach * reach));
    sum.addAssign(colour.mul(falls).mul(alb.mul(max(dot(n, l), 0)).add(f0.mul(spec))));
  }
  return sum;
})();

/** The relief's height and its two slopes, for a grain on a wall: coarser with the distance, or it would sparkle. */
const reliefAt = (ctx, w, k, more = 0) => {
  const { S, T } = ctx;
  return S.texture(reliefOf(T), S.vec2(w.zc, w.sc).mul(k)).level(S.max(S.log2(w.dist.mul(k * 1.1)), 0).add(more));
};

/** One of the three colours `a`, `b`, `c` by the whole number `k`. */
export const oneOf = (S, k, a, b, c) => {
  const n = S.mod(k, 3);
  return S.mix(S.mix(a, b, S.step(0.5, n)), c, S.step(1.5, n));
};
/** One of the wall's three. */
const three = (S, w, k) => oneOf(S, k, w.lamp, w.tri, w.accent);
/** A colour as deep as its hue goes, its largest part 1: stays a colour when it is bright. */
export const deep = (S, c) => c.mul(c).div(S.max(S.max(c.x, S.max(c.y, c.z)), 0.05));

/** Hoops of neon round the tube, one every 5 units on black lacquer: every other one is a kick's, the others are the snares', which climb them. The
 * lacquer between them is laid in staves and takes the light of the hoops beside it. */
export const rings = (ctx, w) => ctx.S.Fn(() => {
  const { S } = ctx;
  const { float, vec3, floor, fract, mod, step, exp, abs, mix, smoothstep, sign } = S;
  const k = floor(w.zc.div(5).add(0.5)).toVar();
  const off = w.zc.sub(k.mul(5)).toVar();
  const own = mod(k, 2).toVar();
  const hit = w.lit(k.mul(5).sub(own.mul(5)).sub(1), w.ang).toVar();
  const lit = mix(hit.x, hit.y, own).toVar();
  const hue = deep(S, three(S, w, floor(k.div(2)).add(own.mul(2)))).toVar();
  // the tube: a white middle, its colour round it, held by a dark clamp at every stave
  const thick = mix(float(0.3), float(0.17), own);
  const stave = w.ang.div(TAU).mul(28).toVar();
  const clamped = smoothstep(0.03, 0.055, abs(fract(stave.add(0.5)).sub(0.5))).toVar();
  const tube = smoothstep(thick, thick.mul(0.45), abs(off)).mul(clamped);
  const heart = smoothstep(thick.mul(0.5), 0, abs(off)).mul(clamped);
  const level = lit.mul(1.9).add(w.pulse.mul(0.12)).add(0.1).toVar();
  const neon = hue.mul(tube).mul(level).add(mix(hue, vec3(1), 0.75).mul(heart).mul(lit.mul(1.4).add(0.05)));
  // its light on the lacquer, and the lamps' long gleams on the round of every stave
  const f = fract(stave).sub(0.5).toVar();
  const seam = smoothstep(0.47, 0.5, abs(f)).toVar();
  const lacquer = w.shine({ alb: w.tint.mul(0.09).add(0.012), gs: f.mul(0.9).add(sign(f).mul(seam).mul(1.5)), rough: 0.17, mirror: 0.55 }).mul(seam.mul(-0.7).add(1));
  const thrown = hue.mul(exp(abs(off).mul(-0.75))).mul(level).mul(f.mul(f).mul(-1.6).add(0.75)).mul(0.5);
  return lacquer.add(thrown.mul(step(thick, abs(off)))).add(neon);
})();

/** Tiles of dark glass, six-sided, their edges broken: a kick lights two in three of a ring from inside, a snare the rest. */
export const hexes = (ctx, w) => ctx.S.Fn(() => {
  const { S } = ctx;
  const { float, vec2, floor, fract, mod, select, step, abs, max, mix, sign, smoothstep, length } = S;
  // (sixteen rows of them close the ring)
  const size = GIRTH / 16 / 1.7320508;
  const p = vec2(w.zc, w.sc).div(size);
  const s2 = vec2(1, 1.7320508);
  const a = mod(p, s2).sub(s2.mul(0.5));
  const b = mod(p.sub(s2.mul(0.5)), s2).sub(s2.mul(0.5));
  const gv = select(a.dot(a).lessThan(b.dot(b)), a, b).toVar();
  const mid = p.sub(gv).toVar();
  // the cell's centre in half units, a whole number (a float difference would make the hash noise)
  const id = floor(mid.mul(2).add(0.5)).toVar();
  const q = abs(gv).toVar();
  const slant = q.dot(vec2(0.5, 0.8660254)).toVar();
  const edge = float(0.5).sub(max(slant, q.x)).toVar();
  const h = hash21(S, id.x, id.y).toVar();
  const hit = w.lit(mid.x.mul(size), mid.y.mul(size).div(SC)).toVar();
  const mine = step(0.34, h).toVar();
  const lit = mix(hit.y, hit.x, mine).toVar();
  const hue = deep(S, mix(w.accent, three(S, w, floor(h.mul(9))), mine)).toVar();
  // the broken edge falls to the joint on the side it is nearest to
  const way = select(q.x.greaterThan(slant), vec2(sign(gv.x), 0), sign(gv).mul(vec2(0.5, 0.8660254))).toVar();
  const falls = smoothstep(0.1, 0.045, edge).mul(-1.1).toVar();
  const lean = vec2(h.sub(0.5), fract(h.mul(7.3)).sub(0.5)).mul(0.16);
  const slope = way.mul(falls).add(lean).toVar();
  const joint = smoothstep(0.045, 0.015, edge).toVar();
  const body = w.shine({ alb: w.tint.mul(0.11).mul(h.mul(0.8).add(0.6)), gz: slope.x, gs: slope.y, rough: 0.16, mirror: 0.45 }).mul(joint.oneMinus());
  // light inside the glass: stronger to its rim, where it leaves
  const inside = smoothstep(0, 0.55, length(gv)).mul(0.75).add(0.25).mul(smoothstep(0.045, 0.1, edge)).toVar();
  const rest = step(0.86, fract(h.mul(13))).mul(0.16);
  return body.add(hue.mul(inside).mul(lit.mul(1.5).add(rest))).add(w.lamp.mul(joint).mul(hit.x.mul(1.3).add(w.pulse.mul(0.2)).add(0.13)));
})();

/** The nearest two distances, the nearest point's number (0 to 1), and from its point to here, of a jittered cell field at `p` (a vec2 in cells);
 * `mid` where that point is. */
export const cells = (ctx, p, drift = null) => {
  const { S } = ctx;
  const { float, vec2, floor, fract, length, min, max, select } = S;
  const i = floor(p);
  const f = fract(p);
  let f1 = float(8);
  let f2 = float(8);
  let id = float(0);
  let from = vec2(0);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const c = i.add(vec2(dx, dy));
      const jit = vec2(hash21(S, c.x, c.y), hash21(S, c.y.add(17.3), c.x.add(5.1)));
      const move = drift ? drift(jit) : jit.mul(0.5).add(0.25);
      const to = f.sub(vec2(dx, dy).add(move)).toVar();
      const d = length(to).toVar();
      const nearer = d.lessThan(f1);
      id = select(nearer, hash21(S, c.x.add(3.3), c.y.add(8.8)), id).toVar();
      from = select(nearer, to, from).toVar();
      f2 = min(f2, max(d, f1)).toVar();
      f1 = min(f1, d).toVar();
    }
  }
  return { f1, f2, id, from, mid: p.sub(from) };
};

/** Living tissue: wet cushions between veins, dark until a hit. A kick runs down the veins and shows red through the cushions; a snare lights some from
 * inside. */
export const veins = (ctx, w) => ctx.S.Fn(() => {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const { float, vec2, vec3, sin, mix, smoothstep, step } = S;
  const p0 = vec2(w.zc, w.sc).div(9);
  const p = p0.add(sin(p0.yx.mul(1.3).add(u.time.mul(0.2))).mul(0.35));
  const { f1, f2, id, from, mid } = cells(ctx, p, (jit) => jit.mul(0.5).add(sin(u.time.mul(0.3).add(jit.mul(TAU))).mul(0.25).add(0.25)));
  const hit = w.lit(mid.x.mul(9), mid.y.mul(9).div(SC)).toVar();
  const gap = f2.sub(f1).toVar();
  const vein = smoothstep(0.13, 0.02, gap).toVar();
  const grain = reliefAt(ctx, w, 0.09).toVar();
  // a cushion, sunk where it meets the next, and the vein standing in the furrow
  const steep = smoothstep(0.75, 0.1, gap).mul(0.95).toVar();
  const slope = from.mul(steep.negate()).add(grain.yz.mul(0.35)).toVar();
  const flesh = mix(vec3(0.42, 0.13, 0.1), w.tint, 0.55).toVar();
  const body = w.shine({ alb: flesh.mul(grain.x.mul(0.36).add(0.1)).mul(smoothstep(0.02, 0.4, gap).mul(0.75).add(0.25)), gz: slope.x, gs: slope.y, rough: 0.3, mirror: 0.12 });
  const own = step(0.6, id);
  const under = deep(S, mix(w.lamp, vec3(1, 0.25, 0.12), 0.45)).mul(smoothstep(0.1, 0.8, gap)).mul(hit.x.mul(0.85).mul(own.oneMinus()).add(0.02))
    .add(deep(S, w.accent).mul(smoothstep(0.9, 0.1, f1)).mul(own).mul(hit.y).mul(0.9));
  const blood = deep(S, w.lamp).mul(vein).mul(hit.x.mul(2.1).add(w.pulse.mul(0.25)).add(0.15)).add(vec3(1).mul(smoothstep(0.06, 0.01, gap)).mul(hit.x).mul(0.5));
  return body.add(under).add(blood);
})();

/** The screens of the data wall: `size` a screen along the flight and round the wall (units; a cell of the row, a fourteenth of the round), `text` its
 * characters along it and its lines. */
export const SCREEN = Object.freeze({ long: 10, around: 14, text: Object.freeze([5, 6]) });

/** A wall of screens in steel frames: most run code, some show the spectrum, some one large sign that changes on the beat, some are off. A kick turns
 * the screens of a ring over, dark letters on a lit ground, a snare does it to the signs and the spectra as it climbs. */
export const data = (ctx, w) => ctx.S.Fn(() => {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u;
  const { float, vec2, vec3, floor, fract, mod, select, step, abs, min, max, mix, smoothstep, sign, int, clamp } = S;
  const tall = GIRTH / SCREEN.around;
  // (read from the middle of the tube, both walls run the right way round)
  const side = select(w.ang.greaterThan(0), float(1), float(-1)).toVar();
  const along = w.zc.div(SCREEN.long).toVar();
  const up = w.sc.div(tall).toVar();
  const id = vec2(floor(along), floor(up)).toVar();
  const f = vec2(fract(along), fract(up)).toVar();
  const q = mix(f.oneMinus(), f, step(0, side)).toVar(); // the place on the screen, y up
  const kind = hash21(S, id.x, id.y.add(40.7)).toVar();
  const own = hash21(S, id.x.add(9.1), id.y.add(3.3)).toVar();
  const hit = w.lit(id.x.add(0.5).mul(SCREEN.long), id.y.add(0.5).mul(tall).div(SC)).toVar();
  const edge = min(min(f.x, f.x.oneMinus()).mul(SCREEN.long), min(f.y, f.y.oneMinus()).mul(tall)).toVar();
  const lies = vec2(min(f.x, f.x.oneMinus()).mul(SCREEN.long), min(f.y, f.y.oneMinus()).mul(tall)).toVar();
  const glassy = smoothstep(0.62, 0.7, edge).toVar();
  // the frame: brushed steel, broken at both its edges
  const out = select(lies.x.lessThan(lies.y), vec2(sign(f.x.sub(0.5)), 0), vec2(0, sign(f.y.sub(0.5))));
  const slope = out.mul(smoothstep(0.24, 0.05, edge).negate().add(smoothstep(0.46, 0.6, edge))).toVar();
  const frame = w.shine({ alb: mix(vec3(0.16), w.tint, 0.25).mul(0.5), gz: slope.x.mul(glassy.oneMinus()), gs: slope.y.mul(glassy.oneMinus()), rough: mix(float(0.34), float(0.11), glassy), mirror: mix(float(0.7), float(0.1), glassy) })
    .mul(mix(smoothstep(0, 0.12, edge), float(0.3), glassy)).toVar();
  const hue = deep(S, three(S, w, floor(own.mul(9)))).toVar();
  // what it shows: how much of the pixel is lit, and in what colour at rest
  const cover = float(0).toVar();
  const ink = vec3(hue).toVar();
  const flip = float(hit.x).toVar();
  const soft = smoothstep(30, 110, w.dist).toVar();
  S.If(kind.lessThan(0.6), () => {
    const speed = floor(own.mul(3)).add(1).mul(select(own.lessThan(0.5), float(1), float(-1)));
    const line = q.y.mul(SCREEN.text[1]).toVar();
    const run = q.x.mul(SCREEN.text[0]).add(u.time.mul(speed).mul(0.8)).toVar();
    const cell = floor(run);
    if (ctx.atlas) {
      const g = codeCell(S, ctx.atlas, vec2(mod(cell, 40), floor(line).add(floor(kind.mul(900))).add(floor(cell.div(40)).mul(131))), vec2(fract(run), fract(line)), floor(u.time.mul(0.6)), float(0.05), { min: 16, max: 38 });
      // (letters too small to read are a row of light)
      cover.assign(mix(g.cover, smoothstep(0.1, 0.3, abs(fract(line).sub(0.5))).oneMinus().mul(0.34), soft));
      ink.assign(mix(inkOf(S, g.kind, { a: w.lamp, b: w.tint, c: w.tri }), hue, 0.4));
    }
  }).ElseIf(kind.lessThan(0.78), () => {
    // ten columns of the spectrum, in steps
    const col = floor(q.x.mul(10));
    const level = ctx.audio?.spectrum ? clamp(ctx.audio.spectrum(int(col.mul(3).add(floor(own.mul(20))))).mul(1.5).add(u.bass.mul(0.15)).add(0.06), 0, 1) : u.bass;
    const row = floor(q.y.mul(12));
    cover.assign(step(row.add(0.5).div(12), level).mul(smoothstep(0.46, 0.38, abs(fract(q.x.mul(10)).sub(0.5)))).mul(smoothstep(0.42, 0.3, abs(fract(q.y.mul(12)).sub(0.5)))));
    ink.assign(mix(hue, w.accent, row.div(12)));
    flip.assign(hit.y);
  }).ElseIf(kind.lessThan(0.93), () => {
    if (ctx.atlas) {
      const g = codeCell(S, ctx.atlas, vec2(12, id.x.mul(7).add(id.y)), clamp(q.sub(vec2(0.2, 0.06)).div(vec2(0.6, 0.88)), 0.01, 0.99), w.turn.add(floor(own.mul(20))), float(0), { comment: 0, min: 30, max: 38 });
      cover.assign(g.cover);
    }
    flip.assign(max(hit.x, hit.y));
  }).Else(() => {
    // off: a lamp that waits
    cover.assign(smoothstep(0.05, 0.03, S.length(q.sub(vec2(0.9, 0.12)).mul(vec2(1, tall / SCREEN.long)))));
    flip.assign(0);
  });
  const over = smoothstep(0.2, 0.42, flip).mul(flip).toVar();
  const lines = smoothstep(0.5, 0.2, abs(fract(q.y.mul(48)).sub(0.5))).mul(smoothstep(40, 12, w.dist)).mul(0.35).oneMinus();
  // (lit from behind by two tubes along it: brighter over them, dark at the frame, the letters black before it)
  const tube = abs(abs(q.y.sub(0.5)).sub(0.22)).toVar();
  const back = smoothstep(0.3, 0, tube).mul(0.75).add(0.25).mul(smoothstep(0.55, 2.4, edge).mul(0.7).add(0.3)).toVar();
  const lamp = mix(hue, vec3(1), smoothstep(0.1, 0, tube).mul(0.22)).mul(back).mul(smoothstep(0.08, 0.5, cover).mul(0.94).oneMinus()).mul(1.45);
  const picture = mix(ink.mul(cover).mul(w.pulse.mul(0.7).add(0.55)), lamp, over).add(hue.mul(0.018)).mul(lines);
  // the light of a lit screen falls on its frame
  return frame.add(picture.mul(glassy)).add(hue.mul(glassy.oneMinus()).mul(over).mul(smoothstep(0, 0.6, edge)).mul(0.22));
})();

/** Hewn stone: courses of blocks of different lengths, their edges worn, no two lying quite even. Light stands in the joints: a kick runs through them ring by
 * ring. Some blocks have a sign cut in them, which a snare lights. */
export const carved = (ctx, w) => ctx.S.Fn(() => {
  const { S } = ctx;
  const { float, vec2, vec3, floor, fract, max, min, mix, abs, sign, smoothstep, step, exp, dot, clamp, length, select } = S;
  const high = GIRTH / 36;
  const q = w.sc.div(high).toVar();
  const row = floor(q).toVar();
  const long = hash21(S, row, float(5.7)).mul(5).add(7).toVar();
  const x = w.zc.div(long).add(hash21(S, row, float(1.9))).toVar();
  const col = floor(x).toVar();
  const h = hash21(S, col.add(row.mul(17)), row.add(3.1)).toVar();
  const h2 = fract(h.mul(17.3)).toVar();
  const h3 = fract(h.mul(91.7)).toVar();
  const at = vec2(fract(x).sub(0.5).mul(long), fract(q).sub(0.5).mul(high)).toVar();
  const hit = w.lit(col.add(0.5).sub(hash21(S, row, float(1.9))).mul(long), row.add(0.5).mul(high).div(SC)).toVar();
  const grain = reliefAt(ctx, w, 0.062).toVar();
  const fine = reliefAt(ctx, w, 0.27, 1).toVar();
  // the edges are worn, more where the stone is soft
  const e = vec2(long, high).mul(0.5).sub(abs(at)).add(grain.yz.mul(0.35)).sub(grain.x.sub(0.5).mul(0.35)).toVar();
  const edge = min(e.x, e.y).toVar();
  const wear = h2.mul(0.6).add(0.6).toVar();
  const fall = smoothstep(wear, 0, edge).mul(2.2).toVar();
  const side = select(e.x.lessThan(e.y), vec2(sign(at.x), 0), vec2(0, sign(at.y)));
  const slope = side.mul(fall.negate()).add(vec2(h2.sub(0.5), h3.sub(0.5)).mul(0.85)).add(grain.yz.mul(1.5)).add(fine.yz.mul(0.8)).toVar();
  const ink = dot(w.tint, vec3(0.3, 0.55, 0.15)).toVar();
  // (each block is stained with one of three colours, deeper where the stone is soft)
  const stain = mix(mix(deep(S, w.tint), deep(S, w.tri), step(0.4, h3)), deep(S, w.accent), step(0.75, h3)).toVar();
  const stone = mix(mix(vec3(ink), vec3(0.42, 0.37, 0.31), 0.45), stain, h2.mul(0.35).add(0.3)).mul(h.mul(0.75).add(0.4)).mul(grain.x.mul(1.1).add(0.12)).mul(fine.x.mul(0.7).add(0.5)).toVar();
  const shade = smoothstep(-0.05, 1.1, edge).toVar(); // (the light does not get into the joints)
  // a sign on one block in four: a stave and its arms, cut in
  const f = at.div(high * 0.72).toVar();
  const to = (a, b) => { const v = b.sub(a); const r = f.sub(a); return length(r.sub(v.mul(clamp(dot(r, v).div(max(dot(v, v), 1e-4)), 0, 1)))); };
  const hand = step(0.5, h2).mul(2).sub(1);
  const j = floor(h2.mul(3)).sub(1).mul(0.16).toVar();
  const cut = min(min(to(vec2(0, -0.46), vec2(0, 0.46)), to(vec2(0, j.add(0.12)), vec2(hand.mul(0.4), j.add(0.36)))), min(to(vec2(0, j.sub(0.16)), vec2(hand.mul(-0.4), j.add(0.08))), to(vec2(hand.mul(0.4), j.add(0.36)), vec2(hand.mul(0.4), j.sub(0.08))))).toVar();
  const rune = smoothstep(float(0.085).add(w.dist.mul(0.0005)), 0.04, cut).mul(step(0.74, h)).toVar();
  const body = w.shine({ alb: stone.mul(shade).mul(rune.mul(-0.75).add(1)), gz: slope.x, gs: slope.y, rough: mix(float(0.75), float(0.4), grain.x), mirror: 0.03 });
  const seam = exp(max(edge, 0).mul(-2.6)).toVar();
  const glow = deep(S, w.lamp).mul(seam).mul(hit.x.mul(2.1).add(w.pulse.mul(0.03)).add(0.025)).add(vec3(1).mul(smoothstep(0.14, 0, edge)).mul(hit.x).mul(0.55));
  return body.add(glow).add(deep(S, w.accent).mul(rune).mul(max(hit.y, hit.x.mul(0.5)).mul(2.4).add(0.14)))
    .add(deep(S, w.accent).mul(step(0.74, h)).mul(exp(cut.mul(-6))).mul(hit.y).mul(0.35));
})();

/** The machine: dark steel plates with broken edges and domed bolts; every other plate is a vent with a lamp behind its slats, which take turns. */
export const vents = (ctx, w) => ctx.S.Fn(() => {
  const { S, T } = ctx;
  const { float, vec2, vec3, floor, fract, min, smoothstep, step, length, mix, abs, sign, select } = S;
  const high = GIRTH / 28;
  const p = vec2(w.zc.div(10), w.sc.div(high)).toVar();
  const id = floor(p).toVar();
  const at = fract(p).sub(0.5).mul(vec2(10, high)).toVar();
  const e = vec2(5, high / 2).sub(abs(at)).toVar();
  const edge = min(e.x, e.y).toVar();
  const h = hash21(S, id.x, id.y.add(9.7)).toVar();
  const hit = w.lit(id.x.add(0.5).mul(10), id.y.add(0.5).mul(high).div(SC)).toVar();
  const vent = step(0.5, h).toVar();
  const brushed = S.texture(reliefOf(T), vec2(w.zc.mul(0.02).add(h), w.sc.mul(0.9))).level(S.max(S.log2(w.dist.mul(0.1)), 0)).toVar();
  const wear = reliefAt(ctx, w, 0.1).x.toVar();
  // bolts: domes in the corners
  const b = abs(at).sub(vec2(5, high / 2).sub(0.75)).toVar();
  const bolt = smoothstep(0.34, 0.28, length(b)).toVar();
  // slats: five, tilted, dark between them
  const inner = smoothstep(1.25, 1.35, edge).mul(vent).toVar();
  const s = fract(at.y.div(high - 2.6).add(0.5).mul(5)).toVar();
  const slot = smoothstep(0.52, 0.58, s).mul(smoothstep(1, 0.95, s)).mul(inner).toVar();
  const side = select(e.x.lessThan(e.y), vec2(sign(at.x), 0), vec2(0, sign(at.y)));
  const slope = side.mul(smoothstep(0.3, 0.05, edge).mul(-1.2)).add(b.mul(sign(at)).mul(bolt).mul(-3)).add(vec2(0, inner.mul(0.55).mul(slot.oneMinus()))).add(vec2(h.sub(0.5).mul(0.1), brushed.z.mul(0.25))).toVar();
  const metal = mix(w.tint, vec3(0.42), 0.55).mul(brushed.x.mul(0.13).add(0.07)).mul(wear.mul(0.7).add(0.5)).toVar();
  const body = w.shine({ alb: metal, gz: slope.x, gs: slope.y, rough: brushed.x.mul(0.16).add(wear.mul(0.14)).add(0.2), mirror: 0.5 }).mul(smoothstep(0, 0.14, edge)).mul(slot.mul(-0.93).add(1));
  const hue = deep(S, three(S, w, floor(h.mul(18)))).toVar();
  // behind the slats, and what of it falls on the slat under it
  const behind = hue.mul(hit.x.mul(2.25).add(w.pulse.mul(0.25)).add(0.08)).mul(slot.add(inner.mul(smoothstep(0.1, 0.5, s)).mul(0.22)));
  // a plate without slats has a row of small lamps, which are the snares'
  const l = vec2(fract(at.x.div(1.1)).sub(0.5).mul(1.1), at.y).toVar();
  const small = smoothstep(0.3, 0.2, length(l)).mul(step(abs(at.x), 3.3)).mul(vent.oneMinus()).mul(step(0.18, h)).toVar();
  return body.mul(small.mul(-0.8).add(1)).add(behind).add(deep(S, w.accent).mul(small).mul(hit.y.mul(3.2).add(0.12)))
    .add(deep(S, w.accent).mul(vent.oneMinus()).mul(step(0.18, h)).mul(S.exp(abs(at.y).mul(-1.1))).mul(hit.y).mul(0.42));
})();

/** A crystal geode: cut stones side by side, each a flat top with six faces round it and in one of four colours, so the lamps flash on one face after
 * another as they pass; light stands inside them, the kicks' in one half of them and the snares' in the other. */
export const geode = (ctx, w) => ctx.S.Fn(() => {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const { vec2, vec3, float, fract, smoothstep, step, mix, floor, atan, cos, sin, dot, abs, mod } = S;
  const { f1, f2, id, from, mid } = cells(ctx, vec2(w.zc, w.sc).div(7));
  const hit = w.lit(mid.x.mul(7), mid.y.mul(7).div(SC)).toVar();
  const own = step(0.55, fract(id.mul(29))).toVar();
  const lit = mix(hit.x, hit.y, own).toVar();
  const which = mod(floor(id.mul(61)), 4).toVar();
  const hue = deep(S, mix(mix(u.colA, u.colB, step(0.5, which)), mix(w.tri, w.accent, step(2.5, which)), step(1.5, which))).toVar();
  const gap = f2.sub(f1).toVar();
  // the face it is on: six round the middle, turned by the stone's own number
  const turned = atan(from.y, from.x).div(TAU).add(id).mul(6).toVar();
  const face = floor(turned).toVar();
  const a = face.add(0.5).div(6).sub(id).mul(TAU).toVar();
  const out = vec2(cos(a), sin(a)).toVar();
  const far = dot(from, out).toVar(); // (straight along a face's foot)
  const top = smoothstep(0.215, 0.195, far).toVar();
  const h = mix(hash21(S, mod(face, 6), floor(id.mul(97))).mul(0.85).add(0.05), float(0.5), top).toVar();
  const lean = vec2(fract(id.mul(7.7)).sub(0.5), fract(id.mul(31.3)).sub(0.5)).toVar();
  const slope = out.mul(top.oneMinus().mul(-0.95)).add(lean.mul(0.7)).toVar();
  const body = w.shine({ alb: hue.mul(h.mul(0.3).add(0.03)), gz: slope.x, gs: slope.y, rough: 0.14, mirror: 0.5 });
  // where two faces meet, and planes inside it at its own slant
  const ridge = smoothstep(0.012, 0.003, abs(far.sub(0.205))).add(smoothstep(0.02, 0.005, float(0.5).sub(abs(fract(turned).sub(0.5))).mul(f1)).mul(top.oneMinus())).min(1).mul(smoothstep(60, 12, w.dist));
  const plane = smoothstep(0.07, 0, abs(fract(w.zc.mul(lean.x).add(w.sc.mul(lean.y)).mul(0.9).add(id.mul(5)).add(h)).sub(0.5))).mul(smoothstep(90, 25, w.dist));
  const inner = smoothstep(0.8, 0, f1).mul(0.7).add(0.3).mul(h.mul(h).mul(1.7).add(0.05)).toVar();
  const joint = smoothstep(0.012, 0.05, gap).toVar();
  return body.add(hue.mul(inner).mul(lit.mul(1.7).add(w.pulse.mul(0.05)).add(0.09))).add(mix(hue, vec3(1), 0.3).mul(ridge.mul(0.45).add(plane.mul(0.3))).mul(lit.add(0.1))).mul(joint)
    .add(deep(S, w.lamp).mul(joint.oneMinus()).mul(hit.x.mul(0.5).add(0.01)));
})();

/** An LED wall showing the spectrum: columns every 1.25 units along the tube, each a band of the spectrum, bars rising from the
 * floor up both walls in rows of round lamps, a bright one at the peak. A kick passes through as columns that burn, a snare climbs over the bars as a row. */
export const led = (ctx, w) => ctx.S.Fn(() => {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const { vec2, float, floor, fract, smoothstep, step, length, mix, clamp, max, int } = S;
  const x = w.zc.div(1.25).toVar();
  const col = floor(x).toVar();
  const k = fract(col.div(32)).toVar();
  const rows = 40;
  const r = floor(w.round.mul(rows)).toVar();
  const f = vec2(fract(x), fract(w.round.mul(rows))).sub(0.5).toVar();
  const band = mix(mix(u.bass, u.mid, smoothstep(0.2, 0.6, k)), u.high, smoothstep(0.55, 0.95, k));
  const spec = ctx.audio?.spectrum ? ctx.audio.spectrum(int(floor(k.mul(32).mul(2)))) : float(0);
  const jitter = hash21(S, col, float(6.1)).mul(0.3).add(0.85);
  const level = clamp(max(band.mul(0.95), spec.mul(1.7)).mul(jitter).add(0.08), 0, 1).mul(0.9).toVar();
  const at = r.add(0.5).div(rows).toVar();
  const hit = w.lit(col.add(0.5).mul(1.25), at.mul(Math.PI)).toVar();
  const on = step(at, level).toVar();
  const peak = step(at.sub(1 / rows), level).mul(float(1).sub(on));
  const far = length(f).toVar();
  const dot = smoothstep(0.4, 0.26, far).toVar();
  const hue = mix(u.colB, u.colA, at.mul(1.2)).toVar();
  const lit = hue.mul(on.mul(hit.x.mul(1.5).add(0.5)).add(peak.mul(1.4))).add(w.tri.mul(peak).mul(0.5)).add(deep(S, w.accent).mul(hit.y).mul(on.oneMinus()).mul(1.2)).add(hue.mul(hit.x).mul(on.oneMinus()).mul(0.18));
  // each a lens in a black mask
  const mask = w.shine({ alb: w.tint.mul(0.05).add(0.008), gz: f.x.mul(dot).mul(-2), gs: f.y.mul(dot).mul(-2).mul(S.sign(w.ang)), rough: 0.2, mirror: 0.2 });
  return mask.add(lit.mul(dot).mul(smoothstep(0.42, 0.05, far).mul(0.5).add(0.65)));
})();

/** Ice: thick clear plates with frost on them, no two level, dark until a hit, and the cracks between them, which a kick runs through as light; a snare
 * lights some plates blue from behind. Small crystals catch the lamps. */
export const ice = (ctx, w) => ctx.S.Fn(() => {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const { vec2, vec3, float, floor, fract, smoothstep, step, sin, mix, length, pow, abs } = S;
  const pale = ctx.lib.own('ice').main;
  const cold = mix(pale, vec3(0.45, 0.78, 1), 0.4).toVar();
  const { f1, f2, id, from, mid } = cells(ctx, vec2(w.zc, w.sc).div(8));
  const hit = w.lit(mid.x.mul(8), mid.y.mul(8).div(SC)).toVar();
  const gap = f2.sub(f1).toVar();
  const grain = reliefAt(ctx, w, 0.05).toVar();
  const frost = smoothstep(0.42, 0.75, grain.x.add(smoothstep(0.35, 0, gap).mul(0.3))).toVar();
  const lean = vec2(fract(id.mul(7.7)).sub(0.5), fract(id.mul(31.3)).sub(0.5)).mul(0.5).toVar();
  const slope = lean.sub(from.mul(smoothstep(0.35, 0.05, gap)).mul(0.9)).add(grain.yz.mul(frost.mul(0.7).add(0.1))).toVar();
  const body = w.shine({ alb: mix(cold.mul(cold).mul(0.07), mix(cold, vec3(1), 0.25).mul(0.16), frost), gz: slope.x, gs: slope.y, rough: mix(float(0.12), float(0.7), frost), mirror: 0.12 });
  // cracks inside it, at a slant of their own, and the ones between the plates
  const inside = smoothstep(0.035, 0, abs(fract(w.zc.mul(lean.y).add(w.sc.mul(lean.x)).mul(0.8).add(grain.x.mul(0.5)).add(id.mul(5))).sub(0.5))).mul(frost.oneMinus()).mul(smoothstep(80, 25, w.dist)).toVar();
  const crack = smoothstep(0.08, 0.01, gap).toVar();
  const glow = mix(cold, w.lamp, 0.6).toVar();
  const spot = w.zc.div(3.1).toVar(); const spotS = w.sc.div(3.1).toVar();
  const c = vec2(floor(spot), floor(spotS)).toVar();
  const seat = vec2(hash21(S, c.x, c.y), hash21(S, c.y.add(3.7), c.x.add(1.3))).mul(0.7).add(0.15);
  const glint = smoothstep(0.09, 0, length(vec2(fract(spot), fract(spotS)).sub(seat))).mul(pow(sin(u.time.mul(2.3).add(hash21(S, c.x.add(5.5), c.y).mul(60))).mul(0.5).add(0.5), 10)).mul(smoothstep(80, 30, w.dist));
  return body.add(deep(S, glow).mul(crack).mul(hit.x.mul(2.6).add(w.pulse.mul(0.2)).add(0.1))).add(glow.mul(inside).mul(hit.x.mul(1.2).add(0.05)))
    .add(deep(S, mix(cold, w.accent, 0.5)).mul(smoothstep(0.95, 0, f1)).mul(step(0.55, id)).mul(frost.mul(-0.45).add(1)).mul(hit.y.mul(1.3).add(0.02))).add(mix(cold, vec3(1), 0.7).mul(glint).mul(1.4));
})();

/** The town outside the glass, over the sky and the land (`outside`): two rows of towers on either side, the further ones taller and slower to pass, each
 * a cell of the row. A kick lights the windows of one tower after another down the street, a snare climbs their floors. */
const townOver = (ctx, w, outside) => {
  const { S } = ctx;
  const { float, vec3, floor, fract, abs, sign, max, mix, step, smoothstep, exp, normalize, cameraPosition } = S;
  const rd = normalize(w.P.sub(cameraPosition)).toVar();
  const side = sign(rd.x.add(1e-5)).toVar();
  const run = max(abs(rd.x), 0.01).toVar();
  const glow = mix(deep(S, w.tint), deep(S, w.tri), 0.35).toVar();
  // light stands over the street, behind the roofs
  let seen = outside.mul(0.6).add(glow.mul(exp(abs(rd.y.sub(0.04)).mul(-7))).mul(w.pulse.mul(0.12).add(0.16)));
  for (const [away, wide, tall, salt] of [[210, 40, 190, 11], [96, 27, 84, 3]]) {
    const t = float(away).sub(cameraPosition.x.mul(side)).div(run).toVar();
    const z = cameraPosition.z.add(rd.z.mul(t)).toVar();
    const y = cameraPosition.y.add(rd.y.mul(t)).add(34).toVar(); // (0 at the street)
    const n = floor(z.div(wide)).toVar();
    const own = hash21(S, n.add(salt), side.mul(2).add(salt)).toVar();
    const top = own.mul(own).mul(tall).add(tall * 0.22).toVar();
    const pixel = t.mul(0.0016).toVar();
    const along = pixel.div(run).toVar(); // (a pixel's length down the street)
    const off = abs(z.sub(n.add(0.5).mul(wide))).toVar();
    const half = fract(own.mul(17)).mul(0.14).add(0.3).mul(wide).toVar();
    const body = smoothstep(half.add(along), half.sub(along).sub(0.1), off).mul(smoothstep(top.add(pixel), top.sub(pixel).sub(0.1), y)).mul(smoothstep(-34, 0, y)).toVar(); // (its foot is lost in the street)
    const hit = w.lit(n.add(0.5).mul(wide), side.mul(Math.PI / 2), y.div(tall).clamp(0, 1)).toVar();
    // windows, three by three and a half units, gone into one glow where a pixel holds more than one of them
    const a = z.div(3).toVar(); const b = y.div(3.5).toVar();
    const pane = smoothstep(0.42, 0.3, abs(fract(a).sub(0.5))).mul(smoothstep(0.36, 0.24, abs(fract(b).sub(0.5))));
    const awake = hash21(S, floor(a).add(salt), floor(b).add(own.mul(40))).toVar();
    const near = smoothstep(2.2, 0.7, along).toVar();
    const some = mix(float(0.16), pane.mul(step(0.45, awake)).mul(awake), near);
    const hue = deep(S, three(S, w, floor(own.mul(9)))).toVar();
    const light = mix(hue, vec3(1), step(0.9, awake).mul(near).mul(0.5)).mul(some).mul(hit.x.mul(2.6).add(hit.y.mul(1.7)).add(w.pulse.mul(0.15)).add(0.3));
    // its roof's edge, lit from the street behind
    const edge = smoothstep(pixel.mul(2).add(0.7), 0, top.sub(y)).mul(hit.x.mul(1.2).add(0.18));
    const tower = glow.mul(0.02).add(light).add(hue.mul(edge)).toVar();
    seen = mix(seen, mix(glow.mul(0.13), tower, exp(t.mul(-0.0026))), body);
  }
  return seen;
};

/** A glass tube: the outside (`outsideOf`) and a town in it seen from inside through steel struts that run along it and ring it every 10 units, with lamps in the rings that are
 * the kicks' and in the struts that are the snares', and a streak of glint on the panes. */
export const glassWith = (outsideOf) => (ctx, w) => ctx.S.Fn(() => {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const { float, vec3, fract, floor, smoothstep, sin, abs, pow, max, mix } = S;
  const outside = townOver(ctx, w, outsideOf(ctx, w.P, w.lamp)).toVar();
  const k = floor(w.zc.div(10).add(0.5)).toVar();
  const z = w.zc.sub(k.mul(10)).toVar();
  const m = floor(w.ang.div(Math.PI / 6).add(0.5)).toVar();
  const s = w.sc.sub(m.mul((SC * Math.PI) / 6)).toVar();
  const ring = smoothstep(0.62, 0.55, abs(z)).toVar();
  const bar = smoothstep(0.42, 0.36, abs(s)).toVar();
  const hit = w.lit(k.mul(10).sub(1), w.ang).toVar();
  const strut = max(ring, bar).toVar();
  const steel = w.shine({ alb: mix(vec3(0.2), w.tint, 0.4).mul(0.6), gz: z.mul(ring).mul(-1.7), gs: s.mul(bar).mul(ring.oneMinus()).mul(-2.4), rough: 0.26, mirror: 0.7 });
  const lamps = deep(S, w.lamp).mul(smoothstep(0.24, 0.1, abs(z))).mul(hit.x.mul(2.2).add(0.12)).add(vec3(1).mul(smoothstep(0.12, 0, abs(z))).mul(hit.x).mul(0.6))
    .add(deep(S, w.accent).mul(smoothstep(0.17, 0.06, abs(s))).mul(ring.oneMinus()).mul(smoothstep(0.5, 0.35, abs(fract(w.zc.div(2.5)).sub(0.5)))).mul(hit.y.mul(2.4).add(0.08)));
  const glint = pow(max(sin(w.zc.mul(0.07).add(w.ang.mul(2.5)).add(u.time.mul(0.2))), 0), 30).mul(0.15);
  // (the lamps' light on the pane beside them)
  const thrown = deep(S, w.lamp).mul(S.exp(abs(z).mul(-0.9))).mul(hit.x).mul(0.22);
  return mix(outside.add(glint).add(thrown), steel, strut).add(lamps);
})();

/** A liquid tube: deep water crossed by two nets of light, one on the surface and a wider one below it that slides against it, both quicker with the bass
 * (the walls' wobble is the vertex part); a kick runs through the nets, a snare climbs them in the accent's colour. */
export const liquid = (ctx, w) => ctx.S.Fn(() => {
  const { S } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const { vec2, vec3, float, sin, cos, abs, pow, max, mix } = S;
  const p = vec2(w.zc, w.sc).mul(u.bass.mul(0.1).add(1)).mul(0.18).toVar();
  const t = u.time;
  const a1 = p.x.mul(3.1).add(sin(p.y.mul(2.3).add(t.mul(0.9))).mul(1.6)).add(t.mul(0.7)).toVar();
  const b1 = p.y.mul(3.7).add(sin(p.x.mul(2.7).sub(t.mul(0.8))).mul(1.4)).sub(t.mul(0.6)).toVar();
  const a = sin(a1).toVar();
  const b = sin(b1).toVar();
  // (thin where the water stands high, broad where it dips)
  const line = float(1).sub(abs(sin(a.add(b).mul(1.8)))).max(0).toVar();
  const caustic = pow(line, a.mul(b).mul(2.5).add(5)).toVar();
  // the net below: seen past the surface, so it moves with the eye
  const see = w.P.sub(S.cameraPosition).div(max(w.dist, 1e-3)).toVar();
  const q = vec2(w.zc.add(see.z.mul(9)), w.sc.add(see.x.mul(9))).mul(0.1).toVar();
  const c1 = sin(q.x.mul(3.3).add(sin(q.y.mul(2.1).sub(t.mul(0.5))).mul(1.8)).sub(t.mul(0.4))).toVar();
  const d1 = sin(q.y.mul(3.1).add(sin(q.x.mul(2.4).add(t.mul(0.6))).mul(1.5)).add(t.mul(0.3))).toVar();
  const under = pow(float(1).sub(abs(sin(c1.add(d1).mul(1.6)))).max(0), 2.5).toVar();
  const hit = w.lit(w.zc, w.ang).toVar();
  const later = w.lit(w.zc.sub(10), w.ang).toVar(); // (the net below answers one cell behind)
  const deepA = deep(S, u.colA).toVar(); const deepB = deep(S, u.colB).toVar();
  const water = mix(deepB, deepA, c1.mul(0.35).add(0.5)).mul(0.1).toVar();
  const body = w.shine({ alb: water.add(0.01), gz: cos(a1).mul(0.55), gs: cos(b1).mul(0.55), rough: 0.1, mirror: 0.6 });
  return body.add(water.mul(d1.mul(0.25).add(0.4)))
    .add(mix(deepB, deep(S, w.tri), 0.5).mul(under).mul(later.x.mul(0.8).add(w.pulse.mul(0.12)).add(0.1)))
    .add(mix(deep(S, w.lamp), vec3(0.8, 0.95, 1), line.mul(line).mul(0.45)).mul(caustic).mul(hit.x.mul(2).add(w.pulse.mul(0.3)).add(0.22)))
    .add(deep(S, w.accent).mul(caustic.mul(1.5).add(under.mul(0.4))).mul(hit.y));
})();
