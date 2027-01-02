/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the mirrors of the one ball do while a song plays (themes/voidgarden/proto/arc-ball.js), in plain node: which belts lift as the song builds up and come home
// with the drop, what is struck and for how long it is lit, the quiet break, and nothing out of range whatever the steps are.
//   node voidgarden-ball.mjs [name]      (`name`: only the cases whose name holds it)
import assert from 'node:assert/strict';
import { cases } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { BALL, SIGNS, createBallPlay, rowsOf, stepOf } = await import(`${VG}proto/arc-ball.js`);

const { ok } = cases(process.argv[2]);
const [KICK, SNARE, HAT, BASS] = [0, 1, 2, 3];
const bandOf = (voice) => BALL.bands.findIndex((b) => b.voice === voice);
/** The loop as the page hands it over: the kick on every beat, the snare on two and four, the hats on the offbeats, no bass of its own unless asked. */
function loop(pos, { bass = false, silent = false } = {}) {
  const voices = [[1, 0], [2, 1], [1, 0.5], [bass ? 1 : 1e9, 0]].map(([every, off]) => {
    const v = { n: 0, ago: [], amp: [] };
    const last = Math.floor((pos - off) / every) * every + off;
    for (let k = 0; !silent && every < 1e6 && k < 6; k++) { v.ago[k] = pos - (last - k * every); v.amp[k] = 0.9; v.n++; }
    return v;
  });
  return voices;
}
/** Plays from `from` to `to` in steps of `step` beats: `when(pos)` is what the song says there, `each` what is looked at. */
function run(play, from, to, when, each = () => {}, step = 1 / 30) {
  for (let i = 0, pos = from; pos <= to; i++, pos = from + i * step) {
    play.step({ pos, voices: loop(pos), age: pos, ...when(pos) });
    each(pos);
  }
}
/** A song that builds from beat 16 to 48 and drops on 48.5, the ball in it from the start. */
const song = (pos) => ({ build: pos > 16 && pos < 48.5 ? Math.min((pos - 16) / 30, 1) : null, drop: pos >= 48.5 ? { no: 1, ago: pos - 48.5 } : null });
const inRange = (play, pos) => {
  for (const [name, list, most] of [['level', play.level, 1], ['hot', play.hot, 1], ['lift', play.lift, 1], ['out', play.out, 3], ['bang', play.bang, 1]]) {
    for (const v of list) assert.ok(Number.isFinite(v) && v >= 0 && v <= most, `${name} is ${v} at ${pos}`);
  }
  for (const v of play.turned) assert.ok(Number.isFinite(v), `turned is ${v} at ${pos}`);
  for (const v of [play.head, play.flash, play.rise, play.loose]) assert.ok(Number.isFinite(v) && v >= 0 && v <= BALL.steps, `${v} at ${pos}`);
};

ok('the belts lift off one by one as the song builds up, hats, bass, snare, kick, and more of them the higher it builds', () => {
  const play = createBallPlay();
  const first = new Map();
  run(play, 4, 48, song, (pos) => { play.lift.forEach((v, b) => { if (v > 0.5 && !first.has(b)) first.set(b, pos); }); });
  const order = [...first].sort((a, b) => a[1] - b[1]).map(([b]) => b);
  assert.deepEqual(order, [bandOf(HAT), bandOf(BASS), bandOf(SNARE), bandOf(KICK)], `${order}`);
  assert.ok(first.get(order[0]) < 30 && first.get(order[3]) > first.get(order[0]) + 6, `${[...first.values()].map((v) => v.toFixed(0))}`);
  assert.ok(BALL.bands.every((x, b) => x.voice !== null || play.lift[b] === 0), 'one that only mirrors has left');
});

ok('a drop has every belt home within a beat, and as the last lands the whole ball flashes', () => {
  const play = createBallPlay();
  run(play, 4, 48.4, song);
  assert.ok(Math.max(...play.lift) > 0.9);
  let most = 0;
  run(play, 48.4 + 1 / 30, 49.5, song, (pos) => { most = Math.max(most, play.flash); if (pos < 48.9) assert.ok(play.flash === 0, `a flash before they are home, at ${pos}`); });
  run(play, 49.5, 50, song, () => assert.ok(play.lift.every((v) => v < 0.01), `${[...play.lift]}`));
  assert.ok(most > 0.8, `flash ${most}`);
  run(play, 50, 56, song);
  assert.ok(play.flash < 0.01);
});

