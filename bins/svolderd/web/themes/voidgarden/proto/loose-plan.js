/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What flies between the bookshelves, in the library's tower and in the tunnel's book walls: open books that beat their wings, ribbons
// of ink with lit writing on them, or, as a rare guest, the loose pages (./library-pages.js). One of them at a time, and the song says
// which. ./loose.js draws the first two. Pure numbers: no three, no DOM, no clock.
//
//   a build    the ink: its ribbons wind closer and faster toward the middle
//   a drop     the books: they burst off the shelves on its one and stand in another figure on each of its first four beats, later on each
//              bar's one, the one the song calls for (./figures.js; while something else has the drop, `lent`, what is on stays on and nobody bursts)
//   a break    what was not on before it; every third break has the pages
//   a beat     the books in a song that is quick, dense and bright, the ink in one that lives on its bass and its tune; after sixteen bars
//              the other one. The seed only decides between two that fit equally well
//
//   createLoose({ seed, pages })   (`pages` false: a place without them) `{ name, k, step(dt, song, lent), reset(), a, b, count, figure, ink }`
//     `k`     how much of each is out, 0 to 1: `{ wings, ink, pages }`; the next comes when the one before is half gone
//     `a`     four numbers a book: its angle round the middle, its distance from it, how far ahead of the camera, its size (0 to 1)
//     `b`     its heading round the middle and out from it (a unit ahead goes with it), its turn about its own way, how far off the shelf it is (0 to 1)
//     `big`   how much larger the books are than usual (1; `LOOSE.big` in a drop)
//     `ink`   `{ from, to, turn, tight, run, word }`: the stretch of the ribbons that shows (0 at the camera, 1 far ahead), their angle, how
//             close they wind (0 to 1), how far the writing has run (letters), the word that is lit (0 to 3)
//   Distances are the tower's; a wider place scales them.
//   callOf(mood)            how much the song asks for the books rather than the ink, -1 to 1

import { createChooser } from './figures.js';
import { figureAt } from './score.js';
import { hashStr, mulberry } from '../rng.js';
import { clamp, lerp as mix, mod, smooth } from '../num.js';

const TAU = Math.PI * 2;
export const LOOSE = Object.freeze({
  books: 36,
  /** From how far ahead to how near a book flies, and how far from the middle; where its shelf is. */
  far: 74, near: 3, inner: 4.6, outer: 8.3, shelf: 13,
  /** Beats: how long one is out before the other takes over, how long the change takes, a drop's quick figures. */
  stay: 64, way: 3, quick: 4,
  /** Every so many breaks have the pages. */
  pages: 3,
  /** Two calls nearer than this are equal: the seed decides. */
  tie: 0.05,
  ribbons: 3,
  /** How much larger the books are in a drop. */
  big: 1.45,
});
/** The figures of a drop, and the music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  ring: { kick: 1, bass: 1 }, // a heavy, bare kick: rings behind each other
  wheels: { dense: 1, tempo: 1 }, // many hits, and quick: two wheels against each other
  stair: { climb: 1, tune: 1 }, // a clear melody that rises: a stair that turns
  star: { bright: 1, hats: 1 }, // bright and full of hats: a star with many points
});
export const FIGURES = Object.freeze(Object.keys(CALLS));

const NAMES = Object.freeze(['wings', 'ink', 'pages']);

export function callOf(mood) {
  const of = (k) => mood?.[k] ?? 0.5;
  return (of('dense') + of('tempo') + of('bright') - of('bass') - of('tune') - of('hum')) / 3;
}

/** Whole steps that end on the beat, quick and a little over the mark. */
const stepped = (pos) => {
  const n = Math.floor(pos);
  const f = pos - n;
  return n + 1 - Math.exp(-7 * f) * Math.cos(f * 9);
};

/** Where book `i` of `n` stands in a figure, `turn` its steps so far: written into `out` (angle, distance, ahead). */
export function placeIn(figure, i, n, turn, out) {
  const u = i / n;
  if (figure === 'ring') { // one behind the other in three rings
    const r = i % 3;
    out[0] = u * TAU + turn * (TAU / 24); out[1] = 7.8 - r * 0.7; out[2] = 17 + r * 11;
  } else if (figure === 'wheels') { // two that turn against each other
    const w = i % 2;
    out[0] = u * TAU + (w ? -1 : 1) * turn * (TAU / 18); out[1] = w ? 8.2 : 5.1; out[2] = w ? 24 : 19;
  } else if (figure === 'stair') {
    out[0] = u * TAU * 3 + turn * (TAU / 12); out[1] = 6.8; out[2] = 10 + u * 44;
  } else { // a star of five
    const a = u * TAU;
    out[0] = a - turn * (TAU / 20); out[1] = 4.9 + 3.5 * Math.abs(Math.cos(a * 2.5)); out[2] = 21;
  }
  return out;
}

