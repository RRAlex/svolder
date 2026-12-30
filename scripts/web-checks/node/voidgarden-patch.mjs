/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the patch bay (themes/voidgarden/vj/{patch,patch-view}.js): what a scene's cables may be, over
// 2,000 seeds and every kind of world; that a target hears its own sound and no other; the same song giving the same
// cables and hits at 30, 60 and 144 steps a second; silence, pause, mute, Calm and Still; a section that comes back;
// the chords' colours; and that nothing is allocated in a step. The songs are fixtures/vj-songs.mjs's, and with chords
// and sections fixtures/bar-songs.mjs's.
// Run: node voidgarden-patch.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LOOKS, PATCH, SOURCES, SOURCE_NAMES, TARGETS, TARGET_NAMES, createPatch, patchWord, shownIn, voiceOf,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/patch.js';
import { CABLED, VIEW, createViews } from '../../../bins/svolderd/web/themes/voidgarden/vj/patch-view.js';
import { BOLT } from '../../../bins/svolderd/web/themes/voidgarden/layers/atmo/storm.js';
import { MODULES, WORLD_KINDS } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import * as T from '../../../bins/svolderd/web/themes/voidgarden/vendor/three.webgpu.js';
import * as TSL from '../../../bins/svolderd/web/themes/voidgarden/vendor/three.tsl.js';
import { createLayers } from '../../../bins/svolderd/web/themes/voidgarden/layers.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { leadsApart } from '../../../bins/svolderd/web/themes/voidgarden/palette.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { drawSong, framesOf } from './fixtures/bar-songs.mjs';
import { songOf } from './fixtures/vj-songs.mjs';
import { allocations, helperBody } from './fixtures/alloc-scan.mjs';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);

const SEEDS = 2000;
/** What the scene of `seed` in a world of `kind` shows, with the parts a visit may or may not have. */
const shownOf = (kind, seed) => shownIn(kind, {
  off: MODULES[kind].off ?? [], wet: seed % 7 !== 0, city: seed % 3 === 0, blobs: seed % 5 === 0, weather: seed % 2 === 0,
});
const cablesOf = (patch) => patch.shown.map((t) => `${t}>${patch.sourceOf(t)}`);
const VALUES = Object.freeze({
  bass: 0.3, mid: 0.3, high: 0.2, l: 0.35, r: 0.35, width: 0.6, loud: 0.35, flux: 0, cent: 0.4, flat: 0.2,
});

/** Plays a song of `kind` through the director into `patch` at `rate`; `onStep(t, events, dt)` after each step. */
function play(patch, {
  kind = 'dense', seed = 3, bars = 16, rate = 60, level = 1, quiet = () => false, harmonyAt = null, songAt = null, onStep = null,
} = {}) {
  const feed = createFeed({ force: { off: true } });
  feed.director.state.seed = 12.34;
  const song = songOf(kind, { seed, bars });
  for (const s of song.steps(rate)) {
    const off = quiet(s.t);
    const events = feed.director.step(s.dt, {
      frame: s.frame, raw: s.raw, values: s.values, now: s.t * 1000, offsetMs: 0, mute: false, pause: false,
    });
    patch.step(s.dt, {
      values: s.values, events, harmony: harmonyAt?.(s.t, s.dt) ?? null, song: songAt?.(s.t, s.dt) ?? null,
      part: 'groove', tension: 0, level, bpm: feed.director.state.bpm, quiet: off,
    });
    onStep?.(s.t, events, s.dt);
  }
}

// ---- the cables of a scene -------------------------------------------------------------------------

ok('the_cables_keep_the_laws_over_2000_seeds_and_every_world', () => {
  const loudOnes = new Set();
  const used = new Set();
  let surprises = 0;
  let total = 0;
  for (const kind of WORLD_KINDS) {
    const patch = createPatch({ seed: 1 });
    const recent = [];
    for (let i = 0; i < SEEDS; i++) {
      const shown = shownOf(kind, i);
      patch.plug({ seed: i * 1.37, shown, scene: i });
      const by = {};
      for (const t of TARGET_NAMES) {
        const s = patch.sourceOf(t);
        assert.equal(s !== null, shown.includes(t), `${kind} ${i}: ${t} has a cable only when the scene shows it`);
        if (s === null) continue;
        by[s] = (by[s] ?? 0) + 1;
        used.add(s);
        total++;
        if (Math.abs(SOURCES[s].at - TARGETS[t].at) > 0.35) surprises++;
      }
      const cap = Math.max(1, Math.floor(shown.length / 3));
      for (const [s, c] of Object.entries(by)) assert.ok(c <= cap, `${kind} ${i}: ${s} has ${c} of ${shown.length} cables`);
      assert.ok(Object.keys(by).length >= 3, `${kind} ${i}: only ${Object.keys(by).length} sources`);
      assert.ok(shown.includes(patch.loud) && TARGETS[patch.loud].loud > 0 && SOURCES[patch.sourceOf(patch.loud)].loud > 0);
      loudOnes.add(`${patch.sourceOf(patch.loud)}>${patch.loud}`);
      const set = cablesOf(patch).join(' ');
      assert.ok(!recent.includes(set), `${kind} ${i}: the cables of one of the last four scenes`);
      recent.push(set);
      if (recent.length > 4) recent.shift();
    }
  }
  assert.equal(used.size, SOURCE_NAMES.length - 1, 'every sound is used but the chord, which has to have been heard');
  assert.ok(loudOnes.size > 40, `${loudOnes.size} loud links`);
  assert.ok(surprises / total > 0.08 && surprises / total < 0.35, `surprises ${(surprises / total).toFixed(2)}`);
});

ok('heavy_things_lean_to_low_sounds', () => {
  const low = { ground: 0, windows: 0 };
  const patch = createPatch({ seed: 1 });
  const shown = shownIn('ground', { city: true });
  for (let i = 0; i < SEEDS; i++) {
    patch.plug({ seed: i * 2.11, shown });
    for (const t of Object.keys(low)) if (SOURCES[patch.sourceOf(t)].at <= 0.3) low[t]++;
  }
  assert.ok(low.ground > 0.5 * SEEDS, `the ground by a low sound in ${low.ground}`);
  assert.ok(low.windows < 0.35 * SEEDS && low.windows > 0, `the windows by a low sound in ${low.windows}`);
});

ok('the_same_seed_gives_the_same_cables', () => {
  for (let i = 0; i < 50; i++) {
    const a = createPatch({ seed: 4 });
    const b = createPatch({ seed: 4 });
    for (const p of [a, b]) for (let k = 0; k < 6; k++) p.plug({ seed: i + k * 0.7, shown: shownOf('ground', k), scene: k });
    assert.equal(a.signature, b.signature);
    assert.deepEqual(a.words(), b.words());
  }
});

