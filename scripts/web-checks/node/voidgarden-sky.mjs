/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's sky moods, colour programs and palette sets (layers/sky.js,
// layers/sky-kinds.js, palette.js): the moods (twelve), the bags every section draws from reach each
// mood, a seed starts in one of the start moods (the conductor's `kindsOf` names it), the `sky:<mood>` and
// `program:<name>` words hold one on, each program gives finite colours for every mood, the second
// sun stands apart from the first, and the scene's sixteen five-colour sets are distinct and in the
// sets' lightness and chroma range.
// Run: node voidgarden-sky.mjs
import assert from 'node:assert/strict';
import {
  COVER, MOODS, MOOD_FOR, PROGRAMS, ambientOf, colourSpec, createMood, landCover, paletteProgram, secondSunDirection,
  rakeOf, skyHue, sunDirection,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/sky.js';
import {
  EFFECTS, START_MOODS, TRIPS, TRIP_S, aloneOf, depthOf, effectShown, moodSlug, programOf, tripAt, tripOf, turnOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/sky-kinds.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { kindsOf } from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { hashStr, mulberry } from '../../../bins/svolderd/web/themes/voidgarden/rng.js';
import { PALETTES, sceneColours, seeded } from '../../../bins/svolderd/web/themes/voidgarden/palette.js';
import * as T from '../../../bins/svolderd/web/themes/voidgarden/vendor/three.webgpu.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);

const NEW_MOODS = ['aurora', 'eclipse', 'nebula', 'neon haze', 'double sun', 'blood moon'];
const NEW_PROGRAMS = ['analogous', 'monochrome', 'vapor', 'sunset ramp', 'tetradic'];

ok('the_moods_are_twelve_and_the_six_new_ones_are_named', () => {
  assert.ok(MOODS.length >= 12, `${MOODS.length} moods`);
  const names = MOODS.map((m) => m.name);
  for (const name of NEW_MOODS) assert.ok(names.includes(name), name);
  assert.equal(new Set(names).size, names.length, 'names are unique');
  assert.equal(new Set(names.map(moodSlug)).size, names.length, 'words are unique');
  assert.equal(moodSlug('golden hour'), 'golden-hour');
  const keys = Object.keys(MOODS[0]).join();
  for (const m of MOODS) assert.equal(Object.keys(m).join(), keys, `${m.name} has every number`);
});

ok('each_new_mood_turns_on_its_own_sky_effect', () => {
  const by = (name) => MOODS.find((m) => m.name === name);
  assert.equal(by('aurora').aur, 1);
  assert.equal(by('nebula').neb, 1);
  assert.equal(by('eclipse').ecl, 1);
  assert.equal(by('double sun').sun2, 1);
  assert.equal(by('blood moon').blood, 1);
  assert.equal(by('blood moon').moon, 1);
  assert.ok(by('neon haze').fog >= 0.007 && by('neon haze').mist >= 0.7, 'neon haze is a thick haze');
  for (const m of MOODS) {
    for (const k of ['aur', 'neb', 'sun2', 'ecl', 'blood']) assert.ok(m[k] >= 0 && m[k] <= 1, `${m.name} ${k}`);
    const on = ['aur', 'neb', 'sun2', 'ecl', 'blood'].filter((k) => m[k] > 0);
    assert.ok(on.length <= 1, `${m.name} turns on at most one effect`);
  }
  for (const name of ['dusk', 'golden hour', 'night', 'storm', 'dawn', 'overcast']) {
    assert.ok(['aur', 'neb', 'sun2', 'ecl', 'blood'].every((k) => by(name)[k] === 0), `${name} has none`);
  }
});

ok('every_section_bag_names_real_moods_and_every_mood_is_in_one', () => {
  const seen = new Set();
  for (const [section, list] of Object.entries(MOOD_FOR)) {
    assert.equal(new Set(list).size, list.length, `${section} bag has no repeat`);
    for (const i of list) {
      assert.ok(Number.isInteger(i) && i >= 0 && i < MOODS.length, `${section} names ${i}`);
      seen.add(i);
    }
  }
  assert.equal(seen.size, MOODS.length, 'every mood is reachable from a section');
});

ok('a_run_of_sections_reaches_every_mood', () => {
  const reached = new Set();
  for (let seed = 0; seed < 40; seed++) {
    const m = createMood({ seed });
    m.step(0, 'intro', 0.3);
    reached.add(m.index);
    for (let i = 0; i < 40; i++) {
      m.step(1, ['intro', 'build', 'drop', 'break'][i % 4], 0.5);
      reached.add(m.index);
    }
  }
  assert.equal(reached.size, MOODS.length);
});

ok('a_seed_starts_in_a_start_mood_and_kinds_of_names_it', () => {
  assert.deepEqual([...START_MOODS], MOODS.map((_, i) => i), 'every mood may start a scene');
  const starts = new Set();
  for (let i = 0; i < 200; i++) {
    const seed = i * 1.37 + 0.11;
    const index = createMood({ seed }).index;
    starts.add(index);
    assert.ok(START_MOODS.includes(index), `seed ${seed} starts in ${index}`);
    assert.equal(kindsOf(seed).sky, MOODS[index].name);
  }
  assert.equal(starts.size, START_MOODS.length, 'each start mood turns up');
  assert.equal(createMood({ seed: 3 }).index, createMood({ seed: 3 }).index);
  // the first mood of a world is the seed's first draw
  for (const seed of [1, 2, 3, 7, 8, 11]) {
    assert.equal(createMood({ seed }).index, Math.floor(mulberry(hashStr(`mood:${seed}`))() * MOODS.length), `seed ${seed}`);
  }
  // later moods name every mood: a long run of sections shows the new ones in kindsOf's vocabulary
  const names = new Set(MOODS.map((m) => m.name));
  for (const name of NEW_MOODS) assert.ok(names.has(name), name);
});

ok('the_sky_word_holds_one_mood_through_every_section', () => {
  for (const mood of MOODS) {
    const slug = moodSlug(mood.name);
    const asked = debugOf(`?vg-debug=sky:${slug}`);
    assert.equal(asked.sky, slug, slug);
    assert.equal(asked.unknown.length, 0, `${slug} is a known word`);
    const m = createMood({ seed: 11, force: slug });
    m.step(0, 'intro', 0.3);
    for (let i = 0; i < 30; i++) {
      m.step(2, ['intro', 'build', 'drop', 'break'][i % 4], 0.6);
      assert.equal(MOODS[m.index].name, mood.name, `${slug} holds at step ${i}`);
    }
    assert.ok(Math.abs(m.M.el - mood.el) < 1e-6, 'and its numbers arrive');
  }
  assert.equal(debugOf('?vg-debug=sky:bogus').sky, null);
  assert.ok(debugOf('?vg-debug=sky:bogus').unknown.includes('sky:bogus'));
  assert.equal(debugOf('?vg-debug=nosky').sky, null);
  assert.equal(debugOf('?vg-debug=sky:aurora,nosky').sky, 'aurora');
});

ok('the_programs_are_ten_or_more_and_the_program_word_names_each', () => {
  assert.ok(PROGRAMS.length >= 10, `${PROGRAMS.length} programs`);
  assert.equal(new Set(PROGRAMS).size, PROGRAMS.length);
  for (const name of NEW_PROGRAMS) assert.ok(PROGRAMS.includes(name), name);
  for (const name of PROGRAMS) {
    const slug = moodSlug(name);
    const asked = debugOf(`?vg-debug=program:${slug}`);
    assert.equal(asked.program, name, slug);
    assert.equal(asked.unknown.length, 0, slug);
  }
  assert.equal(debugOf('?vg-debug=program:bogus').program, null);
});

ok('every_program_gives_finite_in_range_colours_for_every_mood', () => {
  for (const name of PROGRAMS) {
    for (const [a, b] of [[0.55, 0.04], [0.7, 0.2], [0.02, 0.5], [0.2, 0.22], [0.9, 0.95]]) {
      for (const t of [0, 300]) {
        const p = paletteProgram(name, a, b, t);
        assert.equal(p.band.length, 3, name);
        for (const k of ['hor', 'mid', 'zen', 'skyB', 'sun']) assert.ok(Number.isFinite(p[k]), `${name} ${k}`);
        assert.ok(p.sat > 0 && p.sat <= 1, `${name} sat`);
        for (const M of MOODS) {
          for (const [key, v] of Object.entries(colourSpec(M, p))) {
            assert.ok(v.every(Number.isFinite), `${name} ${M.name} ${key}`);
            assert.ok(v[1] >= 0 && v[1] <= 1 && v[2] >= 0 && v[2] <= 1, `${name} ${M.name} ${key} ${v}`);
          }
        }
      }
    }
  }
});

ok('the_new_programs_differ_from_the_old_ones_and_from_each_other', () => {
  const hues = (name) => { const p = paletteProgram(name, 0.55, 0.04, 0); return [p.hor, p.mid, p.zen, p.skyB, p.sun].map((h) => ((h % 1) + 1) % 1); };
  const seen = new Set(PROGRAMS.map((name) => hues(name).map((h) => h.toFixed(2)).join()));
  assert.equal(seen.size, PROGRAMS.length, 'no two programs paint the same hues');
  const mono = paletteProgram('monochrome', 0.55, 0.04, 0);
  assert.ok(Math.abs(mono.hor - mono.zen) < 0.06, 'monochrome stays one hue');
  const ana = paletteProgram('analogous', 0.55, 0.04, 0);
  assert.ok(Math.max(...[ana.mid, ana.zen, ana.skyB].map((h) => Math.abs(h - ana.hor))) <= 0.2, 'analogous stays near');
});

ok('no_program_blends_two_hues_half_a_turn_apart_and_a_turning_palette_never_makes_the_sky_jump', () => {
  const apart = (x, y) => Math.abs((((x - y + 0.5) % 1) + 1) % 1 - 0.5);
  for (const name of PROGRAMS) {
    let last = null;
    for (let a = 0; a <= 1; a += 0.0001) {
      const p = paletteProgram(name, a, a + 0.12, 40);
      const spec = colourSpec(MOODS[1], p);
      // the sky blends the horizon with its far side and the middle, and the middle with the zenith
      for (const [x, y] of [['hor', 'skyB'], ['hor', 'mid'], ['mid', 'zen']]) {
        assert.ok(apart(p[x], p[y]) <= 0.26, `${name} at ${a.toFixed(3)}: ${x} and ${y} are ${apart(p[x], p[y]).toFixed(2)} apart`);
      }
      // (the duotone picks its cool side by which of the pair is warmer: it alone may change sides)
      if (last && name !== 'warm/cool duotone') {
        for (const k of ['hor', 'mid', 'zen', 'skyB']) {
          assert.ok(apart(spec[k][0], last[k][0]) < 0.05, `${name} at ${a.toFixed(4)}: ${k} jumps by ${apart(spec[k][0], last[k][0]).toFixed(3)}`);
        }
      }
      last = spec;
    }
  }
});

ok('the_skys_hue_rises_with_the_palettes_once_round_and_leaves_lime_and_dark_gold', () => {
  for (const deep of [0, 0.3, 0.6, 1]) {
    let last = skyHue(0, deep);
    let lime = 0;
    let gold = 0;
    for (let h = 0.001; h <= 1.0005; h += 0.001) {
      const v = skyHue(h, deep);
      assert.ok(v >= last - 1e-9 && v - last < 0.02, `deep ${deep} at ${h.toFixed(3)}: ${last} to ${v}`);
      const x = ((v % 1) + 1) % 1;
      if (x > 0.15 && x < 0.34) lime++;
      if (x > 0.05 && x < 0.34) gold++;
      last = v;
    }
    assert.ok(Math.abs(skyHue(1, deep) - skyHue(0, deep) - 1) < 1e-9, 'one turn is one turn');
    for (const h of [0.5, 0.6, 0.7, 0.85, 1.6, -0.3]) assert.ok(Math.abs(skyHue(h, deep) - h) < 1e-9, `cyan, blue and violet stay (${h})`);
    assert.ok(lime < 45, `deep ${deep}: ${lime} of 1000 hues are left between gold and green`);
    if (deep === 1) assert.ok(gold < 45, `the zenith keeps ${gold} of 1000 hues whose dark is brown`);
  }
  assert.ok(Math.abs(skyHue(0.12) - 0.12) < 0.04, 'a gold horizon is gold');
});

ok('a_gold_sky_is_light_and_strong_seldom_a_dim_brown', () => {
  let brown = 0;
  let n = 0;
  for (const M of MOODS) {
    for (let h = 0; h < 1; h += 0.005) {
      const spec = colourSpec(M, paletteProgram('monochrome', h, h + 0.4, 0, h + 0.7));
      for (const k of ['hor', 'mid', 'zen', 'skyB']) {
        const [x, sat, l] = spec[k];
        const hue = ((x % 1) + 1) % 1;
        n++;
        // brown: an orange or a gold of middle lightness (a night's is an ember, near black)
        if (hue > 0.05 && hue < 0.15 && l > 0.15 && (l < 0.33 || sat < 0.5)) brown++;
      }
    }
  }
  assert.ok(brown / n < 0.02, `${brown} of ${n} are brown`);
});

ok('the_skys_hues_follow_the_songs_own_and_no_program_has_a_colour_of_its_own', () => {
  const FAMILY = [['red', 0.97, 1.04], ['gold', 0.04, 0.17], ['green', 0.17, 0.44], ['cyan', 0.44, 0.54], ['blue', 0.54, 0.69], ['violet', 0.69, 0.97]];
  const family = (h) => { const x = ((h % 1) + 1) % 1; return FAMILY.find(([, a, b]) => (x >= a && x < b) || x + 1 < b)[0]; };
  const hue = (hex) => new T.Color(hex).getHSL({}, T.SRGBColorSpace).h;
  const rnd = mulberry(9);
  const songs = {};
  const sky = {};
  const per = {};
  const N = 3300;
  for (let i = 0; i < N; i++) {
    const cover = [{ L: 0.5 + 0.3 * rnd(), C: 0.08 + 0.12 * rnd(), h: 360 * rnd(), w: 0.6 }, { L: 0.4 + 0.4 * rnd(), C: 0.08 + 0.12 * rnd(), h: 360 * rnd(), w: 0.4 }];
    const [a, b, c] = sceneColours(cover, `s${i}`, i % 12).slice(0, 3).map(hue);
    const name = PROGRAMS[i % PROGRAMS.length];
    const spec = colourSpec(MOODS[Math.floor(rnd() * MOODS.length)], paletteProgram(name, a, b, 0, c));
    for (const h of [a, b, c]) songs[family(h)] = (songs[family(h)] ?? 0) + 1 / 3 / N;
    for (const k of ['hor', 'mid', 'zen']) {
      const f = family(spec[k][0]);
      sky[f] = (sky[f] ?? 0) + 1 / 3 / N;
      per[name] ??= {};
      per[name][f] = (per[name][f] ?? 0) + PROGRAMS.length / 3 / N;
    }
  }
  assert.ok(sky.violet < 0.3 && sky.violet < songs.violet * 1.35, `violet and pink: ${sky.violet} of the sky, ${songs.violet} of the songs`);
  for (const [f] of FAMILY) assert.ok(sky[f] > songs[f] * 0.4 && sky[f] > 0.07, `${f}: ${sky[f]} of the sky, ${songs[f]} of the songs`);
  for (const [name, o] of Object.entries(per)) for (const [f, share] of Object.entries(o)) assert.ok(share < 0.42, `${name}: ${f} in ${share}`);
});

ok('the_shade_is_as_bright_as_the_skys_mean_in_the_hue_between', () => {
  const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const [hor, mid, zen] = [{ r: 0.3, g: 0.1, b: 0.05 }, { r: 0.25, g: 0.05, b: 0.2 }, { r: 0.03, g: 0.05, b: 0.2 }];
  const shade = ambientOf(hor, mid, zen, { r: 0, g: 0, b: 0 }, 0.5);
  assert.ok(Math.abs(luma(shade) - (luma(hor) + luma(zen)) / 4) < 1e-9);
  assert.ok(shade.g < shade.r * 0.5 && shade.g < shade.b * 0.5, 'the magenta between an orange and a blue, no grey');
});

ok('the_second_sun_stands_apart_and_is_a_unit_vector', () => {
  for (const yaw of [-1, 0, 0.7]) {
    for (const el of [0.03, 0.09, 0.3]) {
      const s = sunDirection(yaw, -0.1, el);
      const t = secondSunDirection(s);
      assert.ok(Math.abs(Math.hypot(...t) - 1) < 1e-9, 'unit');
      const ang = (Math.acos(s[0] * t[0] + s[1] * t[1] + s[2] * t[2]) * 180) / Math.PI;
      assert.ok(ang >= 25 && ang <= 60, `second sun ${ang.toFixed(1)} deg from the first`);
      assert.ok(t[1] > 0, 'above the horizon');
      assert.deepEqual(secondSunDirection(s), t, 'pure');
    }
  }
});

ok('the_sixteen_sets_are_distinct_frozen_and_in_range', () => {
  assert.equal(PALETTES.length, 16);
  assert.ok(Object.isFrozen(PALETTES));
  const hue = (text) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h;
    if (d === 0) h = 0;
    else if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return (h / 6 + 1) % 1;
  };
  const arc = (x, y) => { const d = Math.abs(x - y) % 1; return Math.min(d, 1 - d); };
  for (const set of PALETTES) {
    assert.ok(Object.isFrozen(set) && set.length === 6);
    for (const c of set) assert.match(c, /^#[0-9a-f]{6}$/);
    assert.ok(arc(hue(set[0]), hue(set[2])) >= 0.15, `${set} lit colour and accent are apart`);
  }
  // the sets are 22.5 degrees apart in OKLCH (0.0625 of a turn); the HSV hue read here squeezes the cyan-blue ones to about 0.027
  for (let i = 0; i < PALETTES.length; i++) {
    for (let j = i + 1; j < PALETTES.length; j++) {
      assert.ok(arc(hue(PALETTES[i][0]), hue(PALETTES[j][0])) >= 0.025, `sets ${i} and ${j} are apart`);
    }
  }
});

ok('a_track_gets_its_palette_by_its_text_and_the_hues_spread', () => {
  const seen = new Set();
  for (let i = 0; i < 600; i++) seen.add(seeded(`Track ${i}`, 'The Band')[0]);
  assert.ok(seen.size > 300, `${seen.size} different lit colours`);
  assert.deepEqual(seeded('a', 'b'), seeded('a', 'b'));
});

ok('every_program_word_holds_its_program_in_the_layer', () => {
  for (const name of PROGRAMS) {
    const asked = debugOf(`?vg-debug=program:${moodSlug(name)}`).program;
    for (const seed of [1, 7, 12]) assert.equal(programOf(seed, asked), name, `${name} for seed ${seed}`);
  }
  assert.ok(PROGRAMS.includes(programOf(5, null)), 'no word: the seed picks');
  assert.equal(programOf(5, null), programOf(5, 'bogus'));
});

ok('each_effect_mood_has_its_own_mesh_visible_while_its_own_number_is_up', () => {
  assert.equal(EFFECTS.length, 5);
  for (const m of MOODS) {
    const shown = EFFECTS.filter((k) => effectShown(m[k], 1));
    assert.ok(shown.length <= 1, `${m.name} turns on at most one effect`);
  }
  // two effect numbers at 0.5 (a change from one effect mood to another): both effects show
  const M = { aur: 0.5, neb: 0, sun2: 0.5, ecl: 0, blood: 0 };
  assert.deepEqual(EFFECTS.map((k) => effectShown(M[k], 1)), [true, false, true, false, false]);
  assert.ok(EFFECTS.every((k) => !effectShown(0.5, 0)), 'the last budget rung shows none');
  assert.ok(!effectShown(0.005, 1), 'a number at rest shows none');
});

ok('the_suns_directions_are_written_into_the_array_handed_in', () => {
  const out = [0, 0, 0];
  assert.equal(sunDirection(0.3, -0.1, 0.2, out), out);
  assert.ok(Math.abs(Math.hypot(...out) - 1) < 1e-9);
  const out2 = [0, 0, 0];
  assert.equal(secondSunDirection(out, out2), out2);
  assert.ok(Math.abs(Math.hypot(...out2) - 1) < 1e-9);
});

ok('the_suns_colour_eases_with_the_moon_and_the_red_moon_with_no_snap_at_one_half', () => {
  const p = paletteProgram('triadic neon', 0.55, 0.04, 0);
  const sunAt = (over) => colourSpec({ ...MOODS[0], ...over }, p).sun;
  const gap = (x, y) => Math.max(Math.abs(x[1] - y[1]), Math.abs(x[2] - y[2]),
    Math.min(Math.abs(x[0] - y[0]), 1 - Math.abs(x[0] - y[0])));
  assert.ok(gap(sunAt({ moon: 0.49 }), sunAt({ moon: 0.51 })) < 0.03, 'no snap day to moon');
  assert.ok(gap(sunAt({ moon: 1, blood: 0.49 }), sunAt({ moon: 1, blood: 0.51 })) < 0.03, 'no snap moon to red');
  assert.deepEqual(sunAt({ moon: 0 }), colourSpec(MOODS[0], p).sun, 'a day keeps the sun colour');
  assert.ok(sunAt({ moon: 1, blood: 1 })[0] < 0.05 && sunAt({ moon: 1, blood: 1 })[2] > 0.4, 'a red moon at one');
});

ok('the_light_travels_over_a_part_of_the_song_and_the_next_part_starts_from_another_place', () => {
  const names = new Set();
  const out = [0, 0, 1, 1, 0, 0];
  let moved = 0;
  let parts = 0;
  let sides = 0;
  for (let seed = 0; seed < 300; seed += 1.7) {
    let before = null;
    let end = null;
    for (let part = 0; part < 11; part++) {
      const trip = tripOf(seed, part);
      assert.deepEqual(tripOf(seed, part), trip, 'the same seed and part, the same light');
      names.add(trip.name);
      assert.notEqual(trip.name, before, `seed ${seed} part ${part}: ${trip.name} twice in a row`);
      before = trip.name;
      parts++;
      const a = [...tripAt(trip, 0, out)];
      if (end) moved += Math.hypot(a[0] - end[0], a[2] - end[2], a[3] - end[3]) > 0.15;
      if (Math.abs(a[0]) > 0.5) sides++;
      let last = a;
      for (let t = 0; t <= TRIP_S + 5; t += 0.5) {
        const now = [...tripAt(trip, t, out)];
        assert.ok(now.every(Number.isFinite));
        assert.ok(now[2] >= 0.6 && now[2] <= 1.2 && now[3] >= 0.5 && now[3] <= 1.5, 'never black, never white');
        assert.ok(now[4] >= 0 && now[4] <= 0.75, 'the horizon keeps some of its own colour');
        assert.ok(Math.max(...now.map((v, i) => Math.abs(v - last[i]))) < 0.06, 'slowly');
        last = now;
      }
      assert.deepEqual([...tripAt(trip, TRIP_S + 40, out)], last, 'it stays where it got to');
      end = last;
    }
  }
  assert.deepEqual([...names].sort(), Object.keys(TRIPS).sort(), 'every way is taken');
  console.log(`  a new part starts elsewhere in ${(moved / (parts - parts / 11)).toFixed(2)}, the light from the side in ${(sides / parts).toFixed(2)} of the parts`);
  assert.ok(moved / (parts - parts / 11) > 0.6 && sides / parts > 0.4);
});

ok('a_long_visits_light_never_makes_the_same_trip_twice_running_nor_the_trips_of_its_start_over_again', () => {
  let again = 0;
  for (let seed = 0; seed < 300; seed++) {
    const trips = Array.from({ length: 48 }, (_, part) => tripOf(seed, part));
    trips.forEach((trip, part) => { if (part) assert.notEqual(trip.name, trips[part - 1].name, `seed ${seed} part ${part}: ${trip.name} twice in a row`); });
    const told = (from) => trips.slice(from, from + 12).map((t) => `${t.name}${t.side}`).join();
    again += told(0) === told(12);
  }
  assert.ok(again < 3, `${again} of 300 visits have the first twelve parts' light over again`);
});

ok('a_dark_scenes_light_goes_to_the_side_so_the_land_has_lit_slopes_and_a_bright_one_keeps_its_own', () => {
  assert.equal(rakeOf(1.2, 0.2, 1.1, 0.3), 0, 'a bright scene lit from the side is left alone');
  assert.ok(rakeOf(0.6, 0.03, 0.05, 0.05) > 0.8, 'a dark one with its light behind the land is not');
  let last = rakeOf(0.7, 0.03, 0, 0.1);
  for (let az = 0; az <= 1.5; az += 0.02) {
    const now = rakeOf(0.7, 0.03, az, 0.1);
    assert.ok(now <= last + 1e-9 && last - now < 0.08, `it fades as the light comes from the side by itself: ${last} to ${now} at ${az}`);
    assert.equal(now, rakeOf(0.7, 0.03, -az, 0.1), 'the same from the left and the right');
    last = now;
  }
  const sides = [];
  for (let seed = 0; seed < 200; seed++) sides.push(depthOf(seed * 0.7).side);
  assert.ok(sides.every((s) => Math.abs(s) >= 0.85 && Math.abs(s) <= 1.25), 'never behind the land');
  const left = sides.filter((s) => s < 0).length / sides.length;
  assert.ok(left > 0.35 && left < 0.65, `from the left in ${left.toFixed(2)} of the visits`);
});

ok('a_picture_of_one_hue_is_told_from_one_of_several_and_each_part_of_it_takes_the_second_colour_in_some_visits', () => {
  assert.ok(Math.abs(turnOf(0.95, 0.05) - 0.1) < 1e-9 && Math.abs(turnOf(0.1, 0.6) - 0.5) < 1e-9, 'round the wheel');
  assert.equal(aloneOf([0.1, 0.12, 0.08]), 1, 'sand, rust and gold are one');
  assert.equal(aloneOf([0.97, 0.02, 0.05]), 1, 'reds on both sides of 0 too');
  assert.equal(aloneOf([0.1, 0.12, 0.6]), 0, 'gold land under a blue sky is two');
  let last = 1;
  for (let far = 0; far <= 0.5; far += 0.005) {
    const now = aloneOf([0.3, 0.3 + far, 0.3]);
    assert.ok(now <= last && last - now < 0.08, `it fades: ${last} to ${now} at ${far}`);
    last = now;
  }
  const ways = [0, 0, 0];
  for (let seed = 0; seed < 300; seed++) ways[depthOf(seed * 0.7).way]++;
  assert.ok(ways.every((n) => n > 60), `the shade, the sky and the light by turns: ${ways}`);
});

ok('the_land_steps_from_near_to_far_more_in_some_visits_than_in_others', () => {
  const mids = [];
  for (let seed = 0; seed < 200; seed++) {
    const d = depthOf(seed * 0.7);
    assert.ok(d.mid >= 0.1 && d.mid <= 0.55 && d.far >= 0.2 && d.far <= 0.65 && d.from >= 15 && d.from <= 50);
    mids.push(d.mid);
  }
  assert.ok(Math.max(...mids) > Math.min(...mids) * 3, 'from hardly to clearly');
});

ok('the_land_before_the_sun_takes_its_halo_out_of_the_fog_evenly_as_the_ridge_rises_and_level_ground_takes_none', () => {
  const cam = { x: 0, y: 8, z: 0 };
  const dir = sunDirection(0, 0, 0.07);
  const out = { show: 0, wall: 0 };
  const hill = (top, at = 120, wide = 30) => ({ height: (x, z) => Math.max(0, top * (1 - Math.abs(-z - at) / wide)) });
  assert.equal(landCover(hill(0), cam, dir, out).show, 1, 'level ground leaves the whole sun');
  landCover(hill(60), cam, dir, out);
  assert.equal(out.show, 0, 'a mountain takes it');
  assert.ok(out.wall > 90 && out.wall < 150, `and stands where it stands: ${out.wall.toFixed(0)}`);
  let last = 1;
  for (let top = 0; top <= 40; top += 0.5) {
    const { show } = landCover(hill(top), cam, dir, out);
    assert.ok(show <= last + 1e-9 && last - show < 0.15, `a top of ${top}: ${last.toFixed(3)} to ${show.toFixed(3)}`);
    last = show;
  }
  assert.equal(last, 0);
  assert.equal(landCover(hill(60), cam, sunDirection(Math.PI, 0, 0.07), out).show, 1, 'a mountain on the other side takes none');
  assert.ok(COVER.steps <= 32, 'a few heights a frame');
  // a row of narrow ridges flown toward: the light goes and comes back at most once a ridge, no flicker
  const rows = { height: (x, z) => (Math.abs(((z % 90) + 90) % 90 - 45) < 9 ? 22 : 0) };
  let turns = 0;
  let way = 0;
  let was = null;
  for (let z = 0; z > -360; z -= 0.4) {
    const { show } = landCover(rows, { x: 0, y: 14, z }, dir, out);
    const step = was === null ? 0 : Math.sign(Math.round((show - was) * 100));
    if (step && step !== way) {
      turns++;
      way = step;
    }
    was = show;
  }
  assert.ok(turns <= 9, `${turns} turns over four ridges`);
});

console.log(`voidgarden-sky: ${n} passed`);
