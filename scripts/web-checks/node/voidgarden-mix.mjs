/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What meets what in the drawn places, in plain node: which place lets in what (themes/voidgarden/proto/mix.js), how the lands play the lights, the towers and the fire
// that come to them (proto/mix-stand.js, proto/grooves-fire.js; when they come is voidgarden-meets.mjs's), and what keeps its colour in a black and white place, and when (proto/mix-noir.js).
//   node voidgarden-mix.mjs [word ...]      (the cases whose names hold one of the words; all with none)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { allocations } from './fixtures/alloc-scan.mjs';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
globalThis.location ??= { search: '' };
const { createNoirPlay, floodAt, LINE, PLACES, ROWS, TURNS } = await import(`${VG}proto/mix-noir.js`);
const { BEAMS, createStand } = await import(`${VG}proto/mix-stand.js`);
const { hiddenOn, letIn, MEETS, mixWord, WAITS } = await import(`${VG}proto/mix.js`);
const { FIRE, ridgeAt, warmOf } = await import(`${VG}proto/grooves-fire.js`);
const { createVoice, rowOf, scratchAt } = await import(`${VG}proto/grooves-play.js`);
const { GAP, HEAD, LABEL_R, RC, RIDGES } = await import(`${VG}proto/grooves-forms.js`);
const { MIDDLE } = await import(`${VG}proto/mood.js`);
const { TURNS: CUTS } = await import(`${VG}proto/grooves-bodies.js`);
const { mulberry } = await import(`${VG}rng.js`);
const { createStairs } = await import(`${VG}proto/stairs-play.js`);
const lands = Object.fromEntries(await Promise.all(['pipes', 'grooves', 'arches', 'stairs', 'whirl'].map(async (name) => [name, (await import(`${VG}proto/${name}.js`)).default])));

const { okLater: ok } = cases(process.argv.slice(2));
const hits = () => Array.from({ length: 3 }, () => ({ at: -99, age: 99, amp: 0, n: -1, lead: 0 }));
/** The song as proto/score.js tells it, at `now`. */
const songAt = (now, more = {}) => ({
  part: 'groove', now, pos: now * 2, bps: 2, bar: Math.floor(now / 2), build: 0, breath: 0, rest: 0, beat: 1, down: 0, level: 1, quiet: false, held: false, form: 0, far: 1,
  drop: { no: 0, on: false, sure: false, at: -99, pos: -99, age: 99 }, fell: { no: 0, on: false, beat: -99 }, kicks: hits(), snares: hits(), hats: hits(),
  mood: MIDDLE, ...more,
});
const bins = (at) => Float32Array.from({ length: 64 }, (_, i) => at(i));

await ok('all_of_it_is_let_in_without_a_word_and_a_word_lets_in_what_it_names', () => {
  assert.deepEqual(mixWord('beacons city'), ['beacons', 'city'], 'a plus sign in an address comes as a space');
  assert.deepEqual(mixWord('beacons+lamps'), ['beacons']);
  assert.deepEqual(mixWord('on'), Object.keys(MEETS));
  assert.deepEqual(mixWord('off'), []);
  for (const no of ['', 'lamps', 'marks', 'city+nothing']) assert.equal(mixWord(no), null, no);
  const all = ['land', 'city', 'beacons', 'objects'];
  for (const [name, places] of Object.entries(MEETS)) {
    for (const place of ['grooves', 'arches', 'pipes', 'stairs', 'waves', 'library']) {
      assert.equal(letIn(name, place), places.includes(place) && !WAITS.includes(name), `${name} in ${place}`);
      assert.equal(letIn(name, place, mixWord(name)), places.includes(place), `${name} in ${place} by its word`);
      assert.equal(letIn(name, place, mixWord('off')), false, `${name} in ${place}: off`);
    }
  }
  assert.deepEqual(hiddenOn('grooves', all), ['land', 'beacons', 'objects']);
  assert.deepEqual(hiddenOn('pipes', all), ['land', 'objects']);
  assert.equal(hiddenOn('waves', all), all, 'a land that has nothing to do for them');
  assert.equal(hiddenOn('grooves', all, mixWord('off')), all, 'off: as if there were none');
  assert.deepEqual(hiddenOn('arches', all, mixWord('city')), all, 'the arches have nothing to do for a city');
  assert.deepEqual(Object.keys(PLACES).sort(), [...MEETS.noir].sort());
});

await ok('every_colour_is_back_on_the_drops_one_and_takes_turns_after_four_bars', () => {
  assert.equal(floodAt(-0.5), 0, 'not before it');
  assert.equal(floodAt(0), 0);
  assert.ok(floodAt(0.65) > 0.4, 'half of them half a beat on');
  for (let b = TURNS.out; b < TURNS.whole; b += 0.25) assert.equal(floodAt(b), 1, `whole at beat ${b}`);
  assert.equal(floodAt(TURNS.whole + 4), 0, 'two bars of black and white');
  assert.equal(floodAt(TURNS.whole + 12), 1, 'and two of colour');
  assert.equal(floodAt(TURNS.whole + 20), 0);
});

await ok('the_breath_takes_all_the_colour_out_and_a_build_lets_more_in', () => {
  const play = createNoirPlay('library');
  const probe = { s: { ref: 0 } };
  play.step(0.02, songAt(1), probe);
  assert.deepEqual([play.flood, play.grow, play.lit], [0, 0, 1]);
  play.step(0.02, songAt(1, { build: 0.5 }), probe);
  const half = play.grow;
  play.step(0.02, songAt(1, { build: 1 }), probe);
  assert.ok(play.grow > half && half > 0);
  play.step(0.02, songAt(1, { breath: 1 }), probe);
  assert.equal(play.lit, 0);
  assert.equal(play.v.length, ROWS);
});