ok('a_hit_that_is_never_heard_loses_its_place', () => {
  // `calm` plays few hits: once the counts are in, the scenes take the sounds that are there
  const patch = createPatch({ seed: 1 });
  patch.plug({ seed: 1, shown: shownOf('ground', 1) });
  let k = 0;
  let deadLoud = 0;
  const count = { kick: 0, snare: 0, hats: 0, peaks: 0 };
  play(patch, { kind: 'silence', bars: 4 });
  const silent = createPatch({ seed: 1 });
  const beat = [{ type: 'beat' }, { type: 'kick', amp: 1 }];
  silent.plug({ seed: 1, shown: shownOf('ground', 1) });
  for (let i = 0; i < 40; i++) silent.step(0.5, { values: VALUES, events: beat, level: 1, bpm: 120 });
  for (; k < 500; k++) {
    silent.plug({ seed: k * 3.1, shown: shownOf('ground', k) });
    for (const t of silent.shown) if (silent.sourceOf(t) in count) count[silent.sourceOf(t)]++;
    if (['snare', 'hats'].includes(silent.sourceOf(silent.loud))) deadLoud++;
  }
  assert.ok(count.kick > 300 && count.snare < 0.75 * count.kick && count.hats < 0.75 * count.kick, JSON.stringify(count));
  assert.ok(deadLoud < 40, `${deadLoud} of 500 loud cables wait for a sound that is not there`);
  assert.equal(count.peaks, 0);
});

ok('in_music_without_a_beat_the_loud_cable_takes_a_sound_that_is_there', () => {
  // no beat is ever found and no hit heard: ten seconds in, the scenes lean to the levels
  const patch = createPatch({ seed: 1 });
  patch.plug({ seed: 1, shown: shownOf('ground', 1) });
  for (let i = 0; i < 600; i++) patch.step(1 / 60, { values: VALUES, events: [], level: 1, bpm: 120 });
  let waiting = 0;
  for (let k = 0; k < 500; k++) {
    patch.plug({ seed: k * 3.1, shown: shownOf('ground', k) });
    if (SOURCES[patch.sourceOf(patch.loud)].kind === 'pulse') waiting++;
  }
  assert.ok(waiting < 60, `${waiting} of 500 loud cables wait for a hit`);
});

// ---- the link --------------------------------------------------------------------------------------

const HITS = Object.freeze({ kick: 'kick', snare: 'snare', hats: 'hat', peaks: 'peak' });

ok('a_target_answers_its_own_sound_and_nothing_else', () => {
  for (const source of SOURCE_NAMES) {
    const patch = createPatch({ seed: 1, force: { cables: [{ source, target: 'ground' }] } });
    patch.plug({ seed: 5, shown: shownOf('ground', 1) });
    assert.equal(patch.sourceOf('ground'), source);
    assert.equal(patch.loud, 'ground', 'a forced cable is the loud one');
    const rest = { values: VALUES, level: 1, bpm: 120, harmony: { chord: 0, key: null, changed: false } };
    for (let i = 0; i < 300; i++) patch.step(1 / 60, { ...rest, events: [] });
    const before = patch.count('ground');
    // every other sound at once, for two seconds
    const events = Object.entries(HITS).filter(([s]) => s !== source).map(([, type]) => ({ type, amp: 1 }));
    const others = { ...VALUES };
    if (source !== 'bass') others.bass = 1;
    if (source !== 'bright') others.cent = 1;
    if (source === 'left' || source === 'right' || source === 'voice') others.l = VALUES.l;
    for (let i = 0; i < 120; i++) {
      patch.step(1 / 60, {
        ...rest, values: others, voice: source === 'voice' ? 0.105 : 1, events,
        harmony: { ...rest.harmony, changed: source !== 'chord' }, part: 'build', tension: source === 'tension' ? 0 : 1,
      });
      assert.equal(patch.hit('ground'), 0, `${source}: hit by another sound`);
      assert.ok(patch.get('ground') < 0.12, `${source}: moved ${patch.get('ground').toFixed(2)} by another sound`);
    }
    assert.equal(patch.count('ground'), before);
    // its own
    let top = 0;
    const own = { ...VALUES };
    if (source === 'bass') own.bass = 1;
    if (source === 'bright') own.cent = 1;
    if (source === 'left') own.l = 1;
    if (source === 'right') own.r = 1;
    for (let i = 0; i < 60; i++) {
      patch.step(1 / 60, {
        ...rest, values: own, voice: source === 'voice' ? 1 : 0.1, events: i === 0 && HITS[source] ? [{ type: HITS[source], amp: 1 }] : [],
        harmony: { ...rest.harmony, changed: source === 'chord' && i === 0 }, part: 'build', tension: source === 'tension' ? 1 : 0,
      });
      top = Math.max(top, patch.get('ground'));
    }
    assert.ok(top > 0.5, `${source}: its own sound moves it (${top.toFixed(2)})`);
    assert.equal(patch.count('ground'), before + 1, `${source}: one hit`);
  }
});

ok('a_hit_falls_within_its_beats_and_a_level_hits_only_on_a_rise', () => {
  const patch = createPatch({ seed: 1, force: { cables: [{ source: 'bass', target: 'lights' }, { source: 'kick', target: 'ground' }] } });
  patch.plug({ seed: 5, shown: shownOf('ground', 1) });
  patch.step(1 / 60, { values: VALUES, events: [{ type: 'kick', amp: 1 }], level: 1, bpm: 120 });
  assert.ok(patch.get('ground') > 0.7);
  for (let i = 0; i < 60 * 0.5 * TARGETS.ground.beats; i++) patch.step(1 / 60, { values: VALUES, events: [], level: 1, bpm: 120 });
  assert.ok(patch.get('ground') < 0.06, String(patch.get('ground')));
  const was = patch.count('lights');
  for (let i = 0; i < 180; i++) patch.step(1 / 60, { values: { ...VALUES, bass: 0.9 }, events: [], level: 1, bpm: 120 });
  assert.equal(patch.count('lights'), was + 1, 'a long note is one hit');
});

ok('voice_is_the_middle_of_the_picture', () => {
  const band = (v) => new Float32Array(240).fill(v);
  assert.ok(voiceOf(band(0.6), band(0.6)) > 0.55);
  assert.ok(voiceOf(band(0.6), band(0.1)) < 0.01);
  const low = new Float32Array(240);
  low.fill(1, 0, 60);
  assert.equal(voiceOf(low, low), 0, 'a bass in the middle is no voice');
});

// ---- rates, silence, motion ------------------------------------------------------------------------

