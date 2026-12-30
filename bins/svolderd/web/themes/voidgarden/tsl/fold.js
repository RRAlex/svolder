/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The folding ground in TSL, the twin of layers/fold-plan.js: the bend every layer on the land takes, and the streets the
// land and the water wear in a visit that folds.
//
// A layer places and shades its flat world as always. A bent material carries a context (`contextNode`) that puts two things
// in place of three's own: the model-view matrix, by which every material ends its vertex stage, and the camera's place, by
// which the shading reads its view. The first moves the point with the sheet; the second is the camera as the flat land
// under that point sees it, so the fog, the rims, the mirrors and the widths of far lines follow the place a point is seen
// at. The layer's own graph is not touched, and a material without the context holds nothing of this.
//
//   createFoldNodes(ctx)
//     uni                       `eye` (the camera, and the angle), `run` (the drop's wave: its radius and height; the
//                               windows out; the drop's light), `town` (the streets' share), `traced` (1: a look draws every
//                               edge, so the fine marks of the ground go)
//     dress(material, at)       bend `material` itself; `at()` the flat place its point belongs to, for what stands as one
//                               piece (every vertex its own otherwise)
//     wear(material, at)        a bent copy of a layer's material
//     ground(seen)              the hooks the land's rings are wired with (layers/land.js `warmMelt`): the bed under the
//                               water a little lower, the streets on the dry ground; `seen` takes the place of each ring
//     water(material)           a bent copy of the river's material with the city's lights in it and its bridges
//     roof(parts)               a tower's roof (tsl/city.js)
//     haze(col, dist, z)        the lit air between the eye and the lifted land
//     lit()                     how bright the city's lights are now: out in the last beat, up on the drop

import { FOLD } from '../layers/fold-plan.js';
import { STREETS } from '../layers/city-plan.js';
import { shading } from '../layers/sky.js';

/** How far the bed under the water lies below the land's own, so the two sheets never share a depth. */
const BED = 0.55;
/** The bridges reach this far to each side of the flight's lane: over a river, not across a lake. */
const BRIDGED = 26;
/** The side of the ground's squares that may hold a lamp beyond the town, units. */
const HAMLET = 5;