await ok('the_colours_drain_when_the_drop_is_over_and_held_time_holds_them', () => {
  const play = createNoirPlay('library');
  const probe = { s: { ref: 0 } };
  const drop = { no: 1, on: true, sure: true, at: 0, pos: 0, age: 2 };
  play.step(0.02, songAt(2, { drop }), probe);
  assert.equal(play.flood, 1);
  play.step(0.5, songAt(2, { held: true }), probe);
  assert.equal(play.flood, 1, 'held');
  play.step(0.5, songAt(2.5), probe);
  assert.ok(play.flood > 0 && play.flood < 1);
  play.step(1, songAt(3.5), probe);
  assert.equal(play.flood, 0);
});

await ok('the_records_line_goes_where_a_ridge_sounds_more_than_it_does_usually', () => {
  const cut = new Float32Array(RIDGES * CUTS);
  const middle = Math.floor((RC - LABEL_R) / GAP);
  // one ridge is always loud, another begins to sing half way
  for (let t = 0; t < CUTS; t++) { cut[t * RIDGES + middle - 3] = 0.6; cut[t * RIDGES + middle + 2] = 0.05; }
  const P = { side: 1, line: () => 0, play: { turned: 0 } };
  const s = { x: 0, y: 0, z: 0 };
  const play = createNoirPlay('grooves');
  let z = 0;
  const go = (units) => { for (let i = 0; i < units; i++) { z -= 1; s.z = z; play.step(1 / 15, songAt(-z / 15), { P, s, made: { cut } }); } };
  go(400);
  for (let t = 0; t < CUTS; t++) cut[t * RIDGES + middle + 2] = 0.7;
  go(16); // (it goes over on a beat)
  assert.equal(play.v[2][0], LABEL_R + (middle + 2 + 0.5) * GAP, 'the line goes over to the new voice');
  assert.equal(play.v[2 + (LINE.knots - 1 >> 2)][3], LABEL_R + (middle - 3 + 0.5) * GAP, 'and what it drew before stays drawn');
});

await ok('the_line_follows_a_soft_song_as_it_does_a_loud_one_and_goes_on_moving_when_it_falls', () => {
  // seven ridges, each with a level of its own that drifts; the song at `level(beat)`
  const walk = (level, seed) => {
    const random = mulberry(seed);
    const voice = createVoice({ middle: 20, side: 7, slow: 0.05 });
    const cut = new Float32Array(CUTS * RIDGES);
    const own = Array.from({ length: 15 }, () => random());
    const at = [];
    for (let k = 0; k < 1200; k++) {
      const pos = k / 6;
      if (k % 6 === 0) for (let q = 0; q < 15; q++) own[q] = own[q] * 0.6 + random() * 0.4;
      const turn = k * 0.01;
      for (let q = -7; q <= 7; q++) cut[rowOf(turn - 0.006) + 20 + q] = own[q + 7] * level(Math.floor(pos));
      voice.step(cut, turn, pos);
      at.push(voice.q);
    }
    return at;
  };
  const moves = (at, from = 0, to = at.length) => at.slice(from, to).filter((q, i) => i > 0 && q !== at[from + i - 1]).length;
  let [same, all, fallen] = [0, 0, 0];
  for (let seed = 1; seed <= 12; seed++) {
    const [loud, soft] = [walk(() => 1, seed), walk(() => 0.08, seed)];
    loud.forEach((q, k) => { all++; same += q === soft[k]; });
    // loud for a hundred beats, then a tenth of that: the ten beats after the fall
    fallen += moves(walk((beat) => (beat < 100 ? 1 : 0.1), seed), 600, 660);
  }
  assert.ok(same / all > 0.97, `the same ridge in ${((100 * same) / all).toFixed(1)} % of the steps`);
  assert.ok(fallen / 12 >= 2, `${(fallen / 12).toFixed(1)} moves in the ten beats after the song falls`);
  // and with nothing to hear it stays
  assert.equal(moves(walk(() => 0, 5)), 0);
});

await ok('the_head_of_the_line_stands_while_the_disc_turns_back_for_a_scratch', () => {
  const cut = new Float32Array(RIDGES * CUTS).fill(0.4);
  const P = { side: 1, line: () => 0, play: { turned: 0 } };
  const s = { x: 0, y: 0, z: 0 };
  const play = createNoirPlay('grooves');
  const step = LINE.step / RC;
  let disc = null;
  let [before, scratched] = [null, 0];
  const row = play.v[1];
  for (let i = 0; i < 240; i++) {
    // (four beats a cut, at the page's sixty frames a second)
    const beat = i / 30;
    s.z -= 0.5;
    P.play.turned = scratchAt(beat % 4, 4);
    const was = disc;
    disc = -s.z / RC + P.play.turned + HEAD;
    play.step(1 / 60, songAt(beat / 2), { P, s, made: { cut } });
    const head = play.key + row[1]; // how far the line is drawn, knots
    if (before !== null) {
      // (it follows the disc, and never goes against it)
      const turned = (disc - was) / step;
      assert.ok(Math.abs(head - before) <= Math.abs(turned) + 1e-9 && (head - before) * turned >= -1e-9, `at beat ${beat.toFixed(2)} the line is ${(head - before).toFixed(2)} of a knot longer, the disc turned ${turned.toFixed(2)}`);
      if (disc < was) scratched++;
    }
    if (disc / step >= play.key) assert.ok(row[1] < 1 && Math.abs(head - disc / step) < 1e-9, 'while the disc runs on it is the needle\'s place');
    before = head;
  }
  assert.ok(scratched > 10, `the disc turned back in ${scratched} frames`);
});

