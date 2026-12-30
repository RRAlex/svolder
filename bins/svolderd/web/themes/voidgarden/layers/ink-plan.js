/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The plan of the `ink` transition (vj/state.js WARPS): where and when its drops land, what they do at each moment, and when
// the conductor may take it. Drops of ink land in the old scene on the beat, sink and roll up; on the beat the world changes
// their hearts open onto the new scene, one after the other; then the view goes in through the first heart and the ink flows
// out past the edges of the picture. The passes that draw it are in tsl/ink.js, its life on the page in layers/ink.js.
//
//   INK                         the numbers. Lengths are in beats, places in shares of the picture, sizes in picture heights
//   beatOf(barS, slow)          the seconds of one beat of the ink for a bar of `barS` seconds (`slow`: Calm's stretch)
//   dropsOf(seed, lead)         the drops of one ink, `lead` beats before the change: `[{ beat, x, y, size, spin, hue, late,
//                               jx, jy }]`, the first one the eye the view goes in through; `late` beats after the change it opens
//   createDrive()               `{ ink, push, shape, lamp, wash, erode, over, eye }`: what the passes are told, flat arrays of
//                               `SLOTS` times four; `drive(out, drops, beat, change, strength)` writes the moment `beat` into it
//   flushOf(from, to)           how many times over the wash carries a point away from the eye between two beats after the change
//   inkColours(old, next)       `[a, b]`: the colour of the old scene's ink and of the new one's, from the two sets of hexes
//   inkMoment(W, t, opened, seed)
//                               a still's moment of an ink, written into the warp slot `W`; whether its hearts are open
//   inkFits(kind, seed)         whether the world it opens onto has room for it (no city there)
//   bigNow(ctx)                 whether another big effect runs in the scene on show
//   createInkTurn({ seed })     the conductor's draw: `want(world)` (one draw a scene, `INK.share` of them), `took()` an ink began (the
//                               next `INK.apart` scenes have none, across tracks), `reset(seed)` a new track
//
// Pure: no DOM, no clock, no three.js; `drive` allocates nothing.

import { hashStr, mulberry } from '../rng.js';
import { pickCity } from './city-plan.js';
import { clamp, lerp, sst as smooth } from '../num.js';
import { linear, linearToLab } from '../palette.js';

/** The most drops of one ink. */
export const SLOTS = 4;

export const INK = Object.freeze({
  /** The share of the scenes whose change is planned as ink. Some of them have another big effect when the change comes, or lead to
   * a city, and take another way: about one change in thirteen is left. */
  share: 0.16,
  /** The scenes after an ink that have none: it is not in the common draw, which keeps a transition from coming back soon. */
  apart: 3,
  /** Beats from the first drop to the change: a bar in a groove (it ends on the phrase line), half a bar on a drop. */
  lead: Object.freeze({ long: 4, short: 2 }),
  /** Beats from the change to the end. */
  out: 6.5,
  /** The least and the most seconds of a beat. */
  beatS: Object.freeze([0.36, 0.7]),
  /** The bars of a scene after which the ink planned for its change is made ready. */
  readyBars: 6,
  /** What a drop pushes out, heights squared a second: always, on a beat, as it opens, as it lands. */
  flow: 0.01, beat: 0.055, burst: 0.15, land: 0.05,
  /** The speed a landing drop gives the water under it, heights a second squared. */
  jet: 2.2,
  /** The radius of a drop's heart, closed and just opened. */
  heart: 0.04, open: 0.075,
  /** The wash: how fast the picture flows away from the eye, in shares a beat; from how many beats after the change it rises. */
  wash: 1.25, washFrom: 2, washTo: 5.4,
  /** How far the old picture is eaten from its thin places before the wash has taken it. */
  erode: 1.6,
  /** How bright the next scene's light grows in the closed hearts. */
  charge: 0.9,
});

export const beatOf = (barS, slow = 1) => clamp(barS / 4, INK.beatS[0], INK.beatS[1]) * slow;

/** How the drops of an ink lie: anywhere, along a slanted line, or two large ones over against each other. */
const LAYOUTS = Object.freeze(['scatter', 'scatter', 'line', 'pair']);

