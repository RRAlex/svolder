/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The giant garden's pond (./garden.js): the flight goes low over still water between the stems of a lotus, whose leaves are the roof: broad
// shields with ribs, the day coming green through them and the water's light dancing on their undersides. Flowers stand between them, lit from
// inside, pads float below, reeds close the banks.
//
// The water shows all of it upside down: the same plants once more, coarser and plainly lit, turned over at the water's height, their depth close
// under its surface, broken into lines by the ripple. Behind them lies the sky's picture, and over both the water itself, clear where it mirrors.

import { WATER, formsOf, stayOf, wayAt } from './garden-plan.js';
import { unitOf } from './kit.js';
import { hash2 } from './noise.js';
import { geometryOf } from '../shapes.js';

const TAU = Math.PI * 2;
/** One in so many units of the way in each rank and on each side; the groups ahead and behind. */
export const LOTUS = Object.freeze({ slot: 21, ahead: 10, behind: 2 });
/** The ranks of leaves: how far out the stem stands, how high, how broad the leaf; the last are young ones near the water. */
const RANKS = Object.freeze([
  Object.freeze({ out: [15, 24], high: [25, 33], wide: [9, 16] }),
  Object.freeze({ out: [32, 46], high: [23, 39], wide: [10, 19] }),
  Object.freeze({ out: [54, 80], high: [22, 46], wide: [12, 21] }),
  Object.freeze({ out: [15, 34], high: [5, 13], wide: [3.6, 6.6] }),
]);
const STEM = 0.25;
/** How deep under the surface the sheet with the sky's picture lies, units: what is mirrored has its place between the two. */
const UNDER = 0.5;
const RIBS = 19;
const PETALS = 24;
const FLOWERS = 14;
/** One flower a side in so many units of the way; the lamps the leaves and the water are lit by: the nearest flowers. */
const FAR = 26;
const LAMPS = 10;

