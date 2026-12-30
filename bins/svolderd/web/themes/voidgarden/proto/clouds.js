/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The clouds (`land:clouds`): the ground is a sea of cloud, heaped and creased, always on the move, in four builds (./clouds-plan.js):
// black mountain tops that stand out of it; thunderheads with the flight in the canyons between them; a torn sea with a lit land far
// below; and one mountain the whole sea winds round. Weather goes on inside: a kick is a broad light far down that swells and dies
// through the whole bank, a snare a quick stroke of lightning that flickers twice and shows the shape of the cloud from inside.
//
// The sea is one solid sheet with thin shells over it, each shell torn by its own noise: the edges are soft and have depth at a few reads
// a pixel. Where it is torn open the sheet sinks away and its colour goes over into the land's, which is worked out along the look, as if
// it lay a mile under the sheet. The rock is a sheet of its own; the towers are heaps of balls made once (./clouds-heaps.js).

import { all } from './kit.js';
import { AROUND, HEAPS, UP, heapIndex, heapSteps } from './clouds-heaps.js';
import {
  BEAR, CANOPY, CELL, CLEAR, FAR, FOOT, FORMS, OCT, PEAKS, ROWS, TIGHT, TORN, TOWERS, WHIRL, crest, heapsOf, inTower, lacking, middle, pairOf, proportions, rock, sea as seaAt, towersOf, turnOf, weights,
} from './clouds-plan.js';
import { K, SHAPES, createPlay } from './clouds-play.js';
import { createShades } from './shades.js';
import { geometryOf } from '../shapes.js';

export { CLEAR };
const FLASHES = 4;
const SHELLS = 2;
/** The cells of towers in sight, one of them behind; of how many the near ones are drawn finely. */
const CELLS = 7;
const FINE = 3;
/** How far a form that is not there has sunk. */
const SUNK = 130;
/** How deep the sea's skin rolls in at the edge of a hole. */
const RIM = 9;

const W0 = {};
const LACK = [0, 0, 0, 0];
const on = (P, s) => weights(P, s.form ?? 0, W0);
const rockAt = (P, W, d, z) => (W.peaks > 0 ? rock(P, d, z) - SUNK * (1 - W.peaks) : -90);

/** Two layers of a sheet as one, its `position.z` the layer, the triangles in order, the furthest first: `away(x, y)` how far a place of the sheet is, squared.
 * (The mountain keeps its bearing, so once will do; two instances would draw all of the one layer over all of the other.) */
function twoLayers(T, sheet, away) {
  const { array: p, count } = sheet.attributes.position;
  const { array: ix } = sheet.index;
  const at = new Float32Array(count * 6);
  for (let v = 0; v < count * 2; v++) at.set([p[(v % count) * 3], p[(v % count) * 3 + 1], v < count ? 0 : 1], v * 3);
  const n = ix.length / 3;
  const far = Float64Array.from({ length: n }, (_, i) => { let sum = 0; for (let c = 0; c < 3; c++) { const v = ix[i * 3 + c] * 3; sum += away(p[v], p[v + 1]); } return sum; });
  const out = new Uint32Array(n * 6);
  Array.from({ length: n }, (_, i) => i).sort((a, b) => far[b] - far[a]).forEach((i, k) => {
    for (let c = 0; c < 6; c++) out[k * 6 + c] = ix[i * 3 + (c % 3)] + (c < 3 ? 0 : count);
  });
  const g = geometryOf(T, { position: at }, out);
  sheet.dispose();
  return g;
}