await ok('the_canyon_fills_as_fast_at_any_frame_rate_and_not_at_all_in_held_time', () => {
  const cut = new Float32Array(RIDGES * CUTS);
  const P = { side: 1, line: () => 0, play: { turned: 0 }, forms: ['canyon', 'canyon'], deep: 1 };
  const height = (fps, until) => {
    const s = { x: 0, y: 0, z: 0, form: 0 };
    const play = createNoirPlay('grooves');
    const go = (from, to) => { for (let i = Math.round(from * fps) + 1; i <= Math.round(to * fps); i++) { s.z = -(i / fps) * 30; play.step(1 / fps, songAt(i / fps), { P, s, made: { cut } }); } };
    cut.fill(0);
    go(0, 1);
    cut.fill(0.8);
    go(1, 1 + until[0]);
    cut.fill(0);
    go(1 + until[0], 1 + until[0] + until[1]);
    const v = play.v[1][2];
    play.step(0, songAt(3, { held: true }), { P, s, made: { cut } });
    assert.equal(play.v[1][2], v, 'held');
    return v;
  };
  for (const until of [[0.2, 0], [0.5, 0.2]]) {
    const [slow, quick] = [height(30, until), height(120, until)];
    assert.ok(Math.abs(slow - quick) < 0.12 * Math.max(slow, quick), `${slow.toFixed(2)} at 30 frames a second, ${quick.toFixed(2)} at 120`);
  }
});

await ok('in_the_canyon_the_colour_fills_the_cut_as_high_as_the_voice_is_loud', () => {
  const fill = (v, form) => {
    const cut = new Float32Array(RIDGES * CUTS).fill(v);
    const P = { side: 1, line: () => 0, play: { turned: 0 }, forms: [form, form], deep: 1 };
    const s = { x: 0, y: 0, z: 0, form: 0 };
    const play = createNoirPlay('grooves');
    for (let i = 1; i < 60; i++) { s.z = -i / 2; play.step(1 / 30, songAt(i / 30), { P, s, made: { cut } }); }
    return play.v[1][2];
  };
  assert.ok(fill(0.8, 'canyon') > fill(0.2, 'canyon') * 1.8);
  assert.equal(fill(0.8, 'hills'), 0);
});

await ok('in_the_machine_the_first_and_the_third_beat_have_a_colour_of_their_own', () => {
  const play = createNoirPlay('machine');
  const at = (beat) => { play.step(1 / 30, songAt((beat + 0.2) * 60 / 120), { kit: {}, s: { x: 0, y: 0, z: 0 } }); return play.v[0]; };
  assert.deepEqual([4, 5, 6, 7].map((beat) => at(beat)[2]), [1, 0, 2, 0]);
  assert.ok(at(5)[0] > at(4)[0] && at(8)[0] < at(7)[0], 'the bar runs down the hall and begins again');
});

await ok('the_kick_lights_the_left_of_the_lute_the_snare_the_right_and_both_run_off', () => {
  const play = createNoirPlay('instrument');
  const probe = { s: { z: 0, axisX: 0, path: () => 0 } };
  const at = (age) => {
    const song = songAt(1);
    song.kicks[0] = { at: 1 - age, age, amp: 0.8, n: 3, lead: 0 };
    song.snares[0] = { at: 1 - age, age, amp: 0.8, n: 1, lead: 0 };
    play.step(0.02, song, probe);
    return [play.v[0].slice(), play.v[2].slice()];
  };
  const [kick, snare] = at(0.1);
  assert.ok(kick[0] < 0 && snare[0] > 0);
  assert.ok(kick[2] > 0.5);
  const [later] = at(0.6);
  assert.ok(later[1] > kick[1] + 30 && later[2] < kick[2]);
  assert.equal(at(3)[0][2], 0, 'gone');
});

