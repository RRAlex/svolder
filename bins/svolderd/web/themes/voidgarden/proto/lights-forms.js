/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the light in a drawn place (./lights.js) stands, how it moves and which of it burns. Three ideas, four forms of each; the music brings
// both the form and the way it moves, in the measures of ./mood.js and by the same rule as a place's own forms (./forms.js `fitOf`), so
// the seed only parts what fits alike. Where a thing may stand is the place's (./lights-places.js). Pure: numbers in, strokes and sheets out.
//
//   bars     row     upright, one after another between what stands beside the way
//            stair   level, each a step higher than the last, along what is level there
//            fan     rays from one middle, in an opening across the way
//            ring    pieces of the opening's own round
//   frames   nave    the outlines of the openings one behind the other
//            nest    one inside the other in a single opening, each a little deeper
//            gates   the openings at the sides
//            swing   the same hung on one side, swinging out like doors
//   panels   row     standing at both sides
//            screen  one side, folded like a screen
//            stair   each higher than the last, up one side and down the other
//            leaves  round one middle, opening and closing
//   moves    jump    from place to place on the kick, a stride of the song's own; the snare lights the place across
//            run     away from the kick along the row, the snare's comes back
//            answer  the kick on one side, the snare on the other
//            breathe out from the middle on the kick, in again on the snare
//            stack   one group more with every kick of the bar, the snare from the far end
//            cross   every second one on the kick, the others on the snare
//
// It flashes: what a hit lights is full at once and gone before the next one, and between the hits it is dark. The hits are the song's own, as they are heard (./lights-beat.js); a
// light that stands for good has them from the song's bar. A round is sixteen beats: the call, from the ninth on more with every hit, half a beat of dark, and a bar
// in which every hit lights everything. Through a build it is the build itself that says how much burns.
//
//   IDEAS, FORMS, MOVES            the names, and the music each is for
//   chooseLight(able, mood, seed, not)   `{ idea, form, move }` for a place that has room for `able` (`{ bars: ['row', ...], ... }`), none for which `not` holds; null when none is left
//   flash(since)                   how much is left of a flash so many beats after its hit
//   figureOf(mood, drums, seed)    what the song makes of the figure: `{ kicks, snares, stride, pace, many }`
//   createShow(host, asked)        the show: `{ style, sheets, level, said, turn(form, move), step(b, frame, s, pen, one, hits, build) }`; `step` gives how far the place steps back, 0 to 1, `turn` takes another
//                                  form of the same idea, `one` is the beat of the frame's bar the round begins on (left out: the song's own one), `hits` the song's hits (./lights-beat.js) and `build` how far its build has come, or null
//   shownOf(play, far, part)       how much of a thing stands there at the beat `play.b` of a light that is on for `play.beats` and may be cut short (`play.cut`, 0 to 1): 0 not yet or no
//                                  longer, 1 all of it. `far` 0 near to 1 as far as one sees, `part` 0 to 1 its place in the thing it is a piece of
//   stepsBack(play)                how much of its stepping back the place does then

import { hashStr, mulberry } from '../rng.js';
import { TURN, fitOf } from './forms.js';
import { drawTo } from './lights-open.js';
import { siteOf } from './lights-places.js';
import { moodOf } from './mood.js';
import { clamp, lerp, mod, smooth as soft } from '../num.js';

/** `few`: a form that only few places can hold, and how much it is put before the others where it can stand. */
export const FORMS = Object.freeze({
  bars: Object.freeze({
    row: { by: { dense: 0.9, loud: 0.8 } },
    stair: { by: { bright: 0.85, tempo: 0.7 } },
    fan: { by: { tune: 0.85, dense: 0.35 } },
    ring: { by: { bass: 0.8, tempo: 0.45 } },
  }),
  frames: Object.freeze({
    nave: { by: { tempo: 0.85, loud: 0.8 } },
    nest: { by: { hum: 0.8, tempo: 0.2 }, few: 0.07 },
    gates: { by: { dense: 0.85, bright: 0.65 }, few: 0.16 },
    swing: { by: { tune: 0.7, minor: 0.8 }, few: 0.22 },
  }),
  panels: Object.freeze({
    row: { by: { loud: 0.85, bass: 0.75 } },
    screen: { by: { dense: 0.7, tune: 0.25 } },
    stair: { by: { bright: 0.8, tune: 0.8 } },
    leaves: { by: { hum: 0.7, tempo: 0.2 } },
  }),
});
export const MOVES = Object.freeze({
  jump: { by: { dense: 0.65, bass: 0.75 } },
  run: { by: { tempo: 0.95, bright: 0.7 } },
  answer: { by: { dense: 0.9, bass: 0.3 } },
  breathe: { by: { hum: 0.85, dense: 0.2 } },
  stack: { by: { loud: 0.9, tempo: 0.4 } },
  cross: { by: { bright: 0.85, dense: 0.75 } },
});
/** What brings each idea: drums the bars, speed and depth the frames, long notes and tunes the panels. */
export const IDEAS = Object.freeze({
  bars: { by: { dense: 0.85, bright: 0.6 } },
  frames: { by: { bass: 0.8, tempo: 0.75 } },
  panels: { by: { tune: 0.75, hum: 0.6 } },
});

