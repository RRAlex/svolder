/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the row of the tunnel (themes/voidgarden/worlds/tunnel-row.js, which keeps the hits, and tsl/tunnel-row.js, which lights a cell by
// them): everything on the wall has a place along the flight, round it and up its height, and the kicks and snares run through the places as waves, in
// step. How lit a cell is, is worked out here by the shader's own words over plain numbers, so a wave that goes wrong in the picture goes wrong here.
// Run: node voidgarden-tunnel-row.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const { ROW, createRow, placeOf, wayOf } = await import(`${WEB}worlds/tunnel-row.js`);
const { NUDGE, rowOf } = await import(`${WEB}tsl/tunnel-row.js`);
const { read, words } = await import('./fixtures/tsl-numbers.mjs');

const { ok } = cases(process.argv[2]);
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const kick = [{ type: 'kick', amp: 1 }];
const snare = [{ type: 'snare', amp: 1 }];
const beat = [{ type: 'beat' }];
const FPS = 240;
const feed = (over) => ({ events: null, push: 'beat', bpm: 120, camZ: -5, live: true, level: 1, loud: 0.8, part: 'groove', ...over });
Object.getPrototypeOf(words.float(0)).oneMinus ??= function oneMinus() { return words.float(1).sub(this); };
const SHADER = rowOf({ S: words, T, u: {} });
/** How lit the shader has a cell by the hits that `row` keeps: [by the kicks, by the snares]. */
function litBy(row, along, round = 0, up = 0) {
  row.write(SHADER);
  return read(SHADER.lit(words.float(along), words.float(round), words.float(up)));
}
/** The beats (at 120 a minute) after a hit at which each cell's voice is highest, the camera standing. */
function peaks(row, events, over, cells, round = 0, up = 0, voice = 0) {
  const best = cells.map(() => [0, -1]);
  row.step(1 / FPS, feed({ ...over, events }));
  for (let i = 0; i < FPS * 2; i++) {
    cells.forEach((c, k) => {
      const out = litBy(row, placeOf(-(c * ROW.unit) - 5), round, up);
      if (out[voice] > best[k][0] + 1e-9) best[k] = [out[voice], (i / FPS) * 2];
    });
    row.step(1 / FPS, feed(over));
  }
  return best;
}

ok('a_place_is_a_cell_of_the_wall_and_stays_with_it', () => {
  assert.equal(placeOf(-5), 0);
  assert.equal(placeOf(-(ROW.unit * 3 + 0.1)), 3 / ROW.cells);
  assert.equal(placeOf(-(ROW.unit * 3 + 9.9)), 3 / ROW.cells, 'one place over a whole cell');
  assert.equal(placeOf(-(ROW.unit * (ROW.cells + 2) + 1)), 2 / ROW.cells, 'and round again');
  for (let z = 0; z > -4000; z -= 7.3) assert.ok(placeOf(z) >= 0 && placeOf(z) < 1);
});

ok('a_kick_runs_from_cell_to_cell_away_from_the_camera_in_equal_steps_of_the_beat', () => {
  const got = peaks(createRow(), kick, {}, [0, 1, 2, 3, 4, 8, 12]);
  const step = ROW.beats / ROW.cells;
  got.forEach(([v, at], k) => {
    const c = [0, 1, 2, 3, 4, 8, 12][k];
    assert.ok(v > 0.5, `cell ${c} lights (${v})`);
    assert.ok(near(at, c * step, 0.02), `cell ${c} at beat ${at}, asked for ${c * step}`);
    assert.ok(near(v, 1 - (ROW.far * c) / ROW.cells, 0.04), `cell ${c} as bright as ${v.toFixed(2)}: a kick tires on its way`);
  });
  assert.ok(near(got[0][1], 0, 0.02) && got[0][0] > 0.95, 'the nearest is lit full on the hit itself');
});

ok('a_cell_keeps_its_step_while_the_camera_flies_on', () => {
  const row = createRow();
  row.step(1 / FPS, feed({ events: kick }));
  let at = -1;
  let best = 0;
  for (let i = 0; i < FPS; i++) {
    const out = litBy(row, placeOf(-ROW.unit * 6 - 5));
    if (out[0] > best + 1e-9) { best = out[0]; at = (i / FPS) * 2; }
    row.step(1 / FPS, feed({ camZ: -5 - (i / FPS) * 80 }));
  }
  assert.ok(near(at, (6 * ROW.beats) / ROW.cells, 0.02), `cell 6 at beat ${at}`);
});

ok('a_build_draws_the_kicks_in_from_the_far_end_and_winds_them', () => {
  const far = peaks(createRow(), kick, { part: 'build' }, [15, 10, 5]);
  assert.ok(far[0][1] < far[1][1] && far[1][1] < far[2][1], 'the farthest first');
  const a = peaks(createRow(), kick, { part: 'build' }, [8], 0)[0][1];
  const b = peaks(createRow(), kick, { part: 'build' }, [8], 0.5)[0][1];
  assert.ok(Math.abs(a - b) > 0.2, 'and one side of the ring after the other');
  const c = peaks(createRow(), kick, { part: 'drop' }, [8], 0)[0][1];
  const d = peaks(createRow(), kick, { part: 'drop' }, [8], 0.5)[0][1];
  assert.ok(near(c, d, 0.02), 'in a drop the whole ring together');
});

ok('a_snare_climbs_the_ring_on_both_sides_and_has_a_voice_of_its_own', () => {
  const at = (round) => peaks(createRow(), snare, {}, [2], round, 0, 1)[0];
  const [floor, right, left, roof] = [at(0), at(0.25), at(0.75), at(0.5)];
  assert.ok(floor[0] > 0.9 && near(floor[1], 0, 0.02), 'the floor on the hit');
  assert.ok(near(right[1], left[1], 0.02) && right[1] > floor[1] && roof[1] > right[1], 'both sides together, the roof last');
  assert.ok(roof[1] <= ROW.climb + ROW.odd + 0.02);
  const quiet = peaks(createRow(), snare, {}, [2], 0, 0, 0)[0];
  assert.equal(quiet[0], 0, 'a snare is not in the kick\'s voice');
});

ok('it_climbs_what_is_high_and_a_beat_without_kicks_still_moves_softly', () => {
  const low = peaks(createRow(), kick, {}, [2], 0, 0)[0][1];
  const high = peaks(createRow(), kick, {}, [2], 0, 1)[0][1];
  assert.ok(near(high - low, ROW.up, 0.02));
  const row = createRow();
  for (let i = 0; i < FPS * 2; i++) row.step(1 / FPS, feed({ loud: 0.2 }));
  const soft = peaks(row, beat, { loud: 0.2 }, [0])[0][0];
  assert.ok(soft > 0.2 && soft < 0.6, `${soft}`);
  const both = createRow();
  both.step(1 / FPS, feed({ events: kick }));
  both.step(1 / FPS, feed({ events: beat }));
  assert.ok(both.kick.age[1] > 50, 'a beat beside its kick is not a second wave');
});

ok('a_cable_that_is_silent_for_two_beats_leaves_the_row_to_the_beats', () => {
  const patch = [{ type: 'patch', amp: 1 }];
  const over = { push: 'patch' };
  const row = createRow();
  row.step(1 / FPS, feed({ ...over, events: patch }));
  const after = (beats) => { for (let i = 0; i < beats * (FPS / 2); i++) row.step(1 / FPS, feed(over)); };
  after(1);
  row.step(1 / FPS, feed({ ...over, events: beat }));
  assert.ok(row.kick.age[0] > 0.9, 'a beat after a hit of the cable the beats are not its waves');
  after(1.5);
  row.step(1 / FPS, feed({ ...over, events: beat }));
  assert.ok(row.kick.age[0] < 0.1 && row.kick.amp[0] > 0.2 && row.kick.amp[0] < 0.7, `softly: ${row.kick.age[0]}, ${row.kick.amp[0]}`);
});

ok('while_its_cable_is_silent_the_row_plays_the_kicks_and_the_snares_of_the_song', () => {
  const row = createRow();
  const over = { push: 'patch', events: [] };
  const wait = (beats, more) => { for (let i = 0; i < beats * (FPS / 2); i++) row.step(1 / FPS, feed({ ...over, ...more })); };
  // the cable speaks: the song's own hits are not the row's, and every second hit of the cable climbs the walls too
  row.step(1 / FPS, feed({ ...over, events: [{ type: 'patch', amp: 1 }] }));
  assert.deepEqual([row.kick.age[0], row.snare.age[0] > 50], [0, true]);
  wait(1);
  row.step(1 / FPS, feed({ ...over, song: [...kick, ...snare] }));
  assert.ok(row.kick.age[0] > 0.9 && row.snare.age[0] > 50, 'the song is not heard beside the cable');
  row.step(1 / FPS, feed({ ...over, events: [{ type: 'patch', amp: 1 }] }));
  assert.deepEqual([row.kick.age[0], row.snare.age[0]], [0, 0]);
  // it is silent for two beats: the song's kicks and snares at their full strength, until it speaks again
  wait(2.2);
  row.step(1 / FPS, feed({ ...over, song: kick }));
  assert.ok(row.kick.age[0] === 0 && row.kick.amp[0] > 0.99);
  wait(0.5);
  row.step(1 / FPS, feed({ ...over, song: [...kick, ...snare] }));
  assert.deepEqual([row.kick.age[0], row.snare.age[0]], [0, 0]);
  wait(0.5);
  row.step(1 / FPS, feed({ ...over, events: [{ type: 'patch', amp: 1 }] }));
  wait(0.5);
  row.step(1 / FPS, feed({ ...over, song: snare }));
  assert.ok(row.snare.age[0] > 0.4, 'it has the row for itself again');
});

ok('still_a_pause_and_a_mute_start_nothing', () => {
  for (const over of [{ level: 0 }, { live: false }]) {
    const row = createRow();
    row.step(1 / FPS, feed({ ...over, events: [...kick, ...snare] }));
    assert.deepEqual(litBy(row, 0), [0, 0]);
  }
  const row = createRow();
  row.step(1 / FPS, feed({ events: kick }));
  const [lit] = litBy(row, 0);
  assert.ok(lit > 0.9);
  for (let i = 0; i < 50; i++) row.step(1 / FPS, feed({ level: 0 }));
  assert.equal(litBy(row, 0)[0], lit, 'Still holds the picture as it stands');
});

ok('the_shader_has_the_same_numbers', () => {
  const ctx = { S, T, u: {} };
  const R = rowOf(ctx);
  assert.equal(rowOf(ctx), R, 'one set for a mount');
  const row = createRow();
  row.step(1 / FPS, feed({ events: kick, camZ: -57 }));
  row.step(0.3, feed({ events: [...kick, ...snare], part: 'build' }));
  row.write(R);
  assert.deepEqual(R.kickAge.value.toArray(), Array.from(row.kick.age));
  assert.deepEqual(R.kickAt.value.toArray(), Array.from(row.kick.at));
  assert.deepEqual(R.kickAmp.value.toArray(), Array.from(row.kick.amp));
  assert.deepEqual(R.snareAge.value.toArray(), Array.from(row.snare.age));
  assert.deepEqual(R.way.value.toArray().slice(0, 2), wayOf('build', row.sections));
  assert.ok(R.lit(S.float(0), S.float(0), S.float(0)).isNode);
});

/** The rule of the row in plain numbers, the picture's shader left out: each hit a wave that dies away, from the cell it began at. */
function ruled({ kick, snare, twist, down }, along, round, up) {
  const part = (x) => x - Math.floor(x);
  const out = [0, 0];
  const high = 1 - Math.abs(round * 2 - 1);
  const climb = (down ? 1 - high : high) * ROW.climb + (Math.round(along * ROW.cells) % 2) * ROW.odd + up * ROW.up;
  for (let i = 0; i < kick.age.length; i++) {
    const way = part((along - kick.at[i]) * Math.sign(kick.amp[i]) + twist * round * 0.5 + NUDGE) - NUDGE;
    const t = kick.age[i] - way * ROW.beats - up * ROW.up;
    if (t >= -1e-4) out[0] += Math.abs(kick.amp[i]) * Math.exp(-t * ROW.fall) * (1 - ROW.far * way);
    const s = snare.age[i] - climb;
    if (s >= -1e-4) out[1] += snare.amp[i] * Math.exp(-s * ROW.fall);
  }
  return out.map((v) => Math.min(1, v));
}

ok('the_shader_lights_every_cell_by_the_rule_whatever_is_played', () => {
  const row = createRow();
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const seen = { drawn: 0, wound: 0, down: 0, lit: 0, all: 0 };
  for (let i = 0; i < 4000; i++) {
    const events = i % 30 === 0 ? [...beat] : [];
    if (rnd() < 0.03) events.push({ type: 'kick', amp: rnd() });
    if (rnd() < 0.02) events.push({ type: 'snare', amp: rnd() });
    if (rnd() < 0.002) events.push({ type: 'section' });
    row.step(1 / 60, feed({ events, camZ: -i * 0.3, loud: 0.6, part: ['groove', 'build', 'break', 'drop'][Math.floor(i / 500) % 4] }));
    seen.drawn += row.kick.amp[0] < 0;
    seen.wound += row.twist > 0;
    seen.down += row.down > 0;
    for (let k = 0; k < 6; k++) {
      const [z, round, up] = [-rnd() * 600, rnd(), rnd()];
      const want = ruled(row, placeOf(z), round, up);
      row.write(SHADER);
      const got = read(SHADER.lit(SHADER.place(words.float(z)), words.float(round), words.float(up)));
      seen.all++;
      seen.lit += want[0] > 0.1 || want[1] > 0.1;
      for (const q of [0, 1]) assert.ok(near(got[q], want[q], 1e-9), `step ${i}, z ${z.toFixed(1)}, round ${round.toFixed(2)}, up ${up.toFixed(2)}: ${got[q]} by the ${q ? 'snares' : 'kicks'}, the rule ${want[q]}`);
    }
  }
  assert.ok(seen.lit > seen.all * 0.2 && seen.drawn > 200 && seen.wound > 200 && seen.down > 200, JSON.stringify(seen));
  for (const [ang, at] of [[0, 0], [Math.PI / 2, 0.25], [Math.PI, 0.5], [-Math.PI / 2, 0.75]]) assert.ok(near(read(SHADER.round(words.float(ang)))[0], at), `round the wall at ${ang}`);
});

console.log(`${n} cases`);
