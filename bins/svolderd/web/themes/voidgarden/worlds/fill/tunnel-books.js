/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The bookshelves of the tunnel: solid books, boards and posts that stand on its wall wherever the run on show is the surface `books`
// (tsl/tunnel.js), and follow its curve, its section, its bends and the ripple of the kicks. The shelves run along the flight, so that they
// draw toward the far end and pass without a flicker; on the sides they stand as shelves do, their heads up.
//
// What the music does to them:
//   the spectrum   lies along every shelf, sixty-four books long, the bass in its middle, on every other shelf half a length further: the
//                  books it plays come out of the shelf, quick out and slowly back
//   a kick         its ring (worlds/tunnel-shape.js) runs down the tube and pushes some books out as it passes; a light runs down
//                  the boards of one shelf in three with it, another third each time
//   a beat         one in four of the books that glow lights up, each time another; loud music lights two of the four
// A book that comes out does not flash, and one that flashes stays where it is.
//
//   createShelfMusic()   the numbers of it, from the feed alone: `step(dt, { bins, events, push, loud, level, live, camZ })`, `reset()`,
//                        `heard` (32 levels), `turn` and `age` (the last beat's number, seconds since), `gap` (the beat before it),
//                        `hue`, `glow` (the light at the tunnel's end: which of three colours, 1 on the beat and down before the next),
//                        `front`, `frontE`, `third` (the light on the boards: its depth, its strength, which shelves)
//   shelfBand(id, row)   which level (0 to 31) book `id` of shelf `row` plays
//   shelves()            the life (worlds/fill/tunnel.js): it draws nothing while no shelf is in sight

import { BLEND } from '../fill.js';
import { frameLevel } from '../../layers/marks.js';
import { hash21 } from '../../tsl/code-text.js';
import { BOOKS, SHELVES, bookHash, shelfHide, shelfLight, wallOf } from '../../tsl/tunnel.js';
import { deep } from '../../tsl/tunnel-walls.js';
import { reliefOf } from '../../proto/kind-kit.js';
import { createLoose } from '../../proto/loose-plan.js';
import { createLooseMeshes, draws } from '../../proto/loose.js';
import { TUBE } from '../tunnel.js';
import { mod, smooth } from '../../num.js';
import { sstOf } from '../../tsl/lib.js';
import { facesOf, roundOf } from '../../shapes.js';

const TAU = Math.PI * 2;
export const HEARD = 32;
/** A post stands every so many books; how fast the light runs down the boards (units a second) and how long it lasts (seconds). */
export const SHELF = Object.freeze({ post: 14, run: 210, runS: 1.5, groups: 4, loud: 0.62 });
const { rows: ROWS, book: BOOK, deep: DEEP, ahead: AHEAD, behind: BEHIND } = SHELVES;
const EACH = Math.ceil((AHEAD + BEHIND) / BOOK);
const POST = SHELF.post * BOOK;
const POSTS = Math.ceil((AHEAD + BEHIND) / POST) + 1;
const BOARD_STEP = POST / 6;
const BOARD_PARTS = Math.ceil((AHEAD + BEHIND) / BOARD_STEP) + 1;

export function shelfBand(id, row) {
  const at = mod(id + (mod(row, 2) ? HEARD : 0), HEARD * 2);
  return Math.abs(at - HEARD) - (at > HEARD ? 1 : 0) - (at === 0 ? 1 : 0);
}

export function createShelfMusic() {
  const self = {
    heard: new Float32Array(HEARD), turn: 0, age: 99, gap: 99, front: 0, frontE: 0, third: 0, hue: 0, glow: 0,
  };
  const speed = new Float32Array(HEARD);
  self.reset = () => {
    self.heard.fill(0);
    speed.fill(0);
    Object.assign(self, { turn: 0, age: 99, gap: 99, front: 0, frontE: 0, third: 0, hue: 0, glow: 0 });
  };
  self.step = (dt, { bins = null, events = null, push = 'beat', level = 1, live = true, camZ = 0 }) => {
    const on = live ? level : 0;
    if (level <= 0) return self; // (Still: the books stay as they stand)
    self.age += dt;
    self.glow *= Math.exp(-dt * 3.4);
    if (on > 0 && events) {
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.type === push) {
          self.gap = self.age;
          self.age = 0;
          self.turn += 1;
          self.hue = (self.hue + 1) % 3;
          self.glow = on;
        }
        if (e.type === 'kick') {
          self.front = camZ;
          self.frontE = Math.min(1, 0.5 + 0.5 * (e.amp ?? 1)) * on;
          self.third = (self.third + 1) % 3;
        }
      }
    }
    self.front -= SHELF.run * dt;
    self.frontE = Math.max(0, self.frontE - dt / SHELF.runS);
    // a book is heavy: thrown out quickly, a little past its place, and drawn back slowly
    for (let i = 0; i < HEARD; i++) {
      let aim = 0;
      if (on > 0 && bins) {
        const k = (i * (bins.length - 1)) / HEARD;
        aim = Math.max(bins[Math.floor(k)] ?? 0, bins[Math.ceil(k)] ?? 0) * on;
      }
      for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 1 / 120) {
        const h = Math.min(left, 1 / 120);
        const up = aim > self.heard[i];
        speed[i] += ((up ? 420 : 60) * (aim - self.heard[i]) - (up ? 26 : 13) * speed[i]) * h;
        self.heard[i] += speed[i] * h;
      }
    }
    return self;
  };
  return self;
}

