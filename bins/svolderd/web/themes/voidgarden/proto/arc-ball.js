/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ball of mirrors that plays the song (../layers/arc.js; ./arc-build.js says where it hangs, ./arc-ball-draw.js draws it). Its mirrors are a step sequencer:
// a voice of the song's loop has some rows of them, a sixteenth some columns, twice round the ball, so that the side one sees shows a whole bar. What is struck
// lights up white, goes over into its voice's colour and stays alight a little. While the song rises one band of rows after another lifts off and goes round the
// ball, farther out the higher it rises; a drop draws all of them back in one beat, and the whole ball flashes; in a break they drift. Pure: no clock, no chance.
//
//   BALL                the rows, the bands, and how they fly
//   rowsOf()            `[{ up, many, shift, band }]` for each row from the bottom: its angle over the equator, how many mirrors it has, how far round the first of
//                       them lies (a share of the round) and which of the bands it belongs to (-1: it never leaves)
//   stepOf(round)       which sixteenth a mirror plays that lies so far round (0 to 1)
//   SIGNS               the form of a strike: for each voice how much of its light each mirror of its step has, row by row from below, by which the voices are told apart
//   createBallPlay()    `{ step(o), reset(), at, amp, level, hot, lift, turned, out, bang, head, flash, rise, loose }`
//     step(o)           once a picture: `pos` the beat, `voices` the strikes of the four voices (`{ n, ago, amp }`, beats since, newest first), `bass` how loud the bass is heard, 0 to 1,
//                       `build` how far a build is, 0 to 1 (null: none goes on), `rest` how deep a break is, `drop` `{ no, ago }` the last drop's number and the beats since, `age` and
//                       `left` the beats since it came and since it goes (null: it stays), `calm` 1 or less, `near` how near the eye is to it, 0 to 1
//     level, hot        for each sixteenth and voice how alight it is and how much of it is white still
//     lift[b]           how far the band `b` is off, 0 to 1; `turned[b]` how far round it has gone (a radian), `out[b]` how far out, in radii of the ball, `bang[b]` the
//                       light of its landing
//     head              which sixteenth plays, 0 to 16; `flash` the whole ball's; `rise` how far the song has risen; `loose` how far a band comes apart into single mirrors

import { clamp, lerp, mod, smooth } from '../num.js';

/** The voices as the song's loop counts them (../vj/pattern.js `VOICES`). */
const [KICK, SNARE, HAT, BASS] = [0, 1, 2, 3];
const band = (from, rows, voice, place, tilt, side) => Object.freeze({ from, rows, voice, place, tilt, side });
export const BALL = Object.freeze({
  rows: 32,
  /** The mirrors of a row round the middle, and up to which angle the rows have that many: there they stand in a grid. */
  round: 64,
  grid: (38 * Math.PI) / 180,
  /** The sixteenths of the loop that lie once round it, and how often. */
  steps: 16,
  times: 2,
  /** The bands from below: their rows, the voice they play (null: they only mirror, and leave only when the ball does), which of them lifts off first, how far its round is tilted and toward
   * which side. */
  bands: Object.freeze([
    band(4, 5, null, 4, 0.55, 2.1),
    band(9, 3, BASS, 1, 0.72, 2.2),
    band(12, 4, KICK, 3, 0.98, 4.1),
    band(16, 4, SNARE, 2, 0.86, 0.9),
    band(20, 3, HAT, 0, 0.4, 5.2),
    band(23, 5, null, 5, 0.7, 3.2),
  ]),
  plays: 4,
  /** How fast what was struck goes out, and its white before that, a beat; and how much of it stays until the head has been round once: the whole bar is there to be read. */
  fades: 0.9,
  cools: 6.5,
  stays: 0.42,
  /** How far out the first band goes and each after it more, in radii; how much farther at the height of the rise; how far a strike of its own voice throws it. */
  out: Object.freeze([1.3, 0.15]),
  rises: 0.12,
  /** Where the eye is near it: the first band, and each after it more. */
  tight: Object.freeze([1.26, 0.12]),
  throws: 0.07,
  /** Between which levels the heard bass lights its rows, and how white it is there beside a strike. */
  hums: Object.freeze([0.2, 0.8]),
  hum: 0.3,
  /** How far it goes round in a beat, and how much faster at the height; in a break. */
  turns: 0.26,
  hurries: 1.1,
  drifts: 0.07,
  /** How many beats the height of a rise is kept when the song no longer builds and no drop has come. */
  keeps: 3,
  /** The beats a band takes to lift off, to come back where nothing calls it, and the beat in which a drop has all of them back: the first is home after the one share, the last after all of it. */
  lifts: 2.2,
  sinks: 4,
  snaps: Object.freeze([0.6, 1]),
  /** How fast the flash of the whole ball goes out, and that of a band that lands, a beat. */
  flash: 1.7,
  bang: 3,
});

