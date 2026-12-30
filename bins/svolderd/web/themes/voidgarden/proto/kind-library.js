/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A library without an end. Books stand to the ceiling on both sides, and they play: every shelf has a band of its own, and its
// books slide out as far as the band is loud, first beside the camera and then on down the hall; a kick sends a wave of them.
// A gallery with a brass rail runs along at half height, day falls through the skylight of the vault onto a polished floor,
// lamps burn at the uprights, and loose pages sail on the air. The pages act the song out (./library-pages.js): gusts in a groove, a spiral
// that draws them out of the books in a build, figures in a drop, stillness in a break; the lamps go down one by one in a build and are
// back from the camera on down the hall when it drops, and in a drop the shelves throw their books out as a wave on every bar.
//
// It has four forms (./library-forms.js): that hall, the hall with dark water in it, the hall open to the sky with trees grown through it, and a
// round tower that the flight winds up through. A visit has two of them, and what is made and drawn is what those two need. Hall, water and ruin
// are one set of shapes: how much is broken and how high the water stands are numbers. The tower is a set of its own with the same books and the
// same woodwork. The second form comes from far off toward the flight and passes it on the bar's one; `N.front` is where it has got to.
//
// The room's numbers: y 0 the flight's axis, the floor at `FLOOR`, the backs of the shelves at `N.back` from the middle, `N.rows` shelves to the top of
// the wall. In the tower up is ahead: its shelves are rings, `SHAFT.shelf` apart, round the middle `middleAt(z)`.

import {
  DOOR, FORMS, IVY, ROOM, SHAFT, TREE, middleAt, shapes, sizesOf, treeSide,
} from './library-forms.js';
import { PAGES, SHEET, createPages } from './library-pages.js';
import { createLoose } from './loose-plan.js';
import { createLooseMeshes } from './loose.js';
import { clamp as clampJs, ease, lerp, smooth as easeJs } from '../num.js';
import { ALL, geometryOf } from '../shapes.js';
import { turnedBy } from '../tsl/lib.js';

const FLOOR = ROOM.floor;
const DEEP = ROOM.deep;
const SHELF = ROOM.shelf;
const CROWN = ROOM.crown;
const BOOK = ROOM.book;
const BAY = ROOM.bay;
/** How far off the books are solid; past it they are painted on one sheet. In the tower, the rings from here to there ahead: nearer ones are out of
 * the picture. */
const NEAR = 48;
const RINGS = Object.freeze([1, 46]);
const GALLERY = FLOOR + 0.5 + 4 * SHELF;
const PANE = 3.4;
const TAU = Math.PI * 2;
/** How fast a gust, the wave of a drop's bar and the lamps' return run down the hall ahead of the camera, units a second. */
const GUST = 170;
const FLING = 105;
const RELIGHT = 210;
const DENS = 0.0058;
/** How far off the second form is when it begins to come, units: it passes the flight as the change is whole. */
const COMES = 300;
const NOWHERE = 1e6;
/** How high the water stands in the flooded hall, from a song with little bass to one with much: the lowest shelf is under it, then the second too. */
const WATER = Object.freeze([-6.9, -5]);
/** The way to the sun of the open hall: ahead, high, over the left wall. */
const SUN = Object.freeze([-0.55, 0.56, -0.62]);
/** The windows of the tower, two in a bay: their angles, half their width, where they begin and where their arch springs. */
const WINDOW = Object.freeze({ at: Object.freeze([(10 * TAU) / 16, (14 * TAU) / 16]), wide: 2.35, low: 6.4, arch: -3.2 });
const MIDDLE = Object.freeze({ bass: 0.35, bright: 0.33, dense: 0.5, loud: 0.5, tempo: 0.5, minor: 0.5, tune: 0.5, hum: 0.5 });
const HALL = Object.freeze({ a: 11, b: 6.2, below: 0.2, holdX: 5.5 });
/** The room the camera has in the tower. */
const WELL = Object.freeze({ a: 9, b: 6.2, below: 0.2, holdX: 4.2 });

