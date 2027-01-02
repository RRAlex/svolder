/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Who plays in front of everything else, the ball of mirrors or the wheel of drops, and when
// (themes/voidgarden/vj/ball-or-wheel.js), in plain node: songs told by hand, part by part, songs of chance events, and
// made-up songs through the page's own ear. The ball comes and goes as the song's plan has it (proto/arc-plan.js), the
// wheel as its own (layers/drops-plan.js `WHEEL`), so what is still going counts as there.
//   node voidgarden-ball-or-wheel.mjs [name]      (`name`: only the cases whose name holds it; SHOW=1 prints what was
//                                                 measured)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { madeIn } from './fixtures/alloc-scan.mjs';
import { framesOf, playLights } from './fixtures/light-songs.mjs';
import { songNamed } from './fixtures/rhythm-songs.mjs';
import { songOf, storeOf } from './fixtures/vj-songs.mjs';
import { cases, n } from './tally.mjs';

globalThis.location = { search: '' };
const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { CALLS, callWord, createCalls, stepCalls } = await import(`${VG}vj/ball-or-wheel.js`);
const { GUEST, createArc } = await import(`${VG}proto/arc-plan.js`);
const { createKnown } = await import(`${VG}proto/arc-known.js`);
const { createSongs } = await import(`${VG}vj/songs.js`);
const { MEASURES, moodFor } = await import(`${VG}proto/mood.js`);
const { WHEEL } = await import(`${VG}layers/drops-plan.js`);
const { stepPattern } = await import(`${VG}tsl/pattern.js`);
const { clamp } = await import(`${VG}num.js`);
const { mulberry } = await import(`${VG}rng.js`);

const { ok } = cases(process.argv[2]);
const show = (...what) => { if (process.env.SHOW) console.log(...what); };
const mood = moodFor({}, { ...Object.fromEntries(MEASURES.map((name) => [name, 0.5])), sure: 1, key: 1 }, 1);

// ------------------------------------------------------------------ songs told by hand
const PARTS = { no: 1, key: 1, began: false, back: false, known: false, rise: {}, voices: { loud: 0.3 } };

/** Who is there, told frame by frame: `visits.ball` and `visits.wheel` `[{ from, to, secs, why, ended, drops }]` in
 * beats (`to` null while it is there; `drops` the beats the drops of its stay fell on), `both` the frames in which one
 * was in the picture while the other still was, or both were called. */
function watch(calls) {
  const arc = createArc();
  const self = { visits: { ball: [], wheel: [] }, both: 0, up: 0, arc, frames: 0, stones: [] };
  const was = { ball: false, wheel: false };
  let drop = 0;
  let stone = -1;
  self.step = (song, dt, parts = PARTS) => {
    arc.step({ parts, score: song, call: calls.ball });
    const ball = arc.mirror === true || calls.ball;
    const dq = clamp(song.held ? 0 : (self.pos === undefined ? 0 : song.pos - self.pos - song.slip), 0, 1);
    self.pos = song.pos;
    self.up = clamp(self.up + (calls.wheel ? dq / WHEEL.comes : -Math.max(dq, dt * 0.5) / WHEEL.goes));
    if (ball && (self.up > 0 || calls.wheel)) self.both++;
    self.frames++;
    const guest = arc.things.find((x) => x.voice === GUEST.voice && x.body !== 'mirror');
    if (guest && guest.step !== stone) { stone = guest.step; self.stones.push({ at: song.pos, ball }); }
    assert.ok(!(guest && arc.mirror), 'stones beside the ball');
    for (const name of ['ball', 'wheel']) {
      const list = self.visits[name];
      if (song.slip) for (const v of list) { v.from += song.slip; if (v.to !== null) v.to += song.slip; }
      if (calls[name] && !was[name]) {
        const { why } = calls.said[name];
        list.push({ from: song.pos, at: song.now, to: null, secs: 0, why, ended: null, drops: [] });
      }
      const v = list.at(-1);
      if (!calls[name] && was[name]) Object.assign(v, { to: song.pos, ended: calls.said[name].ended });
      if (calls[name]) v.secs += dt;
      if (calls[name] && song.fell.on && song.fell.no !== drop) v.drops.push(song.pos - song.fell.beat);
      was[name] = calls[name];
    }
    if (song.fell.on) drop = song.fell.no;
  };
  return self;
}

/**
 * A song told by hand. `parts`: `[name, beats, more]` one after another, a part of the score's each; `more`:
 *   from, to      how far a build is as it begins (.06) and as it ends (1); it climbs evenly, or is that far at once
 *                 (`high`)
 *   unsure        a drop that the acts do not play
 *   runs          whether the loop runs
 *   told          the drop after it is known because the song was heard before
 *   busy, tight   a big show has the picture; neither has room
 *   held          the time stands; with `back` it shows what was up to so many beats before, and comes back
 *   song, slip, quiet, bps
 * `each(song, how, pattern)` may change what the rule is told in a frame.
 */
function play(parts, { bps = 2, fps = 60, word = null, known = 99, calls = createCalls(word), each = null } = {}) {
  const fell = { no: 0, on: false, beat: 99 };
  const song = {
    part: 'quiet', build: 0, pos: 0, now: 0, bps, slip: 0, songs: 1, held: false, quiet: false, beat: 1, rest: 0,
    level: 1, breath: 0, heard: mood, drop: { no: 0, on: false, pos: -99, age: 99 }, fell,
  };
  const pattern = { known, runs: false, fit: 1 };
  const how = { busy: false, ball: true, wheel: true, near: null, ballThere: false, wheelThere: false };
  const seen = watch(calls);
  const starts = [];
  let at = 0;
  parts.forEach(([name, beats, more = {}], p) => {
    starts.push(at);
    if (more.song) song.songs = more.song;
    if (name === 'drop') { fell.no++; song.drop.no = fell.no; song.drop.pos = at; }
    song.slip = more.slip ?? 0;
    at += song.slip;
    const from = at;
    const step = (more.bps ?? bps) / fps;
    for (let i = 0; i * step < beats - 1e-9; i++) {
      const dt = more.held ? 0 : 1 / fps;
      const into = i * step;
      const back = more.held ? (more.back ?? 0) * Math.sin((Math.PI * into) / beats) : 0;
      if (i) song.slip = 0;
      Object.assign(song, {
        part: name, pos: from + (more.held ? -back : into), bps: more.bps ?? bps, held: more.held === true,
        quiet: more.quiet === true, build: 0,
      });
      song.now -= back / song.bps;
      const { from: low = 0.06, to: top = 1 } = more;
      const far = more.high ? Math.min(low + into * 0.9, top) : low + (top - low) * (into / beats);
      if (name === 'build') song.build = far;
      song.drop.on = name === 'drop';
      song.drop.age = song.drop.no ? (song.pos - song.drop.pos) / song.bps : 99;
      fell.on = name === 'drop' && !more.unsure;
      fell.beat = song.pos + back - song.drop.pos;
      pattern.runs = more.runs === true;
      const ahead = beats - into;
      Object.assign(how, { busy: more.busy === true, ball: more.tight !== true, wheel: more.tight !== true });
      how.near = more.told && ahead < 4 ? ahead : null;
      how.ballThere = seen.arc.mirror === true;
      how.wheelThere = seen.up > 0;
      each?.(song, how, pattern);
      calls.step(song, pattern, how);
      seen.step(song, dt);
      song.now += dt + back / song.bps;
    }
    if (!more.held) at = from + beats;
  });
  return { ...seen.visits, both: seen.both, calls, starts, end: at, now: song.now, arc: seen.arc, stones: seen.stones };
}
const near = (a, b, by = 0.1) => Math.abs(a - b) <= by;
const told = (v) => JSON.stringify(v);
/** A groove long enough for anybody to have rested, and what is often so in a part. */
const LONG = ['groove', 1200];
const [RUNS, TOLD, HIGH, BUSY, QUIET] = ['runs', 'told', 'high', 'busy', 'quiet'].map((name) => ({ [name]: true }));