ok('what is struck is lit at once, white, then its voice\'s colour until the bar has gone by, and dark after', () => {
  const play = createBallPlay();
  const slot = (beat, voice) => (((Math.round(beat * 4) % BALL.steps) + BALL.steps) % BALL.steps) * 4 + voice;
  const strike = (pos) => ({ voices: [{ n: 1, ago: [pos - 8], amp: [1] }, { n: 0 }, { n: 0 }, { n: 0 }], age: 99 });
  run(play, 8, 8, strike);
  assert.ok(play.level[slot(8, KICK)] > 0.99 && play.hot[slot(8, KICK)] > 0.99);
  for (const [after, least, most, white] of [[0.5, 0.5, 0.9, 0.05], [2, 0.3, 0.6, 0.001], [3.8, 0.3, 0.5, 1e-6]]) {
    play.step({ pos: 8 + after, voices: [{ n: 0 }, { n: 0 }, { n: 0 }, { n: 0 }], age: 99 });
    const [level, hot] = [play.level[slot(8, KICK)], play.hot[slot(8, KICK)]];
    assert.ok(level > least && level < most && hot <= white, `${after} beats after: ${level.toFixed(2)}, white ${hot}`);
  }
  play.step({ pos: 13, voices: [], age: 99 });
  assert.ok(play.level[slot(8, KICK)] < 0.01, `${play.level[slot(8, KICK)]} a bar and a beat after`);
  assert.equal(stepOf(0), 0);
  assert.ok(SIGNS.length === 4 && rowsOf().length === BALL.rows);
});

ok('where the loop has no bass its belt has it as it is heard', () => {
  const play = createBallPlay();
  run(play, 0, 4, () => ({ bass: 1, age: 99 }));
  const lit = Array.from({ length: BALL.steps }, (_, s) => play.level[s * 4 + BASS]);
  assert.ok(lit.every((v) => v > 0.2), `${lit.map((v) => v.toFixed(2))}`);
  const quiet = createBallPlay();
  run(quiet, 0, 4, () => ({ bass: 0, age: 99 }));
  assert.ok(Array.from({ length: BALL.steps }, (_, s) => quiet.level[s * 4 + BASS]).every((v) => v === 0));
});

ok('in a quiet break the belts drift and come apart; when it goes all of them leave', () => {
  const play = createBallPlay();
  run(play, 8, 40, () => ({ rest: 1 }));
  assert.ok(play.loose > 0.9, `loose ${play.loose}`);
  assert.ok(play.lift.filter((v) => v > 0.9).length >= BALL.plays, `${[...play.lift]}`);
  const turned = [...play.turned];
  run(play, 40, 41, () => ({ rest: 1 }));
  for (let b = 0; b < turned.length; b++) assert.ok(Math.abs(play.turned[b] - turned[b]) < BALL.drifts * 1.1, 'it hurries in a break');
  const gone = createBallPlay();
  run(gone, 8, 60, (pos) => ({ left: pos > 40 ? pos - 40 : null }));
  assert.ok(gone.lift.every((v) => v > 0.9) && gone.loose > 0.9, `${[...gone.lift]}`);
});

ok('it arrives in pieces that snap together within a beat', () => {
  const play = createBallPlay();
  play.step({ pos: 100, voices: loop(100), age: 0 });
  assert.ok(play.lift.every((v) => v > 0.9), `${[...play.lift]}`);
  run(play, 100 + 1 / 30, 101.5, (pos) => ({ age: pos - 100 }));
  assert.ok(play.lift.every((v) => v < 0.01), `${[...play.lift]}`);
});

ok('a build that ends without a drop lets the belts sink home', () => {
  const play = createBallPlay();
  const ends = (pos) => ({ build: pos > 16 && pos < 48 ? (pos - 16) / 32 : null });
  run(play, 4, 48, ends);
  run(play, 48, 72, ends);
  assert.ok(play.lift.every((v) => v < 0.01) && play.rise < 0.01, `${[...play.lift]} ${play.rise}`);
});