export function chooseLight(able, mood, seed, not = null) {
  const random = mulberry(hashStr(`lights:${seed}`));
  const lots = (table) => Object.fromEntries(Object.keys(table).map((name) => [name, fitOf(table[name].by, mood) + random() * TURN.alike + (table[name].few ?? 0)]));
  const ideas = lots(IDEAS);
  const forms = Object.fromEntries(Object.keys(IDEAS).map((idea) => [idea, lots(FORMS[idea])]));
  const moves = lots(MOVES);
  let top = null;
  let most = -1;
  for (const idea of Object.keys(IDEAS)) {
    for (const form of able[idea] ?? []) {
      for (const move of Object.keys(MOVES)) {
        // (the idea first, then its form, then how it moves)
        const fit = ideas[idea] * 100 + forms[idea][form] * 10 + moves[move];
        if (fit <= most || not?.({ idea, form, move })) continue;
        most = fit;
        top = { idea, form, move };
      }
    }
  }
  return top;
}

/** A round, in beats. */
export const ARC = 16;
export const [BUILD, BREATH, FULL] = [8, 11.5, 12];

/** A flash, in beats: how long it is full, and how fast it falls. */
export const FLASH = Object.freeze({ hold: 0.12, fall: 7.2 });
export const flash = (since) => (since < 0 ? 0 : since <= FLASH.hold ? 1 : Math.exp((FLASH.hold - since) * FLASH.fall));

/** How a light comes and goes, in beats: a thing grows out of its place in `grow`, the farthest begins `spread` after the nearest and the last piece of one `piece` after its first;
 * in the last `leave` beats they go back, the farthest first, each in `sink`; one that is cut short goes in `cut`. A sheet rises a little too far and settles. */
export const COME = Object.freeze({ grow: 0.9, spread: 1.3, piece: 0.5, leave: 1.7, sink: 0.9, cut: 0.5, over: 1.3 });
const rise = (x, over) => { const t = clamp(x) - 1; return 1 + (over + 1) * t * t * t + over * t * t; };

export function shownOf({ b, beats, cut = 0 }, far = 0, part = 0, over = 0) {
  const up = (b - far * COME.spread - part * COME.piece) / COME.grow;
  if (up <= 0) return 0;
  const down = (b - (beats - COME.leave) - (1 - far) * (COME.leave - COME.sink)) / COME.sink;
  return rise(up, over) * (1 - soft(down)) * (1 - soft(cut));
}
export const stepsBack = ({ b, beats, cut = 0 }) => (1 - soft((b - (beats - COME.leave)) / COME.leave)) * (1 - soft(cut));

const NO_DRUMS = Object.freeze([[1, 0, 0, 0, 1, 0, 0, 0], [0, 0, 1, 0, 0, 0, 1, 0]]);
/** What the song makes of the figure. `drums` is how likely a kick and a snare fall on each eighth of its bar (vj/rhythm.js `song.heard`), or null. */
export function figureOf(mood, drums, seed) {
  const [k0, s0] = drums ?? NO_DRUMS;
  const over = (list, by) => { const out = []; for (let i = 0; i < 8; i++) if ((list?.[i] ?? 0) >= by) out.push(i); return out; };
  let kicks = over(k0, 0.5);
  let snares = over(s0, 0.5);
  if (!kicks.length) kicks = over(NO_DRUMS[0], 0.5);
  if (!snares.length) snares = kicks.map((e) => (e + 2) % 8).filter((e, i, l) => l.indexOf(e) === i).sort((a, b) => a - b);
  const r = mulberry(hashStr(`figure:${seed}`))();
  return {
    kicks, snares,
    // how far the light jumps: near in a heavy song, far in a bright one; a run is as quick as the song
    stride: 1 + Math.round(clamp(0.75 * mood.bright + 0.25 * (1 - mood.bass) + 0.1 * (r - 0.5)) * 4),
    pace: lerp(2.2, 6.5, mood.tempo),
    many: clamp(0.65 * mood.dense + 0.35 * mood.loud),
    wide: mood.bass > 0.6 ? 2 : 1,
  };
}

/** How many beats a light that runs is on its way along its row, how much of the row a voice lights at once, and what a hit has to be to be full. */
const RUN = 0.42;
const SHARE = 0.24;