ok('a build that climbs calls the ball, early enough for its belts, and it stays over the drop and eight bars', () => {
  assert.equal(CALLS.ball.after, 32);
  for (const beats of [16, 32, 64]) {
    const { ball, wheel, starts } = play([LONG, ['build', beats], ['drop', 64], ['groove', 32]]);
    assert.equal(ball.length, 1, `a build of ${beats} beats: ${ball.length} times`);
    assert.equal(wheel.length, 0);
    const [v] = ball;
    const first = starts[1] + beats * 0.31; // (its second belt lifts at .35)
    assert.ok(v.from > starts[1] && v.from + 1 < first, `it comes at ${v.from}, the build began at ${starts[1]}`);
    assert.ok(near(v.to, starts[2] + CALLS.ball.after), `it goes at ${v.to}, the drop fell at ${starts[2]}`);
  }
  // (one that is sure of itself only after three beats is counted from its hit all the same)
  const late = (song) => { song.fell.on &&= song.fell.beat >= 3; };
  const { ball, starts } = play([LONG, ['build', 32], ['drop', 64], LONG], { each: late });
  assert.ok(ball.length === 1 && near(ball[0].to, starts[2] + CALLS.ball.after), told(ball));
});

ok('where no drop follows the build the ball goes soon, on a bar line', () => {
  const { ball, starts } = play([LONG, ['build', 32], ['groove', 128]]);
  assert.equal(ball.length, 1);
  assert.ok(ball[0].to - starts[2] >= 4 && ball[0].to - starts[2] <= 12, `${ball[0].to - starts[2]} beats after it`);
  assert.ok(near(ball[0].to % 4, 0) || near(ball[0].to % 4, 4));
});

ok('nothing else brings the ball: no drop, no loop, no loud part, no break', () => {
  const parts = [['groove', 64]];
  for (let i = 0; i < 12; i++) {
    parts.push(['drop', 64], ['groove', 128, { runs: i % 2 === 0 }], ['break', 32], ['groove', 32]);
  }
  assert.equal(play(parts).ball.length, 0);
});

ok('a build that is high at once is the wheel\'s: it is there when the drop falls, and for the groove after', () => {
  const { ball, wheel, starts } = play([LONG, ['build', 16, HIGH], ['drop', 64], ['groove', 64]]);
  assert.equal(ball.length, 0);
  assert.equal(wheel.length, 1);
  const [v] = wheel;
  assert.ok(starts[2] - v.from > WHEEL.comes, `it comes ${(starts[2] - v.from).toFixed(1)} beats before the drop`);
  assert.ok(near(v.to, starts[2] + CALLS.wheel.after), `it goes at ${v.to}, the drop fell at ${starts[2]}`);
});

ok('a drop that is known from the last time has the wheel in the bar before it', () => {
  const { ball, wheel, starts } = play([LONG, ['groove', 64, TOLD], ['drop', 64], ['groove', 64]]);
  assert.equal(ball.length, 0);
  assert.equal(wheel.length, 1);
  const before = starts[2] - wheel[0].from;
  assert.ok(before > WHEEL.comes && before <= 4, `it comes ${before.toFixed(1)} beats before the drop`);
  assert.ok(near(wheel[0].to, starts[2] + CALLS.wheel.after));
});

ok('a drop that is known and does not come does not hold the wheel', () => {
  const { wheel, starts } = play([LONG, ['groove', 64, TOLD], ['groove', 128]]);
  assert.equal(wheel.length, 1);
  assert.ok(wheel[0].to - starts[2] <= CALLS.wheel.lone + 4, `${wheel[0].to - starts[2]} beats after it`);
});

ok('a drop that is known after all, a little after the build, still has the ball', () => {
  const { ball, starts } = play([LONG, ['build', 32], ['groove', 6], ['groove', 4, TOLD], ['drop', 64], LONG]);
  assert.ok(ball.length === 1 && near(ball[0].to, starts[4] + CALLS.ball.after), told(ball));
});

ok('no ball for a build whose drop is known to fall within the bar, and the wheel at once', () => {
  const parts = [LONG, ['build', 4, { to: 0.3, ...TOLD }], ['drop', 64]];
  const { ball, wheel, starts } = play(parts);
  assert.deepEqual([ball.length, wheel.length], [0, 1]);
  assert.ok(near(wheel[0].from, starts[1]), told(wheel));
  // (also where the wheel cannot take it)
  assert.equal(play(parts, { known: 0 }).ball.length, 0);
});

ok('a drop that nobody saw coming brings the wheel on its beat, one the acts do not play brings nobody', () => {
  const { ball, wheel, starts } = play([LONG, ['drop', 64], ['groove', 64]]);
  assert.equal(ball.length, 0);
  assert.equal(wheel.length, 1);
  assert.ok(wheel[0].from - starts[1] < 0.1 && near(wheel[0].to, starts[1] + CALLS.wheel.after));
  const unsure = play([LONG, ['drop', 9, { unsure: true }], ['groove', 64]]);
  assert.deepEqual([unsure.ball.length, unsure.wheel.length], [0, 0]);
  // (one that is played from its third beat on is no beat to burst open on any more)
  const late = play([LONG, ['drop', 64], LONG], { each: (song) => { song.fell.on &&= song.fell.beat > 2; } });
  assert.deepEqual([late.ball.length, late.wheel.length], [0, 0]);
});

