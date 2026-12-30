/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Where the page's own things stand on a drawn land, and what they play there: beams of light, towers, searchlights and a fire, each held by something of the
// land that the music moves. When each comes and goes is ./meets.js's; a light fades in and out, a city grows out of the ground and sinks back into it, the fire burns up
// and down. Pure numbers: no three, no clock.
//
//   pipes    organ pipes of light stand in two rows on the ranks beside the flight, a band each, as high and bright as it is loud, and go up with the stone;
//            a kick shoots the light of one side up, a snare that of the other (`organ`); towers ride on the ranks (`town`)
//   grooves  the needle raises a row of towers on every beat, each as high as the ridge under it is loud, and they ride by on the disc as what was
//            heard (`rows`); a fire on the ridge that sings the loudest (`fire`, ./grooves-fire.js)
//   arches   strings of light in the openings of the arches ahead, a band each, the lowest at one side and the highest at the other, brightest in the arch a
//            snare lit (`strings`). Or searchlights on the quay that run over the stones of the arches, a step on each beat, and light them (`lamps`)
//   stairs   (in pieces, over the sea) a shaft of light out of each pool, up through the water that falls into it, lit by what the pool plays: the snares left and right in turn (`shafts`)
//
//   createStand(name, { P, s, kit, made, level })   null for a land without one; `level(thing)` how much of a thing is there now, 0 to 1; else
//     `beams`    `BEAMS` of `{ x, y, z, yaw, el, h, w, end, level, f, whole }`: from where, which way, how long, how wide at its foot and how many times
//                that at its end, how lit, its place between the set's colours, and whether it is as long as that at any level; or null
//     `towers`   a list of layers/city-plan.js's towers, or null
//     `step(frame)`      a frame of it, after the land's own

import { archOf, own as ownOf, RUIN, SUNK, ARENA, arenaOf, QUAY } from './arches-plan.js';
import { GAP, HEAD, LABEL_R, RC, RIDGES, levelOf } from './grooves-forms.js';
import { createFire } from './grooves-fire.js';
import { K as GK, rowOf } from './grooves-play.js';
import { hash2 } from './noise.js';
import { standOf } from './pipes-forms.js';
import { K as PK, LAG, RANK, createEar } from './pipes-play.js';
import { LONG, PIECE, STEP, fieldAt, highOf, pieceAt, shareAt } from './stairs-forms.js';
import { SIDES, STEPS } from './stairs-play.js';
import { clamp, mod, sst } from '../num.js';

export const BEAMS = 48;
const TAU = Math.PI * 2;
const { abs, atan2, ceil, cos, exp, floor, hypot, max, min, sin, sqrt } = Math;
/** A mark passed once by a tenth, then still: `x` 0 to 1. */
export const spring = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - exp(-5 * x) * cos(x * 7.4) * (1 - x));

const beamsOf = () => Array.from({ length: BEAMS }, (_, j) => ({
  kind: 11, j, n: BEAMS, x: 0, y: -99, z: 0, yaw: 0, el: TAU / 4, h: 1, w: 0.5, end: 0.5, level: 0, f: 0, whole: false, ph: 0, rot: 0, lm: 0, wet: 0, shape: 0, cf: 0, cx: 0, cy: 0, cz: 0,
}));
/** What is not in use gives no light. */
const rest = (beams, from) => { for (let i = from; i < beams.length; i++) beams[i].level = 0; };
/** How much of a thing `ahead` units on is shown: nothing in the camera's face, nothing far out. */
const seen = (ahead, far) => sst(3, 13, ahead) * sst(far, far * 0.72, ahead);

/** A thing that grows out of the ground and sinks back: how much of its height it has at its level. */
const grown = (level) => sst(0, 1, level);

// ------------------------------------------------------------------ the stone organ
/** The rows of pipes: on which ranks, how many in a row, how far apart, how far they are seen, how wide the thinnest is and how much wider the thickest; how fast
 * the light of a kick flies up them, units a second, and for how long, seconds; and the towers' lots. */
const ORGAN = Object.freeze({ ranks: Object.freeze([2, 5]), row: 12, step: 9, far: 118, thin: 1.5, thick: 2.6, flies: 95, lasts: 0.8, street: 11, length: 150, lots: Object.freeze([2, 3, 5, 6]) });