/** The state of the figure at beat `b`: what burns of `n` things in a row. */
export function createFigure(figure, move, part = SHARE, mixed = false, pattern = null) {
  const { kicks, snares, stride, wide } = figure;
  const hit = { no: 0, since: 99 };
  /** The last hit of `list` (eighths of a bar) before `f` beats of the round, its number and the beats since. */
  const last = (list, f) => {
    const bar = Math.floor(f / 4);
    for (let q = bar; q >= 0; q--) {
      for (let j = list.length - 1; j >= 0; j--) {
        const at = q * 4 + list[j] / 2;
        if (at <= f + 1e-6) { hit.no = q * list.length + j; hit.since = f - at; return hit; }
      }
    }
    hit.no = -1; hit.since = 99;
    return hit;
  };
  let pin = [null, null];
  let pinned = null;
  let led = -1; // the last round the pattern had
  const at = { f: 0, n: 0, k: -1, ks: 99, ka: 1, s: -1, ss: 99, sa: 1, full: 0, dark: 0, share: 0, cut: 1 };
  const out = [0, 0, 99];
  const say = (since, amp, voice) => {
    const on = flash(since) * amp * at.cut;
    if (on > out[0]) { out[0] = on; out[1] = voice; out[2] = since; }
  };
  return {
    at,
    /** The seat, 0 to `n` - 1, of the thing with the number `no` in the world: counted from the one that was nearest as the round began, so it keeps it as the flight goes by. */
    seat(no, n, side = 0) {
      if (pinned !== at.n) { pinned = at.n; pin = [null, null]; }
      const q = side > 0 ? 1 : 0;
      pin[q] ??= no;
      return mod(no - pin[q], n);
    },
    /** Go to the beat `b`, with the song's own hits, `{ k, ks, ka, s, ss, sa }`: the number of the last kick, the beats since and how hard it was, and the same of the snare;
     * `build` how far a build has come, or null. */
    to(b, hits = null, build = null) {
      at.n = Math.floor(b / ARC);
      at.f = b - at.n * ARC;
      const { f } = at;
      if (hits) Object.assign(at, { k: hits.k, ks: hits.ks, ka: hits.ka, s: hits.s, ss: hits.ss, sa: hits.sa });
      else {
        const k = last(kicks, f);
        at.k = k.no; at.ks = k.since;
        const s = last(snares, f);
        at.s = s.no; at.ss = s.since;
        at.ka = 1; at.sa = 1;
      }
      // (under the pattern the round neither fills up nor burns whole, nor does what is left of the one it goes in)
      if (pattern?.runs) led = at.n;
      if (led === at.n) { at.share = 0; at.full = 0; at.cut = 1; at.dark = Math.max(soft(b / 1.5), at.n > 0 ? 1 : 0) * 0.8; return at; }
      at.share = build !== null ? 0.15 + 0.85 * build : f >= BUILD && f < FULL ? (f - BUILD + 0.5) / (BREATH - BUILD) : 0;
      at.full = build !== null ? 0 : f >= FULL ? 1 : 0;
      at.cut = build === null && f >= BREATH && f < FULL ? Math.exp((BREATH - f) * 12) : 1;
      // (the place steps back once, and further in the breath before all of it burns)
      at.dark = build === null && f >= BREATH && f < FULL ? 1 : Math.max(soft(b / 1.5), at.n > 0 ? 1 : 0) * 0.8;
      return at;
    },
    /** Of `n` things the `i`-th, on the side `side` (-1, 0, 1), `t` (0 to 1) along its own row: `[how much it burns, its voice, the beats since its hit]`. */
    of(i, n, side = 0, t = i / Math.max(n - 1, 1)) {
      const { k, ks, ka, s, ss, sa, share, full } = at;
      out[0] = 0; out[1] = 0; out[2] = 99;
      if (pattern?.runs) {
        // (the place the pattern strikes: a flash, and what is left of it in clean steps)
        pattern.cell(out.cell ??= {}, i, n);
        out[0] = Math.max(out.cell.now, out.cell.lit * 0.4); out[1] = out.cell.voice; out[2] = out.cell.ago;
        return out;
      }
      // the colours go on from bar to bar, the snare's one further
      const own = mixed ? i % 2 : 0;
      const kv = Math.floor(Math.max(k, 0) / 4) + own;
      const sv = Math.floor(Math.max(s, 0) / 2) + 1 + own;
      if (full) {
        if (k >= 0) say(ks, ka, i + k);
        if (s >= 0) say(ss, sa, i + s + 1);
        return out;
      }
      // (what the round or the build adds: from the near end more and more burns with every hit)
      if ((i + 1) / n <= share + 1e-6) { if (k >= 0) say(ks, ka, kv + (i % 2) * 2); if (s >= 0) say(ss, sa, sv + (i % 2)); if (out[0] > 0) return out; }
      if (share >= 1) return out;
      const many = Math.max(wide, Math.ceil(n * part));
      if (move === 'jump') {
        if (k >= 0 && mod(i - mod(k * stride, n), n) < many) say(ks, ka, kv);
        if (s >= 0 && mod(n - 1 - i - mod(s * stride, n), n) < many) say(ss, sa, sv);
      } else if (move === 'run') {
        const q = i / n;
        if (k >= 0) say(ks - (k % 2 ? 1 - q - 1 / n : q) * RUN, ka, kv);
        if (s >= 0) say(ss - (k % 2 ? q : 1 - q - 1 / n) * RUN, sa, sv);
      } else if (move === 'answer') {
        const left = side ? side < 0 : t < 0.5;
        if (left && k >= 0) say(ks, ka, kv);
        if (!left && s >= 0) say(ss, sa, sv);
      } else if (move === 'breathe') {
        const off = Math.abs(t - 0.5) * 2;
        const near = 1 / Math.max(n - 1, 1);
        if (k >= 0) say(ks - Math.max(off - near, 0) * RUN, ka, kv);
        if (s >= 0) say(ss - Math.max(1 - off - near, 0) * RUN, sa, sv);
      } else if (move === 'stack') {
        if (k >= 0 && i < Math.max(1, Math.ceil(n * (0.25 + 0.2 * mod(k, 4))))) say(ks, ka, kv + (mod(k, 4) === Math.floor(i / Math.max(n * 0.25, 1)) ? 2 : 0));
        if (s >= 0 && n - 1 - i < many) say(ss, sa, sv);
      } else {
        if (k >= 0 && mod(i, 2) === 0) say(ks, ka, kv);
        if (s >= 0 && mod(i, 2) === 1) say(ss, sa, sv);
      }
      return out;
    },
  };
}

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const between = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Points of an opening's outline. An opening is `{ c, u, w, h, top, base, point }`: its foot's middle, the level unit vector across it, half its width, the height its sides are
 * straight to, and what it ends in: 'round', 'pointed' (`point`: the radius of its arcs over the half width), 'flat', 'circle' or 'oval' (then `c` is its middle and `h` half its
 * height); `squash` flattens the arcs, `curve(t, k)` stands in for it all. `t` from 0 to 1 runs from the left foot over the top to the right one, or once round. `k` is its size. */