ok('the less the music asks for the wheel, the longer it has been away: two, five and eight minutes', () => {
  // (each of them comes every minute, for an hour)
  const asks = {
    2: [['groove', 56], ['groove', 4, TOLD], ['drop', 60]],
    5: [['groove', 60], ['drop', 60]],
    8: [['groove', 56, RUNS], ['groove', 64]],
  };
  for (const [minutes, parts] of Object.entries(asks)) {
    const { ball, wheel } = play(Array.from({ length: 60 }, () => parts).flat(), { fps: 20 });
    assert.equal(ball.length, 0);
    const away = wheel.slice(1).map((v, i) => (v.at - wheel[i].at - wheel[i].secs) / 60);
    const [least, most] = [Math.min(...away), Math.max(...away)];
    const was = `${least.toFixed(1)} to ${most.toFixed(1)} minutes, and not ${minutes}`;
    assert.ok(least >= minutes && most < +minutes + 1.1, was);
  }
});

ok('in other grooves the wheel takes a run of the loop now and then, and goes with it', () => {
  const parts = [];
  for (let i = 0; i < 40; i++) parts.push(['groove', 64, RUNS], ['groove', 48]);
  const { ball, wheel, now } = play(parts);
  assert.equal(ball.length, 0);
  const an = (wheel.length * 3600) / now;
  show(`${an.toFixed(1)} times an hour where the loop runs ${((40 * 3600) / now).toFixed(0)} times`);
  assert.ok(wheel.length >= 2 && an < 8, `${an.toFixed(1)} times an hour`);
  for (const v of wheel) assert.ok(near(v.to - v.from, 64, 1), `it stays ${v.to - v.from} beats of a run of 64`);
});

ok('a run of the loop that ends as a known drop is near keeps the wheel for it', () => {
  const { wheel, starts } = play([LONG, ['groove', 60, RUNS], ['groove', 4, TOLD], ['drop', 64], LONG]);
  assert.equal(wheel.length, 1, told(wheel));
  assert.ok(near(wheel[0].to, starts[3] + CALLS.wheel.after));
  // (and where that does not come it does not stay for ever, whenever in that bar the run ended)
  for (const beats of [1, 2, 4]) {
    const none = play([LONG, ['groove', 64 - beats, { ...RUNS, ...TOLD }], ['groove', beats, TOLD], LONG]);
    assert.equal(none.wheel.length, 1);
    assert.ok(none.wheel[0].to - none.starts[3] <= CALLS.wheel.lone + 4, told(none.wheel));
  }
});

ok('nobody leaves in the bar before a drop that is known, also not for a breath before it', () => {
  for (const name of ['groove', 'break']) {
    const wheel = play([LONG, ['drop', 58], [name, 4], [name, 4, TOLD], ['drop', 64], LONG]);
    if (name === 'break') {
      assert.equal(wheel.wheel[0].ended, 'a break');
      continue;
    }
    assert.equal(wheel.wheel.length, 1, told(wheel.wheel));
    assert.ok(near(wheel.wheel[0].to, wheel.starts[4] + CALLS.wheel.after), told(wheel.wheel));
    const ball = play([LONG, ['build', 32], ['drop', 30], [name, 4, TOLD], ['drop', 64], LONG]);
    assert.equal(ball.ball.length, 1);
    assert.ok(near(ball.ball[0].to, ball.starts[4] + CALLS.ball.after), told(ball.ball));
  }
  const breath = play([LONG, ['drop', 48], ['break', 2, TOLD], ['drop', 64], LONG]);
  assert.ok(near(breath.wheel[0].to, breath.starts[3] + CALLS.wheel.after), told(breath.wheel));
  const none = play([LONG, ['drop', 62], ['groove', 4, TOLD], LONG]);
  assert.ok(near(none.wheel[0].to, none.starts[3]), told(none.wheel));
});

ok('the wheel never comes where no loop is known, and the ball does', () => {
  const parts = [LONG, ['build', 16, HIGH], ['drop', 64], LONG, ['groove', 64, TOLD], ['drop', 64]];
  const { ball, wheel } = play([...parts, ...parts], { known: 3 });
  assert.equal(wheel.length, 0);
  assert.equal(ball.length, 2);
});

ok('never both, also not while one is still going', () => {
  // (the wheel is there as a build climbs, the ball as a drop is known to come)
  const made = [
    [LONG, ['groove', 64, RUNS], ['groove', 1], ['build', 32, RUNS], ['drop', 64], LONG],
    [LONG, ['drop', 64], ['build', 32], ['drop', 64], LONG],
    [LONG, ['build', 32], ['groove', 8, TOLD], ['drop', 16], ['groove', 20, TOLD], ['drop', 64], LONG],
    [LONG, ['build', 32], ['drop', 40], ['groove', 64, RUNS], LONG],
  ];
  for (const parts of made) {
    const { ball, wheel, both } = play(parts);
    show(told({ ball, wheel }));
    assert.equal(both, 0, `${both} frames with both`);
    assert.ok(ball.length >= 1);
  }
});

ok('who is there as a build climbs has it, and is there for its drop', () => {
  for (const beats of [6, 64]) {
    const { ball, wheel, starts } = play([LONG, ['groove', beats, RUNS], ['build', 32, RUNS], ['drop', 64], LONG]);
    assert.deepEqual([ball.length, wheel.length], [0, 1]);
    const secs = Math.min((starts[3] + CALLS.wheel.after - starts[1]) / 2, CALLS.most);
    assert.ok(near(wheel[0].secs, secs, 2), `${wheel[0].secs} s, and not ${secs}`);
  }
  // (also where its time would have been over before the drop: the loop stops running, the eight bars are over)
  const stops = (song, how, pattern) => { pattern.runs &&= song.build < 0.4; };
  const run = play([LONG, ['groove', 16, RUNS], ['build', 32, RUNS], ['drop', 64], LONG], { each: stops });
  assert.ok(run.wheel.length === 1 && near(run.wheel[0].to, run.starts[3] + CALLS.wheel.after), told(run.wheel));
  const { ball, wheel, starts } = play([LONG, ['build', 32], ['drop', 20], ['build', 32], ['drop', 64], LONG]);
  assert.deepEqual([ball.length, wheel.length], [1, 0]);
  assert.ok(near(ball[0].to, starts[4] + CALLS.ball.after), told(ball));
});

