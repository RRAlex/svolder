/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The arches (`land:arches`): great stone arches over black water, in four builds (./arches-plan.js has them and lays every stone): a
// drowned nave, a ruin under the open sky, a round arena with a wheel of stone in its lake, and the nave sunk to the springing of its
// arches. The light comes from below: fires at the foot of the stone, and a snare throws the next one ahead alight, so the light walks
// away with the beat and dies slowly behind it.
//
// Everything of stone is laid of single blocks, each its own size, worn and set a little out of true. A block is an instance with two
// places, its own in each of the visit's two forms, and goes from the one to the other in its own time (`form`). The water shows the
// stone upside down: the same blocks drawn a second time, turned over at its surface and painted onto it, broken by its ripple.

import { lerp, mod } from '../num.js';
import { hash2 } from './noise.js';
import {
  ARENA, CELLS, GREATS, PANELS, QUAY, ROW, SMALLS, STRINGS, SUNK, WALL_ROW, FORMS, arenaOf, finishPlan, ground, lay, own as ownOf, pairOf, proportions, sheet, weights,
} from './arches-plan.js';
import { K, cellForm, createPlay, groundForm, held } from './arches-play.js';
import { createShades } from './shades.js';
import { fireLight, firePlay, fireReach } from '../tsl/pattern-things.js';
import { turnedBy } from '../tsl/lib.js';
import { plays } from '../tsl/pattern.js';

/** The planks of a bridge and the bridges in sight at once; the lamps of a line, and those that float in a cell of the sunken nave. */
const PLANKS = 46;
const BRIDGES = 3;
const LAMPS = 7;
const FLOATS = 5;
const LINES = CELLS * STRINGS;
/** Cells behind the camera. */
const BEHIND = 1;
/** The water of each form: how much of the sky it mirrors straight on, how strongly it ripples. */
const WATERS = Object.freeze([[0.04, 0.8], [0.09, 0.6], [0.15, 0.5], [0.3, 0.32]]);
/** How much of the sky behind us lies on the stone that is turned to us. */
const FILL = 1.5;
/** So many cells, the nearest, have stones worn round, and so many show their small stones in the water. */
const NEAR = 3;
const SEEN = 5;
/** The shapes of a drop's acts: the radius of a ring and the height of its middle, and the radius of the winding stair; a pointed arch's half span, springing height and radius. */
const RING = Object.freeze({ r: 25, y: 11, stair: 28 });
const SPIRE = Object.freeze({ a: 22.5, hs: 13, rho: 43 });
/** How far the water of a sunken nave rises and falls with the bass, units. */
const TIDE = 2.4;
const keptUp = [0, 0];
/** The ground's weights at the state `s`: what the music's change is too small for does not go along (./arches-play.js). */
function groundOf(P, s) {
  const form = s.form ?? 0;
  const far = s.far ?? 1;
  const W = weights(P, groundForm(P, form, far), P.W);
  W.sink -= held(P, form, far, keptUp)[0];
  return W;
}

/** How many times taller than its bed of flame a fire leaps that the pattern strikes. */
const LEAP = 3.6;