ok('the_same_song_gives_the_same_hits_and_cables_at_every_rate', () => {
  const runs = [30, 60, 144].map((rate) => {
    const patch = createPatch({ seed: 9 });
    const cables = [];
    let bars = -1;
    play(patch, {
      kind: 'edm', bars: 40, rate, onStep: (t) => {
        const at = Math.floor(t / 15);
        if (at === bars) return;
        bars = at;
        patch.plug({ seed: at * 1.7, shown: shownOf(WORLD_KINDS[at % 8], at), scene: at });
        cables.push(patch.signature);
      },
    });
    return { cables, counts: TARGET_NAMES.map((t) => patch.count(t)) };
  });
  for (const r of runs.slice(1)) {
    assert.deepEqual(r.cables, runs[0].cables);
    r.counts.forEach((c, i) => {
      const want = runs[0].counts[i];
      assert.ok(Math.abs(c - want) <= 2 + 0.06 * want, `${TARGET_NAMES[i]}: ${c} hits, ${want} at 30 a second`);
    });
  }
  assert.ok(runs[0].counts.some((c) => c > 40));
});

ok('nothing_fires_while_it_is_quiet_and_calm_and_still_soften_and_hold', () => {
  const run = (opts) => {
    const patch = createPatch({ seed: 2 });
    patch.plug({ seed: 8, shown: shownOf('ground', 3) });
    let top = 0;
    let hits = 0;
    let late = 0;
    play(patch, {
      kind: 'dense', ...opts, onStep: (t) => {
        for (const name of patch.shown) {
          top = Math.max(top, patch.get(name));
          if (patch.hit(name) > 0) hits++;
          if (t > 6) late = Math.max(late, patch.get(name));
        }
      },
    });
    return { top, hits, late };
  };
  const full = run({});
  const calm = run({ level: 0.5 });
  const still = run({ level: 0 });
  const quiet = run({ quiet: () => true });
  const stopped = run({ quiet: (t) => t > 3 });
  assert.ok(full.hits > 100 && full.top > 0.7);
  assert.ok(calm.hits === full.hits && calm.top <= PATCH.calm * full.top + 0.02, `calm ${calm.top}`);
  assert.deepEqual(still, { top: 0, hits: 0, late: 0 });
  assert.equal(quiet.hits, 0);
  assert.ok(quiet.top < 1e-9);
  assert.ok(stopped.hits > 0 && stopped.late < 0.02, `after the music stopped ${stopped.late}`);
});

// ---- the song --------------------------------------------------------------------------------------

const songNow = (section, times, returned = false) => ({
  section, times, returned, strength: 1 + 0.1 * (times - 1),
});
const stepSong = (patch, song) => patch.step(1 / 60, {
  values: VALUES, events: [], song, level: 1, bpm: 120,
});

ok('a_section_that_comes_back_brings_its_cables_and_its_colours_a_little_stronger', () => {
  const patch = createPatch({ seed: 1 });
  const all = shownIn('ground', { city: true, blobs: true, weather: true });
  // the verse's scene, then the chorus's own
  patch.plug({ seed: 1, song: songNow(0, 1), shown: all, scene: 0 });
  stepSong(patch, songNow(0, 1));
  patch.plug({ seed: 2, song: songNow(1, 1), shown: all, scene: 1 });
  stepSong(patch, songNow(1, 1));
  const chorus = cablesOf(patch);
  const loud = patch.loud;
  patch.plug({ seed: 3, song: songNow(0, 2, true), shown: all, scene: 2 });
  assert.notDeepEqual(cablesOf(patch), chorus);
  for (let k = 0; k < 9; k++) patch.plug({ seed: 10 + k, song: songNow(2 + k, 1), shown: all, scene: 3 + k });
  let was = 0;
  for (const times of [2, 3, 4, 9]) {
    patch.plug({ seed: 70 + times, song: songNow(0, 1 + times, true), shown: all, scene: 40 + times });
    patch.plug({ seed: 40 + times, song: songNow(1, times, true), shown: all, scene: 20 + times });
    assert.deepEqual(cablesOf(patch), chorus, `the ${times}. chorus`);
    assert.equal(patch.loud, loud);
    assert.equal(patch.colour.scene, 1, 'its colours');
    const force = { type: 'kick', amp: 1 };
    patch.step(1 / 60, { values: { ...VALUES, bass: 1, cent: 1 }, voice: 1, events: [force, { type: 'snare', amp: 1 }, { type: 'hat', amp: 1 }], level: 1, bpm: 120 });
    const amp = Math.max(...all.map((t) => patch.hit(t)));
    assert.ok(amp >= was && amp <= 1, `strength ${amp}`);
    if (times === 3) assert.ok(amp > was);
    was = amp;
  }
  // a place that does not show everything keeps what it can, within the share a sound may have
  const some = shownIn('space', { off: MODULES.space.off });
  patch.plug({ seed: 98, song: songNow(0, 12, true), shown: all, scene: 59 });
  patch.plug({ seed: 99, song: songNow(1, 10, true), shown: some, scene: 60 });
  const kept = cablesOf(patch).filter((c) => chorus.includes(c));
  assert.ok(kept.length >= 2, kept.join(' '));
  assert.deepEqual(patch.shown, some);
  patch.reset();
  patch.plug({ seed: 100, song: songNow(1, 2, true), shown: all, scene: 0 });
  assert.notDeepEqual(cablesOf(patch), chorus, 'another song: forgotten');
});

ok('no_cable_goes_into_a_drawn_place_which_plays_the_song_itself', () => {
  for (const host of ['tunnel', 'underwater']) {
    assert.ok(shownIn(host).includes('world'), `${host} hears its cable`);
    assert.ok(!shownIn(host, { drawn: true }).includes('world'), `a place drawn in the ${host}'s stead has no socket`);
  }
  const there = shownIn('tunnel', { drawn: true, off: ['sky', 'land', 'river', 'flora', 'beacons', 'marks', 'objects', 'city'], wet: false });
  for (let seed = 0; seed < 200; seed++) {
    const patch = createPatch();
    patch.plug({ seed, song: null, shown: there, scene: seed });
    assert.ok(patch.shown.length > 0 && !patch.cabled('world'), cablesOf(patch).join(' '));
  }
});