ok('the other takes a build where one cannot come: it was there not long ago, or has no room', () => {
  const again = [['build', 32], ['drop', 64], ['groove', 200]];
  const { ball, wheel, starts } = play([LONG, ...again, ...again]);
  assert.deepEqual([ball.length, wheel.length], [1, 1]);
  assert.ok(wheel[0].from > starts[4] && wheel[0].from < starts[5], 'the second build is the wheel\'s');
  const high = [['build', 16, HIGH], ['drop', 64], ['groove', 100]];
  const two = play([LONG, ...high, ...high]);
  assert.deepEqual([two.ball.length, two.wheel.length], [1, 1]);
  const room = (song, how) => { how.ball = false; };
  const tight = play([LONG, ['build', 32], ['drop', 64], LONG], { each: room });
  assert.deepEqual([tight.ball.length, tight.wheel.length], [0, 1]);
});

ok('a build has one of them at the most', () => {
  // (a show takes the picture in the middle of it)
  const shown = [LONG, ['build', 12, { to: 0.4 }], ['build', 8, { high: true, busy: true }], ['build', 24, HIGH]];
  const busy = play([...shown, ['groove', 64]]);
  assert.equal(busy.ball.length + busy.wheel.length, 1, told([busy.ball, busy.wheel]));
  assert.equal(busy.ball[0].ended, 'a big show');
  // (its drop may bring the wheel, if nobody is there)
  const { wheel, starts } = play([...shown, ['drop', 64], LONG]);
  assert.ok(wheel.length === 1 && near(wheel[0].from, starts[4]), told(wheel));
  // (one that is lost for a bar and heard again is the same)
  const torn = play([LONG, ['build', 16, { to: 0.5 }], ['groove', 3], ['build', 16], ['drop', 64], LONG]);
  assert.deepEqual([torn.ball.length, torn.wheel.length], [1, 0]);
  assert.equal(torn.ball[0].drops.length, 1, 'it is there for the drop');
  const again = play([...shown.slice(0, 3), ['groove', 3], ['build', 24, HIGH], ['groove', 64]]);
  assert.deepEqual([again.ball.length, again.wheel.length], [1, 0]);
  // (the show may begin in the very next picture, or while the wheel is there from before the build)
  let first = null;
  const calls = createCalls();
  const cut = (song, how) => {
    if (calls.ball) first ??= song.pos;
    how.busy = first !== null && song.pos - first < 2;
  };
  const short = play([LONG, ['build', 32], ['groove', 64]], { calls, each: cut });
  assert.deepEqual([short.ball.length, short.wheel.length], [1, 0]);
  const there = [LONG, ['groove', 16, RUNS], ['build', 16, { to: 0.3, ...RUNS }]];
  const gone = ['build', 4, { from: 0.3, to: 0.35, ...BUSY }];
  const before = play([...there, gone, ['build', 32, { from: 0.35 }], ['groove', 64]]);
  assert.deepEqual([before.ball.length, before.wheel.length], [0, 1]);
});

ok('the ball does not come to a build that is nearly over', () => {
  const late = (to) => {
    const parts = [LONG, ['build', 16, { to, busy: true }], ['build', 8, { from: to }], ['groove', 64]];
    return play(parts, { known: 0 }).ball.length;
  };
  assert.deepEqual([late(0.4), late(0.6)], [1, 0]);
});

ok('a big show has the picture alone: nobody comes, who is there goes at once, and the next build has its turn', () => {
  const show1 = BUSY;
  const none = play([LONG, ['build', 32, show1], ['drop', 64, show1], ['groove', 64, { runs: true, ...show1 }]]);
  assert.deepEqual([none.ball.length, none.wheel.length], [0, 0]);
  const there = play([LONG, ['build', 32], ['drop', 8], ['drop', 8, show1], LONG, ['build', 32], ['drop', 64]]);
  assert.equal(there.ball.length, 2);
  const [{ to }] = there.ball;
  assert.ok(near(to, there.starts[3]), `it goes at ${to}, the show begins at ${there.starts[3]}`);
  const wheel = play([LONG, ['drop', 16], ['groove', 16, BUSY], ['groove', 300]]);
  assert.equal(wheel.wheel.length, 1);
  assert.ok(near(wheel.wheel[0].to, wheel.starts[2]));
});

ok('two visits of the same thing are two minutes apart at the least, at any tempo', () => {
  for (const bps of [1, 2, 3]) {
    const parts = [];
    for (let i = 0; i < 24; i++) {
      const more = { told: i % 4 === 1, runs: i % 5 === 0 };
      parts.push(['build', 16 + (i % 3) * 8, { high: i % 2 === 0 }], ['drop', 32], ['groove', 24, more]);
    }
    const { ball, wheel, both } = play(parts, { bps });
    assert.equal(both, 0);
    for (const [name, list] of Object.entries({ ball, wheel })) {
      assert.ok(list.length >= 2, `${name}: ${list.length} times at ${bps} beats a second`);
      for (let i = 1; i < list.length; i++) {
        const apart = list[i].at - list[i - 1].at - list[i - 1].secs;
        assert.ok(apart >= 119.9, `${name}: ${apart.toFixed(0)} s apart at ${bps} beats a second`);
      }
    }
  }
});

ok('the ball is the rarer of the two in a music like the real one, and each of them comes now and then', () => {
  // (an hour of it has 18 builds, of which half climb and nearly half end in a drop, and 20 drops without one)
  const rng = mulberry(7);
  const parts = [];
  for (let i = 0; i < 400; i++) {
    if (rng() < 0.47) {
      parts.push(['build', [16, 24, 32, 64][Math.floor(rng() * 4)], { high: rng() < 0.5 }]);
      if (rng() < 0.45) parts.push(['drop', 48]);
    } else parts.push(['drop', 48]);
    parts.push(['groove', 32 + Math.floor(rng() * 10) * 16, { runs: rng() < 0.7 }], ['groove', 32]);
  }
  const { ball, wheel, both, now } = play(parts, { fps: 20 });
  const [b, w] = [ball, wheel].map((list) => (list.length * 3600) / now);
  show(`an hour: ball ${b.toFixed(1)}, wheel ${w.toFixed(1)}`);
  assert.equal(both, 0);
  assert.ok(b >= 4 && b <= 8 && w > b && w <= 14, `an hour: ball ${b.toFixed(1)}, wheel ${w.toFixed(1)}`);
});

ok('a song that has not had the ball yet gets it sooner, one after another song too', () => {
  const song = (no) => [['groove', 100, { song: no }], ['build', 32], ['drop', 64], ['groove', 130]];
  const { ball } = play([...song(1), ...song(2), ...song(3)]);
  assert.equal(ball.length, 3, told(ball));
  const one = play([...song(1), ...song(1), ...song(1)]);
  assert.ok(one.ball.length < 3);
});