export function createLoose({ seed = 0, count = LOOSE.books, pages = true } = {}) {
  const N = count;
  const H = 8;
  const random = mulberry(hashStr(`loose:${seed}`));
  const h = Float32Array.from({ length: N * H }, random);
  const taste = random() < 0.5 ? 1 : -1;
  const chooser = createChooser({ name: 'books', seed, calls: CALLS });
  const self = {
    name: null, k: { wings: 0, ink: 0, pages: 0 }, count: N, figure: null, a: new Float32Array(N * 4), b: new Float32Array(N * 4),
    big: 1, ink: { from: 0, to: 0, turn: 0, tight: 0, run: 0, word: 0 },
  };
  const book = { a: new Float64Array(N), r: new Float64Array(N), d: new Float64Array(N), va: new Float64Array(N), vr: new Float64Array(N), vd: new Float64Array(N), flip: new Float64Array(N).fill(1) };
  const at = [0, 0, 0];
  let part = null;
  let since = 0;
  let breaks = 0;
  let clock = 0;
  let snares = 0;
  let last = -1; // the number of the last snare
  let run = NaN;

  const take = (name, pos) => {
    if (name !== self.name) since = pos;
    self.name = name;
  };
  const wanted = (song) => {
    const call = callOf(song.mood);
    return (Math.abs(call) < LOOSE.tie ? taste : call) > 0 ? 'wings' : 'ink';
  };
  const other = (name) => (name === 'wings' ? 'ink' : 'wings');

  const choose = (song, lent) => {
    const { pos } = song;
    const now = song.part;
    if (pos < since) since = pos;
    if (self.name === null) take(now === 'build' ? 'ink' : now === 'drop' && !lent ? 'wings' : wanted(song), pos);
    else if (now !== part) {
      if (now === 'build') take('ink', pos);
      else if (now === 'drop') { if (!lent) take('wings', pos); }
      else if (now === 'break') { breaks += 1; take(pages && breaks % LOOSE.pages === 0 ? 'pages' : other(self.name), pos); }
      else if (part === 'break' || self.name === 'pages') take(wanted(song), pos);
    } else if ((now === 'groove' || now === 'quiet') && pos - since >= LOOSE.stay && Math.floor(pos) % 4 === 0) take(self.name === 'pages' ? wanted(song) : other(self.name), pos);
    part = now;
  };

  /** Book `i` in the flock: its own way toward the camera and past it. */
  const roam = (i, out) => {
    const go = (h[i * H] + clock * (0.014 + 0.018 * h[i * H + 1])) % 1;
    const way = h[i * H + 2] < 0.5 ? -1 : 1;
    out[0] = h[i * H + 3] * TAU + clock * (0.1 + 0.16 * h[i * H + 4]) * way;
    out[1] = mix(LOOSE.inner, LOOSE.outer, h[i * H + 5]);
    out[2] = mix(LOOSE.far, LOOSE.near, go);
    return out;
  };
  const near = (a, to) => to + TAU * Math.round((a - to) / TAU); // the turn of `to` next to `a`

  const fly = (dt, song, still) => {
    const drop = song.drop ?? null;
    const beat = drop?.on && self.name === 'wings' && part === 'drop' ? song.pos - drop.pos : -1;
    self.figure = beat < 0 ? null : chooser.of(song, drop.no, beat < LOOSE.quick ? 1 + Math.floor(beat) : LOOSE.quick + Math.max(1, figureAt(song, beat).n)).name;
    const turn = stepped(song.pos ?? 0);
    const snare = song.snares?.[0];
    if (snare && snare.age >= 0 && snare.n !== last) {
      if (last >= 0 && !still) { snares += 1; for (let i = snares % 3; i < N; i += 3) if (book.flip[i] >= 1) book.flip[i] = 0; }
      last = snare.n;
    }
    const each = Math.max(1, Math.ceil(dt * 120));
    const s = dt / each;
    for (let i = 0; i < N; i++) {
      if (self.figure) placeIn(self.figure, i, N, turn, at); else roam(i, at);
      const late = h[i * H + 6];
      const off = smooth(self.k.wings * 1.6 - 0.6 * late); // off the shelf, one after another
      const aim = near(book.a[i], at[0]);
      const r = mix(LOOSE.shelf, at[1], off);
      if (still || (Math.abs(at[2] - book.d[i]) > 45 && self.a[i * 4 + 3] < 0.1)) { // (a new one far ahead, never a flight back through the others)
        book.a[i] = at[0]; book.r[i] = r; book.d[i] = at[2]; book.va[i] = 0; book.vr[i] = 0; book.vd[i] = 0;
      } else {
        const stiff = (self.figure ? 190 : 24) * (1 - 0.45 * late);
        const damp = 2 * Math.sqrt(stiff) * 0.72;
        for (let k = 0; k < each; k++) {
          book.va[i] += ((aim - book.a[i]) * stiff - book.va[i] * damp) * s;
          book.vr[i] += ((r - book.r[i]) * stiff - book.vr[i] * damp) * s;
          book.vd[i] += ((at[2] - book.d[i]) * stiff - book.vd[i] * damp) * s;
          book.a[i] += book.va[i] * s; book.r[i] += book.vr[i] * s; book.d[i] += book.vd[i] * s;
        }
      }
      book.flip[i] = Math.min(1, book.flip[i] + dt * (song.bps || 2) * 0.8);
      const d = book.d[i];
      const o = i * 4;
      self.a[o] = book.a[i]; self.a[o + 1] = book.r[i]; self.a[o + 2] = d;
      self.a[o + 3] = off * smooth((LOOSE.far - d) / 8) * smooth((d - LOOSE.near) / 4);
      self.b[o] = clamp(book.va[i] * book.r[i] * 0.16 + (h[i * H + 2] < 0.5 ? -0.5 : 0.5), -1.5, 1.5);
      self.b[o + 1] = clamp(book.vr[i] * 0.12, -1, 1);
      self.b[o + 2] = smooth(book.flip[i]) * TAU;
      self.b[o + 3] = off;
    }
  };

  self.reset = () => {
    self.name = null;
    chooser.reset();
    Object.assign(self.k, { wings: 0, ink: 0, pages: 0 });
    self.big = 1;
    Object.assign(self.ink, { from: 0, to: 0, turn: 0, tight: 0, run: 0, word: 0 });
    book.flip.fill(1);
    part = null; since = 0; breaks = 0; clock = 0; snares = 0; last = -1; run = NaN;
  };
  self.step = (dt, song, lent = false) => {
    const first = self.name === null;
    if (song.run !== run) { run = song.run; chooser.reset(); since = Math.min(since, song.pos ?? 0); last = -1; }
    const still = first || song.quiet === true;
    if (first || !song.quiet) choose(song, lent);
    const t = song.quiet ? 0 : Math.max(0, dt);
    const beats = t * (song.beat > 0.3 && song.bps ? song.bps : 1.6);
    const change = (beats / LOOSE.way) * (part === 'drop' ? 3 : 1);
    if (first) self.k[self.name] = 1;
    let least = 1;
    for (const name of NAMES) if (name !== self.name) { self.k[name] = Math.max(0, self.k[name] - change); least = Math.min(least, 1 - self.k[name]); }
    if (least >= 0.5) self.k[self.name] = Math.min(1, self.k[self.name] + change);
    const loud = song.mood?.loud ?? 0.5;
    const calm = 1 - 0.6 * (song.rest ?? 0);
    clock += t * (0.7 + 0.9 * loud) * calm;
    fly(t, song, still);
    // the books are larger in a drop of their own
    const wide = part === 'drop' && !lent ? LOOSE.big : 1;
    self.big += (wide - self.big) * (1 - Math.exp(-t * (wide > self.big ? 7 : 1.5)));
    // the ink: it comes from far ahead and leaves past the camera
    const I = self.ink;
    const build = part === 'build' ? song.build ?? 0 : 0;
    const k = smooth(self.k.ink);
    I.from = self.name === 'ink' ? 1 - k : 0;
    I.to = self.name === 'ink' ? 1 : k;
    I.tight += (build - I.tight) * (1 - Math.exp(-t * 3));
    I.turn = (I.turn + t * (0.14 + 0.2 * loud + 1.5 * build * build) * calm) % TAU;
    I.run = song.beat > 0.3 ? stepped(song.pos) * 2 : I.run + t * 1.5;
    I.word = mod(Math.floor(song.pos ?? 0), 4);
    return self;
  };
  return self;
}