await ok('what_keeps_its_colour_is_told_in_the_same_rows_every_frame', () => {
  const src = readFileSync(new URL(`${VG}proto/mix-noir.js`, import.meta.url), 'utf8');
  const hands = src.slice(src.indexOf('const HANDS = {'), src.indexOf('export function createNoirPlay'));
  assert.ok(hands.length > 1000, 'the places are there to be read');
  // (the heads of the methods take their arguments apart, which makes nothing)
  assert.deepEqual(allocations(hands.replace(/^const HANDS = \{$/m, '').replace(/^ {2}\w+\(.*\) \{/gm, '')), []);
  const cut = new Float32Array(RIDGES * CUTS).fill(0.4);
  const s = { x: 1, y: 2, z: 0, ref: 4, form: 0, axisX: 0, path: () => 0 };
  const line = () => 0;
  const land = lands.whirl;
  const whirl = land.plan(5, line, mulberry(4811), undefined, MIDDLE);
  const probes = {
    grooves: { P: { side: 1, line, play: { turned: 0 }, forms: ['canyon', 'hills'], deep: 1 }, s, made: { cut } }, library: { s }, machine: { s, kit: { m: { hero: [1, 2, 3] } } },
    instrument: { s, made: { words: ['lute'] } }, whirl: { P: Object.assign(whirl, { line }), s, land }, clouds: { P: { line, play: { lights: () => [0, 1, 2, 3].map(() => ({ x: 0, z: 0, power: 1, size: 1 })) } }, s },
  };
  for (const [place, probe] of Object.entries(probes)) {
    const play = createNoirPlay(place);
    const rows = play.v.slice();
    for (let i = 0; i < 40; i++) { s.z -= 3; play.step(1 / 30, songAt(i / 30), probe); }
    assert.ok(play.v.every((row, k) => row === rows[k] && row.length === 4 && row.every(Number.isFinite)), place);
    assert.ok(play.v.some((row) => row.some((x) => x !== 0)), `${place} says something`);
  }
});

await ok('the_colour_goes_through_the_works_a_step_on_each_beat', () => {
  const play = createNoirPlay('machine');
  const probe = { s: { x: 0, y: 0, z: 0 }, kit: { m: {} } };
  const front = (pos) => { play.step(0.02, songAt(pos / 2), probe); return play.v[0][0]; };
  assert.ok(front(4.9) < front(5.9) && front(5.9) < front(6.9) && front(6.9) < front(7.9));
  assert.ok(front(8.4) < front(7.9), 'and begins again with the bar');
  assert.equal(front(5.6), front(5.9), 'it stands between two beats');
});

const FIRST = { pipes: 'organ', grooves: 'rows', arches: 'strings', stairs: 'shafts' };
/** A visit to `name` in the build `form` where `thing` has come, `much(t)` of it, played for `seconds`: `(stand, its parts)`, with `hear(song, t)` writing the song of each step. */
function visit(name, form, { thing = FIRST[name], much = () => 1, seconds = 3, level = 1, loud = () => 0.7, hear = () => {}, look = () => {} } = {}) {
  const line = (z) => Math.sin(z / 150) * 6;
  const P = Object.assign(lands[name].plan(5, line, mulberry(4811), [form, form], MIDDLE), { mood: MIDDLE, forms: [form, form], line });
  const s = { x: 0, y: 8, z: -30, t: 0, form: 0, far: 1 };
  const song = songAt(0, { level });
  const kit = { song, pulse: { bins: bins(loud), level, silent: false, kicks: song.kicks, bass: 0.5, counts: [0, 0, 0], swing: 0 }, over: {} };
  const made = {};
  if (name === 'grooves') made.cut = Float32Array.from({ length: RIDGES * CUTS }, (_, i) => loud(i % RIDGES));
  const vector = () => ({ v: [], set(...v) { this.v = v; }, setComponent(i, v) { this.v[i] = v; } });
  if (name === 'arches') made.torch = { arch: { array: [vector(), vector(), vector()] }, at: { array: [vector(), vector(), vector()] }, way: { array: [vector(), vector(), vector()] }, round: { value: vector() } };
  if (name === 'stairs') made.stairs = { table: createStairs({ seed: 5 }).table.map((_, i) => (i % 4 ? 0 : loud(i / 4))) }; // (what a pool plays)
  let now = 0;
  const stand = createStand(name, { P, s, kit, made, level: (what) => (what === thing ? much(now) : 0) });
  for (let i = 1; i <= seconds * 60; i++) {
    const t = i / 60;
    now = t;
    Object.assign(song, { now: t, pos: t * 2, bar: Math.floor(t / 2) });
    hear(song, t);
    s.z = -30 - 15 * t;
    s.t = t;
    P.play?.step?.(song, kit.pulse, s);
    stand.step({ dt: 1 / 60 });
    look(stand, song, s, P);
  }
  return { stand, song, s, P, made };
}
const whole = (beams, what) => {
  assert.equal(beams.length, BEAMS, what);
  for (const b of beams) for (const key of ['x', 'y', 'z', 'yaw', 'el', 'h', 'w', 'end', 'level', 'f']) assert.ok(Number.isFinite(b[key]), `${what}: ${key}`);
};
const sum = (rows, key) => rows.reduce((a, b) => a + b[key], 0);

await ok('a_land_that_has_nothing_to_do_for_them_has_no_stand', () => {
  for (const name of ['waves', 'whirl', 'clouds', 'garden', 'library']) assert.equal(createStand(name, { P: {}, s: {}, kit: {}, made: {} }), null);
});

await ok('all_the_light_a_land_holds_is_dark_at_the_level_0', () => {
  for (const [name, form] of [['pipes', 'cliffs'], ['arches', 'nave'], ['stairs', 'broken']]) {
    const { stand } = visit(name, form, { level: 0 });
    whole(stand.beams, name);
    assert.ok(stand.beams.every((b) => b.level === 0), name);
  }
});

await ok('what_has_not_come_is_not_there_and_what_comes_grows', () => {
  const amount = { organ: (st) => sum(st.beams, 'level'), town: (st) => sum(st.towers, 'above'), rows: (st) => sum(st.towers, 'above'), fire: (st) => st.fire.power, strings: (st) => sum(st.beams, 'level'), lamps: (st) => sum(st.beams, 'level'), shafts: (st) => sum(st.beams, 'level') };
  for (const [thing, [land, form]] of Object.entries({ organ: ['pipes', 'cliffs'], town: ['pipes', 'cliffs'], rows: ['grooves', 'hills'], fire: ['grooves', 'hills'], strings: ['arches', 'nave'], lamps: ['arches', 'nave'], shafts: ['stairs', 'broken'] })) {
    const [none, some, all] = [0, 0.5, 1].map((v) => amount[thing](visit(land, form, { thing, much: () => v }).stand));
    assert.equal(none, 0, `${thing}: none of it`);
    assert.ok(some > all * 0.2 && some < all * 0.8, `${thing}: ${some.toFixed(1)} of ${all.toFixed(1)} half way`);
  }
  // (nor does a searchlight that has gone leave its light on the stones)
  const { made } = visit('arches', 'nave', { thing: 'lamps', much: (t) => (t < 1.5 ? 1 : 0) });
  assert.ok(made.torch.at.array.every((v) => v.w === 0));
});

await ok('the_organs_pipes_grow_and_shine_with_their_band', () => {
  const [low, high] = [0.25, 0.9].map((v) => visit('pipes', 'cliffs', { loud: () => v }).stand.beams);
  whole(high, 'pipes');
  assert.ok(sum(high, 'level') > sum(low, 'level') * 1.5, 'brighter');
  assert.ok(sum(high, 'h') > sum(low, 'h') * 1.2, 'taller');
});

await ok('a_row_of_towers_comes_up_at_the_needle_on_each_beat_as_high_as_its_ridge_is_loud', () => {
  const seen = [];
  const { stand } = visit('grooves', 'hills', { seconds: 6, loud: (i) => (i % 2 ? 0.8 : 0.3), look: (st) => seen.push(st.towers.length) });
  assert.ok(seen.at(-1) > seen[60], 'more of them with every beat');
  const heights = stand.towers.map((t) => t.above);
  assert.ok(Math.max(...heights) > 20 && Math.min(...heights) < Math.max(...heights) / 3, `${Math.min(...heights).toFixed(1)} to ${Math.max(...heights).toFixed(1)}`);
  assert.equal(visit('grooves', 'hills', { seconds: 3, loud: () => 0.02 }).stand.towers.length, 0, 'none where nothing sounds');
});

await ok('no_tower_stands_on_the_ridges_under_the_flight', () => {
  visit('grooves', 'hills', { seconds: 6, look: (st, song, s, P) => {
    for (const t of st.towers) if (Math.abs(t.z - s.z) < 12) assert.ok(Math.abs(t.x - P.line(s.z)) > 9, `${(t.x - P.line(s.z)).toFixed(1)} beside the flight`);
  } });
});

await ok('a_shaft_stands_out_of_a_pool_that_plays_and_none_out_of_a_still_one', () => {
  const lit = (form, v) => { const { stand } = visit('stairs', form, { loud: () => v }); whole(stand.beams, form); return sum(stand.beams, 'level'); };
  assert.ok(lit('broken', 0.9) > 1);
  assert.equal(lit('broken', 0.05), 0, 'at rest');
  for (const form of ['steps', 'well', 'terraces']) assert.equal(lit(form, 0.9), 0, `${form}: no sea for them to come out of`);
});

await ok('the_towers_belong_to_the_hills_and_the_fire_to_the_hills_and_the_canyon', () => {
  for (const form of ['hills', 'canyon', 'wax', 'broken']) {
    assert.equal(visit('grooves', form, { seconds: 4 }).stand.towers.length > 0, form === 'hills', form);
    assert.equal(visit('grooves', form, { seconds: 4, thing: 'fire' }).stand.fire.power > 0, form === 'hills' || form === 'canyon', form);
  }
});

const fires = (form, of = {}) => visit('grooves', form, { thing: 'fire', ...of });
await ok('the_fire_is_as_high_as_the_loudest_ridge_is_loud_and_a_kick_throws_it_up', () => {
  const top = (stand) => Math.max(...stand.fire.flames.map((f) => f[3]));
  const [low, high] = [0.3, 0.8].map((v) => top(fires('hills', { loud: () => v }).stand));
  assert.ok(high > low * 1.8 && high > 15 && high < FIRE.high * 1.6, `${low.toFixed(1)} and ${high.toFixed(1)}`);
  const kick = (song, t) => { const age = t - 2.8; song.kicks[0] = { at: 2.8, age, amp: age >= 0 ? 1 : 0, n: 1, lead: 0 }; };
  const [still, hit] = [() => {}, kick].map((hear) => top(fires('hills', { seconds: 2.92, loud: () => 0.8, hear }).stand));
  assert.ok(hit > still * 1.15, `${still.toFixed(1)}, on a kick ${hit.toFixed(1)}`);
  const breath = fires('hills', { loud: () => 0.8, hear: (song, t) => { song.breath = t > 2 ? 1 : 0; } }).stand;
  assert.ok(breath.fire.power < 0.35 * fires('hills', { loud: () => 0.8 }).stand.fire.power, 'it ducks when the song holds its breath');
});

await ok('it_burns_on_the_ridge_that_sings_and_its_coals_are_the_tune_just_played', () => {
  const needle = Math.floor((ridgeAt(0) - LABEL_R) / GAP);
  // one ridge is always a little loud; half way another begins to sing
  let now = 0;
  const P = {};
  const { stand } = fires('hills', { seconds: 5, loud: () => 0, look: (st, song, s, plan) => { now = song.now; Object.assign(P, plan); }, hear: () => {} });
  assert.equal(stand.fire.power < 0.1, true, 'nothing sings, hardly any fire');
  const cut = new Float32Array(RIDGES * CUTS);
  const line = () => 0;
  const plan = { ...P, line, play: P.play };
  const s = { x: 0, y: 8, z: 0, t: 0, form: 0, far: 1 };
  const song = songAt(0);
  const kit = { song, pulse: {}, over: {} };
  const own = createStand('grooves', { P: plan, s, kit, made: { cut }, level: (what) => (what === 'fire' ? 1 : 0) });
  const go = (seconds) => { for (let i = 0; i < seconds * 60; i++) { now += 1 / 60; Object.assign(song, { now, pos: now * 2 }); s.z -= 15 / 60; own.step({ dt: 1 / 60 }); } };
  for (let t = 0; t < CUTS; t++) cut[t * RIDGES + needle - 2] = 0.5;
  go(6);
  assert.ok(Math.abs(own.fire.coals[0][0] - ridgeAt(-2)) < 0.1);
  for (let t = 0; t < CUTS; t++) cut[t * RIDGES + needle + 2] = 0.85;
  go(2);
  assert.ok(Math.abs(own.fire.coals[0][0] - ridgeAt(2)) < 0.5, 'it runs over to the new voice');
  assert.ok(Math.abs(own.fire.coals.at(-3)[0] - ridgeAt(-2)) < 0.1, 'and what burnt before lies where it was sung');
  const rs = own.fire.coals.map((c) => c[0]);
  for (let i = 1; i < rs.length; i++) assert.ok(Math.abs(rs[i] - rs[i - 1]) < 0.75 * Math.abs(ridgeAt(2) - ridgeAt(-2)), 'it runs, it does not jump');
  const heat = own.fire.coals.map((c) => c[1]);
  assert.ok(heat[0] > 0.5 && heat.at(-1) < 0.05, 'the coals cool as they ride by');
  own.fire.flames.forEach((f) => assert.ok(f.every(Number.isFinite)));
});

await ok('it_burns_in_the_warmest_hue_the_scene_has_and_never_in_a_pale_one', () => {
  const near = (a, b) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 0.12), `${a.map((v) => v.toFixed(2))} for ${b}`);
  near(warmOf([[0.97, 0.88, 0.84], [0.08, 0.51, 0.88], [0.03, 0.84, 0.63]]), [1, 0.34, 0.05]); // cream among blue and sea green: orange
  near(warmOf([[0.77, 0.7, 1], [0.46, 0.65, 0.18], [1, 0.46, 0.03]]), [1, 0.47, 0.05]);
  near(warmOf([[0.99, 0.78, 0.86], [0.09, 0.78, 0.57], [0.42, 0.85, 0]]), [1, 0.05, 0.41]);
  for (const grey of [[0, 0, 0], [0.5, 0.5, 0.5], [1, 1, 1]]) assert.ok(warmOf([grey, grey, grey]).every((v) => v >= 0 && v <= 1), `${grey}`);
  assert.deepEqual(warmOf([[0.5, 0.5, 0.5], [0, 0.2, 0.9]]).map((v) => v > 0.5), [false, false, true], 'a grey has no hue to burn in');
});