export function outlineAt(o, t, k = 1) {
  if (o.curve) return o.curve(t, k);
  const up = o.up ?? [0, 1, 0];
  let x;
  let y;
  if (o.top === 'circle' || o.top === 'oval') {
    const a = Math.PI * 2 * t - Math.PI / 2 + (o.turn ?? 0);
    const e = o.top === 'oval' ? 2 / (o.power ?? 2) : 1;
    const p = (v) => Math.sign(v) * Math.abs(v) ** e;
    x = p(Math.cos(a)) * o.w;
    y = p(Math.sin(a)) * o.h;
    return add(add(o.c, o.u, x * k), up, y * k);
  }
  if (o.top === 'flat') {
    const whole = 2 * o.h + 2 * o.w;
    const l = t * whole;
    if (l < o.h) { x = -o.w; y = l; } else if (l < o.h + 2 * o.w) { x = l - o.h - o.w; y = o.h; } else { x = o.w; y = whole - l; }
  } else {
    // straight sides, then two arcs that meet at the top
    const rho = o.w * (o.top === 'pointed' ? o.point ?? 1.3 : 1.0001);
    const top = Math.acos(clamp((rho - o.w) / rho, -1, 1));
    const whole = o.h + rho * top;
    const s = t < 0.5 ? -1 : 1;
    const l = (1 - Math.abs(t * 2 - 1)) * whole;
    const arc = Math.max(l - o.h, 0) / rho;
    x = s * (l < o.h ? o.w : o.w - rho + Math.cos(arc) * rho);
    y = l < o.h ? l : o.h + Math.sin(arc) * rho * (o.squash ?? 1);
  }
  return add(add(o.c, o.u, x * k), up, y * k);
}
/** The middle an opening's rays come from. */
export const hubOf = (o) => (o.top === 'circle' || o.top === 'oval' ? o.c : add(o.c, o.up ?? [0, 1, 0], o.top === 'flat' ? o.h * 0.5 : o.h));