/** A book on its shelf: x 0 at the wall to 1 at the crown of its round back, y up (0 to 1), z its thickness (-0.5 to 0.5). Its parts: 0 the
 * back, 1 the boards, 2 the leaves. */
export function bookShape(T) {
  const f = facesOf(T);
  // the outline from above: a board, the groove of its hinge, the round back, and the same again
  const plan = [[0, -0.5, 0, -1], [0.8, -0.5, 0, -1], [0.835, -0.46, 0.5, -0.86], [0.87, -0.47, -0.5, -0.86]];
  for (let i = 0; i <= 8; i++) {
    const a = (i / 8 - 0.5) * Math.PI * 0.94;
    plan.push([0.88 + 0.12 * Math.cos(a), 0.5 * Math.sin(a), Math.cos(a), Math.sin(a)]);
  }
  plan.push([0.87, 0.47, -0.5, 0.86], [0.835, 0.46, 0.5, 0.86], [0.8, 0.5, 0, 1], [0, 0.5, 0, 1]);
  // the back's edges at head and foot are rounded off
  const levels = [[0, 0.05], [0.012, 0], [0.988, 0], [1, 0.05]];
  for (let j = 0; j < 3; j++) {
    const [[y0, in0], [y1, in1]] = [levels[j], levels[j + 1]];
    const tilt = j === 0 ? -0.7 : j === 2 ? 0.7 : 0;
    for (let i = 0; i + 1 < plan.length; i++) {
      const [a, b] = [plan[i], plan[i + 1]];
      const at = (p, y, inn) => [p[0] - (p[0] > 0.8 ? inn * 0.5 : 0), y, p[1] * (1 - inn)];
      const n = (p) => [p[2], tilt, p[3]];
      f.quad([at(a, y0, in0), at(a, y1, in1), at(b, y1, in1), at(b, y0, in0)], [n(a), n(a), n(b), n(b)], i < 1 || i > plan.length - 3 ? 1 : 0);
    }
  }
  for (const [y, up] of [[1, 1], [0, -1]]) {
    const inner = up > 0 ? 0.965 : 0.035;
    f.quad([[0, y, -0.475], [0.95, y, -0.475], [0.95, y, -0.39], [0, y, -0.39]], [0, up, 0], 1);
    f.quad([[0, y, 0.39], [0.95, y, 0.39], [0.95, y, 0.475], [0, y, 0.475]], [0, up, 0], 1);
    f.quad([[0, inner, -0.39], [0.92, inner, -0.39], [0.92, inner, 0.39], [0, inner, 0.39]], [0, up, 0], 2);
    f.quad([[0.92, inner, -0.39], [0.92, y, -0.39], [0.92, y, 0.39], [0.92, inner, 0.39]], [-1, 0, 0], 1);
  }
  return f.done();
}

/** The section of a board: `[in from the wall, up, the normal's two]`, its front edge rounded, with the light let in under its lip. The parts: 0 wood,
 * 1 the light. */
const LIP = 0.62;
const SECTION_OF_BOARD = [
  [0, 0.2, 0, 1, 0], [DEEP, 0.2, 0, 1, 0], [DEEP + LIP - 0.12, 0.2, 0.2, 1, 0], [DEEP + LIP, 0.08, 1, 0.5, 0], [DEEP + LIP, -0.34, 1, -0.3, 0], [DEEP + LIP - 0.12, -0.44, 0.3, -1, 0],
  [DEEP + LIP - 0.3, -0.44, -0.3, -1, 1], [DEEP + 0.1, -0.2, -0.5, -1, 1], [DEEP, -0.2, 0, -1, 0], [0, -0.2, 0, -1, 0],
];
/** A stretch of board, `BOARD_STEP` long: x in from the wall, y up, z from 0 to 1 along the flight. */
export function boardShape(T) {
  const f = facesOf(T);
  for (let i = 0; i + 1 < SECTION_OF_BOARD.length; i++) {
    const [a, b] = [SECTION_OF_BOARD[i], SECTION_OF_BOARD[i + 1]];
    const n = (p) => { const l = Math.hypot(p[2], p[3]); return [p[2] / l, p[3] / l, 0]; };
    f.quad([[a[0], a[1], 0], [a[0], a[1], 1], [b[0], b[1], 1], [b[0], b[1], 0]], [n(a), n(a), n(b), n(b)], a[4] && b[4] ? 1 : 0);
  }
  return f.done();
}

/** A post between two boards: x in from the wall (units), y 0 to 1 from the one to the other, z across (units); a flat pilaster with a base and
 * a head, and a lamp before it (part 1). */