await ok('in_the_canyon_it_stands_on_the_floor_of_the_groove_ahead_and_no_flame_reaches_the_flight', () => {
  for (const form of ['hills', 'canyon']) {
    fires(form, { seconds: 4, loud: () => 0.9, look: (st, song, s, P) => {
      for (const f of st.fire.flames) if (f[5] > 0) {
        assert.ok(s.z - f[2] > 25, `${form}: a flame ${(s.z - f[2]).toFixed(1)} ahead`);
        if (form === 'canyon') assert.ok(Math.abs(f[0] - P.line(f[2])) < 12, 'in the groove');
      }
    } });
  }
});

await ok('the_arches_are_strung_up_to_their_stone_and_no_string_is_lit_far_off', () => {
  const { stand, s } = visit('arches', 'nave');
  whole(stand.beams, 'arches');
  const lit = stand.beams.filter((b) => b.level > 0.05);
  assert.ok(lit.length > 10);
  for (const b of lit) assert.ok(b.h > 10 && s.z - b.z < 190 && b.z < s.z + 1);
});

// ---------------------------------------------------------------- black and white in a drawn place, over the real layer and keeper (no GPU)

const T = await import(`${VG}vendor/three.webgpu.js`);
const S = await import(`${VG}vendor/three.tsl.js`);
const { atmosphereLayer } = await import(`${VG}layers/atmosphere.js`);
const { createLayers } = await import(`${VG}layers.js`);
const { LIGHTS } = await import(`${VG}layers/atmo/noir.js`);
const BASE = createLayers(bareGpu(T, S, 'webgl2'), { seed: 1 }).ctx;