/** A bow through the curve `at` between `t0` and `t1`: its ends and its middle's way off the straight line. */
const bowOf = (at, t0, t1) => {
  const a = at(t0);
  const b = at(t1);
  const m = at((t0 + t1) / 2);
  return [a, b, [m[0] - (a[0] + b[0]) / 2, m[1] - (a[1] + b[1]) / 2, m[2] - (a[2] + b[2]) / 2]];
};
/** The pieces an outline is drawn in: where its straight parts end, so that no corner is cut. */
const cutsOf = (o) => {
  if (o.curve) return Array.from({ length: o.cuts + 1 }, (_, i) => i / o.cuts);
  if (o.top === 'circle' || o.top === 'oval') return Array.from({ length: 13 }, (_, i) => i / 12);
  if (o.top === 'flat') { const w = 2 * o.h + 2 * o.w; return [0, o.h / w, (o.h + 2 * o.w) / w, 1]; }
  const rho = o.w * (o.top === 'pointed' ? o.point ?? 1.3 : 1.0001);
  const top = Math.acos(clamp((rho - o.w) / rho, -1, 1));
  const foot = (o.h / (o.h + rho * top)) / 2;
  const out = foot > 0.01 ? [0] : [];
  for (let i = 0; i <= 3; i++) out.push(foot + ((0.5 - foot) * i) / 3);
  for (let i = 1; i <= 3; i++) out.push(0.5 + ((0.5 - foot) * i) / 3);
  if (foot > 0.01) out.push(1);
  return out;
};

/** What burns of a thing the place shows `k` of (it comes out of the haze), as `pen` takes it. */
const seen = (o, more) => ({ rest: (o.k ?? 1) * (o.rest ?? 1), dim: o.k ?? 1, part: o.part ?? 0, span: o.span ?? 1, ...more });

/** The form draws `n` of what `get` gives, `each` of them at one place: things come out of the haze inside of where the last of them can stand, so that the next one is there
 * before it is seen (`slack`: how far behind the eye the first may be). */
const upto = (n, get, each = 1, slack = 4) => {
  drawTo(Infinity);
  const at = [];
  for (let i = 0; i <= n; i += each) { const o = [get(i)].flat()[0]; at.push(o ? (o.a ?? o.c ?? outlineAt(o, 0.5, 1))[2] : null); }
  const known = at.flatMap((z, i) => (z === null ? [] : [[i, z]]));
  if (known.length < 2) return;
  const [[i, p], [j, q]] = [known[0], known[known.length - 1]];
  const step = Math.abs(p - q) / (j - i);
  // (the last one may be missing here and there: the count is the form's own, less where the place has fewer)
  const rows = Math.min(Math.floor(n / each), at.length > j + 2 ? j + 1 : Infinity);
  if (step > 3) drawTo(Math.max(rows * step - slack, step * 0.6));
};
/** `n`, as whole places of `each`. */
const whole = (n, each = 1) => Math.ceil(n / each) * each;

