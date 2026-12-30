/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The giant garden in winter (./garden.js): dry umbels stand in the snow, every ray of them grown over with hoarfrost, flat ones, cups, whole globes
// and some with frozen berries; between their stems hang spiders' webs, their threads strung with beads of ice.
//
// A plant is one sheet of parts: every corner knows how far up the stem, along its ray and along its small ray it lies (`aWay`), which ray that is
// (`aRay`) and how it stands off it (`position`).

import { formsOf, stayOf, wayAt } from './garden-plan.js';
import { unitOf } from './kit.js';
import { hash2 } from './noise.js';
import { createSnow, held } from './shades.js';
import { geometryOf } from '../shapes.js';

const TAU = Math.PI * 2;
const GOLD = Math.PI * (3 - Math.sqrt(5));
/** One in so many units of the way in each rank and on each side; the groups ahead and behind, and how many are drawn fine. */
export const STAND = Object.freeze({ slot: 19, ahead: 11, behind: 2, fine: 4 });
const RANKS = Object.freeze([
  Object.freeze({ out: [15, 23], high: [26, 37], wide: [8, 13] }),
  Object.freeze({ out: [31, 46], high: [27, 45], wide: [9, 15] }),
  Object.freeze({ out: [52, 84], high: [30, 56], wide: [10, 17] }),
  Object.freeze({ out: [13.5, 30], high: [7, 16], wide: [2.6, 4.6] }),
  // (small ones beside the way: the flight goes over them)
  Object.freeze({ out: [3.4, 9.4], high: [0.9, 1.9], wide: [0.55, 1] }),
]);
/** The stems whose shadows and drifts lie on the snow: so many, the nearest. */
const FEET = 10;
/** How many of them, the nearest, are seen upside down in the ice. */
const SEEN = 5;
/** A web: the threads from its middle, the rounds of its spiral. */
export const WEB = Object.freeze({ spokes: 17, rounds: 12, slot: 27, count: 14, beads: 170 });

