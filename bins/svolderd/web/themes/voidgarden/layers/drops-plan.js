/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The wheel of drops, one player of the song's loop (../vj/pattern.js): rings of drops round the centre piece, each the
// steps of the loop for one voice. Which drops burn is the rhythm. Here is where every drop is, how large it is and how
// much light is in it; the layer (./drops.js) stands it in the scene and ../tsl/drops.js draws it.
//
// Places are told as the eye sees them: `a` from the middle outwards in half heights of the picture, `phi` round it,
// `near` from the centre piece (0) towards the eye (1). Pure: no clock and no chance, only the song's; a step makes no
// new lists.
//
//   RINGS, MOST     the rings from the inside out; how many drops there are at the most
//   fitOf(aspect)   the share of half the picture's height that its half heights are told in: all of it, and in a
//                   picture higher than it is wide half its width, so that it fits the narrower side
//   WHEEL           how it moves, opens and throws
//   createWheel()   `{ step(song, pattern, how), out, up, open, rings, lamps }`
//     step          once a frame: `song` the score, `pattern` the loop, `how` `{ dt, on, least, loud, motion }`:
//                   whether it plays, how far out the centre piece reaches, how loud it is, and the Motion level.
//                   Under 1 (Calm) nothing flashes, leaps or is thrown out. At a drop it bursts open out of nothing;
//                   one that comes in a build comes drawn in
//     out           a list a number, one entry a drop: `a`, `phi`, `near`, `size`, `back` and `side` (its tail, inwards
//                   and against the clock), `lit` (the light in it), `hot` (the flash of a strike), `tone` (which of
//                   the six colours it is), `wax`, `seen`, `own` (a number of its own)
//     up, open      how far the wheel is there, 0 to 1; how far it is open, about 0 to 1.2
//     rings         how far out each ring is (`a`), how near to the eye (`near`) and how far it has turned (`turn`)
//     lamps         four lights for the place: where each is, its colour and how bright it is (`k`)

import { PATTERN, VOICES, flash } from '../vj/pattern.js';
import { clamp, lerp, mod, smooth } from '../num.js';
import { hash2 } from '../rng.js';

const TAU = Math.PI * 2;
const [KICK, SNARE, HAT, BASS] = VOICES.map((_, v) => v);

/** One ring: `at` its place from the innermost (0) to the outermost (1), `n` its drops, `size` the largest of them,
 * `tone` its colour and `beside` that of the small ones between its steps and of half of what flies out; `voice`
 * whose steps they are (null: small ones that carry the arms of light), `steps` how many of them stand for one
 * round of the voice, `wax` how little light goes through it. */
const ring = (at, n, size, tone, beside, more = {}) => Object.freeze({
  at, n, size, tone, beside, voice: null, steps: n, wax: 0.15, ...more,
});
export const RINGS = Object.freeze([
  ring(0, 48, 0.0105, 1, 4),
  ring(0.09, 32, 0.033, 2, 0, { voice: HAT, steps: 8, wax: 0 }),
  ring(0.185, 64, 0.0115, 4, 1),
  ring(0.305, 32, 0.068, 1, 3, { voice: SNARE, steps: 16, wax: 0 }),
  ring(0.435, 72, 0.0125, 5, 2),
  ring(0.55, 32, 0.056, 3, 0, { voice: BASS, steps: 32, wax: 0.85 }),
  ring(0.67, 80, 0.0135, 2, 5),
  ring(0.825, 32, 0.108, 0, 4, { voice: KICK, steps: 16, wax: 0 }),
  ring(0.99, 88, 0.0145, 5, 1),
]);
/** How far out each ring is when they all lie close, so that none covers its neighbour. */
const CLOSE = RINGS.map((_, r) => RINGS.slice(0, r).reduce((sum, x, i) => sum + x.size + RINGS[i + 1].size, 0));
const R = RINGS.length;
const FIRST = RINGS.map((_, r) => RINGS.slice(0, r).reduce((n, x) => n + x.n, 0));
const BODIES = RINGS.reduce((n, x) => n + x.n, 0);
const LONGEST = Math.max(...RINGS.map((x) => x.n));
const FLIGHTS = 128;
const SEEDS = 180;
export const MOST = BODIES + FLIGHTS + SEEDS;
export const fitOf = (aspect) => Math.min(1, aspect > 0 ? aspect : 1);
const RING_OF = VOICES.map((_, v) => RINGS.findIndex((x) => x.voice === v));
/** The voices whose last strike lights the place. */
const LAMPED = [KICK, SNARE, BASS];