/** The library in black and white: the layer forced to noir, a renderer that only says what it was asked. */
function library(guests = null) {
  const ctx = Object.create(BASE);
  if (guests) ctx.guests = guests;
  ctx.world = { kind: 'library', place: 'library' };
  ctx.chainTextures = { depth: new T.DepthTexture(4, 4) };
  const compiles = []; // each compile ahead: the meshes it was handed, and its end
  let compiling = null;
  ctx.air = {
    keep: null,
    compile(draw, wanted = null) {
      if (wanted && !wanted()) return Promise.resolve();
      compiling = [];
      draw();
      const made = { meshes: compiling };
      compiling = null;
      const done = new Promise((resolve) => { made.end = resolve; });
      compiles.push(made);
      return done;
    },
  };
  /** Every compile ahead that runs ends. */
  const settle = async () => {
    for (const c of compiles) c.end();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  };
  ctx.camera = new T.PerspectiveCamera(60, 1.6, 0.1, 500);
  ctx.score = songAt(1);
  ctx.u = { ...BASE.u, colA: { value: new T.Color(1, 0, 0.1) }, colB: { value: new T.Color(0, 1, 0.1) }, colAccent: { value: new T.Color(0, 0.1, 1) } };
  ctx.env = Object.fromEntries(LIGHTS.map((name) => [name, { value: new T.Color() }]));
  const drawn = []; // each picture of the things that keep their colour: the meshes in it
  const targets = new Set();
  const clears = new Set();
  const size = { w: 1280, h: 800 };
  ctx.gpu = {
    renderer: {
      getDrawingBufferSize: (v) => v.set(size.w, size.h), getClearColor: (c) => { clears.add(c); return c; }, getClearAlpha: () => 1, setClearColor() {},
      setRenderTarget: (t) => { if (t) targets.add(t); }, render: (scene) => (compiling ?? drawn[drawn.push([]) - 1]).push(...scene.children.filter((m) => m.visible)),
    },
  };
  let meshes = [];
  const probe = { place: 'library', s: { ref: 0 }, made: { get objects() { return meshes; } } };
  ctx.placed = () => probe;
  const layer = atmosphereLayer(ctx, { asked: guests ? null : 'noir' });
  /** A world's meshes, as a build makes them: two that keep their colour and one that does not. */
  const stand = () => {
    meshes = ['kind-library-pages', 'kind-library-loose', 'kind-library-shelf'].map((name) => {
      const m = new T.MeshBasicNodeMaterial();
      m.positionNode = S.positionLocal;
      const mesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), m);
      mesh.name = name;
      return mesh;
    });
    return meshes;
  };
  /** One visit's first frame: the lights as the sky writes them, then the atmosphere. */
  const visit = (wfx) => {
    layer.setWfx(wfx);
    layer.build(3);
    for (const name of LIGHTS) ctx.env[name].value.setRGB(0.9, 0.2, 0.1);
    layer.update({ dt: 1 / 60, budget: { wfx } });
  };
  const grey = () => { const c = ctx.env.horC.value; return Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) < 0.01; };
  return { ctx, layer, visit, grey, stand, drawn, targets, clears, compiles, settle, size };
}