export function pondOf(kit, P, field) {
  const {
    S, T, U, sh, sst,
  } = kit;
  const {
    Fn, float, vec2, vec3, vec4, attribute, positionGeometry, varying, mix, max, min, sin, cos, pow, exp, dot, length, floor, abs, fract, select, cameraPosition, cameraViewMatrix, cameraProjectionMatrix, saturate,
  } = S;
  const normalize = unitOf(S);
  const {
    lat, level, wind, grow, fold, other, A, live, finish, of,
  } = field;
  const sun = sh.env.sunC.mul(sh.env.sunI);

  // ---------------------------------------------------------------- the blossoms' light
  const lampAt = Array.from({ length: LAMPS }, () => new T.Vector4());
  const lampOf = Array.from({ length: LAMPS }, () => new T.Vector4());
  const [lampP, lampC] = [S.uniformArray(lampAt, 'vec4'), S.uniformArray(lampOf, 'vec4')];
  /** What the blossoms throw on a place, for a corner: the darker the sky, the more it tells. */
  const bloomLight = Fn(([p]) => {
    const sum = vec3(0).toVar();
    S.Loop(LAMPS, ({ i }) => {
      const at = lampP.element(i).toVar();
      const c = lampC.element(i).toVar();
      const v = p.sub(at.xyz).toVar();
      sum.addAssign(kit.u.colAccent.mul(c.x).add(kit.u.colB.mul(c.y)).add(other.mul(c.z)).add(vec3(1, 0.8, 0.5).mul(0.16)).mul(at.w).div(dot(v, v).mul(0.021).add(1)));
    });
    const dusk = sst(1.5, 0.25, dot(sun.add(sh.env.zenC).add(sh.env.horC), vec3(0.2126, 0.7152, 0.0722)));
    return sum.mul(dusk.mul(3.4).add(0.5)).mul(U.bass.mul(0.7).add(0.75)).mul(A.glow);
  });
  /** The nearest flowers, as the shader has them (`fown`). */
  const [one] = formsOf(P);
  const both = one === formsOf(P)[1];
  const light = (s) => {
    const list = [];
    const first = Math.floor(s.z / FAR) + 1;
    for (let k = 0; k < FLOWERS / 2; k++) for (const side of [-1, 1]) {
      const id = (first - k) * 2 + side * 0.5 + 0.5 + 50021;
      const own = (i) => hash2(id, 800 + i);
      const z = (first - k + own(1)) * FAR;
      const w = own(2) < stayOf(s.far) ? wayAt(s.form, own(2), s.z - z) : 0;
      const there = both ? 1 : one === 'pond' ? 1 - w : w;
      const near = Math.max(0, Math.min(1, (150 - Math.abs(s.z - z - 20)) / 40)) * there;
      const hue = own(10) < 0.45 ? 0 : own(10) < 0.75 ? 1 : 2;
      list.push([Math.abs(s.z - z - 20), P.line(z) + side * (own(4) * 17 + 15.5), WATER[0] + (WATER[1] - WATER[0]) * (both ? 1 : one === 'pond' ? 1 - s.form : s.form) + own(5) * 9 + 8 + 0.4 * (own(3) * 2.4 + 4.2), z + (own(7) - 0.5) * 4, near * (own(3) * 0.4 + 0.8), hue]);
    }
    list.sort((a, b) => a[0] - b[0]).slice(0, LAMPS).forEach(([, x, y, z, power, hue], i) => {
      lampAt[i].set(x, y, z, power);
      lampOf[i].set(hue === 0 ? 0.65 : 0, hue === 1 ? 0.65 : 0, hue === 2 ? 0.4 : 0, 0);
    });
  };

  // ---------------------------------------------------------------- the water
  /** The slope of the water at a place: long swell, small ripple near by, the ring of the kick and those of drops that fall. */
  const slopeAt = (p, dist) => {
    const near = sst(120, 5, dist);
    const w1 = kit.fbm(p.xz.mul(0.16).add(vec2(U.t.mul(0.1), U.t.mul(-0.16))), 2).yz;
    const w2 = kit.fbm(p.xz.mul(0.95).add(vec2(U.t.mul(-0.27), U.t.mul(0.2))), 2).yz;
    const v = p.xz.sub(U.cam.xz).toVar();
    const r = max(length(v), 1).toVar();
    const front = U.play.kick.x.mul(48).add(6);
    const gap = r.sub(front).div(front.mul(0.03).add(1.8)).toVar();
    const ring = v.div(r).mul(sin(gap.mul(2.2)).mul(exp(gap.mul(gap).negate())).mul(U.play.kick.y.mul(U.play.beat.w)).mul(exp(max(U.play.kick.x, 0).mul(-1.6))).mul(S.step(0, U.play.kick.x)).mul(0.13));
    // a drop falls from a leaf in one place in so many, again and again
    const cell = floor(p.xz.div(17)).toVar();
    const own = lat(cell.x.add(601), cell.y).toVar();
    const at = cell.add(0.5).add(vec2(own, fract(own.mul(17.3))).sub(0.5).mul(0.5)).mul(17);
    const beat = fract(U.t.mul(own.mul(0.13).add(0.16)).add(own.mul(9))).toVar();
    const w = p.xz.sub(at).toVar();
    const s = max(length(w), 0.05).toVar();
    const off = s.sub(beat.mul(9)).toVar();
    const drop = w.div(s).mul(sin(off.mul(5)).mul(exp(off.mul(off).mul(-1.4))).mul(pow(float(1).sub(beat), 2)).mul(0.3)).mul(near);
    return w1.mul(0.055).add(w2.mul(0.05).mul(near)).add(ring).add(drop);
  };
  /** The slope along the look at `q` on the water, near enough to break what is mirrored there into lines. */
  const roughly = (q) => {
    const a = sh.nd2(q.mul(0.2).add(vec2(U.t.mul(0.1), U.t.mul(-0.16)))).yz.mul(0.05);
    const b = sh.nd2(q.mul(1.05).add(vec2(U.t.mul(-0.27), U.t.mul(0.2)))).yz.mul(0.045);
    const v = q.sub(U.cam.xz).toVar();
    const r = max(length(v), 1).toVar();
    const front = U.play.kick.x.mul(48).add(6);
    const gap = r.sub(front).div(front.mul(0.03).add(1.8)).toVar();
    const ring = v.y.div(r).mul(sin(gap.mul(2.2))).mul(exp(gap.mul(gap).negate().sub(max(U.play.kick.x, 0).mul(1.6)))).mul(U.play.kick.y.mul(U.play.beat.w)).mul(S.step(0, U.play.kick.x)).mul(0.13);
    return a.x.add(b.x).add(a.y.add(b.y).add(ring).mul(1.6));
  };
  /** Duckweed: how much of the surface it covers, and its grain. */
  const weedAt = (p, dist) => {
    const wide = kit.fbm(p.xz.mul(vec2(0.052, 0.03)), 2).x;
    const side = sst(6, 26, abs(p.x.sub(kit.line(p.z))));
    const grain = kit.puff(p.xz.mul(4.3)).x.toVar();
    const edge = wide.add(side.mul(0.1)).add(grain.sub(0.5).mul(0.05));
    return vec2(sst(0.615, 0.635, edge), mix(float(0.6), sst(0.1, 0.75, grain), sst(38, 8, dist)));
  };
  /** What the water shows of its own at `q`: `rgb` its body, the weed and the sun's gleam, `a` how much of what is mirrored it hides. */
  const waterAt = (q, dist, vd, slope, shone) => {
    const n = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar();
    const flat = float(1).sub(max(dot(n, vd.negate()), 0)).toVar();
    const fres = pow(flat, 3.2).mul(0.86).add(0.09).toVar();
    // into it: brown depth, green where the day reaches, light that hangs in it toward the sun
    const bed = kit.fbm(q.xz.mul(0.11).add(slope.mul(2.5)), 2).x.toVar();
    const day = sh.env.zenC.add(sh.env.horC.mul(0.6)).add(sun.mul(0.3)).toVar();
    const body = mix(other.mul(0.05), sh.env.grassC.mul(0.55).add(kit.u.colA.mul(0.05)), bed).mul(day).mul(bed.mul(0.9).add(0.2)).mul(max(vd.y.negate(), 0).mul(0.7).add(0.3)).toVar();
    const r = S.reflect(vd, n).toVar();
    const gleam = sun.mul(pow(max(dot(normalize(vec3(r.x, abs(r.y), r.z)), sh.env.sunDir), 0), 220));
    const weed = weedAt(q, dist).toVar();
    const hides = float(1).sub(fres.mul(float(1).sub(weed.x.mul(0.94)))).toVar();
    const leaf = mix(sh.env.grassC.mul(1.5), kit.u.colB.mul(0.42), sst(0.45, 0.7, kit.fbm(q.xz.mul(0.06).add(5), 2).x)).mul(weed.y.mul(0.75).add(0.4)).mul(sh.nd2(q.xz.mul(0.9)).x.add(0.5));
    const top = leaf.mul(sun.mul(max(sh.env.sunDir.y, 0).mul(0.9).add(0.12)).add(sh.env.zenC.mul(0.7)).add(sh.env.ambC).add(shone.mul(1.6)));
    return vec4(mix(body.add(shone.mul(bed.mul(0.05).add(0.012))).mul(float(1).sub(fres)).add(gleam), top, weed.x.mul(0.94)).mul(A.day.mul(0.7).add(0.3)).div(hides), hides);
  };
  const half = Array.from(kit.spread(31, 0, 150, 1.7));
  const flatG = kit.grid(Float32Array.from([...half.slice(1).reverse().map((x) => -x), ...half]), kit.spread(72, -30, 380, 2));
  /** A level sheet `under` the water's surface. */
  const level0 = (name, under, transparent, order, colour) => {
    const p0 = vec3(U.cam.x.add(positionGeometry.x), level.sub(under), U.cam.z.sub(positionGeometry.y));
    const shone = under ? null : varying(bloomLight(p0), `${name}Shone`);
    return kit.mesh(flatG, kit.placed(name, p0, (...seen) => colour(...seen, shone), { transparent }), null, order);
  };
  // the sky in it, behind all that is mirrored, and over both the water itself
  const skyIn = level0('pondSky', UNDER, false, 3, (q, V, dist, vd, mist) => {
    const slope = slopeAt(q, dist).toVar();
    const r = S.reflect(vd, normalize(vec3(slope.x.negate(), 1, slope.y.negate()))).toVar();
    return finish(sh.skyBase(normalize(vec3(r.x, abs(r.y).add(0.03), r.z))).mul(A.day.mul(0.7).add(0.3)), q, V, dist, mist);
  });
  const water = level0('pond', 0, true, 4, (q, V, dist, vd, mist, shone) => {
    const own = waterAt(q, dist, vd, slopeAt(q, dist).toVar(), shone).toVar();
    return kit.finish(own.xyz, q, V, dist, mist, own.w);
  });

  /** What `place()` puts there under the material `name`, and the same upside down in the water. `near(at, vd, dist)` its colour, `seen(at, up)`
   * its colour as the water mirrors it, `up` the way the mirrored look goes. */
  const twice = (name, place, near, seen, side = T.DoubleSide) => {
    const m = kit.placed(name, place(), (at, V, dist, vd, mist) => finish(near(at, vd, dist), at, V, dist, mist), { side });
    const w = kit.material(`${name}-water`, { side });
    const r0 = place().toVar();
    const high = max(r0.y.sub(level), 0).toVar();
    // the swell bends the picture as a whole, its ripple breaks it up below
    const sway = sh.nd2(vec2(r0.x.mul(0.05).add(high.mul(0.16)), r0.z.mul(0.03).add(U.t.mul(0.35)))).x.sub(0.5).mul(high.mul(0.05).min(1.6));
    const real = vec3(r0.x.add(sway), high, r0.z).toVar();
    const rat = varying(real, `${name}RAt`);
    const cy = max(cameraPosition.y.sub(level), 0.3);
    const turned = vec3(real.x, level.sub(high), real.z);
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(turned, 1))).toVar();
    // its place on the screen is the turned plant's, its depth close under the surface (so no bed hides it), the nearer plants over the others
    const sunk = float(UNDER * 0.92).sub(exp(length(real.xz.sub(cameraPosition.xz)).mul(-0.012)).mul(UNDER * 0.8));
    const share = cy.add(sunk).div(cy.add(real.y)).min(1).toVar();
    const on3 = cameraPosition.add(turned.sub(cameraPosition).mul(share));
    const on = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(on3, 1)));
    w.vertexNode = vec4(clip.xy, on.z.div(share), clip.w);
    const rMist = kit.mistOf(on3, `${name}R`);
    w.colorNode = Fn(() => {
      const down = vec3(rat.x, level.sub(rat.y), rat.z).sub(cameraPosition).toVar();
      const far = length(down).toVar();
      const q = cameraPosition.xz.add(down.xz.mul(cy.div(cy.add(rat.y)))).toVar();
      const slope = roughly(q);
      S.Discard(slope.mul(rat.y.mul(0.22).add(3)).greaterThan(0.34));
      const up = normalize(vec3(down.x, down.y.negate(), down.z)).toVar();
      return finish(seen(vec3(rat.x, rat.y.add(level), rat.z), up).mul(A.day.mul(0.3).add(0.7)), cameraPosition.add(up.mul(far)), up.mul(far), far, rMist);
    })();
    return [m, w];
  };

  // ---------------------------------------------------------------- the leaves
  const leaf = attribute('aLeaf', 'vec4');
  const g0 = leaf.x.add(floor(U.cam.z.div(LOTUS.slot))).toVar();
  const rank = leaf.z;
  const id = g0.mul(8).add(rank.mul(2)).add(leaf.y.mul(0.5)).add(0.5).add(40009).toVar();
  const own = (k) => lat(id, float(700 + k));
  const pick = (key, i) => select(rank.lessThan(0.5), float(RANKS[0][key][i]), select(rank.lessThan(1.5), float(RANKS[1][key][i]), select(rank.lessThan(2.5), float(RANKS[2][key][i]), float(RANKS[3][key][i]))));
  const span = (key, k) => mix(pick(key, 0), pick(key, 1), k);
  const lz = g0.add(0.5).add(own(1).sub(0.5).mul(0.8)).add(rank.mul(0.37)).add(leaf.y.mul(0.2)).mul(LOTUS.slot).toVar();
  const ld = leaf.y.mul(span('out', own(2))).toVar();
  const lg = grow(['pond'], own(3), lz).mul(S.step(own(12), P.many)).toVar();
  const lH = span('high', own(4)).mul(live.grown.mul(P.tall)).max(pick('high', 0)).mul(sst(0, 0.75, lg).mul(lg.max(1))).toVar();
  const lR = span('wide', own(5)).mul(P.wide).mul(sst(0.4, 1, lg)).add(0.02).toVar();
  const turn = own(6).mul(TAU).toVar();
  const cup = own(7).mul(0.42).sub(0.1).toVar();
  const push = wind(ld, lz, float(1)).toVar();
  const leanIn = fold(ld, lH, lR).toVar();
  /** The sheet at `u` round it and `v` along it: up the stem, then out over the shield. */
  const sheet = Fn(([u, v]) => {
    const w = u.mul(TAU).toVar();
    const rho = pow(saturate(v.sub(STEM).div(1 - STEM)), 0.8).toVar();
    const s = saturate(v.div(STEM)).toVar();
    const blade = S.step(STEM, v).toVar();
    const thick = lR.mul(0.02).add(0.2).mul(sst(0, 0.3, lg));
    const wave = sin(w.mul(2).add(turn)).mul(0.1).add(sin(w.mul(3).add(turn.mul(2.7))).mul(0.075)).add(sin(w.mul(7).add(turn.mul(5))).mul(0.028)).mul(rho.mul(rho));
    const r = select(v.lessThan(STEM), thick, rho.mul(lR).mul(sin(w.mul(4).add(turn)).mul(0.03).add(sin(w.mul(9).add(turn)).mul(0.012)).add(1)).add(thick.mul(float(1).sub(rho)))).toVar();
    const x = cos(w).mul(r).toVar();
    const zz = sin(w).mul(r).toVar();
    // a shallow bowl, its ribs a little raised, one side hanging
    const bowl = pow(rho, 1.7).mul(cup).add(wave).sub(exp(rho.mul(-9)).mul(0.05)).add(cos(w.mul(RIBS)).mul(rho).mul(float(1).sub(rho)).mul(0.012));
    const hang = max(cos(w.sub(turn)), 0).mul(rho.mul(rho)).mul(-0.24);
    const y = lH.mul(s).add(lR.mul(bowl.add(hang)).mul(blade)).toVar();
    y.addAssign(x.mul(own(8).sub(0.5).mul(0.42).add(leaf.y.mul(leanIn).div(lH.add(6)).mul(0.8)).add(push.mul(0.5))).add(zz.mul(own(9).sub(0.5).mul(0.42))).mul(blade));
    const bow = s.mul(s).toVar();
    return vec3(
      kit.line(lz).add(ld).add(x).add(cos(turn).mul(bow).mul(lH).mul(0.1)).add(push.mul(bow).mul(lH).mul(0.3)).sub(leaf.y.mul(leanIn).mul(bow)),
      level.sub(0.4).add(y),
      lz.add(zz).add(sin(turn).mul(bow).mul(lH).mul(0.1)).add(push.mul(bow).mul(lH).mul(0.16)),
    );
  });
  const u = positionGeometry.x;
  const v = positionGeometry.y;
  const lN = varying(Fn(() => {
    const e = select(v.lessThan(STEM), min(v.add(0.02), STEM - 0.001), min(v.add(0.03), 1));
    const f = select(v.lessThan(STEM), max(v.sub(0.02), 0), max(v.sub(0.03), STEM + 0.002));
    return normalize(S.cross(sheet(u, e).sub(sheet(u, f)), sheet(u.add(0.012), v).sub(sheet(u.sub(0.012), v))));
  })(), 'lotusN');
  const lShone = varying(bloomLight(sheet(u, v)), 'lotusShone');
  const rhoV = pow(saturate(v.sub(STEM).div(1 - STEM)), 0.8);
  const lQ = varying(vec4(cos(u.mul(TAU)).mul(rhoV), sin(u.mul(TAU)).mul(rhoV), v, own(10)), 'lotusQ');
  const lS = varying(vec4(lR, own(11), saturate(v.div(STEM)), u), 'lotusS');
  /** The green of a leaf: the sky's meadow, the set's colours in some, brown and torn at the rim late in the year. */
  const leafHue = (o) => select(o.lessThan(0.5), sh.env.grassC.mul(1.5).add(kit.u.colA.mul(0.05)), select(o.lessThan(0.78), other.mul(0.17), kit.u.colB.mul(0.34).add(sh.env.grassC.mul(0.3))));
  /** The water's light on what hangs over it. */
  const dance = (at) => { const c = kit.fbm(at.xz.mul(0.32).add(at.y.mul(0.1)).add(vec2(U.t.mul(0.24), U.t.mul(-0.17))), 2).x; return pow(max(float(1).sub(abs(c.sub(0.5)).mul(9)), 0), 2.5); };
  const leafLook = (at, vd, near) => {
    const o = floor(lQ.w.mul(4096).add(0.5)).div(4096).toVar();
    const rho = length(lQ.xy).toVar();
    const blade = S.step(STEM + 0.004, lQ.z);
    const n0 = normalize(lN).toVar();
    n0.assign(n0.mul(select(dot(n0, vd).greaterThan(0), float(-1), float(1))));
    const ang = S.atan(lQ.y, lQ.x).div(TAU).toVar();
    // ribs that run out from the middle and fork, small veins between them
    const f1 = abs(fract(ang.mul(RIBS)).sub(0.5)).mul(2).toVar();
    const fork = abs(f1.sub(sst(0.35, 1, rho).mul(0.62))).toVar();
    const wide = float(0.055).div(max(rho, 0.07)).toVar();
    const rib = max(sst(wide.mul(1.5), wide.mul(0.3), f1).mul(sst(0.55, 0.35, rho)), sst(wide.mul(1.1), wide.mul(0.2), fork).mul(sst(0.3, 0.45, rho))).toVar();
    const small = near ? kit.puff(vec2(ang.mul(76), rho.mul(11)).add(o.mul(20))).x.toVar() : float(0.6);
    const mottled = (near ? kit.fbm(lQ.xy.mul(2.3).add(o.mul(40)), 3) : sh.nd2(lQ.xy.mul(2.3).add(o.mul(40)))).x.toVar();
    const worn = sst(0.72, 1.02, rho.add(mottled.sub(0.5).mul(0.7)).add(float(P.dry).mul(0.22)).sub(0.1)).toVar();
    const hue = mix(leafHue(o), mix(kit.u.colB, kit.u.colAccent, o).mul(0.3).add(vec3(0.05, 0.025, 0)), worn.mul(0.85)).toVar();
    const under = sst(0.1, -0.1, n0.y).toVar();
    // the day through it: from below a leaf is a window, its ribs dark in it, brighter where no other lies over it
    const through = sun.mul(max(sh.env.sunDir.y, 0).mul(1.5).add(pow(max(dot(vd, sh.env.sunDir), 0), 3).mul(1.6)).add(0.1)).add(sh.env.zenC.mul(0.8)).add(sh.env.horC.mul(0.35)).toVar();
    const pane = hue.mul(hue.mul(1.4).add(0.55)).mul(through).mul(under).mul(float(1).sub(rib.mul(0.72))).mul(sst(0.2, 1, small).mul(0.45).add(0.7)).mul(mottled.mul(0.9).add(0.55)).mul(2.6);
    const wet = (near ? dance(at) : float(0.12)).mul(under).mul(exp(at.y.sub(level).mul(-0.03)));
    const glint = other.mul(0.35).add(sun.mul(0.5)).mul(wet).mul(hue.mul(0.9).add(0.06));
    const alb = mix(hue.mul(0.9).add(rib.mul(0.07)), sh.env.grassC.mul(0.9).add(0.02), float(1).sub(blade)).mul(mottled.mul(0.6).add(0.65)).toVar();
    return {
      n: n0, alb, thru: pane.mul(blade).mul(A.day).add(glint).add(alb.add(0.02).mul(lShone).mul(rib.mul(0.5).add(1))), rib, small, blade, rho, ang,
    };
  };
  const [lm, lw] = twice('lotus', () => sheet(u, v), (at, vd, dist) => {
    const k = leafLook(at, vd, true);
    const near = sst(60, 8, dist);
    const across = normalize(vec3(sin(lS.w.mul(TAU)).negate(), 0.001, cos(lS.w.mul(TAU))));
    const n = normalize(k.n.add(across.mul(k.rib.mul(k.ang.mul(RIBS * TAU).sin()).mul(0.35).add(k.small.sub(0.5).mul(0.16).mul(near)))));
    return kit.light({
      p: at, n, vd, alb: k.alb, rough: mix(float(0.7), float(0.36), k.blade), gloss: k.blade.mul(0.55), thru: k.thru, ao: float(0.9),
    }).add(kit.u.colAccent.mul(k.rib).mul(k.blade).mul(U.bass.mul(0.35).add(A.glow.sub(1).max(0).mul(0.5))).mul(exp(k.rho.mul(-2))));
  }, (at, up) => { const k = leafLook(at, up, false); return k.alb.mul(sh.env.ambC.add(sh.env.horC.mul(0.4))).add(k.thru); });

  const list = [];
  for (let g = LOTUS.behind; g >= -LOTUS.ahead; g--) for (let r = 0; r < RANKS.length; r++) for (const s of [-1, 1]) list.push([g, s, r, 0]);
  const shields = (n, along, mat, order, list) => {
    const shield = kit.grid(kit.spread(n, 0, 1), Float32Array.from(along));
    const lt = kit.table(shield, 'aLeaf', list.length);
    list.forEach((row, i) => lt.array.set(row, i * 4));
    return kit.mesh(shield, mat, list.length, order);
  };
  const leaves = [shields(77, [0, 0.06, 0.13, 0.19, STEM - 0.001, STEM + 0.005, 0.3, 0.38, 0.48, 0.58, 0.68, 0.78, 0.87, 0.94, 1], lm, 0, list), shields(39, [0, 0.13, STEM - 0.001, STEM + 0.005, 0.34, 0.5, 0.68, 0.86, 1], lw, 1, list.filter(([g, , r]) => r !== 2 && g > -8))];

  // ---------------------------------------------------------------- the flowers
  const fi = float(S.instanceIndex);
  const fn = floor(U.cam.z.div(FAR)).add(1).sub(floor(fi.div(2))).toVar();
  const fs = select(S.mod(fi, 2).lessThan(0.5), float(-1), float(1)).toVar();
  const fid = fn.mul(2).add(fs.mul(0.5)).add(0.5).add(50021).toVar();
  const fown = (k) => lat(fid, float(800 + k));
  const fz = fn.add(fown(1)).mul(FAR).toVar();
  const fg = grow(['pond'], fown(2), fz).toVar();
  const fR = fown(3).mul(2.4).add(4.2).mul(sst(0.45, 1, fg)).add(0.01).toVar();
  const fd = fs.mul(fown(4).mul(17).add(15.5)).toVar();
  const fH = fown(5).mul(9).add(8).mul(sst(0, 0.75, fg)).toVar();
  const fpush = wind(fd, fz, float(0.8)).toVar();
  const open = fown(6).mul(0.5).add(0.5).mul(live.bloom.mul(0.75).add(0.35)).add(U.swing.mul(0.12)).toVar();
  const crown = vec3(kit.line(fz).add(fd).add(fpush.mul(fH).mul(0.6)), level.add(fH), fz.add(fown(7).sub(0.5).mul(4)).add(fpush.mul(fH).mul(0.4)));
  /** A petal's place: `q` across it, `t` out along it, `n` which (three rings of eight). */
  const petal = Fn(([q, t, n]) => {
    const ring = floor(n.div(PETALS / 3)).toVar();
    const a = n.mul(3).div(PETALS).add(ring.mul(0.37)).mul(TAU).add(fown(8).mul(6)).toVar();
    // the outer ring lies flat when the flower is open, the inner one stays a cup
    const tilt = mix(float(1.36), ring.mul(0.42).add(0.02).add(kit.lib.h11(n.add(fown(9).mul(50))).mul(0.16)), open).toVar();
    const curl = t.mul(t).mul(mix(float(0.75), float(0.3), open)).toVar();
    const e = tilt.add(curl).toVar();
    const len = fR.mul(float(1).sub(ring.mul(0.13))).toVar();
    const out = cos(e).mul(t).mul(len).add(fR.mul(0.1)).toVar();
    const up = sin(e).mul(t).mul(len).toVar();
    const wide = pow(max(sin(pow(max(t.mul(0.96).add(0.02), 0), 0.72).mul(Math.PI)), 0), 0.8).mul(len).mul(0.27).toVar();
    // a spoon: its edges stand up
    const dish = q.mul(q).mul(wide).mul(0.55);
    const o2 = out.sub(sin(e).mul(dish));
    const y = up.add(cos(e).mul(dish));
    const side = q.mul(wide);
    return crown.add(vec3(cos(a).mul(o2).sub(sin(a).mul(side)), y, sin(a).mul(o2).add(cos(a).mul(side))));
  });
  const pn = positionGeometry.z;
  const pN = varying(Fn(() => {
    const t1 = min(v.add(0.06), 1);
    return normalize(S.cross(petal(u, t1, pn).sub(petal(u, t1.sub(0.12), pn)), petal(min(u.add(0.3), 1), v, pn).sub(petal(max(u.sub(0.3), -1), v, pn))));
  })(), 'petalN');
  const pQ = varying(vec4(u, v, fown(10), pn), 'petalQ');
  const petalLook = (at, vd) => {
    const n = normalize(pN).toVar();
    n.assign(n.mul(select(dot(n, vd).greaterThan(0), float(-1), float(1))));
    const o = floor(pQ.z.mul(4096).add(0.5)).div(4096).toVar();
    const tip = select(o.lessThan(0.45), kit.u.colAccent, select(o.lessThan(0.75), kit.u.colB, other.mul(0.6))).toVar();
    const veins = kit.fbm(vec2(pQ.x.mul(9).div(pQ.y.add(0.35)), pQ.y.mul(1.4)).add(pQ.w.mul(7)), 2).x.toVar();
    const hue = mix(vec3(0.92, 0.86, 0.78), tip, sst(0.1, 0.95, pQ.y).mul(0.75).add(0.2)).mul(veins.mul(0.5).add(0.72)).toVar();
    const lamp = mix(tip, vec3(1, 0.8, 0.5), 0.35).mul(exp(pQ.y.mul(-2.6)).mul(1.5).add(0.12)).mul(U.bass.mul(0.7).add(0.75)).mul(A.glow).toVar();
    const back = hue.mul(sun).mul(pow(max(dot(vd, sh.env.sunDir), 0), 2).mul(0.9).add(max(dot(n, sh.env.sunDir).negate(), 0).mul(0.8)).add(0.1)).add(hue.mul(sh.env.zenC.add(sh.env.horC)).mul(0.28));
    return { n, alb: hue.mul(0.8), thru: back.mul(A.day).add(lamp.mul(hue)) };
  };
  const petals = (() => {
    const one = kit.grid(kit.spread(5, -1, 1), Float32Array.from([0, 0.1, 0.25, 0.42, 0.6, 0.76, 0.89, 1]));
    const src = one.getAttribute('position').array;
    const idx = one.getIndex().array;
    const pos = new Float32Array(src.length * PETALS);
    const index = new Uint32Array(idx.length * PETALS);
    for (let k = 0; k < PETALS; k++) {
      for (let i = 0; i < src.length; i += 3) pos.set([src[i], src[i + 1], k], k * src.length + i);
      for (let i = 0; i < idx.length; i++) index[k * idx.length + i] = idx[i] + (k * src.length) / 3;
    }
    return geometryOf(T, { position: pos }, index);
  })();
  const [fm, fw] = twice('petals', () => petal(u, v, pn), (at, vd) => {
    const k = petalLook(at, vd);
    return kit.light({ p: at, n: k.n, vd, alb: k.alb, rough: float(0.5), gloss: float(0.2), thru: k.thru });
  }, (at, up) => { const k = petalLook(at, up); return k.alb.mul(sh.env.ambC.add(sh.env.horC.mul(0.4))).add(k.thru); });
  // the stems and, in the middle of the flower, the seed cup in its crown of threads
  const tube = Fn(([a, s]) => {
    const top = s.greaterThan(1.001);
    const r = select(top, mix(fR.mul(0.035).add(0.12), fR.mul(0.22), sst(1, 1.5, s)), fR.mul(0.035).add(0.12)).mul(sst(0, 0.3, fg)).mul(S.step(s, 1.99));
    const y = select(top, s.sub(1).min(0.98).mul(fR).mul(0.36).sub(fR.mul(0.03)).add(level).add(fH), level.sub(0.5).add(fH.add(0.5).mul(s)));
    const bow = min(s, 1).mul(min(s, 1));
    return vec3(kit.line(fz).add(fd).add(fpush.mul(fH).mul(0.6).mul(bow)).add(cos(a.mul(TAU)).mul(r)), y, fz.add(fown(7).sub(0.5).mul(4)).add(fpush.mul(fH).mul(0.4).mul(bow)).add(sin(a.mul(TAU)).mul(r)));
  });
  const tQ = varying(vec3(cos(u.mul(TAU)), v, sin(u.mul(TAU))), 'flowerQ');
  const tubeLook = (at) => {
    const cupK = sst(1.2, 1.6, tQ.y);
    const pits = S.step(1.97, tQ.y);
    const alb = mix(sh.env.grassC.mul(0.9).add(0.02), mix(vec3(0.8, 0.62, 0.2), kit.u.colB, 0.3), cupK).mul(float(1).sub(pits.mul(0.4)));
    const n = normalize(vec3(tQ.x, cupK.mul(0.5).add(0.05), tQ.z));
    return { n, alb, thru: alb.mul(cupK).mul(0.9).mul(A.glow).add(alb.mul(sh.env.zenC).mul(0.2)), at };
  };
  const [tm, tw] = twice('flower', () => tube(u, v), (at, vd) => { const k = tubeLook(at); return kit.light({ p: at, n: k.n, vd, alb: k.alb, thru: k.thru }); }, (at) => { const k = tubeLook(at); return k.alb.mul(sh.env.ambC.add(sh.env.horC.mul(0.4))).add(k.thru); });
  const tubeG = kit.grid(kit.spread(9, 0, 1), Float32Array.from([0, 0.25, 0.5, 0.75, 1, 1.0015, 1.2, 1.4, 1.7, 1.98, 2]));
  const flowers = [kit.mesh(petals, fm, FLOWERS), kit.mesh(tubeG, tm, FLOWERS), kit.mesh(petals, fw, FLOWERS, 1), kit.mesh(tubeG, tw, FLOWERS, 1)];

  // ---------------------------------------------------------------- pads on the water
  const PADS = 110;
  const PSPAN = 190;
  const pi = float(S.instanceIndex);
  const pown = (k) => kit.lib.h11(pi.mul(1.93).add(k * 11.7 + 2.3));
  const pz = floor(U.cam.z.add(16).sub(pown(1).mul(PSPAN)).div(PSPAN)).mul(PSPAN).add(pown(1).mul(PSPAN)).toVar();
  const pdd = pown(2).sub(0.5).mul(2).toVar();
  const pd = pdd.mul(abs(pdd).mul(0.5).add(0.5)).mul(60).toVar();
  const pR = pown(3).mul(pown(3)).mul(4.4).add(1.1).mul(P.wide).mul(sst(5, 14, abs(pd)).mul(0.5).add(0.5)).mul(grow(['pond'], pown(4), pz)).toVar();
  const padTurn = pown(5).mul(TAU).toVar();
  const padAt = Fn(([a, r]) => {
    // a notch to its middle, and the rims of the great ones stand up
    const w = a.mul(TAU - 0.34).add(padTurn).add(sin(U.t.mul(0.2).add(pi)).mul(0.12)).toVar();
    const rim = sst(3.2, 4.6, pR).mul(sst(0.93, 1, r)).mul(pR).mul(0.13);
    const x = cos(w).mul(r.min(0.97)).mul(pR).toVar();
    const z = sin(w).mul(r.min(0.97)).mul(pR).toVar();
    const swell = sh.nd2(vec2(kit.line(pz).add(pd).add(x).mul(0.16).add(U.t.mul(0.1)), pz.add(z).mul(0.16).sub(U.t.mul(0.16)))).x.mul(0.22);
    return vec3(kit.line(pz).add(pd).add(x), level.add(swell).add(0.05).add(rim).add(sin(w.mul(5)).mul(r).mul(0.03)), pz.add(z));
  });
  const padP = padAt(u, v);
  const padV = varying(padP, 'padAt');
  const padQ = varying(vec4(u, v, pown(6), pR), 'padQ');
  const padMist = kit.mistOf(padP, 'pad');
  const padShone = varying(bloomLight(padP), 'padShone');
  const padM = kit.material('pads');
  padM.positionNode = padP;
  padM.colorNode = Fn(() => {
    const V = padV.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const o = floor(padQ.z.mul(4096).add(0.5)).div(4096).toVar();
    const f = abs(fract(padQ.x.mul(17)).sub(0.5)).mul(2).toVar();
    const rib = sst(0.3, 0.05, f.mul(padQ.y.add(0.1))).mul(sst(1, 0.7, padQ.y)).toVar();
    const mottled = kit.fbm(padV.xz.mul(0.8).add(o.mul(30)), 3).toVar();
    const rim = sst(0.9, 0.97, padQ.y).toVar();
    const hue = mix(leafHue(o), mix(kit.u.colB, kit.u.colAccent, o).mul(0.3), rim.mul(0.75).add(sst(0.55, 0.75, mottled.x).mul(P.dry).mul(0.6)));
    const n = normalize(vec3(mottled.y.mul(-0.14), 1, mottled.z.mul(-0.14)));
    return finish(kit.light({
      p: padV, n, vd, alb: hue.mul(mottled.x.mul(0.7).add(0.55)).add(rib.mul(0.05)), rough: float(0.32), gloss: float(0.6), emit: hue.add(0.02).mul(padShone), thru: hue.mul(sun).mul(pow(max(dot(vd, sh.env.sunDir), 0), 3)).mul(rim.mul(0.5)),
    }), padV, V, dist, padMist);
  })();
  const pads = kit.mesh(kit.grid(kit.spread(33, 0, 1), Float32Array.from([0, 0.35, 0.7, 0.92, 0.975, 1])), padM, PADS, 0);

  // ---------------------------------------------------------------- reeds on the banks, some with a brown head
  const REEDS = 620;
  const RSPAN = 300;
  const ri = float(S.instanceIndex);
  const rown = (k) => kit.lib.h11(ri.mul(2.71).add(k * 9.7 + 4.1));
  const clump = floor(ri.div(9));
  const cown = (k) => kit.lib.h11(clump.mul(3.17).add(k * 7.9 + 1.3));
  const rz0 = floor(U.cam.z.add(20).sub(cown(1).mul(RSPAN)).div(RSPAN)).mul(RSPAN).add(cown(1).mul(RSPAN)).toVar();
  const rz = rz0.add(rown(1).sub(0.5).mul(9)).toVar();
  const rd = select(cown(2).lessThan(0.5), float(-1), float(1)).mul(cown(3).mul(cown(3)).mul(52).add(38)).add(rown(2).sub(0.5).mul(11)).toVar();
  const rg = grow(['pond'], cown(4), rz).toVar();
  const isTail = S.step(rown(3), 0.13).toVar();
  const rH = rown(4).mul(15).add(17).mul(isTail.mul(0.25).add(1)).mul(live.grown.mul(P.tall)).mul(rg).toVar();
  const reed = Fn(([q, t]) => {
    const head = sst(0.8, 0.81, t).mul(sst(0.965, 0.955, t)).mul(isTail).toVar();
    const wide = mix(rown(5).mul(0.35).add(0.35).mul(pow(float(1).sub(t), 0.6)), head.mul(0.75).add(0.12), isTail).mul(sst(0, 0.4, rg));
    const w = rown(6).mul(TAU).toVar();
    const bend = t.mul(t).mul(rown(7).mul(0.3).add(0.05)).mul(float(1).sub(isTail.mul(0.8))).mul(rH).toVar();
    const p = wind(rd, rz, t).mul(rH).mul(t.mul(t)).mul(0.7).toVar();
    // a tail is round: it always shows its breadth
    const facing = mix(vec3(cos(w.add(1.2)), 0, sin(w.add(1.2))), U.camR, isTail);
    return vec3(kit.line(rz).add(rd).add(cos(w).mul(bend)).add(p), max(field.G(rd, rz), level).sub(0.5).add(rH.mul(t)).sub(bend.mul(t).mul(0.35)), rz.add(sin(w).mul(bend)).add(p.mul(0.6))).add(facing.mul(q).mul(wide));
  });
  const rQ = varying(vec4(u, v, isTail, rown(8)), 'reedQ');
  const reedLook = (vd) => {
    const head = sst(0.8, 0.81, rQ.y).mul(sst(0.965, 0.955, rQ.y)).mul(S.step(0.5, rQ.z));
    const lines = kit.fbm(vec2(rQ.x.mul(3).add(rQ.w.mul(60)), rQ.y.mul(4)), 2).x;
    const green = mix(sh.env.grassC.mul(1.5), mix(kit.u.colB, other, 0.4).mul(0.3).add(vec3(0.05, 0.03, 0)), sst(0.5, 1, rQ.y.add(rQ.w.mul(0.5)).add(P.dry * 0.3 - 0.2)));
    const alb = mix(green, vec3(0.16, 0.085, 0.045), head).mul(lines.mul(0.8).add(0.5)).mul(sst(0, 0.5, rQ.y).mul(0.7).add(0.3)).toVar();
    const n = normalize(U.camR.mul(rQ.x.mul(0.8)).sub(vec3(vd.x, 0, vd.z)));
    return { n, alb, thru: alb.mul(sun).mul(pow(max(dot(vd, sh.env.sunDir), 0), 2).mul(1.3).add(0.15)).mul(float(1).sub(head)).mul(A.day) };
  };
  const [rm, rw] = twice('reeds', () => reed(u, v), (at, vd) => { const k = reedLook(vd); return kit.light({ p: at, n: k.n, vd, alb: k.alb, rough: float(0.7), thru: k.thru }); }, (at, up) => { const k = reedLook(up); return k.alb.mul(sh.env.ambC.add(sh.env.horC.mul(0.6))).add(k.thru); });
  const reedG = kit.grid(Float32Array.from([-1, 0, 1]), Float32Array.from([0, 0.15, 0.32, 0.5, 0.67, 0.8, 0.81, 0.9, 0.955, 0.965, 1]));
  const reeds = [kit.mesh(reedG, rm, REEDS), kit.mesh(reedG, rw, REEDS, 1)];

  return { update: (frame, s) => light(s), objects: of(['pond'], skyIn, water, ...leaves, ...flowers, pads, ...reeds) };
}