const DRAW = {
  bars: {
    row({ site, fig, pen, many, style }) {
      const half = Math.round(lerp(4, 8, many) * (style.crowd ?? 1));
      upto(half, (k) => site.post(k, 1));
      for (let k = 0; k < half; k++) {
        for (const side of [-1, 1]) {
          const p = site.post(k, side);
          if (!p) continue;
          const [on, voice, since] = fig.of(fig.seat(p.no ?? k, half, side) * 2 + (side > 0 ? 1 : 0), half * 2, side);
          pen.stroke(p.a, p.b, p.bow, p.r ?? style.r, on, voice, seen(p, { since, group: (k > 1 ? 2 : 0) + (side > 0 ? 1 : 0), own: p.own }));
        }
      }
    },
    stair({ site, fig, pen, many, style }) {
      const n = whole(Math.round(lerp(7, 14, many)), site.level.each);
      upto(n, (i) => site.level(i, 0, n), site.level.each, site.slack);
      for (let i = 0; i < n; i++) {
        const list = site.level(i, 0, n);
        const [on, voice, since] = fig.of(list[0]?.no === undefined ? i : fig.seat(list[0].no, n), n, 0);
        list.forEach((p, q) => pen.stroke(p.a, p.b, p.bow, p.r ?? style.r, on, voice, seen(p, { since, group: (i >= n / 2 ? 2 : 0) + (q * 2 < list.length ? 0 : 1), own: p.own })));
      }
    },
    fan({ site, fig, pen, many, style }) {
      const rays = 2 * Math.round(lerp(3, 6, many)) + 1;
      const feet = style.bursts ? 6 : 4;
      upto(feet, site.open, site.each);
      for (let j = 0; j < feet; j++) {
        const o = site.open(j);
        if (!o) continue;
        const hub = hubOf(o);
        // (one that bursts burns whole, its colours side by side, one foot after another; the far ones throw their light together)
        const burst = style.bursts ? [...fig.of(fig.seat(o.no ?? j, feet), feet, (o.no ?? j) % 2 ? 1 : -1)] : null;
        const round = o.top === 'circle' || o.top === 'oval';
        for (let i = 0; i < rays; i++) {
          const t = round ? i / rays : lerp(0.12, 0.88, i / (rays - 1));
          const to = outlineAt(o, t, 0.97);
          const q = (o.no ?? j) % 2 ? rays - 1 - i : i;
          const [on, voice, since] = burst ? [burst[0], burst[1] + Math.floor((q * 3) / rays), burst[2] - Math.abs((i / (rays - 1)) * 2 - 1) * 0.06] : fig.of(q, rays, 0, round ? i / rays : undefined);
          const from = o.near ?? (i % 2 ? 0.34 : 0.24);
          const a = between(hub, to, from);
          const b = between(hub, to, o.bend ? 0.75 + 0.25 * Math.cos(i * 2.3) : 0.985);
          pen.stroke(a, b, o.bend ? [0, o.bend * Math.hypot(b[0] - a[0], b[2] - a[2]), 0] : null, o.r ?? style.r, on, voice, seen(o, { since: Math.max(since, 0), group: Math.min(j, 3), own: i * 0.31 + j * 0.13 }));
        }
      }
    },
    ring({ site, fig, pen, many, style }) {
      const parts = 2 * Math.round(lerp(5, 8, many));
      upto(whole(5, site.each), site.open, site.each);
      for (let j = 0; j < whole(5, site.each); j++) {
        const o = site.open(j);
        if (!o) continue;
        const round = o.top === 'circle' || o.top === 'oval';
        const at = (t) => outlineAt(o, t, o.inner ?? 0.96);
        const no = Math.abs(o.no ?? j);
        for (let i = 0; i < parts; i++) {
          // (every other ring begins half a piece further round)
          const t0 = round ? (i + (no % 2) * 0.5) / parts : lerp(0.02, 0.98, i / parts);
          const len = (round ? 1 : 0.96) / parts;
          const [a, b, m] = bowOf(at, t0 + len * 0.12, t0 + len * 0.88);
          const [on, voice, since] = fig.of((i + no * 3) % parts, parts, 0, round ? Math.abs(((i + 0.5) / parts) * 2 - 1) : undefined);
          pen.stroke(a, b, m, o.r ?? style.r, on, voice, seen(o, { since, group: Math.min(j, 3), own: i * 0.17 + no * 0.23, part: i / parts }));
        }
      }
    },
  },
  frames: {
    nave({ site, fig, pen, style }) {
      const n = site.count ?? 6;
      upto(n, site.open);
      for (let j = 0; j < n; j++) {
        const o = site.open(j);
        if (!o) continue;
        const [on, voice, since] = fig.of(fig.seat(o.no ?? j, n), n, 0);
        frame(pen, o, o.inner ?? 0.96, o.r ?? style.r, [on, voice, since], Math.min(j, 3), (o.no ?? j) * 0.19);
      }
    },
    nest({ site, fig, pen, many, style }) {
      const n = Math.round(lerp(4, 6, many));
      upto(2, site.open, site.each, site.slack);
      for (let j = 0; j < 2; j++) {
        const o = site.open(j);
        if (!o) continue;
        for (let i = 0; i < n; i++) {
          const [on, voice, since] = fig.of(i, n, 0);
          const k = (o.inner ?? 0.96) * (1 - 0.72 * (i / n) ** 0.9);
          const deep = { ...o, c: add(o.c, o.on ?? [0, 0, -1], i * (o.deep ?? 1.3)) };
          frame(pen, deep, k, (o.r ?? style.r) * lerp(1, 0.6, i / n), [on, voice, since], j * 2 + (i > n / 2 ? 1 : 0), i * 0.27 + j);
        }
      }
    },
    gates({ site, fig, pen, many, style }) {
      atSides(site, fig, Math.round(lerp(3, 6, many)), (o, burns, group, no) => frame(pen, o, o.inner ?? 0.94, o.r ?? style.r, burns, group, no * 0.23));
    },
    swing({ site, fig, pen, many, style }) {
      // each hangs on its far post and stands open by as much as the build has gone; on the beat it gives a little
      const { f, full, ks } = fig.at;
      const open = 0.35 + 0.75 * clamp(f / 11) + 0.25 * full + 0.06 * Math.exp(-ks * 3) * Math.sin(ks * 12);
      atSides(site, fig, Math.round(lerp(3, 5, many)), (o, burns, group, no) => {
        const a = Math.min(open, Math.asin(Math.min(1, (o.room ?? Infinity) / (2 * o.w))));
        const [c, q] = [Math.cos(a), Math.sin(a)];
        const hinge = add(o.c, o.u, o.w);
        const u = [o.u[0] * c - o.into[0] * q, o.u[1] * c - o.into[1] * q, o.u[2] * c - o.into[2] * q];
        frame(pen, { ...o, u, c: add(hinge, u, -o.w) }, o.inner ?? 0.94, o.r ?? style.r, burns, group, no * 0.29);
      });
    },
  },
  panels: {
    row({ site, fig, pen, many, style }) {
      const half = whole(Math.round(lerp(3, 5, many) * (style.crowd ?? 1)), site.each);
      upto(half, (k) => site.stand(k, 1), site.each, site.slack);
      for (let k = 0; k < half; k++) {
        for (const side of [-1, 1]) {
          const p = site.stand(k, side);
          if (!p) continue;
          const [on, voice, since] = fig.of(fig.seat(p.no ?? k, half, side) * 2 + (side > 0 ? 1 : 0), half * 2, side);
          panel(pen, p, p.h, [on, voice, since], style, (k > 1 ? 2 : 0) + (side > 0 ? 1 : 0), (p.no ?? k) * 0.31);
        }
      }
    },
    screen({ site, fig, pen, many, style }) {
      const n = Math.round(lerp(6, 10, many));
      // the leaves stand on one line along the way, each turned against the last; they fold and open with the figure
      const fold = (0.62 + 0.16 * Math.sin((fig.at.f / ARC) * Math.PI * 2) + 0.08 * Math.exp(-fig.at.ks * 2.5)) * (style.join ? 0 : 1);
      const [c, q] = [Math.cos(fold), Math.sin(fold)];
      drawTo(Infinity);
      // (the next cloth is there before it is seen)
      if (style.join && site.along.step) drawTo(site.along.step * 1.8);
      for (let j = 0; j < 2; j++) {
        const w = site.along(0, j).w * (style.join ? 1.02 : 0.9);
        // (a cloth burns whole, one side after the other, and the light runs along it from the near end)
        const whole2 = style.join ? [...fig.of(fig.seat(site.along(0, j).no, 2), 2, mod(site.along(0, j).no, 2) ? 1 : -1)] : null;
        for (let i = 0; i < n; i++) {
          const p = site.along((i * 2 + 1) * w * c, j);
          const late = whole2 ? whole2[2] - (1 - (i + 0.5) / n) * 0.06 : 0;
          const [on, voice, since] = whole2 ? [late < 0 ? 0 : flash(late) * Math.min(whole2[0] / Math.max(flash(whole2[2]), 1e-4), 1), whole2[1] + Math.floor((i * 6) / n), Math.max(late, 0)] : fig.of(i, n, 0);
          const s = i % 2 ? q : -q;
          const u = [0, 1, 2].map((e) => p.u[e] * c + p.out[e] * s);
          panel(pen, { ...p, u, w }, p.h * (style.join ? 1 : 0.86 + 0.14 * Math.cos(i * 1.9)), [on, voice, since], style, j * 2 + (i * 2 < n ? 0 : 1), i * 0.37 + j * 0.11);
        }
      }
    },
    stair({ site, fig, pen, many, style }) {
      // up one side while the other goes down; each keeps its height as you come
      const half = Math.round(lerp(4, 6, many) * (style.crowd ?? 1));
      upto(half, (k) => site.stand(k, 1));
      for (let k = 0; k < half; k++) {
        for (const side of [-1, 1]) {
          const p = site.stand(k, side);
          if (!p) continue;
          const no = p.no ?? k;
          const high = 1 - Math.abs(mod(no + (side > 0 ? half : 0), half * 2) - half) / half;
          const [on, voice, since] = fig.of(fig.seat(no, half, side) * 2 + (side > 0 ? 1 : 0), half * 2, side);
          panel(pen, p, p.h * lerp(0.36, 1.15, high), [on, voice, since], style, (k > 1 ? 2 : 0) + (side > 0 ? 1 : 0), no * 0.21);
        }
      }
    },
    leaves({ site, fig, pen, many, style }) {
      const n = Math.round(lerp(6, 10, many));
      const { f, full, ks } = fig.at;
      const open = 0.25 + 0.55 * clamp(f / 11.5) + 0.2 * full + 0.05 * Math.exp(-ks * 3) * Math.sin(ks * 11);
      upto(site.leaves ?? 1, (j) => site.leaf(0, n, open, j));
      for (let j = 0; j < (site.leaves ?? 1); j++) {
        for (let i = 0; i < n; i++) {
          const [on, voice, since] = fig.of(i, n, 0, Math.abs(((i + 0.5) / n) * 2 - 1));
          const p = site.leaf(i, n, open, j);
          if (p) pen.sheet(p.c, p.x, p.y, p.t ?? style.thick, on, voice, seen(p, { since, group: Math.min(j, 1) * 2 + (i < n / 2 ? 0 : 1), own: i * 0.31 + j * 0.17, part: i / n }));
        }
      }
    },
  },
};