/** A step is four mirrors wide: the kick a full block, the snare a tall bar, the hats a tick, the bass a long low line that runs on into the next one. */
export const SIGNS = Object.freeze([
  [[0.35, 0.9, 0.9, 0.35], [1, 1, 1, 1], [1, 1, 1, 1], [0.35, 0.9, 0.9, 0.35]],
  [[0.8, 0.3, 0, 0], [1, 0.45, 0, 0], [1, 0.45, 0, 0], [0.8, 0.3, 0, 0]],
  [[0.5, 0.2, 0, 0], [1, 0.4, 0, 0], [1, 0.4, 0, 0]],
  [[0.12, 0.12, 0.12, 0.12], [1, 1, 1, 1], [0.3, 0.3, 0.3, 0.3]],
]);

const BANDS = BALL.bands.length;
const SLOTS = BALL.steps * 4;
const TAU = Math.PI * 2;

const bandOfRow = (row) => BALL.bands.findIndex((b) => row >= b.from && row < b.from + b.rows);
const luck = (row) => { const v = Math.sin(row * 12.9898 + 4.137) * 43758.5453; return v - Math.floor(v); };
export const rowsOf = () => Array.from({ length: BALL.rows }, (_, row) => {
  const up = ((row + 0.5) / BALL.rows - 0.5) * Math.PI;
  const grid = Math.abs(up) < BALL.grid;
  return { up, many: grid ? BALL.round : Math.max(Math.floor(Math.cos(up) * BALL.rows * 2 + 0.5), 3), shift: grid ? 0 : luck(row), band: bandOfRow(row) };
});
export const stepOf = (round) => Math.floor(mod(round * BALL.times, 1) * BALL.steps);