export function dropsOf(seed, lead = INK.lead.long) {
  const r = mulberry(hashStr(`ink:${seed}`));
  const layout = LAYOUTS[Math.floor(r() * LAYOUTS.length)];
  const count = layout === 'pair' ? 2 : 3 + Math.floor(r() * 2);
  const eye = [lerp(0.36, 0.64, r()), lerp(0.34, 0.54, r())];
  const at = [eye];
  const slant = (r() - 0.5) * 0.9;
  const from = r() < 0.5 ? -1 : 1;
  while (at.length < count) {
    const i = at.length;
    if (layout === 'line') {
      const dx = from * (i === 1 ? 0.32 : i === 2 ? -0.3 : 0.5) * lerp(0.85, 1.1, r());
      at.push([clamp(eye[0] + dx, 0.08, 0.92), clamp(eye[1] + dx * slant * 1.6 + (r() - 0.5) * 0.12, 0.12, 0.86)]);
      continue;
    }
    // the place with the most room of many
    let best = null;
    let far = -1;
    for (let k = 0; k < 24; k++) {
      const c = [lerp(0.08, 0.92, r()), lerp(0.12, 0.86, r())];
      let d = Infinity;
      for (const a of at) d = Math.min(d, Math.hypot((a[0] - c[0]) * 1.78, a[1] - c[1]));
      if (d > far) {
        far = d;
        best = c;
      }
    }
    at.push(best);
  }
  // one of the later drops is in the new scene's colour, the others in the old one's
  const other = 1 + Math.floor(r() * (count - 1));
  const gap = lead / 4;
  return at.map(([x, y], i) => {
    const turn = r() * Math.PI * 2;
    return {
      beat: i * gap * (layout === 'pair' ? 2 : 1),
      x,
      y,
      size: i === 0 ? lerp(1.15, 1.35, r()) : (layout === 'pair' ? 1.25 : lerp(0.75, 1.05, r())),
      spin: (r() < 0.5 ? -1 : 1) * lerp(0.35, 0.75, r()),
      hue: i === other ? 1 : i === 0 ? 0 : 0.15 * r(),
      late: i * 0.25,
      jx: Math.cos(turn) * 0.8,
      jy: Math.sin(turn) * 0.45 + 0.5,
    };
  });
}

export const createDrive = () => ({
  // a slot's ink: how much, its colour, whether the new scene wells up, how fast the heart takes it (0: the slot is off)
  ink: new Float32Array(SLOTS * 4),
  // its place, what it pushes out and its turn
  push: new Float32Array(SLOTS * 4),
  // the radius of its heart, the light in it, and the speed it gives the water under it
  shape: new Float32Array(SLOTS * 4),
  // the lamp a drop is to the land round it: its place, how bright, its colour
  lamp: new Float32Array(SLOTS * 4),
  wash: 0,
  erode: 0,
  // 1 once the hearts are open: what flows in over the picture's edges is then the new scene
  over: 0,
  eye: new Float32Array(2),
});

/** The wash at `after` beats from the change, shares a beat. */
const washAt = (after) => INK.wash * smooth(INK.washFrom, INK.washTo, after);

export function drive(out, drops, beat, change, strength = 1) {
  const after = beat - change;
  const on = Math.exp(-(beat - Math.floor(beat)) * 4.5);
  const last = 1 - smooth(INK.out - 1.2, INK.out - 0.2, after);
  const charge = INK.charge * smooth(-1.6, 0, after) * (0.55 + 0.45 * on);
  out.ink.fill(0);
  out.push.fill(0);
  out.shape.fill(0);
  out.lamp.fill(0);
  out.wash = washAt(after);
  out.over = after >= 0 ? 1 : 0;
  out.erode = INK.erode * smooth(2.8, INK.out - 0.6, after);
  out.eye[0] = drops[0].x;
  out.eye[1] = drops[0].y;
  for (let i = 0; i < drops.length && i < SLOTS; i++) {
    const d = drops[i];
    const age = beat - d.beat;
    if (age < 0) continue;
    const open = after >= d.late;
    const land = Math.exp(-age * 3.2);
    const burst = open ? INK.burst * Math.exp(-(after - d.late) * 1.7) : 0;
    const j = i * 4;
    // the hearts wander a little, so what wells up is drawn out in threads
    out.push[j] = d.x + 0.007 * Math.sin(age * 2.1 + i);
    out.push[j + 1] = d.y + 0.012 * Math.cos(age * 1.7 + i * 2);
    out.push[j + 2] = ((INK.flow + (INK.beat * on * Math.min(1, 0.4 + age * 0.4) + INK.land * land) * strength + burst) * last) * d.size;
    out.push[j + 3] = d.spin;
    const size = Math.sqrt(d.size);
    out.shape[j] = (open ? lerp(INK.heart, INK.open, Math.exp(-Math.max(0, after - d.late) * 0.35)) : INK.heart) * size;
    out.shape[j + 1] = charge * Math.min(1, age) * (1 - smooth(0, 1.5, after - d.late));
    out.shape[j + 2] = land > 0.05 ? d.jx * land * INK.jet * strength : 0;
    out.shape[j + 3] = land > 0.05 ? d.jy * land * INK.jet * strength : 0;
    // it lights the land as it lands and on each beat, more as the next scene comes near, and goes out as its heart opens
    out.lamp[j] = out.push[j];
    out.lamp[j + 1] = out.push[j + 1];
    out.lamp[j + 2] = (0.4 * Math.min(1, age * 2) + 0.35 * on + 0.5 * charge) * (1 - smooth(0, 1.4, after - d.late)) * size;
    out.lamp[j + 3] = d.hue;
    // young ink is a veil the scene shows through; it thickens with every beat
    out.ink[j] = open ? 0 : (0.22 + 0.78 * smooth(0, 2.2, age)) * (0.8 + 0.2 * on) * 1.3;
    out.ink[j + 1] = d.hue;
    out.ink[j + 2] = open ? 1 : 0;
    out.ink[j + 3] = open ? 1 : 0.5;
  }
  return out;
}

