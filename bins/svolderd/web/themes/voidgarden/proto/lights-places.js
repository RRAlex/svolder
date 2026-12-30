/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Where light may stand in each drawn place, and of what it is made there (./lights.js draws it, ./lights-forms.js says how it stands and moves).
// A place lends its own parts: the gap between two basalt columns, a shelf's upright, a string, the spokes of a clock. An idea a place has no
// part for is not there, and says why (`NOT_HERE`); so is what was picked out by eye (`PICKED_OUT`).
//
//   siteOf(host)       `{ can(idea, form), idea(idea, form), why(idea, form) }` for the place as it is built in this visit
//   What `idea` gives: `{ style, water(s), begin(s), ... }` and of these what its forms ask for:
//     post(k, side)       an upright thing, the k-th ahead on a side: `{ a, b, bow, r, own, no, k }`, `no` its number in the world, `k` how much of it is seen
//     level(i, side, n)   the level things of the step `i` of `n`: a list of the same; `level.each` how many of the steps stand at one place
//   `each` is how many of the openings or panels stand at one place, `slack` how far behind the eye a thing may still be drawn, `count` how many frames stand
//   one behind the other where six are too few
//     open(j)             the j-th opening across the way (./lights-forms.js `outlineAt`)
//     bay(k, side)        an opening at the side; `into` the way a door of it swings, `room` how far it may reach there
//     stand(k, side)      a place for a panel: its foot `c`, the vector `u` along it, `w` half its width, `h` its height
//     along(d, j)         the same, `d` units along the `j`-th folding screen ahead; `out` the way across it
//     leaf(i, n, open, j) the sheet `i` of a flower: `{ c, x, y }`

import { GIANT, ICE, giantOf } from './cave-forms.js';
import { archOf, arenaOf } from './arches-plan.js';
import { groundAt as gardenAt, levelOf as pondAt } from './garden-plan.js';
import { RAY, VEIL, cloth, fountain, openSites, reachNow, rising, standing } from './lights-open.js';
import { ROOM, middleAt, sizesOf as librarySizes } from './library-forms.js';
import { hash2 } from './noise.js';
import { R as THICK, bowlOf, naveOf, standOf } from './pipes-forms.js';
import { LONG, WELL, fieldAt, highOf } from './stairs-forms.js';
import { floorAt } from './waves-forms.js';
import { clamp, lerp, mod, sst } from '../num.js';

const TAU = Math.PI * 2;

/** Why an idea is not in a place, by place and build (`*` every build that is not named). */
export const NOT_HERE = Object.freeze({
  bars: {
    arches: { ruin: 'the ruin is a few leaning stones: nothing upright in a row' },
    waves: { ice: 'the ice is plates, and light stands in them' },
    cave: { hall: 'the hall has one light: the hole in its roof' },
    sea2: { deep: 'the deep has its own small lights, a bar would drown them' },
  },
  frames: {
    arches: { ruin: 'single arches that lean, each its own way: a frame in one looks lost' },
    waves: { '*': 'only the tunnel is a way through' },
    pipes: { '*': 'only the cave has a roof to frame' },
    grooves: { '*': 'a record has no doors; only the wax tunnel has rings' },
    garden: 'nothing in a garden is a door',
    clouds: 'a cloud has no edge a frame could sit in',
    whirl: 'the rock arches turn round the eye and never stand in a row',
    stairs: { '*': 'only the well has a round to frame' },
    library: { ruin: 'half the shelves have fallen: a frame would stand round nothing' },
    instrument: { wires: 'the bridges\' openings are hung with cables' },
    cave: { '*': 'the rock has no even opening; only the ice has been melted round' },
    machine: { orrery: 'the rings of the suns turn already', apart: 'the hoops turn already' },
    sea2: { '*': 'only the whale\'s ribs make a row of doors' },
  },
  panels: {
    waves: { tunnel: 'the wave is closed round the way: a sheet in it is a wall' },
    pipes: 'the heads of the columns are the only flat things: no two have one outline, and they move with every hit',
    grooves: 'a record is one flat thing already',
    garden: { grass: 'the blades hide whatever stands among them', caps: 'the caps are lamps already', winter: 'the frozen brook lights from below already' },
    stairs: { well: 'the falls of the well are lit from their basins already', terraces: 'the steps are too low: a hand of water', broken: 'the falls there are lit from their basins already' },
    library: { tower: 'the tower is all books, and turns' },
    instrument: 'the body is closed and all of it is bent: a flat sheet would be a part left over',
    cave: { ice: 'the walls are ice lit from behind already', crystals: 'the crystals are the clear things there' },
    machine: { hall: 'the clock faces are the flat things there, and lit', orrery: 'nothing flat', apart: 'the dial is the flat thing there, and lit' },
    sea2: { deep: 'nothing flat grows in the deep' },
  },
});

/** What a place has the room for and does not show, picked out by eye. By place and build, then idea. */
export const PICKED_OUT = Object.freeze({
  'arches nave': { panels: ['row', 'stair'] },
  'arches sunk': { panels: ['screen'] },
  'arches arena': { panels: ['screen'] },
  'arches ruin': { panels: ['stair'] },
  'garden grass': { bars: ['fan'] },
  'stairs steps': { panels: ['row'] },
  'waves ice': { panels: ['screen', 'stair', 'leaves'] },
});
const PICKED = 'picked out by eye';

/** Numbers a place counts its parts by: the first ahead of `z` in steps of `step`. */
const firstOf = (z, step, off = 0) => Math.floor((z - off) / step);
/** What is seen of a thing at `z`: it comes out of the haze at `far`, or where the form begins, and is whole a third nearer. */
const seenAt = (s, z, far, near = 0) => { const f = Math.min(far, reachNow()); return sst(f, f * 0.7, s.z - z) * (near ? sst(near * 0.4, near, s.z - z) : 1); };
/** The folding screens: the `j`-th that is not passed yet begins at `z` on the side `d`; each is up to `long` and the next stands `step` further on, on the other side. */
const screenAt = (z, j, long, step) => { const m = firstOf(z + long - 6, step) - j; return { z: m * step, d: mod(m, 2) ? 1 : -1, far: 2 * step - long + 4 }; };
/** A folding screen stands a little across the way on the side `d`: the vector along it, and across it. */
const aslant = (d) => ({ u: [d * 0.2, 0, 0.98], out: [0.98, 0, -d * 0.2] });
const vec = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };

/** A flower of sheets round `c`: its middle, how long and wide a leaf is, how far from upright it opens (0 closed, 1 flat), turned by `turn`. */
const petal = (c, i, n, { long, wide, open, turn = 0, ring = 0.6, bent = 0 }) => {
  const a = (i / n) * TAU + turn;
  const out = [Math.cos(a), 0, Math.sin(a)];
  const lean = lerp(0.18, 1.25, open) + bent * (i % 2);
  const y = [out[0] * Math.sin(lean), Math.cos(lean), out[2] * Math.sin(lean)];
  const x = [-out[2], 0, out[0]];
  const h = long / 2;
  return { c: [c[0] + out[0] * ring + y[0] * h, c[1] + y[1] * h, c[2] + out[2] * ring + y[2] * h], x: x.map((v) => v * wide), y: y.map((v) => v * h) };
};

/** The ground under a thing, taken up over some metres of flight: what stands on water that runs under it does not jolt with every rib of it. */
const eased = (at, ground) => {
  const kept = new Map();
  return (x, z) => {
    const key = `${Math.round(x)} ${Math.round(z)}`;
    const to = ground(x, z);
    const was = kept.get(key);
    const y = was ? was.y + (to - was.y) * (1 - Math.exp(-Math.abs(at.s.z - was.z) / 7)) : to;
    if (was) { was.y = y; was.z = at.s.z; } else kept.set(key, { y, z: at.s.z });
    if (kept.size > 80) kept.delete(kept.keys().next().value);
    return y;
  };
};
/** A drawn place as the open worlds lie (./lights-open.js): its way, and the ground beside it (`floor` under a room's axis). */
const laid = (host, floor = -10) => {
  const at = host.at ?? { s: null };
  const land = Boolean(host.P?.line);
  const ground = land && ((x, z) => host.kit.over.ground(x, z));
  return {
    at, place: host.place, kit: { rndJs: host.kit.rndJs ?? ((a, b) => hash2(a * 0.731 + 13.1, b * 1.37 + 5.3)) },
    begin: (s) => { at.s = s; },
    open: land
      ? { line: (z) => host.P.line(z), height: host.place === 'whirl' ? eased(at, ground) : ground, axisY: () => 0 }
      : { line: (z) => at.s.path(z) + at.s.axisX, height: () => at.s.axisY + floor, axisY: () => at.s.axisY },
  };
};
/** Beams in a place with nothing for light to stand in: rays out of what is under the way, at both sides and in bursts. `post`, `open`: the numbers of ./lights-open.js. */
const beams = (host, { post, open, style = null, floor }) => {
  const q = laid(host, floor);
  return { style: { ...RAY, ...style }, forms: [...(post ? ['row'] : []), ...(open ? ['fan'] : [])], post: post && rising(q, post), open: open && fountain(q, open), begin: q.begin };
};
/** Sheets of light there: blades beside the way, or one long cloth high over it. */
const cloths = (host, { stand, along, style = null, floor }) => {
  const q = laid(host, floor);
  return { style: { ...VEIL, ...(along ? { hang: 1, join: 1, curl: 0.05, sway: 0.18, twist: 0, cup: 0, reach: 30, wash: 2.1, air: 0.4 } : { taper: 1, curl: 0.3, twist: 0.8 }), ...style }, forms: [along ? 'screen' : 'row'], stand: stand && standing(q, stand), along: along && cloth(q, along), begin: q.begin };
};