export default {
  name: 'library',
  forms: FORMS,
  room: HALL,
  path: Object.freeze({ wave1: 8, len1: 470, wave2: 2, len2: 193 }),
  dens: DENS,
  scatter: 0.0015,
  beams: true,
  beamLight: 0.6,
  beamGlow: 0.018,
  build(kit, seed = 0, random = null, names = null, mood = MIDDLE) {
    const { T, S, U, u, sst } = kit;
    const {
      float, vec2, vec3, vec4, max, min, abs, mix, dot, normalize, length, exp, pow, sin, cos, sqrt, floor, fract, mod, cross, reflect, varying, positionGeometry, normalGeometry, cameraPosition, instanceIndex, select, clamp, step, Loop,
    } = S;
    const [first, second] = names ?? ['hall', 'hall'];
    const is = (word) => first === word || second === word;
    const round = is('tower');
    const nave = first !== 'tower' || second !== 'tower';
    const open = is('ruin');
    const wet = is('flooded');
    const both = round && nave;
    const size = sizesOf(mood);
    const BACK = size.back;
    const FRONT = BACK - DEEP;
    const ROWS = size.rows;
    const SPRING = FLOOR + 0.5 + ROWS * SHELF;
    const LIP = size.r - DEEP - SHAFT.gallery;

    // the visit's sizes, and what goes from the first form to the second
    const N = {
      back: S.uniform(BACK), rows: S.uniform(ROWS), spring: S.uniform(SPRING), r: S.uniform(size.r), m: S.uniform(size.m), tall: S.uniform(size.tall),
      front: S.uniform(-NOWHERE), nave: S.uniform(new T.Vector2(-NOWHERE, NOWHERE)), shaft: S.uniform(new T.Vector2(-NOWHERE, NOWHERE)),
      // how broken the hall is on this side of the front and beyond it; how open its roof; the water's height and how much of it there is
      ruin: S.uniform(new T.Vector2()), roof: S.uniform(0.7), wet: S.uniform(new T.Vector2(-NOWHERE, 0)),
      // the open sky: how much of the air it is, how light, how far it is night; how green the leaves are
      sky: S.uniform(new T.Vector3()), green: S.uniform(0.5), top: S.uniform(0),
    };
    const sun = vec3(...SUN);
    const world = (p) => kit.toWorld(p);
    const ahead = (z) => max(U.cam.z.sub(z), 0).div(70);
    const view = (p) => kit.seen(p, 44, 8);
    /** One number of the hall (`h`) or of the tower (`t`) by `w`, 0 or 1; only what the visit has is written. */
    const pick = (w, h, t) => (both ? mix(h(), t(), w) : round ? t() : h());
    const shaftAt = (z) => (both ? step(N.shaft.x, z).mul(step(z, N.shaft.y)) : float(round ? 1 : 0));
    /** A row of a grid along the hall or the well stops at its end. */
    const within = (z, span) => (both ? clamp(z, span.x, span.y) : z);
    const middle = (z) => { const a = z.mul(TAU / SHAFT.turn); return vec2(cos(a), sin(a)).mul(SHAFT.off); };

    // the day in the skylight, how many of the lamps are out (0 to 1), the wave of books (its place, how strong) and the shelf that gives pages
    const stage = { day: S.uniform(1), dark: S.uniform(0), lamps: S.uniform(1), fling: S.uniform(new T.Vector2(0, 0)), row: S.uniform(new T.Vector2(-9, 0)), own: S.uniform(0.1), core: S.uniform(new T.Vector4(0, 0, -23, 0)), coreC: S.uniform(new T.Color()) };
    const { song: played } = U.play;
    const day = mix(u.colA, vec3(1, 0.9, 0.74), 0.55).mul(stage.day);
    /** How brightly the lamp of the bay `id` on `side` (0, 1) burns, at `z`: they go out one by one, and are lit again from here on down the hall. */
    const lampKey = (id, side) => id.mul(2).add(side);
    const burns = (id, side, z) => {
      const since = played.y.sub(max(U.cam.z.sub(z), 0).div(RELIGHT)).toVar();
      const own = kit.rnd(lampKey(id, side), 105).mul(0.86).add(0.06);
      return step(stage.dark, own).mul(stage.lamps).add(select(since.greaterThan(0), exp(since.mul(-2.6)).mul(1.5), float(0)));
    };
    const lampC = mix(u.colAccent, vec3(1, 0.66, 0.32), 0.6);
    const gold = vec3(1, 0.7, 0.32);
    const leafC = mix(u.colAccent, vec3(0.34, 0.5, 0.13), N.green);

    // ---- the ruin ----
    /** What `paint` works out where `there`; nothing is drawn elsewhere, and nothing worked out for it. `there` null: everywhere. */
    const where = (there, paint) => {
      if (!there) return paint();
      const kept = there.toVar();
      S.Discard(kept.not());
      const out = vec4(0, 0, 0, 1).toVar();
      S.If(kept, () => { out.assign(paint()); });
      return out;
    };
    /** From `a` to `b` by `k`, 0 to 1 (inside a `Fn` alone): only the one that counts is worked out. */
    const between = (k0, a, b) => {
      const k = k0.toVar();
      const out = vec3(0).toVar();
      S.If(k.lessThan(0.999), () => { out.assign(a().mul(k.oneMinus())); });
      S.If(k.greaterThan(0.001), () => { out.addAssign(b().mul(k)); });
      return out;
    };
    /** How broken the hall is at `z`, 0 to 1. */
    const ruinAt = (z) => (open ? mix(N.ruin.x, N.ruin.y, sst(N.front.add(16), N.front.sub(16), z)) : float(0));
    /** How many shelves of the wall still stand on `side` (0 left, 1 right) at `z`: in long falls and small teeth, and low where a tree has come through. */
    const topAt = (z, side) => {
      if (!open) return N.rows.add(9);
      const q = z.div(15).add(side.mul(61.7));
      const i = floor(q); const f = fract(q);
      const n = mix(kit.rnd(i, 201), kit.rnd(i.add(1), 201), f.mul(f).mul(float(3).sub(f.mul(2))));
      const teeth = kit.rnd(floor(z.div(1.6)).add(side.mul(131)), 202);
      const tree = floor(z.div(TREE).add(0.5));
      const by = z.sub(tree.mul(TREE)).div(6.5);
      const there = step(abs(step(0.5, kit.rnd(tree, 203)).sub(side)), 0.5);
      const gone = clamp(max(n.mul(1.15).sub(0.3).max(0), exp(by.mul(by).negate()).mul(there).mul(0.95)).add(teeth.mul(0.1)), 0, 0.84);
      return N.rows.add(0.2).mul(gone.mul(ruinAt(z)).oneMinus());
    };
    /** The same on the CPU: how much of the wall's height stands. */
    const heightJs = (z, side) => {
      const q = z / 15 + side * 61.7;
      const i = Math.floor(q); const f = q - i;
      const n = lerp(kit.rndJs(i, 201), kit.rndJs(i + 1, 201), ease(f));
      const tree = Math.floor(z / TREE + 0.5);
      const by = (z - tree * TREE) / 6.5;
      const there = treeSide(kit, z) === side ? 1 : 0;
      return 1 - clampJs(Math.max(Math.max(n * 1.15 - 0.3, 0), Math.exp(-by * by) * there * 0.95), 0, 0.84);
    };
    const smallest = (height) => (height * ROWS > 6 ? 1 : 0); // the lamp hangs on the sixth shelf
    const heightY = (rows) => rows.mul(SHELF).add(FLOOR + 0.5);
    const horizon = mix(u.colA, vec3(1, 0.92, 0.8), 0.42);
    const zenith = mix(u.colB, vec3(0.16, 0.27, 0.55), 0.35);
    const sunC = mix(mix(u.colA, vec3(1, 0.84, 0.58), 0.6), mix(u.colA, vec3(0.62, 0.74, 1), 0.6).mul(0.8), N.sky.z).mul(N.sky.y);
    /** The open sky the way `rd`: its light, without the clouds. */
    const skyAt = (rd) => {
      const up = max(rd.y, 0);
      const s = max(dot(rd, sun), 0);
      const s2 = s.mul(s).toVar(); const s4 = s2.mul(s2).toVar(); const s8 = s4.mul(s4); const s32 = s8.mul(s8).mul(s8).mul(s8).toVar();
      const by = mix(horizon.mul(0.6), zenith.mul(0.34), sqrt(up)).mul(sst(-0.7, 0.05, rd.y).mul(0.6).add(0.4)).mul(N.sky.z.mul(-0.74).add(1)).mul(N.sky.y);
      return by.add(sunC.mul(s4.mul(s2).mul(s).mul(0.3).add(s32.mul(s32).mul(0.45))));
    };
    /** How much of the sun reaches the place `q` of the room: the broken edge of the left wall throws its shadow, the trees theirs. */
    const sunAt = (q) => {
      const t = N.back.negate().add(DEEP * 0.5).sub(q.x).div(SUN[0]).max(0);
      const z = q.z.add(t.mul(SUN[2]));
      const lit = sst(-0.6, 0.6, q.y.add(t.mul(SUN[1])).sub(heightY(topAt(z, float(0))))).mul(ruinAt(z));
      const by = fract(q.z.div(TREE).add(0.5)).sub(0.5).mul(TREE / 19);
      const leaves = kit.rel(vec2(q.x.sub(q.y.mul(SUN[0] / SUN[1])), q.z.sub(q.y.mul(SUN[2] / SUN[1]))).mul(0.06).add(vec2(sin(U.t.mul(0.7)).mul(0.004), 0))).x;
      return lit.mul(mix(float(1), sst(0.44, 0.62, leaves), exp(by.mul(by).negate()).mul(0.92)));
    };

    // ---- the light from all round ----
    const hallAmb = (n, q) => {
      const h = sst(FLOOR, N.spring, q.y);
      return mix(lampC.mul(0.05), day.mul(0.2), n.y.mul(0.5).add(0.5)).mul(h.mul(0.6).add(0.55));
    };
    const plain = (c) => mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))), 0.45);
    const openAmb = (n, q) => {
      const all = mix(horizon.mul(0.14), plain(zenith.mul(0.5).add(horizon.mul(0.22))), n.y.mul(0.5).add(0.5)).mul(N.sky.z.mul(-0.4).add(1)).mul(N.sky.y).mul(sst(FLOOR - 6, FLOOR + 14, q.y).mul(0.6).add(0.4)).toVar();
      const faces = dot(n, sun).toVar();
      S.If(faces.greaterThan(0), () => { all.addAssign(sunC.mul(faces).mul(sunAt(q)).mul(3.1)); });
      return all;
    };
    const wellAmb = (n) => mix(lampC.mul(0.05), day.mul(0.3), n.z.mul(-0.5).add(0.5)).mul(0.9);
    kit.amb = (n, p) => {
      const q = kit.toRoom(p).toVar();
      const hall = () => (open ? between(ruinAt(q.z), () => hallAmb(n, q), () => openAmb(n, q)) : hallAmb(n, q));
      return pick(shaftAt(p.z), hall, () => wellAmb(n)).mul(U.loud.mul(0.25).add(0.85));
    };
    // what varnish and brass mirror: the skylight as a long bright pane, and shelves of dim colour; in the tower the light above; else the sky
    const hallEnv = (r, p, rough) => {
      const at = kit.toRoom(p).toVar();
      const shut = () => {
        const x = at.x.add(r.x.mul(max(N.spring.add(CROWN).sub(at.y), 0)).div(max(r.y, 0.05)));
        const soft = rough.mul(7).add(0.5).toVar();
        const pane = sst(float(PANE).add(soft), float(PANE).sub(soft).max(0), abs(x)).mul(sst(0.03, 0.25, r.y));
        const wall = at.y.add(r.y.mul(N.back.sub(DEEP).sub(abs(at.x)).max(0)).div(max(abs(r.x), 0.08)));
        const rows = sst(0.05, 0.3, abs(fract(wall.sub(FLOOR + 0.5).div(SHELF)).sub(0.5)).oneMinus().sub(0.5)).mul(0.6).add(0.4);
        const books = mix(vec3(0.16, 0.075, 0.035), u.colB.mul(0.16), 0.4).mul(rows).mul(sst(N.spring.add(3), N.spring.sub(6), wall));
        return books.mul(sst(0.95, 0.5, abs(r.y))).mul(0.8).add(day.mul(pane).mul(2.4)).add(0.012);
      };
      return open ? between(ruinAt(at.z), shut, () => skyAt(r).mul(sst(-0.1, 0.35, r.y)).add(0.012)) : shut();
    };
    const wellEnv = (r, rough) => day.mul(pow(max(r.z.negate(), 0), float(rough).mul(-18).add(22))).mul(1.5).add(mix(vec3(0.16, 0.075, 0.035), u.colB.mul(0.16), 0.4).mul(0.35));
    kit.env = (r, p, rough) => pick(shaftAt(p.z), () => hallEnv(r, p, rough), () => wellEnv(r, rough));
    const wellSky = (rd) => { const c = max(rd.z.negate(), 0); return day.mul(pow(c, 110).mul(0.62).add(pow(c, 9).mul(0.2)).add(0.02)); };
    // the far air: dark in the hall, the sky over the ruin, the light at the top of the tower
    kit.sky = (rd) => {
      let col = vec3(0.01);
      if (open) col = col.add(skyAt(rd).mul(N.sky.x));
      if (round) col = col.add(wellSky(rd).mul(N.top));
      return col;
    };
    /** How much of the water a place has over or under it: none in the tower. */
    const wetAt = (z) => (both ? N.wet.y.mul(shaftAt(z).oneMinus()) : N.wet.y);
    /** The light that comes out of the depth: the scene's second colour, the brighter for a dark one. */
    const deepC = wet ? u.colB.div(dot(u.colB, vec3(0.3, 0.55, 0.15)).add(0.12)).mul(0.36).add(u.colA.mul(0.05)) : null;
    /** The net of light the water throws on what stands over it. */
    const rippled = (q, n) => (wet ? lampC.mul(0.4).add(day.mul(0.25)).add(deepC.mul(0.85)).mul(kit.caustic(vec2(q.z.add(q.x.mul(0.6)), q.y.add(q.x.mul(0.8))).mul(0.5), U.t.mul(0.5)).mul(1.5).add(0.22))
      .mul(exp(q.y.sub(N.wet.x).max(0).div(-6.5))).mul(abs(n.y).oneMinus().mul(0.6).add(0.4)).mul(wetAt(q.z)).mul(2) : vec3(0));
    /** What the water has done to the thing at `q`: `wet` how soaked it is (up to a ragged edge over the water), `tide` the pale line the water left where it once
     * stood, `line` the bright rim where it meets the water now. */
    const soaked = (q) => {
      const h = q.y.sub(N.wet.x).toVar();
      const has = wetAt(q.z).toVar();
      const rag = kit.rel(vec2(q.z.add(q.x), q.y.mul(0.4)).mul(0.09)).x.sub(0.5).toVar();
      return {
        wet: sst(2.3, 1.7, h.add(rag.mul(2))).mul(has).toVar(),
        tide: sst(0.12, 0.02, abs(h.sub(3.6).add(rag.mul(0.7)))).mul(has).mul(0.5),
        line: sst(0.13, 0.03, abs(h.sub(0.06))).mul(has).toVar(),
      };
    };
    /** A book `l` (its colour, its gold, its own light) as the water leaves it at `q`; `dry` how much of the wet and of the rim it shows (none: all). */
    const soak = (l, q, n, dry = null) => {
      const s = soaked(q);
      const by = (k) => (dry ? k.mul(dry) : k);
      l.alb.assign(l.alb.mul(by(s.wet).mul(-0.78).add(1)).add(vec3(0.3, 0.27, 0.22).mul(s.tide).mul(0.4)));
      l.gilt.assign(l.gilt.mul(s.wet.mul(-0.6).add(1)));
      l.glow.addAssign(l.alb.add(0.02).mul(rippled(q, n)).add(deepC.mul(0.26).add(lampC.mul(0.1)).mul(by(s.line))));
    };
    /** What has grown over a surface: `alb` with moss and creepers on it, and how much of it they are. `f` is a fine grain (`kit.rel`) of the surface's own. */
    const grown = (q, n, f, much) => {
      if (!open) return null;
      const m = kit.rel(vec2(q.z.add(q.x.mul(0.8)), q.y.add(q.x.mul(0.45))).mul(0.043)).toVar();
      const on = sst(0.5, 0.62, m.x.add(f.x.mul(0.22)).add(n.y.mul(0.13)).sub(0.1)).mul(much).mul(ruinAt(q.z)).toVar();
      return { on, alb: leafC.mul(f.w.mul(0.75).add(0.3)).mul(f.x.mul(0.7).add(0.5)).mul(0.42) };
    };

    /** A band of the music for a shelf: the low ones at the bottom. */
    const bandOf = (row) => mod(row, 9).mul(1.6).add(0.6);
    /** The book at column `id` of `row` on `side` (0, 1): its key, its edges along the shelf, its height, and how far out it stands. `w`: in the tower, whose
     * rings close (`N.m` books each). */
    const bookKey = (id, row, side) => id.add(row.mul(37)).add(side.mul(101));
    const idOf = (id, w) => (round ? pick(w, () => id, () => mod(id, N.m)) : id);
    const edgeAt = (id, row, side, w) => id.add(kit.rnd(bookKey(idOf(id, w), row, side), 71).sub(0.5).mul(0.62)).mul(BOOK);
    const heightOf = (id, row, side) => {
      const set = floor(id.div(6));
      return mix(kit.rnd(bookKey(set, row, side), 72), kit.rnd(bookKey(id, row, side), 73), 0.3).mul(0.85).add(1.72);
    };
    const outOf = (id, row, side, z) => {
      const k = kit.rnd(bookKey(id, row, side), 74);
      const level = kit.heard(bandOf(row), ahead(z)).max(0);
      const play = sst(0.5, 0.92, k).mul(level).mul(1.5);
      // the gust of the last kick, the wave of a drop's bar, and the shelf the pages are leaving
      const gust = U.cam.z.sub(U.play.kick.x.mul(GUST)).sub(z).div(9);
      const fling = stage.fling.x.sub(z).div(10);
      const from = step(abs(mod(row, 9).sub(stage.row.x)), 0.5).mul(stage.row.y).mul(step(0.45, k)).mul(0.9);
      const wave = exp(gust.mul(gust).negate()).mul(U.play.kick.y).mul(0.55).add(exp(fling.mul(fling).negate()).mul(stage.fling.y).mul(1.5))
        .mul(sst(0.2, 0.8, kit.rnd(bookKey(id, row, side), 75)));
      return min(play.add(wave).add(from).add(k.mul(0.14)), 1.75);
    };
    /** The books that have fallen out of a ruined shelf that still stands. */
    const fallenAt = (key, z) => sst(0, 0.05, ruinAt(z).mul(0.24).sub(kit.rnd(key, 206)));
    /** How far a place of the tower's wall is from the window next to it: `a` the angle, `z`; under 0 within it. */
    const windowAt = (a, z) => {
      const bay = floor(z.div(BAY).add(0.5));
      const lz = z.sub(bay.mul(BAY));
      const turned = a.sub(mod(bay, 2).mul(Math.PI));
      const to = (at) => abs(mod(turned.sub(at).add(Math.PI), TAU).sub(Math.PI));
      const x = min(to(WINDOW.at[0]), to(WINDOW.at[1])).mul(N.r);
      const y = min(lz.sub(WINDOW.arch), 0);
      return max(length(vec2(x, y)).sub(WINDOW.wide), lz.sub(WINDOW.low));
    };

    /** The leather of a book: `t` across its back (-1 to 1), `y` up it (0 to 1), `key` its number, `size` (thick, high) in units. */
    const leather = (t, y, key, size, near, out) => {
      const a = kit.rnd(key, 81).toVar();
      const b = kit.rnd(key, 82).toVar();
      const series = kit.rnd(floor(key.div(6)), 83).toVar();
      const hide = mix(vec3(0.2, 0.065, 0.032), vec3(0.075, 0.04, 0.026), a).toVar();
      hide.assign(mix(hide, mix(u.colB, vec3(0.3), 0.3).mul(0.2), step(0.45, series)));
      hide.assign(mix(hide, mix(u.colA, vec3(0.4), 0.35).mul(0.3), step(0.76, series)));
      hide.assign(mix(hide, vec3(0.5, 0.41, 0.28), step(0.92, a)));
      const grain = kit.rel(vec2(t.mul(size.x).mul(0.21).add(key.mul(0.137)), y.mul(size.y).mul(0.21))).toVar();
      const worn = sst(0.55, 1, abs(t)).mul(0.35).add(sst(0.06, 0, min(y, y.oneMinus())).mul(0.6)).mul(grain.x);
      const alb = hide.mul(grain.x.mul(0.7).add(0.62)).mul(b.mul(0.4).add(0.8)).add(hide.mul(worn).mul(1.4)).toVar();
      // raised bands with a gilt line on either side
      const bandsN = floor(a.mul(3)).add(4).toVar();
      const v = y.mul(bandsN).toVar();
      const off = fract(v).sub(0.5).mul(size.y).div(bandsN).toVar();
      const inner = sst(0.06, 0.1, y).mul(sst(0.94, 0.9, y)).toVar();
      const hub = exp(off.mul(off).mul(-420)).mul(inner).toVar();
      const slope = off.mul(hub).mul(-30).toVar();
      const line = sst(0.028, 0.014, abs(abs(off).sub(0.13))).mul(inner).toVar();
      // the label: a patch of another leather with lines of lettering
      const part = floor(bandsN.mul(0.72)).toVar();
      const isLabel = step(part.sub(0.4), floor(v.sub(0.5))).mul(step(floor(v.sub(0.5)), part.add(0.4)).mul(step(0.3, b))).toVar();
      const ly = fract(v.sub(0.5)).toVar();
      const patch = isLabel.mul(sst(0.2, 0.23, ly)).mul(sst(0.8, 0.77, ly)).toVar();
      const rowsT = floor(ly.mul(9)).toVar();
      const word = kit.rnd(floor(t.mul(size.x).mul(16).add(60)).add(rowsT.mul(31)).add(key), 84);
      const letters = patch.mul(step(0.3, word)).mul(sst(0.25, 0.35, fract(ly.mul(9)))).mul(sst(0.85, 0.75, fract(ly.mul(9)))).mul(sst(0.72, 0.62, abs(t))).mul(step(2.5, rowsT)).mul(step(rowsT, 5.5)).toVar();
      alb.assign(mix(alb, mix(vec3(0.16, 0.02, 0.02), vec3(0.02, 0.05, 0.035), step(0.5, series)), patch.mul(0.85)));
      const rim = isLabel.mul(sst(0.03, 0.015, abs(abs(ly.sub(0.5)).sub(0.27))));
      const gilt = max(max(line, rim), letters.mul(near)).mul(grain.w.mul(0.3).add(0.7)).toVar();
      const lit = gilt.mul(out).toVar();
      return { alb, gilt, slope, grain, glow: mix(lampC, u.colA, step(0.76, series)).mul(lit).mul(0.95).add(alb.mul(out).mul(0.45)).toVar() };
    };
    const finish = (p, V, n, l, ao, near) => kit.light({
      p, n, V, alb: l.alb.mul(l.gilt.oneMinus()), rough: mix(l.grain.x.mul(-0.2).add(0.55), float(0.26), l.gilt), f0: mix(vec3(0.045), gold.mul(0.85), l.gilt), ao, gloss: mix(float(0.8), float(1.5), l.gilt), emit: l.glow,
    });

    // the books beside the flight, each a solid of its own: a round back, boards, and the block of pages between them
    const bookG = (tag) => {
      const position = []; const normal = []; const part = []; const index = [];
      const quad = (pts, n, is2) => { const k = position.length / 3; pts.forEach((q, i) => { position.push(...q); normal.push(...(Array.isArray(n[0]) ? n[i] : n)); part.push(is2 + tag); }); index.push(...(n[1] === 1 ? [k, k + 1, k + 2, k, k + 2, k + 3] : [k, k + 2, k + 1, k, k + 3, k + 2])); };
      const plan = [[0, -0.5, 0, -1], [0.86, -0.5, 0, -1]];
      for (let i = 0; i <= 8; i++) { const a = (i / 8 - 0.5) * Math.PI; plan.push([0.88 + 0.12 * Math.cos(a), 0.5 * Math.sin(a), Math.cos(a), Math.sin(a)]); }
      plan.push([0.86, 0.5, 0, 1], [0, 0.5, 0, 1]);
      for (let i = 0; i + 1 < plan.length; i++) {
        const [a, b] = [plan[i], plan[i + 1]];
        quad([[a[0], 0, a[1]], [a[0], 1, a[1]], [b[0], 1, b[1]], [b[0], 0, b[1]]], [[a[2], 0, a[3]], [a[2], 0, a[3]], [b[2], 0, b[3]], [b[2], 0, b[3]]], i === 0 || i === plan.length - 2 ? 1 : 0);
      }
      // the top: boards at its sides, pages a little lower between
      quad([[0, 1, -0.5], [1, 1, -0.5], [1, 1, -0.4], [0, 1, -0.4]], [0, 1, 0], 1);
      quad([[0, 1, 0.4], [1, 1, 0.4], [1, 1, 0.5], [0, 1, 0.5]], [0, 1, 0], 1);
      quad([[0, 0.965, -0.4], [0.93, 0.965, -0.4], [0.93, 0.965, 0.4], [0, 0.965, 0.4]], [0, 1, 0], 2);
      return geometryOf(T, { position, normal, part }, index, ALL);
    };
    const g = positionGeometry; const gn = normalGeometry;
    /** A shape of the tower's set has its `part` numbers from 10, the door's from 20. */
    const partAt = S.attribute('part', 'float');
    const inWell = both ? step(9.5, partAt).mul(step(partAt, 19.5)) : float(round ? 1 : 0);
    const tagAt = mod(partAt, 10);
    /** Two meshes of one material: the hall's shape and the tower's. */
    const pair = (name, hall, well, spec) => {
      const body = kit.body(name, (nave ? hall : well)(), { ...spec, count: null });
      const list = {};
      if (nave) list.nave = body;
      if (round) {
        list.shaft = nave ? new T.Mesh(well(), body.material) : body;
        list.shaft.frustumCulled = false;
        list.shaft.renderOrder = body.renderOrder;
        list.shaft.name = body.name;
      }
      return list;
    };

    const bi = float(instanceIndex);
    const books = (() => {
      const hallCell = kit.cell(floor(bi.div(N.rows.mul(2))), BOOK, 10);
      const ring = floor(U.cam.z.sub(RINGS[0]).div(SHAFT.shelf)).sub(floor(bi.div(N.m)));
      const id = pick(inWell, () => hallCell.id, () => mod(bi, N.m));
      const row = pick(inWell, () => mod(floor(bi.div(2)), N.rows), () => ring);
      const side = pick(inWell, () => mod(bi, 2), () => float(0));
      const zc = pick(inWell, () => hallCell.z, () => ring.mul(SHAFT.shelf));
      const sign = side.mul(2).sub(1);
      const e0 = edgeAt(id, row, side, inWell);
      const e1 = edgeAt(id.add(1), row, side, inWell);
      const thick = e1.sub(e0).sub(0.035);
      const high = heightOf(id, row, side);
      const out = outOf(id, row, side, zc);
      const key = bookKey(id, row, side);
      // some lean on their neighbours
      const slack = sst(0.86, 0.95, kit.rnd(key, 76)).mul(0.13);
      // (one side's books are turned round, not mirrored: both show their outside)
      const gz = g.z.mul(sign);
      const inHall = () => {
        const at = vec3(sign.mul(N.back.sub(0.25).sub(g.x.mul(1.72)).sub(out)), row.mul(SHELF).add(FLOOR + 0.62).add(g.y.mul(high)), e0.add(e1).mul(0.5).add(gz.mul(thick)).add(g.y.mul(slack)));
        return at;
      };
      // in the tower a book stands on its ring with its head toward the light: the shape is upside down there, so that its closed end looks back at the flight
      const angle = e0.add(e1).mul(0.5 / BOOK).div(N.m).mul(TAU);
      const [ca, sa] = [cos(angle), sin(angle)];
      const inTower = () => {
        const from = N.r.sub(0.25).sub(g.x.mul(1.72)).sub(out);
        const along = g.z.mul(thick).negate().add(g.y.mul(slack));
        return vec3(ca.mul(from).sub(sa.mul(along)), sa.mul(from).add(ca.mul(along)), zc.sub(0.1).sub(high.mul(g.y.oneMinus()))).add(vec3(middle(zc), 0));
      };
      let at = pick(inWell, inHall, inTower);
      let nn = pick(inWell, () => vec3(sign.mul(gn.x).negate(), gn.y, gn.z.mul(sign)), () => vec3(ca.mul(gn.x).negate().add(sa.mul(gn.z)), sa.mul(gn.x).negate().sub(ca.mul(gn.z)), gn.y));
      let up = pick(inWell, () => vec3(0, 1, 0), () => vec3(0, 0, -1));
      let lies = float(0);
      let gone = float(0);
      if (open || wet) {
        // off the shelf: some lie on the floor before it, and those of the lowest shelf float when the water has them; the others are gone
        const loose = open ? max(sst(-0.05, 0.45, row.add(0.4).sub(topAt(zc, side))).mul(step(0.01, ruinAt(zc))), fallenAt(key, zc)) : float(0);
        const under = wet ? sst(0.35, 1.2, N.wet.x.sub(FLOOR)).mul(N.wet.y).mul(step(row, 0.5)) : float(0);
        const [r1, r2, r3] = [207, 208, 209].map((k) => kit.rnd(key, k));
        const off = max(loose, under).mul(inWell.oneMinus());
        const kept = step(r1, wet ? mix(float(0.42), float(0.26), under) : float(0.42));
        lies = off.mul(kept);
        gone = off.mul(kept.oneMinus());
        const psi = r3.mul(TAU).add(under.mul(sin(U.t.mul(0.13).add(r1.mul(40))).mul(0.5)));
        const [cp, sp] = [cos(psi), sin(psi)];
        const spread = mix(r2.mul(r2).mul(6.5), r2.mul(13), under);
        const low = float(FLOOR + 0.1).add(r2.oneMinus().mul(r1).mul(1.6));
        const lie = vec3(sign.mul(N.back.sub(DEEP + 0.7).sub(spread)), wet ? mix(low, N.wet.x.sub(0.06).add(sin(U.t.mul(0.9).add(r3.mul(50))).mul(0.05)), N.wet.y.mul(step(low, N.wet.x))) : low, zc.add(r3.sub(0.5).mul(7)));
        const across = g.x.sub(0.5).mul(1.72); const along = g.y.sub(0.5).mul(high);
        const flat = lie.add(vec3(sp.mul(across).add(cp.mul(along)), g.z.add(0.5).mul(thick), sp.mul(along).sub(cp.mul(across))));
        at = mix(at, flat, lies);
        nn = normalize(mix(nn, vec3(sp.mul(gn.x).add(cp.mul(gn.y)), gn.z, sp.mul(gn.y).sub(cp.mul(gn.x))), lies));
        up = normalize(mix(up, vec3(cp, 0.02, sp), lies));
      }
      // nothing stands past the front, nor before a window
      let hide = sst(0.5, 0.9, gone);
      if (round) hide = max(hide, step(windowAt(angle, zc.sub(1.3)), 0.75).mul(inWell));
      if (both) hide = max(hide, mix(step(N.nave.x, zc).mul(step(zc, N.nave.y)), step(N.shaft.x, zc).mul(step(zc, N.shaft.y)), inWell).oneMinus());
      const local = mix(at, vec3(0, -400, zc), step(0.5, hide));
      if (open) nn = normalize(vec3(nn.x, nn.y, nn.z.mul(ruinAt(zc).mul(lies.oneMinus()).mul(-0.5).add(1))));
      const place = world(local);
      const bAt = varying(place, 'bookAt');
      const bN = varying(kit.bend(nn, zc), 'bookN');
      const bU = varying(up, 'bookU');
      const bQ = varying(vec4(gz.mul(2), pick(inWell, () => g.y, () => g.y.oneMinus()), key, tagAt), 'bookQ');
      const bV = varying(vec4(thick, high, out.mul(lies.oneMinus()), g.x), 'bookV');
      const bGlow = varying(kit.lampGlow(place), 'bookG');
      const bL = varying(lies, 'bookL');
      const list = pair('library-books', () => bookG(0), () => bookG(10), {
        place, side: T.FrontSide,
        colour: () => {
          const p = bAt;
          const { V, near } = view(p);
          const n0 = normalize(bN).toVar();
          const id = floor(bQ.z.add(0.5)).toVar();
          const l = leather(bQ.x, bQ.y, id, bV.xy, near, sst(0.25, 1.2, bV.z));
          const board = sst(0.4, 0.6, bQ.w).toVar();
          const paper = sst(1.4, 1.6, bQ.w).toVar();
          const leaves = sin(bQ.x.mul(bV.x).mul(90)).mul(near).mul(0.12).add(0.88);
          l.alb.assign(mix(l.alb, vec3(0.66, 0.55, 0.38).mul(leaves), paper));
          l.gilt.assign(l.gilt.mul(board.oneMinus()));
          l.glow.assign(l.glow.mul(board.oneMinus()));
          const u0 = normalize(bU).toVar();
          const n = normalize(n0.add(u0.mul(l.slope.add(l.grain.y.mul(near.mul(0.13)))).add(cross(u0, n0).mul(l.grain.z.mul(near.mul(0.13)))).mul(board.oneMinus())));
          // deep between its neighbours and under the board above it is dark; a book that has come out is not
          const depth = bV.w.mul(1.72).add(bV.z).toVar();
          const own = mix(sst(0.2, 1.9, depth), float(1), sst(0.5, 0.2, board)).mul(sst(1.12, 0.55, bQ.y.mul(bV.y).div(SHELF).sub(bV.z.mul(0.25))).mul(0.6).add(0.4));
          const ao = open || wet ? mix(own, sst(-0.6, 0.8, n0.y).mul(0.6).add(0.4), bL) : own;
          const q = kit.toRoom(p).toVar();
          if (wet) soak(l, q, n, bL.mul(-0.65).add(1)); // (what floats is wet, but lies in the light)
          return kit.seal(kit.air(finish(p, V, n, l, ao, near), p, 1, bGlow), null, p);
        },
      });
      if (list.nave) list.nave.count = 2 * ROWS * Math.ceil((NEAR + 8) / BOOK);
      if (list.shaft) list.shaft.count = size.m * Math.ceil((RINGS[1] - RINGS[0]) / SHAFT.shelf);
      return list;
    })();

    // farther off the same books on one sheet
    const far = (() => {
      const sheet = (rows, columns, at) => {
        const out = kit.grid(columns, rows);
        const P = out.attributes.position;
        for (let i = 0; i < P.count; i++) P.setXYZ(i, ...at(P.getX(i), P.getY(i)));
        out.setAttribute('normal', new T.BufferAttribute(new Float32Array(P.count * 3).fill(0.577), 3));
        return out;
      };
      const z = within(kit.rowZ(g.y, 4), both ? mix(N.nave, N.shaft, inWell) : null);
      const local = pick(inWell, () => vec3(g.x.mul(N.back.sub(DEEP - 0.32)), g.z.mul(N.spring.sub(FLOOR)).add(FLOOR), z), () => vec3(vec2(cos(g.x), sin(g.x)).mul(N.r.sub(step(RINGS[1] - 5, g.y).mul(DEEP - 0.32))).add(middle(z)), z));
      const fAt = varying(world(local), 'farAt');
      const fQ = varying(vec4(local, step(0, g.x)), 'farQ');
      const fW = both ? varying(inWell, 'farW') : inWell;
      // (beside the camera the tower's sheet is the wall behind the solid books: its windows, and the dark)
      const fN = varying(step(RINGS[1] - 5, g.y).oneMinus().mul(inWell), 'farN');
      const hallRows = () => kit.rows([[NEAR - 4, NEAR + 72, 4], [NEAR + 72, 324, 12]]);
      return pair('library-far', () => kit.merge([-1, 1].map((x) => [sheet(hallRows(), Float32Array.of(0, 1), (a, b) => [x, b, a]), 0])), () => kit.merge([[sheet(kit.rows([[-4, 120, 4], [120, 324, 12]]), kit.span(64, 0, TAU), (a, b) => [a, b, 0]), 10]]), {
        place: world(local), order: 2,
        colour: () => {
          const w = both ? step(0.5, fW).toVar() : fW;
          const side = round ? pick(w, () => floor(fQ.w.add(0.5)), () => float(0)).toVar() : floor(fQ.w.add(0.5)).toVar();
          const edge = open ? heightY(topAt(fQ.z, side)).add(kit.rel(fQ.yz.mul(0.11)).x.sub(0.5).mul(1.6)).sub(fQ.y) : null;
          return where(open ? edge.greaterThanEqual(0).or(ruinAt(fQ.z).lessThanEqual(0.01)) : null, () => {
            const p = fAt;
            const { V, near, dist } = view(p);
            const c = round ? fQ.xy.sub(middle(fQ.z)).toVar() : null;
            const angle = round ? S.atan(c.y, c.x).toVar() : null;
            const up = pick(w, () => fQ.y.sub(FLOOR + 0.5).div(SHELF), () => fQ.z.negate().div(SHAFT.shelf)).toVar();
            const row0 = floor(up).toVar();
            const row = pick(w, () => clamp(row0, 0, N.rows.sub(1)), () => row0.negate()).toVar();
            const y = fract(up).mul(SHELF).sub(0.12).toVar();
            const along = pick(w, () => fQ.z, () => fract(angle.div(TAU)).mul(N.m).mul(BOOK)).toVar();
            const id0 = floor(along.div(BOOK)).toVar();
            const id = select(along.lessThan(edgeAt(id0, row, side, w)), id0.sub(1), select(along.greaterThan(edgeAt(id0.add(1), row, side, w)), id0.add(1), id0)).toVar();
            const a = edgeAt(id, row, side, w).toVar();
            const wide = edgeAt(id.add(1), row, side, w).sub(a).toVar();
            const t = along.sub(a).div(wide).mul(2).sub(1).toVar();
            const own = idOf(id, w);
            const h = heightOf(own, row, side).toVar();
            const key = bookKey(own, row, side).toVar();
            const out = outOf(own, row, side, fQ.z).toVar();
            const l = leather(t, clamp(y.div(h), 0, 1), key, vec2(wide, h), near, sst(0.25, 1.2, out));
            const sign = side.mul(2).sub(1);
            let inside = sst(h.add(0.05), h, y).mul(sst(-0.02, 0.02, y));
            let board = sst(0.02, -0.02, y).add(sst(SHELF - 0.16, SHELF - 0.12, y));
            const face = sqrt(max(float(1.05).sub(t.mul(t)), 0.05)).toVar();
            const n = normalize(pick(w, () => vec3(sign.negate().mul(face), l.slope.mul(0.4), t.mul(0.9)), () => { const rho = normalize(c); return vec3(rho.mul(face.negate()).add(vec2(rho.y.negate(), rho.x).mul(t.mul(0.9))), l.slope.mul(-0.4)); }));
            const q = fQ.xyz;
            if (open) {
              inside = inside.mul(fallenAt(key, fQ.z).oneMinus());
            }
            if (wet) soak(l, q, n);
            // from below the ring a book stands on hides its foot, the more the farther off it is
            if (round) { const hid = sst(0.3, 0, y.sub(dist.mul(0.0125).min(1.1))).mul(w).toVar(); inside = inside.mul(hid.oneMinus()); board = max(board, hid.mul(0.9)); }
            inside = inside.toVar(); board = board.toVar();
            const col = finish(p, V, n, l, sst(1.02, 0.86, abs(t)).mul(0.8).add(0.2).mul(sst(SHELF, SHELF * 0.5, y).mul(0.5).add(0.5)), near).mul(inside).toVar();
            const wood = mix(vec3(0.2, 0.09, 0.04), day.mul(0.1), 0.25).mul(sst(260, 60, dist).mul(0.4).add(0.6));
            col.addAssign(wood.mul(board).mul(0.3));
            if (round) {
              // a window: the day in panes between bars, in a frame of stone
              const d = windowAt(angle, fQ.z).toVar();
              const bars = max(sst(0.12, 0.05, abs(fract(fQ.z.div(1.6)).sub(0.5)).mul(1.6)), sst(0.12, 0.05, abs(fract(angle.mul(16 / TAU).mul(4)).sub(0.5)).mul(1.5)));
              const pane = day.mul(1.9).mul(bars.mul(0.94).oneMinus());
              const rim = vec3(0.4, 0.35, 0.28).mul(kit.amb(n, p).mul(2.2).add(day.mul(sst(1, 0, d)).mul(0.25)));
              const by = step(0.5, fN).toVar();
              col.assign(mix(col, vec3(0.05, 0.022, 0.012).mul(sst(0, SHELF * 0.6, y).mul(0.7).add(0.3)), by));
              col.assign(mix(col, mix(rim.mul(sst(1.15, 0.85, d).mul(0.7).add(0.3)), pane, sst(0.06, -0.06, d)), step(d, 1.05).mul(w)));
            }
            return kit.seal(kit.air(col, p), null, p);
          });
        },
      });
    })();

    const only = []; // what only the hall's set has: the meshes that rest while the tower is on show
    const zRows = kit.rows([[-16, 72, 2], [72, 320, 8]]);
    if (nave) {
      // the dark behind the books: drawn last, so only the gaps between them cost anything
      const kLocal = vec3(g.x.mul(N.back), g.z.mul(N.spring.sub(FLOOR).add(1)).add(FLOOR), within(kit.rowZ(g.y, 4), N.nave));
      const kAt = varying(world(kLocal), 'caseAt');
      const kQ = varying(kLocal, 'caseQ');
      const backG = kit.merge([-1, 1].map((x) => {
        const sheet = kit.grid(Float32Array.of(0, 1), kit.rows([[-16, NEAR + 12, 8]]));
        const P = sheet.attributes.position;
        for (let i = 0; i < P.count; i++) P.setXYZ(i, x, P.getY(i), P.getX(i));
        sheet.setAttribute('normal', new T.BufferAttribute(new Float32Array(P.count * 3).fill(0.577), 3));
        return [sheet, 0];
      }));
      only.push(kit.body('library-case', backG, {
        place: world(kLocal), order: 6,
        colour: () => {
          const dark = vec3(0.05, 0.022, 0.012).mul(sst(1, 0.1, fract(kQ.y.sub(FLOOR + 0.5).div(SHELF))).mul(0.8).add(0.2)).toVar();
          if (open) {
            const side = step(0, kQ.x);
            S.Discard(heightY(topAt(kQ.z, side).sub(0.75)).add(kit.rel(kQ.yz.mul(0.11)).x.sub(0.5).mul(1.6)).lessThan(kQ.y).and(ruinAt(kQ.z).greaterThan(0.01)));
            const n = vec3(side.mul(-2).add(1), 0, 0);
            dark.assign(mix(dark, dark.mul(kit.amb(n, kAt).mul(5).add(0.6)), ruinAt(kQ.z)));
          }
          return kit.seal(kit.air(dark, kAt), null, kAt);
        },
      }));
    }

    // the woodwork of a bay: the shelves' boards, uprights and cornice, the gallery and its rail, a ladder
    const forged = shapes(kit);
    const hallWorks = () => {
      const works = [];
      const put = (geo, x, y, z, tag) => works.push([geo.translate(x, y, z), tag]);
      for (const s of [-1, 1]) {
        for (let r = 0; r <= ROWS; r++) put(kit.block(DEEP - 0.1, 0.16, BAY, 0.05, 1), s * (BACK - DEEP / 2 - 0.08), FLOOR + 0.5 + r * SHELF, 0, 0);
        put(kit.block(DEEP + 0.35, 0.5, BAY, 0.08, 1), s * (BACK - DEEP / 2 - 0.1), FLOOR + 0.25, 0, 0);
        put(kit.block(DEEP + 0.7, 0.7, BAY, 0.2, 2), s * (BACK - DEEP / 2 - 0.3), SPRING + 0.3, 0, 0);
        put(kit.block(DEEP + 1.3, 0.3, BAY, 0.1, 2), s * (BACK - DEEP / 2 - 0.5), SPRING + 0.8, 0, 0);
        // an upright every half bay, a turned column before each second one (before each, when the drums are dense)
        for (const z of [-BAY / 2, 0]) put(kit.block(DEEP + 0.25, ROWS * SHELF, 0.55, 0.08, 1), s * (BACK - DEEP / 2 - 0.12), FLOOR + 0.5 + (ROWS * SHELF) / 2, z, 0);
        for (const z of size.tight ? [-BAY / 2, 0] : [-BAY / 2]) put(kit.turned([[0.62, FLOOR], [0.62, FLOOR + 0.7], [0.5, FLOOR + 0.8], [0.52, FLOOR + 1], [0.36, FLOOR + 1.25], [0.42, FLOOR + 3], [0.4, FLOOR + 6], [0.33, GALLERY - 1.7], [0.42, GALLERY - 1.55], [0.34, GALLERY - 1.4], [0.5, GALLERY - 1], [0.66, GALLERY - 0.7], [0.68, GALLERY - 0.35]], 20), s * (FRONT - 1.9), 0, z, 0);
        // the gallery: its floor, a moulded edge, a brass rail on balusters
        put(kit.block(2.6, 0.26, BAY, 0.06, 1), s * (FRONT - 1.2), GALLERY - 0.2, 0, 0);
        put(kit.block(0.3, 0.62, BAY, 0.12, 2), s * (FRONT - 2.45), GALLERY - 0.28, 0, 0);
        put(new T.CylinderGeometry(0.1, 0.1, BAY, 12, 1, true).rotateX(Math.PI / 2), s * (FRONT - 2.4), GALLERY + 1.95, 0, 1);
        put(new T.CylinderGeometry(0.05, 0.05, BAY, 8, 1, true).rotateX(Math.PI / 2), s * (FRONT - 2.4), GALLERY + 0.28, 0, 1);
        for (let k = 0; k < 16; k++) put(kit.turned([[0.07, 0], [0.09, 0.1], [0.045, 0.22], [0.05, 0.5], [0.11, 0.85], [0.05, 1.2], [0.04, 1.6], [0.08, 1.75], [0.05, 1.9]], 8), s * (FRONT - 2.4), GALLERY, -BAY / 2 + (k + 0.5) * (BAY / 16), 1);
        // the lamp: a brass arm from the upright and a shade
        const lz = -BAY / 2;
        put(new T.TorusGeometry(0.75, 0.05, 8, 16, Math.PI).rotateY(0), s * (FRONT - 0.75), GALLERY + 4.2, lz, 1);
        put(kit.turned([[0.62, -0.75], [0.6, -0.68], [0.42, -0.25], [0.2, 0.02], [0.08, 0.08], [0.06, 0.2]], 24), s * (FRONT - 1.5), GALLERY + 4.05, lz, 2);
        put(new T.SphereGeometry(0.24, 14, 10), s * (FRONT - 1.5), GALLERY + 3.5, lz, 3);
      }
      // the ladder leans on the brass rod of the left shelves
      const lean0 = 0.2; const long = GALLERY - FLOOR - 0.6;
      const stile = (z) => new T.CylinderGeometry(0.09, 0.1, long, 10, 1).rotateZ(lean0).translate(-(FRONT - 1.35), FLOOR + long / 2, z);
      works.push([stile(4.4), 0], [stile(6), 0]);
      for (let k = 1; k < 11; k++) {
        const y = (k / 11 - 0.5) * long;
        works.push([new T.CylinderGeometry(0.06, 0.06, 1.6, 8, 1).rotateX(Math.PI / 2).translate(-(FRONT - 1.35) - Math.sin(lean0) * y, FLOOR + long / 2 + Math.cos(lean0) * y, 5.2), 0]);
      }
      // (the arches of stone that the ruin is left with stand hidden in the vault while it is whole)
      if (open) works.push(...forged.arch(BACK, SPRING, 4).map(([geo, tag]) => [geo.translate(0, 0, -BAY / 2), tag]));
      return kit.merge(works);
    };
    const woodAt = (a, c, near) => {
      const w = kit.rel(vec2(c.mul(0.06), a.mul(0.006))).toVar();
      const s = kit.rel(vec2(c.mul(0.4).add(w.x.mul(0.4)), a.mul(0.013))).toVar();
      return { tone: w.x.mul(0.55).add(s.x.mul(0.45)), slope: s.y.mul(near) };
    };
    const walnut = (tone) => mix(vec3(0.075, 0.03, 0.014), vec3(0.3, 0.135, 0.058), clamp(tone.mul(1.5).sub(0.25), 0, 1));
    const works = (() => {
      const cell = kit.cell(float(instanceIndex), BAY, 1);
      const door = both ? step(19.5, partAt) : float(0);
      const turned = mod(cell.id, 2).mul(-2).add(1);
      let z = cell.z.add(g.z);
      if (both) z = mix(mix(clamp(z, N.nave.x, N.nave.y), clamp(z, N.shaft.x, N.shaft.y), inWell), N.front.add(g.z), door);
      const stones = step(3.5, tagAt).mul(step(N.spring, g.y));
      const lift = open ? stones.mul(ruinAt(cell.z).oneMinus()).mul(0.16) : float(0);
      const local = vec3(pick(inWell, () => (open ? vec2(g.x.mul(lift.add(1)), g.y.add(g.y.sub(N.spring).mul(lift))) : g.xy), () => g.xy.mul(turned).add(middle(z))), z);
      const nn = pick(inWell, () => gn, () => vec3(gn.xy.mul(turned), gn.z));
      const wAt = varying(world(local), 'worksAt');
      const wN = varying(kit.bend(nn, z), 'worksN');
      const wQ = varying(vec4(local, tagAt), 'worksQ');
      const wO = varying(gn, 'worksO');
      const wP = both ? varying(partAt, 'worksP') : null;
      const lampLevel = varying(kit.heard(float(3), ahead(cell.z)).max(0), 'worksL');
      const lampOn = varying(burns(cell.id, step(g.x, 0), cell.z.sub(BAY / 2)), 'worksB');
      const list = pair('library-works', hallWorks, () => kit.merge(forged.tower(size.r).map(([geo, tag]) => [geo, tag + 10])), {
        place: world(local), side: T.FrontSide, order: 1,
        colour: () => {
          const tag = floor(wQ.w.add(0.5)).toVar();
          const q = wQ.xyz;
          let there = null;
          let above = null;
          let broken = null;
          if (open) {
            const side = step(0, q.x);
            broken = ruinAt(q.z).toVar();
            // (the wall round the door goes from the one side's height to the other's)
            const inDoor = both ? step(19.5, wP) : null;
            const ragged = kit.rel(q.yz.mul(0.13).add(q.x.mul(0.05))).x.sub(0.5).mul(both ? inDoor.mul(4).add(1.7) : 1.7).toVar();
            above = float(-1).toVar();
            const kept = broken.lessThanEqual(0.02).toVar();
            S.If(tag.equal(4), () => {
              // an arch stands whole, or has lost the stones round a gap, or the whole side that no wall carries
              const bay = floor(q.z.div(BAY).add(1)).toVar();
              const pier = [0, 1].map((k) => kit.rnd(bay, 224 + k).toVar());
              const a = floor(S.atan(q.y.sub(N.spring).div(CROWN).max(0), q.x.div(N.back).negate()).div(Math.PI).mul(17)).add(0.5).div(17).toVar();
              const at = kit.rnd(bay, 221).mul(0.4).add(0.3).toVar();
              const gap = abs(a.sub(at)).lessThan(kit.rnd(bay, 222).sub(0.42).mul(0.55).mul(broken));
              const fell = gap.or(pier[0].lessThan(0.34).and(a.lessThan(at))).or(pier[1].lessThan(0.34).and(a.greaterThan(at)));
              const pierTop = select(side.greaterThan(0.5), pier[1], pier[0]).toVar();
              const overPier = pierTop.lessThan(0.34).and(q.y.greaterThan(pierTop.mul(2).add(0.1).mul(N.spring.sub(FLOOR)).add(FLOOR).add(ragged)));
              kept.assign(kept.or(select(q.y.greaterThan(N.spring.add(0.2)), fell, overPier).not()));
              if (both) kept.assign(kept.or(inDoor.greaterThan(0.5)));
            }).Else(() => {
              const stands = both ? mix(topAt(q.z, side), mix(topAt(q.z, float(0)), topAt(q.z, float(1)), sst(-13, 13, q.x)), inDoor) : topAt(q.z, side);
              above.assign(q.y.sub(heightY(stands).add(ragged)));
              kept.assign(kept.or(above.lessThanEqual(0)));
            });
            there = kept;
          }
          return where(there, () => {
            const p = wAt;
            const { V, near, dist } = view(p);
            const o = abs(wO).toVar();
            const isUp = sst(0.4, 0.6, o.z).toVar();
            const w = shaftAt(wQ.z);
            const wd = woodAt(mix(wQ.z, wQ.y, isUp), mix(wQ.y.add(wQ.x), wQ.x, isUp), near);
            const brass = tag.equal(1).or(tag.equal(2)).toVar();
            const n = normalize(normalize(wN).add(vec3(0, wd.slope.mul(0.05), 0))).toVar();
            const spot = kit.rel(wQ.xy.add(wQ.z).mul(0.3)).x;
            const bulb = tag.equal(3);
            const alb = select(brass, vec3(0.02), walnut(wd.tone)).toVar();
            const f0 = select(brass, gold.mul(spot.mul(0.35).add(0.6)), vec3(0.045)).toVar();
            const rough = select(brass, spot.mul(0.2).add(0.18).add(dist.mul(0.009)).min(0.7), wd.tone.mul(-0.12).add(0.36)).toVar();
            const inner = pick(w, () => sst(N.back.sub(DEEP), N.back, abs(wQ.x)), () => sst(N.r.sub(DEEP), N.r, length(wQ.xy.sub(middle(wQ.z))))).mul(0.85).oneMinus();
            let fine = null;
            if (open || both) {
              const s = kit.rel(vec2(q.x.add(q.z).mul(0.17), q.y.sub(q.z.mul(0.6)).mul(0.17))).toVar();
              const stone = tag.equal(4);
              fine = s;
              alb.assign(select(stone, vec3(0.42, 0.37, 0.3).mul(s.x.mul(0.8).add(0.4)).mul(s.w.mul(0.3).add(0.75)), alb));
              rough.assign(select(stone, float(0.86), rough));
            }
            const flame = lampC.mul(lampLevel.mul(4).add(3.4)).mul(lampOn.mul(0.97).add(0.03));
            const inShade = select(tag.equal(2), pick(w, () => sst(0.3, -0.6, normalize(wN).y), () => sst(-0.3, 0.6, normalize(wN).z)).mul(0.5), float(0));
            const lit = select(bulb, flame, lampC.mul(inShade).mul(lampLevel.mul(1.6).add(1)).mul(lampOn)).toVar();
            if (open) {
              // where it broke the wood is pale, and things grow on it
              alb.addAssign(vec3(0.2, 0.14, 0.08).mul(sst(-0.5, 0, above)).mul(broken).mul(select(tag.equal(4), float(0), float(1))));
              const over = grown(q, n, fine, select(brass, float(0.7), float(1.15)));
              alb.assign(mix(alb, over.alb, over.on)); f0.assign(mix(f0, vec3(0.03), over.on)); rough.assign(mix(rough, float(0.9), over.on)); lit.mulAssign(over.on.oneMinus());
            }
            if (wet) { const s = soaked(q); const hall = w.oneMinus(); alb.mulAssign(s.wet.mul(hall).mul(-0.78).add(1)); alb.addAssign(vec3(0.3, 0.27, 0.22).mul(s.tide.mul(hall)).mul(0.4)); rough.assign(mix(rough, float(0.12), s.wet.mul(hall).mul(0.8))); lit.addAssign(alb.add(f0.mul(0.4)).add(0.01).mul(rippled(q, n)).add(deepC.mul(0.26).add(lampC.mul(0.1)).mul(s.line)).mul(hall)); }
            return kit.seal(kit.air(kit.light({ p, n, V, alb, rough, f0, ao: inner, gloss: float(1.1), emit: lit }), p), null, p);
          });
        },
      });
      // (before the shelves of the hall stand its books; before the tower's stand its rings and beams, so there the woodwork is drawn first)
      if (list.shaft) list.shaft.renderOrder = -1;
      // (the tower's stretches end where the hall's do)
      if (list.nave) list.nave.count = 8;
      if (list.shaft) list.shaft.count = 9;
      if (both) {
        list.door = new T.Mesh(kit.merge(forged.door().map(([geo, tag]) => [geo, tag + 20])), (list.nave ?? list.shaft).material);
        Object.assign(list.door, { frustumCulled: false, renderOrder: -1, name: 'kind-library-works', count: 0 });
      }
      return list;
    })();

    if (nave) {
      // the floor: polished boards with a runner down the middle; and the vault with its skylight
      const sz = within(kit.rowZ(g.y, 8), N.nave);
      const spreadX = g.x.add(S.sign(g.x).mul(step(9, abs(g.x))).mul(N.back.sub(14)));
      const floorP = vec3(spreadX, FLOOR, sz);
      const flAt = varying(world(floorP), 'floorAt');
      const flQ = varying(vec2(spreadX, sz), 'floorQ');
      only.push(kit.body('library-floor', kit.grid(Float32Array.of(-14, -5, 0, 5, 14), zRows), {
        place: world(floorP), order: 3,
        colour: () => {
          const p = flAt;
          const { V, near, dist } = view(p);
          const q = flQ;
          // boards in a herringbone
          const s = q.mul(1 / 1.15).toVar();
          const r = vec2(s.x.add(s.y), s.y.sub(s.x)).mul(0.7071).toVar();
          const cell = floor(r).toVar();
          const way = mod(cell.x.sub(cell.y), 4).toVar();
          const flat = way.lessThan(2);
          const a = select(flat, r.x, r.y);
          const c = select(flat, r.y, r.x);
          const plank = select(flat, vec2(floor(r.x.sub(way).div(4)), cell.y), vec2(cell.x, floor(r.y.add(way).div(4)))).toVar();
          const tint = kit.rnd(plank.x.mul(7).add(plank.y.mul(13)), 91).toVar();
          const wd = woodAt(a.mul(1.15).add(tint.mul(40)), c.mul(1.15).add(tint.mul(9)), near);
          const joint = sst(0.03, 0.012, abs(fract(c).sub(0.5)).sub(0.5).negate()).mul(near);
          const boards = walnut(wd.tone.mul(0.7).add(tint.mul(0.4))).mul(joint.mul(0.6).oneMinus()).mul(1.15);
          // the runner: a field, a border and its pattern
          const x = abs(q.x).toVar();
          let rug = sst(3.62, 3.58, x);
          const fine = kit.rel(q.mul(0.31)).toVar();
          const wool = fine.x.mul(0.5).add(0.7);
          const m = vec2(q.x.mul(0.62), q.y.mul(0.62)).toVar();
          const star = abs(sin(m.x.mul(2.4)).add(cos(m.y.mul(2.4)))).toVar();
          const motif = sst(0.32, 0.22, abs(star.sub(0.9))).mul(sst(2.7, 2.6, x));
          const edge = sst(0.1, 0.05, abs(x.sub(3.3))).add(sst(0.1, 0.05, abs(x.sub(2.8)))).add(sst(0.25, 0.2, abs(fract(q.y.mul(0.8)).sub(0.5))).mul(sst(0.14, 0.1, abs(x.sub(3.05)))));
          const dyed = mix(mix(u.colB, vec3(0.3, 0.03, 0.03), 0.35).mul(0.2), gold.mul(0.3), clamp(motif.mul(0.45).add(edge.mul(0.8)), 0, 1)).mul(wool);
          let over = null;
          const room = vec3(q.x, FLOOR, q.y);
          if (open) {
            // the runner is in rags, and grass and moss have the boards
            const m1 = kit.rel(q.mul(0.052)).toVar();
            const m2 = fine;
            const on = sst(0.4, 0.56, m1.x.add(m2.x.sub(0.5).mul(0.35)).add(sst(6, 12, x).mul(0.16))).mul(ruinAt(q.y)).toVar();
            over = { on, alb: leafC.mul(m2.w.mul(0.8).add(0.25)).mul(m2.x.mul(0.9).add(0.35)).mul(0.36), n: vec3(m2.y, 0, m2.z).mul(0.5) };
            rug = rug.mul(ruinAt(q.y).mul(sst(0.6, 0.45, m1.w)).mul(0.85).oneMinus());
          }
          rug = rug.toVar();
          let alb = mix(boards, dyed, rug);
          // every board lies a hair askew, so the skylight breaks up on them
          let n = vec3(wd.slope.mul(0.03).add(tint.sub(0.5).mul(near.mul(0.03).add(0.012))).mul(rug.oneMinus()), 1, wd.slope.mul(0.02));
          let rough = mix(wd.tone.mul(0.14).add(tint.mul(0.14)).add(0.26), float(0.95), rug);
          let gloss = mix(float(0.5), float(0.05), rug);
          if (over) { alb = mix(alb, over.alb, over.on); n = n.sub(over.n.mul(over.on)); rough = mix(rough, float(0.95), over.on.max(ruinAt(q.y).mul(0.6))); gloss = gloss.mul(over.on.oneMinus()).mul(ruinAt(q.y).mul(-0.6).add(1)); }
          const ao = sst(N.back.sub(DEEP - 0.4), N.back.sub(DEEP + 3.5), x).mul(0.75).add(0.25);
          const light = kit.light({ p, n: normalize(n), V, alb, rough, f0: mix(vec3(0.05), vec3(0.015), rug), ao, gloss });
          return kit.seal(kit.air(room.y.mul(0).add(light), p), null, p);
        },
      }));
      const ang = g.x.mul(Math.PI);
      const vaultP = vec3(cos(ang).negate().mul(N.back), sin(ang).mul(CROWN).add(N.spring).add(0.6), sz);
      const vAt = varying(world(vaultP), 'vaultAt');
      const vN = varying(kit.bend(normalize(vec3(cos(ang).mul(CROWN), sin(ang).mul(N.back.negate()), 0)), sz), 'vaultN');
      const vQ = varying(vec3(g.x, vaultP.x, sz), 'vaultQ');
      only.push(kit.body('library-vault', kit.grid(kit.span(28, 0, 1), zRows), {
        place: world(vaultP), order: 4,
        colour: () => {
          const q = vQ;
          let rag = null;
          if (open) {
            // what is left of it hangs on the walls that still stand; the louder the song, the less
            const side = step(0.5, q.x);
            const e0 = min(q.x, q.x.oneMinus()).mul(2);
            const m = kit.rel(vec2(q.z.mul(0.021), q.x.mul(0.9))).x.add(kit.rel(vec2(q.z.mul(0.13), q.x.mul(3.1))).x.sub(0.5).mul(0.3));
            const stands = sst(N.rows.sub(1.4), N.rows.sub(0.2), topAt(q.z, side));
            rag = m.sub(0.5).mul(1.5).add(N.roof.oneMinus().mul(0.75)).mul(stands).sub(e0).toVar();
          }
          return where(open ? ruinAt(q.z).lessThanEqual(0.01).or(rag.greaterThanEqual(ruinAt(q.z).oneMinus().mul(-2.4))) : null, () => {
            const p = vAt;
            const { V, near } = view(p);
            const pane = sst(PANE, PANE - 0.05, abs(q.y)).toVar();
            // coffers: a sunk square with a gilt boss
            const c = vec2(q.x.mul(12), q.z.div(3)).toVar();
            const f = fract(c).sub(0.5).toVar();
            const e = float(0.5).sub(max(abs(f.x), abs(f.y))).toVar();
            const sunk = sst(0.1, 0.17, e).toVar();
            const slopeC = sst(0.08, 0.12, e).mul(sst(0.2, 0.16, e)).toVar();
            const across = step(abs(f.y), abs(f.x)).toVar();
            const rib = sst(1.1, 1, abs(mod(q.z, BAY).sub(BAY / 2))).toVar();
            const boss = sst(0.13, 0.1, length(f)).mul(rib.oneMinus()).toVar();
            const n0 = normalize(vN).toVar();
            const lean = vec3(S.sign(f.x).mul(across).mul(-0.7), 0, S.sign(f.y).mul(across.oneMinus()).mul(-0.7)).mul(slopeC).mul(rib.oneMinus());
            const n = normalize(n0.add(lean).add(vec3(f.x, 0, f.y).mul(boss).mul(5))).toVar();
            const wd = woodAt(q.z, q.x.mul(40), near);
            const paint = mix(u.colB, vec3(0.2), 0.25).mul(0.14);
            const alb = mix(walnut(wd.tone).mul(1.2), paint, sunk.mul(rib.oneMinus())).mul(boss.oneMinus()).toVar();
            if (rag) alb.addAssign(vec3(0.2, 0.15, 0.09).mul(sst(0.1, 0, rag)).mul(ruinAt(q.z)));
            const ao = mix(float(1), mix(float(0.75), float(0.42), sunk), rib.oneMinus());
            let glow = day.mul(alb).mul(sst(9, 3, abs(q.y))).mul(0.5);
            if (wet) glow = glow.add(alb.add(0.02).mul(lampC.mul(0.4).add(deepC)).mul(kit.caustic(vec2(q.z, q.y.mul(1.2)).mul(0.36), U.t.mul(0.45))).mul(N.wet.y).mul(1.5));
            const wall = kit.light({ p, n, V, alb, rough: mix(float(0.5), float(0.25), boss), f0: mix(vec3(0.04), gold.mul(0.8), boss), ao, emit: glow });
            // the glass: a pale sky in panes, with clouds going over
            const bar = max(sst(0.09, 0.05, abs(fract(q.z.div(2)).sub(0.5)).mul(2)), sst(0.1, 0.06, abs(abs(q.y).sub(PANE * 0.5))).add(sst(0.1, 0.06, abs(q.y)))).add(rib).min(1);
            const cloud = kit.rel(vec2(q.y.mul(0.012), q.z.mul(0.007).add(U.t.mul(0.004)))).x;
            const sky = day.mul(cloud.mul(1.3).add(1.15)).mul(U.loud.mul(0.5).add(0.8)).mul(bar.mul(0.95).oneMinus());
            return kit.seal(kit.air(mix(wall, sky, pane), p), null, p);
          });
        },
      }));
    }

    if (wet) {
      // the water: black, still, and the whole hall upside down in it. What it mirrors is worked out where the mirrored ray meets the wall: the
      // books of that shelf, the lamp of that bay, the gallery; or the skylight; or the open sky
      const z = within(kit.rowZ(g.y, 8), N.nave);
      const local = vec3(g.x.mul(N.back), N.wet.x, z);
      const at = varying(world(local), 'waterAt');
      const wq = varying(vec2(local.x, z), 'waterQ');
      const mirrored = (q, r, dist) => {
        const s = S.sign(r.x).toVar();
        const side = step(0, s);
        const t = N.back.sub(DEEP).sub(s.mul(q.x)).max(0).div(max(abs(r.x), 0.015)).toVar();
        const y = q.y.add(r.y.mul(t)).toVar();
        const mz = q.z.add(r.z.mul(t)).toVar();
        const up = y.sub(FLOOR + 0.5).div(SHELF).toVar();
        const row = floor(up).toVar();
        const key = bookKey(floor(mz.div(BOOK)), row, side).toVar();
        const far = sst(24, 95, t.add(dist)).toVar();
        const a = mix(kit.rnd(key, 81), float(0.5), far);
        const across = fract(mz.div(BOOK)).mul(2).sub(1).toVar();
        const round1 = mix(sqrt(max(float(1).sub(across.mul(across)), 0)).mul(0.85).add(0.15).mul(kit.rnd(key, 82).mul(0.8).add(0.5)), float(0.8), far);
        const hide = mix(mix(vec3(0.2, 0.065, 0.032), vec3(0.075, 0.04, 0.026), a), mix(u.colB, vec3(0.3), 0.3).mul(0.2), mix(step(0.45, kit.rnd(floor(key.div(6)), 83)), 0.5, far));
        const shelf = mix(sst(0.8, 0.66, fract(up)).mul(sst(0, 0.05, fract(up))).mul(round1), float(0.45), far);
        // the lamp of the bay, and what it lights
        const bay = floor(mz.div(BAY).add(1)).toVar();
        const dz = mz.sub(bay.sub(0.5).mul(BAY)); const dy = y.sub(GALLERY + 3.5);
        const d2 = dz.mul(dz).add(dy.mul(dy)).toVar();
        const on = burns(bay, side.oneMinus(), mz);
        const lit = lampC.mul(on).mul(float(1.5).div(d2.mul(0.05).add(1)));
        const edge = sst(0.75, 0.55, abs(y.sub(GALLERY - 0.15)));
        const books0 = hide.mul(shelf).mul(lit.add(day.mul(0.26)).add(lampC.mul(0.12))).mul(edge.mul(0.8).oneMinus()).mul(3);
        const glow = lampC.mul(on).mul(exp(d2.mul(-1.4)).mul(9).add(float(0.6).div(d2.mul(0.9).add(1))));
        // over the walls: the vault with its skylight
        const tv = N.spring.add(CROWN).sub(q.y).div(max(r.y, 0.03));
        const x = q.x.add(r.x.mul(tv));
        const skylight = day.mul(sst(PANE + 1.2, PANE - 1.2, abs(x))).mul(1.5).add(walnut(float(0.4)).mul(0.16));
        const col = mix(books0.add(glow), skylight, sst(-0.4, 0.4, y.sub(N.spring))).toVar();
        const air = exp(t.add(dist).mul(U.dens).negate());
        col.mulAssign(air);
        if (open) col.assign(mix(col, skyAt(r), sst(-0.4, 0.4, y.sub(heightY(topAt(mz, side)))).mul(ruinAt(mz))));
        return col;
      };
      only.push(kit.body('library-water', kit.grid(kit.span(8, -1, 1), zRows), {
        place: world(local), order: -3, // (first: what stands under it is hidden before it is worked out)
        colour: () => {
          const p = at;
          const { V, dist } = view(p);
          const q = vec3(wq.x, N.wet.x, wq.y).toVar();
          const fade = sst(130, 12, dist).mul(0.85).add(0.15).toVar();
          const a = kit.rel(vec2(q.x.mul(0.045).add(U.t.mul(0.009)), q.z.mul(0.045).sub(U.t.mul(0.012))));
          const b = kit.rel(vec2(q.x.mul(0.16).sub(U.t.mul(0.021)), q.z.mul(0.13).add(U.t.mul(0.016))));
          const slope = a.yz.mul(0.007).add(b.yz.mul(0.005)).mul(U.bass.mul(1.6).add(0.6)).mul(fade).toVar();
          // a kick runs down the hall as a swell; drops fall and make rings
          const k = U.cam.z.sub(U.play.kick.x.mul(GUST * 0.45)).sub(q.z).div(3).toVar();
          slope.addAssign(vec2(0, k.mul(exp(k.mul(k).negate())).mul(U.play.kick.y).mul(0.16)));
          let crest = float(0);
          for (const [grid, seed0] of [[17, 3], [11, 61]]) {
            const c = floor(q.xz.div(grid)).toVar();
            const id = c.x.mul(17).add(c.y.mul(29)).add(seed0);
            const beat = U.t.mul(0.13).add(kit.rnd(id, 231)).toVar();
            const now = fract(beat);
            const turn = floor(beat);
            const d = q.xz.sub(c.add(vec2(kit.rnd(id.add(turn.mul(7)), 232), kit.rnd(id.add(turn.mul(7)), 233)).mul(0.5).add(0.25)).mul(grid)).toVar();
            const e = length(d).sub(now.mul(grid * 0.5)).toVar();
            // broad ones, three crests of each, dying out as they widen
            const ring = sin(e.mul(3.1)).mul(exp(e.mul(e).mul(-0.42))).mul(now.oneMinus()).mul(sst(0, 0.06, now)).mul(sst(90, 30, dist)).toVar();
            slope.addAssign(d.div(length(d).add(0.05)).mul(ring).mul(0.12));
            crest = crest.add(ring.max(0));
          }
          const n = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar();
          const r0 = reflect(V, n).toVar();
          const r = normalize(vec3(r0.x, max(r0.y, 0.012), r0.z)).toVar();
          const nv = max(dot(n, V.negate()), 0);
          const mirror = pow(float(1).sub(nv), 2).mul(0.66).add(0.3).toVar();
          // down in it a light of the scene's own colour, in slow folds and a net of brighter lines, and dark under the shelves
          const net = kit.caustic(q.xz.add(slope.mul(6)).mul(0.2), U.t.mul(0.35)).toVar();
          const bank = sst(N.back.sub(DEEP - 0.3), N.back.sub(DEEP + 5), abs(q.x)).toVar();
          const depth = deepC.mul(net.mul(0.5).add(a.x.mul(b.x).mul(0.9)).add(0.1)).mul(bank.mul(0.8).add(0.2)).mul(U.bass.mul(0.35).add(0.75)).mul(sst(120, 20, dist).mul(0.7).add(0.3));
          const col = mirrored(q, r, dist).mul(mirror).mul(1.7).add(depth.mul(mirror.oneMinus()).mul(0.62)).toVar();
          col.addAssign(lampC.mul(0.05).add(deepC.mul(0.16)).mul(crest).mul(fade));
          // where it meets the shelves it stands up in a bright rim
          col.addAssign(deepC.mul(0.2).add(lampC.mul(0.08)).mul(sst(0.3, 0.02, abs(abs(q.x).sub(N.back.sub(DEEP - 0.05)).add(b.x.sub(0.5).mul(0.3))))));
          // the centre piece and whatever burns over it
          Loop(kit.lampAt.length, ({ i }) => {
            const L = kit.lampP.element(i).toVar(); const C = kit.lampC.element(i).toVar();
            const to = L.xyz.sub(p).toVar();
            const along = max(dot(to, r), 0).toVar();
            const h2 = dot(to, to).sub(along.mul(along)).max(0);
            col.addAssign(C.xyz.mul(float(0.5).div(h2.mul(1.1).add(C.w.mul(0.6)).add(0.12))).mul(step(0.01, along)).mul(mirror.mul(0.7).add(0.3)));
          });
          return kit.seal(kit.air(col, p), null, p);
        },
      }));
    }

    if (open) {
      // a tree that has come up through the shelves, every so many units, on the one side or the other
      // (one behind the camera counts only as far as its branches reach)
      const treeId = floor(U.cam.z.add(26).div(TREE)).sub(float(instanceIndex));
      const cell = { id: treeId, z: treeId.mul(TREE) };
      const side = step(0.5, kit.rnd(cell.id, 203)).mul(2).sub(1);
      const grew = sst(0.15, 0.95, ruinAt(cell.z));
      const sizeOf = kit.rnd(cell.id, 241).mul(0.24).add(0.86).mul(grew);
      const foot = vec3(side.mul(N.back.sub(1.7)), FLOOR, cell.z);
      const stir = (y) => sin(U.t.mul(0.8).add(cell.id)).mul(0.12).add(U.swing.mul(0.16)).mul(sst(4, 26, y));
      const turn = (v) => vec3(v.x.mul(side), v.y, v.z.mul(side));
      const tLocal = foot.add(turn(g).mul(sizeOf)).add(vec3(stir(g.y), 0, stir(g.y).mul(0.6)));
      const outside = both ? step(N.nave.x, cell.z).mul(step(cell.z, N.nave.y)).oneMinus() : float(0);
      const hidden = max(step(grew, 0.02), outside);
      const tPlace = world(mix(tLocal, foot.sub(vec3(0, 400, 0)), hidden));
      const tAt = varying(tPlace, 'treeAt');
      const tN = varying(kit.bend(turn(gn), cell.z), 'treeN');
      const tQ = varying(g, 'treeQ');
      only.push(kit.body('library-tree', kit.merge(forged.tree(size.tall)), {
        place: tPlace, count: 4, side: T.FrontSide, order: -1,
        colour: () => {
          const p = tAt;
          const { V } = view(p);
          const n0 = normalize(tN).toVar();
          const q = kit.toRoom(p).toVar();
          const fine = kit.rough3(tQ.mul(vec3(1, 0.35, 1)), n0, 0.31, 1.1);
          const wide = kit.rel(vec2(tQ.x.add(tQ.z).mul(0.09), tQ.y.mul(0.03))).toVar();
          const bark = mix(vec3(0.075, 0.05, 0.036), vec3(0.3, 0.235, 0.17), fine.h.mul(1.25).sub(0.15).max(0)).mul(wide.x.mul(0.8).add(0.5));
          const moss = sst(0.5, 0.64, wide.w.mul(0.5).add(fine.h.mul(0.35)).add(n0.y.mul(0.2)).add(sst(9, 0, tQ.y).mul(0.13))).mul(0.85);
          const alb = mix(bark, leafC.mul(fine.h.mul(0.8).add(0.25)).mul(0.34), moss);
          const glow = wet ? alb.mul(rippled(q, fine.n)).mul(2) : vec3(0);
          return kit.seal(kit.air(kit.light({ p, n: fine.n, V, alb, rough: float(0.86), f0: vec3(0.03), ao: sst(0.18, 0.62, fine.h).mul(0.65).add(0.35), gloss: float(0.4), emit: glow }), p), null, p);
        },
      }));
      // the leaves of the trees, and of what climbs the shelves and hangs from the gallery (there `cluster` tells the strand, its place and its side)
      const cluster = floor(partAt);
      const share1 = fract(partAt);
      const climbs = step(IVY.from - 0.5, cluster);
      const tone = mix(share1, fract(normalGeometry.x.add(normalGeometry.z).mul(0.5).add(0.5)), climbs);
      const kickAt = U.cam.z.sub(U.play.kick.x.mul(GUST));
      const shake = sin(U.t.mul(2.1).add(cluster.mul(1.7)).add(tone.mul(5))).mul(0.05).add(sin(U.t.mul(17).add(tone.mul(40))).mul(U.high).mul(0.07));
      const blown = (z) => { const d = kickAt.sub(z).div(11).toVar(); return exp(d.mul(d).negate()).mul(U.play.kick.y); };
      const treeLeaf = foot.add(turn(g).mul(sizeOf)).add(vec3(stir(g.y).add(shake), shake.mul(0.7), stir(g.y).mul(0.6)));
      const bay = kit.cell(float(instanceIndex), BAY, 1);
      const strand = cluster.sub(IVY.from);
      const right = mod(strand, 2);
      const strandZ = bay.z.add(floor(strand.mul(0.5)).add(0.5).mul(BAY / IVY.strands)).sub(BAY / 2);
      const hangs = max(float(GALLERY).sub(g.y), 0).mul(step(abs(g.x), N.back.sub(DEEP + 1.5)));
      const swings = sin(U.t.mul(1.1).add(strand.mul(2.3))).mul(0.035).add(blown(strandZ).mul(0.16)).mul(hangs);
      const ivyLeaf = vec3(g.xy, g.z.add(bay.z)).add(vec3(swings.mul(right.mul(-2).add(1)).add(shake.mul(0.4)), swings.mul(0.2), swings.mul(0.5).add(shake.mul(0.3))));
      const stands = heightY(topAt(strandZ, right)).sub(share1.mul(IVY.high).add(FLOOR));
      const bare = max(step(stands, 0.2), step(ruinAt(strandZ), kit.rnd(strand.add(bay.id.mul(7)), 242).mul(0.7).add(0.15)));
      const gone = max(mix(hidden, bare, climbs), both ? step(N.nave.x, strandZ).mul(step(strandZ, N.nave.y)).oneMinus() : float(0));
      const lPlace = world(mix(mix(treeLeaf, ivyLeaf, climbs), vec3(0, -400, cell.z), step(0.5, gone)));
      const lN = kit.bend(mix(turn(gn), gn, climbs), mix(cell.z, bay.z, climbs));
      const lAt = varying(lPlace, 'leavesAt');
      // (a leaf is small: its light is worked out at its corners, what shines through it too)
      const lit = varying(kit.leaf(lPlace, lN).add(sunC.mul(max(dot(lN, sun).negate(), 0).mul(1.7).add(0.25)).mul(sunAt(mix(treeLeaf, ivyLeaf, climbs)).mul(0.75).add(0.25)).mul(2)), 'leavesL');
      const lT = varying(vec2(tone, mod(cluster, 5).div(5)), 'leavesT');
      const lG = varying(kit.glowAt(lPlace), 'leavesG');
      const tree = kit.body('library-leaves', forged.leaves(size.tall), {
        place: lPlace, count: 4, order: 0,
        colour: () => {
          const p = lAt;
          const a = mix(leafC, mix(u.colA, leafC, 0.45), sst(0.35, 0.95, lT.x)).mul(lT.x.mul(0.5).add(0.62)).mul(lT.y.mul(0.35).add(0.75));
          return kit.seal(kit.thin(a.mul(0.62).mul(lit), p, lG), null, p);
        },
      });
      const ivy = new T.Mesh(forged.ivy(BACK), tree.material);
      Object.assign(ivy, { frustumCulled: false, name: tree.name, count: 8 });
      only.push(tree, ivy);
    }

    // the pages: where each is and how it is turned comes from ./library-pages.js, how it bends and flutters is worked out here
    const pages = createPages({ seed });
    const pageG = kit.grid(kit.span(8, -1, 1), kit.span(4, -1, 1));
    const tables = [['pageA', pages.a], ['pageB', pages.b], ['pageC', pages.c]].map(([name, array]) => {
      const t = new T.InstancedBufferAttribute(array, 4);
      t.setUsage(T.DynamicDrawUsage);
      pageG.setAttribute(name, t);
      return t;
    });
    const blank = new T.DataTexture(new Uint8Array([200, 190, 170, 255]), 1, 1);
    blank.needsUpdate = true;
    const art = S.texture(blank);
    const flight = S.uniform(0);
    const pi = float(instanceIndex);
    const pA = S.attribute('pageA', 'vec4');
    const pB = S.attribute('pageB', 'vec4');
    const pC = S.attribute('pageC', 'vec4');
    const turnBy = turnedBy(S);
    const phase = g.x.mul(3).add(g.y.mul(2)).add(U.t.mul(7)).add(pi.mul(1.7));
    const edge = g.x.mul(g.x);
    const shiver = pC.y.sub(0.07);
    const lift = edge.mul(pC.x).mul(0.33).add(sin(phase).mul(pC.y).mul(0.6)).add(sin(U.t.mul(47).add(g.x.mul(5)).add(pi)).mul(shiver).mul(edge).mul(0.6));
    const liftX = g.x.mul(pC.x).mul(0.66).add(cos(phase).mul(pC.y).mul(1.8));
    const liftY = cos(phase).mul(pC.y).mul(1.2);
    const pLocal = turnBy(pB, vec3(g.x.mul(0.62), lift, g.y.mul(0.86)).mul(pA.w)).add(vec3(pA.xy, pA.z.add(flight)));
    const pWorld = world(pLocal);
    const pNormal = turnBy(pB, normalize(vec3(liftX.mul(-0.86), 0.533, liftY.mul(-0.62))));
    const pgAt = varying(pWorld, 'pageAt');
    const pgN = varying(pNormal, 'pageN');
    const pgQ = varying(vec4(g.x, g.y, pi, pC.z), 'pageQ');
    const pgK = varying(pC.w, 'pageK');
    // a sheet is small: its light and the air before it are worked out at its corners
    const pgL = varying(kit.leaf(pWorld, pNormal).add(day.mul(sst(6, 0, abs(pLocal.x))).mul(0.3)), 'pageL');
    const pgG = varying(kit.glowAt(pWorld), 'pageG');
    // in a build a light leaves the centre piece on every beat and runs up the winding to the camera
    const run = pA.z.sub(mix(stage.core.z, float(4), U.play.beat.x)).div(4.5);
    const pgR = varying(exp(run.mul(run).negate()).mul(stage.core.w).mul(U.play.beat.x.oneMinus().mul(0.7).add(0.3)), 'pageR');
    const sheets = kit.body('library-pages', pageG, {
      place: pWorld, count: pages.count, order: -2,
      colour: () => {
        const p = pgAt;
        const { V, dist } = view(p);
        const front = dot(pgN, V).lessThan(0);
        const q = pgQ;
        const id = floor(q.z.add(0.5)).toVar();
        const y = q.y.mul(15).toVar();
        const r = floor(y).toVar();
        const word = kit.rnd(floor(q.x.mul(13).add(r.mul(5.3)).add(40)).add(r.mul(17)).add(id), 112);
        const lines = sst(0.3, 0.4, fract(y)).mul(sst(0.75, 0.65, fract(y))).mul(step(0.22, word)).mul(sst(0.8, 0.77, abs(q.x))).mul(sst(0.84, 0.82, abs(q.y))).mul(sst(34, 9, dist));
        const paper = vec3(0.86, 0.77, 0.6);
        // its back is an endpaper: marbled in one of the scene's three colours, with a margin
        const tone = floor(q.w.add(0.5)).toVar();
        const dye = select(tone.lessThan(0.5), u.colB, select(tone.lessThan(1.5), u.colAccent, u.colA)).toVar();
        const m = kit.rel(vec2(q.x.mul(0.11).add(id.mul(0.137)), q.y.mul(0.15).add(id.mul(0.071)))).toVar();
        const vein = sst(0.16, 0.05, abs(fract(m.x.mul(5)).sub(0.5))).mul(0.5).mul(sst(60, 20, dist));
        const inner = sst(0.93, 0.89, abs(q.x)).mul(sst(0.95, 0.92, abs(q.y)));
        const back = mix(paper.mul(0.8), mix(dye.mul(vec3(0.98, 0.9, 0.8)).mul(m.w.mul(0.6).add(0.5)), paper.mul(0.7), vein), inner);
        const [cols, rows] = SHEET;
        const uv = vec2(mod(id, cols).add(q.x.mul(0.5)).add(0.5).div(cols), float(1).sub(floor(id.div(cols)).add(q.y.mul(0.5)).add(0.5).div(rows)));
        const shown = max(art.sample(uv).xyz, 0).pow(2.2).toVar();
        const face = mix(paper.mul(lines.mul(0.72).oneMinus()), shown.mul(lines.mul(0.16).oneMinus()).add(paper.mul(sst(0.93, 0.99, max(abs(q.x), abs(q.y))).mul(0.05).add(0.012))), pgK);
        const alb = select(front, face, back).toVar();
        const own = stage.own.mul(select(front, pgK.mul(1.6).add(1), float(1.3)));
        return kit.seal(kit.thin(alb.mul(pgL.add(own).add(stage.coreC.mul(pgR))), p, pgG), null, p);
      },
    });

    sheets.userData.plays = { pages, song: kit.song }; // (for the checks and the looks: what is played now)

    // dust in the light
    const wrap = (v, c, size) => mod(v.sub(c), size).sub(size / 2).add(c);
    const dust = kit.cards('library-dust', 260, (i) => vec3(
      wrap(kit.rnd(i, 121).mul(24).add(sin(U.t.mul(0.2).add(i)).mul(1.2)), U.cam.x, 24), wrap(kit.rnd(i, 122).mul(22).sub(U.t.mul(0.14)).add(U.swing.mul(0.2)), U.cam.y, 22), wrap(kit.rnd(i.add(floor(i.div(256)).mul(5)), 123).mul(52), U.cam.z.sub(24), 52),
    ), (i) => kit.rnd(i, 124).mul(0.018).add(0.01), (i, q, dist) => day.mul(kit.disc(q)).mul(sst(1, 4, dist)).mul(sst(48, 20, dist)).mul(U.high.mul(0.4).add(0.3)));

    const loose = round ? createLoose({ seed }) : null;
    const flying = round ? createLooseMeshes({
      T, S, rel: kit.rel, hash: kit.rnd, atlas: kit.ctx.atlas ?? null, time: U.t, camZ: U.cam.z, beat: vec2(U.play.beat.x, U.play.beat.w), colours: { a: u.colA, b: u.colB, accent: u.colAccent }, pale: 0.72,
      middle: (z) => kit.toWorld(vec3(middle(z), z)),
      share: both ? (z) => sst(N.shaft.y.add(2), N.shaft.y.sub(6), z).mul(sst(N.shaft.x.sub(2), N.shaft.x.add(6), z)) : () => float(1),
      heard: (k, d) => kit.heard(floor(k.mul(15)), d.div(70)),
      // (small things a good way off: the lamps light their corners, as the pages')
      corner: (p, name, n) => ({ lit: varying(kit.leaf(p, n), `${name}L`), glow: varying(kit.glowAt(p), name) }),
      shade: (m) => kit.seal(kit.thin(m.alb.add(m.f0.mul(0.8)).mul(m.corner.lit.mul(0.8).add(stage.own.mul(0.7))).mul(m.ao).add(m.emit), m.p, m.corner.glow), null, m.p),
      mesh: ({ name, geometry, ...spec }) => kit.body(`library-${name}`, geometry, { ...spec, order: -1 }),
    }) : null;
    const scene = {
      ref: 0, cam: [0, 0, 0], hero: [0, 0, 0], swing: 0, wide: 0, tall: 0, art: false, well: 0, ring: size.r - 1.9, book: BACK - 1.9, low: -99,
    };
    const atRest = () => {
      scene.hero[0] = 0; scene.hero[1] = -2; scene.hero[2] = -24;
      scene.tall = 0;
      stage.own.value = 0.1;
      pages.reset();
      loose?.reset();
    };
    atRest();
    /** Which of the two forms stands at `z` (0 the first, 1 the second), and how far `word` has come at the flight. */
    const front = N.front;
    const formOf = (z) => (z < front.value ? second : first);
    const share = (word, k) => (first === word ? 1 - k : 0) + (second === word ? k : 0);
    const kinds = [books, far, works];
    /** What of the two forms there is, and where: from how far the visit has gone over and from the song as it is now. */
    const forms = (s, song) => {
      const { form } = s;
      front.value = form <= 0 ? -NOWHERE : form >= 1 ? NOWHERE : s.ref + 6 - COMES * (1 - form);
      const f = front.value;
      if (both) {
        const [one, two] = [[f, NOWHERE], [-NOWHERE, f]];
        const [n, w] = first === 'tower' ? [two, one] : [one, two];
        N.nave.value.set(...n);
        N.shaft.value.set(...w);
      }
      // (a visit to one hall that changes stands in one set to its end; between the hall and the tower each has its own)
      const has = (at0) => !both || (at0 ? form < 1 : form > 0);
      const there = { nave: has(first !== 'tower'), shaft: has(first === 'tower') };
      for (const pairOf of kinds) for (const k of ['nave', 'shaft']) if (pairOf[k]) pairOf[k].count = there[k] ? pairOf[k].userData.most : 0;
      for (const mesh of only) mesh.count = there.nave ? mesh.userData.most : 0;
      if (works.door) works.door.count = form > 0 && form < 1 ? 1 : 0;
      const far2 = 0.55 + 0.45 * s.far; // (a small change of the music breaks less of it and lets less water in)
      const k = easeJs(form * 1.5);
      const mood = song.mood;
      if (open) {
        N.ruin.value.set(first === 'ruin' ? 1 : 0, second === 'ruin' ? far2 : 0);
        N.roof.value = 0.3 + 0.7 * mood.loud;
        const night = easeJs((0.36 - mood.bright) / 0.26);
        N.sky.value.set(share('ruin', k), N.sky.value.y, night);
        N.green.value = lerp(0.2, 0.95, mood.tempo);
      }
      if (wet) {
        const much = share('flooded', easeJs(form)) * (second === 'flooded' ? far2 : 1);
        N.wet.value.set(lerp(FLOOR - 0.4, lerp(WATER[0], WATER[1], mood.bass), much), easeJs(much * 3));
      }
      if (round) N.top.value = share('tower', k);
      scene.well = round ? (nave ? share('tower', easeJs((form - 0.86) / 0.14)) : 1) : 0;
      scene.low = wet && N.wet.value.y > 0.3 ? N.wet.value.x + 0.16 : -99;
      // the room the camera has: the narrower of the two while it goes from the one to the other
      const wellNear = round ? (nave ? share('tower', easeJs(first === 'tower' ? (form - 0.97) / 0.03 : form / 0.6)) : 1) : 0;
      for (const key of ['a', 'b', 'below', 'holdX']) space[key] = lerp(HALL[key], WELL[key], wellNear);
    };
    const space = { ...HALL };

    const show = (s) => {
      const { m, song, ctx } = kit;
      const { camera } = ctx;
      const room = (x, z) => x - s.path(z) - s.axisX;
      scene.ref = s.ref;
      scene.cam[0] = room(s.x, s.z); scene.cam[1] = s.y - s.axisY; scene.cam[2] = s.z - s.ref;
      if (m.hero) {
        const [x, y, z] = m.hero;
        const k = 1 - Math.exp(-s.dt / 0.5);
        scene.hero[0] += (room(x, z) - scene.hero[0]) * k; scene.hero[1] += (y - s.axisY - scene.hero[1]) * k; scene.hero[2] += (Math.min(z - s.ref, -14) - scene.hero[2]) * k;
      }
      scene.swing = m.swing;
      // (the lens as it is over a bar or so: a punch of the zoom is to be seen)
      const tall = Math.tan(((camera?.fov ?? 55) * Math.PI) / 360);
      scene.tall += (tall - scene.tall) * (scene.tall ? 1 - Math.exp(-s.dt / 1.5) : 1);
      scene.wide = scene.tall * Math.min(camera?.aspect ?? 1.78, 2);
      art.value = ctx.coverTexture ?? blank;
      scene.art = art.value !== blank;
      scene.lent = ctx.stands?.holds === true;
      forms(s, song);
      pages.step(song, scene);
      if (flying) {
        // the tower has the winged books and the ink; the pages are their guest there
        loose.step(s.dt, song, scene.lent);
        flying.update(loose, scene.well > 0);
        const most = 1 - scene.well * (1 - easeJs(loose.k.pages));
        if (most < 1) for (let k = 3; k < pages.a.length; k += 4) pages.a[k] *= most;
        sheets.count = most > 0 ? pages.count : 0;
      }
      flight.value = s.ref;
      for (const t of tables) t.needsUpdate = true;

      // the hall: it darkens lamp by lamp through a build and is lit again by the drop; in a break it is dim and wide
      const { build, rest, drop, breath } = song;
      stage.dark.value = drop.on ? 0 : pages.out > PAGES.loose && song.part === 'build' ? pages.out / pages.count : 0;
      stage.lamps.value = (1 + 0.35 * (wet ? N.wet.value.y : 0)) * (1 - 0.72 * rest) * (1 - 0.9 * breath);
      const sunk = wet ? N.wet.value.y : 0; // (over the water the skylight is dim and the lamps lead)
      stage.day.value = (1 - 0.72 * sunk) * (1 - 0.72 * build) * (1 - 0.1 * rest) * (1 - 0.7 * breath) + (drop.on ? 0.25 * Math.exp(-drop.age / 3) : 0);
      N.sky.value.y = (0.72 + 0.4 * song.mood.loud) * stage.day.value;
      const hit = drop.on && !song.quiet ? (song.pos - drop.pos < 4 ? 1.25 : 0.9) * Math.exp(-song.down * 0.7) : 0;
      stage.fling.value.set(s.z + 6 - song.down * FLING, hit);
      stage.row.value.set(pages.row, Math.exp(-pages.rowAge * 4.5));
      U.dens.value = DENS * (1 + 0.5 * build - 0.3 * rest) * (1 - 0.36 * N.sky.value.x);
      stage.own.value += ((drop.on ? 0.22 : 0.07 + 0.1 * build) - stage.own.value) * (1 - Math.exp(-s.dt / 0.25));
    };

    const heaven = () => {
      const at = varying(g.add(U.cam), 'skyAt');
      return kit.body('library-sky', kit.bound(new T.SphereGeometry(385, 48, 32)), {
        place: g.add(U.cam), side: T.BackSide, order: 9,
        colour: () => {
          const rd = normalize(at.sub(cameraPosition)).toVar();
          const up = max(rd.y, 0).toVar();
          const s = max(dot(rd, sun), 0).toVar();
          const col = skyAt(rd).toVar();
          const night = N.sky.z;
          // stars by night, each with its own light, and the sun or the moon with its marks
          S.If(night.greaterThan(0.01), () => {
            const { d, own, on } = kit.starsAt(rd.xz.div(up.add(0.6)).mul(44));
            const star = exp(dot(d, d).mul(own.mul(own).mul(-190).add(-260).add(own.mul(own).mul(330)))).mul(on).mul(own.mul(own).mul(own).mul(2.4).add(0.12)).mul(sst(0.02, 0.4, rd.y));
            col.addAssign(vec3(0.85, 0.92, 1).mul(star).mul(night).mul(1.1));
          });
          const wide = rd.sub(sun).toVar();
          const disc = sst(0.9984, 0.9988, s).mul(kit.rel(wide.xy.mul(3.1)).x.mul(0.5).add(0.6));
          col.addAssign(sunC.mul(disc).mul(mix(float(6), float(2.4), night)));
          // clouds: their edge toward the light burns, their far side is in their own shade
          const uv = rd.xz.div(up.add(0.24)).mul(0.052).add(vec2(U.t.mul(0.0011), U.t.mul(0.0006))).toVar();
          const thick = (q) => kit.rel(q).x.mul(0.62).add(kit.rel(q.mul(2.9).add(0.37)).x.mul(0.27));
          const n2 = thick(uv).toVar();
          const n0 = n2.add(kit.rel(uv.mul(8.3).add(0.71)).x.mul(0.11)).toVar();
          const n1 = thick(uv.add(vec2(sun.x, sun.z).mul(0.011)));
          const cover = sst(0.4, 0.55, n0).mul(sst(-0.02, 0.2, rd.y)).toVar();
          const lit = clamp(n2.sub(n1).mul(8).add(n0.sub(n2).sub(0.055).mul(3)).add(0.45), 0, 1).toVar();
          const shade = mix(zenith.mul(0.32), horizon.mul(0.46), sst(0.5, 0, rd.y)).mul(night.mul(-0.7).add(1)).mul(N.sky.y);
          const cloud = mix(shade, sunC.mul(s.mul(s).mul(0.6).add(0.62)).add(horizon.mul(0.3).mul(night.oneMinus())), lit).add(sunC.mul(pow(s, 24)).mul(sst(0.75, 0.2, cover)).mul(0.9));
          col.assign(mix(col, cloud, cover.mul(0.86)));
          // (the open sky is behind little of the air; the end of the closed hall and of the tower is behind all of it, as the dome is)
          const end = round ? wellSky(rd).mul(N.top).add(0.01) : vec3(0.01);
          return kit.seal(kit.air(mix(end, col, N.sky.x), at.sub(rd.mul(N.sky.x.mul(370)))), null, at);
        },
      });
    };

    const objects = [open ? heaven() : kit.dome(), ...kinds.flatMap((list) => Object.values(list)), ...only, sheets, ...(flying ? flying.objects : []), dust];
    for (const mesh of objects) mesh.userData.most = mesh.count ?? 1;
    const branches = open ? forged.reach(size.tall) : [];
    const [mx, my] = [0, 1].map((i) => (z) => middleAt(z)[i]);
    /** The way of the beams of each form: they lean from the skylight, from the sun, from the tower's windows. */
    const LEAN = { hall: [0.3, -0.42], flooded: [0.3, -0.42], ruin: [-SUN[0] / SUN[1], -SUN[2] / SUN[1]], tower: [0.8, 0.55] };

    return {
      objects,
      pages,
      /** The room the camera may roam, as the form of the moment leaves it. */
      room: space,
      /** For the checks: what goes from the one form to the other. */
      numbers: N,
      /** How open to the sky the camera's place is: a guest's snow falls in the ruin alone. */
      airy: () => (open ? lerp(N.ruin.value.x, N.ruin.value.y, easeJs((front.value + 16 - scene.ref - scene.cam[2]) / 32)) : 0),
      rest: atRest,
      dispose: () => { blank.dispose(); flying?.table.dispose(); },
      update(s) {
        const { m, song } = kit;
        show(s);
        const go = easeJs(s.form * 1.6);
        const tx = lerp(LEAN[first][0], LEAN[second][0], go); const tz = lerp(LEAN[first][1], LEAN[second][1], go);
        U.tilt.value.set(tx, tz);
        const step27 = formOf(s.z - 24) === 'tower' ? 2 * BAY : 27;
        const first27 = Math.floor(s.z / step27 + 0.55);
        for (let k = 0; k < 3; k++) {
          const z = (first27 - k) * step27;
          const word = formOf(z);
          const fade = Math.min(1, Math.max(0, (s.z + 16 - z) / 12)) * Math.min(1, Math.max(0, (z - s.z + 2.4 * step27) / 24));
          const most = 1.1 * fade * (0.75 + 0.5 * m.loud) * (1 - 0.8 * song.build) * (1 + 0.5 * song.rest) * (1 - 0.8 * song.breath);
          if (word === 'tower') {
            // through the windows of every second bay, down across the well
            const y = size.r * 0.7; const at = z + BAY + 1.6;
            kit.beam(k, s.path(at) + s.axisX - y + tx * y + mx(at), at + tz * y, 1.7, most * 1.5);
          } else {
            const y = SPRING + CROWN;
            const sunny = word === 'ruin' ? 1.25 * (1 - 0.72 * N.sky.value.z) : word === 'flooded' ? 0.5 : 1;
            const x = word === 'ruin' ? tx * 2 - 1.5 + 5 * (kit.rndJs(first27 - k, 251) - 0.5) : tx * y;
            kit.beam(k, s.path(z) + s.axisX + x, z + (word === 'ruin' ? 0 : tz * y), word === 'ruin' ? 2.2 : 2.7, most * sunny);
          }
        }
        // the centre piece lights the winding pages while the hall goes dark
        const glow = 1 + 1.6 * song.build;
        const c0 = kit.lampOf[0]; const most = Math.max(c0.x, c0.y, c0.z, 1e-3);
        stage.coreC.value.setRGB(0.35 + 0.65 * (c0.x / most), 0.35 + 0.65 * (c0.y / most), 0.35 + 0.65 * (c0.z / most));
        stage.core.value.set(0, 0, scene.hero[2], pages.act.kind === 'spiral' ? 1.5 * song.build * song.beat : 0);
        kit.lampAt[0].w *= 1 + 0.9 * song.build;
        for (const c of ['x', 'y', 'z']) kit.lampOf[0][c] *= glow;
        const bay = Math.floor(s.z / BAY) + 1;
        for (let k = 0; k < 6; k++) {
          const id = bay - (k >> 1);
          const dir = k % 2 ? 1 : -1;
          const word = formOf((id - 0.5) * BAY);
          const well = word === 'tower';
          const z = well ? id * BAY - BAY / 2 + 2.6 : (id - 0.5) * BAY;
          // (by day the ruin's lamps are lit in the nearest bays alone)
          const reach = word === 'ruin' ? 1.7 + 0.9 * Math.min(1, 2 * N.sky.value.z) : 2.6;
          const near = Math.min(1, Math.max(0, (s.z - z + 24) / 14)) * Math.min(1, Math.max(0, (z - s.z + reach * BAY) / 26));
          const c = kit.tone(0, 0.9);
          c.r = c.r * 0.4 + 0.6; c.g = c.g * 0.4 + 0.38; c.b = c.b * 0.4 + 0.16;
          const since = song.drop.age - Math.max(0, s.z - z) / RELIGHT;
          const on = (kit.rndJs(id * 2 + (dir < 0 ? 1 : 0), 105) * 0.86 + 0.06 >= stage.dark.value ? stage.lamps.value : 0) + (since > 0 ? 1.5 * Math.exp(-2.6 * since) : 0);
          const power = (0.75 + 1.1 * Math.max(0, m.x[3])) * near * on;
          if (well) kit.lamp(1 + k, s.path(z) + s.axisX + mx(z) + dir * (LIP - 1.5), s.axisY + my(z), z, 8, c, power * 0.9, 0.9);
          else {
            // (in the ruin the lamp of a wall that fell is dark, and the day needs few)
            const fell = word === 'ruin' ? smallest(heightJs(z, dir > 0 ? 1 : 0)) * (0.35 + 0.65 * N.sky.value.z) : 1;
            kit.lamp(1 + k, s.path(z) + s.axisX + dir * (FRONT - 1.7), s.axisY + GALLERY + 3.2, z, 7.5, c, power * fell * (word === 'flooded' ? 1.1 : 1), 0.7);
          }
        }
      },
      solid(x, y, z) {
        const word = formOf(z);
        if (both && Math.abs(z - front.value) < 1.6 && Math.hypot(x, y) > DOOR - 0.2) return true;
        if (word === 'tower') return Math.hypot(x - mx(z), y - my(z)) > LIP - 0.4;
        if (y < FLOOR + 1 || Math.abs(x) > BACK - 5 || y > SPRING - 0.4) return true;
        if (wet && y < N.wet.value.x + 0.3) return true;
        if (word !== 'ruin') return false;
        const no = Math.floor(z / TREE + 0.5);
        const side = treeSide(kit, z) * 2 - 1;
        const by = (kit.rndJs(no, 241) * 0.24 + 0.86);
        const [lx, ly, lz] = [((x - side * (BACK - 1.7)) * side) / by, (y - FLOOR) / by, ((z - no * TREE) * side) / by];
        return branches.some(([px, py, pz, r]) => (px - lx) ** 2 + (py - ly) ** 2 + (pz - lz) ** 2 < (r + 0.3) ** 2);
      },
    };
  },
};