export function postShape(T) {
  const f = facesOf(T);
  const box = (x, y0, y1, half, cut) => {
    const ring = [[0, -half], [x - cut, -half], [x, -half + cut], [x, half - cut], [x - cut, half], [0, half]];
    for (let i = 0; i + 1 < ring.length; i++) {
      const [a, b] = [ring[i], ring[i + 1]];
      const l = Math.hypot(b[1] - a[1], b[0] - a[0]);
      const n = [(b[1] - a[1]) / l, 0, -(b[0] - a[0]) / l];
      f.quad([[a[0], y0, a[1]], [a[0], y1, a[1]], [b[0], y1, b[1]], [b[0], y0, b[1]]], n, 0);
      for (const [y, up] of [[y0, -1], [y1, 1]]) if (i === 2) f.quad([[0, y, -half], [x, y, -half], [x, y, half], [0, y, half]], [0, up, 0], 0);
    }
  };
  box(DEEP - 0.1, 0, 1, 0.62, 0.14);
  box(DEEP + 0.3, 0, 0.09, 0.95, 0.16);
  box(DEEP + 0.3, 0.9, 1, 0.95, 0.16);
  box(DEEP + 0.12, 0.42, 0.58, 0.8, 0.12);
  // the lamp: a round glass on the middle of the post
  const [U, V, R] = [12, 7, 0.52];
  const p = (i, j) => {
    const [a, b] = [(i / U) * TAU, (j / V) * Math.PI * 0.62];
    return [Math.cos(b), Math.sin(b) * Math.cos(a), Math.sin(b) * Math.sin(a)];
  };
  for (let j = 0; j < V; j++) {
    for (let i = 0; i < U; i++) {
      const q = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)];
      f.quad(q.map(([x, y, z]) => [DEEP + 0.35 + x * R, 0.5 + (y * R) / 8.5, z * R]), q, 1);
    }
  }
  return f.done();
}

/** Hangs a lamp on the flight line at depth `z`, a little over the tube's middle. */
const hang = (lamp, seam, z) => lamp.value.set((seam.flightX ? seam.flightX(z) : 0) + (seam.axis?.axisX ?? 0), (seam.axis?.axisY ?? 0) + 4, z);

/** A colour with `k` of white in it, into a vector. */
const pale = (out, c, k) => out.set(c.r + (1 - c.r) * k, c.g + (1 - c.g) * k, c.b + (1 - c.b) * k);