function pipes({ P, s, kit, level }) {
  const { play } = P;
  const beams = beamsOf();
  const towers = [];
  const lots = new Map();
  const ear = createEar(ORGAN.row);
  /** How loud the rank `i` of a side is, `ahead` units on: further ahead stands what sounded before. */
  const bandAt = (i, left, ahead) => {
    const at = (i * 2 + left) * LAG.steps;
    const lag = clamp(ahead / 150) * (LAG.steps - 1);
    const k = min(floor(lag), LAG.steps - 2);
    return play.bands[at + k] + (play.bands[at + k + 1] - play.bands[at + k]) * (lag - k);
  };
  const leftOf = (side) => (side * play.acts.way > 0 ? 1 : 0);
  /** How far the rank stands up there now. */
  const risen = (i, left, z, ahead) => {
    const p = play.pose;
    const own = hash2(floor(z / 8) + i * 41, left * 9 + 3);
    const up = bandAt(i, left, ahead) * (own * 0.75 + 0.4) * p[PK.sing] * (i * RANK.sing[1] + RANK.sing[0])
      + clamp(play.stair - i * 2 - left) * p[PK.stair] * (i * RANK.stair[1] + RANK.stair[0]);
    const afloat = P.forms.includes('floating') ? (P.forms[0] === 'floating' ? 1 - s.form : s.form) : 0;
    return up * (1 - 0.74 * afloat);
  };
  const floorAt = (x, z) => {
    const e = standOf(P, P.forms[s.form > 0.5 ? 1 : 0], x, z);
    return min(e, 2.5) + max(e - 2.5, 0) * play.pose[PK.high];
  };
  const lotOf = (n, i, side) => {
    const key = (n * 16 + i) * 2 + (side > 0 ? 1 : 0);
    if (lots.has(key)) return lots.get(key);
    const h = (k) => hash2(n * 29 + i * 7 + k * 101, side * 5 + 900 + P.off);
    const w = 4 + 2.2 * h(1);
    const z = -(n + 0.5 + 0.4 * (h(2) - 0.5)) * ORGAN.street;
    const t = h(3) < 0.3 ? null : {
      x: P.line(z) + side * (RANK.clear + (i + 0.5) * RANK.wide), z, base: 0, w, d: w * (0.75 + 0.4 * h(4)), h: 0, above: 0, turn: 0, form: floor(h(5) * 5.99),
      style: floor(h(6) * 2.99), seed: floor(h(7) * 4096) / 4096, wet: false, i, side, tall: 10 + 24 * h(8) ** 2, lies: null,
    };
    lots.set(key, t);
    if (lots.size > 400) lots.delete(lots.keys().next().value);
    return t;
  };
  return {
    beams,
    get towers() { return towers; },
    step(frame) {
      const { song } = kit;
      const loud = song.level * (1 - 0.7 * song.breath);
      if (!song.held) ear.step(clamp(frame?.dt ?? 0, 0, 0.1), kit.pulse);
      // each side is thrown up by its own hits
      const thrown = (side) => {
        const h = side * play.acts.way > 0 ? song.kicks[0] : song.snares[0];
        return h && h.age >= 0 && h.age < ORGAN.lasts ? [h.age, clamp(h.amp * 1.3)] : [0, 0];
      };
      let k = 0;
      const first = ceil(-s.z / ORGAN.step) + 1;
      const organ = level('organ');
      for (const side of organ > 0 ? [-1, 1] : []) for (const [row, i] of ORGAN.ranks.entries()) {
        const [age, amp] = thrown(side);
        const left = leftOf(side);
        for (let n = first; n < first + ORGAN.row; n++) {
          const b = beams[k++];
          const z = -(n + 0.5 * row) * ORGAN.step;
          const ahead = s.z - z;
          // the tall ones in the middle of each group of nine, as an organ's front has them; the band goes with the height
          const m = mod(n, 9);
          const tall = 1 - abs(m - 4) / 4;
          const own = floor((1 - tall) * 7 + (m > 4 ? 0.5 : 0) + row * 3);
          const band = max(ear.level[min(own, ORGAN.row - 1)], 0.7 * clamp(play.stair - i * 2 - left) * play.pose[PK.stair]) * loud;
          const x = P.line(z) + side * (RANK.clear + (i + 0.5) * RANK.wide);
          const y = max(floorAt(x, z), -0.8) + risen(i, left, z, ahead);
          const jump = amp * sin(min(age / ORGAN.lasts, 1) * Math.PI) ** 0.7;
          b.lit = (b.lit ?? 0) + (band - (b.lit ?? 0)) * 0.6;
          Object.assign(b, {
            x, y, z, h: (10 + 26 * tall + 12 * row) * (0.35 + 0.8 * band + 0.55 * jump), w: ORGAN.thin + ORGAN.thick * tall, end: 0.8, f: (tall * 0.7 + row * 0.3), whole: true,
            level: clamp(band * 0.9 + 0.5 * jump) * seen(ahead, ORGAN.far) * organ,
          });
        }
      }
      rest(beams, k);
      towers.length = 0;
      const town = grown(level('town'));
      if (town <= 0) return;
      const from = floor((-s.z - 14) / ORGAN.street);
      for (let n = from; n < from + ORGAN.length / ORGAN.street; n++) for (const i of ORGAN.lots) for (const side of [-1, 1]) {
        const t = lotOf(n, i, side);
        if (!t) continue;
        const ahead = s.z - t.z;
        const left = leftOf(side);
        t.lies ??= floorAt(t.x, t.z);
        const top = max(t.lies + risen(i, left, t.z, ahead), -1);
        t.base = top - 2;
        t.above = t.tall * (0.5 + 0.9 * bandAt(i, left, ahead) * loud) * town;
        t.h = t.above + 2;
        if (t.above > 0.5) towers.push(t);
      }
    },
  };
}