// ------------------------------------------------------------------ the lands
const lands = {
  arches({ P, form, world }) {
    const at = { s: null };
    const begin = (s) => { at.s = s; };
    const water = () => 0;
    const sunk = form === 'sunk';
    const ahead = (j) => firstOf(at.s.z, P.stride) - j;
    /** The great arch of the cell `n`, just inside its stones. */
    const arch = (j) => {
      const n = ahead(j);
      const z = n * P.stride;
      const A = archOf(P, n);
      const w = A.a - 2.3;
      return { no: -n, c: world(0, 0, z), u: [1, 0, 0], w, h: A.hs - (sunk ? P.sink : 0), top: 'pointed', point: (A.rho - 2.3) / w, on: [0, 0, -1], deep: 1.8, k: seenAt(at.s, z, 260), inner: 1, r: 0.24, near: 0.42 };
    };
    /** The wheel in the arena's lake. */
    const wheel = (j, far = 300) => {
      const { z0 } = arenaOf(P, ahead(0));
      // (behind the wheel of this round, the next one)
      const zc = z0 - P.turn / 2 - (j + (at.s.z < z0 - P.turn / 2 - 4 ? 1 : 0)) * P.turn;
      const r = P.wheel - 2.5;
      return { no: Math.floor(-zc / P.turn + 0.25), c: world(0, P.wheel - 10, zc), u: [1, 0, 0], w: r, h: r, top: 'circle', k: seenAt(at.s, zc, far), inner: 1, r: 0.24, deep: 1.6, on: [0, 0, -1] };
    };
    const w = P.bay;
    const face = P.wall - 2.4;
    const nave = form === 'nave' || !form;
    const pier = (k, side) => {
      const m = firstOf(at.s.z, w, (-P.bays / 2) * w) - k;
      const z = (m - P.bays / 2) * w;
      return { no: -m, a: world(side * face, 1.5, z), b: world(side * face, P.low + 1.5, z), own: hash2(m, side + 5), k: seenAt(at.s, z, 200), r: 0.34 };
    };
    const r = Math.min(w * 0.36, 6.2);
    const side = (k, d) => {
      const m = firstOf(at.s.z, w, (0.5 - P.bays / 2) * w) - k;
      const z = (m + 0.5 - P.bays / 2) * w;
      return { no: -m, c: world(d * (face + 0.7), 1.1, z), u: [0, 0, -1], into: [-d, 0, 0], w: r - 0.9, h: P.low, top: 'round', k: seenAt(at.s, z, 200), r: 0.26, inner: 1 };
    };
    // the panels stand in the canal
    const stand = (k, d) => {
      const step = 19;
      const off = d > 0 ? step / 2 : 0;
      const m = firstOf(at.s.z - 8, step, -off) - Math.floor(k);
      const z = m * step - off;
      const a = 0.62;
      return { no: -m, c: world(d * 12.6, -0.3, z), u: [Math.cos(a), 0, Math.sin(a) * d], w: 2.5, h: 10 + 2 * (hash2(m, d) - 0.5), k: seenAt(at.s, z, 210) };
    };
    const along = (dist, j) => { const { z: z0, d, far } = screenAt(at.s.z, j, 36, 50); const z = z0 - dist; return { c: world(d * (14.2 - dist * 0.16), -0.3, z), ...aslant(d), w: 2.5, h: 10.6, k: seenAt(at.s, z, far + dist) }; };
    const slabs = { style: { sheet: 'slab', outline: 'broken', tone: [0.36, 0.34, 0.31], reach: 12, throw: 2.2, much: 26, thick: 0.4 }, forms: ['row', 'screen', 'stair'], stand, along, begin, water };
    if (form === 'ruin') return { bars: null, frames: null, panels: slabs };
    const glass = { stroke: 'glass', glow: 2, reach: 11 };
    if (form === 'arena') {
      return {
        bars: { style: glass, forms: ['ring'], open: (j) => (j < 2 ? wheel(j) : null), begin, water }, frames: { style: glass, forms: ['nest'], open: (j) => (j ? null : wheel(0, Math.min(300, P.turn - 6))), begin, water }, panels: slabs,
      };
    }
    return {
      bars: { style: glass, forms: nave ? ['row', 'fan', 'ring'] : ['fan', 'ring'], post: pier, open: arch, begin, water },
      frames: { style: glass, forms: nave ? ['nave', 'nest', 'gates', 'swing'] : ['nave', 'nest'], open: arch, bay: side, begin, water },
      panels: slabs,
    };
  },

  waves(host) {
    const { P, form, world } = host;
    const at = { s: null };
    const begin = (s) => { at.s = s; };
    if (form === 'ice') {
      const foot = (d, z) => floorAt(P, P.line(z) + d, z) - 0.6;
      const stand = (k, d) => {
        const step = 17;
        const off = d > 0 ? step / 2 : 0;
        const m = firstOf(at.s.z - 6, step, -off) - Math.floor(k);
        const z = m * step - off;
        const a = 0.5 + 0.4 * hash2(m, d + 3);
        const out = d * (15.5 + 4 * hash2(m, d + 8));
        return { no: -m, c: world(out, foot(out, z), z), u: [Math.cos(a), 0, Math.sin(a) * d], up: vec([-d * 0.1, 1, 0.08]), w: 2.5 + 1.3 * hash2(m, d + 5), h: 11 + 7 * hash2(m, d + 6), k: seenAt(at.s, z, 200), t: 0.6 };
      };
      const along = (dist, j) => { const { z: z0, d, far } = screenAt(at.s.z, j, 40, 56); const z = z0 - dist; const x = d * (19 - dist * 0.16); return { c: world(x, foot(x, z), z), ...aslant(d), w: 2.8, h: 13, k: seenAt(at.s, z, far + dist) }; };
      // a rose of ice: plates pushed up round one middle
      const leaf = (i, n, opened, j) => {
        const m = firstOf(at.s.z - 8, 46) - j;
        const z = m * 46;
        const d = (mod(m, 2) ? 1 : -1) * 18;
        const p = petal(world(d, foot(d, z) - 0.8, z), i, n, { long: 10 + 4 * hash2(m, i + 40), wide: 2.2 + 0.8 * hash2(m, i + 60), open: opened * 0.6, turn: m * 0.9, ring: 1.6, bent: -0.2 });
        return { ...p, t: 0.4, k: seenAt(at.s, z, 190) };
      };
      return { bars: null, frames: null, panels: { style: { sheet: 'ice', outline: 'shard', tone: [0.5, 0.56, 0.6], reach: 14, throw: 2.8, much: 40, wash: 1.3, thick: 0.5, curl: 0.26, sway: 0.06, twist: 0.6, cup: 0.5, grow: 0.22, part: 0.36, mixed: 1 }, forms: ['row', 'screen', 'stair', 'leaves'], stand, along, leaf, leaves: 2, begin } };
    }
    if (form === 'tunnel') {
      const open = (j) => {
        const step = 26;
        const m = firstOf(at.s.z - 4, step) - j;
        const z = m * step;
        const r = P.round * 0.84;
        return { no: -m, c: world(0, P.round * (1.2 - Math.sin(0.44)) + 0.4, z), u: [1, 0, 0], w: r, h: r, top: 'circle', k: seenAt(at.s, z, 170), on: [0, 0, -1], deep: 2.2, r: 0.16, inner: 1 };
      };
      const style = { stroke: 'ice', glow: 1.4, reach: 10, shine: 1.3 };
      return { bars: { style, forms: ['ring'], open, begin }, frames: { style, forms: ['nave', 'nest'], open, begin }, panels: null };
    }
    // open water: bursts of light come up out of it, and blades that sway with it
    return {
      bars: beams(host, { post: { step: 19, off: [13, 15], high: [40, 26], r: 1.1, far: 200, sink: 1 }, open: { step: 32, off: 15, wide: 38, r: 0.75, far: 200, sink: 1 } }), frames: null,
      panels: cloths(host, { stand: { step: 20, off: [12, 9], w: 2.2, high: [14, 9], far: 180, lift: -1 } }),
    };
  },

  pipes(host) {
    const { P, form, world } = host;
    const at = { s: null };
    const begin = (s) => { at.s = s; };
    const name = form ?? 'cliffs';
    const sx = 1.342 * P.thick;
    const sz = 0.775 * P.thick;
    /** The column whose foot is nearest to `(x, z)`. */
    const column = (x, z) => {
      const r = Math.round(z / (3 * sz));
      const q = Math.round((x / sx - mod(r, 2)) / 2);
      return [(2 * q + mod(r, 2)) * sx, 3 * r * sz];
    };
    /** Beside the way the column that stands highest over the one before it: the gap at its foot is where light comes out. */
    const kept = new Map();
    const post = (k, side) => {
      const step = 11 * P.thick;
      const off = side > 0 ? step / 2 : 0;
      const m = firstOf(at.s.z, step, -off) - k;
      const key = `${m}:${side}`;
      let e = kept.get(key);
      if (!e) {
        if (kept.size > 200) kept.clear();
        const z = m * step - off;
        let most = -1;
        for (let i = 0; i < 9; i++) {
          const [cx, cz] = column(P.line(z) + side * (10.5 + i * 2.1), z);
          const top = standOf(P, name, cx, cz);
          const low = standOf(P, name, cx - side * 2 * sx, cz);
          const up = Math.min(top - low, 11) * (1 - i * 0.05);
          if (up > most) { most = up; e = { x: cx - side * THICK * P.thick * 0.93, z: cz + 0.3, low: Math.max(low, 0) - 0.3, top: Math.min(top - 0.5, low + 15) }; }
        }
        kept.set(key, e);
      }
      if (e.top - e.low < 2) return null;
      return { no: -m, a: [e.x, e.low, e.z], b: [e.x, e.top, e.z], own: hash2(m, side + 3), r: 0.3 * P.thick, k: seenAt(at.s, e.z, 190) };
    };
    const bars = { style: { stroke: 'seam', glow: 2.6, shine: 2, reach: 9, throw: 3.4, much: 9 }, forms: ['row'], post, begin, water: () => 0 };
    if (form === 'theatre') {
      const [apart, aside, dir, wide] = bowlOf(P);
      const open = (j) => {
        const i = Math.floor(-at.s.z / apart);
        const zc = -(i + 0.5) * apart;
        const cx = P.line(zc) + aside * dir * (i % 2 === 0 ? 1 : -1);
        const r = 24 + wide * j - 0.6;
        // the next bowl's light comes up once this one is left
        const o = { no: j, u: [1, 0, 0], up: [0, 0, -1], c: [cx, 0, zc], w: r, h: r, top: 'circle', k: sst(0, 0.16, -at.s.z / apart - i), r: 0.3, inner: 1 };
        // the steps wind up in one spiral: a piece of the round lies as high as the step there
        o.curve = (t, k) => { const a = TAU * t; const x = cx + Math.cos(a) * r * k; const z = zc + Math.sin(a) * r * k; return [x, Math.max(standOf(P, name, x - Math.cos(a) * 1.5, z - Math.sin(a) * 1.5), 0) + 0.35, z]; };
        return o;
      };
      return { bars: { ...bars, forms: ['ring'], open }, frames: null, panels: null };
    }
    if (form === 'floating') return { bars: beams(host, { post: { step: 20, off: [12, 16], high: [46, 28], r: 1.1, far: 210 }, open: { step: 34, off: 16, wide: 38, r: 0.75, far: 210 } }), frames: null, panels: null };
    if (form === 'cave') {
      const open = (j) => {
        const step = 34;
        const m = firstOf(at.s.z - 6, step) - j;
        const z = m * step;
        const w = naveOf(P) * 0.8;
        const high = 45 * (0.55 + 0.45 * P.tall) - 7;
        return { no: -m, c: world(0, 0, z), u: [1, 0, 0], w, h: high * 0.4, top: 'pointed', point: 1 + 0.35 * (high / w - 0.8), k: seenAt(at.s, z, 190), on: [0, 0, -1], deep: 2, r: 0.3, inner: 1 };
      };
      return { bars, frames: { style: { stroke: 'seam', glow: 2.4, shine: 1.9, reach: 11, throw: 3 }, forms: ['nave'], open, begin, water: () => 0 }, panels: null };
    }
    return { bars, frames: null, panels: null };
  },

  grooves(host) {
    const { P, form, world, kit } = host;
    const at = { s: null };
    const begin = (s) => { at.s = s; };
    if (form === 'wax') {
      const open = (j) => {
        const step = 23.5;
        const m = firstOf(at.s.z - 4, step) - j;
        const z = m * step;
        return { no: -m, c: world(0, 21, z), u: [1, 0, 0], w: 33, h: 33, top: 'circle', k: seenAt(at.s, z, 170), on: [0, 0, -1], deep: 3, r: 0.34, inner: 1 };
      };
      const style = { stroke: 'seam', glow: 2.6, shine: 2, reach: 13, throw: 2.6 };
      return { bars: { style, forms: ['ring'], open, begin }, frames: { style, forms: ['nave'], open, begin }, panels: null };
    }
    if (form === 'broken' || form === 'canyon') return { bars: beams(host, { post: { step: 18, off: [10, 14], high: [40, 24], r: 1, far: 200 }, open: { step: 30, off: 12, wide: 34, r: 0.7, far: 200 } }), frames: null, panels: null };
    // light lies in the grooves: pieces of the record's own round, each a groove further out
    const level = (i, side, n) => {
      const out = [];
      const mid = [P.line(at.s.z) + P.side * 168, at.s.z];
      for (const d of [-1, 1]) {
        const r = 168 - d * P.side * (7 + i * 5);
        const a0 = 0.1 + i * 0.022;
        const spot = (a) => { const x = mid[0] - P.side * r * Math.cos(a); const z = mid[1] - r * Math.sin(a); return [x, kit.over.ground(x, z) + 0.35, z]; };
        const [a, m, b] = [spot(a0), spot(a0 + 0.075), spot(a0 + 0.15)];
        out.push({ a, b, bow: [0, 1, 2].map((q) => m[q] - (a[q] + b[q]) / 2), r: 0.24, own: hash2(i, d + 4), k: 1 - (0.5 * i) / n });
      }
      return out;
    };
    return { bars: { style: { stroke: 'seam', glow: 2, shine: 2, reach: 8, throw: 2.8, much: 10 }, forms: ['stair'], level, begin }, frames: null, panels: null };
  },

  garden(host) {
    const { P, form, world } = host;
    const at = { s: null };
    const begin = (s) => { at.s = s; };
    const pond = form === 'pond';
    const foot = (d, z) => (pond ? pondAt(P, 0) - 0.4 : gardenAt(P, 0, d, z) - 0.3);
    const post = (k, side) => {
      const step = 8.5;
      const m = firstOf(at.s.z - 3, step) - k;
      const z = m * step - (side > 0 ? step / 2 : 0);
      const d = side * (10.4 + 5 * hash2(m, side + 11));
      const high = 7 + 6 * hash2(m, side + 21);
      const sway = 0.5 * Math.sin(at.s.t * 0.9 + m * 1.7);
      return {
        no: -m, a: world(d, foot(d, z), z), b: world(d - side * (1.6 + sway), foot(d, z) + high, z + 0.8), bow: [side * 0.7, 0.4, 0], own: hash2(m, side + 31), r: 0.13, k: seenAt(at.s, z, 120),
      };
    };
    // a tuft: its blades spread from one foot
    const open = (j) => {
      const step = 26;
      const m = firstOf(at.s.z - 8, step) - j;
      const z = m * step;
      const d = (mod(m, 2) ? 1 : -1) * 13;
      return { no: -m, c: world(d, foot(d, z), z), u: [1, 0, 0], w: 8.5, h: 0.2, top: 'round', k: seenAt(at.s, z, 120), r: 0.12, bend: 0.12, near: 0.05 };
    };
    // a flower in the pond, its leaves lit from inside
    const leaf = (i, n, opened, j) => {
      const step = 44;
      const m = firstOf(at.s.z - 7, step) - j;
      const z = m * step;
      const side = mod(m, 2) ? 1 : -1;
      const p = petal(world(side * 14.5, foot(side * 14.5, z) + 0.2, z), i, n, { long: 8.6, wide: 2.1, open: opened * 0.75, turn: m * 0.7, ring: 0.9, bent: -0.14 });
      return { ...p, t: 0.1, k: seenAt(at.s, z, 130) };
    };
    const reeds = { style: { stroke: 'stem', glow: 1.3, shine: 1.7, reach: 6.5, throw: 2.4, much: 5 }, forms: ['row', 'fan'], post, open, begin, water: pond ? () => pondAt(P, 0) : null };
    return {
      // (among the caps and the frozen trees rays come up out of the ground, thin as the stems)
      bars: form === 'winter' || form === 'caps' ? beams(host, { post: { step: 11, off: [8, 8], high: [19, 13], r: 0.5, far: 130 }, open: { step: 20, off: 9, wide: 18, r: 0.36, far: 130 }, style: { glow: 1.6, reach: 9, much: 14 } }) : reeds, frames: null,
      panels: !pond ? null : { style: { sheet: 'petal', outline: 'petal', tone: [0.4, 0.4, 0.4], wash: 0.95, reach: 9, throw: 2.6, much: 18, thick: 0.1 }, forms: ['leaves'], leaf, leaves: 2, begin, water: pond ? () => pondAt(P, 0) : null },
    };
  },

  // beams break up through the heaps, and a cloth of light hangs over them
  clouds: (host) => ({
    bars: beams(host, { post: { step: 22, off: [11, 16], high: [58, 30], r: 1.5, far: 240, sink: 6 }, open: { step: 38, off: 13, wide: 48, r: 0.95, far: 240, sink: 4 } }), frames: null,
    panels: cloths(host, { along: { step: 62, lift: 26, h: 32, w: 6.6, far: 240 } }),
  }),
  // out of the turning water
  whirl: (host) => ({
    bars: beams(host, { post: { step: 21, off: [13, 15], high: [46, 26], r: 1.2, far: 200, sink: 2 }, open: { step: 34, off: 15, wide: 40, r: 0.8, far: 200, sink: 2 } }), frames: null,
    panels: cloths(host, { stand: { step: 19, off: [12, 9], w: 2.2, high: [16, 10], far: 180, lift: -1.5 }, style: { sway: 0.2, twist: 1.3 } }),
  }),

  stairs(host) {
    const { P, form, world } = host;
    const at = { s: null };
    const begin = (s) => { at.s = s; };
    if (form === 'well') {
      const step = P.pitch / 2;
      const open = (j) => {
        const m = firstOf(at.s.z - 5, step) - j;
        const z = m * step;
        const r = P.mouth - 1.2;
        return { no: -m, c: world(0, WELL.axis, z), u: [1, 0, 0], w: r, h: r, top: 'circle', k: seenAt(at.s, z, 170), on: [0, 0, -1], deep: 4, r: 0.26, inner: 1 };
      };
      const style = { stroke: 'glass', glow: 2.2, reach: 13, throw: 2.6 };
      return { bars: { style, forms: ['ring'], open, begin }, frames: { style, forms: ['nave'], open, begin }, panels: null };
    }
    if (form === 'broken') return { bars: beams(host, { post: { step: 20, off: [12, 16], high: [46, 28], r: 1.1, far: 210 }, open: { step: 34, off: 15, wide: 38, r: 0.75, far: 210 } }), frames: null, panels: null };
    const t = form === 'terraces' ? 1 : 0;
    const high = highOf(P, t);
    /** Where the edge number `e` runs `d` beside the way, and the level of its rim. */
    const edge = (e, d) => {
      let [a, b] = [(e - 3) * LONG, (e + 3) * LONG];
      for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (fieldAt(P, d, m, t) < e) a = m; else b = m; }
      return (a + b) / 2;
    };
    const rim = (e) => (at.s.z / LONG - 0.6 - (e - 1)) * high - high + 1.44 + (t ? 0.3 : 0);
    // (an edge bends: its ends are passed later than its middle)
    const first = () => Math.floor(at.s.z / LONG + 0.45);
    const rows = t ? 1 : 3;
    // behind the water under each edge, one over the other
    const level = (i) => {
      const e = first() - Math.floor(i / rows);
      const y = t ? rim(e) + high - 0.5 : rim(e) + high * (0.2 + 0.28 * (i % rows));
      const out = [];
      for (const [d0, d1] of [[-31, -17], [-15.5, -3], [3, 15.5], [17, 31]]) {
        const [a, m, b] = [d0, (d0 + d1) / 2, d1].map((d) => { const z = edge(e, d); return world(d, y, z + 0.6 + (t ? 1.7 : 2.6 * (1 - 0.3 * (i % rows)))); });
        out.push({ a, b, bow: [0, 1, 2].map((q) => m[q] - (a[q] + b[q]) / 2), r: t ? 0.2 : 0.2, own: hash2(e * 5 + (i % rows), d0), no: -e * rows + (i % rows), k: seenAt(at.s, a[2], 260) });
      }
      return out;
    };
    level.each = rows;
    // the water itself, lit from behind, a piece of each fall
    const stand = (k, side) => {
      const e = first() - Math.floor(k / 2);
      const d = side * (k % 2 ? 15.5 : 8);
      const z = edge(e, d);
      return { no: -e * 2 + (Math.floor(k) % 2), c: world(d, rim(e) - 0.2, z + 3.4), u: [1, 0, 0], up: vec([0, 1, -0.24]), w: 5.4, h: high * 1.02, k: seenAt(at.s, z, 260), t: 0.05 };
    };
    return {
      bars: { style: { stroke: 'glass', glow: 2.6, shine: 1.7, reach: 11, throw: 3, much: 16 }, forms: ['stair'], level, begin, slack: 70 },
      frames: null,
      panels: t ? null : { style: { sheet: 'fall', outline: 'square', wash: 1.15, reach: 13, throw: 2.8, much: 30, thick: 0.05 }, forms: ['row'], stand, begin, each: 2, slack: 70 },
    };
  },
};