export const shelves = () => {
  const music = createShelfMusic();
  const feed = { bins: null, events: null, push: 'beat', level: 1, live: true, camZ: 0 };
  const meshes = [];
  let loose = null;
  let flying = null;
  let U = null;
  let table = null;
  let cover = null;
  return {
    name: 'shelves',
    build(ctx, seed, kit) {
      meshes.length = 0;
      music.reset();
      if (!ctx.S || !kit.root) return;
      const { S, T } = ctx;
      const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
      const {
        float, int, vec2, vec3, vec4, uniform, sin, abs, exp, floor, fract, max, min, mix, pow, dot, normalize, length, select, step,
        varying, positionGeometry: g, normalGeometry: gn, cameraPosition, instanceIndex, Fn,
      } = S;
      const smoothstep = sstOf(S);
      const W = wallOf(ctx, TUBE);
      table = new T.DataTexture(new Float32Array(HEARD), HEARD, 1, T.RedFormat, T.FloatType);
      table.minFilter = T.NearestFilter;
      table.magFilter = T.NearestFilter;
      table.needsUpdate = true;
      kit.held?.push(table);
      U = {
        cam: uniform(0), turn: uniform(0), age: uniform(99), gap: uniform(99), loud: uniform(0), front: uniform(new T.Vector3()),
        lampA: uniform(new T.Vector3()), lampB: uniform(new T.Vector3()), level: uniform(1),
        colourA: uniform(new T.Vector3()), colourB: uniform(new T.Vector3()), beat: uniform(new T.Vector2()),
        end: uniform(new T.Vector3()), haze: uniform(new T.Vector3()), endK: uniform(0),
      };
      const accent = u.colAccent ?? u.colA;
      const gold = vec3(1, 0.72, 0.36);
      const three = (k) => mix(mix(u.colA, u.colB, step(0.36, k)), accent, step(0.7, k));
      const modN = (a, n) => S.mod(a, n);
      const heard = (k) => S.textureLoad(table, S.ivec2(int(k), 0)).x;
      const tag = S.attribute('part', 'float');
      const i = float(instanceIndex);

      /** The frame of shelf `row` at depth `z`: where its board stands on the wall, up along the wall to the next, in to the flight. */
      const frameAt = (row, z) => {
        const phi = row.add(0.5).div(ROWS).mul(TAU).sub(Math.PI);
        const side = select(phi.greaterThan(0), float(1), float(-1));
        const half = side.mul(Math.PI / ROWS);
        const low = W.at(z, phi.sub(half)).toVar();
        const high = W.at(z, phi.add(half)).toVar();
        const way = high.sub(low).toVar();
        const pitch = length(way).toVar();
        const up = way.div(pitch).toVar();
        const inn = vec3(up.y.negate(), up.x, 0).mul(side).toVar();
        return { phi, side, low, up, inn, pitch };
      };
      const relief = reliefOf(T);
      const rel = (uv) => S.texture(relief, uv);
      /** The light of the kicks' rings at depth `z`, from ahead (x) and from behind (y): it changes slowly, a thing takes it at its corners. */
      const ringsAt = (z) => {
        let ahead = float(0);
        let behind = float(0);
        for (const axis of ['x', 'y', 'z']) {
          const dz = W.ringZ[axis].sub(z);
          const e = W.ringE[axis].mul(exp(dz.mul(dz).div(-260)));
          ahead = ahead.add(e.mul(step(dz, 0)));
          behind = behind.add(e.mul(step(0, dz)));
        }
        return vec2(ahead, behind);
      };
      /** What falls on a place: two lamps on the flight, the kicks' rings (`rings`, of `ringsAt`), and the light under the board above (`wash`, a colour). */
      const lit = (p, n, V, alb, rough, f0, ao, wash, rings) => {
        const sum = vec3(0).toVar();
        const gleam = float(2).div(rough.mul(rough).mul(rough).mul(rough)).toVar();
        const shine = gleam.add(2).mul(0.04).toVar();
        for (const [at, reach, col, gain] of [[U.lampA, 21, U.colourA, 1.9], [U.lampB, 40, U.colourB, 2.6]]) {
          const to = at.sub(p).toVar();
          const d2 = dot(to, to).toVar();
          const L = to.mul(S.inverseSqrt(d2)).toVar();
          const spec = pow(max(dot(n, normalize(L.sub(V))), 0), gleam).mul(shine);
          sum.addAssign(col.mul(max(dot(n, L), 0).mul(gain * reach * reach).div(d2.add(reach * reach))).mul(alb.add(f0.mul(spec))));
        }
        const ring = rings.x.mul(max(n.z.mul(-0.75).add(0.25), 0)).add(rings.y.mul(max(n.z.mul(0.75).add(0.25), 0)));
        sum.addAssign(alb.add(f0.mul(0.5)).mul(accent).mul(ring.mul(6)));
        return sum.mul(ao).add(alb.mul(wash)).add(alb.mul(mix(u.colA, u.colB, 0.5)).mul(ao).mul(0.05));
      };
      /** The light under a board of shelf `row`: steady, and the run of a kick along one shelf in three. */
      const stripAt = (row, z) => {
        const since = z.sub(U.front.x).div(SHELF.run).toVar(); // seconds since it passed
        const run = step(0, since).mul(exp(max(since, 0).mul(-5))).mul(U.front.y).mul(step(abs(modN(row, 3).sub(U.front.z)), 0.5));
        return shelfLight(S, u, row, z).mul(run.mul(5).add(0.55));
      };
      /** How much of the end's light lies over a thing so many units away. */
      const far = (dist) => smoothstep(50, 520, dist);
      const finish = (col, p, dist = length(p.sub(cameraPosition))) => {
        return vec4(mix(col, U.haze, far(dist)).mul(u.fade), 1);
      };
      /** The way from the eye to `p`, and the normal of the face turned to it. */
      const facing = (p, N) => {
        const V = normalize(p.sub(cameraPosition)).toVar();
        const n0 = normalize(N).toVar();
        return { V, n: n0.mul(select(dot(n0, V).greaterThan(0), float(-1), float(1))).toVar() };
      };
      const mesh = (name, geometry, count, place, colour) => {
        const m = new T.MeshBasicNodeMaterial();
        m.name = `tunnel-${name}`;
        m.side = T.DoubleSide;
        m.forceSinglePass = true;
        m.positionNode = place;
        m.colorNode = Fn(colour)();
        const o = new T.Mesh(geometry, m);
        o.name = name;
        o.frustumCulled = false;
        o.count = count;
        draws(o, false);
        o.renderOrder = -1; // (before the wall, which they hide)
        kit.root.add(o);
        meshes.push(o);
        return o;
      };

      // ---- the books
      {
        const row = modN(i, ROWS);
        const id = floor(U.cam.add(BEHIND).div(BOOK)).sub(floor(i.div(ROWS)));
        const slot = modN(id, SHELF.post);
        const edge = (n) => {
          const k = modN(n, SHELF.post);
          const free = bookHash(S, n, row, 3).sub(0.5).mul(0.56);
          return n.add(select(k.lessThan(0.5), float(0.27), select(k.lessThan(1.5), float(-0.27), free))).mul(BOOK);
        };
        const e0 = edge(id);
        const e1 = edge(id.add(1));
        const z = e0.add(e1).mul(0.5).toVar();
        const F = frameAt(row, z);
        const share = W.booked(z, F.phi).toVar();
        const kind = bookHash(S, id, row, 4).toVar(); // under 0.6 it comes out, over 0.74 it glows
        const mover = step(kind, 0.6);
        const glows = step(0.74, kind);
        const thick = e1.sub(e0).sub(0.1);
        const high = min(bookHash(S, floor(id.div(4)), row, 5).mul(0.7).add(bookHash(S, id, row, 6).mul(0.3)).mul(0.26).add(0.66).mul(F.pitch), F.pitch.sub(0.9));
        // the spectrum lies along the shelf
        const at = modN(id.add(modN(row, 2).mul(HEARD)), HEARD * 2);
        const band = S.clamp(abs(at.sub(HEARD - 0.5)).sub(0.5), 0, HEARD - 1);
        const play = max(heard(band), 0).mul(kind.mul(0.7).add(0.65)).mul(5.4);
        let push = float(0);
        for (const axis of ['x', 'y', 'z']) { const x = z.sub(W.ringZ[axis]).div(9); push = push.add(W.ringE[axis].mul(exp(x.mul(x).negate()))); }
        const out = min(play.add(push.mul(1.8)).mul(mover), 6.2).add(bookHash(S, id, row, 7).mul(0.5)).toVar();
        const lean = step(0.9, bookHash(S, id, row, 8)).mul(0.5);
        const gone = max(step(slot, 0.5), max(step(0.955, bookHash(S, id, row, 9)), step(share, 0.03)));
        const local = F.low
          .add(F.up.mul(g.y.mul(high).add(0.2)))
          .add(F.inn.mul(g.x.mul(DEEP - 0.1).add(out).sub(share.oneMinus().mul(9))))
          .add(vec3(0, 0, g.z.mul(thick).add(g.y.mul(lean))));
        const place = mix(local, vec3(0, -4000, 0), step(0.5, gone));
        const key = (k) => bookHash(S, id, row, k);
        const P = varying(place, 'shelfP');
        const N = varying(F.up.mul(gn.y).add(F.inn.mul(gn.x)).add(vec3(0, 0, gn.z)), 'shelfN');
        const Up = varying(F.up, 'shelfU');
        const Q = varying(vec4(g.z.mul(2).mul(F.side), g.y, g.x, tag), 'shelfQ'); // (across its back as one reads it on either wall)
        const D = varying(vec4(thick, high, out, kind), 'shelfD');
        const Hide = varying(shelfHide(S, u, id, row), 'shelfH');
        const Ink = varying(three(key(17)), 'shelfI');
        // how many bands and letters, whether it has a title, its number in the letters' order
        const M = varying(vec4(floor(key(11).mul(3)).add(3), floor(key(13).mul(3)).add(4), step(key(15), 0.68), floor(key(9).mul(200))), 'shelfM');
        const Strip = varying(stripAt(row, z), 'shelfS');
        // the glowing ones: their number says on which beat of four
        const mine = floor(key(16).mul(SHELF.groups));
        const lights4 = (k, age) => step(abs(modN(U.turn.sub(k), SHELF.groups).sub(mine)), 0.5).mul(exp(age.mul(-3.4)));
        const flash = lights4(0, U.age).add(lights4(1, U.age.add(U.gap))).add(lights4(2, U.age).mul(U.loud)).mul(U.level);
        const L = varying(vec4(ringsAt(z), glows, flash), 'shelfL');
        mesh('shelf-books', bookShape(T), ROWS * EACH, place, () => {
          const p = P;
          const V = p.sub(cameraPosition).toVar();
          const dist = length(V).toVar();
          V.divAssign(dist);
          const near = smoothstep(120, 40, dist).toVar();
          const n0 = normalize(N).toVar();
          const up = normalize(Up).toVar();
          const back = step(Q.w, 0.5).toVar();
          const leaves = step(1.5, Q.w).toVar();
          const t = Q.x; const y = Q.y;
          // leather: grain, worn where it is touched
          const grain = rel(vec2(t.mul(D.x).mul(0.09).add(M.w.mul(0.137)), y.mul(D.y).mul(0.045))).toVar();
          const edge = min(y, y.oneMinus()).toVar();
          const worn = smoothstep(0.55, 1, abs(t)).mul(0.5).add(smoothstep(0.06, 0, edge)).mul(grain.x);
          const alb = Hide.mul(grain.x.mul(0.8).add(0.55)).mul(worn.mul(1.3).add(1)).toVar();
          // the title, up the middle of the back: no band crosses it
          const along = y.sub(0.27).div(0.46).toVar();
          const label = M.z.mul(smoothstep(0.55, 0.5, abs(along.sub(0.5)))).mul(back).toVar();
          // raised bands, each with a gilt line on either side
          const off = fract(y.mul(M.x)).sub(0.5).mul(D.y).div(M.x).toVar();
          const inner = smoothstep(0.05, 0.09, edge).mul(label.oneMinus()).toVar();
          const line = smoothstep(0.13, 0.07, abs(abs(off).sub(0.42))).mul(inner).toVar();
          const ends = smoothstep(0.012, 0.006, abs(edge.sub(0.045)));
          const rim = smoothstep(0.022, 0.01, abs(abs(along.sub(0.5)).sub(0.485))).mul(M.z);
          const title = float(0).toVar();
          if (ctx.atlas) {
            const c = along.sub(0.08).div(0.84).mul(M.y).toVar();
            const tall = D.y.mul(0.46 * 0.84).div(M.y); // a letter's room along the back
            const v = t.mul(D.x).mul(-0.5).div(min(tall.mul(1.35), D.x.mul(0.8))).add(0.5).toVar();
            const inside = step(0, c).mul(step(c, M.y)).mul(step(0, v)).mul(step(v, 1)).mul(back).mul(M.z).mul(near).toVar();
            S.If(inside.greaterThan(0.02), () => {
              const glyph = floor(hash21(S, floor(c), M.w).mul(26)).add(10).toVar();
              const uv = vec2(modN(glyph, 8).add(fract(c)).div(8), float(5).sub(floor(glyph.div(8))).add(v).div(6));
              title.assign(smoothstep(0.46, 0.56, S.texture(ctx.atlas, uv).level(0).r).mul(inside));
            });
          }
          alb.mulAssign(label.mul(-0.68).add(1));
          const gilt = max(max(max(line, ends), rim).mul(back), title).mul(grain.x.mul(0.4).add(0.65)).toVar();
          alb.assign(mix(alb, vec3(0.6, 0.5, 0.36).mul(sin(t.mul(D.x).mul(34)).mul(near).mul(0.14).add(0.8)), leaves));
          const hub = exp(off.mul(off).mul(-26)).mul(inner).mul(off).mul(-7);
          const n = normalize(n0.add(up.mul(hub.add(grain.y.mul(near).mul(0.16))).add(vec3(0, 0, grain.z.mul(near).mul(0.16))).mul(back))).toVar();
          const depth = Q.z.mul(DEEP).add(D.z);
          const ao = smoothstep(0.6, DEEP + 0.8, depth).mul(0.85).add(0.15).mul(smoothstep(1.12, 0.6, y.sub(D.z.mul(0.05))).mul(0.4).add(0.6)).toVar();
          const wash = Strip.mul(exp(y.oneMinus().mul(-2.6)).mul(2.4)).mul(max(dot(n, up.sub(V.mul(0.6))), 0).mul(0.6).add(0.4));
          const col = lit(p, n, V, alb.mul(gilt.oneMinus()), mix(float(0.62), float(0.4), gilt), mix(vec3(0.05), gold.mul(0.8), gilt), ao, wash, L.xy).toVar();
          col.addAssign(gold.mul(gilt).mul(0.22));
          const ink = deep(S, Ink).toVar();
          const heart = exp(t.mul(t).mul(-2.6)).mul(smoothstep(0, 0.16, edge));
          const glow = ink.mul(heart).mul(L.w.mul(2.8).add(0.1)).add(mix(Ink, vec3(1), 0.3).mul(max(title, line)).mul(L.w.mul(3).add(0.7)));
          col.addAssign(glow.mul(back).mul(L.z).mul(label.mul(title.oneMinus()).mul(-0.6).add(1)));
          // what comes out has its title lit
          col.addAssign(Ink.mul(title).mul(smoothstep(0.8, 3, D.z)).mul(2));
          return finish(col, p, dist);
        });
      }

      // ---- the boards, and the posts between them
      const wood = (uv) => {
        const w = rel(uv).x.toVar();
        return mix(vec3(0.085, 0.043, 0.026), vec3(0.24, 0.125, 0.07), sin(w.mul(24)).mul(0.25).add(0.25).add(w.mul(0.5)));
      };
      {
        const row = modN(i, ROWS);
        const k = floor(U.cam.add(BEHIND).div(BOARD_STEP)).sub(floor(i.div(ROWS)));
        const z = k.sub(1).add(g.z).mul(BOARD_STEP).toVar();
        const phi = row.div(ROWS).mul(TAU).sub(Math.PI);
        const side = select(phi.greaterThan(-0.01), float(1), float(-1));
        const c = W.at(z, phi).toVar();
        const across = W.at(z, phi.add(side.mul(0.06))).sub(W.at(z, phi.sub(side.mul(0.06)))).toVar();
        const up = normalize(vec3(across.xy, 0)).toVar();
        const inn = vec3(up.y.negate(), up.x, 0).mul(side).toVar();
        const share = W.booked(z, phi).toVar();
        const local = c.add(up.mul(g.y)).add(inn.mul(g.x.sub(share.oneMinus().mul(9))));
        const P = varying(mix(local, vec3(0, -4000, 0), step(share, 0.02)), 'boardP');
        const N = varying(up.mul(gn.y).add(inn.mul(gn.x)), 'boardN');
        const Q = varying(vec4(g.x, g.y, z, tag), 'boardQ');
        const R = varying(vec4(stripAt(modN(row.add(ROWS - 1), ROWS), z), row.mul(0.31)), 'boardR');
        const Lr = varying(ringsAt(z), 'boardL');
        mesh('shelf-boards', boardShape(T), ROWS * BOARD_PARTS, mix(local, vec3(0, -4000, 0), step(share, 0.02)), () => {
          const p = P;
          const { V, n } = facing(p, N);
          const lamp = step(0.5, Q.w).toVar();
          const strip = R.xyz;
          const alb = wood(vec2(Q.x.add(Q.y).mul(0.11).add(R.w), Q.z.mul(0.013))).toVar();
          const ao = smoothstep(0.5, DEEP + 0.4, Q.x).mul(0.8).add(0.2);
          const col = lit(p, n, V, alb, float(0.5), vec3(0.05), ao, vec3(0), Lr);
          return finish(mix(col, mix(strip, vec3(length(strip)), 0.22).mul(1.7), lamp), p);
        });
      }
      {
        const row = modN(i, ROWS);
        const id = floor(U.cam.add(BEHIND).div(POST)).sub(floor(i.div(ROWS)));
        const z = id.mul(SHELF.post).add(0.5).mul(BOOK).toVar();
        const F = frameAt(row, z);
        const share = W.booked(z, F.phi).toVar();
        const local = F.low.add(F.up.mul(g.y.mul(F.pitch))).add(F.inn.mul(g.x.sub(share.oneMinus().mul(9)))).add(vec3(0, 0, g.z));
        const place = mix(local, vec3(0, -4000, 0), step(share, 0.02));
        const P = varying(place, 'postP');
        const N = varying(F.up.mul(gn.y).add(F.inn.mul(gn.x)).add(vec3(0, 0, gn.z)), 'postN');
        const Q = varying(vec4(g.x, g.y, g.z, tag), 'postQ');
        const K = varying(vec4(stripAt(row, z), id.add(row.mul(3)).mul(0.17)), 'postK');
        const Lr = varying(ringsAt(z), 'postL');
        // its lamp is lit by the ring that passes, and burns down after it
        let ring = float(0);
        for (const axis of ['x', 'y', 'z']) { const since = z.sub(W.ringZ[axis]); ring = ring.add(W.ringE[axis].mul(step(0, since)).mul(exp(since.mul(-0.022)))); }
        const Lamp = varying(mix(gold, three(bookHash(S, id, row, 21)), 0.65).mul(min(ring, 1.2).mul(2.6).add(0.75)), 'postG');
        mesh('shelf-posts', postShape(T), ROWS * POSTS, place, () => {
          const p = P;
          const { V, n } = facing(p, N);
          const alb = wood(vec2(Q.x.add(Q.z).mul(0.11).add(K.w), Q.y.mul(0.12))).toVar();
          const ao = smoothstep(0.5, DEEP + 0.4, Q.x).mul(0.8).add(0.2);
          const wash = K.xyz.mul(exp(Q.y.oneMinus().mul(-2.6)));
          const col = lit(p, n, V, alb, float(0.46), vec3(0.06), ao, wash, Lr);
          const glass = Lamp.mul(pow(max(dot(n, V).negate(), 0), 0.7).mul(0.9).add(0.35));
          return finish(mix(col, glass, step(0.5, Q.w)), p);
        });
      }

      // ---- where they end they run on into a light: a round behind the last of them, the same rows and lamps drawn on it as they would
      //      look further down (`1 / r` of the way), in the haze the near ones fade into
      {
        const z = U.cam.sub(AHEAD + 1);
        const middle = vec3(W.pathAt(z).add(W.axisX), W.axisY, z);
        const place = middle.add(W.at(z, g.x).sub(middle).mul(g.y));
        const Q = varying(vec2(g.x, g.y), 'endQ');
        const round = mesh('shelf-end', roundOf(T, 72, 6), 1, place, () => {
          const r = max(Q.y, 0.02).toVar();
          const dist = float(AHEAD).div(min(r, 1)).toVar();
          const at = U.cam.sub(dist).toVar();
          const a = Q.x.div(TAU).add(0.5).mul(ROWS).toVar();
          const row = modN(floor(a), ROWS).toVar();
          const seen = smoothstep(0.16, 0.6, r).toVar(); // (nearer the middle they are too fine to draw)
          const part = floor(at.div(BOOK * 5)).toVar();
          const book = three(hash21(S, row, part)).mul(hash21(S, part, row.add(40)).mul(0.5).add(0.2));
          const board = smoothstep(0.5, 0.36, abs(fract(a).sub(0.5)));
          const post = abs(fract(at.div(POST)).sub(0.5)).mul(-2).add(1);
          const lamp = smoothstep(0.14, 0.02, post).mul(smoothstep(0.3, 0.1, abs(fract(a).sub(0.5))));
          const col = book.mul(board).mul(stripAt(row, at).mul(1.6).add(0.12)).add(gold.mul(lamp).mul(1.2)).mul(seen).toVar();
          col.assign(mix(col, U.haze, far(dist)));
          col.addAssign(U.end.mul(exp(r.mul(r).mul(-16)).mul(1.5).add(exp(r.mul(-3.4)).mul(0.5))));
          return vec4(col.mul(u.fade), U.endK);
        });
        round.material.transparent = true;
        round.material.depthWrite = false;
      }

      // ---- what flies between them: open books, ribbons of ink (../../proto/loose.js)
      loose = createLoose({ seed, pages: false });
      flying = createLooseMeshes({
        T, S, rel, atlas: ctx.atlas ?? null, time: u.time, camZ: U.cam, beat: U.beat, colours: { a: u.colA, b: u.colB, accent }, scale: 2.1, wide: 1.35, pale: 0.3,
        hash: (id, k) => bookHash(S, id, float(k * 7), k),
        middle: (z) => vec3(W.pathAt(z).add(W.axisX), W.axisY, z),
        share: (z) => W.shareOf(BOOKS, z),
        heard: (k) => heard(floor(k.mul(HEARD - 1))),
        corner: (p, name) => varying(ringsAt(p.z), name),
        shade: (m) => finish(lit(m.p, m.n, m.V, m.alb, m.rough, m.f0, m.ao, vec3(0), m.corner).add(m.thru.mul(0.6)).add(m.emit), m.p, m.dist),
        mesh: ({ name, geometry, count, place, colour }) => mesh(name, geometry, count, place, colour),
      });
      kit.held?.push(flying.table);
      meshes.length = 4; // (these two see to their own)
    },
    attach(ctx) {
      loose?.reset();
      // how far what runs along the wall keeps before it at depth `z`, units
      if (ctx.terrain) ctx.terrain.cover = cover = (z) => 2.6 * shareOf(ctx.fill?.surface, z);
    },
    update(ctx, frame) {
      const seam = ctx.terrain;
      const cam = frame.cam;
      if (!meshes.length || !cam) return;
      const level = frameLevel(frame);
      feed.bins = frame.live?.bins ?? frame.bins ?? null;
      feed.events = frame.events ?? null;
      feed.push = frame.cabled ? 'patch' : 'beat';
      feed.level = level;
      feed.live = !frame.cues?.mute && !frame.cues?.pause;
      feed.camZ = cam.z;
      music.step(frame.dt ?? 0, feed);
      const on = seam?.tube && inSight(ctx.fill?.surface, cam.z);
      for (let i = 0; i < meshes.length; i++) draws(meshes[i], on);
      const song = ctx.score ?? null;
      if (song && on) loose.step(frame.dt ?? 0, song, ctx.stands?.holds === true);
      flying.update(loose, on && song !== null);
      if (!on) return;
      if (song) U.beat.value.set(mod(song.pos ?? 0, 1), song.beat ?? 0);
      table.image.data.set(music.heard);
      table.needsUpdate = true;
      U.cam.value = cam.z;
      U.turn.value = music.turn % SHELF.groups;
      U.age.value = Math.min(music.age, 99);
      U.gap.value = Math.min(music.gap, 99);
      U.loud.value = Math.max(0, Math.min(1, ((frame.u?.loud ?? 0) - SHELF.loud) * 6));
      U.level.value = level;
      // the light at the end: the beat's own colour over a steady part, as much of it as there are shelves at the end
      const there = shareOf(ctx.fill?.surface, cam.z - AHEAD);
      const hue = music.hue === 1 ? ctx.u.colAccent ?? ctx.u.colA : music.hue === 2 ? ctx.u.colB : ctx.u.colA;
      const { x = hue.value.r, y = hue.value.g, z = hue.value.b } = hue.value;
      const most = Math.max(x, y, z, 0.05);
      const bright = (0.3 + 0.9 * music.glow * level) / most;
      U.end.value.set(x * bright, y * bright, z * bright);
      U.endK.value = there;
      const base = ctx.u.colA.value;
      const dark = 0.035 * (1 - there);
      U.haze.value.set(
        x * bright * 0.16 * there + (base.r ?? base.x) * dark, y * bright * 0.16 * there + (base.g ?? base.y) * dark, z * bright * 0.16 * there + (base.b ?? base.z) * dark,
      );
      U.front.value.set(music.front, music.frontE, music.third);
      pale(U.colourA.value, ctx.u.colA.value, 0.25);
      pale(U.colourB.value, (ctx.u.colAccent ?? ctx.u.colA).value, 0.25);
      hang(U.lampA, seam, cam.z - 44);
      hang(U.lampB, seam, cam.z - 128);
    },
    dispose(ctx) {
      if (ctx.terrain && ctx.terrain.cover === cover) ctx.terrain.cover = null;
    },
  };
};

/** How much of the wall at depth `z` is shelves for the surfaces on show (the fill kit's `surface`), 0 to 1. */
export function shareOf(surface, z) {
  if (!surface) return 0;
  const k = smooth((Math.abs(z) - surface.edge) / BLEND + 0.5);
  return (surface.a === BOOKS ? 1 - k : 0) + (surface.b === BOOKS ? k : 0);
}

/** Whether a shelf is in sight of the camera at `z`. */
export const inSight = (surface, z) => shareOf(surface, z + BEHIND) > 0 || shareOf(surface, z - AHEAD) > 0;
