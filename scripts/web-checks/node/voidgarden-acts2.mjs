/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The signature acts of three drawn places, in plain node: the row of acts a drop is (themes/voidgarden/proto/act-row.js), and what the whirlpool
// (whirl.js), the frozen waves (waves.js) and the clock tower (kind-machine.js) make of the song, over made-up songs with the real director, VJ
// and rhythm.
//   node voidgarden-acts2.mjs      (ACTS_ONLY=<part of a case's name>: that one alone)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { madeIn } from './fixtures/alloc-scan.mjs';
import { cases, n } from './tally.mjs';

const V = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).pathname;
const SCENE = process.env.ACTS_SCENE ?? null;
/** The part of a place's mesh that lies round the camera, by its corners' own numbers. */
const CLOSE = { whirl: (l, a) => Math.abs(l) < 0.2 && Math.abs(a) < 0.2, waves: (c, v) => v > -16 && v < 16 };
/** Each form of the clock tower has wheels, planets or bells of its own that go up the stair. */
const CLIMBS = { hall: 'wheel0', orrery: 'planets', bells: 'chimes', apart: 'gear' };

if (SCENE) {
  const [word, form] = SCENE.split(':');
  await (word === 'machine' ? inTheTower(form) : inAPage(word));
  process.exit(0);
}

const { part, playRhythm, songOf } = await import('./fixtures/rhythm-songs.mjs');
const { SCORE, createScore } = await import(`${V}proto/score.js`);
const { ACTS, createActs, landing } = await import(`${V}proto/act-row.js`);
const whirl = await import(`${V}proto/whirl.js`);
const waves = await import(`${V}proto/waves.js`);
const tower = await import(`${V}proto/kind-machine.js`);

// (ACTS_ONLY: part of a case's name, that one alone)
const { ok } = cases(process.env.ACTS_ONLY);

/** The song played to a score and to `plays` (things with `step(score)`); `each(row)` comes after every step. */
function play(song, { plays = [], each = null, level = 1, dt = 1 / 60, turn = null } = {}) {
  const Q = createScore();
  const beatS = 60 / song.bpm;
  playRhythm(song, {
    level, dt,
    each({ t, dt: step, V: vj, rhythm, events, values, raw, director }) {
      const frame = { dt: step, u: { time: t, loud: values.loud, light: level }, director, vj, rhythm: rhythm.out, events, cues: {}, live: { raw } };
      turn?.(frame, t / beatS / 4);
      Q.step(frame);
      for (const p of plays) p.step(Q);
      each?.({ t, dt: step, bar: t / beatS / 4, beatS, Q, frame });
    },
  });
  return Q;
}