// ------------------------------------------------------------------ the record
/** The rows of towers: how many, how far apart at the least, on which ridges beside the needle's, how tall, how long they take to come up, seconds, and how far
 * past the flight they are kept. */
const DISC = Object.freeze({ rows: 26, gap: 5.4, out: Object.freeze([4, 5, 6, 7, 8, 10, 12]), tall: 44, up: 0.4, past: 24 });

function grooves({ P, s, kit, made, level }) {
  const { side } = P;
  const rows = [];
  const towers = [];
  const middle = (RC - LABEL_R) / GAP;
  const heard = { beat: null, at: null, no: 0 };
  const fire = createFire();
  const turnNow = () => -s.z / RC + (P.play.turned ?? 0);
  /** The level cut into the ridge `i` at the turn `turn`. */
  const cutAt = (turn, i) => made.cut[rowOf(turn) + clamp(floor(i), 0, RIDGES - 1)];
  const formNow = () => P.forms[s.form > 0.5 ? 1 : 0];
  const placeOf = (r, a) => [P.line(s.z) + side * RC - side * cos(a) * r, s.z - sin(a) * r];
  /** How high the ground stands on the ridge at `r`, cut as deep as `level`. */
  const floorAt = (r, loud) => (formNow() === 'canyon' ? levelOf(P, 'canyon', r, 0) - 2 : levelOf(P, 'hills', r, 0, 1, P.play.pose[GK.roll]) * (0.25 + 0.55 * loud));
  return {
    beams: null,
    get towers() { return towers; },
    fire,
    step(frame) {
      const { song } = kit;
      const form = formNow();
      const [rowsUp, burns] = [form === 'hills' ? grown(level('rows')) : 0, form === 'hills' || form === 'canyon' ? level('fire') : 0];
      const on = rowsUp > 0 ? song.level * (1 - song.breath) : 0;
      const turn = turnNow() + HEAD;
      fire.step(clamp(frame?.dt ?? 0, 0, 0.1), { P, song, cut: made.cut, turn, headA: HEAD, at: placeOf, floorAt, canyon: form === 'canyon', level: burns });
      made.fire?.write(fire, clamp(frame?.dt ?? 0, 0, 0.1));
      // a row of towers on every beat, where the needle is
      const beat = floor(song.pos + 1e-3);
      if (!song.held && beat !== heard.beat) {
        const far = heard.at === null ? Infinity : abs(turn - heard.at) * RC;
        if (heard.beat !== null && on > 0.05 && song.beat > 0.3 && far > DISC.gap) {
          heard.no += 1;
          heard.at = turn;
          rows.push({ turn, born: song.now, no: heard.no, lots: [] });
          if (rows.length > DISC.rows) rows.shift();
        }
        heard.beat = beat;
      }
      const now = turnNow();
      towers.length = 0;
      if (rowsUp <= 0) rows.length = 0;
      for (const row of rows) {
        const a = row.turn - now;
        const age = song.now - row.born;
        if (age < 0 || a * RC < -DISC.past) continue;
        let q = 0;
        for (const out of DISC.out) for (const way of [-1, 1]) {
          const ridge = floor(middle + way * out);
          const lot = (row.lots[q] ??= (() => {
            const h = (n) => hash2(row.no * 31 + q * 7 + n * 101, P.off + 77);
            const w = 3.3 + 1.2 * h(1);
            return { x: 0, z: 0, base: 0, w, d: w * (0.8 + 0.35 * h(2)), h: 0, above: 0, turn: 0, form: floor(h(3) * 5.99), style: floor(h(4) * 2.99), seed: floor(h(5) * 4096) / 4096, wet: false, most: 0 };
          })());
          q += 1;
          // (as loud as its ridge was while it came up)
          if (age < DISC.up) lot.most = max(lot.most, cutAt(turn - 0.004, ridge));
          const r = LABEL_R + (ridge + 0.5) * GAP;
          [lot.x, lot.z] = placeOf(r, a);
          lot.turn = side * a;
          const ground = floorAt(r, lot.most);
          lot.above = DISC.tall * lot.most ** 1.5 * spring((age - 0.02 * out) / DISC.up) * sst(0.08, 0.22, lot.most) * rowsUp;
          lot.base = -2;
          lot.h = lot.above > 2.5 ? lot.above + ground + 2 : 0;
          if (lot.h > 0) towers.push(lot);
        }
      }
    },
  };
}

