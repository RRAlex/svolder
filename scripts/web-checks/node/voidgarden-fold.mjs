/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the ground that folds up (themes/voidgarden/layers/fold-plan.js, fold.js, tsl/fold.js, and the city that
// goes with it, city-plan.js `blocksOf`): the bend keeps lengths and shapes and leaves the ground at the camera alone; a
// fold begins on a build's downbeat, or on a phrase line of a song that has none, is up in eight bars, goes flat within a
// quarter second of the drop or of the next line, past level once, and lies down when no drop comes; Calm raises a wall and no
// more, Still nothing; a pause, a hidden tab and a scene's end leave no bent land; the camera never jumps but on the drop; the
// scene stays for its fold; one city visit in six folds, none with the blobs; the bent copies add no texture and no binding to
// any layer, on both renderers' shaders; and a visit without a fold makes nothing.
// Run: node voidgarden-fold.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { bareGpu, writerOf } from './fixtures/bare-gpu.mjs';
import { songOf, stepFeed } from './fixtures/vj-songs.mjs';
import { cases } from './tally.mjs';

const ROOT = process.env.VOIDGARDEN ?? '../../../bins/svolderd/web/themes/voidgarden';
globalThis.location = { search: '' };
const P = await import(`${ROOT}/layers/fold-plan.js`);
const C = await import(`${ROOT}/layers/city-plan.js`);
const { pickLiquid } = await import(`${ROOT}/layers/liquid-kinds.js`);
const { createTerrain } = await import(`${ROOT}/layers/land.js`);
const { BUDGET } = await import(`${ROOT}/budget.js`);
const { FOLD } = P;

const { okLater: ok } = cases(process.argv[2]);
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} is not ${b}`);
const EYE = { x: 2, y: 5, z: -400 };
const BPM = 120;
const DT = 1 / 60;

const flat = { turn: 0, waveR: 0, waveH: 0 };
const at = (u, x, y, z) => ({ ...P.foldPoint(EYE, u, x, y, z) });

await ok('the_bend_keeps_lengths_and_leaves_the_ground_at_the_camera', () => {
  for (const turn of [0, 0.4, 1.3, 2.2, FOLD.peak, -0.2]) {
    const u = { ...flat, turn };
    // nothing moves up to the hinge
    for (const z of [EYE.z + 60, EYE.z, EYE.z - FOLD.hinge]) {
      const p = at(u, 7, 3, z);
      near(p.y, 3, 1e-9, 'height at the hinge');
      near(p.z, z, 1e-9, 'place at the hinge');
    }
    // the sheet is as long as the land it was
    let run = 0;
    let was = at(u, 0, 0, EYE.z);
    for (let d = 0.25; d <= 260; d += 0.25) {
      const p = at(u, 0, 0, EYE.z - d);
      run += Math.hypot(p.y - was.y, p.z - was.z);
      was = p;
      if (d % 20 === 0) near(run, d, 0.01, `length to ${d} at ${turn}`);
    }
  }
  // the full angle hangs the land over the camera, its towers pointing down
  const u = { ...flat, turn: FOLD.peak };
  const over = at(u, 0, 0, EYE.z - FOLD.hinge - FOLD.radius * FOLD.peak - 20);
  const top = at(u, 0, 10, EYE.z - FOLD.hinge - FOLD.radius * FOLD.peak - 20);
  near(over.y, FOLD.radius * 2, 4, 'the land overhead');
  assert.ok(top.y < over.y - 9.5, 'a tower hangs');
});

await ok('the_matrix_is_the_bend_and_keeps_shapes', () => {
  const u = { turn: 1.9, waveR: 60, waveH: 4 };
  for (const z of [EYE.z - 5, EYE.z - 40, EYE.z - 90, EYE.z - 170]) {
    const m = P.foldMatrix(EYE, u, 12, z);
    const by = (x, y, w) => [
      m[0] * x + m[4] * y + m[8] * w + m[12], m[1] * x + m[5] * y + m[9] * w + m[13], m[2] * x + m[6] * y + m[10] * w + m[14],
    ];
    const foot = by(12, 0, z);
    const p = at(u, 12, 0, z);
    near(foot[0], p.x, 1e-6, 'x');
    near(foot[1], p.y, 1e-6, 'y');
    near(foot[2], p.z, 1e-6, 'z');
    // a tower's corner stays where it is on the tower
    const corner = by(14, 9, z + 3);
    near(Math.hypot(corner[0] - foot[0], corner[1] - foot[1], corner[2] - foot[2]), Math.hypot(2, 9, 3), 1e-6, 'its shape');
  }
});

/** A clock fed bar after bar: `until(beat, over)` steps it there; `seen(state, beat)` sees every step. */
function driver(over = {}) {
  const fold = P.createFold();
  let beat = 0;
  const base = {
    dt: DT, bpm: BPM, part: 'groove', partBars: 0, pendingDrop: false, dropped: false, room: 12, ok: true, busy: false, quiet: false, level: 1,
    ...over,
  };
  let began = 0;
  let part = 'groove';
  return {
    fold,
    state: fold.state,
    get beat() { return beat; },
    until(to, more = {}, seen = null) {
      while (beat < to - 1e-9) {
        beat += (DT * BPM) / 60;
        const input = { ...base, ...more, beat };
        if (input.part !== part) {
          part = input.part;
          began = beat;
        }
        input.partBars = (beat - began) / 4;
        fold.step(input);
        seen?.(fold.state, beat);
      }
      return fold.state;
    },
  };
}
const build = { part: 'build' };
const warned = { part: 'build', pendingDrop: true };
const drop = { part: 'drop', dropped: true };

await ok('it_rises_with_the_build_and_snaps_flat_on_the_drop', () => {
  const d = driver();
  d.until(8.1);
  assert.equal(d.state.on, false);
  d.until(11.9, build);
  assert.equal(d.state.on, false, 'not before a bar line');
  d.until(12.1, build);
  assert.equal(d.state.phase, 'rise');
  assert.ok(d.state.owns, 'the scene stays');
  let high = 0;
  d.until(12 + FOLD.bars * 2, build, (s) => { high = Math.max(high, s.turn); });
  assert.ok(d.state.turn > 0.2 && d.state.turn < FOLD.peak * 0.65, `half way up: ${d.state.turn}`);
  d.until(48.3, build, (s) => {
    assert.ok(s.turn >= high - 0.12, 'it does not fall back');
    high = Math.max(high, s.turn);
  });
  near(d.state.turn, FOLD.peak, 0.12, 'the full angle');
  assert.equal(d.state.hush, 0);
  // the windows are out before the drop, which falls on the bar line
  d.until(51.8, warned);
  assert.equal(d.state.phase, 'rise');
  assert.equal(d.state.hush, 1, 'the windows are out');
  d.until(52.02, warned);
  assert.equal(d.state.phase, 'snap');
  assert.equal(d.state.hush, 0);
  assert.ok(d.state.flash > 0.9, 'every window lights');
  let level = null;
  let low = 0;
  let turns = 0;
  let side = 1;
  d.until(60, drop, (s) => {
    if (level === null && Math.abs(s.turn) < 0.05 * FOLD.peak) level = s.age;
    low = Math.min(low, s.turn);
    if (Math.abs(s.turn) > 0.02 && Math.sign(s.turn) !== side) {
      side = Math.sign(s.turn);
      turns++;
    }
  });
  assert.ok(level > 0.1 && level < 0.27, `flat after ${level} s`);
  assert.ok(low < -0.03 && low > -0.4, `past level: ${low}`);
  assert.ok(turns <= 2, `it rings ${turns} times`);
  assert.equal(d.state.on, false);
  assert.equal(d.state.turn, 0);
  assert.equal(d.state.waveH, 0);
  assert.ok(d.state.owns, 'the scene stays for the drop');
  d.until(52 + FOLD.after * 4 + 8, drop);
  assert.equal(d.state.owns, false, 'and goes on after it');
  assert.equal(d.state.folds, 1);
});

await ok('a_drop_without_a_warning_snaps_at_once', () => {
  const d = driver();
  d.until(4.1);
  d.until(30.5, build);
  assert.equal(d.state.phase, 'rise');
  d.until(30.54, drop);
  assert.equal(d.state.phase, 'snap');
});

await ok('it_begins_only_where_it_can_end', () => {
  for (const [what, no] of Object.entries({
    room: { room: FOLD.room - 1 }, ready: { ok: false }, busy: { busy: true }, still: { level: 0 }, quiet: { quiet: true }, pending: { pendingDrop: true },
  })) {
    const d = driver();
    d.until(4.1);
    d.until(40, { ...build, ...no });
    assert.equal(d.state.on, false, what);
  }
  // a build that is well under way is left alone, and a build has one fold
  const late = driver();
  late.until(4.1);
  late.until(4 + FOLD.late * 4 + 6, { ...build, ok: false });
  late.until(60, build);
  assert.equal(late.state.on, false, 'late');
});

/** A groove on a phrase grid: the visit begins `from` bars into a phrase; `seen` tells what is asked of each step. */
function phrased(from = 0, over = {}) {
  const d = driver(over);
  const step = d.fold.step;
  d.fold.step = (input) => step({ ...input, grid: Math.floor(input.beat / 4) + from });
  return d;
}

await ok('a_song_without_a_build_folds_it_from_one_phrase_line_to_the_next', () => {
  const d = phrased();
  d.until(31.9);
  assert.equal(d.state.on, false, 'not before a phrase line');
  d.until(32.1);
  assert.equal(d.state.phase, 'rise', 'it begins on the line');
  assert.ok(d.state.owns, 'the scene stays');
  d.until(63.8);
  assert.equal(d.state.phase, 'rise');
  assert.ok(d.state.turn > FOLD.peak * 0.9, `it is up at the end of the phrase: ${d.state.turn}`);
  assert.equal(d.state.hush, 0, 'no drop is coming: the windows stay lit');
  d.until(64.02);
  assert.equal(d.state.phase, 'snap', 'the next line brings it down');
  assert.ok(d.state.flash > 0.9);
  d.until(64 + FOLD.after * 4 - 2);
  assert.ok(d.state.owns, 'the scene stays for what follows');
  d.until(200);
  assert.equal(d.state.owns, false);
  assert.equal(d.state.folds, 1, 'once a visit');
});

await ok('it_falls_after_eight_bars_where_the_phrases_count_has_lost_one_too', () => {
  // (that count goes by the beats that were heard, and now and then a bar line has none)
  const d = driver();
  const { step } = d.fold;
  d.fold.step = (input) => {
    const at = Math.floor(input.beat / 4);
    return step({ ...input, grid: at < 11 ? at : at - 1 });
  };
  d.until(32.1);
  assert.equal(d.state.phase, 'rise');
  d.until(63.8);
  assert.equal(d.state.phase, 'rise');
  d.until(64.02);
  assert.equal(d.state.phase, 'snap');
});

await ok('a_phrase_line_takes_it_only_where_it_can_be_seen_whole', () => {
  // not in the visit's first bars: the next line has it
  const d = phrased(8 - FOLD.settles + 1);
  d.until((FOLD.settles - 1) * 4 + 0.1);
  assert.equal(d.state.on, false, 'the scene has only just come');
  d.until((FOLD.settles + 7) * 4 + 0.1);
  assert.equal(d.state.phase, 'rise');
  for (const [what, no] of Object.entries({
    room: { room: FOLD.room - 1 }, ready: { ok: false }, busy: { busy: true }, still: { level: 0 }, quiet: { quiet: true }, pending: { pendingDrop: true },
    breakdown: { part: 'break' }, opening: { part: 'newtrack' },
  })) {
    const e = phrased(0, no);
    e.until(100);
    assert.equal(e.state.on, false, what);
  }
  // a page that hears no grid waits for a build
  const e = driver();
  e.until(100);
  assert.equal(e.state.on, false);
});

await ok('what_the_song_does_meanwhile_takes_it_over', () => {
  // a build: it stays up for the drop
  const d = phrased();
  d.until(44);
  d.until(80, build);
  assert.equal(d.state.phase, 'rise', 'no phrase line brings it down in a build');
  d.until(80.05, drop);
  assert.equal(d.state.phase, 'snap');
  // (and that build has had its fold: what lays it down does not let another begin in it)
  const again = phrased();
  again.until(44);
  again.until(46, build);
  again.until(52, { ...build, ok: false });
  assert.equal(again.state.on, false);
  again.until(80, build);
  assert.equal(again.state.folds, 1);
  // that build ends without a drop, or a breakdown comes: it lies down
  const e = phrased();
  e.until(44);
  e.until(56, build);
  e.until(56.1);
  assert.equal(e.state.phase, 'lay');
  const f = phrased();
  f.until(48);
  f.until(48.1, { part: 'break' });
  assert.equal(f.state.phase, 'lay');
  // a drop at once
  const g = phrased();
  g.until(50);
  g.until(50.05, drop);
  assert.equal(g.state.phase, 'snap');
  // a line that comes too early (the grid begins anew with a section) leaves it to rise
  const h = phrased();
  h.until(40);
  let { q } = h.state;
  assert.ok(q < 0.3);
  const { step } = h.fold;
  step({ dt: DT, beat: 44.01, bpm: BPM, part: 'groove', partBars: 2, room: 12, ok: true, level: 1, grid: 0 });
  assert.equal(h.state.phase, 'rise');
  ({ q } = h.state);
  assert.ok(q > 0.2);
});

await ok('without_a_drop_it_lies_down', () => {
  const d = driver();
  d.until(4.1);
  d.until(44, build);
  let was = d.state.turn;
  d.until(44 + FOLD.layBars * 4 + 0.3, { part: 'groove' }, (s) => {
    assert.ok(s.turn <= was + 1e-9 && was - s.turn < 0.12, 'gently');
    was = s.turn;
  });
  assert.equal(d.state.on, false);
  assert.equal(d.state.owns, false);
  // what takes the visit's means away lays it down in seconds
  const e = driver();
  e.until(4.1);
  e.until(40, build);
  e.until(40 + ((FOLD.layS + 0.1) * BPM) / 60, { ...build, ok: false });
  assert.equal(e.state.on, false);
});

await ok('a_pause_waits_then_lets_it_down_and_a_hidden_tab_leaves_it_flat', () => {
  const d = driver();
  d.until(4.1);
  d.until(20, build);
  const { q } = d.state;
  d.until(20 + ((FOLD.quietS - 0.2) * BPM) / 60, { ...build, quiet: true });
  near(d.state.q, q, 1e-9, 'it waits');
  assert.equal(d.state.phase, 'rise');
  d.until(20 + ((FOLD.quietS + FOLD.layS + 0.4) * BPM) / 60, { ...build, quiet: true });
  assert.equal(d.state.on, false);
  const e = driver();
  e.until(4.1);
  e.until(30, build);
  assert.ok(e.state.turn > 1);
  e.fold.step({ dt: 20, beat: 70, bpm: BPM, part: 'build', partBars: 3, room: 9, ok: true, level: 1 });
  assert.equal(e.state.on, false);
  assert.equal(e.state.turn, 0);
  e.fold.cut();
  assert.equal(e.state.folds, 0);
});

await ok('calm_raises_a_wall_and_lays_it_down_softly', () => {
  const d = driver({ level: 0.5 });
  d.until(4.1);
  let high = 0;
  d.until(44, build, (s) => { high = Math.max(high, s.turn); });
  assert.ok(high <= FOLD.calm + 0.05 && high > FOLD.calm - 0.1, `calm: ${high}`);
  let was = d.state.turn;
  d.until(60, drop, (s) => {
    assert.ok(s.turn >= 0, 'never past level');
    assert.ok(was - s.turn < 0.05, 'no snap');
    assert.equal(s.waveH, 0);
    was = s.turn;
  });
  assert.equal(d.state.on, false);
});

await ok('the_camera_moves_with_weight_and_jumps_nowhere_but_on_the_drop', () => {
  const cam = { x: 0, y: 5, z: -400, lookX: 3, lookY: 4.6, lookZ: -430, roll: 0.03, fov: 58, aspect: 1.78 };
  assert.equal(P.aimFold(cam, P.createFold().state), cam, 'a flat land leaves the camera as it is');
  // degrees in a 60th of a second: while it rises or lies down, and as it falls back on the drop
  for (const [level, most, fall] of [[1, 0.5, 2], [0.5, 0.3, 0.6]]) {
    const d = driver({ level });
    let was = P.pitchOf(cam);
    let high = 0;
    const look = (s) => {
      const now = P.pitchOf(P.aimFold(cam, s));
      assert.ok(Math.abs(now - was) < (s.phase === 'snap' ? fall : most), `${now - was} degrees in a step (${s.phase})`);
      was = now;
      high = Math.max(high, now);
    };
    d.until(4.1, {}, look);
    d.until(51.9, build, look);
    if (level === 1) assert.ok(high > 25 && high < 33, `it looks up: ${high}`);
    else assert.ok(high > 10 && high < 18, `Calm: ${high}`);
    d.until(80, drop, look);
    near(was, P.pitchOf(cam), 0.01, 'and back');
  }
});

await ok('the_standing_land_shuts_out_a_low_sun', () => {
  const low = { x: 0.2, y: 0.25, z: -0.95 };
  const behind = { x: 0, y: 0.5, z: 0.86 };
  assert.equal(P.skyShut(low, EYE, 0), 0);
  assert.ok(P.skyShut(low, EYE, 1.2) > 0.95);
  assert.ok(P.skyShut(behind, EYE, 1.2) < 0.05);
  assert.ok(P.skyShut({ x: 0, y: 1, z: 0 }, EYE, FOLD.peak) > 0.9, 'overhead at the full angle');
});

const envOf = (seed, t = createTerrain(seed)) => {
  return {
    kind: 'ground', heightAt: (x, z, o = 3) => t.height(x, z, o), riverX: t.riverX, riverS: t.riverS, flightX: t.groundX ?? t.riverX,
  };
};

await ok('one_city_visit_in_six_folds', () => {
  let drawn = 0;
  for (let seed = 0; seed < 20000; seed++) if (P.foldDraw(seed)) drawn++;
  near(drawn / 20000, FOLD.share, 0.01, 'the draw');
  // the city visits, and those of them that can fold
  let cities = 0;
  let can = 0;
  for (let seed = 0; seed < 1200; seed++) {
    const city = C.pickCity(seed, 'ground');
    if (!city.on) continue;
    const t = createTerrain(seed);
    if (!C.settleCity(city, envOf(seed, t)).city.on) continue;
    cities++;
    if (!pickLiquid(seed, 'ground', true, 'webgpu').shown && P.landFolds(t)) can++;
  }
  near((can / cities) * FOLD.share, 1 / 6, 0.02, 'the share');
});

await ok('its_city_is_denser_stands_on_dry_land_and_stays_under_the_bend', () => {
  let seen = 0;
  for (const seed of [21, 42, 60, 70, 225, 228, 230, 308]) {
    const land = createTerrain(seed);
    if (!P.landFolds(land)) continue;
    const env = envOf(seed, land);
    const plain = C.settleCity(C.pickCity(seed, 'ground', 'on'), env);
    const grand = C.settleCity({ ...C.pickCity(seed, 'ground', 'on'), grand: true }, env);
    if (!plain.city.on || !grand.city.on) continue;
    seen++;
    const list = [...grand.cells.values()].flat();
    assert.ok(list.length > [...plain.cells.values()].flat().length * 2, `seed ${seed}: ${list.length} towers`);
    for (const t of list) {
      assert.ok(t.base + t.h < C.BLOCKS.top + 0.01, 'none meets the land across the bend');
      assert.ok(Math.abs(t.x - env.flightX(t.z)) >= C.LANE.land, 'the flight is clear');
      assert.ok(env.heightAt(t.x, t.z, 4) > 0, 'on dry land');
    }
    // the same seed gives the same city
    assert.deepEqual([...C.settleCity({ ...C.pickCity(seed, 'ground', 'on'), grand: true }, env).cells.values()].flat(), list);
  }
  assert.ok(seen >= 3);
});

await ok('only_the_towers_by_water_are_reflected', () => {
  let missed = 0;
  let wets = 0;
  let all = 0;
  for (const seed of [225, 228, 300, 354]) {
    const env = envOf(seed, createTerrain(seed));
    const list = [...C.settleCity({ ...C.pickCity(seed, 'ground', 'on'), grand: true }, env).cells.values()].flat();
    let wet = 0;
    for (const t of list) {
      all++;
      if (t.wet) { wet++; continue; }
      // looked at far more closely, the way to the flight is dry
      let water = false;
      for (let far = 10; far <= 150 && !water; far += 7) {
        const x = env.flightX(t.z + far) - t.x;
        for (let k = 0.05; k < 0.55 && !water; k += 0.02) water = env.heightAt(t.x + x * k, t.z + far * k, 4) < 0;
      }
      if (water) missed++;
    }
    wets += wet;
    console.log('   ', JSON.stringify({ seed, towers: list.length, wet }));
  }
  assert.ok(missed < all * 0.06, `${missed} of ${all} stand by water and are not reflected`);
  assert.ok(wets > 0 && wets < all * 0.8, `${wets} of ${all}`);
});

/** Songs of `kind` through the page's own feed, every scene a visit that can fold. */
async function played(kind, songs, bars) {
  const { createFeed } = await import(`${ROOT}/scene-wire.js`);
  const tally = { scenes: 1, folds: 0, snaps: 0, cut: 0, stood: 0, laid: 0 };
  for (let seed = 1; seed <= songs; seed++) {
    const song = songOf(kind, { seed, bars });
    const feed = createFeed({ force: null });
    const fold = P.createFold();
    const input = {};
    let scene = null;
    for (const step of song.steps(60)) {
      const { state } = feed.director;
      const events = stepFeed(feed, step, { keep: fold.state.owns });
      if (scene !== null && scene !== state.seed) {
        if (fold.state.on) tally.cut++;
        if (fold.state.on && fold.state.phase !== 'lay') tally.stood++;
        fold.cut();
        tally.scenes++;
      }
      scene = state.seed;
      P.foldInput({ dt: step.dt, director: state, events, vj: feed.vj.V, u: { loud: 0.5 }, cues: {} }, input);
      input.ok = true;
      const was = fold.state.phase;
      const { folds } = fold.state;
      fold.step(input);
      if (fold.state.folds !== folds) tally.folds++;
      if (fold.state.phase !== was && fold.state.phase === 'snap') tally.snaps++;
      if (fold.state.phase !== was && fold.state.phase === 'lay') tally.laid++;
    }
  }
  return tally;
}

await ok('the_scene_stays_for_its_fold', async () => {
  const tally = await played('edm', 12, 144);
  console.log('   ', JSON.stringify(tally));
  assert.ok(tally.folds >= 8, 'builds fold');
  assert.ok(tally.snaps >= tally.folds * 0.7, 'most end on their drop');
  assert.equal(tally.cut, 0, 'no scene ends under a fold');
});

await ok('a_song_that_only_goes_on_folds_too', async () => {
  const tally = await played('flat', 6, 160);
  console.log('   ', JSON.stringify(tally));
  assert.ok(tally.folds >= tally.scenes * 0.4, 'many of its scenes do');
  // (its first bars pass for a build that no drop ends: one fold a song lies down as its scene goes)
  assert.ok(tally.snaps >= tally.folds - 6, 'and it falls on the next phrase line');
  assert.equal(tally.stood, 0, 'no scene ends under a standing land');
});

/** The layers in node, on three's own shader builders: a visit driven for `frames` frames. */
async function stage(tier) {
  const T = await import(`${ROOT}/vendor/three.webgpu.js`);
  const S = await import(`${ROOT}/vendor/three.tsl.js`);
  const { createLayers } = await import(`${ROOT}/layers.js`);
  const { createRig } = await import(`${ROOT}/motion.js`);
  const compiled = [];
  const gpu = bareGpu(T, S, tier, { caps: { compute: tier === 'webgpu' }, compile: (scene) => { compiled.push(...scene.children); return Promise.resolve(); } });
  const layers = createLayers(gpu, { seed: 0, centre: 'sphere' });
  const { ctx } = layers;
  ctx.drawn = true;
  let n = 0;
  const run = async (seed, frames, over = {}) => {
    const rig = createRig({ seed });
    const director = { seed, beat: 0, bpm: BPM, section: 'build', groove: { energy: 0.7 } };
    for (let i = 0; i < frames; i++) {
      n++;
      director.beat = n / 30;
      rig.step(DT, {
        motion: 'full', features: { loud: 0.5, bass: 0.5 }, cues: {}, director, events: [], aspect: 16 / 9, terrain: ctx.terrain,
      });
      layers.update({
        t: n * DT, dt: DT, cam: rig.cam, u: { ...rig.u, light: 1, loud: 0.5, bass: 0.5 }, events: [], director, section: 'build', cues: {},
        looping: true, seed, live: { silent: false }, budget: { wfx: true, vjfx: true, water: 1, rings: 1, flora: 1 }, ...over,
      });
      for (let k = 0; k < 6; k++) await null;
    }
  };
  const write = writerOf(T, tier);
  /** The material's program: its code, its bindings and the bytes of its uniforms. */
  const program = (mesh, material) => {
    const b = write(mesh, { ...ctx, material });
    const own = b.getBindings().filter((g) => g.name === 'object').flatMap((g) => g.bindings);
    return {
      code: b.vertexShader + b.fragmentShader,
      bindings: own.length,
      textures: own.filter((x) => x.isSampledTexture).length,
      bytes: own.reduce((sum, x) => sum + (x.isUniformsGroup ? x.byteLength : 0), 0),
      varyings: b.varyings.length,
    };
  };
  return { T, layers, ctx, run, program, compiled, fold: layers.list.find((l) => l.name === 'fold') };
}

const shownOf = (ctx) => {
  const out = [];
  ctx.scene.traverse((o) => { if (o.material) out.push([o, o.material]); });
  return out;
};
const FOLDS = 228; // a seed whose city visit folds
const PLAIN = 42;

for (const tier of ['webgpu', 'webgl2']) {
  await ok(`the_layers_wear_bent_copies_and_give_them_back_${tier}`, async () => {
    const { layers, ctx, run, program, compiled, fold } = await stage(tier);
    layers.build(PLAIN, 'ground');
    await run(PLAIN, 90);
    assert.equal(fold.probe().visit, false);
    assert.equal(fold.probe().nodes, null, 'a visit without a fold makes nothing');
    assert.equal(fold.probe().compiles, 0);
    assert.ok(shownOf(ctx).every(([, m]) => !m.contextNode), 'and wears nothing');

    layers.build(FOLDS, 'ground');
    assert.equal(ctx.fold.visit, true);
    await run(FOLDS, 10);
    const before = new Map(shownOf(ctx));
    await run(FOLDS, 80);
    const p = fold.probe();
    assert.ok(p.worn && p.ready, 'the copies are on');
    // everything that stands on the land and is drawn is bent
    for (const name of ['land', 'river', 'flora', 'beacons', 'marks', 'city']) {
      layers.list.find((l) => l.name === name).object.traverse((o) => {
        if (!o.material || !o.visible || o.count === 0 || o.renderOrder === 20) return;
        assert.ok(o.material.contextNode, `${name}: a ${o.type} is not bent`);
      });
    }
    const keys = new Set();
    for (const r of fold.racks()) {
      if (!r.worn) continue;
      // the renderer files a mesh drawn many times by its own id: a copy compiled under another is built again as it goes on
      const twin = compiled.find((o) => o !== r.mesh && o.material === r.worn.material);
      assert.equal(twin.uuid, r.mesh.uuid, 'compiled under the id it is drawn by');
      assert.ok(r.mesh.count === undefined || twin.count > 1, 'as one of many');
      const own = program(r.mesh, r.own);
      const bent = program(r.mesh, r.worn.material);
      keys.add(bent.code);
      assert.notEqual(own.code, bent.code);
      assert.equal(bent.textures, own.textures, 'no texture more');
      assert.equal(bent.bindings, own.bindings, 'no binding more');
      assert.ok(bent.bytes - own.bytes <= 224, `${bent.bytes - own.bytes} bytes of uniforms`);
      assert.ok(bent.varyings - own.varyings <= 2);
    }
    const land = layers.list.find((l) => l.name === 'land').object.children[0];
    const own = program(land, ctx.land.parked()[0].material);
    const bent = program(land, land.material);
    assert.equal(bent.textures, own.textures, 'the land samples no more');
    assert.equal(bent.bindings, own.bindings);
    assert.ok(keys.size <= 16, `${keys.size} programs`);

    // the visit ends: every layer has its own back
    layers.build(PLAIN, 'ground');
    await run(PLAIN, 3);
    for (const [mesh, material] of shownOf(ctx)) {
      assert.ok(!material.contextNode, 'a bent copy is left');
      const was = before.get(mesh);
      if (was && was.isNodeMaterial && layers.list.find((l) => l.name === 'flora').object.children.includes(mesh)) assert.equal(material, was);
    }
    assert.equal(fold.probe().copies, 0);
    layers.dispose();
  });
}

await ok('what_comes_into_sight_while_the_copies_are_compiled_gets_one_too', async () => {
  const { T, layers, ctx, run, fold } = await stage('webgpu');
  layers.build(FOLDS, 'ground');
  await run(FOLDS, 10);
  // a tree out of sight as the first copies are made, and a card that takes its time over them
  const own = new T.MeshStandardNodeMaterial();
  const tree = new T.Mesh(new T.BoxGeometry(1, 1, 1), own);
  tree.visible = false;
  ctx.riders.push({ mesh: tree });
  let done = null;
  const held = new Promise((resolve) => { done = resolve; });
  ctx.gpu.compile = () => held;
  await run(FOLDS, 70);
  assert.ok(fold.probe().compiles > 0 && !fold.probe().worn, 'they are on their way');
  tree.visible = true;
  await run(FOLDS, 3);
  done();
  await run(FOLDS, 5);
  assert.ok(fold.probe().worn, 'the land does not wait for the tree for good');
  assert.ok(tree.material !== own && tree.material.contextNode, 'and the tree bends with it');
});

await ok('nothing_folds_on_a_phone', async () => {
  const was = globalThis.matchMedia;
  globalThis.matchMedia = (q) => ({ matches: q === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
  try {
    const { layers, ctx, run, fold } = await stage('webgpu');
    layers.build(FOLDS, 'ground');
    await run(FOLDS, 60);
    assert.equal(ctx.fold.visit, false);
    assert.equal(ctx.city, true, 'the city stands as it would');
    assert.equal(fold.probe().compiles, 0, 'nothing is made for a fold');
    layers.dispose();
  } finally { globalThis.matchMedia = was; }
});

await ok('it_folds_at_every_step_of_the_budget_also_with_the_lands_rings_at_their_last', async () => {
  const { layers, run, fold } = await stage('webgpu');
  const budget = { wfx: false, vjfx: false, water: 0, rings: 0.7, flora: 0.7 };
  layers.build(FOLDS, 'ground');
  await run(FOLDS, 90, { budget });
  assert.ok(fold.probe().worn, 'a folding city costs no more than the city it stands for');
  layers.build(PLAIN, 'ground');
  await run(PLAIN, 3);
  layers.build(FOLDS, 'ground');
  await run(FOLDS, 90, { budget: { ...budget, rings: BUDGET.ringsLast } });
  assert.ok(fold.probe().worn, 'a coarse land stands up too: a slow card draws it smaller, it does not go without');
});