export const WHEEL = Object.freeze({
  /** How long it takes to come and to go, beats. */
  comes: 2.5,
  goes: 3,
  /** How far out the outermost ring is, half heights: closed, and as open as in a drop. Where the innermost is, in
   * radii of the centre piece (closed, its first rings lie behind it); how close the rings lie at the least, and how
   * much more room than that they have. */
  wide: Object.freeze([0.5, 1.14]),
  gap: Object.freeze([0.66, 1.1]),
  close: 0.88,
  spare: 1.12,
  /** How open it is: in a groove from its softest to its loudest (`soft` how loud those are, in shares of the
   * loudest the song has lately been), at the end of a build, while the song holds its breath, in a drop. */
  groove: Object.freeze([0.1, 0.86]),
  soft: Object.freeze([0.54, 0.9]),
  built: 0.12,
  /** How open it is at the most when it comes in a build (it draws in from there), and for how many beats a drop
   * still bursts it open out of nothing. */
  drawn: 0.3,
  burst: 1,
  held: 0.02,
  drop: 1.12,
  /** A ring turns by one of so many places a beat and is there on the beat: how long before it it sets out, beats. */
  places: 16,
  lead: 0.3,
  /** How far a strike throws its own drop out and for how long, half heights and beats. */
  leap: 0.085,
  leapFor: 1.5,
  /** How fast a ripple runs over the wheel (half heights a beat) and for how long, how wide its crest is and how
   * fast it is spent, a beat. */
  ripple: 1.5,
  rippled: 2.2,
  crest: 0.085,
  spent: 1.15,
  /** What a step keeps of its size when it is never struck, and how many beats a struck one remembers it. */
  bare: 0.66,
  keeps: 9,
  /** How much of its speed a drop wears as its tail, beats; and how long what flies out trails behind itself. */
  tail: 0.3,
  trail: 0.5,
  /** The arms: how far they wind from the kicks' ring to the middle (radians a half height), how many are there at
   * the most, how many drops a beat each sends out, and how fast those go (half heights a beat): in a quiet part,
   * in a groove, in the first beats of a drop, in a build. */
  winds: 2.6,
  arms: 7,
  sends: 1,
  flow: Object.freeze({ quiet: 0.045, groove: 0.08, drop: 0.26, build: -0.34 }),
});

const list = () => new Float32Array(MOST);