// ------------------------------------------------------------------ the arches
const STRUNG = Object.freeze({ arches: 3, strings: 11, across: 0.84, far: 185 });
/** The searchlights: how fast they turn to their arch (radians a second of a swing) and how soon that is damped, how wide they open, and how far they reach past
 * what they are turned to. */
const LAMPS = Object.freeze({ count: 3, turn: 9, damp: 0.42, open: 0.13, past: 90 });

/** The opening of the arch of the cell `n` in the form `form`: `[middle, z, half span, springing height, radius]`, null where no whole arch stands. */
export function openingOf(P, form, n) {
  const z = n * P.stride;
  if (form === ARENA) return arenaOf(P, n).k === 0 ? [0, z, 26.5, 1.5, 26.8] : null;
  if (form === RUIN) {
    const h = ownOf(P, n, 32);
    const side = ownOf(P, n, 33) < 0.5 ? -1 : 1;
    const a = P.half + 3 + 3 * h;
    if (ownOf(P, n, 31) >= 0.96 - 0.28 * clamp((P.broken - 0.05) / 0.5)) return null;
    return [side * 2 * h, z + (ownOf(P, n, 30) - 0.5) * 0.3 * P.stride, a, P.high + 9 + 9 * h, a * max(P.point, 1.18)];
  }
  const A = archOf(P, n);
  return [0, z, A.a, form === SUNK ? A.hs - P.sink : A.hs, A.rho];
}
/** How high the inside of such an arch is at `u` from its middle. */
export const insideOf = ([, , a, hs, rho], u) => { const c = (abs(u) - a + rho) / rho; return hs + rho * sqrt(max(1 - c * c, 0)); };