ok('a_return_is_taken_once_and_the_next_scenes_in_it_are_new', () => {
  const patch = createPatch({ seed: 1 });
  const all = shownIn('ground', { city: true, blobs: true, weather: true });
  const scene = (n, song) => {
    const leads = patch.leadOf(song, n);
    patch.plug({ seed: n, song, shown: all, scene: n });
    assert.equal(patch.colour.scene, leads, 'the lead said before a scene is the one it gets');
    stepSong(patch, song);
    return { leads, cables: cablesOf(patch) };
  };
  const alike = (a, b) => a.cables.filter((c) => b.cables.includes(c)).length;
  scene(0, songNow(1, 1));
  const chorus = scene(1, songNow(2, 1));
  scene(2, songNow(1, 2, true));
  const back = scene(3, songNow(2, 2, true));
  assert.deepEqual(back, { leads: 1, cables: chorus.cables }, 'the chorus is back');
  let was = back;
  for (let n = 4; n < 9; n++) {
    const next = scene(n, songNow(2, 2));
    assert.equal(next.leads, n, 'the next scene in it leads with its own colour');
    assert.ok(alike(next, was) <= all.length / 2, `${alike(next, was)} of ${all.length} cables stayed`);
    was = next;
  }
  assert.deepEqual(scene(9, songNow(2, 3, true)), { leads: 1, cables: chorus.cables }, 'and it is back again');
  // back once more while its own cables are still on show: the next scene is no copy of this one
  const copy = scene(10, songNow(2, 4, true));
  assert.ok(alike(copy, chorus) <= all.length / 2, `${alike(copy, chorus)} of ${all.length} cables stayed`);
});

ok('a_return_gives_a_running_scene_its_colours_at_once_and_its_cables_only_while_it_is_young', () => {
  const all = shownIn('ground', { city: true, blobs: true, weather: true });
  const run = (bars, recable = false) => {
    const patch = createPatch({ seed: 1, force: { recable, cables: [{ source: 'kick', target: 'ground' }] } });
    patch.plug({ seed: 1, song: songNow(1, 1), shown: all, scene: 0 });
    stepSong(patch, songNow(1, 1));
    const verse = cablesOf(patch);
    // the chorus with a scene of its own, then the verse is back while that scene runs
    patch.plug({ seed: 2, song: songNow(2, 1), shown: all, scene: 1 });
    const chorus = cablesOf(patch);
    for (let i = 0; i < bars * 4 * 10; i++) patch.step(0.05, { values: VALUES, events: [], song: songNow(2, 1), level: 1, bpm: 120 });
    const soft = kickOf(patch, songNow(2, 1));
    patch.back({ seed: 2, song: songNow(1, 3, true) });
    assert.equal(patch.colour.scene, 0, 'the colours are back');
    assert.ok(kickOf(patch, songNow(1, 3)) > soft + 0.1, 'and stronger');
    const during = cablesOf(patch);
    assert.equal(patch.leadOf(songNow(1, 3), 2), 2, 'the next scene leads with its own colour');
    patch.plug({ seed: 3, song: songNow(1, 3), shown: all, scene: 2 });
    const next = cablesOf(patch);
    patch.plug({ seed: 4, song: songNow(1, 3), shown: all, scene: 3 });
    const words = { [verse.join()]: 'verse', [chorus.join()]: 'chorus' };
    return [during, next, cablesOf(patch)].map((c) => words[c.join()] ?? 'new');
  };
  /** The size of a hit on the loud cable. */
  function kickOf(patch, song) {
    patch.step(1 / 60, { values: VALUES, song, level: 1, bpm: 120, events: [{ type: 'kick', amp: 1 }] });
    return patch.hit('ground');
  }
  assert.deepEqual(run(4), ['verse', 'new', 'new'], 'a young scene takes the cables too');
  assert.deepEqual(run(12), ['chorus', 'verse', 'new'], 'an older one keeps its own, the next scene brings them');
  assert.deepEqual(run(12, true), ['verse', 'new', 'new'], 'the debug word: at any age');
});

/** `held(chord, beats, more)` lets a chord sound for `beats` at 120 a minute (null: none) and says how often the colours turned. */
function chordsInto(patch) {
  const h = {
    chord: null, minor: false, changed: false, key: 0, keyMinor: false, keyChanged: false,
  };
  return (chord, beats, more = {}) => {
    const root = chord === null ? null : chord % 12;
    h.changed = root !== null && (root !== h.chord || (chord >= 12) !== h.minor);
    Object.assign(h, { chord: root, minor: chord >= 12, keyChanged: false, ...more });
    let turns = 0;
    let was = patch.colour.turn;
    for (let i = 0; i < beats * 10; i++) {
      patch.step(0.05, { values: VALUES, events: [], level: 1, bpm: 120, harmony: h });
      h.changed = false;
      h.keyChanged = false;
      if (patch.colour.turn !== was) turns++;
      was = patch.colour.turn;
    }
    return turns;
  };
}
const LOOP = Object.freeze([0, 7, 21, 5]);

ok('chords_turn_the_colours_within_the_palette_and_a_key_change_turns_them_for_good', () => {
  for (const look of LOOKS) assert.deepEqual([...look].sort(), [0, 1, 2], 'the same three colours in other places');
  assert.deepEqual([...LOOKS[0]], [0, 1, 2]);
  const patch = createPatch({ seed: 1 });
  const held = chordsInto(patch);
  assert.equal(patch.colour.turn, 0);
  assert.equal(held(0, 16), 0, 'the first chord turns nothing');
  const loop = (more = {}) => LOOP.map((c) => {
    held(c, 8, more);
    return patch.colour.turn;
  });
  loop();
  const one = loop();
  assert.equal(new Set(one).size, 4, 'four chords of two bars, four looks');
  assert.deepEqual(loop(), one, 'the same chords, the same looks');
  held(5, 10);
  assert.equal(patch.colour.turn, one[3], 'it stays until the next chord');
  assert.equal(patch.colour.rate, 0, 'and has come to rest');
  held(7, 0.1);
  assert.ok(patch.colour.rate > 3 && patch.colour.rate < 12, `about a beat: ${patch.colour.rate}`);
  held(7, 8, { keyChanged: true, key: 2 });
  loop({ key: 2 });
  const moved = loop({ key: 2 });
  assert.notDeepEqual(moved, one, 'the new key has looks of its own');
  assert.equal(new Set(moved).size, 4);
});

ok('the_colours_turn_with_the_slow_chords_not_with_every_passing_one', () => {
  const turns = (list, times) => {
    const patch = createPatch({ seed: 1 });
    const held = chordsInto(patch);
    const each = Array.from({ length: times }, () => list.map(([c, beats]) => held(c, beats, { key: null })));
    const beats = times * list.reduce((sum, c) => sum + c[1], 0);
    return { all: each.flat().reduce((x, y) => x + y, 0), each, bars: beats / 4 };
  };
  const bars = turns(LOOP.map((c) => [c, 4]), 8);
  assert.ok(bars.all >= bars.bars / 2 - 4 && bars.all <= bars.bars / 2, `a chord a bar: ${bars.all} turns in ${bars.bars} bars`);
  const slow = turns(LOOP.map((c) => [c, 16]), 4);
  assert.ok(slow.all >= 14 && slow.all <= 16, `a chord every four bars: each turns (${slow.all} of 16)`);
  const passing = turns([[0, 7], [7, 1], [5, 7], [2, 1]], 8);
  assert.equal(passing.each.reduce((sum, e) => sum + e[1] + e[3], 0), 0, 'a chord of one beat turns nothing');
  assert.ok(passing.all >= 14, `and those of two bars do (${passing.all})`);
  const quick = turns(LOOP.map((c) => [c, 2]), 16);
  assert.ok(quick.all >= 4 && quick.all <= quick.bars / 3, `two chords a bar: ${quick.all} turns in ${quick.bars} bars`);
  // one voice alone: a chord is named now and then, a fifth of the time
  const voice = turns(Array.from({ length: 24 }, (_, i) => [i % 2 ? (i * 5) % 24 : null, i % 2 ? 4 : 16]), 4);
  assert.equal(voice.all, 0, 'a voice alone turns nothing');
});