ok('a pause sends away who is there, and nobody is back with the first beat after it', () => {
  for (const [parts, name] of [[[LONG, ['build', 32], ['drop', 8]], 'ball'], [[LONG, ['drop', 8]], 'wheel']]) {
    const seen = play([...parts, ['quiet', 40, QUIET], ['groove', 120]]);
    assert.equal(seen[name].length, 1, name);
    assert.ok(near(seen[name][0].to, seen.starts[parts.length]), `${name}: ${told(seen[name])}`);
    assert.equal(seen.ball.length + seen.wheel.length, 1);
  }
  // (and nothing begins in one)
  const silent = play([LONG, ['build', 32, QUIET], ['drop', 32, QUIET]]);
  assert.deepEqual([silent.ball.length, silent.wheel.length], [0, 0]);
});

ok('another song sends away who is there', () => {
  const ball = play([LONG, ['build', 32], ['drop', 8], ['groove', 300, { song: 2 }]]);
  assert.ok(ball.ball.length === 1 && near(ball.ball[0].to, ball.starts[3]), told(ball.ball));
  const wheel = play([LONG, ['drop', 8], ['groove', 300, { song: 2 }]]);
  assert.ok(wheel.wheel.length === 1 && near(wheel.wheel[0].to, wheel.starts[2]), told(wheel.wheel));
  for (const [v] of [ball.ball, wheel.wheel]) assert.equal(v.ended, 'another song');
});

ok('a count that jumps moves nothing: who is there stays as long', () => {
  for (const slip of [-700, -3, 1, 2, 37, 900]) {
    const { ball, both } = play([LONG, ['build', 32], ['drop', 16], ['groove', 48, { slip }], LONG]);
    assert.equal(ball.length, 1, `${slip}: ${told(ball)}`);
    assert.equal(both, 0);
    assert.ok(Math.abs(ball[0].secs - 15 - 15) < 2.5, `${slip}: it is there for ${ball[0].secs.toFixed(1)} s`);
    // (nor who gets a build: it climbs still, and it is the same one after a bar without it)
    const climbs = play([LONG, ['build', 2, { to: 0.1 }], ['build', 30, { from: 0.1, slip }], ['groove', 64]]);
    assert.deepEqual([climbs.ball.length, climbs.wheel.length], [1, 0], `${slip}: who gets it`);
    const shown = [LONG, ['build', 12, { to: 0.4 }], ['build', 8, { ...HIGH, ...BUSY }]];
    const again = play([...shown, ['groove', 3, { slip }], ['build', 24, HIGH], ['groove', 64]]);
    assert.deepEqual([again.ball.length, again.wheel.length], [1, 0], `${slip}: it is another one`);
  }
});

ok('held time and time that runs back change nothing', () => {
  // (the score tells what was then: a build of twenty beats ago, and its clock)
  const song = (...held) => play([
    LONG, ['build', 32], ...held, ['drop', 8], ...held, ['groove', 56], ...held, ['groove', 200, RUNS], ...held,
    ['groove', 200], ['build', 16, HIGH], ['drop', 8], ...held, ['groove', 200],
  ]);
  const bare = (list) => list.map(({ from, to, why, ended }) => `${from.toFixed(1)} ${to.toFixed(1)} ${why} ${ended}`);
  const as = song();
  assert.ok(as.ball.length === 1 && as.wheel.length >= 1, told([as.ball, as.wheel]));
  for (const back of [0, 20]) {
    const held = song(...Array.from({ length: 5 }, () => ['build', 32, { from: 0.2, held: true, back }]));
    for (const name of ['ball', 'wheel']) assert.deepEqual(bare(held[name]), bare(as[name]), `${name}, ${back}`);
  }
});

ok('nothing hangs there: in a build or a loop without an end, at a tempo that falls to an eighth', () => {
  const slow = ['drop', 2400, { bps: 0.5 }];
  const made = [[['build', 2400]], [['groove', 2400, RUNS]], [['build', 16], slow], [['build', 16, HIGH], slow]];
  for (const bps of [0.5, 1, 2, 4]) {
    for (const parts of made) {
      const { ball, wheel } = play([LONG, ...parts], { bps, fps: 30 });
      assert.ok(ball.length + wheel.length >= 1);
      // (it goes on a bar line, and the longest bar is eight seconds)
      for (const v of [...ball, ...wheel]) assert.ok(v.secs <= CALLS.most + 8, `${told(v)} at ${bps}`);
    }
  }
});

ok('a page that was hidden for minutes goes on, and who is there goes in time', () => {
  for (const slip of [0, 500]) {
    let hidden = false;
    const each = (song) => {
      if (song.part !== 'groove' || !song.fell.no || hidden) return;
      hidden = true;
      song.now += 300;
    };
    const { ball, both } = play([LONG, ['build', 32], ['drop', 8], ['groove', 200, { slip }]], { each });
    assert.equal(ball.length, 1);
    assert.ok(ball[0].to !== null && ball[0].secs < 30, told(ball));
    assert.equal(both, 0);
  }
});

ok('a clock that begins anew keeps who has just been there away', () => {
  let back = false;
  const parts = [['build', 32], ['drop', 64], ['groove', 64]];
  const each = (song) => {
    if (song.fell.no !== 1 || song.part !== 'groove' || back) return;
    back = true;
    song.now = 0;
  };
  const { ball } = play([LONG, ...parts, ...parts, ['groove', 300], ...parts], { each });
  assert.equal(ball.length, 2, told(ball));
  assert.ok(ball[1].from - ball[0].from > 400, 'and it comes again after its rest');
  back = false;
  const high = [['build', 16, HIGH], ['drop', 80], ['groove', 48]];
  const { wheel } = play([LONG, ...high, ...high, ['groove', 64], ...high], { each });
  assert.equal(wheel.length, 2, told(wheel));
  assert.ok(wheel[1].from - wheel[0].from > 300, told(wheel));
  // (one that is there goes in time)
  back = false;
  const anew = (song) => {
    if (song.part !== 'build' || song.build < 0.16 || back) return;
    back = true;
    song.now = 0;
  };
  const long = play([LONG, ['build', 2400]], { each: anew });
  assert.ok(long.ball.length >= 1 && long.ball.every((v) => v.secs <= CALLS.most + 2), told(long.ball));
});

