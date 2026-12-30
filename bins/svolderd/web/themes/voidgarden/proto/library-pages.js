/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the library's loose pages play (kind-library.js draws them): where each page is, how it is turned and how it bends, from
// the song as proto/score.js tells it. Pure numbers: no three, no DOM, no clock.
//
// The pages play acts, one after the other, and every page goes from the one to the next on a way of its own:
//   stream   they sail down the hall. With a beat, a kick is a gust that runs along it, a snare turns every other group, a hat
//            shivers some, and the stream rides on the bass
//   spiral   a build: beat after beat pages leave the shelves and wind round the flight line, tighter and faster
//   burst    the drop: the spiral flies apart on its one
//   ring, arch, wave, wings, cover   the drop's figures: each is whole on a fourth beat from the drop's own hit, plays the beat, comes
//            apart in its last beat and is the next one on the next fourth
//   hang     a break: they hang almost still and sink, one close by turns in the light
//
// A pose is worked out from the scene's time and from the acts begun by then, never from the pose before it, so held time holds the
// pages and time that runs back takes them back.
//
//   createPages({ seed, count })   `{ count, a, b, c, cover, spin, act, step(song, view), reset() }`
//     `a`      four numbers a page: x and y in the room, z from `view.ref` (the flight's place), its size
//     `b`      its turn, a quaternion: the page lies in x (across) and z (down the text), its printed side up y
//     `c`      its bend, its flutter, the colour of its back (0, 1, 2), how much of its front is the cover (0 to 1)
//     `out`    how many pages are out of the shelves; `row` the shelf that gave the last ones and `rowAge` how long ago
//   `view`     `{ ref, cam: [x, y, z], hero: [x, y, z], swing, wide, tall, art, lent }` (`lent`: something else has the drop, and no figure comes in it): the flight's z, the camera and the
//              centre piece in the room (z from `ref`), the bass spring, how wide and how tall the picture is (its halves a unit ahead),
//              whether there is a cover to show; `well` 0 in the hall to 1 in the round tower, where up is ahead, `ring` how far out its books stand
//              and `book` how far out the hall's do; `low` the height nothing sinks below: there the pages lie on the water

import { hashStr, mulberry } from '../rng.js';
import { createChooser, sideOf } from './figures.js';
import { SCORE } from './score.js';
import { clamp, lerp as mix, mod, smooth } from '../num.js';

const TAU = Math.PI * 2;
const HALF = Math.SQRT1_2;

export const PAGES = Object.freeze({
  count: 420,
  /** The pages of the quiet stream; how many a beat adds. */
  loose: 110,
  /** The pages of a figure (the wave and the cover take more). */
  figure: 330,
  beatMore: 60,
  /** The stretch of the stream, units, and its end behind the camera. */
  span: 130,
  behind: 12,
  /** How fast a gust runs down the hall, units a second, and what it does to a page: the jump, units, its rise and its fall, seconds. */
  gust: Object.freeze({ speed: 170, up: 1.9, out: 0.5, along: 2.4, rise: 0.04, fall: 0.3, turn: 0.3 }),
  /** The parts of a page's half width and half height. */
  half: Object.freeze([0.62, 0.86]),
  /** A spiral's length ahead of the camera and its rings' radius: loose, and tight about the centre piece. */
  spiral: Object.freeze({ from: 4, long: 62, loose: 7.4, tight: 3.1, open: 6.6, arms: 3 }),
  /** How a figure comes: its way, beats, and what it goes over its place by. */
  way: 1.1,
  over: 0.07,
  /** The beats a figure of a drop stays where the song does not say (score.js `turn`), from the drop's own hit (the first are the burst's), and which of how many in a row is the cover. */
  beats: SCORE.turn,
  coverAt: 3,
  turn: 8,
  /** A groove has a figure this often, bars, for so many bars. */
  every: 16,
  stay: 2,
  /** The pages keep off the shelves: half the way between them, units. */
  hall: 8.9,
  /** Nothing comes nearer to the camera than this, units. */
  room: 5,
});
/** The figures of a drop, and the music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  ring: { kick: 1, bass: 1 }, // a heavy, bare kick: one great ring
  arch: { tune: 1, dense: 0 }, // a clear tune over few drums: an arch that stands
  wave: { hum: 1, hats: 0 }, // long bass notes and no hats: one slow wave
  wings: { bright: 1, tempo: 1 }, // bright and quick: they beat like wings
});
export const FIGURES = Object.freeze(Object.keys(CALLS));
/** The sheet that shows the cover: its columns and rows. */
export const SHEET = Object.freeze([24, 17]);

const ACTS = 12;
const LOG = 480;
const NEVER = Infinity;

/** Math.hypot does more than is needed here, many times slower. */
const long = (x, y) => Math.sqrt(x * x + y * y);

/** Whole steps that end on the beat: the number of the last beat, with the way to the next one over its last `way` of a beat, a little over the
 * mark and back after it. */
export function stepTo(pos, way = 0.35, over = 0.12) {
  const n = Math.floor(pos);
  const f = pos - n;
  const go = clamp((f - (1 - way)) / way);
  return n + go * go * go + over * Math.sin(f * 14) * Math.exp(-f * 9);
}

// poses: x, y, z, the quaternion, size, bend, tone, cover
const P = 11;