// ---- the words, the frames -------------------------------------------------------------------------

ok('the_debug_words', () => {
  assert.deepEqual(patchWord('patch:off'), { off: true });
  assert.deepEqual(patchWord('patch:recable'), { recable: true });
  assert.deepEqual(debugOf('?vg-debug=patch:recable').patch, { off: false, recable: true, cables: [] });
  assert.deepEqual(debugOf('?vg-debug=patch:recable').unknown, []);
  assert.deepEqual(patchWord('patch:snare>ground'), { source: 'snare', target: 'ground' });
  for (const bad of ['patch:', 'patch:snare', 'patch:snare>moon', 'patch:moon>ground', 'patch:toString>ground', 'sky', undefined]) {
    assert.equal(patchWord(bad), null, String(bad));
  }
  const patch = createPatch({ seed: 1, force: { cables: [{ source: 'snare', target: 'ground' }] } });
  for (let i = 0; i < 20; i++) {
    patch.plug({ seed: i, shown: shownOf('ground', i) });
    assert.equal(patch.words()[0], 'snare lights the ground');
    assert.equal(patch.words().length, patch.shown.length);
  }
});

const frameOf = (patch, live, events) => ({
  patch: Object.assign(patch, { live }), events, cues: {}, section: 'groove',
  u: { ...VALUES, peak: 0.7, light: 1, time: 3 },
  director: { groove: { kick: 1, snare: 1, hat: 1, energy: 0.6, bar: 0.2, down: 1 }, hits: [9, 9, 9], bpm: 120, worldKind: 'data' },
});

ok('a_cabled_layer_hears_its_cable_and_the_others_the_music', () => {
  const patch = createPatch({ seed: 1, force: { cables: [{ source: 'snare', target: 'lights' }] } });
  patch.plug({ seed: 5, shown: shownOf('data', 2) });
  const views = createViews();
  const events = [{ type: 'kick', amp: 1 }, { type: 'beat', beat: 4 }, { type: 'section', section: 'drop' }];
  patch.step(1 / 60, { values: VALUES, events, level: 1, bpm: 120 });
  const more = [...events];
  views.mark(patch, more);
  const off = frameOf(patch, false, events);
  assert.equal(views.frameFor('lights', off), off, 'no patch: the frame itself');
  assert.equal(views.levelsFor('lights', off), off.u);
  assert.equal(views.toneFor(off), null);
  const frame = frameOf(patch, true, more);
  const quiet = views.frameFor('lights', frame);
  assert.equal(quiet.base, frame);
  assert.deepEqual(quiet.events.map((e) => e.type).filter((t) => t !== 'patch'), ['beat', 'section'], 'the kick does not reach the lights');
  assert.equal(quiet.director.groove.kick, 0);
  assert.equal(quiet.director.groove.energy, 0.6, 'at rest it breathes with the music');
  assert.equal(quiet.u.peak, 0);
  assert.equal(quiet.u.time, 3);
  assert.equal(frame.director.groove.kick, 1, 'the music itself is not touched');
  const restBass = quiet.u.bass;
  const hit = [{ type: 'snare', amp: 1 }];
  patch.step(1 / 60, { values: VALUES, events: hit, level: 1, bpm: 120 });
  views.mark(patch, hit);
  const loud = views.frameFor('lights', frameOf(patch, true, hit));
  assert.deepEqual(loud.events.map((e) => e.type), ['kick', 'snare', 'hat', 'patch']);
  assert.ok(loud.events[0].amp > 0.7 && loud.events[0].gain === VIEW.loudHit);
  assert.ok(loud.u.bass > restBass + 0.4 && loud.director.hits[0] === patch.count('lights'));
  assert.equal(views.frameFor('lights', frame), loud, 'one object, rewritten');
  // the storm strikes from three quarters of a whole hit: a middling cable reaches it, a soft hit of it does not
  const sky = createPatch({ seed: 1, force: { cables: [{ source: 'kick', target: 'weather' }, { source: 'kick', target: 'lights' }] } });
  sky.plug({ seed: 5, shown: shownOf('ground', 2) });
  const strike = (amp) => {
    const at = [{ type: 'kick', amp }];
    sky.step(1 / 60, { values: VALUES, events: at, level: 1, bpm: 120 });
    views.mark(sky, at);
    return views.frameFor('weather', frameOf(sky, true, at)).events[0].amp;
  };
  assert.ok(strike(1) >= BOLT.kick && strike(1) <= 1);
  assert.ok(strike(0.1) < 1);
  for (const t of Object.values(CABLED)) assert.ok(TARGET_NAMES.includes(t));
});

/** A song through whole feed steps: `{ feed, events, palettes, turns, V }`; `cues` (mute, pause) over the page's. */
function feedRun({
  patch = null, kind = 'edm', bars = 24, rate = 30, level = 1, cues = {}, onStep = null, world = null, harmony, songs,
} = {}) {
  const feed = createFeed({
    patch, world, harmony, songs,
  });
  const page = { host: { track: { headline: 'One', artist: 'Two' } } };
  const song = songOf(kind, { seed: 5, bars });
  let heard = null;
  let ms = 0;
  feed.capture({ capture: 'running', sink: 'x', why: null });
  feed.model.step = () => ({ frame: heard });
  const update = feed.tracker.update.bind(feed.tracker);
  feed.tracker.update = (...args) => ({ ...update(...args), ...cues });
  const out = { feed, events: [], palettes: [], V: [], returned: -1 };
  for (const s of song.steps(rate)) {
    heard = s.frame;
    if (heard) {
      feed.model.left = heard.left;
      feed.model.right = heard.right;
    }
    ms += s.dt * 1000;
    const state = feed.step(s.dt, ms, { page, level, wallMs: ms });
    onStep?.(state, s.t);
    for (const e of state.events) out.events.push({ at: Math.round(s.t * 1000), ...e });
    if (state.song.returned && out.returned < 0) out.returned = out.palettes.length;
    out.palettes.push(state.palette.join(' '));
    out.V.push(JSON.stringify([state.vj.part, state.vj.tension, state.vj.moment, state.vj.hit, state.vj.warp, state.seed]));
  }
  return out;
}