export function createBallPlay() {
  const own = {
    at: new Float64Array(SLOTS).fill(-1e9), amp: new Float32Array(SLOTS), struck: new Float32Array(SLOTS).fill(1), level: new Float32Array(SLOTS), hot: new Float32Array(SLOTS),
    lift: new Float32Array(BANDS), turned: new Float64Array(BANDS), out: new Float32Array(BANDS).fill(1), bang: new Float32Array(BANDS),
    head: 0, flash: 0, rise: 0, loose: 0,
  };
  // what a drop (or its coming) found: the drop's number, the beats since, how far each band was off and how far round
  const snap = { no: null, since: 99, far: 0, lift: new Float32Array(BANDS), turned: new Float64Array(BANDS) };
  const up = new Float32Array(BANDS); // how far it is on its way off, evenly
  let was = NaN;
  let wants = 0;
  let asked = NaN;
  let high = 0; // how high the song has risen
  let old = Infinity; // its age in the picture before

  function reset() {
    own.at.fill(-1e9); own.amp.fill(0); own.struck.fill(1); own.level.fill(0); own.hot.fill(0);
    own.lift.fill(0); own.turned.fill(0); own.out.fill(1); own.bang.fill(0);
    Object.assign(own, { head: 0, flash: 0, rise: 0, loose: 0 });
    up.fill(0);
    Object.assign(snap, { no: null, since: 99, far: 0 });
    was = NaN; wants = 0; asked = NaN; high = 0; old = Infinity;
  }

  /** What is struck is written down at its sixteenth. Where the loop holds no bass its rows have it as it is heard: a sixteenth is as bright as the bass was loud while it played. */
  function hear(voices, pos, bass) {
    if (!(voices[BASS]?.n > 0)) {
      const now = Math.floor(pos * 4);
      const slot = mod(now, BALL.steps) * 4 + BASS;
      if (own.at[slot] !== now / 4) { own.at[slot] = now / 4; own.amp[slot] = 0; own.struck[slot] = BALL.hum; }
      own.amp[slot] = Math.max(own.amp[slot], smooth((bass - BALL.hums[0]) / (BALL.hums[1] - BALL.hums[0])));
    }
    for (let v = 0; v < 4; v++) {
      const voice = voices[v];
      if (!voice) continue;
      for (let i = 0; i < voice.n; i++) {
        const ago = voice.ago[i];
        if (!(ago >= 0 && ago < 4)) continue;
        const beat = pos - ago;
        const slot = mod(Math.round(beat * 4), BALL.steps) * 4 + v;
        if (beat > own.at[slot] + 0.06 || own.at[slot] > pos + 0.06) { own.at[slot] = beat; own.amp[slot] = clamp(voice.amp[i] ?? 1); own.struck[slot] = 1; }
      }
    }
  }

  /** All of them are off as they are now, and go home from here. */
  function gather(no) {
    snap.no = no;
    snap.far = 0;
    for (let b = 0; b < BANDS; b++) {
      snap.lift[b] = own.lift[b];
      snap.far = Math.max(snap.far, own.lift[b]);
      // (the nearest way to where its mirrors belong)
      snap.turned[b] = own.turned[b] - TAU * Math.round(own.turned[b] / TAU);
      up[b] = 0;
    }
    high = wants = 0;
  }

  function step({ pos, voices, bass = 0, build = null, rest = 0, drop = null, age = 99, left = null, calm = 1, near = 0 }) {
    if (age < 1 && age < old - 0.5) reset(); // (it has come anew; a stutter that jumps back is none of that)
    old = age;
    const on = Number.isNaN(was) ? 0 : clamp(pos - was, 0, 0.25); // (where the count slips on, no belt leaps with it)
    was = pos;
    hear(voices, pos, bass);
    for (let i = 0; i < SLOTS; i++) {
      const since = pos - own.at[i];
      const there = since >= -0.06 && since < 12 ? own.amp[i] : 0;
      own.level[i] = there * lerp(Math.exp(-Math.max(since, 0) * BALL.fades), smooth((4.7 - since) / 0.6), BALL.stays);
      own.hot[i] = there * own.struck[i] * Math.exp(-Math.max(since, 0) * BALL.cools);
    }
    own.head = mod(pos * 4, BALL.steps);
    high = build !== null ? Math.max(high, build) : high * Math.exp(-on / BALL.keeps);

    // it comes in pieces, and a drop calls all of them
    if (age < BALL.snaps[1] && snap.no !== 'came') { own.lift.fill(1); BALL.bands.forEach((x, b) => { own.turned[b] = x.place % 2 ? 2.4 : -2.4; }); gather('came'); }
    else if (drop && drop.ago < BALL.snaps[1] && snap.no !== drop.no && age >= BALL.snaps[1]) gather(drop.no);
    snap.since = snap.no === 'came' ? age : snap.no !== null && drop && drop.no === snap.no ? drop.ago : 99;
    const snaps = snap.since < BALL.snaps[1];

    // how many of them are off: more the higher the song has risen, those that play in a break, all when it goes. It is asked every second beat, and each time one more leaves or comes home.
    const half = Math.floor(pos / 2);
    if (half !== asked && !snaps) {
      asked = half;
      const most = Math.max(Math.min(Math.floor(high * (BALL.plays + 0.8) + 0.3), BALL.plays), rest > 0.35 ? BALL.plays : 0);
      wants = left !== null ? BANDS : wants + Math.sign(most - wants);
    }
    own.rise += (Math.max(high, rest * 0.4) - own.rise) * (1 - Math.exp(-on / (snaps ? 0.3 : 1.5)));
    own.loose += (Math.max(rest, left !== null ? 1 : 0) - own.loose) * (1 - Math.exp(-on / 2));
    for (let b = 0; b < BANDS; b++) {
      const x = BALL.bands[b];
      const sign = x.place % 2 ? 1 : -1;
      if (snaps) {
        const home = lerp(BALL.snaps[0], BALL.snaps[1], x.place / (BANDS - 1));
        const k = clamp(snap.since / home);
        own.lift[b] = snap.lift[b] * (1 - k ** 2.4);
        own.turned[b] = snap.turned[b] * (1 - smooth(k));
        own.bang[b] = k < 1 ? snap.lift[b] * Math.exp(-snap.since * 5) * 0.5 : snap.lift[b] * Math.exp(-(snap.since - home) * BALL.bang);
      } else {
        const off = x.place < wants;
        up[b] = clamp(up[b] + (off ? on / BALL.lifts : -on / BALL.sinks));
        own.lift[b] = smooth(up[b]);
        if (own.lift[b] > 0) own.turned[b] += sign * on * lerp(BALL.turns * (1 + own.rise * BALL.hurries), BALL.drifts, rest);
        if (!off && up[b] < 1) own.turned[b] -= (own.turned[b] - TAU * Math.round(own.turned[b] / TAU)) * (1 - Math.exp(-on * 1.5)) * (1 - own.lift[b]);
        if (up[b] === 0) own.turned[b] = 0;
        own.bang[b] = own.bang[b] * Math.exp(-on * BALL.bang);
      }
      // (a strike of its own voice throws it a little farther)
      let hit = 0;
      if (x.voice !== null) for (let s = 0; s < BALL.steps; s++) hit = Math.max(hit, own.hot[s * 4 + x.voice]);
      own.out[b] = lerp((BALL.out[0] + BALL.out[1] * x.place) * (1 + BALL.rises * own.rise), BALL.tight[0] + BALL.tight[1] * x.place, near) * (1 + BALL.throws * hit * calm);
    }
    // the whole ball flashes as the last of them is home, at once where none was off
    const late = snap.far > 0.05 ? BALL.snaps[1] : 0;
    own.flash = snap.since >= late && snap.since < 9 ? Math.exp(-(snap.since - late) * BALL.flash) * calm : 0;
  }

  return Object.assign(own, { step, reset });
}