/** The openings at the sides, `half` of them each, those that burn together: `draw(o, burns, group, number)`. */
function atSides(site, fig, half, draw) {
  upto(half, (k) => site.bay(k, 1));
  for (let k = 0; k < half; k++) {
    for (const side of [-1, 1]) {
      const o = site.bay(k, side);
      if (!o) continue;
      draw(o, fig.of(fig.seat(o.no ?? k, half, side) * 2 + (side > 0 ? 1 : 0), half * 2, side), (k > 1 ? 2 : 0) + (side > 0 ? 1 : 0), o.no ?? k);
    }
  }
}

/** A frame: the outline of `o` at `k` of its size. */
function frame(pen, o, k, r, [on, voice, since], group, own) {
  const cuts = cutsOf(o);
  const at = (t) => outlineAt(o, t, k);
  for (let i = 0; i < cuts.length - 1; i++) { const [a, b, m] = bowOf(at, cuts[i], cuts[i + 1]); pen.stroke(a, b, m, r, on, voice, seen(o, { since, group, own: own + i * 0.07, part: cuts[i], span: cuts[i + 1] - cuts[i] })); }
  if (o.closed) pen.stroke(at(0), at(1), null, r, on, voice, seen(o, { since, group, own: own + 0.5, part: 1 }));
}
/** A panel on the foot `p.c`, `h` high. */
function panel(pen, p, h, [on, voice, since], style, group, own) {
  const up = p.up ?? [0, 1, 0];
  pen.sheet(add(p.c, up, h / 2), p.u.map((v) => v * p.w), up.map((v) => v * (h / 2)), p.t ?? style.thick, on, voice, seen(p, { since, group, own }));
}