ok('the_feed_draws_the_cables_and_patch_off_leaves_the_music_as_it_was', () => {
  let words = null;
  const on = feedRun({ onStep: (s) => { if (s.patch.live) words = s.patch.words(); } });
  const off = feedRun({ patch: { off: true, cables: [] }, onStep: (s) => assert.equal(s.patch, null) });
  const hits = on.events.filter((e) => e.type === 'patch');
  assert.ok(hits.length > 50 && words.length >= 5, `${hits.length} hits`);
  assert.equal(off.events.filter((e) => e.type === 'patch').length, 0);
  assert.deepEqual(on.events.filter((e) => e.type !== 'patch'), off.events, 'the cables change nothing of the director and the VJ');
  assert.deepEqual(on.V, off.V);
  // (once a section is back its own colours lead)
  const until = on.returned < 0 ? on.palettes.length : on.returned;
  assert.deepEqual(on.palettes.slice(0, until), off.palettes.slice(0, until));
});

ok('muted_paused_and_still_the_feed_plugs_no_hit_into_the_events', () => {
  // the frames go on while the sound is muted, and the chords in them: they move nothing either
  const chords = () => {
    let at = 0;
    const out = { chord: 0, minor: false, key: 0, keyMinor: false, changed: false, keyChanged: false };
    return {
      chroma: null,
      step: () => {
        out.changed = ++at % 20 === 0;
        if (out.changed) out.chord = (out.chord + 5) % 12;
        return out;
      },
    };
  };
  const cabled = { off: false, cables: [{ source: 'chord', target: 'ground' }] };
  const heard = feedRun({ patch: cabled, harmony: chords(), bars: 6 }).events.filter((e) => e.type === 'patch' && e.target === 'ground').length;
  assert.ok(heard > 5, `${heard} chords`);
  for (const cues of [{ mute: true }, { pause: true }]) {
    const run = feedRun({ patch: cabled, harmony: chords(), cues, bars: 6, onStep: (s) => assert.equal(s.patch.colour.turn, 0) });
    assert.equal(run.events.filter((e) => e.type === 'patch').length, 0, JSON.stringify(cues));
  }
  const still = feedRun({ level: 0, bars: 6, onStep: (s) => assert.equal(s.patch.live, false) });
  assert.equal(still.events.filter((e) => e.type === 'patch').length, 0);
  assert.equal(feedRun({ kind: 'silence', bars: 6 }).events.filter((e) => e.type === 'patch').length, 0);
});

ok('a_chorus_that_is_back_brings_its_cables_and_its_leading_colour_through_the_feed', () => {
  // the song's memory as its module tells it: the chorus (2) comes between two verses (1), and again 24 s later
  const out = { section: null, times: 0, returned: false, strength: 1 };
  let t = 0;
  const say = (section, times) => {
    out.returned = times > 1 && out.section !== section;
    out.section = section;
    out.times = times;
    out.strength = 1 + 0.08 * (times - 1);
  };
  const songs = {
    step(dt) {
      t += dt;
      if (t < 2) say(null, 0);
      else if (t < 12) say(1, 1);
      else if (t < 24) say(2, 1);
      else if (t < 36) say(1, 2);
      else say(2, 2);
      return out;
    },
  };
  let chorus = null;
  let verse = null;
  let back = 0;
  const shown = { verse: new Set(), back: new Set() };
  feedRun({
    songs, bars: 28, onStep: (s) => {
      if (s.song.section === 2 && !chorus) {
        // a scene that starts in the first chorus, led by the track's fourth colour
        s.patch.plug({
          seed: 77, song: s.song, shown: s.patch.shown, scene: 3,
        });
        chorus = { cables: cablesOf(s.patch), sound: s.patch.sourceOf(s.patch.loud) };
      } else if (s.song.section === 1 && s.song.times === 2) {
        verse = cablesOf(s.patch);
        shown.verse.add(s.palette.join(' '));
        assert.notDeepEqual(verse, chorus.cables, 'the verse has cables of its own');
        assert.notEqual(s.patch.colour.scene, 3);
      } else if (s.song.section === 2 && s.song.times === 2) {
        back++;
        shown.back.add(s.palette.join(' '));
        // the place may be another, and show other things: the loud sound is the same, and so are the cables it can have
        const could = chorus.cables.filter((c) => s.patch.shown.includes(c.split('>')[0]));
        const kept = could.filter((c) => cablesOf(s.patch).includes(c));
        assert.equal(s.patch.sourceOf(s.patch.loud), chorus.sound);
        assert.ok(could.length >= 4 && kept.length >= could.length - 2, `${kept.length} of ${could.length} cables are back`);
        assert.equal(s.patch.colour.scene, 3);
      }
    },
  });
  assert.ok(verse && back > 30, `${back} steps of the second chorus`);
  assert.equal(shown.back.size, 1, 'and with its own colours, the same all through');
  assert.ok(!shown.verse.has([...shown.back][0]), 'which are not the verse\'s');
});

/** Songs of fixtures/bar-songs.mjs one after the other through one feed; `press` seconds between two presses of `N`,
 * `cover` the tracks' pixels; `onStep(state, t, i)` at `t` seconds of song `i`. */
function barRun(songs, {
  press = 0, cover = null, level = () => 1, feed = createFeed(), onStep,
} = {}) {
  let heard = null;
  let ms = 0;
  feed.model.step = () => ({ frame: heard });
  feed.capture({ capture: 'running', sink: 'x', why: null });
  songs.forEach((song, n) => {
    const page = { host: { track: { headline: `Song ${n}`, artist: 'Two' } } };
    const frames = framesOf(song);
    let next = press;
    let t = 0;
    for (let frame = frames.next(); frame; frame = frames.next()) {
      heard = { ...frame, t: ms };
      for (let i = 0; i < frame.left.length; i++) {
        feed.model.left[i] = frame.left[i] / 255;
        feed.model.right[i] = frame.right[i] / 255;
      }
      ms += 1000 / 30;
      t += 1 / 30;
      if (press && t > next) {
        next += press;
        feed.director.explore('scene');
      }
      onStep(feed.step(1 / 30, ms, { page, level: level(t), wallMs: ms }), t, n);
      if (cover && t < 0.05) feed.cover(cover);
    }
  });
}