ok('a count that begins anew without a word, as after a still, keeps nobody away', () => {
  for (const by of [-1000, 5000]) {
    let anew = false;
    const each = (song) => {
      anew ||= song.fell.no === 1 && song.part === 'groove';
      if (!anew) return;
      song.pos += by;
      song.songs = 2;
    };
    const { ball } = play([LONG, ['build', 32], ['drop', 8], ['groove', 400], ['build', 32], ['drop', 64]], { each });
    assert.equal(ball.length, 2, `${by}: ${told(ball)}`);
  }
});

ok('a scene without room sends away who is there, and nobody flickers where the room comes and goes', () => {
  let i = 0;
  const each = (song, how) => { i++; how.ball = how.wheel = Math.floor(i / 7) % 2 === 0; };
  const parts = [LONG, ['build', 32], ['drop', 64], ['groove', 64, RUNS], ['build', 32], ['drop', 64]];
  const { ball, wheel, both } = play(parts, { each });
  assert.ok(ball.length <= 1 && wheel.length <= 1, told([ball, wheel]));
  assert.equal(both, 0);
  const small = { tight: true, high: true };
  const tight = play([LONG, ['build', 16], ['build', 16, small], ['drop', 64, small], LONG]);
  assert.equal(tight.ball.length, 1);
  assert.ok(near(tight.ball[0].to, tight.starts[2]));
});

ok('the words of the address hold, whatever the song does', () => {
  const parts = [
    LONG, ['build', 32], ['drop', 64, BUSY], ['quiet', 32, QUIET], ['groove', 64, { song: 2, tight: true }],
    ['build', 32, HIGH], ['drop', 32],
  ];
  for (const word of ['ball', 'wheel', 'off']) {
    const calls = createCalls(word);
    const wants = [word === 'ball', word === 'wheel'];
    const holds = (when) => assert.deepEqual([calls.ball, calls.wheel], wants, `${word}: ${when}`);
    holds('before the first step');
    const seen = play(parts, { word, calls, each: () => holds('in a song') });
    calls.none('a still');
    holds('in a still');
    assert.equal(seen.both, 0);
  }
  const words = ['ball', 'wheel', 'off', 'both', '', undefined].map(callWord);
  assert.deepEqual(words, ['ball', 'wheel', 'off', null, null, null]);
});

ok('whatever happens, in any order: never both, nothing hangs, nothing flickers, each comes again', () => {
  let visits = 0;
  let hours = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const rng = mulberry(seed * 77);
    const pick = (...list) => list[Math.floor(rng() * list.length)];
    const parts = [];
    let song = 1;
    for (let i = 0; i < 90; i++) {
      const name = pick('build', 'build', 'drop', 'groove', 'groove', 'break', 'quiet');
      const beats = pick(0.5, 2, 3, 8, 16, 16, 32, 64, 128);
      const more = { to: 0.1 + rng() * 0.9, high: rng() < 0.5, runs: rng() < 0.4 };
      Object.assign(more, { told: rng() < 0.3, unsure: rng() < 0.2 });
      if (rng() < 0.06) more.song = ++song;
      if (rng() < 0.1) more.slip = Math.round((rng() - 0.5) * pick(6, 40, 900));
      if (rng() < 0.08) more.held = true;
      if (rng() < 0.08) more.quiet = true;
      if (rng() < 0.1) more.busy = true;
      if (rng() < 0.1) more.tight = true;
      if (rng() < 0.15) more.bps = pick(0.5, 1, 1.9, 2.1, 4);
      parts.push([name, more.held ? Math.min(beats, 16) : beats, more]);
    }
    const known = pick(0, 3, 4, 50, 99);
    const { ball, wheel, both, now } = play(parts, { bps: pick(1, 2, 2.9), fps: pick(24, 60), known });
    assert.equal(both, 0, `${seed}: ${both} frames with both`);
    hours += now / 3600;
    visits += ball.length + wheel.length;
    if (known < CALLS.wheel.learnt) assert.equal(wheel.length, 0, `${seed}: a wheel without a loop`);
    for (const list of [ball, wheel]) list.forEach((v, i) => {
      assert.ok(v.secs <= CALLS.most + 9, `${seed}: ${told(v)}`);
      if (i) assert.ok(v.at - list[i - 1].at - list[i - 1].secs >= 119.9, `${seed}: ${told(list)}`);
    });
  }
  show(`${hours.toFixed(1)} hours, ${(visits / hours).toFixed(1)} visits an hour`);
  assert.ok(visits / hours > 8, `${(visits / hours).toFixed(1)} visits an hour`);
});

/** A song that plays, as the score tells it. */
const playing = () => ({
  part: 'groove', build: 0, pos: 0, now: 0, bps: 2, slip: 0, songs: 1, beat: 1, held: false, quiet: false, heard: mood,
  fell: { no: 0, on: false, beat: 99 },
});

ok('a step makes no new objects and asks no clock', () => {
  const text = fs.readFileSync(new URL(`${VG}vj/ball-or-wheel.js`), 'utf8');
  assert.ok(!/Math\.random|Date\.|performance\./.test(text));
  assert.deepEqual(madeIn(text, ['step', 'keep', 'stay', 'none', 'come', 'lineAfter', 'stepCalls']), []);
});

// ------------------------------------------------------------------ the song's plan: how the ball comes and goes
/** The plan alone, told by hand: `call(pos)` whether the ball is called, `drops` the beats of the drops. */
function planned({ call, drops = [], beats = 400, loud = () => 0.5, memory = null }) {
  const arc = createArc();
  const score = playing();
  const parts = { no: 1, key: 1, began: false, back: false, known: false, rise: { loud: 0.5 }, voices: { loud: 0.5 } };
  const out = [];
  for (let i = 0; i * 0.05 < beats; i++) {
    score.pos = i * 0.05;
    score.now = score.pos / 2;
    const fell = drops.filter((d) => d <= score.pos + 1e-9);
    const since = score.pos - (fell.at(-1) ?? -99);
    Object.assign(score.fell, { no: fell.length, on: since < 64, beat: since });
    parts.began = drops.some((d) => near(d, score.pos, 0.01));
    if (parts.began) { parts.no++; parts.key++; }
    parts.voices.loud = loud(score.pos);
    arc.step({ parts, score, seed: 3, call: call(score.pos), guest: memory });
    const ball = arc.things.find((x) => x.body === 'mirror') ?? null;
    const stone = arc.things.find((x) => x.voice === GUEST.voice && x.body === undefined) ?? null;
    assert.equal(arc.mirror, ball !== null);
    out.push({
      pos: score.pos, ball: ball !== null, left: ball?.left ?? null, came: ball?.came,
      stone: stone !== null, stoneLeft: stone?.left ?? null, visit: arc.visit, kept: arc.kept,
      last: arc.things.at(-1) === (ball ?? stone ?? arc.things.at(-1)),
      of: arc.things.filter((x) => x.voice !== GUEST.voice).map((x) => `${x.voice}${x.step}`).join(' '),
    });
  }
  return out;
}