const BEAT = Object.freeze({ kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' });
/** A song with all the parts: the beat goes along, a break, a climb that ends in a beat of nothing, a drop, a break. */
const SONG = songOf({
  bpm: 124,
  parts: [
    part('verse', 12, 0.13, BEAT),
    part('break', 8, 0.05, {}),
    part('build', 7, 0.08, { to: 0.16, kick: BEAT.kick, snare: 'x.x.x.x.x.x.x.x.' }),
    part('stop', 1, 0, {}),
    part('drop', 16, 0.3, BEAT),
    part('break', 8, 0.04, {}),
  ],
}, 'acts');
const DROP = 28;
const CALLS = Object.freeze({ a: { loud: 1, kick: 1 }, b: { bright: 1, hats: 1 }, c: { hum: 1, bass: 1 }, d: { tune: 1, dense: 0 } });
const NAMES = Object.freeze(Object.keys(CALLS));

/** The acts of the song's drop as they were whole: `[{ on, bar, off }]`, `off` the seconds from the song's own written beat. */
function rowOf(options = {}, how = {}) {
  const acts = createActs({ seed: 1, calls: CALLS, first: 'a', ...options });
  const out = [];
  play(SONG, {
    plays: [acts], ...how,
    each({ t, beatS, Q }) {
      if (acts.drop < 1 || (out.length && out[out.length - 1].on === acts.on && out[out.length - 1].stood < acts.stood)) { if (out.length) out[out.length - 1].stood = acts.stood; return; }
      // when it was whole, by the beats the page counts, between two frames
      const at = t - acts.stood;
      out.push({ on: acts.on, stood: acts.stood, bar: at / beatS / 4, off: at - Math.round(at / beatS) * beatS });
      assert.ok(Q.drop.on);
    },
  });
  return out;
}

ok('a_drop_is_a_row_of_acts', () => {
  const row = rowOf();
  assert.equal(row[0].on, 'a', 'the hit has its own act');
  assert.ok(Math.abs(row[0].bar - DROP) < 0.03, `and begins on it (bar ${row[0].bar.toFixed(3)})`);
  assert.ok(row.length >= 14, `${row.length} acts in 16 bars`);
  for (const [i, act] of row.entries()) {
    assert.ok(Math.abs(act.bar - DROP - (i * SCORE.turn) / 4) < 0.04, `act ${i} is whole at bar ${act.bar.toFixed(3)}`);
    if (i) assert.notEqual(act.on, row[i - 1].on, 'never the same twice running');
  }
  assert.equal(new Set(row.map((a) => a.on)).size, NAMES.length, 'each has its turn');
  assert.deepEqual(rowOf().map((a) => a.on), row.map((a) => a.on), 'the same song and visit, the same acts');
});

ok('an_act_is_whole_on_its_beat', () => {
  const row = rowOf();
  const ms = row.map((a) => Math.abs(a.off) * 1000);
  console.log(`   the acts are whole ${Math.max(...ms).toFixed(1)} ms from the song's beats at most, ${(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1)} on average`);
  assert.ok(Math.max(...ms) < 25);
  // on its way it is late rather than early, and it stands when it is there
  const acts = createActs({ seed: 1, calls: CALLS });
  let before = 0;
  const sides = new Set();
  play(SONG, {
    plays: [acts],
    each({ Q }) {
      if (acts.drop > 0) sides.add(acts.way);
      if (acts.drop < 1 || acts.first) return;
      const f = Q.pos - Math.floor(Q.pos);
      if (acts.since === 0) {
        before++;
        assert.ok(acts.go <= 1 && (f < 0.5 ? acts.go < 0.2 : true), `half a beat before it there is little of the next (${acts.go.toFixed(2)})`);
      } else if (acts.since > 0.6) assert.ok(Math.abs(acts.go - 1) < 0.01, 'then it stands');
      else assert.ok(Math.abs(acts.go - 1) <= ACTS.over + 1e-9, 'a little past its mark, no more');
    },
  });
  assert.equal(sides.size, 1, 'a drop has one side: the act that goes and the one that comes are there at once');
  assert.ok(before > 100 && landing(1) === 1 && landing(0) === 0);
});

ok('the_beats_an_act_stays_are_one_number', () => {
  const row = rowOf({ turn: 8 });
  for (const [i, act] of row.entries()) assert.ok(Math.abs(act.bar - DROP - i * 2) < 0.04, `act ${i} is whole at bar ${act.bar.toFixed(3)}`);
  assert.ok(row.length === 8 || row.length === 9);
  const texts = ['act-row.js', 'whirl.js'].map((f) => readFileSync(`${V}proto/${f}`, 'utf8'));
  assert.ok(texts[0].includes('turn: every = SCORE.turn') && !texts[1].includes('SCORE.turn'), 'the places take it from the acts');
});

/** What a play says at a moment, as one row of numbers, each about 1 at its largest step (the view's level is told in units: up to 60).
 * The last `runs` of them go on by themselves in any music, as the water always has. */
const SHOWN = {
  whirl: { make: (seed = 5) => whirl.createPlay(seed, 1), row: (p) => [...p.pose, p.spin, p.flow, p.lifted].map((v, i) => (whirl.POSE[i] === 'look' ? v / 60 : v)) },
  waves: { make: (seed = 5) => waves.createPlay(seed), row: (p) => [...p.pose, p.time].map((v, i) => (waves.POSE[i] === 'look' ? v / 15 : v)), runs: 1 },
  machine: { make: (seed = 5) => tower.createPlay(seed), row: (p) => [...p.pose, p.turn / 3, p.swing], runs: 1 },
};

for (const [name, { make, row, runs = 0 }] of Object.entries(SHOWN)) {
  ok(`${name}_holds_with_the_time_and_runs_back`, () => {
    const place = make();
    const past = [];
    let checked = 0;
    let moved = 0;
    play(SONG, {
      plays: [place],
      each({ t, Q, frame }) {
        past.push({ t, row: row(place) });
        if (past.length > 200) past.shift();
        if (Math.round(t * 60) % 170 !== 0 || t < 1) return;
        const now = row(place);
        const still = { ...frame, dt: 0, events: [] };
        const off = (a) => Math.max(...row(place).map((v, i) => Math.abs(v - a[i])));
        for (let k = 0; k < 3; k++) { Q.step(still); place.step(Q); }
        assert.ok(off(now) < 0.01, `held time holds it (${off(now)})`);
        const then = past.findLast((p) => p.t <= t - 0.7 + 1e-9);
        Q.step({ ...still, u: { ...frame.u, time: then.t } });
        place.step(Q);
        moved = Math.max(moved, ...now.map((v, i) => Math.abs(v - then.row[i])));
        assert.ok(off(then.row) < 0.6, `time that runs back takes it back (${off(then.row).toFixed(3)} off at ${t.toFixed(1)} s)`);
        checked++;
        Q.step({ ...still, dt: frame.dt });
        place.step(Q);
      },
    });
    assert.ok(checked > 20 && moved > 1, `${checked} times, ${moved.toFixed(1)} apart`);
  });

  ok(`${name}_is_as_today_without_a_beat_and_answers_nothing_on_still`, () => {
    const quiet = songOf({ bpm: 90, parts: [part('verse', 12, 0.08, {})] }, 'quiet');
    const rest = row(make());
    for (const [song, level] of [[quiet, 1], [SONG, 0]]) {
      const place = make();
      let looked = 0;
      // (what the place has turned by itself in the first seconds, while the song's start was taken for a beat, it keeps)
      let own = null;
      play(song, {
        plays: [place], level,
        each({ t, Q }) {
          if (level > 0 && t < 20) return;
          if (level > 0) assert.equal(Q.part, 'quiet');
          const now = row(place);
          own ??= now.map((v, i) => (i < place.pose.length ? rest[i] : v));
          looked++;
          now.slice(0, now.length - runs).forEach((v, i) => assert.ok(Math.abs(v - own[i]) < 1e-3, `number ${i} is ${v}, ${own[i]} at rest`));
        },
      });
      assert.ok(looked > 700, `${looked} steps looked at`);
    }
  });
}

ok('the_whirlpool_has_a_picture_for_each_part', () => {
  const { POSE } = whirl;
  const at = Object.fromEntries(POSE.map((k, i) => [k, i]));
  const place = whirl.createPlay(5, 1);
  const seen = {};
  let was = 0;
  let turnedOver = null;
  play(SONG, {
    plays: [place],
    each({ t, dt, bar, Q }) {
      const p = place.pose;
      const speed = Math.abs(place.spin - was) / dt;
      was = place.spin;
      const at_ = (from, to) => bar > from && bar < to;
      const keep = (k, v) => { (seen[k] ??= []).push(v); };
      if (at_(6, 11)) keep('groove', speed);
      if (at_(16, 19.5)) { keep('restSpin', speed); keep('restOver', p[at.over]); keep('restLift', place.lifted); }
      if (at_(26, 26.9)) { keep('buildSpin', speed); keep('buildOver', p[at.over]); keep('buildTight', p[at.tight]); }
      if (at_(27.5, 27.95)) keep('breathSpin', speed);
      if (at_(DROP, DROP + 1) && p[at.over] < -0.95) turnedOver ??= t - Q.drop.at;
    },
  });
  const mean = (k) => seen[k].reduce((a, b) => a + b, 0) / seen[k].length;
  console.log(`   the water turns ${['groove', 'buildSpin', 'breathSpin', 'restSpin'].map((k) => `${k} ${mean(k).toFixed(3)}`).join(', ')}; over ${mean('buildOver').toFixed(2)}, tight ${mean('buildTight').toFixed(2)}`);
  assert.ok(mean('groove') > 0.05 && mean('groove') < 0.3, `the beat turns it (${mean('groove').toFixed(2)})`);
  assert.ok(mean('buildSpin') > 3 * mean('groove') && mean('buildOver') > 1.15 && mean('buildTight') > 0.15, 'a build turns it faster, deeper, its light a point');
  assert.ok(Math.max(...seen.breathSpin) < 0.12 * mean('buildSpin'), `it stands in the breath (${Math.max(...seen.breathSpin).toFixed(3)})`);
  assert.ok(turnedOver !== null && turnedOver < 0.3, `the drop turns it inside out within ${turnedOver?.toFixed(2)} s`);
  assert.ok(mean('restSpin') < 0.05 && mean('restOver') < 0.3 && Math.max(...seen.restLift) > 0.7, 'a break lies still and the lanterns rise');
});

ok('no_water_of_the_whirlpool_comes_up_under_the_camera_and_no_two_acts_look_alike', () => {
  const { FORMS, PARTS, POSE, levelOf, standing } = whirl;
  const poses = Object.entries({ ...PARTS, ...FORMS });
  for (const [a, p] of poses) {
    for (const [b, q] of poses) {
      for (let k = -0.1; k <= 1.11; k += 0.1) {
        const between = Float64Array.from(POSE, (_, i) => p[i] + (q[i] - p[i]) * k);
        // (the flight's own ring and a shot's way to the side of it)
        for (let l = -0.13; l <= 0.13; l += 0.02) assert.ok(Math.abs(levelOf(between, l)) + standing(between, l) < 4.6, `${a} to ${b}: ${levelOf(between, l).toFixed(1)} + ${standing(between, l).toFixed(1)} at ${l.toFixed(2)}`);
      }
    }
  }
  // how high they stand from the middle out, against each other
  const profile = (p) => Array.from({ length: 24 }, (_, i) => { const l = -2.3 + i * 0.08; return levelOf(p, l) + standing(p, l); });
  const forms = Object.entries(FORMS);
  for (const [i, [a, p]] of forms.entries()) for (const [b, q] of forms.slice(i + 1)) {
    const [x, y] = [profile(p), profile(q)];
    const far = Math.sqrt(x.reduce((sum, v, k) => sum + (v - y[k]) ** 2, 0) / x.length);
    assert.ok(far > 9, `${a} and ${b} are ${far.toFixed(1)} units apart`);
  }
});

ok('the_waves_have_a_picture_for_each_part', () => {
  const at = Object.fromEntries(waves.POSE.map((k, i) => [k, i]));
  const place = waves.createPlay(5);
  const seen = {};
  const sides = [];
  let was = 0;
  let fell = null;
  let fast = 0;
  play(SONG, {
    plays: [place],
    each({ t, dt, bar, Q }) {
      const p = place.pose;
      const speed = (place.time - was) / dt;
      was = place.time;
      const keep = (k, v) => { (seen[k] ??= []).push(v); };
      const [gone, amp, side] = place.runs;
      if (bar > 6 && bar < 11) {
        keep('groove', speed);
        if (Q.kicks[0].age >= 0 && Q.kicks[0].age < dt) sides.push(side);
        if (amp > 0.1) fast = Math.max(fast, gone);
      }
      if (bar > 17 && bar < 19.5) { keep('restHigh', p[at.high]); keep('restOne', p[at.one]); keep('restRuns', amp); }
      if (bar > 26 && bar < 26.9) { keep('buildSpeed', speed); keep('buildHigh', p[at.high]); keep('buildNear', p[at.near]); }
      if (bar > 27.5 && bar < 27.95) keep('breath', speed);
      if (bar > DROP && bar < DROP + 1 && p[at.high] < 0.4) fell ??= t - Q.drop.at;
    },
  });
  const mean = (k) => seen[k].reduce((a, b) => a + b, 0) / seen[k].length;
  console.log(`   the sea stands ${mean('buildHigh').toFixed(2)} times as high at the end of a build, ${mean('restHigh').toFixed(2)} in a break; it falls within ${fell?.toFixed(2)} s; its time runs ${['groove', 'buildSpeed', 'breath'].map((k) => `${k} ${mean(k).toFixed(2)}`).join(', ')}`);
  assert.ok(sides.length > 12 && sides.every((v, i) => i === 0 || v !== sides[i - 1]), `each kick runs along the crest across from the last (${sides.join('')})`);
  assert.ok(fast > 40, `and away from you (${fast.toFixed(0)} units)`);
  assert.ok(mean('buildHigh') > 1.2 && mean('buildNear') > 0.25 && mean('buildSpeed') > 1.2 * mean('groove'), 'a build raises both seas and brings them in');
  assert.ok(Math.max(...seen.breath) < 0.12, `in the breath nothing moves (${Math.max(...seen.breath).toFixed(3)})`);
  assert.ok(fell !== null && fell < 0.35, 'on the hit they fall');
  assert.ok(mean('restHigh') < 0.25 && mean('restOne') > 0.85 && mean('restRuns') < 0.1, 'a break is a flat sea and one wave');
});

ok('no_two_acts_of_the_waves_look_alike', () => {
  const shape = (p) => waves.POSE.map((k, i) => (['high', 'lean', 'gate', 'near', 'wall', 'peak', 'white'].includes(k) ? p[i] : 0));
  const forms = Object.entries({ ...waves.FORMS, groove: waves.PARTS.groove, rest: waves.PARTS.rest });
  for (const [i, [a, p]] of forms.entries()) for (const [b, q] of forms.slice(i + 1)) {
    const far = Math.hypot(...shape(p).map((v, k) => v - shape(q)[k]));
    assert.ok(far > 0.8, `${a} and ${b} are ${far.toFixed(2)} apart`);
  }
});

ok('the_clock_tower_has_a_picture_for_each_part', () => {
  const at = Object.fromEntries(tower.POSE.map((k, i) => [k, i]));
  const place = tower.createPlay(5);
  const seen = {};
  let was = 0;
  let hit = null;
  const shown = [null, null, null];
  play(SONG, {
    plays: [{ step: (Q) => place.step(Q, Math.floor(Q.pos), -9 * Q.now) }], // (the kit's own steps go on in every part, and it flies)
    each({ dt, bar, Q }) {
      const p = place.pose;
      const speed = (place.turn - was) / dt;
      was = place.turn;
      const keep = (k, v) => { (seen[k] ??= []).push(v); };
      const into = Q.pos - Math.floor(Q.pos);
      // (between the snares: they knock the works back)
      if (bar > 6 && bar < 11.5 && Q.snares[0].age > 0.2) {
        if (into > 0.02 && into < 0.36) keep('stands', Math.abs(speed));
        if (into > 0.75 && into < 0.98) keep('goes', speed);
        if (into < 0.04) keep('whole', Math.abs(place.turn - Math.round(place.turn)));
      }
      if (bar > 8 && bar < 11) keep('steps', speed * dt);
      if (bar > 25.5 && bar < 26.9) keep('late', speed * dt);
      if (bar > 27.5 && bar < 27.95) { keep('breath', Math.abs(speed)); keep('noon', place.light[3]); keep('dark', place.light[0]); }
      if (bar > DROP && bar < DROP + 0.2 && place.acts.drop > 0) hit ??= [place.acts.to, p[at.bell], bar];
      if (bar > DROP && bar < DROP + 0.5) keep('free', speed);
      if (bar > 17 && bar < 19.5) {
        keep('rest', Math.abs(speed));
        keep('pend', p[at.pend]);
        const off = place.swing - Q.pos;
        keep('swing', Math.abs(off - Math.round(off)));
      }
      ['bell', 'face', 'stair'].forEach((k, i) => {
        if (p[at[k]] > 0.02 && shown[i] !== null) keep('jump', Math.abs(place.hang[i] - shown[i]));
        shown[i] = p[at[k]] > 0.02 ? place.hang[i] : null;
      });
    },
  });
  const mean = (k) => seen[k].reduce((a, b) => a + b, 0) / seen[k].length;
  const sum = (k) => seen[k].reduce((a, b) => a + b, 0);
  console.log(`   the works go ${mean('goes').toFixed(1)} steps a second before a beat and ${mean('stands').toFixed(2)} after it, ${(sum('steps') / 12).toFixed(2)} a beat, ${(sum('late') / 5.6).toFixed(2)} at the end of a build, ${mean('free').toFixed(1)} a second on the hit`);
  assert.ok(mean('goes') > 1.5 && mean('stands') < 0.15 * mean('goes'), 'the wheels stand between the beats');
  assert.ok(sum('steps') / 12 > 0.9 && sum('steps') / 12 < 1.1, 'and go one step a beat');
  assert.ok(sum('late') / 5.6 > 1.8, 'a build doubles the steps');
  assert.ok(Math.max(...seen.breath) < 0.02 && Math.min(...seen.noon) > 0.93 && Math.max(...seen.dark) < 0.3, `in the breath all stands at twelve, in the dark (${Math.min(...seen.noon).toFixed(2)})`);
  assert.equal(hit?.[0], 'bell');
  assert.ok(mean('free') > 5.5, 'on the hit the works run free');
  assert.ok(seen.jump.length > 300 && Math.max(...seen.jump) < 0.5, `a thing that is there keeps its place (${Math.max(...seen.jump).toFixed(1)})`);
  assert.ok(Math.max(...seen.swing) < 0.005, `the pendulums swing with the beats (${Math.max(...seen.swing).toFixed(3)} off)`);
  assert.ok(mean('rest') < 0.05 && mean('pend') > 0.85, 'in a break they rest, and the pendulums swing');
});

ok('no_two_acts_of_the_tower_look_alike', () => {
  const shape = (p) => tower.POSE.map((k, i) => (['bell', 'stair', 'sphere', 'face', 'days', 'pend'].includes(k) ? p[i] : 0));
  const forms = Object.entries({ ...tower.FORMS, groove: tower.PARTS.groove, rest: tower.PARTS.rest });
  for (const [i, [a, p]] of forms.entries()) for (const [b, q] of forms.slice(i + 1)) assert.ok(Math.hypot(...shape(p).map((v, k) => v - shape(q)[k])) > 0.8, `${a} and ${b}`);
});

for (const [name, word] of [['whirlpool', 'whirl'], ['frozen_waves', 'waves'], ...Object.keys(CLIMBS).map((form) => [`clock_tower_${form}`, `machine:${form}`])]) {
  ok(`the_${name}_in_the_page_s_own_runtime`, () => {
    // (in a process of its own: a page's modules read its address once, when they are loaded)
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, ACTS_SCENE: word }, encoding: 'utf8', timeout: 400000 });
    assert.equal(run.status, 0, run.stderr.split('\n').slice(0, 14).join('\n'));
    process.stdout.write(run.stdout);
  });
}