function arches({ P, s, kit, made, level }) {
  const { play } = P;
  const beams = beamsOf();
  const ear = createEar(STRUNG.strings);
  const row = new Float32Array(5);
  const lamps = Array.from({ length: LAMPS.count }, () => ({ cell: null, to: [0, 0, 0], v: [0, 0, 0] }));
  const at = { cell: null };
  const formOf = () => P.pair[s.form > 0.5 ? 1 : 0];
  return {
    beams,
    towers: null,
    step(frame) {
      const { song, pulse } = kit;
      const dt = clamp(frame.dt ?? 0, 0, 0.1);
      const form = formOf();
      if (!song.held) ear.step(dt, pulse);
      const nearest = floor((s.z - 4) / P.stride);
      const flares = floor((s.z - 12) / P.stride);
      const on = song.level * (1 - 0.8 * song.breath);
      let k = 0;
      // (the strings) the lowest note at one side, the highest at the other; the arch the snare has lit sounds loudest
      let bright = 0;
      let lit = null;
      for (let q = 0; q < 6; q++) {
        const f = play.flare(flares - q, song, flares);
        if (f > bright) { bright = f; lit = flares - q; }
      }
      const strings = level('strings');
      for (let q = 0; strings > 0 && q < STRUNG.arches; q++) {
        const n = nearest - q;
        const open = openingOf(P, form, n);
        play.cell(max(flares - n, 0), row);
        // (a ring keeps its strings, a sun of rays or a stair has no opening for them)
        const whole = 1 - max(row[3], row[4]);
        const flare = play.flare(n, song, flares);
        for (let j = 0; j < STRUNG.strings; j++) {
          const b = beams[k++];
          if (!open) { b.level = 0; continue; }
          const [mid, z, a] = open;
          const u = ((j + 0.5) / STRUNG.strings * 2 - 1) * STRUNG.across * a;
          const own = mod(j + n, 2) ? j : STRUNG.strings - 1 - j;
          Object.assign(b, { x: P.line(z) + mid + u, y: 0.1, z, yaw: 0, el: TAU / 4, h: insideOf(open, u) - 1.6, w: 0.5, end: 1, f: own / (STRUNG.strings - 1), whole: true });
          b.level = clamp(ear.level[own] * (0.55 + 0.75 * flare)) * on * whole * seen(s.z - z, STRUNG.far) * strings;
        }
      }
      // the searchlights: one on the quay before each arch ahead, left and right in turn; all of them turn to the arch the snare lit
      if (lit !== null && bright > 0.1) at.cell = max(lit, flares - 1);
      if (at.cell === null || at.cell > flares) at.cell = flares;
      const { torch } = made;
      const lamp = level('lamps');
      if (!torch || lamp <= 0) {
        for (let i = 0; torch && i < LAMPS.count; i++) torch.at.array[i].w = 0;
        rest(beams, k);
        return;
      }
      for (let i = 0; i < LAMPS.count; i++) {
        const cell = flares - mod(flares - i, LAMPS.count);
        const L = lamps[i];
        const z = (cell + 0.6) * P.stride;
        const to = min(at.cell, cell);
        const aim = openingOf(P, form, to) ?? [0, to * P.stride, 20, 24, 20];
        // (it runs over the stones from one foot to the other in two bars, a step on each beat, each lamp at a place of its own)
        const u = 0.92 * sin((floor(song.pos) + sst(0, 0.5, song.pos - floor(song.pos))) * Math.PI / 4 + i * 2.1);
        const crown = [P.line(aim[1]) + aim[0] + u * aim[2], insideOf(aim, u * aim[2]) + 1, aim[1]];
        torch.arch.array[i].set(P.line(aim[1]) + aim[0], aim[1], aim[2], aim[3]);
        torch.round.value.setComponent(i, aim[4]);
        const sd = mod(cell, 2) ? 1 : -1;
        const from = [P.line(z) + sd * (QUAY + 3), 3, z];
        if (L.cell !== cell) { L.cell = cell; L.to = [...crown]; L.v = [0, 0, 0]; }
        for (let left = dt; left > 1e-6; left -= 1 / 120) {
          const h = min(left, 1 / 120);
          for (let c = 0; c < 3; c++) {
            L.v[c] += ((crown[c] - L.to[c]) * LAMPS.turn ** 2 - L.v[c] * 2 * LAMPS.damp * LAMPS.turn) * h;
            L.to[c] += L.v[c] * h;
          }
        }
        const d = [0, 1, 2].map((c) => L.to[c] - from[c]);
        const len = max(hypot(...d), 1);
        const power = seen(s.z - z, 190) * on * (0.4 + 0.5 * min(bright, 1.4)) * lamp;
        torch.at.array[i].set(...from, power);
        torch.way.array[i].set(d[0] / len, d[1] / len, d[2] / len, LAMPS.open);
        // its light in the air: whole to the arch, and what goes through and past it
        const way = { yaw: atan2(d[2], d[0]), el: Math.asin(d[1] / len), f: i / 2, whole: true };
        const wide = (along) => 1.1 + along * LAMPS.open;
        Object.assign(beams[k++], { x: from[0], y: from[1], z: from[2], h: len, w: wide(0), end: wide(len) / wide(0), level: power, ...way });
        Object.assign(beams[k++], {
          x: L.to[0], y: L.to[1], z: L.to[2], h: LAMPS.past, w: wide(len) * 0.8, end: wide(len + LAMPS.past) / wide(len), level: power * 0.35, ...way,
        });
      }
      rest(beams, k);
    },
  };
}