export const land = {
  name: 'arches',
  altMax: 17,
  forms: FORMS,
  plan(seed, line, r, forms, mood = null) {
    const P = { off: Math.floor(r() * 400), W: {} };
    Object.assign(P, proportions(mood, r));
    P.pair = pairOf(forms);
    P.line = line;
    P.play = createPlay(seed);
    return finishPlan(P);
  },
  height: (P, s, x, z) => Math.max(0, ground(P, groundOf(P, s), x - P.line(z), z)) + 1.2,
  blocked: (P, s, x, y, z) => y < 74 && (Math.abs(x - P.line(z)) > QUAY + 1 || y > 20),
  solid: (P, s, x, y, z) => y < 74 && (Math.abs(x - P.line(z)) > QUAY + 2.6 || y > 22),
  build(kit, P) {
    const {
      S, T, U, sh, sst: sstN, nodes,
    } = kit;
    const {
      Fn, float, vec2, vec3, vec4, attribute, uniform, positionGeometry, varying, mix, max, min, sin, cos, pow, exp, dot, normalize, length, floor, abs, fract, cross, sqrt, sign,
      cameraPosition, cameraProjectionMatrix, cameraViewMatrix,
    } = S;
    const off = U.seed;
    const shades = createShades(kit);
    const fired = plays('arches') ? (n, own) => firePlay(kit.ctx, n, own) : (_, own) => own;
    const vec4s = (n) => S.uniformArray(Array.from({ length: n }, () => new T.Vector4(0, 0, 0, 0)), 'vec4');
    const fires = vec4s(CELLS);
    const from = vec4s(LINES);
    const to = vec4s(LINES);
    // by the place in the tables, the nearest cell first: its way to the second form, how loose its stones hang, its middle's z, how far its shape has turned;
    // how much of each shape it is; how much higher its walls and its great stones stand than they are laid
    const cells = vec4s(CELLS);
    const shapes = vec4s(CELLS);
    const lifts = vec4s(CELLS);
    const mind = uniform(new T.Vector2(1, 0)); // the day that is left, the swing of the lines
    const stride = uniform(P.stride);
    const weight = uniform(new T.Vector3());
    const theatre = uniform(new T.Vector3(arenaOf(P, 0).z0, P.turn, P.round));
    const still = uniform(new T.Vector2(...WATERS[P.pair[0]]));
    const matter = uniform(new T.Vector4(P.warm, P.moss, 0, 0));
    const li = float(S.instanceIndex);
    const nth = (list, i) => list.element(S.int(i));
    const round9 = (n) => n.sub(floor(n.div(CELLS)).mul(CELLS));
    const fireOf = (n) => nth(fires, round9(n));
    const first = S.round(U.cam.z.div(stride)).add(BEHIND);
    const slotOf = (z) => S.round(z.div(stride));

    // ------------------------------------------------------------------ the stones' places
    /** A cube's surface of `line` places a side; `plain`: a face, its bevels and its corners only. */
    const cube = (line) => {
      const pos = [];
      const index = [];
      for (const [u, v, w] of [[0, 1, 2], [1, 2, 0], [2, 0, 1]]) {
        for (const sgn of [-1, 1]) {
          const base = pos.length / 3;
          const k = line.length;
          for (const b of line) for (const a of line) { const p = [0, 0, 0]; p[u] = a; p[v] = b; p[w] = sgn; pos.push(...p); }
          for (let j = 0; j < k - 1; j++) {
            for (let i = 0; i < k - 1; i++) {
              const a = base + j * k + i;
              if (sgn > 0) index.push(a, a + 1, a + k, a + 1, a + k + 1, a + k); else index.push(a, a + k, a + 1, a + 1, a + k, a + k + 1);
            }
          }
        }
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      g.setIndex(index);
      return g;
    };
    /** A table of `count` rows of `row` numbers for each of the two forms, one buffer, read as `a0`, `a1`... and `b0`, `b1`... */
    const tableOf = (geometry, count, row, array = new Float32Array(count * row * 2)) => {
      const data = new T.InstancedInterleavedBuffer(array, row * 2);
      data.setUsage(T.DynamicDrawUsage);
      for (let k = 0; k < row / 4; k++) {
        geometry.setAttribute(`a${k}`, new T.InterleavedBufferAttribute(data, 4, k * 4));
        geometry.setAttribute(`b${k}`, new T.InterleavedBufferAttribute(data, 4, row + k * 4));
      }
      return data;
    };
    const A = (k) => attribute(`a${k}`, 'vec4');
    const B = (k) => attribute(`b${k}`, 'vec4');
    const spin = turnedBy(S);

    /** A line's curve at `p` (0 to 1): it hangs, sways as one with the bass and ripples in the wind. */
    const hang = (p, k) => {
      const e0 = nth(from, k).toVar();
      const e1 = nth(to, k).toVar();
      const swing = U.swing.mul(0.9).add(mind.y).add(sin(U.t.mul(0.7).add(k.mul(2.3))).mul(0.45)).mul(sin(p.mul(Math.PI))).toVar();
      const spot = (t) => mix(e0.xyz, e1.xyz, t).add(vec3(0, e0.w.mul(t.mul(2).sub(1).pow2().sub(1)).add(sin(t.mul(23).sub(U.t.mul(1.7))).mul(0.12)).add(abs(swing).mul(0.2)), swing));
      return { at: spot(p), along: normalize(spot(p.add(0.01)).sub(spot(p.sub(0.01)))), kind: e1.w };
    };

    /** How far a stone is on its way from the one form to the other: `own` its own number. */
    const way = (own, form) => sstN(own.mul(0.5), own.mul(0.5).add(0.5), form);
    /** On its way a stone keeps `room` clear of the flight line as long as it is no higher than the flight goes. */
    const round = (mid, k, room) => {
      const out = sstN(0, 0.14, k).mul(sstN(1, 0.86, k)).mul(sstN(27, 22, mid.y)).mul(sstN(-9, -5, mid.y)).mul(room);
      mid.x.assign(S.select(mid.x.lessThan(0), min(mid.x, out.negate()), max(mid.x, out)));
    };
    const vN = S.varyingProperty('vec3', 'aN');
    const vL = S.varyingProperty('vec4', 'aL');
    const vF = S.varyingProperty('vec4', 'aF');
    const vS = S.varyingProperty('vec3', 'aS');
    /** A block in place: the world place of a vertex, and what the pixels need of it. */
    const laid = Fn(() => {
      const own = A(0).w;
      const kind = A(2).w;
      const own2 = fract(own.mul(91.7).add(0.37)).toVar();
      const great = S.step(kind, 0.5).toVar();
      const nc = B(2).w.toVar(); // (the cell's place in the tables)
      const cell = nth(cells, nc).toVar();
      const k = way(own, cell.x).toVar();
      const mid = mix(A(0).xyz, B(0).xyz, k).toVar();
      mid.y.addAssign(sin(k.mul(Math.PI)).mul(own2.mul(9).add(3)));
      round(mid, k, 9);
      const up = nth(lifts, nc);
      mid.y.addAssign(mix(up.x, up.y, great));
      const qb = B(1).mul(S.select(dot(A(1), B(1)).lessThan(0), float(-1), float(1)));
      const q = normalize(mix(A(1), qb, k)).toVar();
      const half = mix(A(2).xyz, B(2).xyz, k).toVar();
      const ex = spin(q, vec3(1, 0, 0)).toVar();
      const ey = spin(q, vec3(0, 1, 0)).toVar();
      const ez = spin(q, vec3(0, 0, 1)).toVar();
      // a drop's shapes, all of the great stones: a ring round the way, a pointed arch, rays in a ring, one turn of a winding stair
      const shape = nth(shapes, nc).toVar();
      const much = dot(shape, vec4(1)).mul(great).toVar();
      S.If(much.greaterThan(0.001), () => {
        const j = li.sub(nc.mul(GREATS)).add(0.5).div(GREATS).toVar();
        const a0 = float(1.5 * Math.PI).add(cell.w).toVar();
        const a1 = a0.sub(j.mul(2 * Math.PI)).toVar();
        const e1 = vec2(cos(a1), sin(a1)).toVar();
        const nod = nth(lifts, nc).z.toVar(); // a ring stands turned to one side and then the other
        const nth3 = floor(j.mul(GREATS / 3));
        const a2 = a0.sub(nth3.add(0.5).mul((6 * Math.PI) / GREATS)).toVar();
        const e2 = vec2(cos(a2), sin(a2)).toVar();
        const r2 = j.mul(GREATS).sub(nth3.mul(3)).sub(0.5).mul(6.4).add(RING.r).toVar();
        // the pointed one, from foot to foot
        const { a, hs, rho } = SPIRE;
        const whole = hs + rho * Math.acos((rho - a) / rho);
        const t = j.mul(2).sub(1).toVar();
        const h = float(1).sub(abs(t)).mul(whole).toVar();
        const arc = max(h.sub(hs), 0).div(rho).toVar();
        const s = sign(t).toVar();
        const e3 = vec2(cos(arc).mul(s), sin(arc)).toVar();
        const p3 = vec2(s.mul(S.select(h.lessThan(hs), float(a), cos(arc).mul(rho).add(a - rho))), S.select(h.lessThan(hs), h, sin(arc).mul(rho).add(hs)));
        const w = shape.div(max(much, 0.001)).toVar();
        const middle = vec2(0, RING.y);
        const e0 = vec3(e1.x.mul(cos(nod)), e1.y, e1.x.mul(sin(nod))).toVar();
        const to = vec3(middle.add(e1.mul(RING.stair)).mul(w.w).add(p3.mul(w.y)).add(middle.add(e2.mul(r2)).mul(w.z)), 0).add(vec3(middle, 0).add(e0.mul(RING.r)).mul(w.x)).toVar();
        const out = vec3(e1.mul(w.w).add(e3.mul(w.y)).add(e2.mul(w.z)), 0).add(e0.mul(w.x)).toVar();
        const go = min(much, 1).toVar();
        mid.assign(mix(mid, to.add(vec3(0, 0, cell.z.add(float(0.5).sub(j).mul(stride).mul(w.w)))), go));
        round(mid, go, 9);
        half.assign(mix(half, vec3(2.1, 1.55, 2.4).mul(w.x).add(vec3(2.1, (whole / GREATS) * 0.97, 2.7).mul(w.y)).add(vec3(2.9, 1.15, 2).mul(w.z)).add(vec3(4.1, 1.2, 1.75).mul(w.w)), go));
        // its own axes turn over into the shape's
        const nx = mix(ex, out, go).add(vec3(0.001, 0.002, 0));
        ex.assign(nx.div(max(length(nx), 0.01)));
        const nz = mix(ez.mul(S.select(ez.z.lessThan(0), float(-1), float(1))), vec3(sin(nod).negate().mul(w.x), 0, 1), go);
        const ny = cross(nz, ex).add(vec3(0, 0, w.w.mul(go).mul(-0.32)));
        ey.assign(ny.div(max(length(ny), 0.01)));
        ez.assign(cross(ex, ey));
      });
      // a loose stone hangs beside its place, away from the flight, and turns slowly
      const own3 = fract(own.mul(37.1).add(0.11)).toVar();
      const free = sstN(own3.mul(0.8), own3.mul(0.8).add(0.2), cell.y).mul(S.step(-3, mid.y)).mul(S.step(kind, 1.5)).toVar();
      S.If(free.greaterThan(0.001), () => {
        const away = mid.xy.sub(vec2(0, 6)).toVar();
        mid.addAssign(vec3(away.div(max(length(away), 1)).mul(own2.mul(8).add(2.5)), own2.sub(0.5).mul(9)).mul(free));
        mid.y.addAssign(own.mul(5).add(1.5).add(sin(U.t.mul(0.5).add(own.mul(40))).mul(0.6)).mul(free));
        const turn = own.sub(0.5).mul(3.4).add(sin(U.t.mul(0.21).add(own.mul(17))).mul(0.6)).mul(free).toVar();
        const axis = normalize(vec3(own2.sub(0.5), 0.6, own3.sub(0.5))).toVar();
        const about = (v) => v.mul(cos(turn)).add(cross(axis, v).mul(sin(turn))).add(axis.mul(dot(axis, v).mul(float(1).sub(cos(turn)))));
        ex.assign(normalize(about(ex)));
        ey.assign(normalize(about(ey)));
        ez.assign(cross(ex, ey));
      });
      mid.x.addAssign(kit.line(mid.z));
      S.If(kind.greaterThan(1.5), () => {
        // a bridge's plank: on the curve its ropes hang in, and it swings with them
        const c = hang(A(0).x, A(0).y.add(0.5).floor());
        mid.assign(c.at);
        ex.assign(c.along);
        ey.assign(normalize(vec3(c.along.y.negate(), c.along.x, own.sub(0.5).mul(0.16))));
        ez.assign(cross(ex, ey));
        half.assign(vec3(own.mul(0.16).add(0.5), 0.11, own2.mul(0.22).add(1.75)));
        half.mulAssign(S.select(own.mul(7).fract().greaterThan(0.93).or(c.kind.lessThan(0.75)), 0.001, 1));
      });
      // what is under the water and the ground is not drawn
      half.mulAssign(max(S.step(-1, mid.y.add(max(half.y, half.x))), 0.001));
      // set a little out of true, no two the same size, corners worn round
      ex.assign(normalize(ex.add(ez.mul(own.sub(0.5).mul(0.035)))));
      const h2 = half.mul(vec3(own.mul(0.09).add(0.94), 1, own2.mul(0.08).add(0.94))).toVar();
      const worn = min(own2.mul(own2).mul(0.42).add(0.14), min(h2.x, min(h2.y, h2.z)).mul(0.8)).toVar();
      const p = positionGeometry.mul(h2).toVar();
      const core = S.clamp(p, h2.sub(worn).negate(), h2.sub(worn)).toVar();
      const nl = normalize(p.sub(core)).toVar();
      const chip = sh.nd2(vec2(p.x.add(p.z.mul(1.7)).mul(0.7).add(own.mul(90)), p.y.sub(p.z).mul(0.7).add(own2.mul(90)))).x.sub(0.45).mul(S.select(kind.greaterThan(1.5), 0.03, 0.3));
      const pl = core.add(nl.mul(worn.add(min(chip, 0.1).mul(min(h2.x, 1))))).toVar();
      vN.assign(ex.mul(nl.x).add(ey.mul(nl.y)).add(ez.mul(nl.z)));
      vL.assign(vec4(pl.div(max(h2, 0.01)), own));
      // (the great stones' kind says how much of a shape they are)
      vF.assign(vec4(kind.add(min(much, 1).mul(0.4)), slotOf(mid.z), own2, sign(mid.x.sub(kit.line(mid.z)).add(1e-3))));
      vS.assign(pl);
      return mid.add(ex.mul(pl.x)).add(ey.mul(pl.y)).add(ez.mul(pl.z));
    });
    const vP = S.varyingProperty('vec4', 'pL');
    const vC = S.varyingProperty('vec4', 'pC');
    /** A vertex of a piece of wall. */
    const walled = Fn(() => {
      const own = A(0).w;
      const nc = min(floor(li.div(PANELS)), CELLS - 1).toVar();
      const cell = nth(cells, nc).toVar();
      const k = way(own, cell.x).toVar();
      const mid = mix(A(0).xyz, B(0).xyz, k).toVar();
      round(mid, k, 17);
      mid.y.addAssign(nth(lifts, nc).x);
      const q = normalize(mix(A(1), B(1).mul(S.select(dot(A(1), B(1)).lessThan(0), float(-1), float(1))), k)).toVar();
      const size = mix(A(2), B(2), k).toVar();
      const across = positionGeometry.x.mul(size.x).toVar();
      const up = positionGeometry.y.mul(size.y).toVar();
      const p = mid.add(spin(q, vec3(across, up, 0))).toVar();
      p.x.addAssign(kit.line(p.z));
      vP.assign(vec4(across, up, own, size.x));
      // (it crumbles from its top as its stones leave)
      vC.assign(vec4(mix(A(3).xy, B(3).xy, k).mul(cell.y.mul(own.mul(0.25).add(0.7)).oneMinus()), size.zw));
      vN.assign(spin(q, vec3(0, 0, 1)));
      return p;
    });
    /** Whether a piece of wall has stone at the place: 1 inside, falling to 0 over its opening and its broken edge. */
    const wallAt = () => {
      const x = vP.x;
      const y = vP.y;
      const r = S.select(y.lessThan(vC.z), abs(x), length(vec2(x, y.sub(vC.z)))).toVar();
      const edge = mix(vC.x, vC.y, x.div(vP.w).mul(0.5).add(0.5));
      const over = edge.sub(y).toVar();
      S.If(over.lessThan(3), () => { over.addAssign(kit.fbm(vec2(x.mul(0.22).add(vP.z.mul(77)), y.mul(0.22)), 2).x.sub(0.5).mul(5)); });
      return { open: r.sub(vC.w.add(0.1)), over, r };
    };

    // ------------------------------------------------------------------ the stone
    /** The light in the joints of a drop's shapes: up on each beat. */
    const glowing = exp(U.play.beat.x.mul(-2.6)).mul(0.6).add(0.12);
    const flameC = mix(shades.other.mul(0.8), vec3(1, 0.56, 0.24), 0.55);
    /** The fire of the slot `n` on the side `s`: its place, and how high it leaps. */
    const firePos = (n, s) => { const f = fireOf(n); return vec4(kit.line(f.z).add(s.mul(f.x)), f.y, f.z, burn.leap(n)); };
    const flicker = (n) => sin(U.t.mul(7.3).add(n.mul(5))).mul(sin(U.t.mul(11.9).add(n.mul(9)))).mul(0.07).add(1);
    const burn = fireLight(kit.ctx, flameC);
    const powerOf = (n) => burn.power(n, fireOf(n).w.mul(flicker(n)));
    /** The stone's own colour from its broad grain `big` and its tone. */
    const stoneOf = (big, tone, more = float(0)) => {
      const c = mix(vec3(0.115, 0.11, 0.105), vec3(0.3, 0.28, 0.25), S.saturate(big.mul(0.7).add(tone.mul(0.45)).add(more).sub(0.2))).toVar();
      return mix(c, c.mul(kit.u.colB.mul(0.9).add(0.35)), matter.x.mul(0.4).add(0.25));
    };
    const lampOn = (at, n, fire, power, alb, ao) => {
      const toF = fire.xyz.sub(at).toVar();
      const d2 = dot(toF, toF).toVar();
      const face = S.saturate(dot(n, toF.div(sqrt(d2.add(0.01)))).mul(0.75).add(0.25));
      return flameC.mul(alb.add(0.02)).mul(face).mul(power).mul(fireReach(S, fire.w, d2)).mul(ao);
    };
    // the searchlights of ./mix-stand.js: `(x, y, z, light)` and `(its direction, how wide it opens)` of each; and the arch they are turned to: `(middle, z,
    // half span, springing height)` and the radius of its arcs
    const torch = kit.over.held ? {
      at: S.uniformArray([0, 1, 2].map(() => new T.Vector4()), 'vec4'), way: S.uniformArray([0, 1, 2].map(() => new T.Vector4(0, 1, 0, 0)), 'vec4'),
      arch: S.uniformArray([0, 1, 2].map(() => new T.Vector4(0, 0, 20, 20)), 'vec4'), round: uniform(new T.Vector3(20, 20, 20)),
    } : null;
    /** Their light at `at`, where the arch does not stand before it: `n` null for all of it, whichever way it comes. */
    const torchOn = (at, n) => {
      const sum = vec3(0).toVar();
      [kit.u.colA, kit.u.colB, kit.u.colAccent].forEach((tint, i) => {
        const L = torch.at.element(i).toVar();
        const D = torch.way.element(i).toVar();
        const arch = torch.arch.element(i).toVar();
        const rho = [torch.round.x, torch.round.y, torch.round.z][i];
        const v = at.sub(L.xyz).toVar();
        const along = dot(v, D.xyz).toVar();
        S.If(along.greaterThan(0).and(L.w.greaterThan(0.01)), () => {
          const off = length(v.sub(D.xyz.mul(along))).div(along.mul(D.w).add(1.1)).toVar();
          const t = arch.y.sub(L.z).div(min(at.z.sub(L.z), -0.01)).toVar();
          const q = L.xyz.add(v.mul(t)).toVar();
          const u = abs(q.x.sub(arch.x)).toVar();
          const out = S.select(q.y.greaterThan(arch.w), length(vec2(max(u.sub(arch.z).add(rho), 0), q.y.sub(arch.w))).sub(rho), u.sub(arch.z)).toVar();
          const shade = sstN(-2.6, -1.8, out).mul(sstN(2.8, 2, out)).mul(S.step(0, t)).mul(sstN(0.99, 0.94, t));
          const face = n ? S.saturate(dot(n, normalize(v)).mul(-0.85).add(0.15)) : float(1);
          sum.addAssign(tint.mul(exp(off.mul(off).mul(-1.1))).mul(L.w).mul(face).mul(shade.oneMinus()).mul(float(1.3).div(along.div(70).add(1))));
        });
      });
      return sum;
    };
    const masonry = ({ at, n0, own, tone, grain, edge, vd, dist, fire, power, wood = float(0), wild = float(0), seam = null }) => {
      const near = sstN(75, 10, dist).toVar();
      const w = abs(n0).toVar();
      const uv = S.select(w.y.greaterThan(0.6), grain.xz, S.select(w.x.greaterThan(w.z), grain.zy, grain.xy)).toVar();
      const big = kit.fbm(uv.mul(0.55).add(own.mul(43)), 3).toVar();
      const pit = vec3(0.5, 0, 0).toVar();
      S.If(near.greaterThan(0.001), () => { pit.assign(mix(pit, kit.fbm(uv.mul(3.6).add(own.mul(71)), 3), near)); });
      const t1 = normalize(cross(vec3(0.02, 1, 0.01), n0)).toVar();
      const t2 = normalize(cross(n0, t1)).toVar();
      const n = kit.bump(n0, t1, t2, big.yz.mul(0.4).add(pit.yz.mul(0.34)), 0.8).toVar();
      const stone = stoneOf(big.x, tone, pit.x.mul(0.25)).toVar();
      // (the broad grain is the third octave of the stains and of the moss)
      const third = (p, turn) => kit.fbm(p, 2, turn).x.mul(6 / 7).add(big.x.div(7));
      const stain = third(vec2(at.x.add(at.z).mul(0.5), at.y.mul(0.06)), 0.1);
      stone.mulAssign(sstN(0.62, 0.4, stain).mul(0.45).add(0.55));
      const damp = sstN(7, 0.5, at.y.sub(big.x.mul(4))).toVar();
      const mossK = sstN(0.5, 0.66, third(at.xz.mul(0.16).add(at.y.mul(0.13))).add(n0.y.mul(0.16)).add(damp.mul(0.08)).add(matter.y.mul(0.08).sub(0.03)).add(wild.mul(0.22))).mul(float(1).sub(wood)).toVar();
      const alb = mix(stone.mul(damp.mul(-0.45).add(1)), sh.env.grassC.mul(pit.x.mul(0.9).add(0.35)), mossK.mul(0.85)).toVar();
      alb.assign(mix(alb, vec3(0.085, 0.06, 0.042).mul(big.x.add(0.5)), wood));
      const ao = edge.mul(big.x.mul(0.45).add(0.68)).toVar();
      const lamp = lampOn(at, n, fire, power, alb, ao).toVar();
      if (torch) lamp.addAssign(torchOn(at, n).mul(alb.add(0.03)).mul(ao).mul(70));
      // what the sun leaves in shade and is turned to us has the sky behind us: the carving is seen
      const turned = max(dot(n, vd.negate()), 0).toVar();
      const fill = alb.mul(mix(sh.env.ambC, sh.env.midC, 0.45)).mul(turned.mul(turned)).mul(float(1).sub(S.saturate(dot(n, sh.env.sunDir).mul(1.6)))).mul(ao.mul(ao)).mul(FILL);
      return kit.light({
        p: at, n, vd, alb, rough: mix(float(0.86), float(0.34), damp), ao, gloss: damp.mul(0.5).add(0.05), mirror: mix(sh.env.horC, sh.env.midC, S.saturate(n.y.mul(0.5).add(0.5))), emit: (seam ? lamp.add(shades.other.mul(seam)) : lamp).div(mind.x).add(fill),
      }).mul(mind.x);
    };
    /** The ripple of the water at `p`: its slope. */
    const ripple = (p, dist) => {
      const calm = sstN(130, 6, dist);
      const w1 = kit.fbm(p.xz.mul(0.35).add(vec2(U.t.mul(0.12), U.t.mul(-0.2))), 3).yz;
      const w2 = kit.fbm(p.xz.mul(1.9).add(vec2(U.t.mul(-0.33), U.t.mul(0.21))), 2).yz;
      // a kick runs out over the water as a ring
      const { kick, beat } = U.play;
      const v = p.xz.sub(U.cam.xz).toVar();
      const r = max(length(v), 1).toVar();
      const front = kick.x.mul(62).add(9);
      const gap = r.sub(front).div(front.mul(0.03).add(2.4)).toVar();
      const ring = v.div(r).mul(sin(gap.mul(2.2)).mul(exp(gap.mul(gap).negate())).mul(kick.y.mul(beat.w)).mul(exp(max(kick.x, 0).mul(-1.5))).mul(S.step(0, kick.x)).mul(0.11));
      return w1.mul(0.05).add(w2.mul(0.035).mul(calm)).mul(still.y.negate()).add(ring);
    };
    /** The fires in the water. */
    const glow = (p, dist, vd, n) => {
      const r = S.reflect(vd, n).toVar();
      const sum = vec3(0).toVar();
      const base = S.ceil(p.z.div(stride)).toVar();
      for (let k = 0; k < 4; k++) {
        const slot = base.sub(k).toVar();
        const f = fireOf(slot).toVar();
        const t = f.z.sub(p.z).div(min(r.z, -0.02)).toVar();
        const x = p.x.add(r.x.mul(t)).sub(kit.line(f.z)).toVar();
        const y = abs(r.y).mul(t).toVar();
        const fx = abs(x).sub(f.x).toVar();
        const soft = t.mul(0.03).add(0.9).toVar();
        sum.addAssign(flameC.mul(powerOf(slot)).mul(exp(fx.mul(fx).div(soft.mul(soft)).negate())).mul(exp(abs(y.sub(f.y)).div(burn.leap(slot).mul(3).add(1)).mul(-0.3))).mul(0.9).mul(sstN(240, 100, dist)).mul(S.step(0, t)));
      }
      return sum;
    };

    /** The black water at `p`, with `mirror` in it (null: the sky). */
    const waterAt = (p, dist, vd, slope, mirror) => {
      const n = normalize(vec3(slope.x, 1, slope.y)).toVar();
      return kit.light({
        p, n, vd, alb: kit.u.colBase.mul(0.5).add(kit.u.colA.mul(0.03)).mul(0.3), rough: float(0.12), f0: still.x, gloss: float(1.15), mirror, emit: torch ? glow(p, dist, vd, n).add(torchOn(p, null).mul(0.16)) : glow(p, dist, vd, n),
      });
    };

    /** The water at `p` where `stone` is mirrored in it: neither the sun nor the sky lies on it there. */
    const stoneIn = (p, dist, vd, slope, stone) => {
      const n = normalize(vec3(slope.x, 1, slope.y)).toVar();
      const flat = float(1).sub(max(dot(n, vd.negate()), 0.02)).toVar();
      const fres = still.x.add(float(1).sub(still.x).mul(pow(flat, 5)));
      const own = kit.u.colBase.mul(0.5).add(kit.u.colA.mul(0.03)).mul(0.3).mul(sh.env.ambC.add(sh.env.zenC.mul(0.9)).add(sh.env.horC.mul(0.5)));
      return own.add(stone.mul(fres).mul(1.05)).add(sh.fogCol(vd).mul(pow(flat, 3)).mul(0.3)).add(glow(p, dist, vd, n));
    };

    /** The material `name` of what `place` puts there, and with `mirror` the same upside down in the water: `seen(at, vd, dist)` its colour
     * near by, `sketch(at)` its albedo and normal as the water shows it. */
    const twice = (name, place, seen, sketch, side) => {
      const m = kit.placed(name, place(), (at, V, dist, vd, mist) => shades.finish(seen(at, vd, dist), at, V, dist, mist), { side });
      const w = kit.material(`${name}-water`, { side: side === T.FrontSide ? T.BackSide : side });
      const r0 = place().toVar();
      const real = vec3(r0.x, max(r0.y, 0), r0.z).toVar();
      const rat = varying(real, `${name}RAt`);
      const cy = max(cameraPosition.y, 0.3);
      const turned = vec3(real.x, real.y.negate(), real.z);
      const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(turned, 1))).toVar();
      // painted onto the water: the place on the screen is the turned stone's, the depth the surface's, the nearer stones a little over the others
      const lift = exp(length(real.xz.sub(cameraPosition.xz)).mul(-0.012)).mul(0.24).add(0.03);
      const share = cy.sub(lift).div(cy.add(real.y)).toVar();
      const on = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(cameraPosition.add(turned.sub(cameraPosition).mul(share)), 1)));
      w.vertexNode = vec4(clip.xy, on.z.div(share), clip.w);
      const wMist = kit.mistOf(cameraPosition.add(turned.sub(cameraPosition).mul(share)), `${name}R`);
      w.colorNode = Fn(() => {
        const down = vec3(rat.x, rat.y.negate(), rat.z).sub(cameraPosition).toVar();
        const far = length(down).toVar();
        const q = cameraPosition.add(down.mul(cy.div(cy.add(rat.y)))).toVar();
        const V = q.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const vd = V.div(dist).toVar();
        const slope = ripple(q, dist).toVar();
        // the ripple breaks the picture into lines, the more the higher the stone stands over its foot
        S.Discard(slope.x.add(slope.y.mul(1.6)).mul(rat.y.mul(0.5).add(2)).greaterThan(0.42));
        const { alb, nrm, ao, slot, s } = sketch(rat, far);
        const up = vec3(vd.x, vd.y.negate(), vd.z);
        const sun = sh.env.sunC.mul(sh.env.sunI);
        const lit = alb.mul(sun.mul(max(dot(nrm, sh.env.sunDir), 0)).mul(1.2).add(sh.env.ambC.mul(nrm.y.mul(0.4).add(0.6))).add(sh.env.light2C.mul(0.15)).add(sh.env.horC.mul(0.25))).mul(ao)
          .add(lampOn(rat, nrm, firePos(slot, s), powerOf(slot), alb, ao)).toVar();
        const stone = sh.fog(lit, up.mul(far), far, rat.y, float(0.12));
        return shades.finish(stoneIn(q, dist, vd, slope, stone), q, V, dist, wMist);
      })();
      return [m, w];
    };

    const blockSketch = (at) => {
      const slot = S.round(vF.y).toVar();
      const big = kit.fbm(vS.xy.add(vS.z).mul(0.5).add(vL.w.mul(43)), 2).x;
      return { alb: stoneOf(big, vF.z).mul(sstN(6, 0, at.y).mul(-0.45).add(1)), nrm: normalize(vN), ao: float(0.8), slot, s: vF.w };
    };
    const [bm, bw] = twice('masonry', laid, (at, vd, dist) => {
      const slot = S.round(vF.y).toVar();
      const l = abs(vL.xyz).toVar();
      const e = max(max(min(l.x, l.y), min(l.y, l.z)), min(l.x, l.z));
      // (only a shape of a drop has light in its joints)
      const seam = float(0).toVar();
      S.If(vF.x.greaterThan(0.001).and(vF.x.lessThan(0.45)), () => { seam.assign(glowing.mul(pow(S.saturate(l.y), 7)).mul(kit.fbm(vS.xz.mul(0.7).add(vL.w.mul(31)), 2).x.mul(1.3).add(0.1)).mul(vF.x.mul(2.5))); });
      return masonry({
        at, n0: normalize(vN), own: vL.w, tone: vF.z, grain: vS, edge: sstN(1.02, 0.86, e).mul(0.75).add(0.25), vd, dist, seam,
        fire: firePos(slot, vF.w), power: powerOf(slot).mul(S.select(vF.x.greaterThan(0.5), 0.6, 1)), wood: S.step(1.5, vF.x), wild: weight.x.mul(0.5),
      });
    }, blockSketch, T.FrontSide);

    // worn round near by; far off and in the water's mirror a stone is its eight corners
    const greatG = cube([-1, -0.86, 0, 0.86, 1]);
    const smallG = cube([-1, -0.8, 0.8, 1]);
    const [greatM, farG, smallM] = [cube([-1, 1]), cube([-1, 1]), cube([-1, 1])];
    const like = (g, data) => { for (const key of ['a0', 'a1', 'a2', 'b0', 'b1', 'b2']) g.setAttribute(key, data.getAttribute(key)); };
    const greatT = tableOf(greatG, CELLS * GREATS, ROW);
    like(greatM, greatG);
    // the bridges' planks first, then the cells: the nearest are drawn with `smallG`, the rest with `farG` out of the same numbers
    const PLANKED = BRIDGES * PLANKS;
    const smalls0 = new Float32Array((PLANKED + CELLS * SMALLS) * ROW * 2);
    const smallT = tableOf(smallG, 0, ROW, smalls0.subarray(0, (PLANKED + NEAR * SMALLS) * ROW * 2));
    const farT = tableOf(farG, 0, ROW, smalls0.subarray((PLANKED + NEAR * SMALLS) * ROW * 2));
    const allT = tableOf(smallM, 0, ROW, smalls0.subarray(PLANKED * ROW * 2, (PLANKED + SEEN * SMALLS) * ROW * 2));
    const greats = kit.mesh(greatG, bm, CELLS * GREATS);
    const smalls = kit.mesh(smallG, bm, PLANKED + NEAR * SMALLS);
    const fars = kit.mesh(farG, bm, (CELLS - NEAR) * SMALLS);

    // the wall between the openings: coursed stone, broken along its top
    const wallG = kit.grid(Float32Array.from([-1, 1]), Float32Array.from([0, 1]));
    const wallT = tableOf(wallG, CELLS * PANELS, WALL_ROW);
    const cutOut = () => { const c = wallAt(); S.Discard(c.open.lessThan(0).or(c.over.lessThan(0))); return c; };
    const [pm, pw] = twice('spandrel', walled, (at, vd, dist) => {
      const { r, over } = cutOut();
      const row = vP.y.div(1.25).toVar();
      const col = vP.x.div(2.7).add(floor(row).mul(0.5)).add(vP.z.mul(9)).toVar();
      const own = nodes.lattice(floor(col), floor(row).add(floor(vP.z.mul(200))));
      const gap = max(sstN(0.42, 0.5, abs(fract(row).sub(0.5))), sstN(0.45, 0.5, abs(fract(col).sub(0.5)))).mul(sstN(110, 30, dist));
      const slot = slotOf(at.z).toVar();
      const n0 = normalize(vN).toVar();
      return masonry({
        at, n0: S.select(dot(n0, vd).greaterThan(0), n0.negate(), n0), own, tone: own, grain: at, edge: float(1).sub(gap.mul(0.7)).mul(sstN(0, 2.4, r.sub(vC.w)).mul(0.4).add(0.6)).mul(sstN(-0.1, 0.5, over).mul(0.4).add(0.6)), vd, dist,
        fire: firePos(slot, sign(at.x.sub(kit.line(at.z)))), power: powerOf(slot).mul(0.6), wild: weight.x.mul(0.5),
      });
    }, (at) => {
      cutOut();
      const nrm = normalize(vN).toVar();
      const big = kit.fbm(at.zy.add(at.x).mul(0.4), 2).x;
      return { alb: stoneOf(big, big).mul(0.8), nrm: S.select(dot(nrm, at.sub(cameraPosition)).greaterThan(0), nrm.negate(), nrm), ao: float(0.75), slot: slotOf(at.z), s: sign(at.x.sub(kit.line(at.z))) };
    }, T.DoubleSide);
    const panels = kit.mesh(wallG, pm, CELLS * PANELS);

    // ------------------------------------------------------------------ the ground (./arches-plan.js `edge` and `ground`)
    const n2 = (x, z) => kit.exact(vec2(x, z)).x;
    const shore = Fn(([s, z]) => {
      const wild = weight.x.mul(n2(z.mul(0.021).add(off), s.mul(9).add(40)).mul(15).add(n2(z.mul(0.083).add(off), s.mul(9).add(60)).mul(5)));
      const t = z.sub(theatre.x).div(theatre.y).toVar();
      const m = t.sub(floor(t)).sub(0.5).mul(theatre.y).toVar();
      const r = theatre.z.sub(10);
      return wild.add(weight.y.mul(max(sqrt(max(r.mul(r).sub(m.mul(m)), 0)).sub(QUAY), 0))).add(QUAY);
    });
    const floorAt = Fn(([d, u, z]) => {
      const a = abs(d).toVar();
      const h = sstN(-0.8, 0.4, u).mul(3.7).sub(2.4).toVar();
      h.assign(mix(h, n2(d.mul(0.06).add(off), z.mul(0.06)).mul(2.4).add(3.3).mul(sstN(-8, 7, u)).sub(2.6), weight.x));
      h.addAssign(sstN(2.3, 2.5, u).add(sstN(4.5, 4.7, u)).add(sstN(6.7, 6.9, u)).mul(0.62).mul(weight.y));
      h.addAssign(n2(d.mul(0.2).add(off), z.mul(0.2)).mul(0.5).mul(sstN(0, 3, u)));
      const far = weight.y.mul(theatre.z.sub(30)).add(weight.z.mul(6)).add(46).toVar();
      h.addAssign(sstN(far, far.add(84), a).mul(n2(d.mul(0.022).add(off), z.mul(0.022)).mul(34).add(10)).mul(weight.x.mul(-0.5).add(1)));
      // the paving's slabs do not lie quite level
      const slab = nodes.lattice(floor(d.div(3.1)), floor(z.div(2.6))).sub(0.5).mul(0.105).mul(sstN(0, 1, u)).mul(float(1).sub(weight.x));
      return h.add(slab).sub(weight.z);
    });
    const qz = kit.rowZ(positionGeometry.y, 5.2);
    const qu = positionGeometry.x;
    const quayOf = (s, name) => {
      const lay2 = (u, z) => { const d = shore(float(s), z).add(u).mul(s).toVar(); return vec3(kit.line(z).add(d), floorAt(d, u, z), z); };
      const g0 = lay2(qu, qz);
      const ga = varying(g0, `${name}At`);
      const gN = varying(kit.normalOf(lay2, qu, qz, float(0.4), float(0.4)).mul(s), `${name}N`);
      const gU = varying(qu, `${name}U`);
      const gMist = kit.mistOf(g0, name);
      const m = kit.material(name);
      m.positionNode = g0;
      m.colorNode = Fn(() => {
        const V = ga.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const vd = V.div(dist).toVar();
        const d = ga.x.sub(kit.line(ga.z)).toVar();
        const u = d.div(3.1);
        const v = ga.z.div(2.6);
        const own = nodes.lattice(floor(u), floor(v)).toVar();
        const paved = sstN(29, 21, gU).mul(float(1).sub(weight.x.mul(sstN(0.25, 0.4, own.add(0.2))))).toVar();
        const gap = max(sstN(0.44, 0.5, abs(fract(u).sub(0.5))), sstN(0.43, 0.5, abs(fract(v).sub(0.5)))).mul(paved).mul(sstN(80, 25, dist)).toVar();
        const slot = slotOf(ga.z.sub(4.6)).toVar();
        const col = masonry({
          at: ga, n0: normalize(gN), own: own.mul(paved), tone: own, grain: ga, edge: float(1).sub(gap.mul(0.8)), vd, dist, fire: firePos(slot, float(s)), power: powerOf(slot), wild: weight.x,
        });
        return shades.finish(col, ga, V, dist, gMist);
      })();
      const us = [-1.6, -0.8, -0.5, -0.2, 0.1, 0.4, 1.2, 2.2, 2.3, 2.5, 2.6, 3.5, 4.4, 4.5, 4.7, 4.8, 5.7, 6.6, 6.7, 6.9, 7];
      for (let x = 7.9; x < 28; x += 0.9) us.push(x);
      for (let x = 28.6; x < 290; x = (x + 15.5) * 1.07 - 15.5) us.push(x);
      return kit.mesh(kit.grid(Float32Array.from(us), kit.rows([[-14, 90, 1.3], [90, 180, 2.6], [180, 380, 5.2]])), m);
    };
    const quays = [quayOf(1, 'quay'), quayOf(-1, 'quay2')];

    // the black water: the fires stand in it, the sky, and over it the stone is painted upside down (`twice`)
    const wm = kit.material('arches-water');
    const w0 = vec3(U.cam.x.add(positionGeometry.x), 0, U.cam.z.sub(positionGeometry.y));
    const wat = varying(w0, 'wAt');
    const wat0 = kit.mistOf(w0, 'w');
    wm.positionNode = w0;
    wm.colorNode = Fn(() => {
      const V = wat.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      return shades.finish(waterAt(wat, dist, vd, ripple(wat, dist).toVar(), null), wat, V, dist, wat0);
    })();
    const water = kit.mesh(kit.grid(kit.spread(24, -390, 390), kit.spread(28, -60, 390)), wm, null, 2);
    const mirrored = [kit.mesh(greatM, bw, CELLS * GREATS), kit.mesh(smallM, bw, SEEN * SMALLS), kit.mesh(wallG, pw, CELLS * PANELS)];

    // ------------------------------------------------------------------ ropes, lamps and flames
    const rm = kit.material('ropes');
    const r0 = Fn(() => {
      const line = floor(li.div(4)).toVar();
      const j = li.mod(4).toVar();
      const c = hang(positionGeometry.y, line);
      const bridge = S.step(0.75, c.kind);
      const rail = S.step(1.5, j);
      const s2 = j.mod(2).mul(2).sub(1).mul(bridge);
      const w = positionGeometry.x.mul(Math.PI);
      const rr = mix(float(0.1), float(0.085), rail).mul(S.select(c.kind.lessThan(0.25).or(bridge.lessThan(0.5).and(j.greaterThan(0.5))), 0, 1));
      const high = rail.mul(mix(float(2.5), float(3.4), positionGeometry.y.mul(2).sub(1).pow2())).mul(bridge);
      return c.at.add(vec3(cos(w).mul(rr), sin(w).mul(rr).add(high), s2.mul(1.85).add(cos(w).mul(rr))));
    })();
    const ra = varying(r0, 'oAt');
    rm.positionNode = r0;
    rm.colorNode = Fn(() => {
      const V = ra.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const twist = sin(ra.x.mul(17).add(ra.y.mul(9))).mul(0.25).add(0.75).mul(sstN(60, 20, dist).mul(0.5).add(0.5));
      const col = vec3(0.07, 0.055, 0.04).mul(twist).mul(sh.env.ambC.mul(1.2).add(sh.env.sunC.mul(sh.env.sunI).mul(0.7)));
      return shades.finish(col, ra, V, dist, float(0));
    })();
    const ropes = kit.mesh(kit.grid(kit.spread(5, -1, 1), kit.spread(40, 0, 1)), rm, LINES * 4);

    const HUNG = LINES * LAMPS;
    const FLOAT = CELLS * FLOATS;
    const lampPos = (i) => {
      const hung = i.lessThan(HUNG);
      const c = hang(i.mod(LAMPS).add(1).div(LAMPS + 1), floor(min(i, HUNG - 1).div(LAMPS)));
      const bridge = S.step(0.75, c.kind);
      const a = c.at.add(vec3(sin(U.t.mul(1.1).add(i.mul(1.9))).mul(0.16), mix(float(-0.5), float(-1.35), bridge), bridge.mul(1.85)));
      // the ones on the water drift about their places, clear of the way
      const j = i.sub(HUNG).toVar();
      const slot = first.sub(floor(j.div(FLOATS))).toVar();
      const h = nodes.lattice(slot.mul(13).add(j.mod(FLOATS)), off).toVar();
      const h2 = nodes.lattice(slot.mul(13).add(j.mod(FLOATS)), off.add(7)).toVar();
      const z = slot.add(h2.sub(0.5)).mul(stride).add(sin(U.t.mul(0.21).add(h.mul(40))).mul(1.4)).toVar();
      const s = S.select(j.mod(2).lessThan(0.5), float(-1), float(1));
      const b = vec3(kit.line(z).add(s.mul(h.mul(h).mul(24).add(5.5))).add(cos(U.t.mul(0.17).add(h.mul(60))).mul(1.1)), sin(U.t.mul(0.8).add(h2.mul(30))).mul(0.07).add(0.55), z);
      return S.select(hung, a, b);
    };
    const lampOnLine = (i) => S.select(i.lessThan(HUNG), S.step(0.25, nth(to, floor(min(i, HUNG - 1).div(LAMPS))).w), weight.z.div(6).min(1));
    const lamps = kit.cards('lamps', (HUNG + FLOAT) * 2, (i) => lampPos(floor(i.div(2))), (i) => S.select(i.mod(2).lessThan(0.5), float(0.55), float(3.4)).mul(lampOnLine(floor(i.div(2)))), (i, q, dist) => {
      const halo = i.mod(2).greaterThan(0.5);
      const own = kit.lib.h11(floor(i.div(2)).mul(7.7).add(1));
      const live = sin(U.t.mul(own.mul(4).add(3)).add(own.mul(30))).mul(0.1).add(0.8).add(U.high.mul(0.6));
      const box = sstN(1, 0.7, max(abs(q.x).mul(1.5).add(q.y.mul(0.12)), abs(q.y).mul(1.1)));
      const bars = sstN(0.05, 0.12, abs(fract(q.x.mul(2.2).add(0.5)).sub(0.5))).mul(0.6).add(0.4);
      const tint = mix(shades.other.mul(0.75), vec3(1, 0.7, 0.4), 0.35);
      const fade = sstN(260, 130, dist).mul(sstN(4, 14, dist));
      return vec4(tint.mul(live).mul(S.select(halo, float(0.5), bars.mul(2.2))), S.select(halo, pow(kit.disc(q), 2).mul(0.45), box).mul(fade));
    }, { order: 14 });
    // the fires: a bed of flame drawn from rising noise, and the light it leaves in the air
    const flames = kit.cards('fires', CELLS * 4, (i) => {
      const slot = first.sub(floor(i.div(4)));
      return firePos(slot, S.select(i.mod(4).lessThan(1.5), float(-1), float(1))).xyz.add(vec3(0, S.select(i.mod(2).lessThan(0.5), burn.leap(slot).mul(LEAP * 1.9).add(0.7), burn.leap(slot).mul(4).add(5)), 0));
    }, (i) => S.select(i.mod(2).lessThan(0.5), float(1.9), float(13)).mul(burn.leap(first.sub(floor(i.div(4)))).mul(S.select(i.mod(2).lessThan(0.5), LEAP, 0.5)).add(1)).mul(S.step(0.02, fireOf(first.sub(floor(i.div(4)))).w)), (i, q, dist) => {
      const slot = first.sub(floor(i.div(4)));
      const power = fireOf(slot).w.mul(flicker(slot)).toVar();
      const halo = i.mod(2).greaterThan(0.5);
      const n = kit.fbm(vec2(q.x.mul(2.1).add(i.mul(3.1)), q.y.mul(1.3).sub(U.t.mul(1.9))), 3).x.toVar();
      const h = q.y.mul(0.5).add(0.5).toVar();
      // three tongues of their own height that lick apart as they rise
      const lick = n.sub(0.5).mul(h.mul(1.9).add(0.25)).toVar();
      const x = q.x.add(lick).toVar();
      const tongues = max(sstN(0.5, 0, abs(x)).mul(1.15), max(sstN(0.4, 0, abs(x.add(0.42))).mul(0.8), sstN(0.36, 0, abs(x.sub(0.45))).mul(0.68)));
      const shape = sstN(0.05, 0.75, tongues.sub(h.mul(1.12)).add(n.mul(0.5)).sub(0.1)).mul(sstN(0, 0.2, h.sub(q.x.mul(q.x).mul(0.3)))).mul(sstN(1, 0.7, abs(q.x))).toVar();
      const tint = mix(mix(kit.u.colAccent, vec3(1, 0.3, 0.07), 0.6), vec3(1, 0.68, 0.32), shape.mul(shape).mul(float(1).sub(h)));
      const fade = sstN(300, 150, dist);
      return vec4(burn.flame(slot, tint, shape.mul(shape).mul(S.select(halo, 0, 1))).mul(S.select(halo, float(0.3), float(0.72))).mul(power.mul(0.8).add(0.25)), S.select(halo, pow(kit.disc(q), 2).mul(0.42).mul(kit.above(q, burn.leap(slot).mul(6.5).add(13), burn.leap(slot).mul(4).add(5), 5)), shape).mul(fade));
    }, { order: 13 });

    // ------------------------------------------------------------------ the cells ahead
    const sheets = new Map(); // by cell: its stones in the one and the other form
    const spare = [];
    let shown = null;
    let raised = 0;
    const cellOf = (n) => {
      let c = sheets.get(n);
      if (!c) {
        c = spare.pop() ?? [sheet(), sheet()];
        lay(P, P.pair[0], n, c[0]);
        lay(P, P.pair[1], n, c[1]);
        sheets.set(n, c);
      }
      return c;
    };
    /** `slot`: the cell's place, told in the last number of a stone's second row. */
    const copy = (array, at, row, rows, a, b, slot = null) => {
      for (let i = 0; i < rows; i++) {
        const o = (at + i) * row * 2;
        const k = i * row;
        for (let j = 0; j < row; j++) { array[o + j] = a[k + j]; array[o + row + j] = b[k + j]; }
        if (slot !== null) array[o + row * 2 - 1] = slot;
      }
    };
    /** Puts the cells round the flight's cell `c` in their tables, the nearest first. */
    const place = (c) => {
      for (const [n, was] of sheets) if (n > c + BEHIND || n <= c + BEHIND - CELLS) { sheets.delete(n); spare.push(was); }
      let bridges = 0;
      for (let i = 0; i < CELLS; i++) {
        const n = c + BEHIND - i;
        const [a, b] = cellOf(n);
        copy(greatT.array, i * GREATS, ROW, GREATS, a.greats, b.greats, i);
        copy(smalls0, PLANKED + i * SMALLS, ROW, SMALLS, a.smalls, b.smalls, i);
        copy(wallT.array, i * PANELS, WALL_ROW, PANELS, a.panels, b.panels);
        const line = mod(n, CELLS) * STRINGS;
        if ((a.strings[0][7] === 1 || b.strings[0][7] === 1) && bridges < BRIDGES) {
          for (let p = 0; p < PLANKS; p++) {
            const o = (bridges * PLANKS + p) * ROW * 2;
            const self = hash2(n * 61 + p, P.off + 83);
            for (const at of [o, o + ROW]) smalls0.set([(p + 0.5) / PLANKS, line, 0, self, 0, 0, 0, 1, 1, 1, 1, 2], at);
          }
          bridges++;
        }
      }
      for (let p = bridges * PLANKS; p < BRIDGES * PLANKS; p++) for (const o of [0, ROW]) smalls0.set([0, -60, 0, 0.5, 0, 0, 0, 1, 0.1, 0.1, 0.1, 1], p * ROW * 2 + o);
      for (const t of [greatT, smallT, farT, allT, wallT]) t.needsUpdate = true;
      shown = c;
    };
    /** The lines and the fires' places for the way each cell has gone between the forms, `P.lifts` what stands higher than it is laid. */
    const hangUp = () => {
      for (const [n, [a, b]] of sheets) {
        const k = wayOf(n);
        const i = mod(n, CELLS);
        for (let q = 0; q < STRINGS; q++) {
          const one = a.strings[q]; const two = b.strings[q];
          // a line is there with the form it belongs to: it does not fly
          const L = k < 0.5 ? one : two;
          const gone = Math.max(0, 1 - Math.abs(k - (k < 0.5 ? 0 : 1)) * 5);
          from.array[i * STRINGS + q].set(L[0] + P.line(L[2]), L[1] + raised, L[2], L[3]);
          to.array[i * STRINGS + q].set(L[4] + P.line(L[6]), L[5] + raised, L[6], gone > 0 ? L[7] : 0);
        }
        const f = fires.array[i];
        const e = Math.min(1, Math.max(0, k * 2 - 0.5));
        f.x = lerp(a.fires[0], b.fires[0], e);
        f.y = lerp(a.fires[1], b.fires[1], e);
        f.z = lerp(a.fires[2], b.fires[2], e);
      }
    };

    let seen = { form: null, far: null, tide: 0 };
    const row = [0, 0, 0, 0, 0];
    const wayOf = (n) => cellForm(P, ownOf(P, n, 50), seen.form, seen.far);
    /** All that follows from where the flight is and how far the visit has gone over: `tide` the water's own rise, units. */
    const settle = (s, tide) => {
      const c = Math.round(s.z / P.stride);
      const form = s.form ?? 0;
      const far = s.far ?? 1;
      const moved = form !== seen.form || far !== seen.far || Math.abs(tide - seen.tide) > 1e-3;
      seen = { form, far, tide };
      const w = groundOf(P, s);
      raised = keptUp[0] - tide;
      if (c !== shown) { place(c); hangUp(); } else if (moved) hangUp();
      for (let i = 0; i < CELLS; i++) {
        const n = c + BEHIND - i;
        cells.array[i].x = wayOf(n);
        cells.array[i].z = n * P.stride;
        // (a gate keeps its height: the flight goes through it)
        lifts.array[i].set(raised + keptUp[1], raised + (P.pair[1] === ARENA && arenaOf(P, n).k === 0 ? 0 : keptUp[1]), 0, 0);
      }
      weight.value.set(w.ruin, w.arena, w.sink + tide);
    };
    const seaOf = (k) => { const [one, two] = [WATERS[P.pair[0]], WATERS[P.pair[1]]]; still.value.set(lerp(one[0], two[0], k), lerp(one[1], two[1], k) * (1.35 - 0.6 * P.moss)); };
    settle({ z: 0, form: 0, far: 1 }, 0);
    seaOf(0);
    greats.userData.plays = P.play;
    return {
      objects: [greats, smalls, fars, panels, ...quays, ...mirrored, water, ropes, flames, lamps],
      torch,
      update(frame, s, pulse, song) {
        const { play } = P;
        play.step(song);
        const p = play.pose;
        const k = s.form ?? 0;
        // a sunken nave's water goes with the bass, over bars
        const sunk = (P.pair[0] === SUNK ? 1 - k : 0) + (P.pair[1] === SUNK ? k : 0);
        settle(s, sunk > 0 ? sunk * TIDE * (song.mood.bass - (P.mood?.bass ?? song.mood.bass)) : 0);
        seaOf(k);
        // loud music ruffles it, a break lays it flat
        still.value.y *= (0.75 + 0.5 * song.mood.loud) * (1 - p[K.still]);
        mind.value.set(p[K.day], play.swing);
        const nearest = Math.floor((s.z - 12) / P.stride);
        for (let i = 0; i < CELLS; i++) {
          const n = shown + BEHIND - i;
          play.cell(nearest - n, row);
          cells.array[i].y = row[0];
          cells.array[i].w = play.hop * ((4 * Math.PI) / GREATS);
          shapes.array[i].set(row[1], row[2], row[3], row[4]);
          lifts.array[i].z = 0.6 * Math.cos(Math.PI * (play.nod + n));
        }
        const rest = 0.34 + 0.16 * pulse.bass;
        for (const [n, [a, b]] of sheets) {
          fires.array[mod(n, CELLS)].w = fired(n, rest + play.flare(n, song, nearest)) * p[K.fire] * lerp(a.fires[3], b.fires[3], wayOf(n));
        }
      },
    };
  },
};
export default land;