ok('the ball comes on the next beat after it is called, also before anything else is on top, and goes in four', () => {
  const all = planned({ call: (pos) => pos >= 20.3 && pos < 60.6 });
  const there = all.filter((x) => x.ball);
  assert.ok(near(there[0].pos, 21, 0.06) && there[0].came === 21, `it comes at ${there[0].pos}`);
  assert.ok(near(there.at(-1).pos, 60.6 + GUEST.go, 0.11), `it is there until ${there.at(-1).pos}`);
  assert.ok(there.every((x) => x.last && x.kept === 0));
  assert.ok(there.every((x) => (x.pos < 60.58) === (x.left === null)));
});

ok('the other stones make room for the ball first, and none comes while it is called or there', () => {
  const call = (pos) => pos >= 120.3 && pos < 240;
  const drops = [64, 110, 128, 170, 200, 242];
  const all = planned({ call, drops });
  const stones = planned({ call: () => false, drops });
  assert.ok(stones.some((x) => x.stone && x.pos > 130 && x.pos < 230), 'nobody would have come');
  assert.ok(all.some((x) => x.stone && x.stoneLeft === null && x.pos < 120), 'nobody was there before it');
  assert.ok(all.every((x) => !(x.stone && x.ball)), 'stones beside the ball');
  const first = all.find((x) => x.ball);
  const gone = all.find((x) => x.pos > 120.3 && !x.stone);
  assert.ok(near(gone.pos, 120.3 + GUEST.go, 0.11), `the stones are gone at ${gone.pos}`);
  assert.ok(first.pos > gone.pos && first.pos < gone.pos + 1.1, `the ball comes at ${first.pos}`);
  assert.ok(!all.some((x) => x.stone && x.pos > gone.pos && x.pos < 240 + GUEST.go));
  assert.ok(all.some((x) => x.stone && x.pos > 245), 'they never come again');
  // (what stays on top knows nothing of it)
  all.forEach((x, i) => assert.equal(x.of, stones[i].of, `at ${x.pos}`));
  all.forEach((x, i) => assert.equal(x.kept, stones[i].kept));
});

ok('a page opened where the song had its stones has them at once, and not while the ball is called', () => {
  for (const call of [false, true]) {
    const arc = createArc();
    const score = playing();
    for (let i = 0; i < 80; i++) {
      score.pos = 300 + i * 0.1;
      arc.step({ parts: PARTS, score, at: 150 + i * 0.05, length: 240, count: 3, guest: true, call });
      const stones = arc.things.some((x) => x.voice === GUEST.voice && x.body !== 'mirror');
      assert.equal(stones, !call, `${call}: after ${i} steps`);
    }
    assert.equal(arc.mirror, call);
  }
});

ok('a count that jumps takes the ball along, and another song begins without it', () => {
  const arc = createArc();
  const score = playing();
  const run = (steps, call, slip = 0) => {
    for (let i = 0; i < steps; i++) {
      score.slip = i === 5 ? slip : 0;
      score.pos += 0.1 + score.slip;
      arc.step({ parts: PARTS, score, call });
    }
  };
  for (const slip of [700, -300]) {
    run(30, true, slip);
    assert.ok(arc.mirror && arc.things.at(-1).left === null);
    run(39, false, slip);
    assert.ok(arc.mirror, `${slip}: it is gone before its time`);
    run(3, false);
    assert.ok(!arc.mirror, `${slip}: it is still there`);
  }
  run(30, true);
  score.songs = 2;
  run(1, false);
  assert.ok(!arc.mirror && arc.things.every((x) => x.body !== 'mirror'));
});

ok('a song remembers its stones and not the ball: where that had their place nothing is written down', () => {
  const all = planned({ call: (pos) => pos >= 100 && pos < 200, drops: [64, 96, 128, 160] });
  for (const x of all) {
    const since = x.pos - 200 - GUEST.go;
    if (x.pos < 99.98 || since > 0.1) assert.notEqual(x.visit, null, `at ${x.pos}`);
    else if (since < -0.1) assert.notEqual(x.visit, false, `at ${x.pos}`);
    if (x.ball && x.left === null) assert.equal(x.visit, null, `at ${x.pos}`);
  }
  assert.ok(all.some((x) => x.visit === true), 'nobody was there before it');
});

// ------------------------------------------------------------------ the page's own seam
ok('the page tells the rule of every big show, of the room, of a remembered drop and of who is still there', () => {
  const page = () => ({ score: playing(), pattern: { known: 99, runs: false } });
  /** Whether the ball comes to a build while `more` is so on the page; `after`: it is there before. */
  const comes = (more, frame = {}) => {
    const ctx = Object.assign(page(), more);
    for (let i = 0; i < 400; i++) {
      Object.assign(ctx.score, { part: 'build', build: 0.06 + i * 0.002, pos: 1000 + i * 0.05, now: 500 + i * 0.025 });
      stepCalls(ctx, { dt: 0.025, ...frame });
      if (ctx.calls.ball) return 'ball';
      if (ctx.calls.wheel) return 'wheel';
    }
    return null;
  };
  assert.equal(comes({}), 'ball');
  assert.equal(comes({ fold: { on: true } }), null);
  assert.equal(comes({ coverLights: { up: true } }), null);
  assert.equal(comes({ coverLand: { staged: true } }), null);
  assert.equal(comes({ stands: { leads: true } }), 'ball', 'the light of a place is no show');
  assert.equal(comes({}, { vj: { zoom: { stage: 'in' } } }), null);
  assert.equal(comes({}, { vj: { zoom: { stage: null }, warp: { kind: 'ink' } } }), null);
  assert.equal(comes({}, { vj: { zoom: { stage: null }, warp: { kind: 'swirl' } } }), 'ball');
  assert.equal(comes({ ballFits: false }), 'wheel');
  assert.equal(comes({ ballFits: false, wheelFits: false }), null);
  assert.equal(comes({}, { known: { drop: 3.2 } }), 'wheel');
  assert.equal(comes({}, { known: { drop: null } }), 'ball');
  assert.equal(comes({ wheel: 0.2 }), null, 'the wheel is still going');
  assert.equal(comes({ ballFits: false, arc: { mirror: true } }), null, 'the ball is still going');
});