export const land = {
  name: 'clouds',
  steps: () => heapSteps(),
  forms: FORMS,
  plan(seed, line, r, forms, mood = null) {
    const P = { off: Math.floor(r() * 400), line, birds: r() };
    Object.assign(P, proportions(mood, r));
    P.pair = pairOf(forms);
    P.play = createPlay(seed);
    return P;
  },
  height(P, s, x, z) {
    const W = on(P, s);
    return Math.max(seaAt(P, W, s, x, z) + 1.6, rockAt(P, W, x - P.line(z), z) - lacking(P, s, LACK)[0] + 1, 0.3);
  },
  blocked(P, s, x, y, z) {
    const W = on(P, s);
    return rockAt(P, W, x - P.line(z), z) + 2 > y || (W.towers > 0.02 && inTower(P, x, z, 3));
  },
  solid(P, s, x, y, z) {
    const W = on(P, s);
    return rockAt(P, W, x - P.line(z), z) + 2 > y || (W.towers > 0.02 && inTower(P, x, z));
  },
  rock,
  build(kit, P) {
    const {
      S, T, U, sh, sst: sstN, nodes,
    } = kit;
    const {
      Fn, If, float, vec2, vec3, vec4, uniform, attribute, positionGeometry, varying, mix, max, min, sin, cos, pow, exp, log, dot, normalize, length, floor, fract, abs, cross, cameraPosition,
    } = S;
    const off = U.seed;
    const shades = createShades(kit);
    const has = (f) => P.pair.includes(f);
    const flashes = S.uniformArray(Array.from({ length: FLASHES }, () => new T.Vector4(0, 0, 0, 1)), 'vec4');
    const weight = uniform(new T.Vector4()); // peaks, towers, torn, whirl
    const swell = uniform(1);
    const shape = uniform(new T.Vector4(P.many, P.sharp, P.tall, P.snow));
    const tear = uniform(new T.Vector2(1 - P.open, 0));
    const eye = uniform(new T.Vector4()); // the mountain's place, its turn, the arms
    // the play (./clouds-play.js): how much the cloud rises, the walls, the rollers and their step; the holes along the way, all but round islands, the rifts, the
    // step; how far they are torn, how much wider they are now, the day, the land's light
    const lift = uniform(new T.Vector4());
    const holes = uniform(new T.Vector4());
    const mind = uniform(new T.Vector4(999, 0, 1, 1));
    const lack = uniform(new T.Vector4()); // what the second build lacks
    const billow = (p) => abs(kit.exact(p).x.mul(2).sub(1));

    // ------------------------------------------------------------------ shapes (./clouds-plan.js has each on the CPU)
    const armAt = (r, a) => sin(eye.w.mul(a).sub(log(max(r, 12).div(150)).mul(TIGHT * P.side))).mul(0.5).add(0.5);
    const armsAt = (r, a) => {
      const v = armAt(r, a).toVar();
      return v.mul(v).mul(sstN(130, 90, r).mul(5).add(sstN(190, 260, r).mul(8)).add(6)).mul(sstN(420, 280, r)).mul(sstN(18, 55, r)).add(sstN(110, 40, r).mul(7)).sub(4);
    };
    const sea = Fn(([x, z]) => {
      const h = billow(vec2(x.mul(0.021).add(off).add(U.t.mul(0.012)), z.mul(0.021))).mul(9)
        .add(pow(billow(vec2(x.mul(0.058).add(off), z.mul(0.058).add(U.t.mul(0.02)))), 0.7).mul(5.5))
        .add(pow(billow(vec2(x.mul(0.17).add(off), z.mul(0.17).sub(U.t.mul(0.03)))), 0.7).mul(3)).mul(swell).sub(2.9).toVar();
      if (has(WHIRL)) {
        const v = vec2(x, z).sub(eye.xy).toVar();
        h.addAssign(armsAt(length(v).toVar(), S.atan(v.y, v.x).add(eye.z)).mul(weight.w));
      }
      const { lane, from, to, wall, roll } = SHAPES;
      const d = abs(x.sub(kit.line(z))).toVar();
      const side = sstN(from, to, d).mul(1 - lane).add(lane).toVar();
      h.addAssign(side.mul(lift.x));
      If(lift.y.greaterThan(0), () => { h.addAssign(lift.y.mul(wall.high).mul(sstN(wall.from, wall.to, d)).mul(billow(vec2(x.mul(0.018).add(off).add(20), z.mul(0.018))).add(0.5))); });
      If(lift.z.greaterThan(0), () => { h.addAssign(lift.z.mul(roll.high).mul(side.mul(side)).mul(pow(float(1).sub(abs(fract(z.div(roll.long).add(lift.w)).mul(2).sub(1))), 1.6))); });
      return h;
    });
    /** Ridges of rock at `q`: 0 to about 1. */
    const ridges = (q) => {
      const sum = float(0).toVar();
      const w = float(1).toVar();
      const p = q.toVar();
      let amp = 0.5;
      for (let i = 0; i < OCT; i++) {
        const r = float(1).sub(abs(kit.exact(p).x.mul(2).sub(1))).toVar();
        r.mulAssign(r.mul(w));
        w.assign(S.saturate(r.mul(shape.y)));
        sum.addAssign(r.mul(amp));
        amp *= 0.5;
        p.assign(vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8))).mul(2.07).add(vec2(13.1, 7.7)));
      }
      return sum;
    };
    const peak = Fn(([d, z]) => {
      const mask = sstN(float(0.95).sub(shape.x), float(1.28).sub(shape.x), kit.exact(vec2(d.mul(0.0125).add(off), z.mul(0.0125).add(31))).x).mul(sstN(CLEAR, CLEAR + 26, abs(d))).toVar();
      return mask.mul(ridges(vec2(d.mul(0.021).add(off), z.mul(0.021))).mul(shape.z.mul(88)).add(22)).sub(14).sub(float(1).sub(weight.x).mul(SUNK)).sub(lack.x);
    });
    /** Where the sea is open: 0 whole to 1 over the middle of a hole. */
    const torn = (x, z) => {
      const d = x.sub(kit.line(z)).toVar();
      const n = kit.exact(vec2(x.mul(0.0125).add(off).add(50), z.mul(0.0095).add(9))).x.add(kit.exact(vec2(x.mul(0.047).add(off), z.mul(0.047).add(70))).x.sub(0.5).mul(0.2)).add(exp(d.mul(d).mul(-1 / 1800)).mul(0.19));
      return sstN(tear.x.sub(0.02), tear.x.add(0.17), n).mul(weight.z);
    };
    /** Where the drop tears it: along the way as far as it has come, all but round islands left and right, in rifts across. */
    const drops = (x, z) => {
      const { gap, isle, rift } = SHAPES;
      const d = x.sub(kit.line(z)).toVar();
      const ragged = kit.exact(vec2(x.mul(0.047).add(off), z.mul(0.047).add(70))).x.sub(0.5).mul(15).add(kit.exact(vec2(x.mul(0.15), z.mul(0.15).add(off))).x.sub(0.5).mul(7)).toVar();
      const w = mind.y.mul(gap.wider).add(gap.half).toVar();
      const along = sstN(w.add(8), w.sub(6), abs(d).add(ragged)).mul(holes.x).mul(sstN(mind.x.add(34), mind.x.sub(8), U.cam.z.sub(z)));
      const c = z.div(isle.every).toVar();
      const id = floor(c).toVar();
      const side = id.sub(floor(id.div(2)).mul(2)).mul(2).sub(1);
      const wide = cos(id.add(holes.w).mul(Math.PI)).mul(0.24).add(0.76).mul(isle.r).toVar();
      // (the far ones close up to a bank again)
      const own = kit.lib.h11(id.add(500)).toVar();
      const round = sstN(wide.sub(7), wide.add(6), length(vec2(d.sub(side.mul(own.mul(22).add(isle.off))), fract(c).sub(0.5).mul(isle.every).add(own.sub(0.5).mul(14)))).sub(own.mul(9)).add(ragged)).mul(sstN(150, 96, abs(d).add(ragged.mul(2)))).mul(holes.y);
      const half = mind.y.mul(6).add(rift.half);
      const across = sstN(half.add(7), half.sub(6), abs(fract(z.add(d.mul(0.2)).div(rift.every)).sub(0.5)).mul(rift.every).add(ragged)).mul(holes.z);
      return max(along, max(round, across));
    };

    // ------------------------------------------------------------------ light
    /** The weather's light at a place in the cloud. */
    const flash = (p) => {
      let sum = float(0);
      for (let i = 0; i < FLASHES; i++) {
        const f = flashes.element(i);
        const v = p.xz.sub(f.xy);
        const r2 = dot(v, v).div(f.w.mul(f.w)).toVar();
        sum = sum.add(f.z.mul(exp(r2.negate()).add(float(0.12).div(r2.mul(2).add(0.35)).mul(sstN(9, 2, r2)))));
      }
      return sum;
    };
    /** The cloud's colour at `p`: `n` its slope, `hollow` 0 in a crease to 1 on a crown. */
    const lit = (p, n, vd, hollow, fluff) => {
      const L = sh.env.sunDir;
      const sun = sh.env.sunC.mul(sh.env.sunI);
      const wrap = S.saturate(dot(n, L).mul(0.55).add(0.45)).toVar();
      const ahead = pow(max(dot(vd, L), 0), 6).toVar();
      const shade = mix(sh.env.zenC.mul(0.55).add(kit.u.colB.mul(0.09)), sh.env.horC.mul(0.62).add(sh.env.light2C.mul(0.12)), hollow);
      const edge = pow(float(1).sub(max(dot(n, vd.negate()), 0)), 2.5);
      return shade.mul(fluff.mul(0.75).add(0.3)).mul(mind.z).add(sun.mul(wrap.mul(wrap)).mul(hollow.mul(0.75).add(0.08)).mul(fluff.mul(0.8).add(0.35)).mul(1.05).mul(mind.z)).add(sun.mul(edge.mul(ahead)).mul(1.05).mul(mind.z))
        .add(mix(kit.u.colAccent, vec3(1), 0.25).mul(flash(p)).mul(fluff.mul(0.9).add(0.25)).mul(float(1.15).sub(hollow.mul(0.6))));
    };

    /** The round heads of a cloud at `bent`: three sizes, the smallest only `near` by; `one` for the great ones alone. */
    const heads = (bent, drift, near, [a, b, c], [wa, wb, wc], one = false) => {
      const f = vec3(kit.puff(bent.mul(a).add(drift))).toVar();
      if (one) return f;
      f.mulAssign(wa);
      f.addAssign(kit.puff(bent.mul(b).add(drift.mul(1.7)).add(31)).mul(wb));
      If(near.greaterThan(0.02), () => { f.addAssign(kit.puff(bent.mul(c).add(drift.mul(3)).add(77)).mul(near).mul(wc)); });
      return f;
    };

    /** The land a mile below, along the look `vd`: hills, a coast and rivers that hold the sky and the sun, and the lamps of towns. */
    const below = (vd) => {
      const down = max(vd.y.negate(), 0.05).toVar();
      const far = float(620).div(down).toVar();
      const q = cameraPosition.xz.mul(2.4).add(vd.xz.mul(far)).add(off.mul(37)).toVar();
      const h = kit.fbm(q.mul(0.0031), 5).toVar();
      const bent = q.mul(0.0017).add(h.yz.mul(0.05)).toVar();
      const run = abs(sh.nd2(bent.add(41)).x.mul(2).sub(1)).toVar();
      const side = abs(sh.nd2(bent.mul(2.7).add(7)).x.mul(2).sub(1)).toVar();
      const wet = max(sstN(0.4, 0.385, h.x), max(sstN(0.05, 0.03, run), sstN(0.05, 0.03, side).mul(sstN(0.6, 0.5, h.x)))).toVar();
      const n = normalize(vec3(h.y.mul(-1.9), 1, h.z.mul(-1.9))).toVar();
      const L = sh.env.sunDir;
      const sun = sh.env.sunC.mul(sh.env.sunI).toVar();
      // fields and woods
      const plot = q.mul(0.021).add(h.yz.mul(1.2)).toVar();
      const field = nodes.lattice(floor(plot.x), floor(plot.y.add(nodes.lattice(floor(plot.x), float(3))))).toVar();
      const wood = sstN(0.5, 0.6, h.x.add(field.sub(0.5).mul(0.12)));
      const alb = mix(mix(sh.env.grassC.mul(0.75), kit.u.colB.mul(0.32).add(0.09), field.mul(0.85)), sh.env.grassC.mul(0.36), wood).toVar();
      // the clouds' shadows go over it
      const shade = sstN(0.62, 0.42, sh.nd2(q.mul(0.0024).sub(U.t.mul(0.004))).x).mul(0.7).add(0.3).toVar();
      const c = alb.mul(sun.mul(max(dot(n, L), 0).mul(shade)).mul(2.6).add(sh.env.ambC.mul(1.7)).add(sh.env.horC.mul(0.7))).toVar();
      const mirror = vec3(vd.x, down, vd.z);
      const shine = sun.mul(pow(max(dot(normalize(mirror.add(vec3(h.y, 0, h.z).mul(0.05))), L), 0), 40).mul(5)).add(sh.skyBase(mirror).mul(0.75));
      c.assign(mix(c, shine, wet));
      // lamps: towns where the ground is flat by the water, strung along their streets
      const town = sstN(0.47, 0.66, sh.nd2(q.mul(0.0043).add(90)).x).mul(float(1).sub(wet)).toVar();
      const street = max(sstN(0.09, 0.02, abs(sh.nd2(q.mul(0.013).add(11)).x.mul(2).sub(1))), sstN(0.09, 0.02, abs(sh.nd2(q.mul(0.013).add(63)).x.mul(2).sub(1)))).toVar();
      const cell = q.mul(0.12).toVar();
      const who = kit.lib.h11(floor(cell.x).mul(1.31).add(floor(cell.y).mul(7.17)).add(3)).toVar();
      const spot = fract(cell).sub(0.5).add(vec2(who.sub(0.5), fract(who.mul(17)).sub(0.5)).mul(0.5)).toVar();
      const lamp = sstN(0.32, 0.02, length(spot)).mul(sstN(float(0.93).sub(town.mul(0.45)).sub(street.mul(town).mul(0.45)), 1, who)).mul(sstN(2600, 1300, far));
      const warm = mix(kit.u.colAccent, vec3(1, 0.62, 0.3), 0.55);
      c.addAssign(warm.mul(lamp.mul(3.4).add(street.mul(town).mul(0.32)).add(town.mul(town).mul(0.1))).mul(U.mid.mul(0.5).add(0.75)));
      c.assign(mix(c, sh.fogCol(vd).mul(1.1), sstN(500, 3600, far).mul(0.75).add(0.12)));
      // small fair clouds on the way down
      const m = cameraPosition.xz.mul(1.5).add(vd.xz.mul(float(170).div(down))).add(off.mul(53)).toVar();
      const w = kit.fbm(m.mul(0.017).add(U.t.mul(0.006)), 4).toVar();
      const fair = sstN(0.57, 0.72, w.x.add(sh.nd2(m.mul(0.0052)).x.sub(0.5).mul(0.5))).mul(sstN(1500, 500, float(170).div(down))).toVar();
      const crown = S.saturate(dot(normalize(vec3(w.y.mul(-2.2), 1, w.z.mul(-2.2))), L).mul(0.6).add(0.4));
      return mix(c, sh.env.horC.mul(0.5).add(sun.mul(crown.mul(crown)).mul(0.85)), fair.mul(0.88));
    };

    /** How much of the sun the canopy over the mountain takes at `p`: the arms' own shade, thrown along the light. */
    const roofed = (p) => {
      const L = sh.env.sunDir;
      const v = p.xz.add(L.xz.div(max(L.y, 0.25)).mul(max(float(CANOPY.high).sub(p.y), 0))).sub(eye.xy).toVar();
      const r = length(v).toVar();
      return sstN(0.3, 0.8, armAt(r, S.atan(v.y, v.x).add(eye.z).add(U.t.mul(0.02 * P.side)))).mul(sstN(CANOPY.from, 100, r)).mul(sstN(CANOPY.high + 6, CANOPY.high - 8, p.y)).mul(weight.w);
    };

    // ------------------------------------------------------------------ the sea
    const zs = kit.rows([[-20, 60, 1.2], [60, 140, 2.4], [140, 384, 4.8]]);
    const half = Array.from(kit.spread(64, 0, 290, 1.55));
    const xs = Float32Array.from([...half.slice(1).reverse().map((x) => -x), ...half]);
    const sheet = (shell) => {
      const m = kit.material(shell ? 'cloud-shells' : 'cloud', { transparent: shell });
      const k = shell ? float(S.instanceIndex).add(1) : float(0);
      const z = kit.rowZ(positionGeometry.y, 4.8);
      const x = floor(U.cam.x.div(2)).mul(2).add(positionGeometry.x);
      const hole = (has(TORN) ? max(torn(x, z), drops(x, z)) : drops(x, z)).toVar();
      const up = (a, b) => vec3(a, sea(a, b).add(k.mul(kit.exact(vec2(a.mul(0.09), b.mul(0.09).add(9))).x.mul(1.15).add(0.5))), b);
      const p0 = up(x, z).sub(vec3(0, hole.mul(hole).mul(RIM), 0));
      const name = shell ? 'cs' : 'c';
      const at = varying(p0, `${name}At`);
      const nv = varying(kit.normalOf(up, x, z, float(1.1), float(1.1)), `${name}N`);
      const mist = kit.mistOf(p0, name);
      const kv = varying(k, `${name}K`);
      const hv = varying(hole, `${name}H`);
      m.positionNode = p0;
      m.colorNode = Fn(() => {
        const V = at.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const vd = V.div(dist).toVar();
        const near = sstN(130, 25, dist).toVar();
        const paint = () => {
          const drift = vec2(U.t.mul(0.05), U.t.mul(-0.03));
          const bent = at.xz.add(kit.fbm(at.xz.mul(0.06).add(drift), 2).yz.mul(2.2)).toVar();
          // the shells wear the great heads alone, and a grain
          const f = heads(bent, drift, near, [0.15, 0.41, 1.12], [0.46, 0.36, 0.24], shell);
          const g = kit.fbm(at.xz.mul(0.62).add(drift.mul(2.2)).add(kv.mul(0.21)), 3).toVar();
          const fluff = f.x.mul(0.75).add(g.x.mul(0.42)).toVar();
          const n = normalize(normalize(nv).sub(vec3(f.y.mul(0.52).mul(near.mul(0.5).add(0.5)).add(g.y.mul(0.1).mul(near)), 0, f.z.mul(0.52).mul(near.mul(0.5).add(0.5)).add(g.z.mul(0.1).mul(near))))).toVar();
          const base = at.y.sub(kv.mul(1.07)).add(hv.mul(hv).mul(RIM)).sub(lift.x);
          const hollow = sstN(-1.6, 9.5, base.add(fluff.sub(0.6).mul(9))).toVar();
          const body = lit(at, n, vd, hollow, fluff).toVar();
          if (has(WHIRL)) body.mulAssign(roofed(at).mul(-0.42).add(1));
          if (shell) {
            const cut = kv.div(SHELLS).toVar();
            const a = sstN(cut.mul(0.4).add(0.2), cut.mul(0.4).add(0.68), fluff).mul(float(1).sub(cut.mul(0.55)));
            return vec4(body, a.mul(0.68).mul(show));
          }
          If(lift.z.greaterThan(0), () => {
            const crest = float(1).sub(abs(fract(at.z.div(SHAPES.roll.long).add(lift.w)).mul(2).sub(1))).toVar();
            body.addAssign(shades.other.mul(pow(crest, 9)).mul(fluff).mul(lift.z).mul(exp(U.play.beat.x.mul(-2.2)).mul(0.65).add(0.25)));
          });
          // a hole's rim thins out head by head; the light of the land comes up through it
          const thin = sstN(0.3, 0.72, hv.add(float(0.62).sub(fluff).mul(0.55))).mul(sstN(0.02, 0.2, hv)).toVar();
          If(thin.greaterThan(0.004), () => { body.assign(mix(body.add(shades.other.mul(max(mind.w.sub(1), 0)).mul(thin.mul(float(1).sub(thin))).mul(1.3)), below(vd).mul(mind.w), thin)); });
          return vec4(body, 1);
        };
        if (!shell) return shades.finish(paint().xyz, at, V, dist, mist, null);
        // nothing is worked out where a shell does not show: far off, close to the eye, seen along its own skin
        const show = sstN(0.1, 0.55, abs(dot(normalize(nv), vd))).mul(sstN(150, 84, dist)).mul(sstN(1, 5, dist)).toVar();
        show.mulAssign(sstN(0.55, 0.12, hv));
        const out = vec4(0).toVar();
        If(show.greaterThan(0.01), () => { out.assign(paint()); });
        return shades.finish(out.xyz, at, V, dist, mist, out.w);
      })();
      return kit.mesh(kit.grid(shell ? xs.filter((v) => Math.abs(v) < 160) : xs, shell ? kit.rows([[-20, 60, 1.2], [60, 153, 2.4]]).reverse() : zs), m, shell ? SHELLS : null, shell ? 6 : 0);
    };

    // ------------------------------------------------------------------ rock
    const rockSheet = (name, stand, a, b, da, db, shaded = false) => {
      const rm = kit.material(name);
      const r0 = stand(a, b);
      const ra = varying(r0, `${name}At`);
      const rN = varying(kit.normalOf(stand, a, b, float(da), float(db)), `${name}N`);
      const rMist = kit.mistOf(r0, name);
      const wash = varying(sea(r0.x, r0.z), `${name}Sea`);
      rm.positionNode = r0;
      rm.colorNode = Fn(() => {
        const V = ra.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const vd = V.div(dist).toVar();
        const near = sstN(190, 40, dist).toVar();
        const n0 = normalize(rN).toVar();
        const w = abs(n0);
        // the grain of the rock, read on the side it faces
        const uv = S.select(w.x.greaterThan(w.z), ra.zy, ra.xy).toVar();
        const g = kit.fbm(uv.mul(0.31), 4).toVar();
        const f = kit.fbm(uv.mul(vec2(1.4, 0.8)), 3).toVar();
        const bed = sin(ra.y.mul(1.15).add(g.x.mul(5)).add(ra.x.mul(0.14))).toVar();
        const t1 = normalize(cross(vec3(0, 1, 0.01), n0)).toVar();
        const t2 = normalize(cross(n0, t1)).toVar();
        const n = kit.bump(n0, t1, t2, g.yz.mul(0.5).add(f.yz.mul(0.35).mul(near)).add(vec2(0, bed.mul(0.16))), 0.9).toVar();
        const stone = mix(vec3(0.03, 0.032, 0.038), vec3(0.105, 0.1, 0.102), g.x.mul(0.7).add(bed.mul(0.12)).add(f.x.mul(0.3)).sub(0.15)).toVar();
        stone.assign(mix(stone, kit.u.colB.mul(0.14), sstN(0.5, 0.75, sh.nd2(uv.mul(0.06)).x).mul(0.45)));
        const flat = n.y.mul(0.7).add(n0.y.mul(0.3));
        const snow = S.saturate(sstN(0.45, 0.66, flat.add(g.x.sub(0.5).mul(0.34))).mul(sstN(4, 20, ra.y.add(g.x.mul(9)))).mul(shape.w.mul(0.8).add(0.4))).toVar();
        const alb = mix(stone, vec3(0.74, 0.78, 0.84), snow).toVar();
        const ao = S.saturate(g.x.mul(0.8).add(0.42)).mul(sstN(-2, 14, ra.y.sub(wash)).mul(0.35).add(0.65)).toVar();
        if (shaded) { const dim = roofed(ra).toVar(); ao.mulAssign(dim.mul(-0.6).add(1)); alb.mulAssign(dim.mul(-0.5).add(1)); }
        const under = exp(max(ra.y.sub(wash), 0).mul(-0.11)).mul(max(n0.y.negate().add(0.85), 0)).toVar();
        const col = kit.light({
          p: ra, n, vd, alb, rough: mix(float(0.72), float(0.4), snow), ao, gloss: float(0.22), emit: mix(kit.u.colAccent, vec3(1), 0.2).mul(flash(ra)).mul(under).mul(alb.add(0.05)).mul(3.2),
        }).toVar();
        // cloud washes over the foot
        const damp = exp(max(ra.y.sub(wash).sub(g.x.mul(4).sub(1)), 0).mul(-0.42)).toVar();
        col.assign(mix(col, lit(ra, vec3(0, 1, 0), vd, float(0.7), g.x), damp.mul(0.9)));
        return shades.finish(col, ra, V, dist, rMist);
      })();
      return rm;
    };
    const rocks = [];
    const over = [];
    /** What only one build has: `[its weight's name, the mesh]`. */
    const own = [];
    if (has(PEAKS)) {
      const rm = rockSheet('peaks', (d, z) => vec3(kit.line(z).add(d), peak(d, z), z), positionGeometry.x, kit.rowZ(positionGeometry.y, 4.8), 0.7, 0.7);
      const rx = Array.from(kit.spread(118, CLEAR - 3, 300, 1.35));
      for (const side of [1, -1]) {
        const list = side > 0 ? rx : rx.slice().reverse().map((x) => -x);
        rocks.push(kit.mesh(kit.grid(Float32Array.from(list), kit.rows([[-14, 200, 1.6], [200, 384, 4.8]])), rm));
        own.push(['peaks', rocks.at(-1)]);
      }
    }
    if (has(WHIRL)) {
      const top = crest(P);
      // the one mountain, its frame turning with the flight round it
      const mount = Fn(([r, a]) => {
        const b = a.add(eye.z);
        const q = vec2(cos(b), sin(b)).mul(r).toVar();
        const up = max(float(1).sub(r.div(FOOT)), 0).toVar();
        // the same broken rock the peaks are of, highest where its crests meet; spurs run out from there into the cloud
        const crag = ridges(q.mul(0.021).add(vec2(...top))).toVar();
        const spur = float(1).sub(abs(kit.exact(vec2(cos(b), sin(b)).mul(1.7).add(vec2(off.add(r.mul(0.006)), 191))).x.mul(2).sub(1))).toVar();
        const high = pow(up, 1.55).mul(crag.mul(shape.z.mul(54).add(30)).add(34)).add(up.mul(spur.mul(spur)).mul(sstN(2, 30, r)).mul(28));
        return vec3(eye.x.add(cos(a).mul(r)), high.sub(11).sub(float(1).sub(weight.w).mul(190)).sub(lack.w), eye.y.add(sin(a).mul(r)));
      });
      const rm = rockSheet('mountain', (r, a) => mount(r, a), positionGeometry.x, positionGeometry.y, 0.6, 0.012, true);
      rocks.push(kit.mesh(kit.grid(kit.spread(110, 0.4, FOOT, 1.25), kit.spread(300, 0, Math.PI * 2)), rm));
      own.push(['whirl', rocks.at(-1)]);

      // the canopy: the arms leave the sea, wind up round the summit and hang there, seen from under them
      const { from, to, low, high } = CANOPY;
      const hung = Fn(([k, a, up]) => {
        const r = float(from).mul(pow(float(to / from), k)).toVar();
        const arm = armAt(r, a.add(eye.z).add(U.t.mul(0.02 * P.side))).toVar();
        const q = vec2(cos(a), sin(a)).mul(r).toVar();
        const heap = billow(q.mul(0.045).add(vec2(off, U.t.mul(0.03)))).mul(5).add(billow(q.mul(0.13).add(vec2(U.t.mul(0.05), off))).mul(2.4));
        // each arm at a height of its own, and one that winds up on the rock itself
        const turn = eye.w.mul(a.add(eye.z).add(U.t.mul(0.02 * P.side))).sub(log(max(r, 12).div(150)).mul(TIGHT * P.side));
        const no = floor(turn.div(2 * Math.PI).add(0.25)).toVar();
        no.assign(no.sub(floor(no.div(eye.w)).mul(eye.w)));
        const tier = fract(no.mul(0.618)).sub(0.5).mul(46).mul(sstN(0, 0.4, k)).mul(sstN(1.15, 0.6, k));
        const cone = pow(max(float(1).sub(r.div(FOOT)), 0), 1.4).mul(shape.z.mul(27).add(49)).add(9);
        const usual = mix(float(low), shape.z.mul(16).add(high - 16), pow(max(k, 0), 0.8)).toVar();
        const tall = S.select(no.lessThan(0.5), mix(mix(float(-9), float(26), sstN(0, 0.6, k)), cone, sstN(FOOT + 14, FOOT - 30, r)), usual.add(tier)).toVar();
        return vec3(eye.x.add(q.x), tall.sub(arm.mul(heap.add(5)).mul(sstN(0, 0.3, k).mul(0.6).add(0.4))).add(up.mul(arm.mul(5).add(1))).add(float(1).sub(weight.w).mul(90)).sub(lack.w.mul(0.45)).add(lift.x.mul(0.8)), eye.y.add(q.y));
      });
      const cm = kit.material('canopy', { transparent: true });
      const layer = positionGeometry.z;
      const ck = positionGeometry.x;
      const ca = positionGeometry.y;
      const c0 = hung(ck, ca, layer);
      const cAt = varying(c0, 'hAt');
      const cN = varying(kit.normalOf((a, b) => hung(a, b, layer), ck, ca, float(0.006), float(0.012)), 'hN');
      const cS = varying(vec4(ck, ca.add(eye.z).add(U.t.mul(0.02 * P.side)), layer, 0), 'hS');
      // (it thins out where it meets the rock: no hard line, and the mountain shows through)
      const cR = varying(c0.y.sub(mount(float(from).mul(pow(float(to / from), ck)), ca).y), 'hR');
      const cMist = kit.mistOf(c0, 'h');
      cm.positionNode = c0;
      cm.colorNode = Fn(() => {
        const V = cAt.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const vd = V.div(dist).toVar();
        const r = float(from).mul(pow(float(to / from), cS.x)).toVar();
        const arm = armAt(r, cS.y).toVar();
        const q = cAt.xz.sub(eye.xy).toVar();
        const drift = vec2(U.t.mul(0.03), U.t.mul(-0.02));
        // the heads are drawn out along the arms
        const bent = q.add(kit.fbm(q.mul(0.05).add(drift), 2).yz.mul(4)).toVar();
        const f = heads(bent, drift, sstN(190, 60, dist).toVar(), [0.085, 0.23, 0.62], [0.45, 0.37, 0.26]);
        const g = kit.fbm(bent.mul(0.33).add(cS.z.mul(7)), 3).toVar();
        const fluff = f.x.mul(0.75).add(g.x.mul(0.42)).toVar();
        const n0 = normalize(cN).toVar();
        const nn = n0.mul(S.select(dot(n0, vd).greaterThan(0), -1, 1)).toVar();
        const n = normalize(nn.sub(vec3(f.y, 0, f.z).mul(0.45)).sub(vec3(g.y, 0, g.z).mul(0.1))).toVar();
        const a = sstN(0.46, 0.84, arm.mul(0.95).add(fluff.mul(0.6)).sub(0.24)).mul(sstN(0, 0.12, cS.x)).mul(sstN(1, 0.8, cS.x)).mul(sstN(1, 15, cR.add(fluff.sub(0.6).mul(12)))).mul(weight.w).toVar();
        // (no light is worked out where nothing of it shows)
        const col = vec3(0).toVar();
        If(a.greaterThan(0.003), () => {
          const thin = float(1).sub(sstN(0.3, 1, arm.mul(fluff.add(0.3)))).toVar();
          const L = sh.env.sunDir;
          // light comes through where it is thin
          const through = sh.env.sunC.mul(sh.env.sunI).mul(thin.mul(0.35)).mul(pow(max(dot(vd, L), 0), 3).mul(1.6).add(0.3));
          const deep = float(1).sub(thin).mul(max(nn.y.negate(), 0)).mul(0.62);
          col.assign(lit(cAt, n, vd, thin.mul(0.5).add(fluff.mul(0.45)), fluff).mul(float(1).sub(deep)).add(through));
        });
        return shades.finish(col, cAt, V, dist, cMist, a.mul(0.96));
      })();
      const roof = twoLayers(T, kit.grid(kit.spread(44, 0, 1), kit.spread(160, 0, Math.PI * 2)), (k, a) => {
        const r = from * (to / from) ** k;
        return (Math.cos(a) * r + P.side * Math.sin(BEAR) * FAR) ** 2 + (Math.sin(a) * r - Math.cos(BEAR) * FAR) ** 2;
      });
      // (always further away than the centre piece, so it is drawn before it)
      over.push(kit.mesh(roof, cm, null, 0.5));
      own.push(['whirl', over.at(-1)]);
    }

    // ------------------------------------------------------------------ the towers
    const towers = [];
    let raise = null;
    if (has(TOWERS)) {
      all(heapSteps());
      const spots = attribute('aSpot', 'vec4'); // d from the flight line, z, its width, its height
      const more = attribute('aMore', 'vec4'); // its turn, its own number
      const grown = float(1).sub(lack.y).mul(weight.y).mul(sstN(0, 1, weight.y.mul(1.6).sub(more.y.mul(0.6)))).toVar();
      const heap = (veil) => {
        const name = veil ? 'tv' : 't';
        const m = kit.material(veil ? 'tower-veil' : 'tower', { side: T.FrontSide, transparent: veil });
        const c = cos(more.x);
        const s = sin(more.x);
        const spin = (v) => vec3(v.x.mul(c).sub(v.z.mul(s)), v.y, v.x.mul(s).add(v.z.mul(c)));
        const side = attribute('aSide', 'vec4');
        const share = attribute('aShare', 'vec2');
        const wide = spots.z;
        const high = spots.z.mul(spots.w).mul(grown).toVar();
        const n0 = normalize(spin(side.xyz.div(vec3(wide, max(high, 0.5), wide)))).toVar();
        const skin = vec2(share.x.mul(wide).mul(5.4), share.y.mul(high).mul(2.9)).toVar();
        // it boils: heads swell and sink, slowly
        const boil = sh.nd2(skin.mul(0.055).add(vec2(more.y.mul(40), U.t.mul(-0.09)))).x.sub(0.5).mul(wide.mul(0.13));
        const p0 = spin(positionGeometry.mul(vec3(wide, high, wide))).add(n0.mul(boil.add(veil ? sh.nd2(skin.mul(0.13).add(U.t.mul(0.05))).x.mul(3.4).add(0.8) : 0)))
          .add(vec3(kit.line(spots.y).add(spots.x), float(1).sub(weight.y).mul(-24), spots.y)).toVar();
        const at = varying(p0, `${name}At`);
        const nv = varying(n0, `${name}N`);
        const sv = varying(vec4(skin, side.w, share.y), `${name}S`);
        const ov = varying(vec2(more.y, high), `${name}O`);
        const mist = kit.mistOf(p0, name);
        const wash = varying(sea(p0.x, p0.z), `${name}Sea`);
        m.positionNode = p0;
        m.colorNode = Fn(() => {
          const V = at.sub(cameraPosition).toVar();
          const dist = length(V).toVar();
          const vd = V.div(dist).toVar();
          const nn = normalize(nv).toVar();
          const near = sstN(150, 30, dist).toVar();
          const face = max(dot(nn, vd.negate()), 0).toVar();
          const paint = () => {
            const drift = vec2(U.t.mul(0.02), U.t.mul(-0.06));
            const q = sv.xy.add(ov.x.mul(60)).toVar();
            const bent = q.add(kit.fbm(q.mul(0.07).add(drift), 2).yz.mul(2)).toVar();
            const f = heads(bent, drift, near, [0.1, 0.27, 0.8], [0.4, 0.38, 0.36], veil);
            const g = kit.fbm(q.mul(0.5).add(drift.mul(2.2)), 3).toVar();
            const fluff = f.x.mul(0.75).add(g.x.mul(0.42)).toVar();
            const t1 = normalize(cross(nn, vec3(0.001, 1, 0))).toVar();
            const t2 = cross(t1, nn);
            const n = kit.bump(nn, t1, t2, f.yz.mul(near.mul(0.25).add(0.55)).add(g.yz.mul(0.14).mul(near)), 1).toVar();
            const rise = S.saturate(sv.w.mul(0.75).add(0.2)).toVar();
            const hollow = S.saturate(sv.z.mul(1.15).sub(0.2).add(fluff.sub(0.6).mul(0.8)).mul(rise.mul(0.6).add(0.5))).toVar();
            const body = lit(at, n, vd, hollow, fluff).mul(rise.mul(0.55).add(0.55)).toVar();
            // the foot goes down into the sea of cloud
            const foot = exp(max(at.y.sub(wash).sub(fluff.mul(7).sub(2)), 0).mul(-0.16)).toVar();
            body.assign(mix(body, lit(at, vec3(0, 1, 0), vd, float(0.62), fluff), foot.mul(0.85)));
            return vec4(body, fluff);
          };
          if (!veil) return shades.finish(paint().xyz, at, V, dist, mist, null);
          const show = sstN(0.03, 0.42, face).mul(sstN(0.95, 0.6, face).mul(0.6).add(0.4)).mul(sstN(190, 110, dist)).mul(sstN(4, 14, dist)).toVar();
          const out = vec4(0).toVar();
          If(show.greaterThan(0.01), () => { const c4 = paint().toVar(); out.assign(vec4(c4.xyz, sstN(0.3, 0.85, c4.w).mul(show).mul(0.8))); });
          return shades.finish(out.xyz, at, V, dist, mist, out.w);
        })();
        return m;
      };
      const [bodyM, veilM] = [heap(false), heap(true)];
      const share = new Float32Array(AROUND * UP * 2);
      for (let j = 0; j < UP; j++) for (let i = 0; i < AROUND; i++) share.set([i / (AROUND - 1), j / (UP - 1)], (j * AROUND + i) * 2);
      const fine = heapIndex(1);
      const rough = heapIndex(2);
      const tables = [];
      HEAPS.forEach((h, k) => {
        for (const near of [true, false]) {
          const g = geometryOf(T, { position: h.place, aSide: [h.side, 4], aShare: [share, 2] }, near ? fine : rough);
          const n = near ? FINE * 2 : CELLS * 2 * ROWS;
          const table = { k, near, spot: kit.table(g, 'aSpot', n), more: kit.table(g, 'aMore', n), meshes: [kit.mesh(g, bodyM, 0, 0)] };
          if (near) table.meshes.push(kit.mesh(g, veilM, 0, 7));
          tables.push(table);
          towers.push(...table.meshes);
        }
      });
      let shown = null;
      raise = (z) => {
        const c = Math.floor(z / CELL);
        if (c === shown) return;
        shown = c;
        const counts = tables.map(() => 0);
        for (let i = 0; i < CELLS; i++) {
          for (const t of towersOf(P, c + 1 - i)) {
            const at = tables.findIndex((q) => q.k === t.shape && q.near === (i < FINE && t.n % 2 === 0));
            const q = tables[at];
            const j = counts[at]++;
            q.spot.array.set([t.d, t.z, t.wide, t.high], j * 4);
            // (the seam of the sheet looks away from the flight)
            q.more.array.set([(t.d > 0 ? 0 : Math.PI) + t.turn, ((t.n * 0.618) % 1 + 1) % 1, 0, 0], j * 4);
          }
        }
        tables.forEach((q, i) => { for (const m of q.meshes) { m.count = counts[i]; m.visible = counts[i] > 0; } q.spot.needsUpdate = true; q.more.needsUpdate = true; });
      };
      raise(0);
    }

    // birds a long way below the tops: what tells how large it all is
    const birds = kit.birds({ flocks: 2, wing: 0.95, wide: 44, up: (k) => float(19).add(k.mul(7)), ahead: (k) => k.mul(60).add(105), seed: P.birds * 6 });

    const settle = (s) => {
      const W = on(P, s);
      weight.value.set(W.peaks, W.towers, W.torn, W.whirl);
      swell.value = heapsOf(P, W);
      lack.value.set(...lacking(P, s, LACK));
      const [x, z] = middle(P, s);
      eye.value.set(x, z, turnOf(P, s.z), P.arms);
      raise?.(s.z);
      // (a build that has no share draws no corners: its rock would stand under the sea, its canopy be clear all over)
      for (const [name, mesh] of own) mesh.geometry.setDrawRange(0, W[name] > 0 ? Infinity : 0);
    };
    settle({ x: 0, z: 0 });
    const bank = sheet(false);
    bank.userData.plays = P.play;
    const objects = [...rocks, ...towers.filter((m) => m.renderOrder === 0), bank, ...over, sheet(true), ...towers.filter((m) => m.renderOrder > 0), birds];
    return {
      objects,
      parts: { rocks },
      peak,
      sea,
      update(frame, s, pulse, song) {
        const { play } = P;
        play.step(song, P.mood);
        const p = play.pose;
        settle(s);
        lift.value.set(p[K.rise], p[K.wall], p[K.roll], play.hop);
        holes.value.set(p[K.gap], p[K.isles], p[K.cross], play.hop);
        mind.value.set(play.reach, play.wider, p[K.day], p[K.land] * (1 + 0.35 * play.wider));
        // the quieter the song goes on, the wider a torn sea opens
        tear.value.x = 1 - P.open + 0.12 * play.loud + LACK[2] + 0.5 * p[K.close];
        const row = play.lights(song, s);
        for (let i = 0; i < FLASHES; i++) flashes.array[i].set(P.line(row[i].z) + row[i].x, row[i].z, row[i].power, row[i].size);
      },
    };
  },
};
export default land;