ok('no_two_scenes_in_a_row_have_one_palette_live_and_under_the_scene_key', () => {
  // three leading colours only: a section's own could be the one on show
  const cover = new Uint8ClampedArray(32 * 32 * 4);
  for (let i = 0; i < 1024; i++) cover.set([[200, 40, 40, 255], [40, 60, 200, 255], [30, 160, 90, 255]][Math.floor(i / 342)], i * 4);
  for (const options of [{}, { press: 11 }, { press: 11, cover }]) {
    let scenes = 0;
    let returns = 0;
    for (const song of [drawSong('pop', 1), drawSong('same', 2)]) {
      let was = null;
      barRun([song], {
        ...options, onStep: (state, t) => {
          if (state.song.returned) returns++;
          if (t > 2 && state.events.some((e) => e.type === 'reseed')) {
            scenes++;
            assert.notDeepEqual(state.palette, was, `${song.kind} at ${t.toFixed(0)} s: the palette of the scene before`);
            assert.ok(leadsApart(state.palette, was), `${song.kind} at ${t.toFixed(0)} s: led by a hue like the scene before`);
          }
          was = state.palette;
        },
      });
    }
    assert.ok(scenes > 5 && returns > 4, `${scenes} scenes, ${returns} returns`);
  }
});

ok('still_and_reduced_motion_hold_the_colours_through_a_return', () => {
  // two scenes, the second in another stretch of the song; the first stretch is back after nine seconds
  const run = (level) => {
    let t = 0;
    const out = { section: 1, times: 1, returned: false, strength: 1 };
    const songs = {
      step(dt) {
        t += dt;
        const section = t > 4 && t < 9 ? 2 : 1;
        out.returned = t >= 9 && out.section === 2;
        out.section = section;
        out.times = t < 9 ? 1 : 2;
        return out;
      },
    };
    const seen = { palettes: new Set(), returned: false };
    const song = { bpm: 120, seed: 4, vary: 0, parts: [{ name: 'a', bars: 6, chords: [[0, false]], sound: 'band' }] };
    barRun([song], {
      press: 5, level: (at) => (at > 7 ? level : 1), feed: createFeed({ songs }), onStep: (state, at) => {
        if (at > 7 && at < 9.9) seen.palettes.add(state.palette.join());
        if (state.song.returned) seen.returned = true;
      },
    });
    assert.ok(seen.returned);
    return seen.palettes.size;
  };
  assert.equal(run(1), 2, 'the return brings its colours');
  assert.equal(run(0), 1, 'and not where the motion is off');
});

ok('a_new_track_hears_its_chords_and_its_key_afresh', () => {
  const chords = (root) => [[root, false], [root + 9, true], [root + 5, false], [root + 7, false]].map(([r, minor]) => [r % 12, minor]);
  const one = (root, bars) => ({
    bpm: 120, seed: 4, vary: 0, parts: [{ name: 'a', bars, chords: chords(root), sound: 'band' }],
  });
  const at = [{}, {}];
  let keys = 0;
  barRun([one(0, 24), one(6, 32)], {
    onStep: ({ harmony }, t, n) => {
      at[n].key ??= harmony.key;
      if (harmony.keyChanged) keys++;
      if (n === 1 && harmony.chord !== null && at[1].first === undefined) {
        at[1].first = harmony.changed;
        assert.ok(t < 3, `the first chord after ${t.toFixed(1)} s`);
      }
    },
  });
  assert.equal(at[0].key, 0);
  assert.equal(keys, 0, 'the second track is no key change of the first');
  assert.equal(at[1].first, false, 'and its first chord no chord change');
});

ok('the_camera_takes_its_cable_and_keeps_the_song', () => {
  const views = createViews();
  let seen = 0;
  let drops = 0;
  feedRun({
    patch: { off: false, cables: [{ source: 'snare', target: 'camera' }] },
    onStep: (state) => {
      const heard = views.cameraFor(state);
      const kicks = heard.events.filter((e) => e.type === 'kick');
      const snares = state.events.filter((e) => e.type === 'snare');
      assert.equal(kicks.length, snares.length ? 1 : 0, 'the lens opens on the snare, never on the kick');
      if (kicks.length) {
        seen++;
        assert.equal(kicks[0].gain, VIEW.loudHit);
      }
      for (const type of ['beat', 'section', 'peak', 'reseed']) {
        assert.equal(heard.events.filter((e) => e.type === type).length, state.events.filter((e) => e.type === type).length, type);
      }
      drops += heard.events.filter((e) => e.type === 'section').length;
      assert.equal(heard.director.bpm, state.director.bpm);
    },
  });
  assert.ok(seen > 5 && drops > 0, `${seen} snares, ${drops} sections`);
});

ok('the_trees_lean_over_and_come_back_without_a_jump', () => {
  const tops = [30, 60, 144].map((rate) => {
    const patch = createPatch({ seed: 1, force: { cables: [{ source: 'kick', target: 'trees' }] } });
    patch.plug({ seed: 5, shown: shownOf('ground', 1) });
    const views = createViews();
    let was = 0;
    let top = 0;
    for (let i = 0; i < rate * 2; i++) {
      const events = i === 0 ? [{ type: 'kick', amp: 1 }] : [];
      patch.step(1 / rate, { values: VALUES, events, level: 1, bpm: 120 });
      const { bend } = views.levelsFor('trees', { ...frameOf(patch, true, events), dt: 1 / rate });
      assert.ok(Math.abs(bend - was) < 15 / rate, `${rate}: ${(bend - was).toFixed(2)} in one draw`);
      top = Math.max(top, bend);
      was = bend;
    }
    assert.ok(top > 0.45 && was < 0.02, `${rate}: over by ${top.toFixed(2)}, back to ${was.toFixed(3)}`);
    return top;
  });
  assert.ok(Math.max(...tops) - Math.min(...tops) < 0.1, tops.map((t) => t.toFixed(2)).join(' '));
});

ok('the_layers_keep_the_colours_places_when_the_cables_stop', () => {
  const layers = layersIn('space');
  const { u } = layers.ctx;
  const rig = createRig({ seed: 5.3 });
  const hexes = ['#40c0ff', '#ff9040', '#60ff80', '#101820', '#c060ff'];
  const patch = createPatch({ seed: 1 });
  patch.plug({ seed: 1, shown: layers.targets });
  const at = (live, turn) => {
    patch.live = live;
    patch.colour.turn = turn;
    layers.update({
      t: 1, dt: 0.03, cam: rig.cam, u: { ...rig.u, colRate: 1 }, budget: { q: 1 }, palette: hexes, seed: 5.3, patch,
      events: [], director: { groove: { kick: 0, snare: 0, hat: 0, energy: 0.5, bar: 0, down: 0 }, hits: [0, 0, 0], bpm: 120, beat: 0 }, section: 'groove', cues: {},
    });
    return [u.baseA, u.baseB, u.baseAccent].map((c) => `#${c.getHexString()}`);
  };
  assert.deepEqual(at(true, 0), hexes.slice(0, 3));
  const turned = LOOKS[2].map((i) => hexes[i]);
  assert.deepEqual(at(true, 2), turned);
  assert.deepEqual(at(false, 2), turned, 'Still and reduced motion hold what is on show');
  layers.dispose();
});