export function flushOf(from = 0, to = INK.out) {
  let sum = 0;
  const n = 400;
  for (let i = 0; i < n; i++) sum += washAt(from + ((i + 0.5) / n) * (to - from));
  return Math.exp((sum * (to - from)) / n);
}

/** A hex colour in OKLab. */
function lab(hex) {
  const n = typeof hex === 'number' ? hex : Number.parseInt(String(hex).replace('#', ''), 16);
  const r = linear(((n >> 16) & 255) / 255);
  const g = linear(((n >> 8) & 255) / 255);
  const b = linear((n & 255) / 255);
  return linearToLab(r, g, b, []);
}
const apart = (a, b) => Math.hypot(a[1] - b[1], a[2] - b[2]) + 0.3 * Math.abs(a[0] - b[0]);

/** The old scene's ink stands out from the colour that leads that scene, the new one's from the old ink: each is one of its own
 * scene's three bright colours. */
export function inkColours(old, next) {
  const from = old.slice(0, 3);
  const to = (next ?? old).slice(0, 3);
  const lead = lab(from[0]);
  const chroma = (c) => Math.hypot(c[1], c[2]);
  let a = from[0];
  let best = -1;
  for (const hex of from) {
    const c = lab(hex);
    const score = apart(c, lead) + 0.5 * chroma(c);
    if (score > best) {
      best = score;
      a = hex;
    }
  }
  const mine = lab(a);
  let b = to[0];
  best = -1;
  for (const hex of to) {
    const c = lab(hex);
    const score = apart(c, mine) + 0.5 * chroma(c);
    if (score > best) {
      best = score;
      b = hex;
    }
  }
  return [a, b];
}

/** A still's ink: `W` (a warp slot) `t` seconds into one of the long form at 124 beats a minute, over and over with a second and a
 * half of the new scene alone between; `opened` whether the new scene is the one drawn. True when the hearts are open at `t`. */
export function inkMoment(W, t, opened, seed = 0) {
  const beat = beatOf(240 / 124);
  const dur = (INK.lead.long + INK.out) * beat;
  const at = t % (dur + 1.5);
  W.kind = at < dur ? 'ink' : null;
  W.seed = seed;
  W.k = 1;
  W.switchAt = INK.lead.long * beat;
  W.dur = dur;
  W.age = Math.min(dur, at);
  W.switched = opened && W.age >= W.switchAt;
  return W.age >= W.switchAt;
}

export const inkFits = (kind, seed) => !pickCity(seed, kind).on;

export const bigNow = (ctx) => ctx.city === true || ctx.liquid?.shown === true || ctx.melt?.lifting === true || ctx.melt?.coming === true || ctx.coverLights?.up === true || ctx.zoomFalls === true;

export function createInkTurn({ seed = 0 } = {}) {
  let rng = mulberry(hashStr(`vj-ink:${seed}`));
  let at = null;
  let is = false;
  let rest = 0;
  let rested = null; // the rest that stood when the last ink took its turn
  return {
    want(world) {
      if (world !== at) {
        at = world;
        is = rng() < INK.share && rest === 0;
        if (rest > 0) rest--;
      }
      return is;
    },
    took() { rested = rest; rest = INK.apart; },
    /** The ink was put off before it opened: its turn is as if never taken. */
    back() { rest = rested ?? rest; rested = null; },
    reset(next) {
      rng = mulberry(hashStr(`vj-ink:${next}`));
      at = null;
      is = false;
      rested = null;
    },
  };
}