// ------------------------------------------------------------------ the stair falls
const POOLS = Object.freeze({ far: 230, pieces: 12, steps: 5 });

function stairs({ P, s, kit, made, level }) {
  const beams = beamsOf();
  const { table } = made.stairs;
  const piece = {};
  /** The light in the pool of the step `i` on a side, as the stairs play it. */
  const poolOf = (i, side) => table[((mod(i, STEPS) + STEPS) * SIDES + (side > 0 ? 1 : 0)) * 4];
  /** What a pool's play makes of the shaft over it: nothing at rest, whole on a hit. */
  const shine = (i, side) => clamp((poolOf(i, side) - 0.1) * 0.95);
  return {
    beams,
    towers: null,
    step() {
      const { song } = kit;
      const on = P.forms[s.form > 0.5 ? 1 : 0] === 'broken' ? song.level * (1 - 0.5 * song.breath) * level('shafts') : 0;
      if (on <= 0) { rest(beams, 0); return; }
      let k = 0;
      const under = floor(s.z / LONG);
      // the pools on the steps ahead, one to each side of the way
      for (let q = -1; q < POOLS.steps; q++) for (const side of [-1, 1]) for (const out of [1, 1.9]) {
        const i = under - q;
        const b = beams[k++];
        const d = side * out * 17;
        let z = (i + 0.4) * LONG;
        for (let n = 0; n < 3; n++) z += (i + 0.4 - fieldAt(P, d, z, 0)) * LONG * 0.8;
        const land = shareAt(P, 'steps', z, s) + shareAt(P, 'terraces', z, s);
        if (land < 0.5) { b.level = 0; continue; }
        const y = (s.z / LONG - 0.6 - i) * highOf(P, shareAt(P, 'terraces', z, s)) - 1;
        Object.assign(b, { x: P.line(z) + d, y, z, h: out > 1.5 ? 70 : 44, w: out > 1.5 ? 5 : 3, end: 1.5, f: out > 1.5 ? 1 : 0.25 });
        b.level = shine(i, side) * on * seen(s.z - z, POOLS.far);
      }
      // where the water of a hanging piece comes down
      const first = floor(-s.z / PIECE.step);
      for (let id = first; id < first + POOLS.pieces && k < BEAMS; id++) {
        const p = pieceAt(P, id, piece);
        const b = beams[k++];
        if (p.basins === 0 || shareAt(P, 'broken', p.z, s) < 0.5) { b.level = 0; continue; }
        // (as stairs-bodies.js has the feet of the falls)
        const out = p.size * (STEP.deep + 2.6) + 2.6;
        const x = P.line(p.z) + p.x + p.ax * out;
        const z = p.z + p.az * out;
        Object.assign(b, { x, y: PIECE.sea + 0.3, z, h: p.y - PIECE.sea + 55 * p.size, w: 5.5 * p.size, end: 1.6, f: floor(p.tone * 3) / 2, whole: false });
        b.level = shine(floor(p.z / LONG), p.x) * on * seen(s.z - z, POOLS.far);
      }
      rest(beams, k);
    },
  };
}

const STANDS = { pipes, grooves, arches, stairs };
export const createStand = (name, of) => STANDS[name]?.({ level: () => 0, ...of }) ?? null;