export function createWheel() {
  const out = {
    a: list(), phi: list(), near: list(), size: list(), back: list(), side: list(), lit: list(), hot: list(),
    seen: list(), wax: list(), own: list(), tone: new Uint8Array(MOST),
  };
  // the rings: how far each has turned and come out, with its speed; how many steps it is to have turned
  const rings = RINGS.map((_, r) => ({ turn: 0, turning: 0, to: 0, a: 0, da: 0, near: 0, up: 0, way: r % 2 ? 1 : -1 }));
  /** How well each step of each voice is remembered, 0 to 1. */
  const known = VOICES.map((_, v) => new Float32Array(RINGS[RING_OF[v]].steps));
  // the ring at hand: the light in each of its drops, how far it is thrown out, how fast, and its flash
  const [lit, leap, leapt, hot] = Array.from({ length: 4 }, () => new Float32Array(LONGEST));
  // the strikes whose ripples are under way: where, when, how hard
  const waves = Array.from({ length: 10 }, () => ({ x: 0, y: 0, at: -99, k: 0 }));
  const flights = Array.from({ length: FLIGHTS }, () => ({
    at: -99, life: 1, a: 0, phi: 0, near: 0, far: 0, tau: 1, swirl: 0, lift: 0, size: 0, tone: 0, k: 0, own: 0,
  }));
  const seeds = Array.from({ length: SEEDS }, () => ({
    at: -99, a: 0, da: 0, phi: 0, near: 0, size: 0, tone: 0, k: 0, own: 0, on: false,
  }));
  /** The arms of light, by the angle from where the kicks' ring stands: how much of one is there. */
  const ARC = 64;
  const arm = new Float32Array(ARC);
  const s = {
    up: 0, open: 0, opening: 0, size: 1, // how far it is there and open, and how large its drops are for it
    songs: 0, drop: 0, last: null, count: null, rate: 1, sent: null, // where in the song it is: beats, steps, seeds
    drawn: false, // it came in this build, so it is not to open before the drop
    top: 0.7, full: 0.5, kick: 9, // the loudest the song has lately been, how full it is, the beats since the last kick
    wave: 0, flight: 0, seed: 0, n: 0, // the next free place of each list, and how many there have been
  };
  /** The lights it has for the place: the last kick, the last snare, the bass and its own glow. */
  const lamps = Array.from({ length: 4 }, () => ({ a: 0, phi: 0, near: 0, tone: 0, k: 0 }));
  const self = { out, up: 0, open: 0, rings, lamps };

  RINGS.forEach((x, r) => {
    for (let k = 0; k < x.n; k++) {
      const i = FIRST[r] + k;
      out.own[i] = hash2(r * 131 + 7, k * 17 + 3);
      out.wax[i] = x.wax;
    }
  });

  /** The song has another one begin, or the count jumped: what is under way goes with it. */
  function slip(by) {
    for (const w of waves) w.at += by;
    for (const f of flights) f.at += by;
    for (const d of seeds) d.at += by;
    s.count = null;
  }

  // ---- what a strike does

  const stepOf = (v, x) => Math.min(Math.floor(x * RINGS[RING_OF[v]].steps + 1e-4), RINGS[RING_OF[v]].steps - 1);
  const angle = (r, k) => rings[r].turn + (k / RINGS[r].n) * TAU;

  function throwOne(q, r, phi, more) {
    const f = flights[s.flight];
    s.flight = (s.flight + 1) % FLIGHTS;
    s.n++;
    const { a, near } = rings[r];
    Object.assign(f, { at: q, a, phi, near, tone: RINGS[r].tone, own: hash2(s.n, 11) }, more);
  }
  function sow(q, tone, phi, k, a, near) {
    const d = seeds[s.seed];
    s.seed = (s.seed + 1) % SEEDS;
    s.n++;
    const own = hash2(s.n, 23);
    Object.assign(d, { at: q, a, da: 0, phi, near, tone, k, on: true, own, size: 0.016 + 0.014 * own });
  }

  /** The arms: every step that the loop strikes sends its drops out one behind the other, and as its ring turns on
   * below them they lie in a spiral; in a build they come in from outside. Those sent at a strike burn: the strikes
   * of several bars lie behind each other. */
  function send(song, q, p) {
    const inwards = song.part === 'build' && song.build > 0.08;
    const count = Math.floor(q * WHEEL.sends * (inwards && song.build > 0.55 ? 2 : 1) + 0.5);
    const [last, first] = [s.sent, s.sent === null];
    s.sent = count;
    if (first || count <= last || count - last > 4) return;
    const still = s.full < 0.3 && !song.drop.on;
    let n = 0;
    for (const v of still ? [KICK] : [KICK, SNARE]) {
      const r = RING_OF[v];
      const { steps } = RINGS[r];
      for (let k = 0; k < steps && n < WHEEL.arms; k++) {
        if (known[v][k] < 0.4) continue;
        const since = p.voices[v].n && stepOf(v, Math.max(p.voices[v].x[0], 0)) === k ? p.voices[v].ago[0] : 9;
        const struck = since < 0.52;
        if (still && !struck) continue;
        n++;
        // (the snares' arms lie between the kicks')
        const phi = angle(r, ((k + (v === SNARE ? 2 : 0)) * RINGS[r].n) / steps);
        // (an arm is of one colour: each beat of the bar has its own)
        const tone = (RINGS[r].tone + Math.floor((k * 4) / steps) * 2 + (v === SNARE ? 1 : 0)) % 6;
        if (inwards) sow(q, tone, phi + 0.3 * rings[r].way, struck ? 1 : 0.5, 1.95, 0.62);
        else sow(q, tone, phi, struck ? 1 : 0.45, rings[RING_OF[KICK]].a + 0.1, rings[RING_OF[KICK]].near);
      }
    }
  }

  function strike(q, v, x, amp) {
    const r = RING_OF[v];
    const all = x < 0;
    const { n, steps } = RINGS[r];
    const open = clamp(s.open, 0.2, 1.1);
    const wave = (phi, k) => {
      const w = waves[s.wave];
      s.wave = (s.wave + 1) % waves.length;
      Object.assign(w, { x: Math.cos(phi) * rings[r].a, y: Math.sin(phi) * rings[r].a, at: q, k });
    };
    if (v === HAT) {
      for (let c = 0; c < 4; c++) {
        const phi = angle(r, (all ? c * 2 : stepOf(v, x)) + c * steps);
        for (let b = -1; b < 2; b += 2) {
          const far = (0.26 + 0.07 * b) * open + 0.06;
          const swirl = 0.14 * b;
          throwOne(q, r, phi + b * 0.03, { life: 1.3, far, tau: 0.4, size: 0.0105, k: 0.8 * amp, lift: 0.08, swirl });
        }
      }
      return;
    }
    if (v === BASS) { if (!all) wave(angle(r, stepOf(v, x)), 0.45 * amp); return; }
    const places = all ? (v === KICK ? 16 : 8) : 1;
    for (let c = 0; c < places; c++) {
      const phi = angle(r, all ? (c * n) / places : (stepOf(v, x) * n) / steps);
      const way = rings[r].way;
      const k = amp * (all ? 0.85 : 1);
      // (a spray of them, one after another: the middle one is the largest and goes first and furthest)
      const fan = all ? 1 : v === KICK ? 9 : 6;
      for (let b = 0; b < fan; b++) {
        const own = hash2(s.n, 31);
        const u = fan > 1 ? clamp((b * 2) / (fan - 1) - 1 + (own - 0.5) * 0.3, -1, 1) : 0;
        const mid = 1 - Math.abs(u);
        const big = fan === 1 || b === fan >> 1;
        throwOne(q + (big ? 0 : 0.05 + 0.3 * own), r, phi + u * (v === KICK ? 0.2 : 0.15), {
          a: rings[r].a + RINGS[r].size * s.size * 0.7,
          tone: b % 2 ? RINGS[r].beside : RINGS[r].tone,
          size: big ? (v === KICK ? 0.044 : 0.028) : 0.009 + 0.014 * own,
          k: k * (0.75 + 0.25 * mid),
          life: 1.5 + 1.3 * mid,
          far: (0.3 + 0.5 * mid + 0.4 * own) * open,
          tau: 0.45 + 0.25 * mid,
          swirl: u * 0.5 + 0.12 * way,
          lift: 0.16 + 0.1 * own,
        });
      }
      if (!all || c % 4 === 0) wave(phi, k * (v === KICK ? 1 : 0.8));
    }
  }

  // ---- the frame

  /** How open the song wants it. */
  function openFor(song) {
    const groove = lerp(WHEEL.groove[0], WHEEL.groove[1], s.full);
    if (song.breath > 0.2) return WHEEL.held;
    if (s.drawn) {
      return Math.min(lerp(groove, WHEEL.built, smooth(song.build * 1.1)),
        lerp(WHEEL.drawn, WHEEL.built, smooth(song.build)));
    }
    if (song.drop.on) return lerp(WHEEL.drop, Math.max(groove, 0.88), smooth((song.drop.age * song.bps - 24) / 16));
    return song.build > 0 ? lerp(groove, WHEEL.built, smooth(song.build * 1.1)) : groove;
  }

  /** The rings step on, one after another from the middle outwards: how many steps a beat, by how the song moves.
   * Every four bars they turn about. */
  function turnOn(song, q, dt, fours) {
    const building = song.part === 'build' && song.build > 0.6;
    const rate = building ? (song.build > 0.82 ? 4 : 2) : s.full < 0.3 && !song.drop.on ? 0.5 : 1;
    const count = Math.floor((q + WHEEL.lead) * rate);
    const by = s.count !== null && rate === s.rate ? count - s.count : 0;
    s.count = count;
    s.rate = rate;
    const pitch = TAU / WHEEL.places;
    for (let r = 0; r < R; r++) {
      const g = rings[r];
      g.way = (r + fours) % 2 ? 1 : -1;
      if (by > 0 && by < 5) g.to += by * pitch * g.way * (RINGS[r].voice === null ? 0.5 : 1);
      const w = 22 - r * 1.1;
      for (let left = dt; left > 1e-5; left -= 0.008) {
        const h = Math.min(left, 0.008);
        g.turning += ((g.to - g.turn) * w * w - g.turning * w * 1.05) * h;
        g.turn += g.turning * h;
      }
    }
  }

  /** How large the drops are, the more the wider it is open. */
  const sizeOf = (open) => lerp(0.42, 1.04, clamp(open)) * (1 + 0.2 * Math.max(0, open - 1));

  function spread(song, least, dt, calm) {
    if (song.drop.on && song.drop.no !== s.drop) { // (it bursts open)
      s.drop = song.drop.no;
      s.drawn = false;
      for (let r = 0; r < R && !calm; r++) rings[r].da += 2.2 + RINGS[r].at * 2.6;
      if (!calm) s.opening += 3;
    }
    if (song.part !== 'build') s.drawn = false;
    const to = openFor(song);
    for (let left = dt; left > 1e-5; left -= 0.008) {
      const h = Math.min(left, 0.008);
      s.opening += ((to - s.open) * 42 - s.opening * 6.4) * h;
      s.open += s.opening * h;
    }
    const first = least * lerp(WHEEL.gap[0], WHEEL.gap[1], smooth(s.open / 0.5));
    // (round a large centre piece the rings are long and want large drops, as far as there is room for them)
    const wide = lerp(...WHEEL.wide, clamp(s.open / WHEEL.drop, 0, 1.2));
    const need = WHEEL.close * CLOSE[R - 1];
    const fits = Math.max(wide - first, 0.2) / (need * WHEEL.spare);
    s.size = Math.min(sizeOf(s.open) * clamp(0.55 + least, 0.78, 1.1), fits);
    const { size } = s;
    const room = Math.max(wide - first - need * size, 0);
    for (let r = 0; r < R; r++) {
      const g = rings[r];
      const { at } = RINGS[r];
      const up = smooth(s.up * 1.7 - at * 0.7);
      // (the rings nearer to the middle lead, the outer ones follow and swing further)
      const goal = (first + size * WHEEL.close * CLOSE[r] + room * at) * lerp(0.45, 1, up);
      const w = 11 - at * 4.5;
      for (let left = dt; left > 1e-5; left -= 0.008) {
        const h = Math.min(left, 0.008);
        g.da += ((goal - g.a) * w * w - g.da * w * 1.0) * h;
        g.a += g.da * h;
      }
      if (!(g.a > 0)) { g.a = goal; g.da = 0; }
      // (small ones hang as far off as the large ones they go round: seen from the side they do not slide over them)
      const off = RINGS[r].voice === null && r > 0 ? RINGS[r - 1].at + 0.01 : at;
      g.near = Math.pow(off, 1.25) * clamp(0.25 + 0.75 * s.open, 0, 1.15);
      g.up = up;
    }
  }

  const bump = (u) => (u > 0 && u < 1 ? 4 * u * (1 - u) : 0);

  /** How much of a ripple passes a place. */
  function rippled(x, y, q) {
    let crest = 0;
    for (let i = 0; i < waves.length; i++) {
      const w = waves[i];
      const ago = q - w.at;
      if (!(ago >= 0 && ago < WHEEL.rippled)) continue;
      const d = (Math.sqrt((x - w.x) ** 2 + (y - w.y) ** 2) - ago * WHEEL.ripple) / WHEEL.crest;
      if (d < 3 && d > -3) crest += Math.exp(-d * d - ago * WHEEL.spent) * w.k;
    }
    return Math.min(crest, 1.2);
  }

  /** Where the arms are: one from every step the kicks strike, as wide as a step. */
  function armsOf() {
    const { steps } = RINGS[RING_OF[KICK]];
    arm.fill(0);
    for (let k = 0; k < steps; k++) {
      const much = smooth(known[KICK][k] * 1.6);
      if (!(much > 0)) continue;
      for (let j = -5; j <= 5; j++) {
        const i = (Math.round((k / steps) * ARC) + j + ARC) % ARC;
        arm[i] = Math.max(arm[i], much * Math.exp(-((j / 2.6) ** 2)));
      }
    }
  }

  function ringsOut(song, q, p, dark, size, calm) {
    const beat = Math.max(song.bps, 0.5);
    const outer = rings[RING_OF[KICK]];
    for (let r = 0; r < R; r++) {
      const x = RINGS[r];
      const g = rings[r];
      const { n, voice, steps } = x;
      const many = n / steps;
      lit.fill(0, 0, n);
      hot.fill(0, 0, n);
      leap.fill(0, 0, n);
      leapt.fill(0, 0, n);
      let whole = 0;
      // (the small ones between the rings have their light from the steps of the voice next inside them)
      const next = voice === null ? known[RINGS[r ? r - 1 : 1].voice] : null;
      if (voice !== null) {
        const o = p.voices[voice];
        for (let j = 0; j < o.n; j++) {
          const ago = o.ago[j];
          if (o.x[j] < 0) { if (!calm) whole = Math.max(whole, flash(ago) * o.amp[j]); continue; }
          const k0 = stepOf(voice, o.x[j]);
          // (the last one struck burns on for a beat, and is an echo like the others after it)
          const light = Math.max(PATTERN.steps[j], j ? 0 : 1.15 * Math.exp(-ago * 0.9)) * o.amp[j];
          const now = calm ? 0 : Math.max(flash(ago), j ? 0 : 0.6 * Math.exp(-ago * 2)) * o.amp[j];
          const u = ago / WHEEL.leapFor;
          for (let c = 0; c < (voice === HAT ? many : 1); c++) {
            const k = voice === HAT ? k0 + c * steps : k0 * many;
            lit[k] = Math.max(lit[k], light);
            hot[k] = Math.max(hot[k], now);
            if (!calm && u < 1 && bump(u) * o.amp[j] > leap[k]) {
              leap[k] = bump(u) * o.amp[j];
              leapt[k] = (1 - 2 * u) * o.amp[j];
            }
          }
        }
      }
      // (the strike runs down the arm from the kicks' ring, and up the outer one)
      const ran = s.kick - Math.abs(outer.a - g.a) * 1.1;
      const run = ran > 0 && !calm ? Math.exp(-ran * 1.5) : 0;
      for (let k = 0; k < n; k++) {
        const i = FIRST[r] + k;
        const own = out.own[i];
        const phi = g.turn + (k / n) * TAU;
        const px = Math.cos(phi) * g.a;
        const py = Math.sin(phi) * g.a;
        const crest = rippled(px, py, q);
        const around = mod((phi - outer.turn + WHEEL.winds * (outer.a - g.a) * outer.way) / TAU, 1) * ARC;
        const i0 = Math.floor(around) % ARC;
        const armed = lerp(arm[i0], arm[(i0 + 1) % ARC], around - Math.floor(around));
        let big = 1;
        let between = false;
        let knows = 0.5;
        if (voice !== null) {
          between = many > 1 && voice !== HAT && k % many !== 0;
          knows = between ? 0 : smooth(known[voice][voice === HAT ? k % steps : Math.floor(k / many)]);
          big = between ? 0.3 : lerp(WHEEL.bare, 1, knows);
        }
        const all = between ? whole * 0.5 : whole;
        const flare = between ? 0 : hot[k];
        const light = between ? 0 : lit[k];
        const wave = voice === null ? crest : crest * 0.35;
        const beam = armed * (voice === null ? 1 : 0.45) * (0.3 + 0.9 * run) * (0.4 + 0.6 * clamp(s.open * 1.6));
        out.phi[i] = phi;
        out.a[i] = g.a + leap[k] * WHEEL.leap * size + wave * 0.012 + (own - 0.5) * x.size * 0.25;
        out.near[i] = g.near + leap[k] * 0.06;
        const grown = flare * 0.3 + all * 0.12 + (voice === null ? wave * 0.4 + armed * 0.5 : wave * 0.2);
        out.size[i] = x.size * size * big * (0.8 + own * 0.4) * (1 + grown) * Math.sqrt(g.up);
        // (at rest its tail lies along its ring and a little inwards; what moves drags it)
        const rest = out.size[i] * (voice === null ? 1.65 : 1.75 + hash2(i, 5) * 0.9);
        const spin = (g.turning / beat) * g.up;
        const leaping = leap[k] > 0 ? (leapt[k] * 4 * WHEEL.leap * size) / WHEEL.leapFor : 0;
        out.back[i] = rest * 0.42 + (leaping + g.da / beat) * g.up * WHEEL.tail * (voice === null ? 0.3 : 1);
        out.side[i] = -g.way * rest * 0.9 - spin * g.a * WHEEL.tail * 0.36 * (voice === null ? 0.4 : 1);
        const still = dark * (between ? 0.9 : voice === null ? 1 : 0.6 + 0.6 * knows);
        // (all of them at once are lit, each in its own colour, and none is white)
        const held = next ? 0.5 * smooth(next[Math.floor((k * next.length) / n)]) : 0;
        out.lit[i] = Math.max(lerp(still, 1, clamp(Math.max(flare, all * 0.55) + beam * 0.8)), light, held)
          + wave * (voice === null ? 0.8 : 0.4) * (0.35 + dark);
        out.hot[i] = Math.max(flare, all * 0.1, voice === null ? wave * 0.35 + beam * run * 0.3 : 0);
        out.seen[i] = smooth(g.up * 4);
        out.tone[i] = between ? x.beside : x.tone;
      }
    }
  }

  function flightsOut(song, q, size) {
    for (let j = 0; j < FLIGHTS; j++) {
      const f = flights[j];
      const i = BODIES + j;
      const age = q - f.at;
      if (!(age >= 0 && age < f.life)) { out.size[i] = 0; out.seen[i] = 0; continue; }
      const e = Math.exp(-age / f.tau);
      const u = age / f.life;
      out.a[i] = f.a + f.far * (1 - e);
      out.phi[i] = f.phi + f.swirl * (1 - e);
      out.near[i] = f.near + f.lift * (1 - e);
      out.size[i] = f.size * size * (1 - u * u * 0.75) * smooth(age * 14);
      // (its tail is the way it came in the last beats)
      const came = Math.min(e * (Math.exp(WHEEL.trail / f.tau) - 1), 1 - e);
      out.back[i] = out.size[i] * 1.3 + f.far * came;
      out.side[i] = -f.swirl * came * out.a[i];
      out.lit[i] = f.k * (0.45 + 0.75 * Math.exp(-age * 0.8));
      out.hot[i] = f.k * Math.exp(-age * 1.7);
      out.seen[i] = 1 - smooth((u - 0.72) / 0.28);
      out.tone[i] = f.tone;
      out.own[i] = f.own;
      out.wax[i] = 0;
    }
  }

  function seedsOut(song, q, size, dq, dt) {
    const outer = rings[RING_OF[KICK]];
    const since = song.drop.on ? song.drop.age * song.bps : 99;
    const { flow } = WHEEL;
    // (they go with the beat: most of the way in its first half)
    const beat = 0.35 + 1.9 * Math.exp(-mod(q, 1) * 4.2);
    const groove = lerp(flow.quiet, flow.groove, s.full);
    const building = song.part === 'build' && song.build > 0.08;
    const go = building ? flow.build * (0.2 + 0.8 * song.build) : Math.max(groove, flow.drop - since * 0.032);
    const reach = outer.a + lerp(0.2, 0.85, clamp(s.open));
    for (let j = 0; j < SEEDS; j++) {
      const d = seeds[j];
      const i = BODIES + FLIGHTS + j;
      if (!d.on) { out.size[i] = 0; out.seen[i] = 0; continue; }
      // (the ring carries them along, the less the further out they are)
      const carry = 0.72 * (outer.a / Math.max(d.a, outer.a)) ** 2;
      const turning = (outer.turning * carry) / Math.max(song.bps, 0.5);
      if (dq > 0 && dq < 2) {
        d.da += (go * beat - d.da) * (1 - Math.exp(-dq * 9));
        d.a += d.da * dq * (go < 0 ? 0.5 + 0.5 * d.a : 1);
        d.near = clamp(d.near + d.da * 0.3 * dq, 0, 0.92);
      }
      d.phi += outer.turning * carry * dt;
      const beyond = smooth((d.a - outer.a - 0.02) / 0.1); // (they come out of the kicks' ring, and go into it)
      const ago = Math.max(q - d.at, 0);
      if (d.a > 2.3 || (d.da < 0 && beyond <= 0) || ago > 40 || q < d.at - 1) {
        d.on = false;
        out.size[i] = 0;
        out.seen[i] = 0;
        continue;
      }
      const ends = go < 0 ? 1 : 1 - smooth((d.a - reach) / 0.35);
      if (ends <= 0) d.on = false;
      out.a[i] = d.a;
      out.phi[i] = d.phi;
      out.near[i] = d.near;
      out.size[i] = d.size * (0.55 + 0.45 * size) * (1 + 0.5 * Math.max(d.a - 1, 0)) * smooth(ago * 2.2)
        * (0.35 + 0.65 * beyond) * (0.45 + 0.55 * ends);
      out.back[i] = out.size[i] * 1.5 + d.da * 0.3;
      out.side[i] = -outer.way * out.size[i] * 1.3 - turning * d.a * 0.12;
      const run = Math.max(0, 1 - Math.abs((s.kick - (d.a - outer.a) * 1.1) * 1.6 - 0.35));
      out.lit[i] = d.k * (0.45 + 0.5 * Math.exp(-ago * 0.3)) + run * 0.25;
      out.hot[i] = d.k * d.k * 0.6 * Math.exp(-ago * 1.2) + run * 0.12;
      out.seen[i] = ends * beyond;
      out.tone[i] = d.tone;
      out.own[i] = d.own;
      out.wax[i] = 0;
    }
  }

  function light(p, dark, calm) {
    LAMPED.forEach((v, i) => {
      const l = lamps[i];
      const r = RING_OF[v]; // (where all burn at once it shines from the middle)
      const o = p.voices[v];
      const x = o.n ? o.x[0] : -1;
      l.tone = RINGS[r].tone;
      l.near = rings[r].near;
      l.a = x < 0 ? 0 : rings[r].a;
      l.phi = x < 0 ? 0 : angle(r, (stepOf(v, x) * RINGS[r].n) / RINGS[r].steps);
      const burns = calm ? 0 : flash(o.ago[0]);
      l.k = o.n ? o.amp[0] * Math.max((0.34 + 0.86 * burns) * Math.exp(-o.ago[0] * 0.5) - 0.24, 0) : 0;
    });
    // (wide open it has light enough on its rings: its glow is for the quiet)
    const k = (0.3 + dark) * (1 - smooth((s.open - 0.4) / 0.35));
    Object.assign(lamps[3], { a: 0.35, phi: -Math.PI / 2, near: 0.3, tone: RINGS[RING_OF[HAT]].tone, k });
  }

  self.leave = () => { s.up = self.up = 0; };

  self.step = (song, p, { dt, on, least, loud, motion = 1 }) => {
    const q = song.pos;
    if (song.slip) slip(song.slip);
    if (song.songs !== s.songs) { // (another song: it knows nothing of it yet)
      Object.assign(s, { songs: song.songs, last: q, top: 0.7, drop: 0, drawn: false });
      for (const w of waves) w.at = -99;
      for (const v of known) v.fill(0);
      for (const f of flights) f.at = -99;
      for (const d of seeds) d.on = false;
    }
    const calm = motion < 1;
    // (one that is not there is not stepped: what it last saw of the count is old)
    const dq = s.up > 0 ? clamp(q - (s.last ?? q), 0, 0.25) : clamp(dt * song.bps); // (a count that slips on is no leap)
    s.last = q;
    const bursts = on && !calm && song.drop.on && song.drop.age * song.bps < WHEEL.burst;
    if (s.up <= 0 && on) {
      s.drawn = song.part === 'build';
      if (!bursts) s.drop = song.drop.no;
    }
    const was = s.up;
    s.up = clamp(s.up + (on ? dq / WHEEL.comes : -Math.max(dq, dt * 0.5) / WHEEL.goes));
    if (bursts && song.drop.no !== s.drop) { // (the drop has it there at once, on its own beat)
      s.up = 1;
      if (was <= 0) { s.open = WHEEL.held; s.opening = 0; for (const g of rings) { g.a = 0.02; g.da = 0; } }
    }
    self.up = s.up;
    if (s.up <= 0) {
      Object.assign(s, { open: 0.1, opening: 0, count: null, sent: null, drawn: false });
      for (const g of rings) { g.a = 0; g.da = 0; }
      for (const d of seeds) d.on = false;
      return self;
    }
    turnOn(song, q, dt, p.said.fours);
    // how full the song is, by the loudest it has lately been; a rest and a quiet part are none of it
    s.top = Math.max(s.top * Math.exp(-dq / 400), loud, 0.5);
    const loudly = smooth((loud / s.top - WHEEL.soft[0]) / (WHEEL.soft[1] - WHEEL.soft[0]));
    const full = song.part === 'quiet' ? 0 : loudly * (1 - song.rest);
    s.full += (full - s.full) * (1 - Math.exp(-dt * 1.6));
    spread(song, least, dt, calm);
    // what the loop is, as each ring wears it
    for (let v = 0; v < VOICES.length; v++) {
      const keep = Math.exp(-dq / WHEEL.keeps);
      for (let k = 0; k < known[v].length; k++) known[v][k] *= keep;
      const o = p.voices[v];
      for (let j = 0; j < o.n; j++) {
        if (o.x[j] < 0 || o.ago[j] >= 8) continue;
        const k = stepOf(v, o.x[j]);
        const fresh = Math.min(1, o.ago[j] * 3 + known[v][k]); // (it is there in the third of a beat after the strike)
        known[v][k] = Math.max(known[v][k], Math.exp(-o.ago[j] / WHEEL.keeps) * fresh);
      }
    }
    if (on && motion >= 1) {
      for (const hit of p.struck) { const v = VOICES.indexOf(hit.type); strike(q, v, p.voices[v].x[0], hit.amp); }
      send(song, q, p);
    }
    armsOf();
    s.kick = p.voices[KICK].n ? p.voices[KICK].ago[0] : 9;
    const since = song.drop.on ? song.drop.age * song.bps : 99;
    // the light in those that are not struck
    const dim = song.breath > 0.2 ? 0.04 : lerp(0.15, 0.3, s.full) * (1 - 0.5 * smooth(song.build));
    const dark = dim + (calm ? 0 : 0.2 * Math.exp(-since / 6));
    const { size } = s;
    ringsOut(song, q, p, dark, size, calm);
    flightsOut(song, q, size);
    seedsOut(song, q, size, dq, dt);
    light(p, dark, calm);
    self.open = s.open;
    return self;
  };
  return self;
}