export function createPages({ seed = 0, count = PAGES.count } = {}) {
  const N = count;
  const { spiral: SP, gust: G } = PAGES;
  const FREE = Math.max(0, N - PAGES.figure); // the pages a figure leaves in the stream
  const h = (() => {
    const random = mulberry(hashStr(`pages:${seed}`));
    const K = 16;
    const out = Float32Array.from({ length: N * K }, random);
    return (i, k) => out[i * K + k];
  })();
  const golden = Float32Array.from({ length: N }, (_, i) => (i * 0.6180339887) % 1);

  const self = {
    count: N, a: new Float32Array(N * 4), b: new Float32Array(N * 4), c: new Float32Array(N * 4), out: 0, row: 0, rowAge: 99, act: null, spin: 0, build: 0,
  };
  const acts = Array.from({ length: ACTS }, () => ({
    kind: 'stream', at: 0, pos: NaN, len: 1, z: 0, build: 0, spin: 0, time: 0, ref: 0, timeAt: 0, refAt: 0, no: 0, turn: 1, starts: new Float64Array(N), zs: new Float64Array(N), n: 0,
  }));
  let begun = 0; // acts begun in all; the last `ACTS` are kept
  const actAt = (i) => acts[i % ACTS];
  const log = new Float64Array(LOG * 4);
  const ring = { head: 0, size: 0 };
  const s = {};
  let song = null;
  let view = null;
  let flow = 0; // the pages' own clock, seconds: it stands while the song holds its breath

  const chooser = createChooser({ name: 'pages', seed, calls: CALLS });
  /** The way the act `n` turns where neither side leads (./figures.js `sideOf`). */
  const tieOf = (n) => (mulberry(hashStr(`turn:${seed}:${n}`))() < 0.5 ? -1 : 1);

  self.reset = () => {
    chooser.reset();
    Object.assign(s, { drop: 0, next: null, held: 0, left: 0, beat: null, spin: 0, last: null, bars: 0, bar: null, run: null, speed: 0, ref: null, flow: 0 });
    begun = 0;
    ring.head = 0;
    ring.size = 0;
    push('stream', 0, NaN, 0.01, 0);
    for (let i = 0; i < ACTS; i++) acts[i].at = -1e6;
  };

  function push(kind, at, pos, len, z) {
    const act = actAt(begun);
    act.kind = kind;
    act.at = at;
    act.pos = pos;
    act.len = len;
    act.z = z;
    act.no = begun;
    act.build = 0;
    act.spin = 0;
    act.n = 0;
    // when it began, and where the flight will be as it lands (as fast as it goes now)
    act.time = flow;
    act.ref = view?.ref ?? 0;
    act.timeAt = act.time + Math.max(0, at - (song?.now ?? at));
    act.refAt = act.ref + (act.timeAt - act.time) * (s.speed ?? 0);
    act.turn = song ? sideOf(song, seed, tieOf(begun)) : tieOf(begun);
    begun++;
    return act;
  }

  // ---- quaternions, into an array at 3 ----
  const q0 = new Float64Array(4);
  const q1 = new Float64Array(4);
  const times = (o, at, ax, ay, az, aw, bx, by, bz, bw) => {
    o[at] = aw * bx + ax * bw + ay * bz - az * by;
    o[at + 1] = aw * by - ax * bz + ay * bw + az * bx;
    o[at + 2] = aw * bz + ax * by - ay * bx + az * bw;
    o[at + 3] = aw * bw - ax * bx - ay * by - az * bz;
  };
  /** The turn whose across is `y` x `z`, whose printed side looks along `y` and whose text runs down along `z` (both units, square to each other). */
  const basis = (o, yx, yy, yz, zx, zy, zz) => {
    const xx = yy * zz - yz * zy; const xy = yz * zx - yx * zz; const xz = yx * zy - yy * zx;
    const tr = xx + yy + zz;
    if (tr > 0) {
      const k = 0.5 / Math.sqrt(tr + 1);
      o[6] = 0.25 / k; o[3] = (yz - zy) * k; o[4] = (zx - xz) * k; o[5] = (xy - yx) * k;
    } else if (xx > yy && xx > zz) {
      const k = 2 * Math.sqrt(Math.max(1 + xx - yy - zz, 1e-9));
      o[6] = (yz - zy) / k; o[3] = 0.25 * k; o[4] = (yx + xy) / k; o[5] = (zx + xz) / k;
    } else if (yy > zz) {
      const k = 2 * Math.sqrt(Math.max(1 + yy - xx - zz, 1e-9));
      o[6] = (zx - xz) / k; o[3] = (yx + xy) / k; o[4] = 0.25 * k; o[5] = (zy + yz) / k;
    } else {
      const k = 2 * Math.sqrt(Math.max(1 + zz - xx - yy, 1e-9));
      o[6] = (xy - yx) / k; o[3] = (zx + xz) / k; o[4] = (zy + yz) / k; o[5] = 0.25 * k;
    }
  };
  /** Turn the pose about its own axis: 0 across, 1 its face, 2 down the text (as a leaf turns). */
  const spinOwn = (o, axis, angle) => {
    const sn = Math.sin(angle / 2); const cs = Math.cos(angle / 2);
    times(o, 3, o[3], o[4], o[5], o[6], axis === 0 ? sn : 0, axis === 1 ? sn : 0, axis === 2 ? sn : 0, cs);
  };
  /** The page faces the camera, leaned by `yaw` and `pitch`, its text rolled by `roll`. */
  const face = (o, yaw, pitch, roll) => {
    // Ry(yaw) Rx(pitch) of a page that stands up and looks back along +z
    const a = pitch / 2 + Math.PI / 4;
    times(o, 3, 0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2), Math.sin(a), 0, 0, Math.cos(a));
    if (roll) spinOwn(o, 1, roll);
  };

  // ---- the acts' poses ----
  /** How a gust lifts a page `t` seconds after it reached it: drawn back a little before, up at once, down slowly. */
  const jump = (t) => (t < 0 ? (t > -0.12 ? -0.16 * smooth(1 + t / 0.12) : 0) : 1.5 * (1 - Math.exp(-t / G.rise)) * Math.exp(-t / G.fall));

  /** Where along the hall a page of the endless stream is, from the flight's place: `along` its own place in the hall. The page that has gone by comes
   * back far ahead; while the pages are on their way between two acts none does (`turnsAt`): it would cross the picture. */
  const turnsAt = { time: 0, ref: 0 };
  const wrap = (along, speed) => {
    const { span, behind } = PAGES;
    const lap = Math.floor((along - turnsAt.time * speed - turnsAt.ref) / span);
    return along - flow * speed - view.ref - lap * span - span + behind;
  };

  function stream(i, o, z) {
    if (i >= PAGES.loose + PAGES.beatMore) { shelf(i, o, z); return; }
    const t = flow;
    const g = i % 8; // the group: pages that keep together
    const rel = wrap(((g + h(i, 0)) / 8) * PAGES.span, 3 + ((g * 3) % 8) * 0.55 + h(i, 1) * 0.4);
    const swirl = h(i, 2) * TAU + (rel + view.ref) * 0.045 + t * (h(i, 3) * 0.35 + 0.2);
    const wide = h(i, 4) * 4.4 + 3.6;
    const beat = song.beat;
    let y = Math.sin(swirl) * wide * 0.72 + 0.8 + Math.sin(t * 1.1 + h(i, 5) * TAU) * 0.6 + view.swing * (0.5 + 1.9 * beat);
    let x = Math.cos(swirl) * wide;
    let rz = rel;
    // the free tumble of a page on the air
    const a1 = t * (h(i, 6) * 1.6 + 0.5) + h(i, 7) * TAU;
    const a2 = Math.sin(t * 0.9 + h(i, 8) * TAU) * 0.8;
    times(o, 3, 0, Math.sin(a2 / 2), 0, Math.cos(a2 / 2), 0, 0, Math.sin(a1 / 2), Math.cos(a1 / 2));
    let bend = 1 + Math.sin(a1 * 1.7) * 0.6;
    if (beat > 0.01) {
      const far = Math.max(0, -rel);
      const near = Math.exp(-far / 95);
      let up = 0;
      let turns = 0;
      const ks = song.kicks;
      for (let k = 0; k < 8; k++) {
        const e = ks[k];
        if (e.n < 0 || e.age < -e.lead) continue;
        const since = e.age - far / G.speed;
        const amp = song.strength(e);
        up += jump(since) * amp;
        if ((e.n + i) % 2 === 0) turns += smooth(since / G.turn);
        if (k === 7 || ks[k + 1].n < 0) turns += Math.floor((e.n - 1 + 2 - (i % 2)) / 2);
      }
      const sn = song.snares;
      for (let k = 0; k < 8; k++) {
        const e = sn[k];
        if (e.n < 0 || e.age < -e.lead) continue;
        // it is over on the snare, when that was expected
        if ((e.n + g) % 2 === 0) { const x1 = clamp((e.age + e.lead) / (e.lead > 0.12 ? e.lead : 0.17)); turns += x1 * x1 * (e.lead > 0.12 ? x1 : 3 - 2 * x1); }
        if (k === 7 || sn[k + 1].n < 0) turns += Math.floor((e.n - 1 + 2 - (g % 2)) / 2);
      }
      const r = long(x, y - 0.8) || 1;
      x += (x / r) * up * G.out * near;
      y += up * G.up * near;
      rz -= up * G.along * near;
      // with a beat they look at you, so that a page that is turned over is seen to
      q1[0] = o[3]; q1[1] = o[4]; q1[2] = o[5]; q1[3] = o[6];
      face(o, (h(i, 9) - 0.5) * 1.5 + 0.2 * Math.sin(t * 0.7 + i), (h(i, 10) - 0.5) * 1.1 + 0.25 * up, (h(i, 11) - 0.5) * 0.7);
      spinOwn(o, 2, Math.PI * turns);
      blend4(o, q1, 1 - 0.9 * beat);
      bend = mix(bend, 0.55 + 1.3 * Math.max(0, up), beat);
    }
    o[0] = x; o[1] = y; o[2] = rz;
    o[7] = (h(i, 12) * 0.35 + 0.85) * (i < PAGES.loose ? 1 : smooth(beat * 2 - 0.5 - 0.5 * h(i, 13)));
    o[8] = bend;
    o[9] = g % 3;
    o[10] = 0;
  }

  /** A page still in its book: the shelves give theirs from the lowest up, in the tower a ring at a time. */
  function shelf(i, o, z) {
    const side = i % 2 ? 1 : -1;
    const row = Math.min(8, Math.floor((i / N) * 9));
    if (view.well > 0.5) {
      const a = h(i, 1) * TAU;
      const at = Math.floor((z - 34) / 3) - Math.floor(h(i, 0) * 2) * 9;
      o[0] = Math.cos(a) * view.ring; o[1] = Math.sin(a) * view.ring;
      o[2] = (at - mod(at - row, 9)) * 3 - 1 - view.ref;
      basis(o, 0, 0, 1, Math.cos(a), Math.sin(a), 0);
      o[7] = 0.02; o[8] = 0; o[9] = i % 3; o[10] = 0;
      return;
    }
    o[0] = side * (view.book ?? 12.1);
    o[1] = row * 3.1 - 8.9;
    o[2] = z - view.ref - 34 - h(i, 0) * 58;
    basis(o, 0, 0, 1, 0, -1, 0);
    o[7] = 0.02; o[8] = 0; o[9] = i % 3; o[10] = 0;
  }

  function spiral(i, o, k, spin, pulse, t) {
    const far = SP.from + golden[i] * SP.long;
    const at = Math.max(12, -view.hero[2]);
    const wide = clamp(Math.abs(far - at) / at, 0, 1.25);
    const tight = SP.tight + (SP.open - SP.tight) * wide * wide;
    const loose = h(i, 4) - 0.5;
    let r = mix(SP.loose + loose * 2, tight + loose * 0.35, smooth(k * 1.25));
    r *= (1 - (0.05 + 0.09 * k) * pulse) * (1 - 0.24 * song.breath);
    const pitch = 0.1 + 0.13 * k;
    const th = (i % SP.arms) * (TAU / SP.arms) + far * pitch - spin + (h(i, 5) - 0.5) * mix(0.9, 0.1, smooth(k * 1.4));
    const cs = Math.cos(th); const sn = Math.sin(th);
    const cx = view.hero[0] * 0.6; const cy = mix(0.4, view.hero[1], 0.4 + 0.5 * k);
    o[0] = cx + cs * r;
    o[1] = cy + sn * r * 0.94;
    o[2] = -far;
    // each lies along the winding, its print to the middle, like scales
    const run = r * pitch; const l = 1 / long(run, 1);
    basis(o, -cs, -sn, 0, -sn * run * l, cs * run * l, -l);
    spinOwn(o, 2, 0.5 + (1 - k) * 0.7 * Math.sin(t * 1.3 + i));
    o[7] = 0.92 + h(i, 12) * 0.25; o[8] = 0.7; o[9] = i % 3; o[10] = 0;
  }

  function burst(i, o, act, t) {
    spiral(i, o, act.build, act.spin, 1, act.time);
    const soft = song.level < 1 ? 0.7 : 0.24;
    const e = 1 - Math.exp(-t / soft);
    let tx = (h(i, 0) - 0.5) * 16.4;
    let ty = -7.5 + h(i, 1) * 19;
    const tz = -58 + h(i, 2) * 62;
    // out past the middle, never through it
    const r = long(tx, ty + 1) || 1; const least = 4.2;
    if (r < least) { tx *= least / r; ty = -1 + (ty + 1) * (least / r); }
    const drift = 1 - Math.exp(-t / 1.6);
    o[0] = mix(o[0], tx, e);
    o[1] = mix(o[1], ty, e) - drift * 1.6;
    o[2] = mix(o[2], tz, e) + drift * 5 * h(i, 3);
    spinOwn(o, i % 3 === 0 ? 0 : 2, (h(i, 6) - 0.5) * 11 * (1 - Math.exp(-t / 0.45)) + (h(i, 7) - 0.5) * 1.3 * t);
    spinOwn(o, 0, (h(i, 8) - 0.5) * 5 * (1 - Math.exp(-t / 0.6)));
    o[8] = 0.7 + 1.1 * Math.exp(-t / 0.3);
  }

  function hang(i, o, act, z) {
    if (i >= 120) { shelf(i, o, z); return; }
    const t = flow;
    if (i === 0) {
      // the one close by
      const a = t * 0.38 + h(0, 0) * TAU;
      o[0] = view.cam[0] + 2.35; o[1] = view.cam[1] + 0.25 + 0.12 * Math.sin(t * 0.5); o[2] = view.cam[2] - 6.4;
      face(o, a, 0.16 * Math.sin(t * 0.41), 0.12);
      o[7] = 0.95; o[8] = 0.8 + 0.25 * Math.sin(t * 0.6); o[9] = 0; o[10] = 0;
      return;
    }
    o[2] = wrap(h(i, 0) * PAGES.span, 0);
    const tall = 21;
    const fall = mod(h(i, 1) * tall - t * (0.22 + 0.2 * h(i, 3)), tall);
    const side = h(i, 2) * 2 - 1;
    o[0] = Math.sign(side) * (1.6 + 6.8 * Math.abs(side)) + 0.35 * Math.sin(t * 0.33 + h(i, 5) * TAU);
    o[1] = fall - 9.6;
    let size = smooth(fall / 1.5) * smooth((tall - fall) / 1.5);
    if (view.well > 0) {
      // down is back toward the flight there: they come down the well to it
      const r = 1.6 + 6.6 * Math.sqrt(h(i, 1)); const a = h(i, 2) * TAU + t * 0.04;
      o[0] += (Math.cos(a) * r - o[0]) * view.well;
      o[1] += (Math.sin(a) * r - o[1]) * view.well;
      o[2] += (wrap(h(i, 0) * PAGES.span, -0.5 - 0.5 * h(i, 3)) - o[2]) * view.well;
      size += (1 - size) * view.well;
    }
    // most of them show their print: a break is white
    face(o, (h(i, 6) - 0.5) * (i % 5 ? 2.4 : TAU) + t * 0.13 * (h(i, 7) - 0.5) * 2, (h(i, 8) - 0.5) * 1.6 + 0.3 * Math.sin(t * 0.4 + i), h(i, 9) - 0.5);
    o[7] = (0.85 + 0.35 * h(i, 12)) * size; o[8] = 0.9; o[9] = i % 3; o[10] = 0;
  }

  /** How far ahead a figure `wide` and `high` units to each side of its middle stands: it fills `fill` of the picture whatever the lens. */
  const away = (wide, high, fill, least = 11, most = 36) => clamp(Math.max(wide / (view.wide * Math.min(0.92, fill * 1.25)), high / (view.tall * fill)), least, most);
  /** The line from the camera to the centre piece, `far` ahead: x and y in the room. */
  const lineX = (far) => mix(view.cam[0], view.hero[0], clamp((view.cam[2] + far) / (view.cam[2] - view.hero[2])));
  /** The middle of a figure `wide` to each side, as near to that line as the shelves allow. */
  const middleX = (far, wide) => clamp(lineX(far), Math.min(0, wide - PAGES.hall), Math.max(0, PAGES.hall - wide));
  const lineY = (far) => mix(view.cam[1], view.hero[1], clamp((view.cam[2] + far) / (view.cam[2] - view.hero[2])));

  /** A page is never quite true: it leans a little its own way, and stirs. */
  function own(i, o, much) {
    spinOwn(o, 0, (h(i, 6) - 0.5) * much + 0.05 * Math.sin(flow * 2.3 + i * 1.7));
    spinOwn(o, 2, (h(i, 7) - 0.5) * much);
  }

  /** The pages a figure has no place for sail past it. */
  function free(i, o, z) {
    if (i < N - FREE) return false;
    stream(i - (N - FREE), o, z);
    return true;
  }

  function ringFigure(i, o, act, bt, z) {
    if (free(i, o, z)) return;
    const m = i < 84 ? 0 : i < 196 ? 1 : 2;
    const from = m === 0 ? 0 : m === 1 ? 84 : 196;
    const n = m === 0 ? 84 : m === 1 ? 112 : N - FREE - 196;
    const u = (i - from) / n;
    const way = (m % 2 ? -1 : 1) * act.turn;
    const far = away(7.6, 7.6, 0.74) + m * 1.2;
    const th = u * TAU + way * stepTo(bt) * (TAU / 16);
    const r = 3.8 + m * 1.52;
    const cs = Math.cos(th); const sn = Math.sin(th);
    o[0] = middleX(far, 7.7) + cs * r; o[1] = lineY(far) * 0.8 + sn * r; o[2] = -far;
    basis(o, 0, 0, 1, cs, sn, 0);
    // blades: each leans on the next; on the beat every other sixteenth of the ring turns over
    const sector = Math.floor(u * 16);
    spinOwn(o, 2, way * 0.6 + Math.PI * turned(bt, (sector + m) % 2));
    own(i, o, 0.26);
    o[7] = 0.94; o[8] = 0.75; o[9] = (m + Math.floor((bt + 0.2) / 4)) % 3; o[10] = 0;
  }

  /** How often a thing of the group `g` (0, 1) has turned over by the beat `bt`: the groups take turns, each turn over on its beat. */
  function turned(bt, g) {
    const n = Math.floor(bt);
    const go = clamp((bt - n - 0.62) / 0.38);
    const done = Math.floor((n + 1 - g) / 2);
    const next = Math.floor((n + 2 - g) / 2);
    return done + (next - done) * go * go * go;
  }

  function archFigure(i, o, act, bt, z) {
    if (free(i, o, z)) return;
    const rows = 5;
    const n = (N - FREE) / rows;
    const m = Math.floor(i / n);
    const u = (i - m * n + 0.5) / n;
    // the arches come on by a quarter of their distance on every beat
    const gap = 10.5;
    const far = mod((m + 0.6) * gap - stepTo(bt) * (gap / 4), rows * gap) + 5;
    const k = clamp((view.wide * 24) / 7.9, 0.62, 1);
    const legs = 7.5; const r = 7.6;
    const long = legs * 2 + Math.PI * r;
    const d = u * long;
    let x; let y; let nx; let ny;
    if (d < legs) { x = r; y = d - legs; nx = 1; ny = 0; } else if (d > long - legs) { x = -r; y = long - legs - d; nx = -1; ny = 0; } else {
      const a = (d - legs) / r; nx = Math.cos(a); ny = Math.sin(a); x = nx * r; y = ny * r;
    }
    o[0] = x * k; o[1] = y * k - 0.6; o[2] = -far;
    basis(o, 0, 0, 1, nx, ny, 0);
    spinOwn(o, 2, 0.5 * act.turn + Math.PI * turned(bt, m % 2));
    own(i, o, 0.22);
    o[7] = 0.92 * k * smooth((rows * gap + 5 - far) / 6) * smooth((far - 3.4) / 2.5); o[8] = 0.7; o[9] = m % 3; o[10] = 0;
  }

  function waveFigure(i, o, act, bt, z) {
    const across = 14;
    const rows = Math.ceil(N / across);
    const c = i % across; const r = Math.floor(i / across);
    const x = (c - (across - 1) / 2) * 1.13;
    const far = 6.5 + r * 1.62;
    const ph = r * 0.43 * 1 + act.turn * stepTo(bt) * (TAU / 4) + x * 0.12 * act.turn;
    const high = 1.75;
    o[0] = x; o[1] = -5.6 + high * Math.sin(ph) + 0.05 * x * x * 0.35; o[2] = -far;
    const slope = -(high * Math.cos(ph) * 0.43) / 1.62; // up the wave, by z
    const l = 1 / long(1, slope);
    basis(o, 0, l, -slope * l, 0, slope * l, l);
    // bars of colour run down it: every fourth row is over, the next one on the next beat
    const lane = mod(r + (act.turn > 0 ? 1 : -1) * Math.floor(bt), 4) ;
    const go = clamp((bt - Math.floor(bt) - 0.6) / 0.4);
    const nextLane = mod(r + (act.turn > 0 ? 1 : -1) * (Math.floor(bt) + 1), 4);
    const over = (lane === 0 ? 1 - go * go * go : 0) + (nextLane === 0 ? go * go * go : 0);
    spinOwn(o, 0, Math.PI * over);
    own(i, o, 0.16);
    o[7] = 0.9 * smooth((rows - r) / 3); o[8] = 0.4; o[9] = Math.floor(r / 4) % 3; o[10] = 0;
  }

  function wingsFigure(i, o, act, bt, z) {
    if (free(i, o, z)) return;
    const side = i % 2 ? 1 : -1;
    const half = (N - FREE) / 2;
    const at = (Math.floor(i / 2) / half) * 5;
    const row = Math.floor(at); // from the bone out to the tips
    const u = at - row + (row % 2) * 0.016;
    const far = away(8.8, 5.4, 0.66);
    // two beats a stroke: down on one and on three, the tips behind the shoulder
    const stroke = bt / 2 - 0.05 * u * u;
    const f = stroke - Math.floor(stroke);
    const lift = f < 0.55 ? smooth(f / 0.55) : 1 - ((f - 0.55) / 0.45) ** 2.4;
    const a = ((song.level < 1 ? 0.3 : 0.62) * lift - 0.24) * (0.4 + 0.8 * u);
    // the bone goes up to the wrist and out; the feathers hang down at the shoulder and reach out at the tip
    const bx = 1.7 + 4.1 * u; const by = 2.7 * Math.sin(u * 1.9) - 0.4;
    const fan = 0.06 + 1.62 * u ** 1.5;
    const long = mix(2.7, 4.1, u);
    const out = 0.35 + ((row + 0.4) * long) / 5;
    const x = bx + Math.sin(fan) * out; const y = by - Math.cos(fan) * out;
    const ca = Math.cos(a); const sa = Math.sin(a);
    const X = Math.min(8.4, x * ca - y * sa); const Y = x * sa + y * ca;
    o[0] = middleX(far, 8.4) + side * X; o[1] = lineY(far) + Y + 0.6; o[2] = -far - 0.16 * (4 - row) - 2.6 * u * lift;
    const dir = fan + a;
    basis(o, 0, 0, 1, side * Math.sin(dir), -Math.cos(dir), 0);
    spinOwn(o, 2, side * 0.42 + Math.PI * turned(bt * 0.5, row % 2));
    own(i, o, 0.2);
    o[7] = 0.8 + 0.07 * row; o[8] = 0.9; o[9] = (row + (act.no % 3)) % 3; o[10] = 0;
  }

  function coverFigure(i, o, act, bt, z) {
    const cols = SHEET[0]; const rows = SHEET[1];
    if (i >= cols * rows) { shelf(i, o, z); return; }
    const c = i % cols; const r = Math.floor(i / cols);
    const size = 0.5;
    const half = rows * PAGES.half[1] * size;
    const far = away(cols * PAGES.half[0] * size, half, 0.64, 16);
    // it stands on the centre piece, as much of it as the picture has room for
    const middle = Math.min(lineY(far) + 0.8 + half, Math.max(lineY(far) + half * 0.55, view.tall * far * 0.84 - half));
    const x = (c - (cols - 1) / 2) * PAGES.half[0] * 2 * size;
    const y = ((rows - 1) / 2 - r) * PAGES.half[1] * 2 * size;
    // each beat is a ring that runs outward through the sheet
    const d = long(x, y);
    const f = bt - Math.floor(bt);
    const run = d - f * 11;
    const lift = Math.exp(-run * run * 0.35) * (1 - f) * (song.level < 1 ? 0.5 : 1.25);
    o[0] = middleX(far, 7.6) + x; o[1] = y + middle; o[2] = -far + lift + 0.02 * x * x;
    face(o, -0.055 * x + (x / (d + 0.1)) * lift * 0.5, (y / (d + 0.1)) * lift * 0.5, 0);
    own(i, o, 0.26);
    o[7] = size * 1.02; o[8] = 0.25 + lift * 0.4; o[9] = (c + r) % 3; o[10] = 1;
  }

  const DRAW = {
    ring: ringFigure, arch: archFigure, wave: waveFigure, wings: wingsFigure, cover: coverFigure,
  };
  const isFigure = (kind) => Object.hasOwn(DRAW, kind);

  function blend4(o, q, k) {
    const d = o[3] * q[0] + o[4] * q[1] + o[5] * q[2] + o[6] * q[3];
    const g = d < 0 ? -k : k;
    let l = 0;
    for (let c = 0; c < 4; c++) { o[3 + c] = o[3 + c] * (1 - k) + q[c] * g; l += o[3 + c] * o[3 + c]; }
    l = 1 / Math.sqrt(l || 1);
    for (let c = 0; c < 4; c++) o[3 + c] *= l;
  }

  /** The pose of page `i` in `act`; `z` where its shelf is, for one that is in it. */
  function pose(i, o, act, z) {
    const kind = act.kind;
    if (kind === 'stream') stream(i, o, z);
    else if (kind === 'spiral') spiral(i, o, self.build, self.spin, self.pulse, flow);
    else if (kind === 'burst') burst(i, o, act, Math.max(0, song.now - act.at));
    else if (kind === 'hang') hang(i, o, act, z);
    else DRAW[kind](i, o, act, act.pos === act.pos ? song.pos - act.pos : (song.now - act.at) * song.bps, z);
  }

  /** How far page `i` is on its way into `act`: under 0 not begun, 0 to 1 on the way, then 1 and the seconds since. */
  function way(i, act) {
    const now = song.now;
    if (act.kind === 'spiral') {
      const from = act.starts[i];
      return from === NEVER ? -1 : (now - from) / act.len;
    }
    if (act.kind === 'burst') return now < act.at ? -1 : (now - act.at) / act.len;
    // they set out one after the other and are there together
    const late = isFigure(act.kind) ? 0.42 : 0.5;
    const from = act.at - act.len * (1 - late * h(i, 14));
    return (now - from) / Math.max(act.at - from, 1e-3);
  }

  const A = new Float64Array(P);
  const B = new Float64Array(P);
  const zOf = (act, i) => (act.kind === 'spiral' ? act.zs[i] : act.z);
  const turns = (time, ref) => { turnsAt.time = time; turnsAt.ref = ref; };

  function place(i) {
    const last = begun - 1;
    const first = Math.max(0, begun - ACTS + 1);
    // the newest act this page is all in
    let base = last;
    while (base > first) {
      const act = actAt(base);
      const x = way(i, act);
      const settled = isFigure(act.kind) ? act.at + 0.4 <= song.now : x >= 1;
      if (x >= 1 && settled) break;
      base--;
    }
    // the act that takes it from there, if one has
    let over = null;
    for (let k = base + 1; k <= last && !over; k++) if (way(i, actAt(k)) > 0) over = actAt(k);
    if (over) turns(over.time, over.ref); else turns(flow, view.ref);
    pose(i, A, actAt(base), over ? zOf(over, i) : zOf(actAt(base), i));
    for (let k = base + 1; k <= last; k++) {
      const act = actAt(k);
      const x = way(i, act);
      if (x <= 0) continue;
      turns(act.timeAt, act.refAt);
      pose(i, B, act, zOf(act, i));
      const hard = isFigure(act.kind) && (i < N - FREE || act.kind === 'wave' || act.kind === 'cover');
      const t = clamp(x);
      let e;
      if (hard) {
        const since = song.now - act.at;
        e = since < 0 ? t ** 2.6 : 1 + (song.level < 1 ? 0 : PAGES.over) * Math.sin(since * 25) * Math.exp(-since / 0.085);
      } else e = act.kind === 'burst' ? t * (2 - t) : smooth(t);
      if (act.kind !== 'burst' && t < 1) {
        // on its way a page swings wide and turns over once or not at all
        const swing = Math.sin(Math.PI * t) * (hard ? 1.5 : 2.2);
        B[0] += (h(i, 9) - 0.5) * 2 * swing;
        B[1] += (h(i, 10) - 0.3) * 2 * swing;
        const round = act.kind === 'hang' ? 0 : i % 3 === 0 ? 2 : 1;
        if (round) spinOwn(B, i % 2 ? 0 : 2, TAU * round * smooth(t) * (h(i, 11) < 0.5 ? -1 : 1));
        B[8] += Math.sin(Math.PI * t) * 0.8;
      }
      for (let c = 0; c < 3; c++) A[c] += (B[c] - A[c]) * e;
      const q = clamp(e);
      q0[0] = B[3]; q0[1] = B[4]; q0[2] = B[5]; q0[3] = B[6];
      blend4(A, q0, q);
      A[7] += (B[7] - A[7]) * q;
      A[8] += (B[8] - A[8]) * q;
      if (q > 0.5) A[9] = B[9];
      A[10] += (B[10] - A[10]) * smooth((q - 0.2) / 0.6);
    }
  }

  // ---- what comes next ----
  function plan() {
    const now = song.now; const pos = song.pos; const bps = song.bps;
    for (let k = Math.max(0, begun - ACTS); k < begun; k++) {
      const act = actAt(k);
      if (act.pos !== act.pos) continue;
      act.pos += song.slip;
      if (act.at > now) act.at = now + (act.pos - pos) / bps;
    }
    if (s.next !== null) s.next += song.slip;
    if (s.beat !== null) s.beat += song.slip;
    const act = actAt(begun - 1);
    const kind = act.kind;
    const free = act.at <= now + 1e-6 || kind === 'spiral';
    const bar = Math.floor(pos / 4);
    if (bar !== s.bar) { s.bar = bar; s.bars++; }
    const d = song.drop;
    const lead = PAGES.way * (bps > 2.6 ? 1.5 : 1) * (song.level < 1 ? 2 : 1);

    if (song.quiet) {
      const want = song.level <= 0 ? 'stream' : 'hang';
      s.next = null;
      if (kind !== want) push(want, now + 0.7, NaN, 0.7, view.ref);
      return;
    }
    if (d.on) {
      if (d.no !== s.drop && (d.sure || kind === 'spiral')) {
        s.drop = d.no;
        s.held = 0;
        s.next = 4 * Math.ceil((pos + lead + 0.1) / 4);
        if (pos - d.pos < 2 && (kind !== 'spiral' || act.n >= 60)) {
          // (a drop out of nothing throws the pages from where they are)
          const b = push('burst', now, NaN, kind === 'spiral' ? 0.1 : 0.22, view.ref);
          b.build = kind === 'spiral' ? self.build : 0.2;
          b.spin = self.spin;
          s.next = 4 * Math.ceil((pos + 2.4) / 4);
        }
      }
      if (view.lent && s.next !== null && pos >= s.next - lead && free) {
        // (the pages go by, and the next bar may have a figure again)
        if (kind !== 'stream') push('stream', now + Math.max(0.3, s.next - pos) / bps, s.next, Math.max(0.3, s.next - pos) / bps, view.ref);
        s.next += 4;
        return;
      }
      if (s.next !== null && pos >= s.next - lead && free) {
        const next = s.held % PAGES.turn === PAGES.coverAt && view.art ? 'cover' : chooser.next(song).name;
        const beats = Math.max(0.3, s.next - pos);
        push(next, now + beats / bps, s.next, beats / bps, view.ref);
        s.next += (song.turn ?? PAGES.beats) * (song.level < 1 ? 2 : 1);
        s.held++;
        s.bars = 0;
      }
      return;
    }
    if (song.rest > 0.5) {
      s.next = null;
      if (kind !== 'hang' && free) push('hang', now + 2.4, NaN, 2.4, view.ref);
      return;
    }
    if (song.part === 'build' && song.build > 0.1) {
      s.next = null;
      if (kind !== 'spiral') {
        if (!free) return;
        const a = push('spiral', now, NaN, 1.7 / bps, view.ref);
        a.starts.fill(NEVER);
        s.beat = Math.floor(pos);
      }
      release(actAt(begun - 1));
      return;
    }
    // a groove: the stream, and now and then a figure from the first bar of a phrase
    // (a drop that is over plays the figure out that it is in)
    if (isFigure(kind) && s.next !== null) {
      if (pos >= s.next - 1.5 && free) { push('stream', now + Math.max(0.3, s.next - pos) / bps, s.next, Math.max(0.3, s.next - pos) / bps, view.ref); s.next = null; s.bars = 0; }
      return;
    }
    if (kind !== 'stream') {
      if (free) { push('stream', now + 2.4 / bps, NaN, 2.4 / bps, view.ref); s.next = null; }
      return;
    }
    if (song.beat > 0.8 && song.bar === 7 && s.bars >= PAGES.every - 1 && free) {
      const down = 4 * Math.ceil(pos / 4 + 1e-6);
      if (down - pos <= lead) {
        push(chooser.next(song).name, now + (down - pos) / bps, down, (down - pos) / bps, view.ref);
        s.next = down + 4 * PAGES.stay;
      }
    }
  }

  /** The pages that leave the shelves on the next beat, as many as the build has come to by then. */
  function release(act) {
    const now = song.now; const pos = song.pos; const bps = song.bps; const build = song.build;
    const beat = Math.floor(pos + 0.2);
    if (beat <= s.beat) return;
    s.beat = beat;
    const to = Math.min(N, Math.round(50 + (N - 50) * clamp(build * 1.4) ** 0.8));
    const at = now + (beat - pos) / bps;
    for (let i = act.n; i < to; i++) {
      act.starts[i] = at + (0.55 * (i - act.n)) / Math.max(1, to - act.n) / bps;
      act.zs[i] = view.ref;
    }
    if (to > act.n) { s.rowAt = at; s.row = Math.min(8, Math.floor((to / N) * 9)); }
    act.n = Math.max(act.n, to);
  }

  self.step = (Q, v) => {
    song = Q;
    view = v;
    if (Q.run !== s.run) { self.reset(); s.run = Q.run; }
    const f = mod(Q.pos, 1);
    self.pulse = (Math.exp(-f * 5) + smooth((f - 0.72) / 0.28) * 0.9) * (1 - Q.breath);
    if (!Q.held) {
      const dt = s.last === null ? 0 : clamp(Q.now - s.last, 0, 0.1);
      s.last = Q.now;
      if (dt > 0) s.speed += ((v.ref - (s.ref ?? v.ref)) / dt - s.speed) * (1 - Math.exp(-dt / 0.3));
      s.ref = v.ref;
      s.spin += dt * (0.5 + 3.4 * Q.build * Q.build) * (0.75 + 0.6 * self.pulse) * (1 - Q.breath);
      s.flow += dt * (1 - 0.96 * Q.breath);
      flow = s.flow;
      self.spin = s.spin;
      self.build = Q.build;
      const at = ring.head * 4;
      log[at] = Q.now; log[at + 1] = s.spin; log[at + 2] = Q.build; log[at + 3] = flow;
      ring.head = (ring.head + 1) % LOG;
      ring.size = Math.min(LOG, ring.size + 1);
      if (Q.drop.on && actAt(begun - 1).kind === 'spiral') self.build = s.top; else s.top = Q.build;
      plan();
    } else {
      for (let k = 0; k < ring.size; k++) {
        const at = ((ring.head - 1 - k + LOG) % LOG) * 4;
        self.spin = log[at + 1]; self.build = log[at + 2]; flow = log[at + 3];
        if (log[at] <= Q.now) break;
      }
    }
    const { a, b, c } = self;
    const hz = v.hero[2];
    for (let i = 0; i < N; i++) {
      place(i);
      // clear of the line from the camera to the centre piece, and of the camera
      let x = A[0]; let y = A[1]; let z = A[2];
      const on = clamp((z - v.cam[2]) / (hz - v.cam[2] || -1), -0.2, 1);
      if (on > 0.02 && on < 1) {
        const dx = x - mix(v.cam[0], v.hero[0], on); const dy = y - mix(v.cam[1], v.hero[1], on);
        const r = long(dx, dy) + 1e-3; const least = 1.1 + 2 * on;
        if (r < least) { const push1 = (least - r) * 0.85 * smooth((1 - on) * 8); x += (dx / r) * push1; y += (dy / r) * push1; }
      }
      const beside = PAGES.room * smooth(1.6 - Math.abs(z - v.cam[2]) / (PAGES.room * 1.25));
      if (beside > 0) {
        const dx = x - v.cam[0]; const dy = y - v.cam[1] + 1e-3;
        const r = long(dx, dy);
        if (r < beside) { x = v.cam[0] + (dx / r) * beside; y = v.cam[1] + (dy / r) * beside; }
      }
      const low = v.low ?? -99;
      if (y < low + 0.7) {
        // it comes down on the water, lies flat and rocks on it
        const flat = smooth((low + 0.7 - y) / 0.7);
        const w = h(i, 9) * TAU + flow * 0.12 * (h(i, 10) - 0.5);
        q1[0] = 0; q1[1] = Math.sin(w / 2); q1[2] = 0; q1[3] = Math.cos(w / 2);
        blend4(A, q1, flat);
        A[8] *= 1 - 0.8 * flat;
        y = Math.max(y, low + 0.04 * Math.sin(flow * 1.3 + i));
      }
      const at = i * 4;
      a[at] = x; a[at + 1] = y; a[at + 2] = z; a[at + 3] = A[7];
      b[at] = A[3]; b[at + 1] = A[4]; b[at + 2] = A[5]; b[at + 3] = A[6];
      let shiver = 0;
      for (let k = 0; k < 4; k++) { const e = Q.hats[k]; if (e.n >= 0 && e.age >= 0 && (e.n + i) % 3 === 0) shiver += Q.strength(e) * Math.exp(-e.age / 0.09); }
      c[at] = A[8]; c[at + 1] = (0.07 + 0.2 * Math.min(1, shiver)) * (1 - Q.breath); c[at + 2] = A[9]; c[at + 3] = A[10];
    }
    const act = actAt(begun - 1);
    self.act = act;
    self.out = act.kind === 'spiral' ? act.n : isFigure(act.kind) || act.kind === 'burst' ? N : PAGES.loose;
    self.row = s.row ?? 0;
    self.rowAge = act.kind === 'spiral' && s.rowAt !== undefined ? Math.max(0, Q.now - s.rowAt) : 99;
    return self;
  };
  /** For the checks: the acts still kept, oldest first. */
  self.acts = () => Array.from({ length: Math.min(begun, ACTS) }, (_, k) => actAt(Math.max(0, begun - ACTS) + k));
  self.reset();
  return self;
}