ok('nothing_is_made_in_a_step', () => {
  assert.deepEqual(madeIn(readFileSync(`${V}proto/act-row.js`, 'utf8'), ['recall', 'tell', 'blend']), []);
});

console.log(`voidgarden-acts2.mjs: ${n} ok`);

/** A place in the page's own world runtime, through the parts and the acts: no material is made again, and the ground the flight keeps over is
 * never under what is drawn there. */
async function inAPage(word) {
  const { sceneOf } = await import('./fixtures/land-scene.mjs');
  const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
  const scene = await sceneOf(word, 8);
  const { ctx, worlds, T, S } = scene;
  scene.fly(0.5);
  const { land, P, s } = worlds.module.probe();
  // the drawn ground round the camera: the sheet's own corners there, no others
  const near = new T.BufferGeometry();
  const patch = (sheet, close) => {
    const from = sheet.geometry.getAttribute('position');
    const at = [];
    for (let i = 0; i < from.count; i++) if (close(from.getX(i), from.getY(i))) at.push(from.getX(i), from.getY(i), from.getZ(i));
    near.setAttribute('position', new T.BufferAttribute(new Float32Array(at), 3));
    const mesh = new T.Mesh(near, sheet.material);
    if (sheet.count > 1) mesh.count = sheet.count;
    mesh.layers.mask = sheet.layers.mask;
    return mesh;
  };
  const mine = () => ctx.scene.children.filter((o) => o.material?.name?.startsWith('land-'));
  const sheet = mine().find((o) => o.userData.plays);
  const { plays } = sheet.userData;
  const ground = patch(sheet, CLOSE[word]);
  const keys = () => mine().map((o) => [o.uuid, o.material.uuid, o.material.version, o.material.customProgramCacheKey()].join());
  const first = keys();
  const gl = createSoftGl({ T, S, width: 64, height: 36 });
  let gap = -Infinity;
  let least = Infinity;
  let closed = null;
  const acts = [];
  /** `seconds` more with the part held. */
  const during = (part_, seconds) => {
    const base = scene.frame;
    for (let i = 0; i < Math.round(seconds * 30); i++) {
      scene.t += 1 / 30;
      const time = scene.t;
      worlds.update({ ...base, dt: 1 / 30, u: { ...base.u, time, loud: 0.6 }, director: { ...base.director, time, beat: (time * base.director.bpm) / 60 }, vj: { part: part_, partHeld: true, level: 1 }, events: i % 15 === 0 ? [{ type: 'kick', amp: 1 }] : [], camera: ctx.camera, caps: ctx.caps });
    }
    assert.deepEqual(keys(), first, `no material is made again in a ${part_}`);
    // the drawn ground round the camera against what the flight reads there
    ctx.camera.updateMatrixWorld(true);
    ground.updateMatrixWorld(true);
    const D = gl.vertices(ground, ctx.camera, ctx.scene);
    const vary = D.prog.vs.outs.find((o) => /At$/.test(o.name));
    const { x, y, z } = ctx.camera.position;
    let seen = 0;
    for (let i = 0; i < D.n * D.inst; i++) {
      const o = i * D.stride + 4 + vary.at;
      const [px, py, pz] = [D.out[o], D.out[o + 1], D.out[o + 2]];
      assert.ok(Number.isFinite(px + py + pz), `${part_}: every corner has a place`);
      const d = Math.hypot(px - x, pz - z);
      if (word === 'waves' && pz < z && Math.abs(px - P.line(pz)) < 2.5 && py > 4 && py < 20) closed ??= `${part_}: water ${py.toFixed(1)} up and ${(z - pz).toFixed(0)} ahead stands in the way`;
      if (d > 14) continue;
      seen++;
      gap = Math.max(gap, py - Math.max(0, land.height(P, s, px, pz)));
      least = Math.min(least, Math.hypot(d, py - y));
    }
    assert.ok(seen > 50);
    acts.push(plays.acts.drop > 0 ? plays.acts.on : part_);
  };
  during('groove', 1);
  during('build', 5);
  for (let i = 0; i < 5; i++) during('drop', i ? 1.94 : 2.5);
  during('break', 3);
  assert.ok(new Set(acts).size >= 6, acts.join());
  assert.ok(gap < 1.2, `the ground drawn is ${gap.toFixed(2)} over what the flight reads`);
  assert.equal(closed, null);
  assert.ok(least > 2.5, `the nearest water is ${least.toFixed(1)} from the camera`);
  console.log(`   ${word}: ${acts.join(', ')}; the drawn ground at most ${gap.toFixed(2)} over what the flight reads, ${least.toFixed(1)} from the camera at the nearest`);
}

