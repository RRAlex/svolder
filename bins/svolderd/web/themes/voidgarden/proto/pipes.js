/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The stone organ (`land:pipes`): a country of worn basalt columns in four builds (./pipes-forms.js has their shapes and what in
// the music brings each): cliffs in ranks on both sides, round valleys wound into a spiral, whole organs afloat over a wet
// causeway, a nave with more columns hanging from its roof. No two columns are the same: their corners are shared with their
// neighbours and moved off the lattice, their tops are broken, tilted and hollowed, moss or frost sits on them and in the
// cracks. A note is a push from below: it raises the columns where it lands and runs out through the neighbours as a ring that
// passes, overshoots and settles, and the light under the stone shows in the joints as it goes by.
//
// The columns are instances of a six-sided prism with its corners rounded; a corner's place comes from its own number on
// the lattice, so the columns that share it agree. One material: near ones with worn edges, plain ones to 190 units, bundles four
// times as wide beyond, and those that hang, which have a lower end too. One build becomes the other column by column, from the
// flight outwards (`U.form`).

import { landing } from './act-row.js';
import { hazeOf, otherOf } from './finish.js';
import {
  BOWL, FORMS, ISLE, NAVE, R, STEP, bowlOf, firstIsle, hangs, isleOf, naveOf, planOf, standOf,
} from './pipes-forms.js';
import { K, LAG, RANK, createPlay, playedHigh } from './pipes-play.js';
import { SCORE } from './score.js';
import { clamp, lerp, sst } from '../num.js';
import { geometryOf } from '../shapes.js';

const SX = (Math.sqrt(3) * R) / 2;
const SY = R / 2;
const FAR = 4;
/** The corners by number, in half steps of the lattice, round the cell. */
const CORNERS = [[1, 1], [0, 2], [-1, 1], [-1, -1], [0, -2], [1, -1]];
const NOTES = 6;
/** The least height a visit's second build has, for its whole one. */
const BIG = 0.62;
const TAU = Math.PI * 2;

/** How far a place `r` units from the camera is on its way from one build to the other. */
const wayAt = (change, r) => sst(0, 1, change * 1.7 - 0.55 * Math.min(r / 260, 1) - 0.075);

/** How high the second build stands for its height: a small change of the music builds it lower. */
const bigOf = (s) => lerp(BIG, 1, sst(0.4, 1, s.far));

/** The land in a break: all but its lowest stones sink to a share `high` of their height. */
const sunk = (e, high) => Math.min(e, 2.5) + Math.max(e - 2.5, 0) * high;

const inside = (ahead, aside, a, b, w) => (ahead > 0 ? (ahead / a) ** 2 : (ahead / b) ** 2) + (aside / w) ** 2 < 1;
/** The patches of columns, fine to coarse: how large one is, and which offsets from the camera (ahead, aside) are the patch's. */
const PATCHES = Object.freeze({
  near: { scale: 1, keep: (a, b) => inside(a, b, 52, 16, 30) },
  middle: { scale: 1, keep: (a, b) => !inside(a, b, 52, 16, 30) && inside(a, b, 190, 34, 108) },
  far: { scale: FAR, keep: (a, b) => !inside(a, b, 160, 20, 86) && inside(a, b, 390, 60, 300) },
  // (what hangs from a roof: no wider than the nave can be, and twice as thick from a hundred units on)
  roof: { scale: 1, keep: (a, b) => !inside(a, b, 52, 16, 30) && inside(a, b, 124, 30, 74) },
  roofFar: { scale: 2, keep: (a, b) => !inside(a, b, 92, 12, 48) && inside(a, b, 390, 20, 110) },
  // (a floating organ's own columns, round its middle)
  isle: { scale: 1, keep: (a, b) => (a / ISLE.long) ** 2 + b ** 2 < 16.2 ** 2 },
  isleFar: { scale: 2, keep: (a, b) => (a / ISLE.long) ** 2 + b ** 2 < 17 ** 2 },
});
const cells = new Map();
/** A patch's cells as offsets from the camera's own, the nearest first, four numbers each: the same in every visit, so a page lists
 * them once. */
function cellsOf(name) {
  if (cells.has(name)) return cells.get(name);
  const { scale, keep } = PATCHES[name];
  const list = [];
  const reach = Math.ceil(420 / (R * 1.5 * scale));
  for (let r = -reach; r <= reach; r++) {
    for (let q = -reach * 2; q <= reach * 2; q++) {
      const X = 2 * q + (r & 1);
      if (keep(-3 * r * SY * scale, X * SX * scale)) list.push([X, 3 * r, scale, 0]);
    }
  }
  // (a floating organ is always seen from its near end: the columns there hide the others)
  const near = new Map(list.map((c) => [c, name.startsWith('isle') ? -c[1] : Math.hypot(c[0] * SX, c[1] * SY)]));
  list.sort((a, b) => near.get(a) - near.get(b));
  const out = Float32Array.from(list.flat());
  cells.set(name, out);
  return out;
}

export const land = {
  name: 'pipes',
  altMax: 30,
  forms: FORMS,
  plan: (seed, line, r, forms, mood) => ({ ...planOf(r, forms, mood), play: createPlay(seed) }),
  height(P, s, x, z) {
    const [a, b] = P.forms;
    const w = s.form > 0 ? wayAt(s.form, Math.hypot(x - s.x, z - s.z)) : 0;
    const e = (w < 1 ? standOf(P, a, x, z) * (1 - w) : 0) + (w > 0 ? standOf(P, b, x, z) * w * bigOf(s) : 0);
    const d = x - P.line(z);
    return Math.max(0, sunk(e, P.play.pose[K.high])) + 2.5 * sst(8, 20, Math.abs(d)) + playedHigh(P.play, d);
  },
  solid: (P, s, x, y, z) => P.forms.some((name, i) => (i === 0 ? !(s.form >= 1) : s.form > 0) && hangs(P, name, s, x, y, z, 0)),
  blocked: (P, s, x, y, z) => P.forms.some((name, i) => (i === 0 ? !(s.form >= 1) : s.form > 0) && hangs(P, name, s, x, y, z, 2.5)),
  /** What it needs worked out, in steps small enough for a frame. */
  * steps() {
    for (const name of Object.keys(PATCHES)) {
      cellsOf(name);
      yield;
    }
  },
  build(kit, P) {
    const {
      S, T, U, sh, sst: sstN, nodes,
    } = kit;
    const {
      Fn, If, Loop, float, vec2, vec3, vec4, uniform, attribute, positionGeometry, varying, mix, max, min, sin, cos, pow, exp, dot, normalize, length, floor, round, abs, fract, cross, select, cameraPosition,
    } = S;
    const change = uniform(0);
    const big2 = uniform(1);
    const has = (name) => P.forms.includes(name);
    /** The share of the build `name` at a place that is `w` on its way to the second one. */
    const shareOf = (name, w) => (P.forms[0] === name ? float(1).sub(w) : w);
    const notes = S.uniformArray(Array.from({ length: NOTES }, () => new T.Vector4(0, 0, 99, 0)), 'vec4');
    const thick = uniform(P.thick);
    const tall = uniform(P.tall);
    const broken = uniform(P.broken);
    const open = uniform(P.open);
    const nave = uniform(naveOf(P));
    const off = U.seed;
    const arc = (u) => abs(fract(u).mul(2).sub(1));
    const nz = (x, y) => kit.exact(vec2(x, y)).x;
    /** A rank's height in steps, and how far the first rank is up. */
    const rankOf = (t) => {
      const i = floor(t).toVar();
      const w = i.add(sstN(0.36, 0.6, t.sub(i))).toVar();
      return [select(w.lessThan(1), w.mul(0.55), w.sub(0.45)), min(w, 1)];
    };

    // the builds' tops, the numbers of ./pipes-forms.js
    const shapes = {
      cliffs: (x, z) => {
        const d = x.sub(kit.line(z)).toVar();
        const a = abs(d.add(nz(z.mul(0.03).add(off), float(3.5)).sub(0.5).mul(5))).toVar();
        const n = nz(d.mul(0.017).add(off), z.mul(0.017)).toVar();
        const m = nz(d.mul(0.05).add(off), z.mul(0.05).add(9)).toVar();
        const t = sstN(11, n.mul(30).add(60), a).mul(n.mul(62).add(20).add(m.mul(10))).mul(tall).div(STEP).toVar();
        const [rank, first] = rankOf(t);
        return m.mul(2.3).sub(1).add(rank.mul(STEP)).add(first.mul(5).mul(arc(z.add(a.mul(0.6)).div(31).add(n.mul(1.7)))));
      },
      theatre: (x, z) => {
        const [apart, aside, dir, wide, rim] = bowlOf(P);
        const at = z.div(-apart).toVar();
        const c = floor(at).toVar();
        const m = nz(x.mul(0.05).add(off), z.mul(0.05).add(9)).toVar();
        const h = float(1e9).toVar();
        const way = float(0).toVar();
        for (const next of [false, true]) {
          const i = next ? c.add(select(at.sub(c).lessThan(0.5), -1, 1)).toVar() : c;
          const zc = i.add(0.5).mul(-apart).toVar();
          const dx = x.sub(kit.line(zc)).sub(float(aside * dir).mul(i.mul(0.5).fract().mul(-4).add(1))).toVar();
          const dz = z.sub(zc).toVar();
          const r = length(vec2(dx, dz)).toVar();
          const turn = S.atan(dz, dx).div(TAU).mul(dir).toVar();
          const t = r.sub(BOWL.pool).div(wide).sub(turn).toVar();
          const k = min(floor(t), BOWL.steps).toVar();
          const q = r.div(BOWL.organ).toVar();
          const pool = m.mul(1.2).add(BOWL.low - 1.5).add(select(q.lessThan(1), float(1).sub(q.mul(q).mul(0.62)).mul(BOWL.stands).add(arc(turn.mul(3).add(q)).mul(4)).mul(tall), 0));
          const out = k.greaterThan(BOWL.steps - 0.5).toVar();
          const f = select(out, float(1).sub(sstN(0, 4, t.sub(k)).mul(0.75)), sstN(0.36, 0.3, t.sub(k)));
          const step = k.add(turn).add(1).mul(BOWL.high).add(f.mul(select(out, arc(turn.mul(9)).mul(8).add(3), 0.9))).mul(tall).add(BOWL.low).add(m.mul(select(out, 4, 0.3)));
          const e = select(r.lessThan(BOWL.pool), pool, step).toVar();
          way.assign(select(e.lessThan(h), mix(float(BOWL.from), float(BOWL.to), sstN(BOWL.pool, rim, r)), way));
          h.assign(min(h, e));
        }
        const d = abs(x.sub(kit.line(z))).add(m.sub(0.5).mul(2.5));
        return mix(min(h, way.add(m.mul(0.8))), h, sstN(BOWL.way, BOWL.clear, d));
      },
      floating: (x, z) => {
        const d = abs(x.sub(kit.line(z)));
        const n = nz(x.mul(0.027).add(off), z.mul(0.021));
        const m = nz(x.mul(0.06).add(off), z.mul(0.06).add(9));
        return sstN(0.3, 0.66, n.add(sstN(22, 3, d).mul(0.22))).mul(4.4).sub(3.4).add(m.mul(1.9));
      },
      cave: (x, z) => {
        const a = acrossN(x, z).toVar();
        const m = nz(x.mul(0.055).add(off), z.mul(0.055).add(9));
        const n = nz(x.mul(0.09).add(off), z.mul(0.032).add(40)).toVar();
        const w = nave;
        const [rank, first] = rankOf(sstN(w.sub(9), w.add(6), a.add(n.sub(0.5).mul(7))).mul(66 / STEP).toVar());
        return m.mul(2.6).sub(2).add(rank.mul(STEP)).add(first.mul(4).mul(arc(z.div(27).add(n.mul(1.3)))));
      },
    };
    const shiftN = (z) => nz(z.mul(0.021).add(off), float(7.5)).sub(0.5).mul(8);
    const acrossN = (x, z) => abs(x.sub(kit.line(z)).add(shiftN(z)));
    /** The roof's height at `a` from the nave's middle. */
    const roof = Fn(([a, z]) => {
      const q = a.div(nave).toVar();
      return tall.mul(0.45).add(0.55).mul(NAVE.roof).sub(pow(min(q, 1.5), 2.2).mul(NAVE.fall)).sub(arc(z.div(23).add(q.mul(0.2))).mul(3.4));
    });
    /** How far a place on the roof is inside the rift nearest to it: over 0 in the opening, units. */
    const riftN = (x, z, d = x.sub(kit.line(z))) => {
      const v = z.add(d.mul(NAVE.slant)).toVar();
      const j = floor(v.div(-NAVE.rift)).toVar();
      const h = nodes.lattice(j, float(4100).add(off)).toVar();
      const mid = j.add(h.mul(0.4).add(0.3)).mul(-NAVE.rift);
      return h.mul(4).add(NAVE.open).mul(open).sub(abs(v.sub(mid)));
    };

    /** How far on its way to the second build a place is. */
    const wayN = (xz, own) => sstN(0, 1, change.mul(1.7).sub(min(length(xz.sub(U.cam.xz)).div(260), 1).mul(0.55)).sub(own.mul(0.15)));
    const env = Fn(([x, z, own]) => {
      const w = wayN(vec2(x, z), own).toVar();
      const e = float(0).toVar();
      If(w.lessThan(1), () => { e.addAssign(shapes[P.forms[0]](x, z).mul(float(1).sub(w))); });
      If(w.greaterThan(0), () => { e.addAssign(shapes[P.forms[1]](x, z).mul(w).mul(big2)); });
      return e;
    });

    /** What the notes raise at a place, and how lit they leave it: rings that run out, each with its own overshoot. */
    const rung = Fn(([p]) => {
      const up = float(0).toVar();
      const lit = float(0).toVar();
      for (let i = 0; i < NOTES; i++) {
        const q = notes.element(i);
        const r = length(p.sub(q.xy)).toVar();
        const at = r.sub(q.z.mul(24)).toVar();
        const life = exp(q.z.mul(-1.15)).mul(q.w).mul(exp(r.mul(-0.018))).toVar();
        const pack = exp(at.mul(at).mul(-0.011)).toVar();
        up.addAssign(life.mul(pack).mul(cos(at.mul(0.24))));
        lit.addAssign(life.mul(pack));
      }
      return vec2(up, lit);
    });
    // what plays (./pipes-play.js): the pose, how many ranks of the stair are out, the figures' count, the age and side of the drop
    const poseA = uniform(new T.Vector4(1, 0, 0, 1)); // high, stair, sing, glow
    const poseB = uniform(new T.Vector4(0, 0, 0, 0)); // steps, gate, walls, fan
    const poseC = uniform(new T.Vector4(0, 0, 99, 1)); // the stair's ranks, the count, the drop's age, its side
    const dayN = uniform(1);
    const bands = S.uniformArray(Array.from({ length: RANK.count * 2 }, () => new T.Vector4()), 'vec4');
    /** `(how far up, how lit)` the ranks stand at a place. */
    const played = Fn(([x, z]) => {
      const out = vec2(0).toVar();
      const d = x.sub(kit.line(z)).toVar();
      const ahead = U.cam.z.sub(z).toVar();
      const beside = abs(d).toVar();
      const clear = sstN(RANK.clear - 0.5, RANK.clear + 4, beside).mul(sstN(230, 150, ahead)).mul(sstN(-60, -30, ahead)).toVar();
      // where in the ranks a place is: `a` across them, `along` one, `late` how long ago what it plays has sounded, `spoke` from the fan's middle.
      // The ranks stand along the flight; in the theatre they are its own steps, round the pool
      const a = beside.toVar();
      const along = ahead.toVar();
      const fixed = z.toVar();
      const late = ahead.div(150).toVar();
      const spoke = vec2(d, ahead.sub(82)).toVar();
      const side = d.toVar();
      if (has('theatre')) {
        If(clear.greaterThan(0.001).and(shareOf('theatre', wayN(vec2(x, z), float(0.5))).greaterThan(0.5)), () => {
          const [apart, aside, dir, wide] = bowlOf(P);
          const c = floor(z.div(-apart)).toVar();
          const zc = c.add(0.5).mul(-apart).toVar();
          const from = vec2(x.sub(kit.line(zc)).sub(float(aside * dir).mul(c.mul(0.5).fract().mul(-4).add(1))), z.sub(zc)).toVar();
          const turn = S.atan(from.y, from.x).div(TAU).mul(dir).toVar();
          const r = length(from).toVar();
          a.assign(r.sub(BOWL.pool).div(wide).sub(turn).mul(RANK.wide).add(RANK.clear));
          // (five gates and eighty steps make the round whole)
          along.assign(turn.mul(320));
          fixed.assign(along);
          late.assign(abs(turn).mul(2));
          spoke.assign(from.mul(max(r.sub(BOWL.pool - 7), 0).div(max(r, 0.01))));
          side.assign(turn);
        });
      }
      // (past the last rank only the fan and the ring of the hit reach)
      If(clear.greaterThan(0.001).and(a.lessThan(RANK.clear + RANK.count * RANK.wide + 6).or(poseB.w.greaterThan(0.001)).or(poseC.z.lessThan(4))), () => {
        const i = floor(a.sub(RANK.clear).div(RANK.wide)).toVar();
        const left = S.step(0, side.mul(poseC.w)).toVar();
        const in0 = S.step(-0.5, i).mul(S.step(i, RANK.count - 0.5)).toVar();
        // each rank is a band; further ahead stands what sounded before, and no two stretches of a rank stand alike
        const band = bands.element(S.int(S.clamp(i.mul(2).add(left), 0, RANK.count * 2 - 1))).toVar();
        const lag = S.clamp(late, 0, 1).mul(LAG.steps - 1).toVar();
        const b = mix(mix(band.x, band.y, S.clamp(lag, 0, 1)), mix(band.z, band.w, S.clamp(lag.sub(2), 0, 1)), S.clamp(lag.sub(1), 0, 1)).toVar();
        const own = nodes.lattice(floor(fixed.div(8)).add(i.mul(41)), left.mul(9).add(3)).toVar();
        const sing = b.mul(own.mul(0.75).add(0.4)).mul(in0).mul(poseA.z).toVar();
        // (its light is for the loud bands)
        out.assign(vec2(sing.mul(i.mul(RANK.sing[1]).add(RANK.sing[0])), sing.mul(sing)));
        // the stair of a build, a rank a beat, the one side and the other in turn
        const up = S.clamp(poseC.x.sub(i.mul(2).add(left)), 0, 1).mul(in0).mul(poseA.y).toVar();
        out.addAssign(vec2(i.mul(RANK.stair[1]).add(RANK.stair[0]), 0.35).mul(up));
        // the figures of a drop, each a step on with every beat (worked out only while one of them plays)
        If(poseB.x.add(poseB.y).add(poseB.z).add(poseB.w).greaterThan(0.001), () => {
          const hop = poseC.y;
          // (on its way from one beat's height to the next one's)
          const [beat, into] = [floor(hop).toVar(), fract(hop).toVar()];
          const four = (v) => fract(v.mul(0.25)).mul(4);
          const stepOf = (n) => floor(four(floor(along.div(16)).add(n).add(left.mul(2))).add(0.01));
          const steps = mix(stepOf(beat), stepOf(beat.add(1)), into).mul(5.5).mul(sstN(58, 46, a));
          const g = abs(fract(along.div(64).add(hop.mul(0.25))).sub(0.5)).mul(64);
          const gate = sstN(8.5, 6.5, g).mul(sstN(25, 21, a)).mul(26);
          const wallOf = (n) => floor(fract(floor(fixed.div(10)).add(n).mul(0.5)).mul(2).add(0.01));
          const walls = sstN(21, 18.5, a).mul(mix(wallOf(beat), wallOf(beat.add(1)), into).mul(5).add(15));
          const fan = pow(abs(cos(S.atan(spoke.x, spoke.y).mul(3.5).add(hop.mul(0.785)))), 5).mul(sstN(7, 22, length(spoke))).mul(sstN(112, 74, length(spoke))).mul(23);
          out.x.addAssign(steps.mul(poseB.x).add(gate.mul(poseB.y)).add(walls.mul(poseB.z)).add(fan.mul(poseB.w)));
        });
        // the hit: one ring from under the flight
        If(poseC.z.lessThan(8), () => {
          const at = length(vec2(d, ahead.sub(14))).sub(poseC.z.mul(105)).toVar();
          const ring = exp(at.mul(at).mul(-0.0045)).mul(exp(poseC.z.mul(-1.25))).toVar();
          out.addAssign(vec2(17, 1.2).mul(ring));
        });
        out.mulAssign(clear);
        // what stands high stands off: near the flight a round rank is a low one; under floating organs the causeway leaves the playing to them
        if (has('theatre')) out.x.mulAssign(mix(float(1), sstN(RANK.clear - 4, 32, beside), S.step(0.5, shareOf('theatre', wayN(vec2(x, z), float(0.5))))));
        if (has('floating')) out.x.mulAssign(shareOf('floating', wayN(vec2(x, z), float(0.5))).mul(-0.74).add(1));
      });
      return out;
    });
    const sunkN = (e) => min(e, 2.5).add(max(e.sub(2.5), 0).mul(poseA.x));

    // a column by its lattice place: `(its top, its lower end, own number, light)`; one that is not there has its top far under its end
    const NOWHERE = vec4(-99, 99, 0, 0);
    /** One that stands. */
    const stands = Fn(([ix, iy, scale]) => {
      const x = ix.mul(SX).mul(scale).mul(thick).toVar();
      const z = iy.mul(SY).mul(scale).mul(thick).toVar();
      const h = nodes.lattice(ix, iy.add(scale.mul(977))).toVar();
      const h2 = nodes.lattice(ix.add(311), iy).toVar();
      const e = sunkN(env(x, z, h)).toVar();
      const high = sstN(1, 12, e).toVar();
      const rough = has('theatre') ? broken.mul(shareOf('theatre', wayN(vec2(x, z), h)).mul(-0.78).add(1)).toVar() : broken;
      const g = rung(vec2(x, z)).toVar();
      const act = played(x, z).toVar();
      const broke = sstN(0.86, 1, h2).toVar();
      const breathe = sin(U.t.mul(0.35).add(x.mul(0.05)).add(z.mul(0.034))).mul(0.16);
      const y = e.add(h.sub(0.5).mul(high.mul(2.2).mul(rough).add(has('theatre') ? 0.5 : 0.8))).sub(broke.mul(high.mul(4).mul(rough).add(0.35))).toVar();
      // (a stone stands clear of the water or lies under it: no corner alone looks out)
      y.subAssign(sstN(0.7, 0.2, y).mul(1.3));
      return vec4(y.add(g.x.mul(high.mul(2.6).add(0.75))).add(act.x).add(breathe.mul(high.add(0.2))), -60, h, g.y.add(act.y));
    });
    /** One of a floating organ, about its middle: `one` its place `(x, y, z, size)`, `two` `(the turn's sine, up, down, own number)`; a third number has
     * `(the turn's cosine, half its width, half its height, 0)`. They lie in the order of the way, the first behind the camera. `ring` is what the notes do there. */
    const isles = S.uniformArray(Array.from({ length: ISLE.slots * 3 }, () => new T.Vector4(0, -400, 0, 1)), 'vec4');
    const afloat = Fn(([ix, iy, one, two, ring]) => {
      const x = ix.mul(SX / 15).toVar();
      const y = iy.mul(SY / 15 / ISLE.long).toVar();
      const seed = floor(two.w.mul(900)).toVar();
      const h = nodes.lattice(ix.add(seed), iy.add(77)).toVar();
      const h2 = nodes.lattice(ix.add(seed).add(311), iy).toVar();
      const lump = nz(ix.mul(0.21).add(seed), iy.mul(0.12)).sub(0.5);
      const q = length(vec2(x, y)).toVar();
      const g = ring.toVar();
      // tops in steps under round arches, as an organ's case; lower ends like its pipes, long and short in turn, some broken off
      const dome = float(1).sub(pow(min(q, 1), 2.4)).toVar();
      const steps = floor(dome.mul(4).add(lump.mul(2)).add(0.5)).div(4);
      const ranks = arc(iy.div(23).add(two.w)).toVar();
      const top = two.y.mul(steps.mul(0.66).add(0.12).add(ranks.mul(0.2)));
      const low = two.z.mul(pow(max(float(1).sub(q), 0), 0.7).mul(0.6).add(0.2).add(arc(iy.div(15.4).add(two.w.mul(3))).mul(0.22)).add(h2.sub(0.5).mul(broken).mul(0.42))).negate();
      const own = bands.element(S.int(floor(fract(ix.mul(0.11).add(two.w)).mul(RANK.count * 2)))).x.mul(poseA.z).toVar();
      g.addAssign(vec2(own.mul(1.5), own));
      const here = q.add(lump.mul(0.5)).add(h.sub(0.5).mul(0.12)).lessThan(0.93);
      return select(here, vec4(top.add(h.sub(0.5).mul(broken).mul(2.6)).add(g.x.mul(3.2)), min(low.add(g.x.mul(4.5)), -2), h, g.y), NOWHERE);
    });
    /** One that hangs from the roof; `shift` is the nave's own there (one number does for a column and the next). */
    const hung = Fn(([ix, iy, scale, ring, shift]) => {
      const x = ix.mul(SX).mul(scale).mul(thick).toVar();
      const z = iy.mul(SY).mul(scale).mul(thick).toVar();
      const h = nodes.lattice(ix.add(97), iy.add(scale.mul(977))).toVar();
      const h2 = nodes.lattice(ix.add(511), iy).toVar();
      const g = ring.toVar();
      const w = shareOf('cave', wayN(vec2(x, z), h));
      const lift = float(1).sub(w).mul(70);
      // (they come in steps of a hand, so that the roof is made of plates and not of a slope)
      const d = x.sub(kit.line(z)).toVar();
      const a = abs(d.add(shift)).toVar();
      const e = roof(a, z).toVar();
      const plates = floor(e.div(3.2).add(nz(x.mul(0.07), z.mul(0.07)).mul(1.6))).mul(3.2);
      const end = plates.sub(sstN(0.8, 1, h2).mul(broken).mul(5)).add(h.sub(0.5).mul(1.6)).sub(g.x.mul(2.2)).add(lift).toVar();
      const here = riftN(x, z, d).add(h.sub(0.5).mul(3)).lessThan(0).and(a.lessThan(nave.add(11))).and(w.greaterThan(0.02));
      return select(here, vec4(end.add(30), end, h, g.y), NOWHERE);
    });

    const corner = Fn(([ix, iy, scale]) => vec2(
      ix.add(nodes.lattice(ix, iy.add(5003)).sub(0.5).mul(0.62)).mul(SX),
      iy.add(nodes.lattice(ix.add(7001), iy).sub(0.5).mul(1.15)).mul(SY),
    ).mul(scale));

    // a vertex: the corner it stands by, the corner next to it, how far along to that one, and its level (0 the middle of the
    // top, 1 the top's rim, 2 the worn edge, 3 under the edge, 4 half way down, 5 the foot in the joint; of one that hangs 6 its worn
    // lower edge, 7 the rim there, 8 the middle, and 9 its lower end where that has no edge)
    const prism = (levels, ends) => {
      const pos = [];
      const next = [];
      const index = [];
      const n = 12;
      const round0 = levels.length > 2 && ends === 1;
      pos.push(0, 0, 0);
      next.push(...CORNERS[0], 0);
      for (const l of levels) {
        for (let i = 0; i < 6; i++) {
          for (const o of [5, 1]) {
            pos.push(...CORNERS[i], l);
            next.push(...CORNERS[(i + o) % 6], round0 ? 0.14 : 0.001);
          }
        }
      }
      for (let i = 0; i < n; i++) index.push(0, 1 + ((i + 1) % n), 1 + i);
      for (let j = 0; j < levels.length - 1; j++) {
        for (let i = 0; i < n; i++) {
          const a = 1 + j * n + i;
          const b = 1 + j * n + ((i + 1) % n);
          index.push(a, b, a + n, b, b + n, a + n);
        }
      }
      if (ends === 2) {
        const last = pos.length / 3;
        pos.push(0, 0, 8);
        next.push(...CORNERS[0], 0);
        for (let i = 0; i < n; i++) index.push(last, last - n + i, last - n + ((i + 1) % n));
      }
      return geometryOf(T, { position: pos, aNext: [next, 3] }, index);
    };

    /** Whether anything between the levels `low` and `high` over a place is in the picture, with `room` units to spare: out of it is what lies wholly beside
     * or behind it. Half of a patch does, and none of its work is done. */
    const seenN = (x, z, low, high, room) => {
      const M = S.cameraProjectionMatrix.mul(S.cameraViewMatrix);
      const a = M.mul(vec4(x, low, z, 1)).toVar();
      const b = M.mul(vec4(x, high, z, 1)).toVar();
      const r = float(room).mul(2);
      return max(a.x.add(a.w), b.x.add(b.w)).greaterThan(r.negate()).and(max(a.w.sub(a.x), b.w.sub(b.x)).greaterThan(r.negate())).and(max(a.w, b.w).greaterThan(r.negate()));
    };

    const m = kit.material('pipes', { side: T.FrontSide });
    // `(lattice place, scale, kind)`: 0 it stands, -1 it hangs from the roof, 1 and up it is of the floating organ of that slot
    const cell = attribute('aCell', 'vec4');
    const next = attribute('aNext', 'vec3');
    const vN = S.varyingProperty('vec3', 'pN');
    const vA = S.varyingProperty('vec4', 'pA');
    const vB = S.varyingProperty('vec4', 'pB');
    const made = Fn(() => {
      const scale = cell.z;
      const slot = cell.w.sub(1).toVar();
      const isle = cell.w.greaterThan(0.5).toVar();
      const wide = scale.mul(thick).toVar();
      // the camera's own cell, on an even row so an offset keeps its parity
      const X = cell.x.toVar();
      const Y = cell.y.toVar();
      const size = wide.toVar();
      const pillar = vec4(0).toVar();
      const across = vec4(0).toVar();
      const a = positionGeometry.xy;
      const side = a.add(next.xy).toVar();
      const both = (of) => { pillar.assign(of(X, Y)); across.assign(of(X.add(side.x), Y.add(side.y))); };
      const fixed = () => {
        X.addAssign(round(U.cam.x.div(wide.mul(SX * 2))).mul(2));
        Y.addAssign(round(U.cam.z.div(wide.mul(SY * 6))).mul(6));
      };
      const one = vec4(0, 0, 0, 1).toVar();
      const two = vec4(0).toVar();
      const cosine = float(1).toVar();
      const kinds = [];
      if (has('floating')) {
        kinds.push([isle, () => {
          const i = S.int(slot.mul(3)).toVar();
          one.assign(isles.element(i));
          two.assign(isles.element(i.add(1)));
          cosine.assign(isles.element(i.add(2)).x);
          size.assign(one.w.mul(scale));
          pillar.assign(NOWHERE);
          If(seenN(one.x, one.z, one.y.sub(two.z), one.y.add(two.y), one.w.mul(ISLE.reach * 0.75)), () => {
            const ring = rung(one.xz.add(vec2(X.mul(SX), Y.mul(SY)).mul(size))).toVar();
            both((x, y) => afloat(x.mul(scale), y.mul(scale), one, two, ring));
          });
        }]);
      }
      if (has('cave')) {
        kinds.push([cell.w.lessThan(-0.5), () => {
          fixed();
          const spot = vec2(X.mul(SX), Y.mul(SY)).mul(wide).toVar();
          pillar.assign(NOWHERE);
          // (most of the patch lies beside the nave: told by its place alone)
          If(abs(spot.x.sub(kit.line(spot.y))).lessThan(nave.add(17)).and(seenN(spot.x, spot.y, 0, 90, scale.mul(2.5).add(3))), () => {
            const ring = rung(spot).toVar();
            const shift = shiftN(spot.y).toVar();
            pillar.assign(hung(X, Y, scale, ring, shift));
            // (far off nobody sees the joint to the next one)
            If(scale.lessThan(1.5), () => { across.assign(hung(X.add(side.x), Y.add(side.y), scale, ring, shift)); }).Else(() => { across.assign(pillar.add(vec4(0, 6, 0, 0))); });
          });
        }]);
      }
      let chain = null;
      for (const [is, run] of kinds) chain = chain ? chain.ElseIf(is, run) : If(is, run);
      const standing = () => {
        fixed();
        const spot = vec2(X.mul(SX), Y.mul(SY)).mul(wide).toVar();
        pillar.assign(NOWHERE);
        let is = seenN(spot.x, spot.y, -8, 130, scale.mul(2.5).add(3));
        // (what stands far behind the nave's walls is seen by nobody)
        if (has('cave')) is = is.and(abs(spot.x.sub(kit.line(spot.y))).lessThan(nave.add(scale.mul(6).add(26))).or(shareOf('cave', wayN(spot, float(0))).lessThan(0.999)));
        If(is, () => { both((x, y) => stands(x, y, scale)); });
      };
      if (chain) chain.Else(standing); else standing();
      const lv = positionGeometry.z;
      const top0 = lv.lessThan(0.5);
      const plain = lv.greaterThan(8.5).toVar();
      const centre = top0.or(lv.greaterThan(7.5).and(plain.not())).toVar();
      const mid = vec2(X.mul(SX), Y.mul(SY)).mul(size).toVar();
      // the middle of an end has no corner: it borrows the edge of two that are
      const pa = corner(X.add(select(centre, float(1), a.x)), Y.add(select(centre, float(-1), a.y)), size).toVar();
      const pb = corner(X.add(next.x), Y.add(next.y), size).toVar();
      const shrink = select(lv.lessThan(1.5).or(lv.greaterThan(6.5).and(plain.not())), 0.82, select(lv.lessThan(2.5).or(lv.greaterThan(5.5)), 0.935, 0.955));
      const xz = select(centre, mid, mix(mid, mix(pa, pb, next.z), shrink)).toVar();
      const rel = xz.sub(mid).div(size).toVar();
      const own = pillar.z;
      const h2 = fract(own.mul(57.3)).toVar();
      const h3 = fract(own.mul(173.9)).toVar();
      const tilt = vec2(own.sub(0.5), h2.sub(0.5)).mul(sstN(0.8, 1, h3).mul(1.5).mul(broken).add(0.3)).toVar();
      const topY = pillar.x.add(dot(rel, tilt)).toVar();
      const endY = pillar.y.sub(dot(rel, tilt.yx).mul(1.6)).toVar();
      const foot = select(cell.w.lessThan(-0.5), pillar.x, min(across.x, topY).sub(size.mul(1.3))).toVar();
      const y = select(top0, pillar.x.sub(0.09), select(lv.lessThan(1.5), topY, select(lv.lessThan(2.5), topY.sub(0.1).sub(h2.mul(0.13)),
        select(lv.lessThan(3.5), max(topY.sub(0.75), foot), select(lv.lessThan(4.5), mix(topY, foot, 0.5), foot))))).toVar();
      y.assign(select(lv.greaterThan(5.5), select(centre, pillar.y.add(0.3), select(lv.greaterThan(6.5), endY, endY.add(0.18))), y));
      // the wide ones wait under the narrow ones till those end
      const away = length(mid.sub(U.cam.xz)).toVar();
      y.addAssign(select(scale.greaterThan(3), sstN(196, 176, away).mul(-14), select(cell.w.lessThan(-0.5).and(scale.greaterThan(1.5)), sstN(118, 102, away).mul(14), 0)));
      // each side of the prism keeps its own plane; the corner between two is rounded by the vertices' own normals
      const edge = pb.sub(pa).toVar();
      const out = normalize(vec2(edge.y, edge.x.negate())).toVar();
      out.mulAssign(S.sign(dot(out, pa.sub(mid))));
      const flat = normalize(vec3(tilt.x.negate(), 1, tilt.y.negate())).mul(select(lv.greaterThan(5.5), -1, 1));
      const up = select(plain, 0, select(lv.lessThan(1.5).or(lv.greaterThan(6.5)), 1, select(lv.lessThan(2.5).or(lv.greaterThan(5.5)), 0.62, 0)));
      const n = normalize(mix(vec3(out.x, 0, out.y), flat, up)).toVar();
      // how far it stands clear of the column next to it, over its top or under its end
      vA.assign(vec4(y.sub(across.x), topY.sub(y), own, across.y.sub(y)));
      vB.assign(vec4(dot(xz, vec2(out.y.negate(), out.x)).div(scale), pillar.w, S.clamp(cell.w, -1, 1).mul(select(cell.w.lessThan(-0.5).and(scale.greaterThan(1.5)), 2, 1)), select(lv.lessThan(1.5).or(lv.greaterThan(6.5).and(plain.not())), 1, 0)));
      const at = vec3(xz.x, y, xz.y).toVar();
      if (has('floating')) {
        If(isle, () => {
          const [sn, cs] = [two.x, cosine];
          const turned = (p) => vec3(p.x.mul(cs).add(p.z.mul(sn)), p.y, p.z.mul(cs).sub(p.x.mul(sn)));
          at.assign(turned(at).add(one.xyz));
          n.assign(turned(n));
        });
      }
      // (one that is not there has no size)
      at.assign(select(pillar.x.lessThan(pillar.y), vec3(mid.x, -80, mid.y), at));
      vN.assign(n);
      return at;
    });
    const place = made();
    const at = varying(place, 'pAt');
    m.positionNode = place;
    const haze = hazeOf(kit, 'p').of(place);

    // under a roof the day comes through its rifts alone: as patches of sun where a ray to it finds one, as a dim light round them
    const day = vec3(sh.env.sunDir.x, max(sh.env.sunDir.y, 0.62), sh.env.sunDir.z);
    const sunN = sh.env.sunC.mul(sh.env.sunI);
    const dayC = has('cave') ? sunN.mul(max(float(1.7).div(dot(sunN, vec3(0.34)).add(0.02)), 1)) : sunN;
    // what the water and the haze throw back up at the stone
    const under0 = kit.u.colA.mul(0.5).add(kit.u.colB.mul(0.5)).add(sh.env.horC.mul(0.4));
    const backC = under0.mul(float(0.55).div(dot(under0, vec3(0.34)).add(0.04)));
    const roofY = NAVE.roof * (0.55 + 0.45 * P.tall);
    const beneath = (p) => max(float(roofY).sub(p.y), 0);
    const nearN = (p) => exp(min(riftN(p.x, p.z), 0).div(beneath(p).mul(0.42).add(9)));
    const under = (p, near = nearN(p)) => {
      const l = beneath(p).toVar();
      const q = p.xz.add(day.xz.div(day.y).mul(l)).toVar();
      const beam = sstN(-1.5, 2.5, riftN(q.x, q.y).add(l.mul(0.02))).mul(sstN(nave.add(8), nave.sub(2), abs(q.x.sub(kit.line(q.y))))).toVar();
      return [beam, near];
    };
    /** The nave's own air: what the day throws into it hangs between the walls, the more of it the further they are. */
    const airOf = (col, dist, by) => mix(col, backC.mul(0.2).add(dayC.mul(by).mul(0.13)), float(1).sub(exp(dist.mul(-0.0062))).mul(0.62));
    /** A lit point under the roof with `sun` of the sun and `sky` of the sky's light: ./kit.js `light` without what the open sky adds, its rim and its
     * picture in the wet, which cost a sky for every pixel. */
    const lit = (g, sun, sky) => {
      const above = sh.env.ambC.mul(max(g.n.y.mul(0.5).add(0.45), 0)).add(sh.env.zenC.mul(0.9).add(sh.env.horC.mul(0.5)).mul(g.n.y.mul(0.65).add(0.4)))
        .add(sunN.mul(max(dot(g.n, sh.env.sunDir), 0)).mul(g.ao.mul(0.75).add(0.75)));
      const edge = pow(float(1).sub(max(dot(g.n, g.vd.negate()), 0.02)), 5).mul(0.955).add(0.045);
      const dark = g.alb.mul(above).add(g.mirror.mul(edge).mul(g.gloss).mul(float(1).sub(g.rough.mul(0.7)))).mul(g.ao).mul(sky);
      const ndl = max(dot(g.n, normalize(day)), 0);
      const h = normalize(normalize(day).sub(g.vd));
      const shine = pow(max(dot(g.n, h), 0), mix(float(90), float(12), g.rough)).mul(mix(float(1.6), float(0.12), g.rough));
      const hv = U.hero.xyz.sub(g.p);
      const hd = dot(hv, hv).toVar();
      const lamp = U.heroC.mul(U.hero.w).mul(max(dot(g.n, hv.div(pow(hd.add(0.01), 0.5))), 0)).mul(float(90).div(hd.add(90))).mul(g.ao);
      const back = g.alb.mul(backC).mul(1.9).mul(g.n.y.mul(-0.35).add(0.65)).mul(exp(g.p.y.mul(-0.04)).mul(0.75).add(0.36)).mul(g.ao);
      return dark.add(back).add(dayC.mul(g.alb.mul(ndl).mul(2.4).add(shine.mul(sstN(0, 0.2, ndl)))).mul(sun).mul(g.ao.mul(0.6).add(0.4))).add(g.alb.add(0.02).mul(lamp)).add(g.emit);
    };

    // what hangs is lit from the side as well, in the colour of the set that is least like the sky behind it, and light comes out of its joints and
    // out of the open ends of some of its pipes
    const otherC = otherOf(kit, 'p');
    const h2N = (own) => fract(own.mul(57.3));
    const sideN = Fn(() => {
      const d = vec2(sh.env.sunDir.z, sh.env.sunDir.x.negate()).toVar();
      d.mulAssign(select(d.x.mul(P.side).lessThan(0), -1, 1));
      return normalize(vec3(d.x, 0.12, d.y.mul(0.5).add(0.4)));
    });

    // how much of the cave a column has, and how near a rift is: both change over tens of units, so the corners' own do
    const caveK = has('cave') ? varying(vec2(shareOf('cave', wayN(place.xz, float(0.5))), nearN(place)), 'pCave') : null;

    m.colorNode = Fn(() => {
      const V = at.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const n0 = normalize(vN).toVar();
      const upper = sstN(0.35, 0.75, n0.y).toVar();
      const flat = max(upper, sstN(0.35, 0.75, n0.y.negate())).toVar();
      const near = sstN(80, 10, dist).toVar();
      const mid = sstN(210, 60, dist).toVar();
      const own = vA.z;
      // the stone: a side runs in long flutes and is crossed by joints, a top is pitted
      const wallUv = vec2(vB.x.mul(1.4).add(own.mul(91)), at.y.mul(0.34).add(own.mul(37)));
      const uv = mix(wallUv, at.xz.mul(1.1), flat);
      // (each octave of the grain only as far as a pixel still holds it)
      const big = kit.fbm(uv, 2).toVar();
      // (what hangs from the roof is far overhead and in the shade: the finest of its grain is left out)
      const roofed = S.step(vB.z, -0.5).toVar();
      // (in the half dark under the roof the grain ends nearer by)
      const dim = has('cave') ? caveK.x : float(0);
      const third = sstN(dim.mul(-60).add(120), dim.mul(-34).add(70), dist).mul(float(1).sub(roofed)).toVar();
      If(third.greaterThan(0), () => { const o = sh.nd2(uv.mul(4.12).add(31.7)).toVar(); big.assign(mix(big, big.mul(6 / 7).add(o.mul(vec3(1, 4.12, 4.12)).div(7)), third)); });
      // the slow patches of the land, tens of units across, read once for all that follows them: rust, shade and what grows
      const slowN = sh.nd2(vec2(at.x.add(at.y), at.z.sub(at.y)).mul(0.09)).toVar();
      const fine = vec3(0.5, 0, 0).toVar();
      const close = sstN(dim.mul(-18).add(52), dim.mul(-2).add(14), dist).toVar();
      const uvF = uv.mul(vec2(5.3, 4.7)).add(own.mul(13)).toVar();
      If(close.greaterThan(0), () => { fine.assign(mix(fine, kit.fbm(uvF, 2), close)); });
      const finest = sstN(26, 12, dist).mul(float(1).sub(roofed)).toVar();
      If(finest.greaterThan(0), () => { const o = sh.nd2(uvF.mul(4.12).add(11.3)).toVar(); fine.assign(mix(fine, fine.mul(6 / 7).add(o.mul(vec3(1, 4.12, 4.12)).div(7)), finest)); });
      const tan = normalize(vec3(n0.z.negate(), 0.001, n0.x)).toVar();
      const bi = normalize(cross(n0, tan)).toVar();
      const t1 = normalize(mix(tan, vec3(1, 0, 0), flat));
      const t2 = normalize(mix(vec3(0, 1, 0), vec3(0, 0, 1), flat));
      const joints = at.y.add(big.x.mul(0.5)).div(own.mul(1.7).add(1.6)).add(own.mul(9)).toVar();
      const crack = sstN(0.075, 0.012, abs(joints.fract().sub(0.5))).mul(float(1).sub(flat)).mul(mid).toVar();
      const g = big.yz.mul(0.32).mul(mid).add(fine.yz.mul(0.42)).add(vec2(0, crack.mul(joints.fract().sub(0.5).sign()).mul(0.8)));
      const n = kit.bump(n0, t1, t2, g, 0.8).toVar();
      // wet below and in streaks, dry and pale at the worn edges
      const floorWet = sstN(3.2, 0.1, at.y).mul(0.75);
      const streak = float(0).toVar();
      If(flat.lessThan(0.99).and(dist.lessThan(190)).and(roofed.lessThan(0.5)), () => { streak.assign(sstN(0.52, 0.7, sh.nd2(vec2(wallUv.x.mul(2.3), at.y.mul(0.06).add(own.mul(5)))).x.mul(0.7).add(big.x.mul(0.3))).mul(float(1).sub(flat)).mul(sstN(190, 110, dist))); });
      const wet = S.saturate(floorWet.add(streak.mul(P.wet)).add(sstN(0.6, 0.4, big.x).mul(upper).mul(P.wet).mul(0.8))).toVar();
      const stone = mix(vec3(0.052, 0.055, 0.062), vec3(0.15, 0.145, 0.14), sstN(0.25, 0.8, big.x.mul(0.6).add(own.mul(0.35)).add(fine.x.mul(0.2)))).toVar();
      stone.assign(mix(stone, kit.u.colB.mul(0.2).add(0.03), sstN(0.55, 0.78, slowN.x).mul(P.rust * 0.5)));
      const worn = sstN(0.5, 0.05, vA.y).mul(float(1).sub(vB.w)).mul(sstN(0.1, 0.5, own.add(big.x.mul(0.4))));
      stone.mulAssign(worn.mul(1.1).add(1).sub(crack.mul(0.75)).mul(float(1).sub(wet.mul(0.5))));
      // moss, or frost, on the tops, over the edges and down the cracks
      const cover = float(0).toVar();
      If(vB.z.greaterThan(-0.5).and(n0.y.greaterThan(-0.69)), () => {
        const grow = sh.nd2(at.xz.mul(0.17).add(at.y.mul(0.13))).x.mul(0.62).add(big.x.mul(0.38));
        const hold = upper.mul(0.75).add(worn.mul(0.4)).add(crack.mul(0.65)).add(sstN(2.4, 0, vA.y).mul(0.25));
        cover.assign(S.saturate(sstN(mix(float(0.3), float(0.42), near), mix(float(0.75), float(0.58), near), grow.add(fine.x.sub(0.5).mul(0.5)).mul(hold.mul(0.6).add(0.55)).add(sstN(0, 3, at.y).mul(0.06)))).mul(sstN(-0.2, 0.7, at.y)).mul(sstN(-0.7, -0.2, n0.y)));
      });
      // (two kinds of it, each in its own stretches of the land, and here and there a lichen in the scene's third colour)
      const kinds = float(0.5).toVar();
      If(cover.greaterThan(0.01), () => { kinds.assign(sh.nd2(at.xz.mul(0.021).add(vec2(at.y.mul(0.02), 7.3))).x); });
      const lichen = sstN(0.6, 0.74, big.x.mul(0.5).add(own.mul(0.5))).mul(0.55);
      const coat = P.frost ? mix(vec3(0.74, 0.8, 0.88), mix(kit.u.colB, kit.u.colA, sstN(0.4, 0.6, kinds)), 0.16)
        : mix(mix(sh.env.grassC.mul(1.35), sh.env.grassC.mul(0.5).add(kit.u.colA.mul(0.05)), fine.x), mix(kit.u.colB.mul(0.34).add(0.03), kit.u.colAccent.mul(0.42), lichen), max(sstN(0.46, 0.62, kinds), lichen));
      const alb = mix(stone, coat, cover.mul(P.frost ? 0.72 : 0.9)).mul(dayN).toVar();
      // the shade between neighbours, and the light under them
      const deep = max(vA.x, vA.w).toVar();
      const ao = mix(float(1).sub(exp(max(deep.add(0.2), 0).mul(-0.42))).mul(0.86).add(0.14), float(1), flat).mul(float(1).sub(crack.mul(0.6)))
        .mul(mix(float(1), sstN(-0.4, 0.9, slowN.y.mul(0.25).add(0.5)), 0.25)).toVar();
      const below = exp(max(deep.add(0.55), 0).mul(-2.6)).mul(sstN(0.4, 0.12, abs(n0.y))).mul(big.x.mul(1.1).add(fine.x.mul(0.7)).sub(0.1)).toVar();
      // (a side seen edge on, or a slit between two far columns, is thinner than a pixel: no light there)
      below.mulAssign(sstN(0.03, 0.2, abs(dot(n0, vd))).mul(mix(float(1), sstN(-2.2, -0.3, deep), sstN(18, 55, dist))));
      if (has('cave')) below.mulAssign(S.step(-1.5, vB.z));
      const ring = S.saturate(vB.y).toVar();
      // at rest a slow light wanders in the joints, some places of the cliff at a time
      const slow = float(0.12).toVar();
      If(below.greaterThan(0.004).or(vB.z.greaterThan(0.5)), () => { slow.assign(sstN(0.48, 0.78, sh.nd2(vec2(at.x.mul(0.035).add(U.t.mul(0.021)), at.z.mul(0.035).add(at.y.mul(0.05)).sub(U.t.mul(0.034)))).x).mul(1.5).add(0.12)); });
      // (the cross joints open in a few columns alone, and only where they are struck hard: lit in all of them they are a grid)
      const glow = below.mul(ring.mul(2.1).add(U.bass.mul(0.4)).add(slow)).add(crack.mul(sstN(0.5, 1, vB.y)).mul(S.step(0.78, h2N(own))).mul(big.x)).add(ring.mul(ring).mul(0.04)).toVar();
      const lamp = mix(kit.u.colAccent, kit.u.colA, sstN(0.1, 0.9, own)).mul(glow).mul(poseA.w).mul(sstN(260, 60, dist)).toVar();
      if (has('floating')) {
        If(vB.z.greaterThan(0.5), () => {
          const seam = exp(max(deep, 0).mul(-0.55)).mul(sstN(0.45, 0.1, abs(n0.y))).mul(sstN(0.02, 0.25, abs(dot(n0, vd)))).mul(own.mul(1.3).add(0.1));
          const mouth = sstN(0.25, 0.95, n0.y.negate()).mul(sstN(0.45, 0.8, h2N(own)));
          const from = seam.mul(slow.mul(0.5).add(0.3)).mul(0.55).add(mouth.mul(slow.mul(0.4).add(0.55))).mul(ring.mul(0.5).add(1)).mul(min(poseA.w, 1.25));
          lamp.addAssign(otherC.mul(from).mul(0.42).add(alb.add(0.035).mul(otherC).mul(max(dot(n, sideN()), 0)).mul(2.1).mul(ao)).mul(sstN(420, 90, dist)));
        });
      }
      const rough = mix(mix(float(0.82), float(0.2), wet), float(P.frost ? 0.5 : 0.95), cover);
      const point = {
        p: at, n, vd, alb, rough, f0: float(0.045), ao, gloss: wet.mul(0.95).add(0.08).mul(float(1).sub(cover.mul(0.8))),
        thru: coat.mul(sh.env.sunC).mul(sh.env.sunI).mul(cover).mul(pow(max(dot(vd, sh.env.sunDir), 0), 4)).mul(0.35).mul(dayN), emit: lamp,
      };
      if (!has('cave')) return haze.over(kit.light(point), at);
      const w = caveK.x.toVar();
      const col = vec3(0).toVar();
      If(w.lessThan(1), () => { col.addAssign(kit.light(point).mul(float(1).sub(w))); });
      If(w.greaterThan(0), () => { const [beam, by] = under(at, caveK.y); col.addAssign(airOf(lit({ ...point, mirror: backC.mul(1.6).add(dayC.mul(by).mul(0.12)) }, beam, by.mul(0.85).add(0.13)), dist, by).mul(w)); });
      return haze.over(col, at);
    })();

    // the still water between the stones, dark, and in it what stands or hangs over it: the floating organs as long dark shapes, the
    // nave's roof with its rifts
    const waterOf = () => {
      const w = kit.material('pipes-water');
      const spot = vec3(U.cam.x.add(positionGeometry.x), 0, U.cam.z.sub(positionGeometry.y));
      const pw = varying(spot, 'pwAt');
      const far = kit.mistOf(spot, 'pw');
      w.positionNode = spot;
      w.colorNode = Fn(() => {
        const V = pw.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const vd = V.div(dist).toVar();
        const calm = sstN(130, 6, dist).toVar();
        const w1 = kit.fbm(pw.xz.mul(0.35).add(vec2(U.t.mul(0.12), U.t.mul(-0.2))), 2).yz;
        const w2 = vec2(0).toVar();
        If(calm.greaterThan(0.001), () => { w2.assign(kit.fbm(pw.xz.mul(1.9).add(vec2(U.t.mul(-0.33), U.t.mul(0.21))), 2).yz); });
        const n = normalize(vec3(w1.x.mul(0.05).add(w2.x.mul(0.035).mul(calm)).negate(), 1, w1.y.mul(0.05).add(w2.y.mul(0.035).mul(calm)).negate())).toVar();
        const r = S.reflect(vd, n).toVar();
        r.y.assign(abs(r.y).add(0.02));
        const glow = vec3(0).toVar();
        const way = wayN(pw.xz, float(0.5)).toVar();
        const seen = vec3(0).toVar();
        // (under a roof the sky is in the water only where a rift is)
        const gap = float(1).toVar();
        const roofed = float(0).toVar();
        const q0 = vec2(0).toVar();
        let lay = null;
        if (has('cave')) {
          roofed.assign(shareOf('cave', way));
          const q = pw.xz.add(r.xz.mul(float(roofY - 4).div(r.y))).toVar();
          q0.assign(q);
          gap.assign(sstN(-1, 2, riftN(q.x, q.y)).mul(sstN(nave.add(4), nave.sub(6), abs(q.x.sub(kit.line(q.y))))));
        }
        If(gap.greaterThan(0.001).or(roofed.lessThan(1)), () => { seen.assign(sh.skyBase(normalize(r))); });
        if (has('floating')) {
          const w0 = shareOf('floating', way);
          const free = float(1).toVar();
          const joint = float(0).toVar();
          Loop(ISLE.seen, ({ i }) => {
            const e = isles.element(i.mul(3)).toVar();
            const c = e.xyz.sub(pw).toVar();
            // (what the ray passes at more than the organ's length is not in it)
            const b0 = dot(c, r).toVar();
            const miss = c.sub(r.mul(b0));
            If(b0.greaterThan(0).and(dot(miss, miss).lessThan(e.w.mul(e.w).mul(ISLE.reach ** 2))), () => {
              const f = isles.element(i.mul(3).add(1)).toVar();
              const k = isles.element(i.mul(3).add(2)).toVar();
              c.y.addAssign(f.y.sub(f.z).mul(0.5));
              const turn = (q) => vec3(q.x.mul(k.x).sub(q.z.mul(f.x)).div(k.y), q.y.div(k.z), q.x.mul(f.x).add(q.z.mul(k.x)).div(k.y.mul(ISLE.long)));
              const o = turn(c).toVar();
              const d = turn(r).toVar();
              const b = dot(o, d).div(dot(d, d)).toVar();
              const near = length(o.sub(d.mul(max(b, 0)))).toVar();
              const on = sstN(1.02, 0.82, near).mul(S.step(0, b)).toVar();
              free.mulAssign(float(1).sub(on));
              joint.addAssign(on.mul(sstN(0.55, 0.95, nz(c.x.add(near.mul(9)).mul(0.6).add(i.toFloat().mul(9)), pw.z.mul(0.12)))));
            });
          });
          seen.assign(mix(seen, seen.mul(free.mul(0.93).add(0.07)).add(kit.u.colAccent.mul(joint).mul(0.1)), w0));
        }
        if (has('cave')) {
          const w0 = roofed;
          lay = under(pw);
          const [beam, by] = lay;
          // a ray that does not find a rift ends at a wall: stone where the day lies on it, and the light in its joints
          const dx = pw.x.sub(kit.line(pw.z));
          const t = S.clamp(nave.sub(dx.mul(select(r.x.lessThan(0), -1, 1))).div(max(abs(r.x), 0.001)), 0, 400).toVar();
          const hit = pw.add(r.mul(t)).toVar();
          const [sunOn, near] = under(hit);
          const col = floor(hit.z.div(2.1)).toVar();
          const own = nodes.lattice(col, 77).toVar();
          const seam = sstN(0.34, 0.06, abs(hit.z.div(2.1).sub(col).sub(0.5))).mul(S.step(0.72, own)).mul(sstN(150, 30, dist)).mul(0.6).toVar();
          const slow = float(0).toVar();
          If(seam.greaterThan(0.001), () => { slow.assign(sstN(0.48, 0.78, sh.nd2(vec2(hit.x.mul(0.035).add(U.t.mul(0.021)), hit.z.mul(0.035).add(hit.y.mul(0.05)).sub(U.t.mul(0.034)))).x)); });
          const stone = dayC.mul(sunOn.mul(0.36).add(near.mul(0.08))).add(backC.mul(0.12)).mul(own.mul(0.9).add(0.35))
            .add(mix(kit.u.colAccent, kit.u.colA, own).mul(seam).mul(slow.mul(1.5).add(0.1).add(U.bass.mul(0.4))).mul(exp(hit.y.mul(-0.05))));
          const onWall = sstN(roofY - 8, roofY - 20, hit.y).mul(sstN(330, 60, t));
          // (higher up it is the roof's ends, plate by plate)
          const plate = nodes.lattice(floor(q0.x.div(5)), floor(q0.y.div(4))).mul(0.9).add(0.35);
          const over = seen.mul(gap.mul(1.5)).add(backC.mul(0.13).add(dayC.mul(by).mul(0.07)).mul(plate).mul(float(1).sub(gap)));
          seen.assign(mix(seen, mix(over, stone, onWall.mul(float(1).sub(gap))), w0));
          If(beam.greaterThan(0.001), () => { glow.addAssign(dayC.mul(beam).mul(kit.fbm(pw.xz.mul(0.9).add(U.t.mul(0.2)), 2).x.mul(0.2).add(0.07)).mul(w0)); });
        }
        const point = {
          p: pw, n, vd, alb: kit.u.colBase.mul(0.5).add(kit.u.colA.mul(0.03)).mul(0.6), rough: float(0.12), f0: float(0.03), gloss: float(1.15), ao: float(1), mirror: seen, emit: glow, rim: 0.12,
        };
        const col = vec3(0).toVar();
        if (has('cave')) {
          const w0 = shareOf('cave', way).toVar();
          If(w0.lessThan(1), () => { col.addAssign(kit.light(point).mul(float(1).sub(w0))); });
          // (under the roof: what is seen in it, the day where a rift lets it down, and no sky's rim)
          If(w0.greaterThan(0), () => {
            const [beam, by] = lay;
            const edge = pow(float(1).sub(max(dot(n, vd.negate()), 0.02)), 5).mul(0.97).add(0.03);
            const gleam = pow(max(dot(r, normalize(day)), 0), 90).mul(0.5);
            const deep = point.alb.mul(sh.env.zenC.add(sh.env.ambC).add(dayC.mul(beam))).mul(beam.mul(0.8).add(0.03));
            col.addAssign(airOf(deep.add(seen.mul(edge).mul(1.05)).add(dayC.mul(gleam).mul(beam)).add(glow), dist, by).mul(w0));
          });
        } else col.assign(kit.light(point));
        return kit.finish(col, pw, V, dist, far);
      })();
      return kit.mesh(kit.grid(kit.spread(24, -390, 390), kit.spread(28, -60, 390)), w, null, 2);
    };

    // the day in the air under a rift: soft sheets of light that lean with the sun
    const beamsOf = () => {
      const RIFTS = 6;
      const EACH = 5;
      const g = new T.PlaneGeometry(2, 1, 1, 8);
      const b = kit.material('pipes-beams', { transparent: true, additive: true });
      const i = float(S.instanceIndex);
      const j = floor(U.cam.z.div(-NAVE.rift)).sub(1).add(floor(i.div(EACH))).toVar();
      const k = i.mod(EACH).toVar();
      const h = nodes.lattice(j, float(4100).add(off)).toVar();
      const h2 = nodes.lattice(j.mul(7).add(k), 911).toVar();
      const v = j.add(h.mul(0.4).add(0.3)).mul(-NAVE.rift).add(h2.sub(0.5).mul(6)).toVar();
      const d = k.add(0.5).div(EACH).sub(0.5).mul(nave.mul(1.6)).add(h2.sub(0.5).mul(5)).toVar();
      const z = v.sub(d.mul(NAVE.slant)).toVar();
      const down = positionGeometry.y.add(0.5);
      const foot = vec3(kit.line(z).add(d), roofY + 6, z).toVar();
      const axis = normalize(day).toVar();
      const spot = foot.sub(axis.mul(down.mul(roofY + 8)).div(axis.y)).toVar();
      const wide = normalize(cross(axis, spot.sub(cameraPosition)));
      const pb = spot.add(wide.mul(positionGeometry.x).mul(h2.mul(3).add(2.7).add(down.mul(1.8))));
      const q = varying(vec3(positionGeometry.x, down, h2.add(k)), 'pbQ');
      const pv = varying(pb, 'pbAt');
      b.positionNode = pb;
      b.colorNode = Fn(() => {
        const V = pv.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const dust = kit.fbm(vec2(q.x.mul(1.3).add(q.z.mul(7)), pv.y.mul(0.05).add(U.t.mul(0.05))), 2).x;
        const a = pow(max(float(1).sub(q.x.mul(q.x)), 0), 1.6).mul(sstN(0, 0.12, q.y)).mul(sstN(1, 0.35, q.y).mul(0.75).add(0.25)).mul(dust.mul(1.2).add(0.2)).mul(sstN(5, 26, dist)).mul(sstN(330, 120, dist));
        const w = shareOf('cave', wayN(pv.xz, float(0.5)));
        const cast = pow(max(dot(V.div(dist), normalize(day)), 0), 3).mul(0.7).add(0.45);
        return vec4(kit.lib.frost(dayC.mul(0.75).add(sh.env.zenC.mul(0.35)), kit.u.frost).mul(kit.u.fade), a.mul(cast).mul(w).mul(U.bass.mul(0.25).add(0.3)));
      })();
      return kit.mesh(g, b, RIFTS * EACH, 24);
    };

    const patch = (geometry, names, kind = 0) => {
      const lists = names.map((name) => cellsOf(name));
      const cellsN = lists.reduce((sum, l) => sum + l.length / 4, 0);
      const table = kit.table(geometry, 'aCell', cellsN).array;
      let k = 0;
      for (const l of lists) { table.set(l, k); k += l.length; }
      if (kind !== 0) for (let i = 3; i < k; i += 4) table[i] = kind;
      return kit.mesh(geometry, m, cellsN);
    };
    const PLAIN = [2, 5];
    const objects = [
      patch(prism([1, 2, 3, 4, 5], 1), ['near']), patch(prism(PLAIN, 1), ['middle']), patch(prism(PLAIN, 1), ['far']),
      has('floating') || has('cave') ? waterOf() : kit.water('pipes', 0, { deep: 0.6 }),
      kit.birds({ flocks: 2, wing: 0.55, wide: 26, up: (k) => float(17).add(k.mul(11)), ahead: (k) => k.mul(48).add(58), seed: 2.2 }),
    ];
    // what only one of the two builds has, with the build it is for: while that one has no part in the picture it draws no corner. (Its
    // count stays: with another one the renderer makes it a program of its own.)
    const parts = [];
    const partOf = (name, ...list) => { for (const mesh of list) { objects.push(mesh); parts.push([name, mesh.geometry]); } };
    if (has('cave')) {
      partOf('cave', patch(prism([5, 6, 7], 2), ['near'], -1), patch(prism([5, 9], 2), ['roof', 'roofFar'], -1), beamsOf());
    }
    if (has('floating')) {
      const some = (g, name, from, to) => {
        const list = cellsOf(name);
        const each = list.length / 4;
        const table = kit.table(g, 'aCell', each * (to - from)).array;
        for (let c = from; c < to; c++) for (let i = 0; i < each; i++) table.set([list[i * 4], list[i * 4 + 1], list[i * 4 + 2], c + 1], ((c - from) * each + i) * 4);
        partOf('floating', kit.mesh(g, m, each * (to - from)));
      };
      some(prism([1, 2, 6, 7], 2), 'isle', 0, ISLE.fine);
      some(prism([2, 3, 9], 2), 'isle', ISLE.fine, ISLE.far);
      some(prism([2, 9], 2), 'isleFar', ISLE.far, ISLE.slots);
    }

    // the notes: a kick lands under the cliffs, a snare across from it, the hats close by; the strongest band picks how far. Of a song with a beat they
    // are the score's: they rise before they sound and stand on the beat, and run back with the time
    const seen = { kick: 0, snare: 0, hat: 0 };
    const spots = new Map();
    const lone = { band: -1, t: -9, side: 1 };
    let slot = 0;
    const strike = (s, ahead, aside, amp) => {
      const z = s.z - ahead;
      notes.array[slot].set(P.line(z) + aside, z, 0, amp);
      slot = (slot + 1) % NOTES;
    };
    const told = (s, song, reach) => {
      let k = 0;
      const put = (kind, h, ahead, aside, amp) => {
        const key = `${song.run}${kind}${h.n}`;
        let at = spots.get(key);
        if (!at) {
          if (spots.size > 40) spots.delete(spots.keys().next().value);
          const z = s.z - ahead;
          at = [P.line(z) + aside, z];
          spots.set(key, at);
        }
        notes.array[k++].set(at[0], at[1], Math.max(0, h.age), song.strength(h) * amp * landing((h.age + SCORE.leadS) / SCORE.leadS) * P.play.pose[K.push]);
      };
      for (let i = 0; i < 3; i++) { const h = song.kicks[i]; if (h.age < 9) put('k', h, reach, (h.n % 2 ? 1 : -1) * 30, 0.95); else notes.array[k++].z = 99; }
      for (let i = 0; i < 2; i++) { const h = song.snares[i]; if (h.age < 9) put('s', h, reach + 24, (h.n % 2 ? -1 : 1) * 22, 0.85); else notes.array[k++].z = 99; }
      slot = k;
    };
    return {
      objects,
      envelope: env,
      notes,
      played: P.play,
      update(frame, s, pulse, song) {
        const dt = clamp(frame.dt ?? 0, 0, 0.1);
        change.value = s.form;
        big2.value = bigOf(s);
        for (const [name, geometry] of parts) geometry.setDrawRange(0, (P.forms[0] === name ? s.form < 1 : s.form > 0) ? Infinity : 0);
        const { play } = P;
        play.step(song, pulse);
        const p = play.pose;
        poseA.value.set(p[K.high], p[K.stair], p[K.sing], p[K.glow]);
        poseB.value.set(p[K.steps], p[K.gate], p[K.walls], p[K.fan]);
        const { acts } = play;
        poseC.value.set(play.stair, play.hop, acts.drop > 0.02 && song.level > 0 ? acts.age : 99, acts.way);
        dayN.value = p[K.day];
        for (let i = 0; i < RANK.count * 2; i++) bands.array[i].fromArray(play.bands, i * LAG.steps);
        if (has('floating')) {
          const first = firstIsle(P, s.z);
          for (let c = first; c < first + ISLE.slots; c++) {
            const e = isleOf(P, c);
            const k = (c - first) * 3;
            const here = s.form > 0 ? wayAt(s.form, Math.hypot(e.x - s.x, e.z - s.z)) : 0;
            const there = P.forms[0] === 'floating' ? 1 - here : here;
            // (they rise out of the ground and sink into it; those over the way come down from the sky and leave upwards, never through the lane)
            const y = e.y + (1 - there) * (e.over ? 130 : -(e.y + e.up + 20)) + 1.3 * Math.sin(s.t * 0.31 + e.own * 40) + 0.9 * pulse.swing;
            isles.array[k].set(e.x, y, e.z, e.size);
            const yaw = e.yaw + 0.05 * Math.sin(s.t * 0.13 + e.own * 9);
            const tall1 = P.forms[1] === 'floating' ? bigOf(s) : 1;
            isles.array[k + 1].set(Math.sin(yaw), e.up * tall1, e.down * tall1, e.own);
            isles.array[k + 2].set(Math.cos(yaw), e.size * 14, ((e.up + e.down) / 2) * tall1, 0);
          }
        }
        let best = 8;
        if (pulse.bins) for (let i = 8; i < 48; i++) if (pulse.bins[i] > pulse.bins[best]) best = i;
        const reach = 34 + best * 1.4;
        const { counts } = pulse;
        const beaten = song.beat > 0.3 && !song.quiet;
        if (beaten) told(s, song, reach);
        else if (!song.held) {
          for (const v of notes.array) v.z = Math.min(v.z + dt, 99);
          if (counts.kick !== seen.kick) strike(s, reach, (counts.kick % 2 ? 1 : -1) * 30, 0.75 + 0.5 * pulse.bass);
          if (counts.snare !== seen.snare) strike(s, reach + 24, (counts.snare % 2 ? -1 : 1) * 22, 0.8);
          if (counts.hat !== seen.hat && counts.hat % 4 === 0) strike(s, 22 + best * 0.5, ((counts.hat * 7) % 23) - 11, 0.45);
          // in a break one note at a time: the band that is the strongest now, high ones near, low ones far
          if (p[K.high] < 0.7 && pulse.bins && best !== lone.band && pulse.bins[best] * pulse.level > 0.2 && s.t - lone.t > 0.45) {
            strike(s, 60 - best * 0.8, (lone.side = -lone.side) * 15, 0.9);
            Object.assign(lone, { band: best, t: s.t });
          }
        }
        Object.assign(seen, counts);
      },
    };
  },
};
export default land;