await ok('a_drawn_place_has_its_keeper_with_the_effects_and_grey_lights_without', async () => {
  const page = library();
  page.stand();
  page.visit(true);
  assert.notEqual(page.ctx.atmo.post, page.ctx.atmo.identity, 'the pass is on');
  assert.equal(typeof page.ctx.air.keep, 'function', 'and the keeper');
  assert.equal(page.grey(), false, 'the lights keep their colours, the pass takes them out of the picture');
  page.ctx.air.keep();
  await page.settle();
  page.ctx.air.keep();
  assert.deepEqual(page.drawn.at(-1).map((m) => m.geometry.type), ['BoxGeometry', 'BoxGeometry'], 'the two that keep their colour are drawn again');
  // the budget shed the effects: the pass and the keeper made before are still there, and neither runs
  page.visit(false);
  assert.equal(page.ctx.atmo.post, page.ctx.atmo.identity, 'no pass');
  assert.equal(page.ctx.air.keep, null, 'nothing extra is drawn');
  assert.equal(page.grey(), true, 'the lights are written grey');
  page.visit(true);
  assert.equal(typeof page.ctx.air.keep, 'function', 'and the keeper is back with the effects');
  assert.equal(page.grey(), false);
});

await ok('the_pass_reads_the_picture_of_what_keeps_its_colour', () => {
  const page = library();
  page.stand();
  page.visit(true);
  assert.equal(typeof page.ctx.air.keep, 'function', 'the keeper');
  page.ctx.air.keep();
  const pictures = [...page.targets].map((t) => t.texture);
  assert.equal(pictures.length, 1, 'the keeper drew into its own target');
  const read = new Set();
  const out = page.ctx.atmo.post(S.vec4(0.5, 0.4, 0.3, 1), S.float(0));
  out.traverse((node) => { if (node.isTextureNode) read.add(node.value); });
  assert.ok(read.has(pictures[0]), 'the pass reads it');
  assert.ok(read.has(page.ctx.chainTextures.depth), 'and where each thing stands, by the depth');
});

/** How often each of the twins' materials was freed. */
const freed = (meshes) => {
  const n = meshes.map(() => 0);
  meshes.forEach((m, i) => m.material.addEventListener('dispose', () => { n[i] += 1; }));
  return () => n.slice();
};

await ok('the_keepers_materials_are_compiled_ahead_of_their_first_draw_and_let_go_with_the_visit', async () => {
  const page = library();
  page.stand();
  page.visit(true);
  page.ctx.air.keep();
  assert.equal(page.compiles.length, 1, 'compiled ahead');
  assert.equal(page.compiles[0].meshes.length, 2, 'both of them');
  assert.deepEqual(page.drawn.at(-1), [], 'none is drawn before its program is made');
  page.ctx.air.keep();
  assert.equal(page.compiles.length, 1, 'once');
  await page.settle();
  page.ctx.air.keep();
  const twins = page.drawn.at(-1);
  assert.deepEqual(twins, page.compiles[0].meshes, 'then they are drawn');
  const frees = freed(twins);
  // the visit ends: its materials go with it, and the next one has its own
  page.visit(false);
  assert.deepEqual(frees(), [1, 1], 'let go');
  page.stand();
  page.visit(true);
  page.ctx.air.keep();
  assert.deepEqual(page.drawn.at(-1), [], 'nothing of the old meshes is drawn');
  assert.equal(page.compiles.length, 2);
  const later = freed(page.compiles[1].meshes);
  // it ends while its programs are being made: a compile reads its materials to the end
  page.visit(false);
  assert.deepEqual(later(), [0, 0], 'held while the compile runs');
  await page.settle();
  assert.deepEqual(later(), [1, 1], 'then let go, though nobody waits for it');
  page.stand();
  page.visit(true);
  page.ctx.air.keep();
  await page.settle();
  page.ctx.air.keep();
  assert.equal(page.drawn.at(-1).length, 2);
  assert.ok(page.drawn.at(-1).every((m) => !twins.includes(m)));
});