/** The parts of a plant: `rays` rays, `twigs` small rays on each, `needles` whether frost stands off it in needles. */
function partsOf(T, { rays, twigs, needles, round }) {
  const [pos, way, ray, index] = [[], [], [], []];
  const put = (p, w, r) => { pos.push(...p); way.push(...w); ray.push(...r); return pos.length / 3 - 1; };
  const tube = (n, along, at) => {
    const first = pos.length / 3;
    along.forEach((t) => { for (let i = 0; i <= n; i++) at(Math.cos((i / n) * TAU), Math.sin((i / n) * TAU), t); });
    for (let j = 0; j < along.length - 1; j++) for (let i = 0; i < n; i++) { const a = first + j * (n + 1) + i; index.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
  };
  // `aWay`: up the stem, along the ray, along the twig, what it is (0 stem, 1 ray, 2 twig, 3 seed, 4 needle)
  const STEMS = round ? [0, 0.1, 0.22, 0.35, 0.48, 0.6, 0.72, 0.84, 0.93, 1] : [0, 0.3, 0.6, 1];
  tube(round ? 7 : 4, STEMS, (x, z, t) => put([x, 0, z], [t, 0, 0, 0], [0, 0, 0, 0]));
  const spike = (w, r, a, len, wide) => {
    const up = [Math.cos(a), 0.35, Math.sin(a)];
    const i = put([-Math.sin(a) * wide, 0, Math.cos(a) * wide], [...w, 4], r);
    put([Math.sin(a) * wide, 0, -Math.cos(a) * wide], [...w, 4], r);
    put(up.map((v) => v * len), [...w, 4], r);
    index.push(i, i + 1, i + 2);
  };
  if (needles) for (let k = 0; k < 150; k++) spike([0.04 + (0.95 * k) / 150, 0, 0], [0, 0, 0, 0], 0.9 + 1.5 * Math.sin(k * 12.9), 0.55 + 0.45 * Math.sin(k * 7.3), 0.11);
  for (let i = 0; i < rays; i++) {
    // the rays spread like seeds in a sunflower: `r` 0 at the middle to 1 at the rim
    const r = Math.sqrt((i + 0.6) / rays);
    const a = i * GOLD;
    tube(round ? 4 : 3, round ? [0, 0.3, 0.6, 1] : [0, 1], (x, z, t) => put([x, 0, z], [1, t, 0, 1], [a, r, 0, 0]));
    if (needles) for (let k = 0; k < 11; k++) spike([1, 0.15 + (0.85 * k) / 11, 0], [a, r, 0, 0], 0.9 + 1.7 * Math.sin(k * 5.1 + i), 0.5 + 0.3 * Math.sin(k * 3.7 + i), 0.07);
    for (let j = 0; j < twigs; j++) {
      const b = j * GOLD + i;
      const q = Math.sqrt((j + 0.4) / twigs);
      if (round) tube(3, [0, 1], (x, z, t) => put([x, 0, z], [1, 1, t, 2], [a, r, b, q]));
      const first = pos.length / 3;
      const rows = round ? [[0, 1], [0.8, 0.45], [0.86, -0.4], [0, -1]] : [[0, 1], [0.9, 0], [0, -1]];
      const n = round ? 6 : 4;
      rows.forEach(([w, y]) => { for (let c = 0; c <= n; c++) put([w * Math.cos((c / n) * TAU), y, w * Math.sin((c / n) * TAU)], [1, 1, 1, 3], [a, r, b, q]); });
      for (let l = 0; l < rows.length - 1; l++) for (let c = 0; c < n; c++) { const o = first + l * (n + 1) + c; index.push(o, o + 1, o + n + 1, o + 1, o + n + 2, o + n + 1); }
    }
  }
  return geometryOf(T, { position: pos, aWay: [way, 4], aRay: [ray, 4] }, index);
}

export function winterOf(kit, P, field) {
  const {
    S, T, U, sh, sst,
  } = kit;
  const {
    Fn, float, vec2, vec3, vec4, attribute, positionGeometry, varying, mix, max, min, sin, cos, pow, exp, dot, length, floor, abs, fract, select, cameraPosition, saturate,
  } = S;
  const normalize = unitOf(S);
  const {
    lat, G, snowBed, wind, grow, fold, other, A, live, finish, of,
  } = field;
  const sun = sh.env.sunC.mul(sh.env.sunI);
  const day = sh.env.zenC.add(sh.env.horC.mul(0.7));
  /** A pale thing in the frost: less of the light's own colour, so that white is white. */
  const pale = (c, k) => mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))), k);

  const LUMA = vec3(0.2126, 0.7152, 0.0722);
  /** The snow's colours: the sun's where it falls, the set's furthest from that in the shade (./shades.js). */
  const tones = createSnow(kit, () => sh.env.sunC.value, () => [kit.u.colAccent.value, kit.u.colA.value, kit.u.colB.value, sh.env.zenC.value]);
  /** What is snow or frost by the share `snow` takes the snow's colours, `lit` how much of the sun is on it, no brighter than it keeps them; `dim` is what it is
   * dimmed by after this. */
  const dye = (col, snow, lit, dim = float(1)) => {
    const own = tones.ramp(lit).mul(dot(col, LUMA).mul(8).add(0.05));
    col.assign(mix(col, held(S, own, dim.mul(1.75)).mul(sst(0, 0.8, lit).mul(0.46).add(0.56)), snow.mul(0.95)));
  };

  const at0 = attribute('aStand', 'vec4');
  const n0 = at0.x.add(floor(U.cam.z.div(STAND.slot))).toVar();
  const rank = at0.z;
  const id = n0.mul(8).add(rank.mul(2)).add(at0.y.mul(0.5)).add(0.5).add(60013).toVar();
  const own = (k) => lat(id, float(900 + k));
  const pick = (key, i) => select(rank.lessThan(0.5), float(RANKS[0][key][i]), select(rank.lessThan(1.5), float(RANKS[1][key][i]), select(rank.lessThan(2.5), float(RANKS[2][key][i]), select(rank.lessThan(3.5), float(RANKS[3][key][i]), float(RANKS[4][key][i])))));
  const span = (key, k) => mix(pick(key, 0), pick(key, 1), k);
  const z = n0.add(0.5).add(own(1).sub(0.5).mul(0.8)).add(rank.mul(0.33)).add(at0.y.mul(0.22)).mul(STAND.slot).toVar();
  const d = at0.y.mul(span('out', own(2))).toVar();
  const g = grow(['winter'], own(3), z).mul(S.step(own(10), P.many)).toVar();
  const H = span('high', own(4)).mul(P.tall).max(pick('high', 0)).mul(sst(0, 0.75, g).mul(g.max(1))).toVar();
  const R = span('wide', own(5)).mul(P.wide).mul(sst(0.35, 1, g)).toVar();
  const kind = own(6).toVar();
  /** Flat umbels, cups that close, globes; those with berries. */
  const spread = select(kind.lessThan(0.45), float(1.12), select(kind.lessThan(0.7), float(0.78), float(2.5))).toVar();
  const berry = S.step(0.62, own(7)).toVar();
  const turn = own(8).mul(TAU).toVar();
  const push = wind(d, z, float(1)).mul(0.5).toVar();
  const leanIn = fold(d, H, R).toVar();
  const way = attribute('aWay', 'vec4');
  const rays = attribute('aRay', 'vec4');
  const slight = select(rank.greaterThan(3.5), float(0.3), float(1)).toVar();
  const place = Fn(() => {
    const s = way.x;
    const bow = s.mul(s);
    const tilt = vec3(cos(turn).mul(0.2).sub(at0.y.mul(leanIn.div(H.add(1)).mul(1.4).add(0.1))), 1, sin(turn).mul(0.2)).toVar();
    const axis = normalize(tilt).toVar();
    const e1 = normalize(S.cross(axis, vec3(0, 0.02, 1))).toVar();
    const e2 = S.cross(axis, e1).toVar();
    const th = rays.y.mul(spread).toVar();
    const a = rays.x.add(turn);
    const dir = e1.mul(cos(a).mul(sin(th))).add(e2.mul(sin(a).mul(sin(th)))).add(axis.mul(cos(th))).toVar();
    // the rays of an umbel are the longer the further out, so it is level on top; those of a globe are all of one length
    const reach = R.mul(select(spread.greaterThan(2), float(0.62), rays.y.mul(0.35).add(0.68)));
    const f1 = normalize(S.cross(dir, vec3(0.13, 0.02, 1))).toVar();
    const f2 = S.cross(dir, f1).toVar();
    const small = dir.mul(float(1).sub(rays.w.mul(0.5))).add(f1.mul(cos(rays.z).mul(rays.w))).add(f2.mul(sin(rays.z).mul(rays.w))).toVar();
    const thick = select(way.w.lessThan(0.5), H.mul(0.009).add(0.12).mul(float(1.25).sub(s.mul(0.5))), select(way.w.lessThan(1.5), R.mul(0.008).add(0.02), select(way.w.lessThan(2.5), R.mul(0.0045).add(0.012), select(way.w.lessThan(3.5), R.mul(berry.mul(0.026).add(0.024)), R.mul(0.02).add(0.42))))).mul(sst(0, 0.3, g)).mul(slight);
    // it stands off the stem in the world's own axes, off a ray in the ray's
    const p = positionGeometry;
    const off = select(way.y.greaterThan(0.001).and(way.w.lessThan(2.5)), f1.mul(p.x).add(f2.mul(p.z)).add(dir.mul(p.y)), p).mul(thick);
    const sag = way.y.mul(way.y).mul(R).mul(rays.y).mul(-0.12);
    return vec3(
      kit.line(z).add(d).add(cos(turn).mul(bow).mul(H).mul(0.11)).add(push.mul(bow).mul(H).mul(0.5)).sub(at0.y.mul(bow).mul(leanIn)),
      G(d, z).sub(0.5).add(H.mul(s)).add(sag),
      z.add(sin(turn).mul(bow).mul(H).mul(0.11)).add(push.mul(bow).mul(H).mul(0.3)),
    ).add(dir.mul(reach.mul(way.y))).add(small.mul(R.mul(0.19).mul(way.z))).add(off);
  });
  const p0 = place().toVar();
  const pAt = varying(p0, 'standAt');
  const pN = varying(select(way.w.greaterThan(3.5), vec3(0.4, 0.8, 0.4), positionGeometry), 'standN');
  const pQ = varying(vec4(way.w, own(9), way.x.add(way.y).add(way.z), berry), 'standQ');
  const mist = kit.mistOf(p0, 'stand');
  const mat = kit.material('umbels');
  mat.positionNode = p0;
  mat.colorNode = Fn(() => {
    const V = pAt.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const n = normalize(pN).toVar();
    n.assign(n.mul(select(dot(n, vd).greaterThan(0), float(-1), float(1))));
    const o = floor(pQ.y.mul(4096).add(0.5)).div(4096).toVar();
    const seed = S.step(2.5, pQ.x).mul(S.step(pQ.x, 3.5)).toVar();
    const needle = S.step(3.5, pQ.x).toVar();
    const grain = kit.fbm(pAt.xz.mul(1.7).add(pAt.y.mul(vec2(1.1, 0.7))), 3).toVar();
    // the wind has blown the frost on from one side, and it lies on whatever looks up
    // (a stem is white all round but for a few long cracks its own dark shows through)
    const stem = S.step(pQ.x, 0.5).toVar();
    const crack = stem.mul(sst(0.36, 0.24, kit.fbm(vec2(pAt.x.add(pAt.z).mul(2.3), pAt.y.mul(0.16)).add(o.mul(30)), 2).x)).toVar();
    const rime = max(mix(sst(0.42, 0.62, grain.x.add(dot(n, vec3(0.32, 0.6, 0.32)).mul(0.42))), float(1).sub(crack.mul(0.75)).mul(grain.x.mul(0.35).add(0.72)), stem), needle).toVar();
    const wood = mix(vec3(0.17, 0.1, 0.065), mix(kit.u.colB, kit.u.colAccent, o).mul(0.4).add(0.03), 0.5).mul(grain.x.add(0.4));
    const red = select(o.lessThan(0.5), kit.u.colAccent, kit.u.colB).mul(0.75).add(vec3(0.05, 0.01, 0));
    const under = mix(wood, red, seed.mul(pQ.w)).toVar();
    const white = mix(vec3(0.86, 0.9, 0.95), other.mul(0.5), 0.22);
    const alb = mix(under, white, rime.mul(mix(float(0.9), float(0.55), seed.mul(pQ.w)))).toVar();
    const back = pow(max(dot(vd, sh.env.sunDir), 0), 3).toVar();
    const flick = pow(fract(o.mul(17).add(grain.x.mul(9)).add(U.t.mul(0.35))), 24).mul(U.play.hat.y.mul(exp(U.play.hat.x.mul(-9))).mul(3).add(1));
    const ice = pale(sun, 0.45).mul(back.mul(1.6).add(0.12)).add(pale(day, 0.3).mul(0.32)).mul(white).mul(rime).mul(seed.mul(0.5).add(needle.mul(0.5)).add(0.35)).toVar();
    const lamp = select(o.lessThan(0.4), kit.u.colAccent, select(o.lessThan(0.75), kit.u.colB, kit.u.colA)).mul(seed).mul(U.bass.mul(0.5).add(0.18)).mul(A.glow);
    const col = kit.light({ p: pAt, n, vd, alb, rough: mix(float(0.75), float(0.3), rime), gloss: rime.mul(0.3), thru: ice.mul(A.day), emit: lamp }).toVar();
    dye(col, rime.mul(stem.mul(0.3).add(0.35)), sst(-0.55, 0.75, dot(n, sh.env.sunDir).add(o.sub(0.5).mul(0.9))));
    return finish(col.add(white.mul(pale(sun, 0.5)).mul(flick).mul(rime).mul(1.2)), pAt, V, dist, mist);
  })();
  const mesh = (geometry, list) => {
    const table = kit.table(geometry, 'aStand', list.length);
    list.forEach((row, i) => table.array.set(row, i * 4));
    return kit.mesh(geometry, mat, list.length);
  };
  const [near, far] = [[], []];
  for (let k = STAND.behind; k >= -STAND.ahead; k--) for (let r = 0; r < RANKS.length; r++) for (const s of [-1, 1]) (k > STAND.behind - STAND.fine - (r === 4 ? 1 : 0) && r !== 2 ? near : far).push([k, s, r, 0]);
  const stands = [mesh(partsOf(T, { rays: 22, twigs: 11, needles: true, round: true }), near), mesh(partsOf(T, { rays: 20, twigs: 4, needles: false, round: false }), far)];

  // ---------------------------------------------------------------- the webs
  /** A place in the web `w` (0 is the nearest ahead): at the angle `a` round it, `r` (0 to 1) of the way out. */
  const web = (w) => {
    const n = floor(U.cam.z.div(WEB.slot)).add(1).sub(floor(w.div(2))).toVar();
    const s = select(S.mod(w, 2).lessThan(0.5), float(-1), float(1)).toVar();
    const k = n.mul(2).add(s.mul(0.5)).add(0.5).add(70001).toVar();
    const o = (i) => lat(k, float(950 + i));
    const zz = n.add(o(1)).mul(WEB.slot).toVar();
    const gg = grow(['winter'], o(2), zz).toVar();
    const rr = o(3).mul(2.6).add(5.4).mul(sst(0.6, 1, gg)).toVar();
    const dd = s.mul(rr.add(10.4).add(o(4).mul(5))).toVar();
    const y = o(5).mul(7).add(rr).add(3.5).toVar();
    const yaw = o(6).sub(0.5).mul(0.9).toVar();
    const breath = wind(dd, zz, float(0.6)).toVar();
    const point = (a, r) => {
      const out = r.mul(rr).mul(sin(a.mul(3).add(o(7).mul(9))).mul(0.09).add(1)).toVar();
      const x = cos(a).mul(out).toVar();
      return vec3(kit.line(zz).add(dd).add(x.mul(cos(yaw))), G(dd, zz).add(y).add(sin(a).mul(out)), zz.add(x.mul(sin(yaw))).add(breath.mul(float(1).sub(r.mul(r))).mul(9)));
    };
    return { point, own: o, gg };
  };
  const threads = (() => {
    // each thread is a strip of its own: `(angle, how far out, which side)` at its two ends
    const [pos, end, index] = [[], [], []];
    const strip = (a, ra, b, rb, dip) => {
      const i = pos.length / 3;
      for (const [p, q, e] of [[a, ra, 0], [b, rb, 1]]) for (const s of [-1, 1]) { pos.push(p, q, s); end.push(e ? a : b, e ? ra : rb, e ? -1 : 1, dip); }
      index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    };
    const { spokes, rounds } = WEB;
    for (let i = 0; i < spokes; i++) for (const [p, q] of [[0, 0.5], [0.5, 1.12]]) strip((i / spokes) * TAU, p, (i / spokes) * TAU, q, 0);
    for (let k = 0; k < rounds; k++) {
      for (let i = 0; i < spokes; i++) {
        const [a, b] = [(i / spokes) * TAU, ((i + 1) / spokes) * TAU];
        const r = (t) => 0.14 + (0.84 * (k + t)) / rounds;
        const mid = (a + b) / 2;
        // it hangs in toward the middle between two spokes
        const m = ((r(i / spokes) + r((i + 1) / spokes)) / 2) * 0.955;
        strip(a, r(i / spokes), mid, m, 1);
        strip(mid, m, b, r((i + 1) / spokes), 1);
      }
    }
    return geometryOf(T, { position: pos, aEnd: [end, 4] }, index);
  })();
  const wm = kit.material('webs', { transparent: true });
  const end = attribute('aEnd', 'vec4');
  const w0 = web(float(S.instanceIndex));
  const here = w0.point(positionGeometry.x, positionGeometry.y).toVar();
  const there = w0.point(end.x, end.y).toVar();
  const toEye = here.sub(cameraPosition).toVar();
  const eye = length(toEye).toVar();
  const across = normalize(S.cross(there.sub(here).mul(end.z), toEye)).toVar();
  // never thinner than most of a pixel, but fainter then
  const thin = max(eye.mul(0.00095), 0.018).toVar();
  const wAt = here.add(across.mul(positionGeometry.z.mul(thin)));
  const wv = varying(wAt, 'webAt');
  const wq = varying(vec3(float(0.018).div(thin).mul(w0.gg.min(1)), positionGeometry.z, positionGeometry.y), 'webQ');
  wm.positionNode = wAt;
  wm.colorNode = Fn(() => {
    const V = wv.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const back = pow(max(dot(vd, sh.env.sunDir), 0), 4);
    const lum = dot(sun, LUMA).mul(back.mul(1.3).add(0.3)).add(dot(day, LUMA).mul(0.6));
    const col = tones.ramp(back.mul(0.5).add(wq.z.mul(0.7))).mul(lum.div(lum.mul(1.1).add(1))).mul(1.2).add(mix(kit.u.colAccent, kit.u.colB, wq.z).mul(U.bass.mul(0.35).add(0.06)).mul(A.glow));
    const alpha = wq.x.mul(sst(200, 50, dist)).mul(sst(2, 6, dist)).mul(0.9);
    return vec4(kit.lib.frost(col, kit.u.frost).mul(kit.u.fade), alpha);
  })();
  const webs = kit.mesh(threads, wm, WEB.count, 26);
  const bead = (i) => {
    const w = floor(i.div(WEB.beads));
    const h = (k) => kit.lib.h11(i.mul(1.37).add(k * 7.7 + 0.9));
    const it = web(w);
    const k = floor(h(1).pow(0.7).mul(WEB.rounds));
    const t = h(2).toVar();
    const seg = t.mul(WEB.spokes).toVar();
    const f = fract(seg).sub(0.5).mul(2);
    const r = k.add(t).div(WEB.rounds).mul(0.84).add(0.14).mul(float(1).sub(float(1).sub(abs(f)).mul(0.045)));
    return { at: it.point(t.mul(TAU), r), h, gg: it.gg, r };
  };
  const beads = kit.cards('beads', WEB.count * WEB.beads, (i) => bead(i).at, (i) => { const b = bead(i); return max(b.h(3).pow(3).mul(0.15).add(0.05).mul(live.dew.mul(0.6).add(0.6)), length(b.at.sub(cameraPosition)).mul(0.0013)).mul(sst(0.7, 1, b.gg)); }, (i, q, dist, at) => {
    const r2 = dot(q, q).toVar();
    const h = kit.lib.h11(i.mul(3.1).add(0.7)).toVar();
    const vd = normalize(at.sub(cameraPosition));
    const n = vec3(q.x, q.y, S.sqrt(max(float(1).sub(r2), 0))).toVar();
    // a bead of ice: the sky upside down in it, a bright rim, the sun's point
    const inside = mix(day.mul(0.9), mix(kit.u.colAccent, kit.u.colB, h).mul(0.8).add(other.mul(0.1)), sst(-0.7, 0.8, n.y)).mul(0.75);
    const glint = sst(0.93, 0.99, dot(n, normalize(vec3(-0.4, 0.55, 0.75)))).mul(2);
    const spark = pow(max(sin(U.t.mul(h.mul(1.4).add(0.6)).add(h.mul(60))), 0), 30).mul(U.play.hat.y.mul(exp(U.play.hat.x.mul(-8))).mul(5).add(1));
    const back = pow(max(dot(vd, sh.env.sunDir), 0), 3);
    const col = inside.add(pale(sun, 0.5).mul(glint.add(back.mul(0.7)).add(spark.mul(1.6)))).add(pale(day, 0.4).mul(pow(r2, 2)).mul(0.6)).mul(A.glow.mul(0.5).add(0.5));
    return vec4(col, sst(1, 0.7, r2).mul(sst(210, 60, dist)).mul(sst(1.5, 5, dist)));
  }, { additive: false, order: 27 });

  // ---------------------------------------------------------------- dry straws in the snow, and ice that glitters in the air
  const STRAWS = 1260;
  const SSPAN = 130;
  const si = float(S.instanceIndex);
  const sown = (k) => kit.lib.h11(si.mul(2.33).add(k * 8.3 + 5.1));
  const tuft = floor(si.div(7));
  const town = (k) => kit.lib.h11(tuft.mul(4.71).add(k * 6.1 + 2.2));
  const sz = floor(U.cam.z.add(12).sub(town(1).mul(SSPAN)).div(SSPAN)).mul(SSPAN).add(town(1).mul(SSPAN)).add(sown(1).mul(2.4)).toVar();
  const sdd = town(2).sub(0.5).mul(2).toVar();
  const sd = sdd.mul(abs(sdd).mul(0.75).add(0.25)).mul(40).add(sown(2).sub(0.5).mul(3.2)).toVar();
  // (low in the lane, higher to its sides)
  const sH = sown(3).mul(1.2).add(0.7).mul(sst(1, 9, abs(sd)).mul(0.9).add(0.75)).add(sst(9.5, 20, abs(sd)).mul(sown(4)).mul(9)).mul(grow(['winter'], town(3), sz)).toVar();
  /** Every third one bears an ear, thick with frost. */
  const isEar = S.step(sown(8), 0.36).toVar();
  const straw = Fn(([q, t]) => {
    const w = sown(5).mul(TAU).toVar();
    const bend = t.mul(t).mul(sown(6).mul(0.7).add(0.2)).mul(sH).toVar();
    const sway = wind(sd, sz, t).mul(sH).mul(t.mul(t)).mul(0.8);
    const ear = sst(0.62, 0.72, t).mul(sst(1.02, 0.84, t)).mul(isEar).mul(sH.mul(0.022).add(0.05));
    const wide = sH.mul(0.009).add(0.05).mul(pow(float(1).sub(t.mul(0.97)), 0.5)).add(ear).max(length(vec3(kit.line(sz).add(sd), 3, sz).sub(cameraPosition)).mul(0.0007));
    return vec3(kit.line(sz).add(sd).add(cos(w).mul(bend)).add(sway), G(sd, sz).sub(0.15).add(sH.mul(t)).sub(bend.mul(t).mul(0.45)), sz.add(sin(w).mul(bend)).add(sway.mul(0.5))).add(U.camR.mul(q.mul(wide)));
  });
  const u = positionGeometry.x;
  const v = positionGeometry.y;
  const s0 = straw(u, v);
  const sAt = varying(s0, 'strawAt');
  const sQ = varying(vec4(u, v, sown(7), isEar), 'strawQ');
  const sMist = kit.mistOf(s0, 'straw');
  const sm = kit.material('straws');
  sm.positionNode = s0;
  sm.colorNode = Fn(() => {
    const V = sAt.sub(cameraPosition).toVar();
    const dist = length(V).toVar();
    const vd = V.div(dist).toVar();
    const ear = sst(0.62, 0.7, sQ.y).mul(S.step(0.5, sQ.w)).toVar();
    // the frost on an ear stands out in needles
    const barb = abs(fract(sQ.y.mul(46).sub(abs(sQ.x).mul(1.7))).sub(0.5)).mul(2);
    S.Discard(ear.mul(sst(0.25, 0.6, abs(sQ.x))).mul(sst(46, 14, dist)).greaterThan(barb.add(0.15)));
    const rime = max(sst(0.2, 0.5, sh.nd2(vec2(sQ.y.mul(14).add(sQ.z.mul(50)), sQ.x)).x.add(sQ.x.mul(0.2)).add(sQ.y.mul(0.25))), ear);
    const dry = mix(vec3(0.42, 0.27, 0.12), kit.u.colB.mul(0.5).add(0.03), sQ.z.mul(0.7)).mul(sQ.y.mul(0.5).add(0.5));
    const alb = mix(dry, vec3(0.85, 0.9, 0.95), rime).toVar();
    const n = normalize(U.camR.mul(sQ.x.mul(0.8)).add(vec3(0, 0.3, 0)).sub(vd));
    const col = kit.light({ p: sAt, n, vd, alb, rough: float(0.6), thru: alb.mul(pale(sun, 0.3)).mul(pow(max(dot(vd, sh.env.sunDir), 0), 3).mul(1.4).add(0.1)) }).toVar();
    dye(col, rime.mul(0.85), sst(0.1, 0.9, sQ.z.mul(0.6).add(sQ.y.mul(0.35)).add(dot(n, sh.env.sunDir).mul(0.5))));
    return finish(col, sAt, V, dist, sMist);
  })();
  const straws = kit.mesh(kit.grid(Float32Array.from([-1, 0, 1]), Float32Array.from([0, 0.2, 0.4, 0.55, 0.64, 0.7, 0.76, 0.84, 0.92, 1])), sm, STRAWS);
  const iown = (i, k) => kit.lib.h11(i.mul(1.71).add(k * 12.3 + 3.3));
  const glitter = kit.cards('glitter', 260, (i) => {
    const h = iown(i, 1).mul(90);
    const zz = floor(U.cam.z.sub(h).add(4).div(90)).mul(90).add(h).toVar();
    const x = iown(i, 2).sub(0.5).mul(2).toVar();
    return vec3(kit.line(zz).add(x.mul(abs(x).mul(0.6).add(0.4)).mul(36)).add(sin(U.t.mul(0.4).add(i)).mul(0.8)), fract(iown(i, 3).sub(U.t.mul(iown(i, 4).mul(0.012).add(0.012)))).mul(24).add(0.5), zz);
  }, (i) => iown(i, 5).mul(0.06).add(0.03).mul(grow(['winter'], iown(i, 6), U.cam.z)), (i, q, dist, at) => {
    const tw = pow(max(sin(U.t.mul(iown(i, 7).mul(3).add(1.5)).add(i.mul(2.4))), 0), 10);
    const back = pow(max(dot(normalize(at.sub(cameraPosition)), sh.env.sunDir), 0), 2);
    return vec4(mix(pale(sun, 0.4).mul(0.8), mix(kit.u.colAccent, kit.u.colB, iown(i, 8)), 0.4).mul(kit.disc(q)).mul(tw.mul(back.mul(2).add(0.8))).mul(2.4).mul(sst(80, 30, dist)).mul(sst(1, 4, dist)), 1);
  }, { order: 28 });

  // ---------------------------------------------------------------- the snow
  /** The nearest stems: `(x, z, half its width, how high)`, worked out each frame as `place` has them. */
  const feet = Array.from({ length: FEET }, () => new T.Vector4());
  const footP = S.uniformArray(feet, 'vec4');
  const [one] = formsOf(P);
  const both = one === formsOf(P)[1];
  const standsOf = (s) => {
    const list = [];
    const first = Math.floor(s.z / STAND.slot);
    for (let k = 1; k > -8; k--) for (const r of [0, 1, 3]) for (const side of [-1, 1]) {
      const n = first + k;
      const own1 = (i) => hash2(n * 8 + r * 2 + side * 0.5 + 0.5 + 60013, 900 + i);
      if (own1(10) > P.many) continue;
      const of1 = (key, i) => RANKS[r][key][0] + (RANKS[r][key][1] - RANKS[r][key][0]) * own1(i);
      const z1 = (n + 0.5 + (own1(1) - 0.5) * 0.8 + r * 0.33 + side * 0.22) * STAND.slot;
      const w = own1(3) < stayOf(s.far) ? wayAt(s.form, own1(3), s.z - z1) : 0;
      const there = both ? 1 : one === 'winter' ? 1 - w : w;
      const ahead = s.z - z1;
      if (there < 0.05 || ahead < -24) continue;
      list.push([Math.abs(ahead - 10), P.line(z1) + side * of1('out', 2), z1, there, Math.max(of1('high', 4) * P.tall, RANKS[r].high[0]) * there]);
    }
    return list.sort((a, b) => a[0] - b[0]);
  };
  return {
    objects: of(['winter'], ...stands, straws, webs, beads, glitter),
    update(frame, s) {
      tones.step(frame.dt ?? 0);
      const list = standsOf(s);
      feet.forEach((f, i) => {
        const [near, x, z1, there, high] = list[i] ?? [0, 0, 0, 0, 0];
        // (the last of them come and go softly)
        const share = list[i] ? there * Math.min(1, Math.max(0, ((list[FEET] ?? list[list.length - 1])[0] + 1 - near) / 14)) : 0;
        f.set(x, z1, (high * 0.009 + 0.12) * share, high);
      });
    },
    /** How high the wind has heaped the snow against the stems at `p` (x and z), units. */
    heaps: (p) => {
      const sum = float(0).toVar();
      S.Loop(FEET, ({ i }) => {
        const f = footP.element(i).toVar();
        const v = p.sub(f.xy).mul(vec2(0.3, 0.2)).toVar();
        sum.addAssign(exp(dot(v, v).negate()).mul(min(f.z.mul(4.5), 1.9)));
      });
      return sum.min(2.6);
    },
    /** How deep the frozen water is at a corner of the ground, `d` from the way, units (under 0: how high the ground is over it). */
    deepAt: (d, z) => float(P.ice).sub(snowBed(d, z, (x, y) => kit.exact(vec2(x, y)).x)),
    /** What lies at `at`: `ice` how much of a frozen pool shows there, `deep` how deep that is, units, `lit` how much of the sun the snow has and `relief` how much of it its small steps (`lay` writes them).
     * Where the ice is bare there is no `snow`; `bed` is `deepAt` there. */
    lies(at, dist, snow, bed) {
      const deep = bed.toVar();
      const ice = float(0).toVar();
      S.If(deep.greaterThan(-0.05), () => {
        // the wind has laid tongues of snow over it from the banks
        const tongue = kit.fbm(vec2(at.x.mul(0.13).add(at.z.mul(0.05)), at.z.mul(0.032)).add(U.seed), 2).x;
        const crumb = kit.fbm(at.xz.mul(0.9), 2).x.sub(0.5).mul(sst(60, 15, dist));
        deep.subAssign(sst(0.46, 0.62, tongue).mul(1.1).add(crumb.mul(0.5)));
        ice.assign(sst(0.02, 0.1, deep).mul(snow));
      });
      snow.mulAssign(ice.oneMinus());
      return { ice, deep, lit: float(0.5).toVar(), relief: float(1).toVar() };
    },
    /** The stems that stand by a pool, upside down in it: over the sky `seen` that is mirrored at `at`. */
    mirrored(seen, at, vd, { ice }) {
      const flat = max(length(vd.xz), 0.05).toVar();
      const way = vd.xz.div(flat).toVar();
      const bar = float(0).toVar();
      S.Loop(SEEN, ({ i }) => {
        const f = footP.element(i).toVar();
        const v = f.xy.sub(at.xz).toVar();
        const on = dot(v, way).toVar();
        const by = abs(v.x.mul(way.y).sub(v.y.mul(way.x))).toVar();
        S.If(on.greaterThan(0).and(f.z.greaterThan(0.02)).and(by.lessThan(f.z.mul(1.1).add(0.16))), () => {
          const up = on.mul(vd.y.negate()).div(flat);
          const wide = f.z.mul(sst(0, 1, up.div(max(f.w, 0.1))).mul(-0.5).add(1.1));
          bar.assign(max(bar, sst(wide.add(0.16), wide, by).mul(sst(f.w, f.w.mul(0.9), up))));
        });
      });
      // and the garden behind them, as streaks along the horizon
      const wood = sh.nd2(way.mul(26)).x.mul(0.6).add(sh.nd2(way.mul(71)).x.mul(0.4)).toVar();
      const far = sst(0.42, 0.66, wood).mul(sst(0.42, 0.06, abs(vd.y).sub(wood.mul(0.12))));
      const frosted = tones.ramp(wood).mul(dot(day, LUMA).mul(0.8).add(dot(sun, LUMA).mul(0.35)).add(0.03));
      seen.assign(mix(seen, frosted, max(bar, far.mul(0.7)).mul(ice).mul(0.85)));
    },
    /** Snow over the ground: writes into what the ground is lit from. */
    lay({ at, n, vd, dist, near: close, snow, cold, alb, ao, thru, rough, grain }) {
      // the wind has cut it into long steps with sharp crests, bent round each other, and grains lie on them
      const cut = vec3(0.4, 0, 0).toVar();
      S.If(snow.greaterThan(0.001), () => { cut.assign(kit.heap(vec2(at.x.mul(0.1).add(at.z.mul(0.045)), at.z.mul(0.34).add(at.x.mul(0.09))), 3)); });
      const deep = sst(150, 30, dist).toVar();
      const fine = kit.fbm(at.xz.mul(1.5), 2).toVar();
      const lie = dot(n, sh.env.sunDir).toVar();
      n.assign(normalize(n.sub(vec3(cut.y.mul(0.1).add(cut.z.mul(0.09)).mul(deep).mul(0.62).add(fine.y.mul(0.11).mul(close)), 0, cut.y.mul(0.045).add(cut.z.mul(0.34)).mul(deep).mul(0.62).add(fine.z.mul(0.11).mul(close))).mul(snow))));
      alb.assign(mix(alb, vec3(0.8, 0.84, 0.9).mul(grain.mul(0.08).add(0.94)), snow));
      // the stems' shadows, long and soft, away from the sun
      const away = sh.env.sunDir.xz.negate().div(max(length(sh.env.sunDir.xz), 0.05)).toVar();
      const slope = max(sh.env.sunDir.y, 0.12).div(max(length(sh.env.sunDir.xz), 0.05)).toVar();
      const shade = float(0).toVar();
      S.If(dist.lessThan(130).and(snow.greaterThan(0.001)), () => S.Loop(FEET, ({ i }) => {
        const f = footP.element(i).toVar();
        const v = at.xz.sub(f.xy).toVar();
        const on = dot(v, away).toVar();
        const by = abs(v.x.mul(away.y).sub(v.y.mul(away.x))).toVar();
        const soft = on.mul(0.035).add(0.12).toVar();
        S.If(on.greaterThan(0).and(f.z.greaterThan(0.02)).and(by.lessThan(max(f.z.add(soft), f.w.mul(0.3)))), () => {
          const long = f.w.div(slope).toVar();
          // the stem's, then the broad one of its crown
          const bar = sst(f.z.add(soft), f.z.sub(soft).max(0), by).mul(sst(long, long.mul(0.7), on));
          const crown = sst(f.w.mul(0.3), f.w.mul(0.08), length(vec2(on.sub(long).mul(slope), by))).mul(0.4);
          shade.assign(max(shade, max(bar.mul(0.85), crown)));
        });
      }));
      const open = sst(0, 0.4, sh.env.sunI.mul(dot(sh.env.sunC, LUMA)));
      ao.assign(mix(ao, sst(0.12, 0.5, cut.x).mul(0.3).add(0.7).mul(ao.mul(0.25).add(0.8)).mul(shade.mul(open).mul(0.62).oneMinus()), snow));
      rough.assign(mix(rough, float(0.62), snow));
      // the sun lies on the slopes that look to it; the lee, the hollows and the stems' shadows have none, broad fields lie a little turned, and the wind's steps only hint at it
      const field = sh.nd2(at.xz.mul(vec2(0.021, 0.013)).add(U.seed)).x;
      cold.lit.assign(sst(-0.3, 0.4, mix(lie, dot(n, sh.env.sunDir), 0.22).sub(sh.env.sunDir.y.mul(0.75)).add(cut.x.sub(0.4).mul(0.05)).add(field.sub(0.46).mul(1.2)).sub(shade.mul(0.6))));
      cold.relief.assign(sst(-0.3, 0.3, dot(n, sh.env.sunDir).sub(lie)).mul(0.6).add(0.72));
      // the ice: dark and clear where it is deep, milky at its edge, cracks right through it, the sky and the stems in it
      S.If(cold.ice.greaterThan(0.001), () => {
        const { ice, deep } = cold;
        const bent = at.xz.add(fine.yz.mul(0.8)).toVar();
        // (where a fold is wide only its rim is a crack, what lies in it a plate that froze later)
        const fold1 = kit.puff(bent.mul(0.12)).x.toVar();
        const crack = sst(0.1, 0.03, fold1).mul(sst(0, 0.03, fold1).mul(0.88).add(0.12)).add(sst(0.13, 0.02, kit.puff(bent.mul(0.47).add(5)).x).mul(sst(0.4, 0.6, fine.x)).mul(0.5)).mul(sst(120, 20, dist)).toVar();
        const milk = sst(0.75, 0.05, deep.add(fine.x.sub(0.5).mul(0.5))).toVar();
        n.assign(normalize(mix(n, vec3(fine.y.mul(-0.01), 1, fine.z.mul(-0.01)), ice)));
        alb.assign(mix(alb, tones.ramp(milk.mul(0.35)).mul(milk.mul(0.2).add(0.035)), ice));
        rough.assign(mix(rough, milk.mul(0.3).add(0.2), ice));
        ao.assign(mix(ao, float(1), ice));
        const under = tones.ramp(crack.mul(0.5).add(milk.mul(0.4)).add(field.mul(0.3))).mul(dot(day, LUMA).mul(0.14).add(dot(sun, LUMA).mul(0.03)).add(0.015)).mul(crack.mul(2.4).add(milk).add(0.5));
        thru.assign(mix(thru, under.add(mix(kit.u.colAccent, kit.u.colB, field).mul(U.bass.mul(0.5)).mul(crack.add(0.05)).mul(A.glow)), ice));
      });
      // each grain has its own face: some of them flash as the way goes by
      const flash = (k, few) => {
        const grid = at.xz.mul(k).add(fine.yz.mul(0.3)).toVar();
        const h = fract(sin(dot(floor(grid), vec2(12.9898, 78.233))).mul(4375.85)).toVar();
        const face = fract(h.mul(7.7).add(dot(vd, vec3(3.1, 4.7, 2.3)).mul(2.4)).add(U.t.mul(0.02)));
        const spot = max(float(1).sub(length(fract(grid).sub(vec2(h, fract(h.mul(31))).mul(0.6).add(0.2))).mul(h.mul(6).add(3.4))), 0);
        return pow(face, few).mul(spot);
      };
      const spark = float(0).toVar();
      S.If(snow.greaterThan(0.001).and(dist.lessThan(110)), () => {
        spark.assign(flash(1.9, 60).mul(sst(110, 40, dist)).mul(1.4));
        S.If(close.greaterThan(0.01), () => { spark.addAssign(flash(5.5, 34).mul(close)); });
        spark.mulAssign(snow);
      });
      thru.assign(mix(thru, pale(sun, 0.4).mul(pow(max(dot(vd, sh.env.sunDir), 0), 4)).mul(0.14).mul(A.day), snow).add(pale(sun, 0.6).add(pale(day, 0.4)).add(0.12).mul(spark).mul(U.high.mul(1.5).add(5))));
    },
    dye(col, { ice, lit, relief }, snow, dim) {
      dye(col, snow, lit, dim);
      col.mulAssign(mix(float(1), relief, snow));
      col.assign(mix(col, held(S, col, 0.8), ice));
    },
  };
}