const STYLE = Object.freeze({
  stroke: 'glass', r: 0.3, glow: 2.2, shine: 1.5, // the strokes
  sheet: 'slab', outline: 'square', thick: 0.3, wash: 0.95, tone: Object.freeze([0.3, 0.3, 0.32]), pane: Object.freeze([1.2, 1.6]),
  reach: 12, throw: 2.6, much: 14, dark: 0.55, // what they throw on the place, and how far it steps back
});

export function createShow(host, asked) {
  let site = siteOf(host);
  const able = {};
  const look = () => { for (const idea of Object.keys(FORMS)) able[idea] = Object.keys(FORMS[idea]).filter((form) => site.can(idea, form)); };
  look();
  const mood = moodOf(host.kit.song, host.seed);
  const said = { place: host.place, form: null, ...(chooseLight(able, mood, host.seed) ?? {}), able };
  if (asked?.idea) {
    if (!able[asked.idea].length) return null; // (not here: ./lights-places.js says why)
    said.idea = asked.idea;
    if (!asked.form) said.form = chooseLight({ [asked.idea]: able[asked.idea] }, mood, host.seed).form;
  }
  if (asked?.form && able[said.idea]?.includes(asked.form)) said.form = asked.form;
  if (!said.idea && !asked?.all) return null;
  if (asked?.move) said.move = asked.move;
  let here = said.idea ? site.idea(said.idea, said.form) : null;
  if (!here && !asked?.all) return null;
  const style = { ...STYLE, ...(asked?.all ?? null), ...here?.style };
  let figure = figureOf(mood, null, host.seed);
  let fig = createFigure(figure, said.move, style.part, style.mixed, host.pattern);
  let known = '';
  let draw = here ? DRAW[said.idea][said.form] : null;
  const show = {
    style, sheets: said.idea === 'panels' || Boolean(asked?.all), get level() { return here?.water ?? null; }, begin: (s) => here.begin(s), said,
    /** The drums the figure is made of, in place of the song's own (for the checks). */
    drums: null,
    /** The light of every place goes to another one: what `host` says now. */
    at() {
      site = siteOf(host);
      look();
      here = null;
      Object.assign(said, { place: host.place, idea: null, form: null });
      return able;
    },
    turn(form, move, idea = said.idea) {
      here = site.idea(idea, form);
      draw = DRAW[idea][form];
      Object.assign(said, { idea, form, move });
      if (asked?.all) { for (const key of Object.keys(style)) delete style[key]; Object.assign(style, STYLE, asked.all, here.style, { stroke: asked.all.stroke, sheet: asked.all.sheet, outline: asked.all.outline }); }
      known = '';
    },
    step(b, frame, s, pen, one = frame.rhythm?.song?.one ?? 0, hits = null, build = null) {
      const song = frame.rhythm?.song ?? null;
      const drums = show.drums ?? (song?.heard ? song.heard.map((list) => Array.from({ length: 8 }, (_, i) => list[(i + 2 * one) % 8])) : null);
      // the figure is made new only between two rounds: the eye is to know it
      const now = JSON.stringify([drums?.map((l) => l.map((v) => (v >= 0.5 ? 1 : 0))), Math.floor(b / ARC)]);
      if (now !== known && (known === '' || show.drums || b % ARC < 0.5)) {
        known = now;
        figure = figureOf(moodOf(host.kit.song, host.seed), drums, host.seed);
        fig = createFigure(figure, said.move, style.part, style.mixed, host.pattern);
        Object.assign(said, { figure });
      }
      fig.to(b, hits, build);
      here.begin(s);
      draw({ site: here, fig, pen, many: figure.many, style });
      return fig.at.dark;
    },
  };
  return show;
}