await ok('made_ahead_it_is_the_next_places_own_not_the_one_on_show', () => {
  for (const [here, next] of [['library', 'whirl'], [null, 'clouds'], ['whirl', 'library']]) {
    const guests = { name: null, level: 0, of: () => 'noir' };
    const page = library(guests);
    page.stand();
    page.ctx.world = { kind: here ?? 'ground', place: here };
    page.layer.build(1);
    page.layer.update({ dt: 1 / 60, budget: { wfx: true } });
    const made = page.layer.prepare(next, 7, { budget: { wfx: true } }, next);
    assert.equal(made?.name, 'noir', `${next}: made while ${here} is on show`);
    page.ctx.world = { kind: next, place: next };
    guests.name = 'noir';
    page.layer.build(7);
    assert.equal(page.ctx.atmo.post, made.post, 'the visit takes it');
    page.layer.update({ dt: 1 / 60, budget: { wfx: true } });
    assert.ok(page.ctx.atmo.hooked(`noir in ${next}`), `${next} has its own`);
    assert.equal(page.ctx.atmo.post, page.ctx.atmo.hooked(`noir in ${next}`).hook, `${next} after ${here}`);
  }
});

await ok('the_picture_goes_grey_only_once_what_keeps_its_colour_can_be_drawn', async () => {
  const guests = { name: 'noir', level: 0 };
  const page = library(guests);
  page.stand();
  page.visit(true);
  const frame = (n = 1) => { for (let i = 0; i < n; i++) { page.layer.update({ dt: 1 / 60, budget: { wfx: true } }); page.ctx.air.keep(); } return page.ctx.atmo.k; };
  frame();
  assert.equal(page.compiles.length, 1, 'compiled from the first frame on');
  guests.level = 0.6; // the song has called it in while the programs are still being made
  assert.equal(frame(120), 0, 'the colours stay');
  await page.settle();
  const first = frame();
  assert.ok(first > 0 && first < 0.05, `then they go, not at once: ${first}`);
  assert.equal(frame(120), 0.6, 'as far as the song asks');
  // from there on it follows the song, and a thing that comes into the world later holds nothing up
  guests.level = 0.2;
  assert.equal(frame(), 0.2);
  page.stand();
  guests.level = 0.21;
  assert.ok(frame(5) > 0.2);
  // a compile that never ends keeps it away for a few seconds, no longer
  const other = library(guests);
  guests.level = 0;
  other.stand();
  other.visit(true);
  guests.level = 1;
  for (let i = 0; i < 60 * 12; i++) { other.layer.update({ dt: 1 / 60, budget: { wfx: true } }); other.ctx.air.keep(); }
  assert.equal(other.ctx.atmo.k, 1);
});

await ok('it_comes_into_a_room_without_a_sky_too_where_no_weather_does', async () => {
  for (const name of ['noir', 'snow']) {
    const page = library({ name, level: 1 });
    page.ctx.airy = () => 0;
    page.ctx.world.off = ['sky'];
    page.stand();
    page.visit(true);
    assert.equal(page.ctx.atmo.name, name, 'the guest');
    const frame = (n) => { for (let i = 0; i < n; i++) { page.layer.update({ dt: 1 / 60, budget: { wfx: true } }); page.ctx.air.keep?.(); } };
    frame(1);
    await page.settle();
    frame(180);
    if (name === 'noir') assert.equal(page.ctx.atmo.k, 1, 'all the way to black and white');
    else assert.equal(page.ctx.atmo.root.visible, false, 'no snow falls in the room');
  }
});

await ok('a_compile_that_ends_after_its_visit_brings_nothing_of_it_back', async () => {
  const page = library();
  page.stand();
  page.visit(true);
  page.ctx.air.keep();
  page.visit(false);
  page.stand();
  page.visit(true);
  await page.settle();
  page.ctx.air.keep();
  assert.deepEqual(page.drawn.at(-1), [], 'the old meshes stay out');
  assert.equal(page.compiles.length, 2);
  await page.settle();
  page.ctx.air.keep();
  assert.equal(page.drawn.at(-1).length, 2);
});

await ok('the_keepers_target_keeps_its_size_while_a_compile_reads_it', async () => {
  const page = library();
  page.stand();
  page.visit(true);
  page.ctx.air.keep();
  const [target] = page.targets;
  assert.deepEqual([target.width, target.height], [640, 400], 'half the picture');
  page.size.w = 640;
  page.ctx.air.keep();
  assert.equal(target.width, 640, 'as the compile found it');
  await page.settle();
  page.ctx.air.keep();
  assert.equal(target.width, 320);
});

await ok('the_keepers_target_and_materials_are_freed_with_the_atmosphere', async () => {
  const page = library();
  page.stand();
  page.visit(true);
  page.ctx.air.keep();
  await page.settle();
  page.ctx.air.keep();
  const frees = freed(page.drawn.at(-1));
  const [target] = page.targets;
  let gone = 0;
  target.addEventListener('dispose', () => { gone += 1; });
  page.visit(false);
  assert.deepEqual([gone, ...frees()], [0, 1, 1], 'a visit that ends frees its materials');
  page.visit(true);
  page.layer.dispose();
  assert.deepEqual([gone, ...frees()], [1, 1, 1]);
});

await ok('the_keeper_asks_for_the_clear_colour_with_one_colour', async () => {
  const page = library();
  page.stand();
  page.visit(true);
  for (let i = 0; i < 4; i++) page.ctx.air.keep();
  await page.settle();
  for (let i = 0; i < 4; i++) page.ctx.air.keep();
  assert.equal(page.clears.size, 1, `${page.clears.size} colours`);
});

assert.ok(n > 0, 'no such case');
console.log(`voidgarden-mix.mjs: ${n} ok`);