/** The real layers in a world of `kind`, with no GPU under them, without the layers named in `off`. */
function layersIn(kind, off = []) {
  const caps = {
    tier: 'webgpu', compute: true, neighbours: false, timestamps: false, maxParticles: 4000,
  };
  const layers = createLayers({
    T, S: TSL, tier: 'webgpu', caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {},
  }, { seed: 5.3, off: new Set(off) });
  layers.build(5.3, kind);
  return layers;
}

ok('no_cable_goes_to_a_city_or_to_blobs_that_are_hidden', () => {
  const met = { windows: 0, blobs: 0 };
  for (const off of [[], ['city', 'liquid']]) {
    const layers = layersIn('ground', off);
    for (let seed = 1; seed <= 40; seed++) {
      layers.build(seed, 'ground');
      for (const t of Object.keys(met)) {
        if (!layers.targets.includes(t)) continue;
        met[t]++;
        assert.equal(off.length, 0, `seed ${seed}: a cable for the ${t}, which are hidden`);
      }
      if (off.length) assert.notEqual(layers.ctx.city, true, `seed ${seed}: a city that is hidden is told of`);
    }
    layers.dispose();
  }
  assert.ok(met.windows > 3 && met.blobs > 3, JSON.stringify(met));
});

const LEVEL_KEYS = ['bass', 'mid', 'high', 'l', 'r', 'loud', 'flux', 'cent', 'peak'];

ok('in_the_real_layers_every_world_takes_its_cables_and_a_frame_without_them_is_as_it_was', () => {
  for (const kind of WORLD_KINDS) {
    const layers = layersIn(kind);
    const shown = layers.targets;
    assert.ok(shown.length >= 6 && shown.length <= TARGET_NAMES.length, `${kind}: ${shown.join(' ')}`);
    const { u } = layers.ctx;
    const rig = createRig({ seed: 5.3 });
    const loudest = {};
    let ripples = 0;
    let kicks = 0;
    let rip = 9;
    // the snare on everything the world shows: more than a drawing would allow, so each hook is tried
    const patch = { off: false, cables: shown.map((t) => ({ source: 'snare', target: t })) };
    let plugged = false;
    feedRun({
      patch, kind: 'dense', bars: 4, onStep: (state) => {
        if (!plugged) state.patch.plug({ seed: 1, shown });
        plugged = true;
        rig.step(state.dt, {
          motion: 'full', features: state.features, cues: {}, director: state.director, events: state.events, vj: state.vj, aspect: 1.6, terrain: layers.ctx.terrain ?? undefined,
        });
        rig.u.light = 1;
        const frame = (cables) => ({
          t: state.t, dt: state.dt, cam: rig.cam, u: { ...rig.u }, budget: { q: 1 }, palette: state.palette, seed: 5.3,
          events: state.events, director: state.director, section: state.section, cues: {}, scope: state.scope, placement: state.placement,
          live: state, track: null, vj: state.vj, patch: cables, looping: true,
        });
        layers.update(frame(state.patch));
        for (const t of shown) loudest[t] = Math.max(loudest[t] ?? 0, u.to[t].bass.value);
        if (state.events.some((e) => e.type === 'kick')) kicks++;
        const now = layers.ctx.land?.groove?.rip?.value.z ?? 9;
        if (now < rip && now < 0.1 && shown.includes('ground')) {
          ripples++;
          assert.ok(state.events.some((e) => e.type === 'snare'), `${kind}: the ground lit up without its snare`);
        }
        rip = now;
      },
    });
    for (const t of shown) assert.ok(loudest[t] > 0.35, `${kind}: ${t} reached ${loudest[t].toFixed(2)}`);
    if (shown.includes('ground') && layers.ctx.land?.groove) assert.ok(ripples > 0 && kicks > ripples, `${kind}: ${ripples} ripples`);
    // with no cables every block carries the music's own numbers
    layers.update({
      t: 1, dt: 0, cam: rig.cam, u: { ...rig.u, bass: 0.61, mid: 0.33, high: 0.27, loud: 0.52 }, budget: { q: 1 }, palette: null, seed: 5.3,
      events: [], director: { groove: { kick: 0, snare: 0, hat: 0, energy: 0.5, bar: 0, down: 0 }, hits: [0, 0, 0], bpm: 120, beat: 0 }, section: 'groove', cues: {},
    });
    for (const t of TARGET_NAMES) {
      for (const k of LEVEL_KEYS) assert.equal(u.to[t][k].value, u[k].value, `${kind}: ${t} ${k}`);
      assert.equal(u.to[t].bend.value, 0);
      assert.equal(u.to[t].colA, u.colA, 'the colours are the scene\'s');
    }
    layers.dispose();
  }
});

ok('a_chords_colours_are_the_palettes_own', () => {
  const layers = layersIn('space');
  const { u, lib } = layers.ctx;
  const hexes = ['#40c0ff', '#ff9040', '#60ff80', '#101820', '#c060ff'];
  const at = (look, section = '') => {
    lib.setUniforms(u, { colRate: 1 }, hexes, section, look);
    return [u.baseA, u.baseB, u.baseAccent].map((c) => `#${c.getHexString()}`);
  };
  assert.deepEqual(at(null), hexes.slice(0, 3));
  assert.deepEqual(at(LOOKS[0]), hexes.slice(0, 3));
  const seen = new Set();
  for (const look of LOOKS) {
    const now = at(look);
    seen.add(now.join(' '));
    assert.deepEqual([...now].sort(), hexes.slice(0, 3).sort());
    assert.equal(`#${u.baseBase.getHexString()}`, hexes[3], 'the dark stays the dark');
    assert.deepEqual(at(look, 'drop').sort(), [hexes[0], hexes[2], hexes[4]].sort());
  }
  assert.equal(seen.size, LOOKS.length);
  layers.dispose();
});

ok('a_step_allocates_nothing', () => {
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/vj/patch.js', import.meta.url), 'utf8');
  const found = [];
  for (const name of ['step', 'level', 'ease', 'turnColours', 'lookOf', 'voiceOf']) {
    const body = helperBody(src, name);
    if (body === null) found.push(`${name} not found`);
    else for (const what of allocations(body)) found.push(`${what} in ${name}`);
  }
  assert.deepEqual(found, []);
  const view = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/vj/patch-view.js', import.meta.url), 'utf8')
    .replaceAll('Object.assign(', 'fill(');
  for (const name of ['eventsInto', 'directorInto', 'levelsInto']) {
    assert.deepEqual(allocations(helperBody(view, name)), [], name);
  }
});

console.log(`${n} ok`);
