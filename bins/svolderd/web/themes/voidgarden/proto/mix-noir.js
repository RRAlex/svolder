/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Black and white in a drawn place, and what of it keeps its colour: in each place the thing the song moves there (tsl/mix-noir.js draws it by the
// picture's depth, layers/atmo/noir.js runs it). Pure numbers.
//
//   grooves      the line the loudest voice draws from the needle on through the ridges; its colour goes on to the set's next on every fourth bar. Down in the
//                canyon the colour fills the cut like water, as high as that voice is loud
//   library      the pages and the winged books that fly
//   machine      the wheels the beat has reached: a bar runs down the hall in four steps, the first and the third in a colour of their own
//   instrument   the strings, and what each stroke lights: the kick on the left in one colour, the snare on the right in another, running off down the hall
//   whirl        one arm of the water, that turns with it down into the throat; a kick throws it wider
//   clouds       the cloud round each stroke's lightning, and the land under the holes
//
// A build lets more of it in (`grow`), the breath before a drop takes all of it out. On the drop's one every colour comes back, out from where the place
// has its middle (`flood`), and from the fifth bar on two bars of black and white and two of colour take turns.
//
//   PLACES                 the places that have it: `{ marks, hue }`: the names of the meshes that keep their colour (each begins with one of `marks`),
//                          and how much of the visit's kept colour is left in the rest
//   ROWS                   how many rows of four numbers a place hands on
//   floodAt(beats)         how far the colours are out, 0 to 1, so many beats after a drop
//   createNoirPlay(place)  `{ flood, grow, lit, v, step(dt, song, probe), reset() }`, rewritten in place: `lit` how much of the thing shows its colour,
//                          `v` the place's own rows. `probe` is the world's `{ P or kit, s, made }`

import { CUT, GAP, HEAD, LABEL_R, RC } from './grooves-forms.js';
import { createVoice } from './grooves-play.js';
import { clamp, mod, near, smooth as ease } from '../num.js';

export const PLACES = Object.freeze({
  grooves: Object.freeze({ marks: null, hue: 0 }),
  library: Object.freeze({ marks: Object.freeze(['library-pages', 'library-loose']), hue: 0.25 }),
  machine: Object.freeze({
    marks: Object.freeze(['machine-wheel', 'machine-gear', 'machine-flatwheels', 'machine-planets', 'machine-chimes', 'machine-rings', 'machine-bells', 'machine-balance', 'machine-window', 'machine-pieces', 'machine-loose', 'machine-hairspring', 'machine-orrery', 'machine-orbits', 'machine-arms', 'machine-suns']), hue: 0.1,
  }),
  instrument: Object.freeze({
    marks: Object.freeze(['instrument-wire', 'instrument-blur', 'instrument-hammers', 'instrument-cables']), hue: 0.1,
  }),
  whirl: Object.freeze({ marks: null, hue: 0 }),
  clouds: Object.freeze({ marks: null, hue: 0 }),
});
export const ROWS = 18;
export const LINE = Object.freeze({
  /** The needle's line: its knots, the way between two of them, units, and how far each side of the flight's groove it goes, ridges. */
  knots: 32, step: 2.4, side: 4,
});
/** How fast the canyon fills with the voice and how fast it runs out, e-folds a second. */
const FILL = Object.freeze({ up: 26, down: 5 });
const { abs, exp, floor, max } = Math;
/** The ridge in the flight's groove. */
const MIDDLE = floor((RC - LABEL_R) / GAP);

export const TURNS = Object.freeze({ whole: 16, turn: 8, way: 0.8, out: 1.3 });
export function floodAt(beats) {
  if (beats < 0) return 0;
  if (beats < TURNS.whole) return ease(beats / TURNS.out);
  const at = (beats - TURNS.whole) % (TURNS.turn * 2);
  return at < TURNS.turn ? 1 - ease(at / TURNS.way) : ease((at - TURNS.turn) / TURNS.way);
}

/** How much of its colour a stroke has in each build of the instrument: the lute's wood has one of its own, varnish has little. */
const STROKE = Object.freeze({ lute: 0.6, viol: 0.9, wires: 0.5 });

/** How far ahead the instrument is told where the flight's line runs, units. */
const AHEAD = Object.freeze([0, 25, 50, 100]);

function put(row, a, b = 0, c = 0, d = 0) { row[0] = a; row[1] = b; row[2] = c; row[3] = d; }
/** A line with nothing drawn yet. */
function bare(path) { for (let k = 0; k < path.length; k++) { path[k][0] = 0; path[k][1] = 0; } }
/** A stroke's light on the instrument's side `side`. */
function strike(row, h, side) {
  const lives = h && h.age >= 0 && h.age < 1.6;
  put(row, side, lives ? h.age * 105 : 0, lives ? clamp(h.amp * 1.4) * exp(-h.age * 1.9) : 0);
}

/** What each place hands on: `(v, song, probe, self, dt)`, written into the rows of `v`. */
const HANDS = {
  // [middle x, z, side, -] [the colour's number, how far past its last knot the needle is, how high the canyon is filled or 0, -] then the knots' distances from the middle, then how loud each is
  grooves(v, song, { P, s, made }, self, dt) {
    const voice = self.voice;
    const path = self.path;
    const turned = -s.z / RC + (P.play?.turned ?? 0) + HEAD;
    const step = LINE.step / RC;
    const key = floor(turned / step);
    if (self.key === null || abs(key - self.key) > LINE.knots) { self.key = key - 1; voice.reset(); bare(path); }
    while (self.key < key) {
      voice.step(made.cut, turned, song.pos);
      // (the knot that has ridden out of it is the needle's again)
      const knot = path.pop();
      knot[0] = voice.q;
      knot[1] = clamp(voice.loud * 1.3 + 0.15);
      path.unshift(knot);
      self.key += 1;
    }
    put(v[0], P.line(s.z) + P.side * RC, s.z, P.side);
    const loud = path[0][1];
    self.fill += (loud - self.fill) * near(dt, loud > self.fill ? FILL.up : FILL.down);
    const canyon = P.forms?.[s.form > 0.5 ? 1 : 0] === 'canyon';
    // (while the disc turns back for a scratch the needle stands at the last knot)
    put(v[1], mod(floor(song.bar / 4), 3), max(0, turned / step - self.key), canyon ? CUT.deep * P.deep * (0.06 + 0.62 * self.fill) : 0);
    for (let k = 0; k < LINE.knots; k++) {
      v[2 + (k >> 2)][k & 3] = LABEL_R + (MIDDLE + path[k][0] + 0.5) * GAP;
      v[10 + (k >> 2)][k & 3] = path[k][1];
    }
  },
  library(v, song, { s }) {
    put(v[0], s.ref);
  },
  // [where the bar's front is, units ahead, z, the beat's colour: the first and the third have one of their own, -] [the centre piece]
  machine(v, song, { kit, s }) {
    const at = song.pos - floor(song.pos);
    const no = mod(floor(song.pos + 1e-3), 4);
    put(v[0], 4 + 17 * (no + ease(at / 0.35)), s.z, no === 0 ? 1 : no === 2 ? 2 : 0);
    const hero = kit.m?.hero;
    if (hero) put(v[1], hero[0], hero[1], hero[2]);
    else put(v[1], s.x, s.y, s.z - 23);
  },
  // four strokes [which side, its front, units ahead, its strength, -], then where the flight's line is at 0, 25, 50 and 100 units ahead, then [z, how much of
  // its own colour a stroke puts on what it lights, -, -]
  instrument(v, song, { s, made }) {
    strike(v[0], song.kicks[0], -1); strike(v[1], song.kicks[1], -1); strike(v[2], song.snares[0], 1); strike(v[3], song.snares[1], 1);
    for (let i = 0; i < 4; i++) v[4][i] = s.path(s.z - AHEAD[i]) + s.axisX;
    const words = made?.words;
    put(v[5], s.z, STROKE[words?.[s.form > 0.5 ? 1 : 0] ?? words?.[0]] ?? 0.2);
  },
  // [middle x, z, how far its arms have turned, how wide the coloured one is] 
  whirl(v, song, { P, s, land }, self) {
    const at = land.centre(P, s, self.at);
    const way = land.frame(P, s, self.way);
    const hit = song.kicks[0];
    const push = hit && hit.age >= 0 ? hit.amp * exp(-hit.age * 4) * (1 - exp(-hit.age * 30)) : 0;
    put(v[0], at[0], at[1], way[0], clamp(0.3 + 0.28 * push));
    put(v[1], way[1], P.side, mod(floor(song.bar / 4), 3));
  },
  // four lights [x, z, strength, size], and the height the land lies under
  clouds(v, song, { P, s }) {
    const row = P.play.lights(song, s);
    for (let i = 0; i < 4; i++) put(v[i], P.line(row[i].z) + row[i].x, row[i].z, clamp(row[i].power * 2.2), row[i].size);
    put(v[4], s.x, s.z);
  },
};

export function createNoirPlay(place) {
  const self = {
    flood: 0, grow: 0, lit: 0, v: Array.from({ length: ROWS }, () => [0, 0, 0, 0]),
    // the needle's line: the step of the disc it has come to, what it follows, its knots `[how many ridges from the middle, how loud]`, how high the canyon is filled
    key: null, voice: createVoice({ middle: MIDDLE, side: LINE.side, slow: 0.05 }), path: Array.from({ length: LINE.knots }, () => [0, 0]), fill: 0,
    at: [0, 0], way: [0, 0],
  };
  self.reset = () => { Object.assign(self, { flood: 0, grow: 0, lit: 0, key: null }); self.voice.reset(); bare(self.path); };
  self.step = (dt, song, probe) => {
    const on = song.drop.on && !song.quiet && song.rest < 0.3;
    if (!song.held) {
      const to = on ? floodAt(song.pos - song.drop.pos) : 0;
      // (what a drop brings is there on its beat; what is left when it is over drains in about a second)
      self.flood = on ? to : max(0, self.flood - dt / 1.1);
      self.grow = song.drop.on ? 0.3 : song.build ** 1.5;
    }
    self.lit = (1 - song.breath) * (song.level ?? 1);
    if (probe) HANDS[place]?.(self.v, song, probe, self, dt);
    return self;
  };
  return self;
}