ok('a still has neither, and a page without a song asks for none', () => {
  const ctx = { score: null, pattern: null };
  stepCalls(ctx, { dt: 0 });
  assert.deepEqual([ctx.calls.ball, ctx.calls.wheel], [false, false]);
  ctx.calls.ball = true;
  stepCalls(ctx, { dt: 0, whole: true });
  assert.deepEqual([ctx.calls.ball, ctx.calls.wheel], [false, false]);
});

ok('a scene built while the wheel goes does not let the ball in beside it', () => {
  // (the layer says 0 as it is built, and goes on with the wheel in the next picture)
  const parts = [LONG, ['groove', 64, RUNS], ['groove', 1], ['build', 16], ['drop', 64], LONG];
  const { ball, wheel, both, starts } = play(parts, { each: (song, how) => { how.wheelThere = false; } });
  assert.deepEqual([ball.length, wheel.length], [1, 1]);
  assert.ok(wheel[0].to <= starts[3] + 0.1 && ball[0].from < starts[3] + 8, told([ball, wheel]));
  assert.equal(both, 0);
});

// ------------------------------------------------------------------ made-up songs through the page's own ear
/** A whole made-up song as the page hears it: `{ visits, both, drops, builds }`; `songs` what the browser remembers,
 * `stones(visit, pos)` what it is told of the stones at the beat `pos`, where not what the plan says. */
function heard(song, songs = null, stones = (visit) => visit) {
  const name = song.name ?? song.kind;
  const arc = createArc();
  const known = createKnown(songs ? { songs } : {});
  let own = null;
  const out = { both: 0, visits: [], builds: 0, drops: 0, up: 0 };
  const was = { ball: false, wheel: false };
  let part = null;
  let drop = 0;
  let pos = null;
  playLights(framesOf(song), { title: name, each({ t, dt, got, V: vj, score, stands }) {
    own ??= { score, stands, wheel: 0, arc };
    const place = { at: t, length: song.seconds, on: true, now: t };
    const frame = {
      dt, events: got.events, vj, live: { raw: got.raw }, director: got.director, cues: got.cues,
      u: { light: 1, time: t, loud: got.features.loud }, known, looping: true, place,
      track: { headline: name, artist: 'x' },
    };
    stepPattern(own, frame);
    stepCalls(own, frame);
    const { calls } = own;
    const parts = known.step({
      bands: got.bands ?? null, loud: got.raw?.loud ?? 0, events: got.events, score, song: got.song ?? null, place,
      track: frame.track, had: arc.kept, guest: stones(arc.visit, score.pos),
    });
    if (known.drop !== null) score.tellDrop(known.drop);
    const { count, guest } = known;
    arc.step({ parts, score, seed: 5, at: t, length: song.seconds, count, guest, call: calls.ball });
    const dq = pos === null ? 0 : clamp(score.pos - pos - score.slip, 0, 1);
    pos = score.pos;
    out.up = clamp(out.up + (calls.wheel ? dq / WHEEL.comes : -Math.max(dq, dt * 0.5) / WHEEL.goes));
    own.wheel = out.up;
    if (arc.mirror && out.up > 0) out.both++;
    if (score.part === 'build' && part !== 'build') out.builds++;
    part = score.part;
    const fell = score.fell.on && score.fell.no !== drop;
    if (fell) { drop = score.fell.no; out.drops++; }
    for (const what of ['ball', 'wheel']) {
      const { why } = calls.said[what];
      const [build, loop] = [score.part === 'build', own.pattern.known];
      if (calls[what] && !was[what]) out.visits.push({ what, from: score.pos, why, build, loop, drops: 0, before: 0 });
      const v = out.visits.at(-1);
      if (!calls[what] && was[what]) Object.assign(v, { to: score.pos, ended: calls.said[what].ended });
      if (calls[what] && fell) { v.drops++; if (score.pos - v.from > 1) v.before++; }
      was[what] = calls[what];
    }
  } });
  known.save();
  const line = (v) => `${v.what} ${v.from.toFixed(0)} to ${v.to?.toFixed(0) ?? 'the end'} (${v.why}; ${v.ended ?? ''})`;
  show(`${name}: ${out.builds} builds, ${out.drops} drops;`, out.visits.map(line).join(', '));
  return out;
}

ok('made-up songs through the page\'s own ear: never both, the ball with a build, the wheel with a loop', () => {
  const all = ['house', 'dnb', 'hiphop'].map((name) => heard(songNamed(name)));
  const visits = all.flatMap((x) => x.visits);
  assert.ok(all.every((x) => x.both === 0), all.map((x) => x.both).join(' '));
  assert.ok(visits.some((v) => v.what === 'ball') && visits.some((v) => v.what === 'wheel'), told(visits));
  for (const v of visits) {
    if (v.what === 'ball') assert.ok(v.build, told(v));
    else assert.ok(v.loop >= CALLS.wheel.learnt, told(v));
  }
});

ok('a song heard before has the wheel there before its drops', () => {
  const songs = createSongs({ store: storeOf() });
  const song = songOf('edm', { bars: 160 });
  const [one, two] = [heard(song, songs), heard(song, songs)];
  const known = (x) => x.visits.filter((v) => v.why === 'a drop is known' && v.before > 0).length;
  assert.equal(one.both + two.both, 0);
  assert.ok(known(one) === 0 && known(two) >= 1, `${known(one)} and then ${known(two)}`);
});

ok('what a song remembers of its stones goes through the browser\'s store, also where the ball had their place', () => {
  const song = songNamed('dnb');
  const guests = (store) => {
    const rec = createSongs({ store }).get({ title: song.name, artist: 'x', length: song.seconds });
    return rec.parts.map((p) => p.guest);
  };
  // (its first drop falls while the ball is there; a page opened later hears the song with that record)
  const kept = storeOf();
  for (const time of ['first', 'second']) {
    const { both, visits } = heard(song, createSongs({ store: kept }));
    const had = guests(kept);
    show(`${time}: ${had.join(' ')}`);
    assert.ok(both === 0 && visits.some((v) => v.what === 'ball' && v.drops > 0), `${time}: ${told(visits)}`);
    assert.ok(had.includes(null) && had.some((x) => x !== null), `${time}: ${had.join(' ')}`);
  }
  // (what counts is the beat the part began on, whoever comes right after it)
  const other = storeOf();
  heard(song, createSongs({ store: other }), (visit, pos) => (pos < 130 ? null : true));
  const had = guests(other);
  assert.ok(had[2] === null && had[3] === true, had.join(' '));
});

console.log(`voidgarden-ball-or-wheel: ${n} ok`);