ok('nothing leaves its range whatever the steps are, without voices, and where the beat jumps or runs back', () => {
  for (const step of [1 / 480, 1 / 120, 1 / 7, 1, 4]) { // (a sixtieth to two seconds at 2 beats a second, and beyond)
    const play = createBallPlay();
    run(play, 0, 90, (pos) => ({ ...song(pos), rest: pos > 70 ? 1 : 0, left: pos > 80 ? pos - 80 : null, bass: 0.6, near: 1 }), (pos) => inRange(play, pos), step);
  }
  const play = createBallPlay();
  run(play, 0, 30, (pos) => ({ voices: [], build: pos > 10 ? 1 : null }), (pos) => inRange(play, pos));
  run(play, 30, 40, () => ({ voices: loop(0, { silent: true }) }), (pos) => inRange(play, pos));
  let pos = 40;
  for (const jump of [1000, -900, -0.5, 5000, -5139, 0]) {
    pos += jump;
    run(play, pos, pos + 3, (p) => song(p % 64), (p) => inRange(play, p));
    pos += 3;
  }
  play.reset();
  assert.ok(play.level.every((v) => v === 0) && play.lift.every((v) => v === 0) && play.flash === 0);
});

ok('it arrives in pieces every time it comes, also where no drop fell in between, and nothing of the last stay is left on it', () => {
  const play = createBallPlay();
  run(play, 100, 140, (pos) => ({ age: pos - 100, left: pos > 130 ? pos - 130 : null }));
  play.step({ pos: 900, voices: [], age: 0 });
  assert.ok(play.lift.every((v) => v > 0.9) && play.level.every((v) => v === 0), `${[...play.lift]}`);
  run(play, 900 + 1 / 30, 902, (pos) => ({ age: pos - 900 }));
  assert.ok(play.lift.every((v) => v < 0.01), `${[...play.lift]}`);
});

/** The most any belt moves in one picture, on to off. */
const leap = (play, when) => {
  const had = [...play.lift];
  play.step({ voices: [], ...when });
  return Math.max(...play.lift.map((v, b) => Math.abs(v - had[b])));
};

ok('where the count slips on, and as a stutter, a rewind or slowed time ends, no belt leaps', () => {
  for (const jump of [2, 16, 400]) {
    // (at every step of a build, so also with a belt that is on its way)
    for (let at = 20; at < 46; at += 0.5) {
      const play = createBallPlay();
      run(play, 4, at, song);
      const by = leap(play, { pos: at + jump, age: at + jump, build: 1 });
      assert.ok(by < 0.2, `a belt leaps ${by.toFixed(2)} where the count slips ${jump} on at ${at}`);
    }
  }
});

ok('a stutter that jumps half a bar back does not have the ball come anew', () => {
  const play = createBallPlay();
  run(play, 4, 44, song);
  assert.ok(Math.max(...play.lift) > 0.9);
  for (let i = 0; i < 3; i++) {
    for (const pos of [42, 43, 44]) {
      const by = leap(play, { pos, age: pos, build: (pos - 16) / 30 });
      assert.ok(by < 0.2, `all of them go home in one picture: a belt moves ${by.toFixed(2)}`);
    }
  }
});

ok('a belt takes beats to lift off, it is not off at once', () => {
  const play = createBallPlay();
  const [began, off] = [new Map(), new Map()];
  run(play, 4, 48, song, (pos) => play.lift.forEach((v, b) => {
    if (v > 0.02 && !began.has(b)) began.set(b, pos);
    if (v > 0.98 && !off.has(b)) off.set(b, pos);
  }));
  assert.equal(off.size, BALL.plays);
  for (const [b, pos] of off) assert.ok(pos - began.get(b) > 1.5, `belt ${b} is off ${(pos - began.get(b)).toFixed(2)} beats after it began`);
});

ok('in Calm the flash as the belts are home is the smaller one', () => {
  const most = (calm) => {
    const play = createBallPlay();
    let flash = 0;
    run(play, 4, 52, (pos) => ({ ...song(pos), calm }), () => { flash = Math.max(flash, play.flash); });
    return flash;
  };
  const [full, calm] = [most(1), most(0.55)];
  assert.ok(full > 0.8 && calm > 0.2 && calm < full * 0.6, `${calm.toFixed(2)} in Calm, ${full.toFixed(2)} else`);
});