// ------------------------------------------------------------------ the rooms (x across from the flight, y up from its axis)
const rooms = {
  library({ kit, form, world, mood, at }) {
    const N = librarySizes(mood);
    const front = N.back - ROOM.deep;
    const top = Math.min(ROOM.floor + 0.5 + N.rows * ROOM.shelf, 13);
    const flooded = form === 'flooded';
    const pool = lerp(-6.9, -5, mood.bass);
    const water = flooded ? () => pool + at.s.axisY : null;
    const base = flooded ? pool : ROOM.floor + 0.5;
    const z0 = () => at.s.z;
    const lamps = { stroke: 'glass', glow: 1.1, r: 0.11, shine: 1.5, reach: 6, throw: 1.5, much: 4, dark: 0.6 };
    if (form === 'tower') {
      const open = (j) => {
        const m = firstOf(z0() - 6, 24, -11.5) - j;
        const z = m * 24 - 11.5;
        const [mx, my] = middleAt(z);
        const r = N.r - 2.6;
        return { no: -m, c: world(mx, my, z), u: [1, 0, 0], w: r, h: r, top: 'circle', on: [0, 0, -1], deep: 3, k: seenAt(at.s, z, 130), r: 0.12, inner: 1 };
      };
      return { bars: { style: lamps, forms: ['ring'], open }, frames: { style: lamps, forms: ['nave'], open }, panels: null };
    }
    const post = (k, side) => {
      const m = firstOf(z0() - 2, 12) - k;
      const z = m * 12;
      return { no: -m, a: world(side * (front - 0.2), base, z), b: world(side * (front - 0.2), Math.min(top - 0.6, 9), z), own: hash2(m, side + 2), r: 0.12, k: seenAt(at.s, z, 130) };
    };
    // under the edge of a shelf: every step a shelf higher, two to a case
    const shelves = Array.from({ length: N.rows }, (_, i) => ROOM.floor + 0.22 + ROOM.shelf * (1 + i)).filter((y) => y <= top && y >= base);
    const level = (i) => {
      const m = firstOf(z0() - 3, 12) - Math.floor(i / 2);
      const z = m * 12;
      const no = -m * 2 + (i % 2);
      const y = shelves[mod(no, shelves.length)];
      return [-1, 1].map((d) => ({ no, a: world(d * (front - 0.05), y, z - 0.5), b: world(d * (front - 0.05), y, z - 11.5), own: hash2(no, d), r: 0.09, k: seenAt(at.s, z, 130) }));
    };
    level.each = 2;
    const spring = ROOM.floor + 0.5 + N.rows * ROOM.shelf;
    /** The hall's own section: the shelves' sides and the vault. */
    const open = (j) => {
      const m = firstOf(z0() - 4, ROOM.bay) - j;
      const z = m * ROOM.bay;
      const w = front - 0.4;
      return { no: -m, c: world(0, base, z), u: [1, 0, 0], w, h: spring - base - 0.4, top: 'round', squash: (ROOM.crown - 0.4) / w, k: seenAt(at.s, z, 140), on: [0, 0, -1], deep: 3, r: 0.13, inner: 1 };
    };
    // a case of shelves: twelve wide
    const bay = (k, side) => {
      const m = firstOf(z0() - 1, 12) - k;
      const z = m * 12 - 6;
      return { no: -m, c: world(side * (front - 0.15), base, z), u: [0, 0, -1], into: [-side, 0, 0], w: 5.5, h: 3 * ROOM.shelf + (flooded ? 0 : ROOM.shelf), top: 'flat', closed: true, k: seenAt(at.s, z, 130), r: 0.1, inner: 1 };
    };
    // windows of old glass: they stand open like doors between the columns
    const stand = (k, side) => {
      const m = firstOf(z0() - 7, 12) - Math.floor(k);
      const z = m * 12;
      const a = 0.72;
      return { no: -m, c: world(side * (front - 2.2), base - 0.1, z), u: [Math.cos(a), 0, Math.sin(a) * side], w: 1.75, h: 10.6, k: seenAt(at.s, z, 130), t: 0.12 };
    };
    const along = (dist, j) => { const { z: from, d, far } = screenAt(z0(), j, 26, 38); const z = from - dist; return { c: world(d * (front - 1.6 - dist * 0.16), base - 0.1, z), ...aslant(d), w: 1.75, h: 10.6, k: seenAt(at.s, z, far + dist), t: 0.1 }; };
    return {
      bars: { style: lamps, forms: form === 'ruin' ? ['row', 'stair'] : ['row', 'stair', 'ring'], post, level, open, water },
      frames: form === 'ruin' ? null : { style: { ...lamps, reach: 7 }, forms: ['nave', 'gates', 'swing'], open, bay, water },
      panels: { style: { sheet: 'glass', outline: 'arched', pane: [0.7, 0.95], wash: 0.95, reach: 7, throw: 1.7, much: 12, dark: 0.6, thick: 0.12 }, forms: ['row', 'screen', 'stair'], stand, along, water },
    };
  },

  instrument(host) {
    const { form, world, at } = host;
    const ROW = 76 / 3;
    const wire = { stroke: 'wire', glow: 1.5, r: 0.06, shine: 2, reach: 7, throw: 1.7, much: 4, dark: 0.6 };
    const glass = { stroke: 'glass', glow: 1.4, r: 0.12, reach: 7, throw: 1.7, much: 5, dark: 0.6 };
    if (form === 'viol') {
      const open = (j) => { const m = firstOf(at.s.z - 4, 76) - j; const z = m * 76; return { no: -m, c: world(0, -0.4, z), u: [1, 0, 0], w: 13.4, h: 9, top: 'oval', power: 2.3, on: [0, 0, -1], deep: 2.4, k: seenAt(at.s, z, 260), r: 0.15, inner: 1 }; };
      return { bars: { style: glass, forms: ['ring'], open }, frames: { style: glass, forms: ['nave', 'nest'], open }, panels: null };
    }
    // out in the open: the lamps of a stage, from under the way
    if (form === 'wires') return { bars: beams(host, { post: { step: 19, off: [9, 12], high: [44, 24], r: 0.9, far: 190 }, open: { step: 33, off: 12, wide: 34, r: 0.6, far: 190 }, style: { reach: 11, throw: 2, much: 30, dark: 0.45 }, floor: -16 }), frames: null, panels: null };
    // the strings themselves
    const post = (k, side) => {
      const i = side < 0 ? 3 - k : 4 + k;
      if (i < 0 || i > 7) return null;
      const x = (i - 3.5) * 1.75;
      const z = Math.floor(at.s.z / 20) * 20;
      return { no: i, a: world(x, 11.86 - 0.012 * x * x, z + 24), b: world(x, 11.86 - 0.012 * x * x, z - 150), own: i * 0.13, r: 0.055, k: 1 };
    };
    // the ribs' own bow, from the top round under the floor
    const ribs = (j) => {
      const m = firstOf(at.s.z - 3, ROW) - j;
      const z = m * ROW;
      const W = 17 + 2.6 * Math.cos((z * TAU) / 190) + 0.8 * Math.cos((z * TAU) / 83) - 0.5;
      return { no: -m, k: seenAt(at.s, z, 150), r: 0.24, inner: 1, curve: (t, k) => { const a = Math.PI * lerp(0.03, 0.97, t); return world(-Math.cos(a) * W * k, 16.6 - Math.sin(a) ** 0.8 * 28.6 * k, z); }, cuts: 10 };
    };
    return {
      bars: { style: wire, forms: ['row'], post }, frames: { style: { ...glass, glow: 2.6, shine: 2.6, reach: 9, throw: 2.6, much: 8, dark: 0.55, part: 0.5, mixed: 1 }, forms: ['nave'], open: ribs, count: 8 }, panels: null,
    };
  },

  cave({ kit, form, world, at, mood }) {
    const water = () => -9.5 + at.s.axisY;
    const ice = { stroke: 'ice', glow: 1.8, r: 0.5, shine: 1.4, reach: 9, throw: 1.8, much: 12, dark: 0.55 };
    const post = (k, side) => {
      const off = side > 0 ? 6 : 0;
      const m = firstOf(at.s.z - 3, 13, -off) - k;
      const z = m * 13 - off;
      const long = 8 + 7 * kit.rndJs(m, side > 0 ? 71 : 72);
      const x = side * (11.5 + 2.5 * kit.rndJs(m, side > 0 ? 73 : 74));
      const y = ICE.high * lerp(0.86, 1.22, mood.bright) - 1.2;
      return { no: -m, a: world(x + side * 0.8, y, z), b: world(x, y - long, z), own: kit.rndJs(m, 75), r: 0.42, k: seenAt(at.s, z, 130) };
    };
    // crystals out of one foot by the water
    const open = (j) => {
      const step = 22;
      const m = firstOf(at.s.z - 7, step) - j;
      const z = m * step;
      const side = mod(m, 2) ? 1 : -1;
      return { no: -m, c: world(side * 12.6, -9.9, z), u: [1, 0, 0], w: 9, h: 0.4, top: 'round', k: seenAt(at.s, z, 130), r: 0.36, near: 0.16 };
    };
    const round = (j) => {
      const m = firstOf(at.s.z - 4, 26) - j;
      const z = m * 26;
      return { no: -m, c: world(0, 0.5, z), u: [1, 0, 0], w: ICE.wide * 1.02, h: ICE.high * 1.04, top: 'circle', on: [0, 0, -1], deep: 2.5, k: seenAt(at.s, z, 130), r: 0.3, inner: 1 };
    };
    const stand = (k, side) => {
      const off = side > 0 ? 6.5 : 0;
      const m = firstOf(at.s.z - 6, 13, -off) - Math.floor(k);
      const z = m * 13 - off;
      const a = 0.45 + 0.5 * kit.rndJs(m, 76);
      return { no: -m, c: world(side * 11.4, -9.9, z), u: [Math.cos(a), 0, Math.sin(a) * side], up: vec([-side * 0.12, 1, 0]), w: 1.7 + 0.8 * kit.rndJs(m, 77), h: 12 + 6 * kit.rndJs(m, 78), k: seenAt(at.s, z, 130), t: 0.16 };
    };
    const along = (dist, j) => { const { z: z0, d, far } = screenAt(at.s.z, j, 34, 48); const z = z0 - dist; return { c: world(d * (13 - dist * 0.16), -9.9, z), ...aslant(d), w: 1.9, h: 13.5, k: seenAt(at.s, z, far + dist), t: 0.16 }; };
    const leaf = (i, n, opened, j) => {
      const m = firstOf(at.s.z - 5, 34) - j;
      const z = m * 34;
      const x = (mod(m, 2) ? 1 : -1) * 10.6;
      const p = petal(world(x, -10, z), i, n, { long: 9 + 5 * kit.rndJs(m * 7 + i, 90), wide: 1.5 + 0.7 * kit.rndJs(m * 7 + i, 91), open: opened * 0.6, turn: m * 0.9, ring: 0.9, bent: -0.2 });
      return { ...p, t: 0.25, k: seenAt(at.s, z, 130) };
    };
    const plates = { style: { sheet: 'ice', outline: 'square', tone: [0.3, 0.34, 0.38], wash: 1.05, reach: 11, throw: 2.6, much: 24, dark: 0.45, thick: 0.16, taper: 1, curl: 0.4, sway: 0.17, twist: 1, cup: 0.6, grow: 0.34, part: 0.58, crowd: 1.3, mixed: 1 }, forms: ['row', 'screen', 'stair', 'leaves'], stand, along, leaf, leaves: 2, water };
    if (form === 'crystals') {
      // the giants that grow across the way burn from inside
      const giant = (k, side) => {
        const id = -(Math.floor(-at.s.z / GIANT.step) + k * 2 + (side > 0 ? 1 : 0));
        const g = giantOf(kit.rndJs, id, { thick: lerp(0.78, 1.4, mood.bass) });
        if (!g || !Number.isFinite(g.a)) return null;
        const c = [-Math.sin(g.a) * g.d, Math.cos(g.a) * g.d, id * GIANT.step];
        const way = [Math.cos(g.a), Math.sin(g.a)];
        const far = Math.min(g.l ?? 12, 20);
        const near = Math.min(g.m ?? 12, 20);
        return { no: -id, a: world(c[0] - way[0] * near, c[1] - way[1] * near, c[2]), b: world(c[0] + way[0] * far, c[1] + way[1] * far, c[2]), own: kit.rndJs(id, 79), r: (g.r ?? 1) * 0.45, k: seenAt(at.s, c[2], 130) };
      };
      return { bars: { style: ice, forms: ['fan'], post: giant, open, water }, frames: null, panels: null };
    }
    if (form === 'ice') return { bars: { style: ice, forms: ['row', 'fan', 'ring'], post, open: (j, name) => (name === 'ring' ? round(j) : open(j)), water }, frames: { style: { ...ice, r: 0.3 }, forms: ['nave'], open: round, water }, panels: null };
    if (form === 'hall') return { bars: null, frames: null, panels: plates };
    return { bars: { style: ice, forms: ['fan'], open, water }, frames: null, panels: plates };
  },

  machine(host) {
    const { form, world, at } = host;
    const glass = { stroke: 'glass', glow: 1.3, r: 0.13, shine: 1.5, reach: 8, throw: 1.8, much: 6, dark: 0.6 };
    if (form === 'hall' || !form) {
      const open = (j) => {
        const m = firstOf(at.s.z - 24 - 3, 48) - (j >> 1);
        const z = m * 48 + 24;
        const side = j % 2 ? 1 : -1;
        return { no: -m * 2 + (j % 2), c: world(side * 17.3, 2.4, z), u: [0, 0, side], w: 7.9, h: 7.9, top: 'circle', on: [-side, 0, 0], deep: 0.35, k: seenAt(at.s, z, 170), r: 0.16, inner: 1, near: 0.14 };
      };
      const girders = (j) => {
        const m = firstOf(at.s.z + 8 - 3, 16) - j;
        const z = m * 16 - 8;
        return { no: -m, c: world(0, -10.4, z), u: [1, 0, 0], w: 16.4, h: 23.8, top: 'flat', k: seenAt(at.s, z, 150), r: 0.15, inner: 1 };
      };
      return { bars: { style: glass, forms: ['fan', 'ring'], open, each: 2 }, frames: { style: glass, forms: ['nave', 'nest'], open: (j, nest) => (nest ? open(j) : girders(j)), each: 2 }, panels: null };
    }
    if (form === 'bells') {
      const bay = (k, side) => {
        const m = firstOf(at.s.z - 12 - 2, 24) - k;
        const z = m * 24 + 12;
        return { no: -m, c: world(side * 17.7, -6.4, z), u: [0, 0, -1], into: [-side, 0, 0], w: 6.7, h: 10.4, top: 'pointed', point: 1.99, closed: true, k: seenAt(at.s, z, 150), r: 0.14, inner: 1, room: 9 };
      };
      const stand = (k, side) => { const b = bay(Math.floor(k), side); return { no: b.no, c: b.c, u: b.u, w: 6.6, h: 21, k: b.k, t: 0.2 }; };
      const level = (i) => {
        const m = firstOf(at.s.z - 14, 24) - Math.floor(i / 3);
        const no = -m * 3 + (i % 3);
        const y = -5.6 + 2.1 * mod(no, 7);
        const z = m * 24 + 12;
        return [-1, 1].map((d) => ({ no, a: world(d * 16.9, y, z + 6.2), b: world(d * 16.9, y, z - 6.2), own: hash2(no, d), r: 0.12, k: seenAt(at.s, z, 150) }));
      };
      level.each = 3;
      return {
        bars: { style: glass, forms: ['stair'], level }, frames: { style: glass, forms: ['gates', 'swing'], bay },
        panels: { style: { sheet: 'slats', outline: 'arched', pane: [1, 1.3], tone: [0.22, 0.16, 0.1], wash: 1.2, reach: 9, throw: 1.8, much: 40, dark: 0.6, thick: 0.2 }, forms: ['row'], stand },
      };
    }
    // among the suns and the wheels that hang apart: beams that cross the way
    return { bars: beams(host, { post: { step: 21, off: [10, 12], high: [40, 22], r: 0.8, far: 170 }, open: { step: 36, off: 12, wide: 30, r: 0.55, far: 170 }, style: { reach: 10, throw: 2, much: 26, dark: 0.45 }, floor: -16 }), frames: null, panels: null };
  },

  sea2(host) {
    const { kit, form, world, at } = host;
    if (form === 'deep') {
      // the whale's ribs, both sides one bow
      const open = (j) => {
        const c = Math.ceil(at.s.z / 230);
        const list = [];
        for (const w of [c + 1, c, c - 1]) for (let i = 0; i < 13; i += 2) { const z = w * 230 - (i / 12) * 88.8; if (z < at.s.z - 4) list.push([w, i, z]); }
        const e = list[j];
        if (!e) return null;
        const [w, i, z] = e;
        const sz = Math.sin(Math.PI * (0.92 * (i / 12) + 0.06) ** 0.85) * 0.32 + 0.7;
        return {
          no: i / 2 - w * 7, k: seenAt(at.s, z, 150), r: 0.2, inner: 1, cuts: 7,
          curve: (t) => { const side = t < 0.5 ? -1 : 1; const v = Math.abs(t * 2 - 1) ** 1 * 0; const q = 1 - Math.abs(t * 2 - 1); const p = 0.02 + 0.96 * q + v; const o = Math.min(p * 2.5 + 0.12, 2.3); return world(side * (Math.sin(o) * 19 * sz + 0.6) * (1 - 0.02), -10.5 + 11.78 + Math.cos(Math.PI - o) * 16.34 * sz + 3.4, z - 5 * p * p + (kit.rndJs(w * 31 + i, 200) - 0.5) * 1.6); },
        };
      };
      return { bars: null, frames: { style: { stroke: 'stem', glow: 1.8, r: 0.2, shine: 1.5, reach: 9, throw: 1.7, much: 14, dark: 0.6 }, forms: ['nave'], open, count: 14 }, panels: null };
    }
    // shafts from above, and ribbons on the bed that sway as all does there
    return {
      bars: beams(host, { post: { step: 13, off: [5, 13], high: [44, 0], r: 1.2, far: 140, sink: -34, dip: -1, lean: 0.16, sway: 0.09 }, style: { soft: 1, shine: 2.1, reach: 10, throw: 1.9, much: 40, dark: 0.45, part: 0.5 }, floor: -11 }), frames: null,
      panels: cloths(host, { stand: { step: 14, off: [6, 7], w: 1.2, high: [11, 7], far: 130 }, style: { sway: 0.3, twist: 1.6, cup: 0.3, reach: 10, throw: 1.9, much: 40, dark: 0.45 }, floor: -11 }),
    };
  },
};

export const LIT_PLACES = Object.freeze([...Object.keys(lands), ...Object.keys(rooms)]);

export function siteOf(host) {
  const make = lands[host.place] ?? rooms[host.place] ?? openSites[host.place];
  const made = make ? make(host) : { bars: null, frames: null, panels: null };
  const out = PICKED_OUT[`${host.place} ${host.form}`];
  const partOf = (idea, form) => (made[idea]?.forms.includes(form) && !out?.[idea]?.includes(form) ? made[idea] : null);
  return {
    can: (idea, form) => partOf(idea, form) !== null,
    idea(idea, form) {
      const e = partOf(idea, form);
      if (!e) return null;
      const open = e.open && ((j) => e.open(j, form === 'nest' ? form : form === 'ring' ? form : undefined));
      return { ...e, style: e.styles?.[form] ?? e.style, open, begin(s) { if (host.at) host.at.s = s; e.begin?.(s); } };
    },
    why(idea, form = null) {
      if (form ? out?.[idea]?.includes(form) : out?.[idea]) return PICKED;
      const w = NOT_HERE[idea][host.place];
      return typeof w === 'string' ? w : w?.[host.form] || w?.['*'] || null;
    },
  };
}