export function createFoldNodes(ctx) {
  const { T, S } = ctx;
  const { u } = ctx;
  const sh = shading(ctx);
  const { env, sst, hs2 } = sh;
  const {
    Fn, If, float, vec2, vec3, vec4, mat4, uniform, varying, cos, sin, min, max, abs, sign, clamp, select, exp, length, floor,
    fract, mix, smoothstep, step, pow, dot, fwidth, positionLocal,
  } = S;
  const uni = {
    eye: uniform(new T.Vector4()),
    run: uniform(new T.Vector4()),
    town: uniform(0),
    traced: uniform(0),
  };
  const H = FOLD.hinge;
  const R = FOLD.radius;

  /** The sheet over the flat depth `z`: the cosine and sine of its slope, how far ahead of the hinge and how high it lies. */
  const sheet = (z) => {
    const turn = uni.eye.w;
    const s = uni.eye.z.sub(z).sub(H).toVar();
    const top = abs(turn).toVar();
    const th = clamp(s.div(R), 0, top).toVar();
    const rest = max(s.sub(top.mul(R)), 0).toVar();
    const side = select(turn.lessThan(0), float(-1), float(1)).toVar();
    const c = cos(th).toVar();
    const k = sin(th).toVar();
    return {
      c,
      k: k.mul(side).toVar(),
      along: min(s, 0).add(k.mul(R)).add(rest.mul(c)).toVar(),
      up: c.oneMinus().mul(R).add(rest.mul(k)).mul(side).toVar(),
    };
  };

  /** The rigid move of what stands at the flat place `p`. */
  const move = Fn(([p]) => {
    const f = sheet(p.z);
    const d = length(p.xz.sub(uni.eye.xz)).sub(uni.run.x).div(FOLD.wave.width);
    const w = exp(d.mul(d).negate()).mul(uni.run.y).toVar();
    return mat4(
      vec4(1, 0, 0, 0),
      vec4(0, f.c, f.k, 0),
      vec4(0, f.k.negate(), f.c, 0),
      vec4(0, f.up.add(w.mul(f.c)).add(f.k.mul(p.z)), uni.eye.z.sub(H).sub(f.along).add(w.mul(f.k)).sub(f.c.mul(p.z)), 1),
    );
  });

  /** The camera as the flat land at the depth `z` sees it. */
  const eyeFrom = Fn(([z]) => {
    const f = sheet(z);
    const over = uni.eye.y.sub(f.up);
    const on = f.along.add(H);
    return vec3(
      uni.eye.x,
      over.mul(f.c).add(on.mul(f.k)),
      z.add(on.mul(f.c)).sub(over.mul(f.k)),
    );
  });

  function dress(material, at = null) {
    const own = () => vec3(material.positionNode ?? positionLocal);
    const stands = at ?? own;
    // (a mesh's point has been placed when the matrix is asked for: it is read where it stands, not worked out again)
    const placed = at ?? (material.isSpriteNodeMaterial ? own : () => S.modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz);
    material.contextNode = S.overrideNodes([
      [S.modelViewMatrix, () => S.cameraViewMatrix.mul(move(placed())).mul(S.modelWorldMatrix)],
      [S.cameraPosition, (builder) => eyeFrom(builder.shaderStage === 'fragment' ? varying(stands().z) : stands().z)],
    ]);
    return material;
  }

  const wear = (material, at = null) => {
    const copy = material.clone();
    // a far tree is a picture turned to the camera: it hangs with the land it stands on
    if (at && material.isSpriteNodeMaterial && material.scaleNode) {
      copy.scaleNode = vec2(material.scaleNode).mul(vec2(1, clamp(sheet(at().z).c.mul(3), -1, 1)));
    }
    // what is solid lies in the lifted land's air as the land does (a light shines through it)
    if (material.colorNode && material.blending === T.NormalBlending) {
      const own = material.colorNode;
      const place = varying(vec3(at ? at() : material.positionNode ?? positionLocal));
      copy.colorNode = Fn(() => {
        const c = vec4(own).toVar();
        return vec4(haze(c.rgb, length(place.sub(S.cameraPosition)), place.z), c.a);
      })();
    }
    return dress(copy, at);
  };

  const lit = () => uni.run.z.mul(-0.96).add(1).mul(uni.run.w.mul(1.3).add(1));

  /** The cars of a street: light drawn out behind each, two lanes against each other. `across` from its middle, `along`
   * it, `w` its half width, `id` the street's own number, `foot` a pixel's width there. */
  const cars = (across, along, w, id, foot) => {
    const side = sign(across);
    const q = along.mul(side).div(STREETS.gap).sub(u.time.mul(hs2(vec2(id, side.add(3))).mul(0.5).add(0.75))).toVar();
    const f = fract(q);
    const has = step(0.4, hs2(vec2(floor(q), id.mul(3.7).add(side))));
    const wide = foot.mul(0.6).add(0.13);
    const off = abs(across).sub(w.mul(0.5)).div(wide);
    const line = exp(off.mul(off).negate()).mul(float(0.13).div(wide));
    const trail = pow(f, 4).mul(sst(1, 0.985, f)).mul(has).mul(line);
    const heads = mix(u.colA, vec3(1, 0.93, 0.86), 0.6).mul(1.9);
    const tails = mix(u.colAccent, u.colB, 0.3).mul(1.7);
    return mix(tails, heads, step(0, side)).mul(trail);
  };

  /** The lamps along a street, on one kerb and the other in turn: a point of light and a small pool under it, a thin line of
   * light far off. `busy` how much light the street carries. */
  const lamps = (across, along, w, foot, busy) => {
    const n = along.div(STREETS.lamp).toVar();
    const side = step(1, floor(n).mod(2)).mul(2).sub(1);
    const a = across.sub(side.mul(w.add(0.1)));
    const b = fract(n).sub(0.5).mul(STREETS.lamp);
    const d = a.mul(a).add(b.mul(b));
    const wide = foot.mul(foot).mul(2).add(0.035);
    const pool = exp(d.mul(-1.5)).mul(0.13);
    const point = exp(d.div(wide).negate()).mul(min(1.5, float(0.16).div(wide)));
    const far = across.div(w.add(foot.mul(0.7)));
    const line = exp(far.mul(far).negate()).mul(busy.mul(busy).mul(0.42)).mul(smoothstep(0.1, 0.5, foot));
    return mix(u.colAccent, vec3(1, 0.9, 0.78), 0.45).mul(pool.add(point.mul(uni.traced.mul(-0.7).add(1))).add(line)).mul(busy);
  };

  /** The air under the lifted land, lit by the town it hangs over: a band of light low on the wall, where the near towers
   * stand against it, and dark and cool toward what hangs overhead. `z` is the flat depth of the point, `dist` how far off it
   * is seen. Nothing while the land is flat. */
  const haze = Fn(([col, dist, z]) => {
    const turn = abs(uni.eye.w);
    const th = clamp(uni.eye.z.sub(z).sub(H).div(R), 0, turn);
    const up = th.sub(0.85).div(0.62).toVar();
    const low = exp(up.mul(up).negate()).toVar();
    // (an orange that is made dark is a brown: such a colour leans to the accent and to red)
    const a = u.colA;
    const brown = clamp(min(a.g.sub(a.b), a.r.sub(a.g)).div(max(a.r, 0.01)).mul(2), 0, 1).toVar();
    const glow = mix(a, u.colAccent, brown.mul(0.45).add(0.2)).mul(vec3(1, brown.mul(-0.4).add(1), brown.mul(0.25).add(1))).mul(0.34)
      .add(env.horC.mul(brown.mul(-0.1).add(0.2)));
    const deep = mix(u.colBase, u.colB, 0.3).mul(0.13).add(u.colBase.mul(0.22));
    // (what stands near is clear of it)
    const k = exp(max(dist.sub(26), 0).mul(-0.017)).oneMinus().mul(smoothstep(0.15, 1.5, turn)).mul(mix(float(0.42), float(0.78), low));
    return mix(col, mix(deep, glow, low).mul(clamp(lit(), 0.16, 1.5)), k);
  });

  /** How much of a strip of half width `w` a pixel of width `foot` at distance `d` from its middle holds. */
  const strip = (d, w, foot) => sst(w.add(foot), w.sub(foot).max(0), abs(d)).mul(min(1, w.mul(2).div(foot)));

  const lot = (a, b) => fract(sin(a.mul(12.9898).add(b.mul(78.233))).mul(43758.5453));

  /** The roof of a tower seen from above: one of four to a tower, lit with it. `at` the place from its middle, units, `size`
   * its width and depth, `main` its windows' colour, `rim` the parapet's line. */
  function roof({ at, size, seed, main, rim }) {
    const q = at.div(max(size, 0.1)).mul(2).toVar();
    const px = clamp(max(fwidth(at.x), fwidth(at.y)), 0.02, 3).toVar();
    const wide = min(size.x, size.y).toVar();
    // (what a roof carries: mostly plant and glass, now and then a pool, few a landing ring)
    const pick = lot(seed, float(6.6)).toVar();
    const kind = select(pick.lessThan(0.12), float(0), select(pick.lessThan(0.42), float(1), select(pick.lessThan(0.54), float(2), float(3)))).toVar();
    // the deck: seams between its sheets, worn unevenly, a warmer grey than the walls
    const cell = floor(at.mul(1.3));
    const deck = mix(u.colBase, vec3(dot(u.colBase, vec3(0.3, 0.6, 0.1))), 0.5).mul(0.6).add(env.horC.mul(0.06))
      .mul(lot(cell.x.add(seed.mul(77)), cell.y).mul(0.3).add(0.8)).toVar();
    // a helipad: a ring of light with its bar
    const r = length(at);
    const ring = strip(r.sub(wide.mul(0.33)), float(0.07), px);
    const bar = strip(at.x, float(0.05), px).mul(sst(wide.mul(0.2), wide.mul(0.16), abs(at.y)))
      .add(strip(at.y, float(0.05), px).mul(sst(wide.mul(0.12), wide.mul(0.1), abs(at.x))));
    const pad = u.colAccent.mul(ring.mul(1.1)).add(mix(u.colAccent, vec3(1), 0.6).mul(bar.mul(0.6)));
    // a skylight: lit panes between dark bars
    const pane = abs(fract(at.mul(0.85)).sub(0.5)).sub(0.5).div(0.85);
    const bars = strip(pane.x, float(0.08), px).oneMinus().mul(strip(pane.y, float(0.08), px).oneMinus());
    const inner = sst(0.62, 0.58, max(abs(q.x), abs(q.y)));
    const sky = mix(main, u.colAccent, 0.25).mul(inner).mul(mix(bars, float(0.72), smoothstep(0.2, 0.6, px))).mul(0.8);
    // a pool: water lit from below, off the middle
    const pool = q.sub(vec2(0.18, -0.12));
    const basin = sst(0.5, 0.44, max(abs(pool.x), abs(pool.y).mul(1.5)));
    const swell = sin(at.x.mul(5).add(u.time.mul(1.3)).add(sin(at.y.mul(4).sub(u.time)))).mul(0.2).add(0.8);
    const bath = mix(u.colA, u.colAccent, 0.4).mul(basin.mul(swell).mul(0.75));
    // plant: housings with a lamp on one
    const box = lot(floor(at.x.mul(0.9)).add(seed.mul(31)), floor(at.y.mul(0.9)));
    const house = step(box, 0.4).mul(sst(0.86, 0.8, max(abs(q.x), abs(q.y))));
    const lamp = u.colAccent.mul(step(box, 0.09).mul(exp(fract(at.mul(0.9)).sub(0.5).length().mul(-7))).mul(1.8));
    const kit = select(kind.lessThan(0.5), pad, select(kind.lessThan(1.5), sky, select(kind.lessThan(2.5), bath, lamp)));
    const body = deck.mul(select(kind.greaterThan(2.5), house.mul(-0.55).add(1), float(1)));
    return body.add(kit.mul(0.5).add(main.mul(rim.mul(0.1))).mul(lit()));
  }

  /** The land under a city: paving between the towers, asphalt that mirrors the sky at a low look, lamps and cars. */
  function streets({ col, h, n, p, vd, dist }) {
    const ax = p.x.sub(ctx.land.nodes.groundX(p.z)).toVar();
    // (a derivative is taken out here, in no branch)
    const foot = clamp(max(fwidth(ax), fwidth(p.z)), 0.02, 6).toVar();
    const out = col.toVar();
    const town = sst(0.25, 0.9, h).mul(sst(0.6, 0.8, n.y)).mul(sst(STREETS.reach + 10, STREETS.reach - 8, abs(ax)))
      .mul(uni.town).toVar();
    If(town.greaterThan(0.004), () => {
      const fa = ax.div(STREETS.avenue).toVar();
      const fs = p.z.div(STREETS.cross).add(0.5).toVar();
      const da = fract(fa).sub(0.5).mul(STREETS.avenue).toVar();
      const ds = fract(fs).sub(0.5).mul(STREETS.cross).toVar();
      const na = floor(fa).toVar();
      const ns = floor(fs).toVar();
      // the wide streets carry the town's light, the narrow ones a lamp here and there; the two along the flight are its axis
      const ba = max(step(0.6, hs2(vec2(na, 5))), step(abs(na.add(0.5)), 0.6)).toVar();
      const bs = step(0.6, hs2(vec2(ns, 9))).toVar();
      const wa = mix(float(STREETS.wide[0]), float(STREETS.wide[1]), ba).toVar();
      const ws = mix(float(STREETS.narrow[0]), float(STREETS.narrow[1]), bs).toVar();
      const ra = strip(da, wa, foot).toVar();
      const rs = strip(ds, ws, foot).toVar();
      const road = max(ra, rs).toVar();
      // the lots between: paving of a few shades, a planted court in some, fine joints near the eye
      const lot2 = floor(vec2(fa.mul(3), fs.mul(3))).toVar();
      const shade = hs2(lot2).toVar();
      const joint = min(abs(fract(p.x.mul(0.9)).sub(0.5)), abs(fract(p.z.mul(0.9)).sub(0.5)));
      const worn = mix(float(1), smoothstep(0, 0.05, joint).mul(0.3).add(0.7), sst(0.12, 0.03, foot).mul(uni.traced.oneMinus()));
      const grey = min(dot(col, vec3(0.3, 0.6, 0.1)), 0.05);
      const planted = step(0.8, shade).toVar();
      const stone = u.colBase.mul(0.42).add(vec3(grey).mul(0.5)).add(env.horC.mul(0.05)).mul(shade.mul(0.5).add(0.65)).mul(worn)
        .mul(planted.mul(-0.45).add(1)).add(u.colB.mul(planted.mul(grey.add(0.02)).mul(0.1)));
      const facing = max(dot(n, vd.negate()), 0);
      const wet = pow(facing.oneMinus(), 4).toVar();
      const tar = u.colBase.mul(0.24).add(env.horC.mul(wet.mul(0.5).add(0.02)));
      // markings down the middle of a wide street, seen near only
      const dash = strip(da, float(0.05), foot).mul(step(0.5, fract(p.z.mul(0.35)))).mul(step(1, wa)).mul(rs.oneMinus());
      const ground = mix(stone, tar.add(vec3(grey.add(0.12)).mul(dash).mul(0.5)), road);
      // the light a wide street fills its canyon with, uneven along it
      const fill = (across, along, id) => exp(across.div(2.3).pow2().negate())
        .mul(sin(along.mul(0.19).add(id.mul(2.7))).mul(sin(along.mul(0.067).add(id))).mul(0.4).add(0.75));
      const canyon = mix(u.colAccent, vec3(1, 0.9, 0.78), 0.3).mul(fill(da, p.z, na).mul(ba.mul(0.2).add(0.02))
        .add(fill(ds, ax, ns).mul(bs.mul(0.13).add(0.015))))
        .mul(smoothstep(8, 60, dist).mul(0.75).add(0.25)); // (from close by a street is its lamps, not its glow)
      const light = canyon.add(lamps(da, p.z, wa, foot, ba.mul(0.6).add(0.4)).mul(rs.oneMinus()))
        .add(lamps(ds, ax, ws, foot, bs.mul(0.55).add(0.25)).mul(ra.oneMinus()))
        .add(cars(da, p.z, wa, na, foot).mul(ba.mul(0.75).add(0.25)).mul(rs.mul(0.4).oneMinus()))
        .add(cars(ds, ax, ws, ns.add(131), foot).mul(bs.mul(0.75).add(0.25)).mul(ra.oneMinus()));
      // the wet road carries the lamps' colour further
      const glow = light.mul(lit()).mul(road.mul(wet).mul(0.8).add(1));
      out.assign(mix(col, ground, town.mul(0.99)).add(min(glow, vec3(2.4)).mul(town)));
    });
    // beyond the town: farms and hamlets, a few lamps in loose groups, fewer the farther out
    const wild = sst(0.25, 0.9, h).mul(sst(0.74, 0.9, n.y)).mul(sst(STREETS.reach - 8, STREETS.reach + 10, abs(ax))).mul(sst(230, 90, abs(ax))).mul(uni.town).toVar();
    If(wild.greaterThan(0.004), () => {
      const at = vec2(ax, p.z).div(HAMLET).toVar();
      const cell = floor(at).toVar();
      const r = hs2(cell).toVar();
      const group = smoothstep(0.1, 0.9, sin(ax.mul(0.071).add(p.z.mul(0.013))).mul(sin(p.z.mul(0.057))).add(0.45));
      const d = fract(at).sub(0.5).sub(vec2(hs2(cell.add(17)), hs2(cell.add(41))).sub(0.5).mul(0.6)).mul(HAMLET).length();
      const wide = foot.mul(0.8).add(0.16);
      const point = exp(d.div(wide).pow2().negate()).mul(min(1.6, float(0.3).div(wide))).add(exp(d.mul(-0.9)).mul(0.09));
      const hue = mix(mix(u.colAccent, vec3(1, 0.9, 0.78), 0.45), u.colA, step(0.9, r));
      out.addAssign(hue.mul(point).mul(step(0.62, r)).mul(group).mul(wild).mul(lit()));
    });
    return haze(out, dist, p.z);
  }

  const ground = (seen) => ({
    vertex(node) {
      seen.push(node);
      return { position: vec3(node.x, node.y.sub(sst(0.06, 0, node.y).mul(BED)), node.z), weight: float(1) };
    },
    colour: streets,
  });

  function water(material) {
    const copy = wear(material);
    const own = material.colorNode;
    copy.colorNode = Fn(() => {
      const c = vec4(own).toVar();
      const p = varying(vec3(material.positionNode), 'foldRiver');
      const ax = p.x.sub(ctx.land.nodes.groundX(p.z)).toVar();
      const foot = clamp(max(fwidth(ax), fwidth(p.z)), 0.02, 6).toVar();
      // by a bank: the water thins there (its own cover says how deep it is), and the town's light lies on it
      const near = sst(0.99, 0.6, c.a).mul(step(0.3, c.a)).mul(sst(STREETS.reach + 10, STREETS.reach - 8, abs(ax))).mul(uni.town).toVar();
      const over = sst(BRIDGED + 6, BRIDGED, abs(ax)).mul(uni.town).toVar();
      // the lights of the banks, drawn out on the ripples toward the camera
      const column = floor(p.x.mul(0.8));
      const pick = hs2(vec2(column, floor(p.z.div(STREETS.cross * 2))));
      const wave = sin(p.z.mul(2.3).add(u.time.mul(1.7)).add(pick.mul(40))).mul(0.5).add(0.5);
      const edge = fract(p.x.mul(0.8)).sub(0.5).add(sin(p.z.mul(1.1).add(u.time)).mul(0.14)).mul(2);
      const soft = max(edge.mul(edge).oneMinus(), 0);
      const streak = step(0.58, pick).mul(mix(pow(wave, 3).mul(soft), float(0.18), smoothstep(0.5, 1.6, foot)));
      const hue = mix(u.colA, mix(u.colAccent, u.colB, step(0.8, pick)), step(0.7, pick));
      const light = hue.mul(streak).mul(0.5).mul(lit()).toVar();
      // a bridge on every few cross streets: a dark deck, lit rails and its cars
      const span = STREETS.cross * STREETS.bridge;
      const db = fract(p.z.div(span).add(0.5)).sub(0.5).mul(span).toVar();
      const deck = strip(db, float(STREETS.deck), foot).mul(over).toVar();
      const rail = strip(abs(db).sub(STREETS.deck), float(0.09), foot);
      const beads = mix(smoothstep(0.42, 0.5, abs(fract(ax.mul(0.5)).sub(0.5))).mul(1.6).add(0.5), float(0.8), smoothstep(0.3, 1, foot));
      const row = floor(p.z.div(span).add(0.5));
      const lamp = mix(u.colAccent, vec3(1, 0.9, 0.78), 0.45).mul(rail).mul(beads).mul(0.7)
        .add(cars(db, ax, float(STREETS.deck), row.add(57), foot).mul(1.2)).mul(lit());
      const tar = u.colBase.mul(0.26).add(env.horC.mul(0.03));
      const rgb = mix(c.rgb.add(light.mul(near)), tar, deck).add(min(lamp, vec3(2.4)).mul(over));
      const seen = length(vec3(p.x, p.y, p.z).sub(S.cameraPosition));
      return vec4(haze(rgb, seen, p.z), max(c.a, max(deck, rail.mul(over))));
    })();
    return copy;
  }

  return {
    uni, dress, wear, ground, water, roof, lit, haze,
  };
}
