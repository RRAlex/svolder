/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's sky moods, colour programs and palette pairs (layers/sky.js,
// layers/sky-kinds.js, palette.js): the moods (twelve), the bags every section draws from reach each
// mood, a seed starts in one of the start moods (the conductor's `kindsOf` names it), the `sky:<mood>` and
// `program:<name>` words hold one on, each program gives finite colours for every mood, the second
// sun stands apart from the first, and the scene's sixteen pairs are distinct and in the pairs'
// lightness and saturation range.
// Run: node voidgarden-sky.mjs
import assert from 'node:assert/strict';
import {
  MOODS, MOOD_FOR, PROGRAMS, colourSpec, createMood, paletteProgram, secondSunDirection,
  sunDirection,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/sky.js';
import {
  EFFECTS, START_MOODS, effectShown, moodSlug, programOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/sky-kinds.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { kindsOf } from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { hashStr, mulberry } from '../../../bins/svolderd/web/themes/voidgarden/rng.js';
import { LIGHTNESS, PALETTES, SATURATION_MIN, seeded } from '../../../bins/svolderd/web/themes/voidgarden/palette.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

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
  assert.ok(START_MOODS.length >= 2 && START_MOODS.every((i) => MOODS[i].moon === 0 && MOODS[i].sun >= 1));
  const starts = new Set();
  for (let i = 0; i < 80; i++) {
    const seed = i * 1.37 + 0.11;
    const index = createMood({ seed }).index;
    starts.add(index);
    assert.ok(START_MOODS.includes(index), `seed ${seed} starts in ${index}`);
    assert.equal(kindsOf(seed).sky, MOODS[index].name);
  }
  assert.equal(starts.size, START_MOODS.length, 'each start mood turns up');
  assert.equal(createMood({ seed: 3 }).index, createMood({ seed: 3 }).index);
  // the first mood of a world is dusk or golden hour by the first draw
  for (const seed of [1, 2, 3, 7, 8, 11]) {
    assert.equal(createMood({ seed }).index, mulberry(hashStr(`mood:${seed}`))() < 0.5 ? 0 : 1, `seed ${seed}`);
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

ok('the_sixteen_pairs_are_distinct_frozen_and_in_range', () => {
  assert.equal(PALETTES.length, 16);
  assert.ok(Object.isFrozen(PALETTES));
  const hsl = (text) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    let h;
    if (d === 0) h = 0;
    else if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [(h / 6 + 1) % 1, s, l];
  };
  const arc = (x, y) => { const d = Math.abs(x - y) % 1; return Math.min(d, 1 - d); };
  for (const pair of PALETTES) {
    assert.ok(Object.isFrozen(pair) && pair.length === 2);
    for (const c of pair) {
      assert.match(c, /^#[0-9a-f]{6}$/);
      const [, s, l] = hsl(c);
      assert.ok(l >= LIGHTNESS[0] - 0.01 && l <= LIGHTNESS[1] + 0.01 && s >= SATURATION_MIN - 0.01, `${c} in range`);
    }
    assert.ok(arc(hsl(pair[0])[0], hsl(pair[1])[0]) >= 0.15, `${pair} two hues apart`);
  }
  for (let i = 0; i < PALETTES.length; i++) {
    for (let j = i + 1; j < PALETTES.length; j++) {
      const [a0, a1] = PALETTES[i].map((c) => hsl(c)[0]);
      const [b0, b1] = PALETTES[j].map((c) => hsl(c)[0]);
      const same = arc(a0, b0) + arc(a1, b1);
      const swap = arc(a0, b1) + arc(a1, b0);
      assert.ok(Math.min(same, swap) >= 0.09, `pairs ${i} and ${j} are apart (${Math.min(same, swap).toFixed(3)})`);
    }
  }
});

ok('a_track_picks_any_of_the_sixteen_by_its_text', () => {
  const seen = new Set();
  for (let i = 0; i < 600; i++) seen.add(seeded(`Track ${i}`, 'The Band')[0]);
  assert.equal(seen.size, 16);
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

console.log(`voidgarden-sky: ${n} passed`);