/** The clock tower in the page's own world runtime, flown through the parts and the acts: no material is made again, nothing solid comes near the
 * camera, and nothing an act brings stands before the centre piece. */
async function inTheTower(form) {
  const { sceneOf } = await import('./fixtures/kind-scene.mjs');
  const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
  const scene = await sceneOf('machine', 8, { words: `,form:${form}-${form}` });
  const { ctx, worlds, T, S } = scene;
  scene.build(8);
  scene.fly(0.5);
  const { s, made } = worlds.module.probe();
  const { play: plays } = made;
  const mine = () => ctx.scene.children.filter((o) => o.material?.name?.startsWith('kind-'));
  // (every ninth corner of each: enough to know where a thing is)
  const moving = mine().filter((o) => /wheel|planets|gear|chimes|rings|bells|pendulums|window/.test(o.material.name)).map((o) => {
    const thin = new T.BufferGeometry();
    for (const [name, a] of Object.entries(o.geometry.attributes)) {
      const n = Math.floor(a.count / 9);
      const out = new Float32Array(n * a.itemSize);
      for (let k = 0; k < n; k++) for (let d = 0; d < a.itemSize; d++) out[k * a.itemSize + d] = a.array[k * 9 * a.itemSize + d];
      thin.setAttribute(name, new T.BufferAttribute(out, a.itemSize));
    }
    const mesh = new T.Mesh(thin, o.material);
    mesh.count = Math.max(o.count, { bells: 3, pendulums: 6, window: 1 }[o.material.name.slice('kind-machine-'.length)] ?? 0); // (what is not there is not drawn)
    mesh.layers.mask = o.layers.mask;
    mesh.userData.of = o;
    return mesh;
  });
  assert.ok(moving.length >= 5, moving.map((o) => o.material.name).join());
  const keys = () => mine().map((o) => [o.uuid, o.material.uuid, o.material.version, o.material.customProgramCacheKey()].join());
  const first = keys();
  const gl = createSoftGl({ T, S, width: 64, height: 36 });
  const acts = [];
  const shown = {};
  let least = Infinity;
  let nearest = '';
  let before = null;
  let crossed = new Set(); // what was before the centre piece at the last look
  const cam = { ...scene.frame.cam };
  const during = (part_, seconds, looks = 1) => {
    const base = scene.frame;
    const steps = Math.round(seconds * 30);
    for (let i = 0; i < steps; i++) {
      scene.t += 1 / 30;
      const time = scene.t;
      // (it flies on, along the room's own line)
      const x = s.path(cam.z);
      cam.z -= 9 / 30;
      cam.x += s.path(cam.z) - x;
      worlds.update({ ...base, cam, dt: 1 / 30, u: { ...base.u, time, loud: 0.6 }, director: { ...base.director, time, beat: (time * base.director.bpm) / 60 }, vj: { part: part_, partHeld: true, level: 1 }, events: i % 15 === 0 ? [{ type: 'kick', amp: 1 }, { type: 'beat' }] : [] });
      if ((i + 1) % Math.floor(steps / looks) !== 0) continue;
      ctx.camera.position.set(cam.x, cam.y, cam.z);
      ctx.camera.updateMatrixWorld(true);
      const heart = [cam.x, cam.y, cam.z - 23];
      const act = plays.acts.drop > 0.5 ? plays.acts.on : part_;
      acts.push(act);
      const crossing = new Set();
      for (const mesh of moving) {
        const D = gl.vertices(mesh, ctx.camera, ctx.scene);
        const vary = D.prog.vs.outs.find((o) => /At$/.test(o.name));
        const name = mesh.material.name.slice('kind-machine-'.length);
        let seen = 0;
        for (let k = 0; k < D.n * D.inst; k++) {
          const o = k * D.stride + 4 + vary.at;
          const [px, py, pz] = [D.out[o] - cam.x, D.out[o + 1] - cam.y, D.out[o + 2] - cam.z];
          assert.ok(Number.isFinite(px + py + pz), `${act}: every corner of the ${name} has a place`);
          const d = Math.hypot(px, py, pz);
          if (d < least) { least = d; nearest = `${name} in ${act}`; }
          // (the rings turn about the centre piece: they pass before it, thin as they are; a wheel on its way to the stair crosses it in less than half a
          // second: what stands there is there in two looks running, two thirds of a second apart)
          if (name !== 'rings' && pz < 0 && pz > heart[2] - cam.z && Math.hypot(px, py) < 2.4) {
            crossing.add(name);
            if (crossed.has(name)) before ??= `${act}: the ${name} stand before the centre piece, ${(-pz).toFixed(0)} ahead`;
          }
          if (pz < -23 && pz > -60 && Math.abs(px) < 13 && Math.abs(py) < 9) seen++;
        }
        shown[act] = { ...shown[act], [name]: mesh.userData.of.count > 0 ? seen / D.n : 0 };
      }
      crossed = crossing;
    }
    assert.deepEqual(keys(), first, `no material is made again in a ${part_}`);
  };
  during('groove', 1);
  during('build', 4);
  for (let i = 0; i < 7; i++) during('drop', i ? 1.94 : 2.3, 3);
  during('break', 4, 2);
  assert.ok(new Set(acts).size >= 7, acts.join());
  assert.equal(before, null);
  assert.ok(least > 3, `the nearest is ${least.toFixed(1)} from the camera: ${nearest}`);
  // (the tower in pieces builds its stair of three sizes of wheel: any of them, so `gear` is all three)
  const has = (act, name) => {
    const there = Object.entries(shown[act]).reduce((sum, [of, one]) => sum + (of.startsWith(name) ? one : 0), 0);
    assert.ok(there > 0.4, `the ${name} are there in ${act} (${there})`);
  };
  has('bell', 'bells');
  has('face', 'window');
  has('break', 'pendulums');
  has('stair', CLIMBS[form]);
  for (const [act, row] of Object.entries(shown)) for (const [name, one] of [['bells', 'bell'], ['window', 'face'], ['pendulums', 'break']]) if (act !== one) assert.ok(row[name] < 0.05, `no ${name} in ${act}`);
  console.log(`   the tower's ${form}: ${acts.join(', ')}; the nearest ${least.toFixed(1)} from the camera (${nearest})`);
}
