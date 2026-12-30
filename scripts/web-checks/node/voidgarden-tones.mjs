/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the scenes' colours (themes/voidgarden/colour-sets.js, palette.js `sceneColours`) and the roles things take
// of them (tones.js, tsl/lib.js `tones`). It measures repetition, never a recipe: each scene stands off the last ten, no hue,
// idea or way of using colour leads a run, light and dark still separate things and nothing is mud; over many covers and
// visits no thing keeps one colour of its own; the same visit and scene give the same colours, an arrangement passes
// smoothly into the next, and the live uniforms follow the scene's colours, a chord's turn and the palette cue.

import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';
import { COVERS } from './fixtures/covers.mjs';

const VG = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${VG}vendor/three.webgpu.js`);
const S = await import(`${VG}vendor/three.tsl.js`);
const { createLib } = await import(`${VG}tsl/lib.js`);
const {
  HEX, hueGap, oklchLinear, oklchOf, sceneColours, scenesOf, setGap,
} = await import(`${VG}palette.js`);
const { KINDS, WAYS } = await import(`${VG}colour-sets.js`);
const {
  PERIOD, ROLES, mixTones, stepOf, tonesOf,
} = await import(`${VG}tones.js`);
const { GAS_LEVELS, MOODS, gasTones } = await import(`${VG}tsl/space.js`);
const { GRID_SCHEMES, LINES } = await import(`${VG}worlds/looks.js`);

const { ok } = cases(process.argv[2]);

const SEEDS = 40;
/** The colours of scene `s` of the cover `i`. */
const FIVE = [HEX.lit, HEX.secondary, HEX.accent, HEX.base, HEX.spark];
const sceneOf = (i, s) => {
  const hexes = sceneColours(COVERS[i], `song ${i}`, s % 13);
  return FIVE.map((j) => hexes[j]);
};
/** Eight families of 45 degrees. */
const family = (h) => Math.floor((((h % 360) + 360) % 360) / 45);
const shareOf = (hues) => {
  const count = new Map();
  for (const h of hues) count.set(family(h), (count.get(family(h)) ?? 0) + 1);
  return Math.max(...count.values()) / hues.length;
};

/** How far apart the coloured ones of a set's first three stand, degrees. */
const spreadOf = (three) => {
  const lit = three.filter((t) => t[1] > 0.03);
  return Math.max(0, ...lit.flatMap((p) => lit.map((q) => hueGap(p[2], q[2]))));
};

/** The things that wear a set, by the text their key starts with and what they ask for. */
const THINGS = [
  ...MOODS.map((m) => [`gas:${m}`, { levels: GAS_LEVELS }]),
  ['grid', GRID_SCHEMES[0].spec],
  ...['canyon', 'room', 'pyramids', 'arch', 'mountains'].map((k) => [`wire:${k}`, LINES]),
];

ok('nothing_keeps_one_colour_of_its_own_over_covers_and_visits', () => {
  for (const [name, spec] of THINGS) {
    const all = ROLES.map(() => []);
    for (let i = 0; i < COVERS.length; i++) {
      const here = [];
      for (let s = 0; s < SEEDS; s++) {
        const set = tonesOf(sceneOf(i, s), `${name}:${s * 7 + i}`, 0, spec);
        set.forEach((t, r) => all[r].push(t[2]));
        here.push(set[0][2]);
      }
      // one song alone: its scenes are its cover's colours, so a colour may lead there more often than over all songs
      assert.ok(shareOf(here) <= 0.6, `${name} on cover ${i}: one colour leads ${shareOf(here)}`);
    }
    // eight families: an even spread is 0.125 each; five of the twelve covers are red, and a dark is never a yellow
    ROLES.forEach((role, r) => assert.ok(shareOf(all[r]) <= (role === 'dark' ? 0.35 : 0.27), `${name} ${role}: one colour in ${shareOf(all[r])}`));
  }
});

ok('a_set_holds_colours_that_stand_apart_and_light_and_dark_and_no_mud', () => {
  let apart = 0;
  let sets = 0;
  for (const [name, spec] of [...THINGS, ['plain', {}]]) {
    for (let i = 0; i < COVERS.length; i++) {
      for (let s = 0; s < SEEDS; s++) {
        const set = tonesOf(sceneOf(i, s), `${name}:${s}`, s % 3, spec);
        const [main, second, accent, dark] = set;
        assert.ok(accent[0] - Math.max(dark[0], 0) > 0.5, `${name} ${i} ${s}: light and dark`);
        assert.ok(main[0] - dark[0] > 0.22 && second[0] - dark[0] > 0.12, `${name}: the dark is dark: ${main} | ${second} | ${dark}`);
        for (const [L, C, h] of set) {
          assert.ok(L > 0 && L < 0.95 && C >= 0 && h >= 0 && h < 360, `${name}: ${[L, C, h]}`);
          assert.ok(C < 0.06 || !(h > 70 && h < 130 && L < 0.82), `${name}: mud ${[L, C, h]}`);
          for (const v of oklchLinear(L, C, h)) assert.ok(v >= 0 && v <= 1 && Number.isFinite(v));
        }
        sets++;
        assert.ok(Math.abs(main[0] - second[0]) > 0.04, `${name} ${i} ${s}: areas that touch differ in light: ${main} | ${second}`);
        if (spreadOf([main, second, accent]) >= 60) apart++;
      }
    }
  }
  assert.ok(apart / sets > 0.7, `the colours of one set stand 60 degrees apart in ${apart / sets}`);
});

ok('the_same_visit_and_scene_give_the_same_set_and_the_next_visit_another', () => {
  let same = 0;
  for (let s = 0; s < 200; s++) {
    const scene = sceneOf(s % 12, s);
    const a = tonesOf(scene, `gas:veil:${s}`, 0);
    assert.deepEqual(a, tonesOf(scene, `gas:veil:${s}`, 0));
    const b = tonesOf(scene, `gas:veil:${s + 1000}`, 0);
    if (hueGap(a[0][2], b[0][2]) < 15 && hueGap(a[1][2], b[1][2]) < 15) same++;
  }
  assert.ok(same < 40, `${same} of 200 pairs of visits look alike`);
});

ok('a_known_colour_is_worn_on_about_a_third_of_the_visits', () => {
  const natural = { main: [0.7, 0.2, 45], second: [0.6, 0.2, 30], accent: [0.9, 0.14, 95], dark: [0.2, 0.08, 25] };
  let known = 0;
  for (let s = 0; s < 1200; s++) {
    const set = tonesOf(sceneOf(3, s), `fire:${s}`, 0, { natural });
    if (hueGap(set[0][2], 45) <= 8 && hueGap(set[2][2], 95) <= 8) known++;
  }
  assert.ok(Math.abs(known / 1200 - 1 / 3) < 0.06, `${known / 1200}`);
  // never on a scene that leads with that hue already
  const same = Array.from({ length: 200 }, (_, s) => tonesOf(['#d06a20', '#2b6bd0', '#d8e6a0', '#120a06', '#2b6bd0'], `fire:${s}`, 0, { natural }));
  assert.ok(same.every((set) => set[0][0] !== natural.main[0]));
});

/** Runs of 40 scenes: twelve covers, the worlds and the loudness of a session. */
const LANDS = ['ground', 'space', 'grid', 'underwater', 'sky', 'tunnel', 'mirror', 'data'];
const contextOf = (i) => (n) => ({ loud: [0.2, 0.6, 0.8, 0.4, 1][(n + i) % 5], land: LANDS[(n * 3 + i) % 8] });
const RUNS = COVERS.map((cover, i) => scenesOf(cover, `run ${i}`, 39, contextOf(i)));

ok('what_lies_against_a_wide_area_mostly_stands_off_its_hue_and_dim_areas_are_seldom_gold', () => {
  const gold = (h) => h > 42 && h < 118;
  let [n, near, plain, brown] = [0, 0, 0, 0];
  for (let i = 0; i < 600; i++) {
    const hexes = sceneOf(i % COVERS.length, i);
    const water = tonesOf(hexes, `sea:${i}`, 0, { dim: true });
    const beside = tonesOf(hexes, `bed:${i}`, 0, { dim: true, beside: () => water[0][2] });
    n++;
    if (hueGap(beside[0][2], water[0][2]) < 40) near++;
    if (hueGap(tonesOf(hexes, `bed:${i}`, 0, { dim: true })[0][2], water[0][2]) < 40) plain++;
    if (gold(water[0][2])) brown++;
    assert.deepEqual(beside, tonesOf(hexes, `bed:${i}`, 0, { dim: true, beside: () => water[0][2] }), 'the same again');
  }
  console.log(`   within 40 degrees ${(100 * near / n).toFixed(0)} % (${(100 * plain / n).toFixed(0)} % unasked), gold ${(100 * brown / n).toFixed(0)} %`);
  assert.ok(near < plain * 0.7, `${near} of ${n} beside, ${plain} unasked`);
  assert.ok(brown / n < 0.12, `${brown} of ${n} wide dim areas are gold`);
});

ok('no_two_scenes_share_a_set_and_each_stands_off_the_last_ten', () => {
  const seen = new Set();
  const near = [];
  RUNS.forEach((run, i) => run.forEach((scene, n) => {
    const text = scene.hexes.join();
    assert.ok(!seen.has(text), `run ${i} scene ${n} was worn before`);
    seen.add(text);
    if (n === 0) return;
    const gap = Math.min(...run.slice(Math.max(0, n - 10), n).map((p) => setGap(scene.set, p.set)));
    near.push(gap);
    assert.ok(gap > 0.1, `run ${i} scene ${n} stands only ${gap} off one of the last ten`);
    assert.ok(hueGap(scene.set[0][2], run[n - 1].set[0][2]) > 43, `run ${i} scene ${n} leads like the one before`);
  }));
  near.sort((p, q) => p - q);
  assert.ok(near[Math.floor(near.length / 2)] > 0.17, `in the middle ${near[Math.floor(near.length / 2)]}`);
});

ok('no_hue_idea_or_way_of_using_colour_leads_a_run', () => {
  RUNS.forEach((run, i) => {
    const most = (of) => {
      const counts = {};
      for (const scene of run) counts[of(scene)] = (counts[of(scene)] ?? 0) + 1;
      return Math.max(...Object.values(counts)) / run.length;
    };
    const lead = Math.max(...Array.from({ length: 36 }, (_, h) => run.filter((x) => hueGap(x.set[0][2], h * 10) <= 22.5).length)) / run.length;
    assert.ok(lead <= 0.3, `run ${i}: one hue leads ${lead} of its scenes`);
    assert.ok(most((x) => x.way) <= 0.35, `run ${i}: one way of using colour in ${most((x) => x.way)}`);
    assert.ok(most((x) => x.from) <= 0.3, `run ${i}: one idea in ${most((x) => x.from)}`);
    assert.ok(new Set(run.map((x) => x.way)).size >= 6, `run ${i}: ${new Set(run.map((x) => x.way)).size} ways`);
    // one family of hues is one look among many
    const narrow = run.map((x) => spreadOf(x.set.slice(0, 3)) < 75);
    assert.ok(narrow.filter(Boolean).length / run.length <= 1 / 6, `run ${i}: ${narrow.filter(Boolean).length} scenes in one family of hues`);
    assert.ok(!narrow.some((x, n) => x && narrow[n - 1]), `run ${i}: two in a row`);
  });
  const all = RUNS.flat();
  for (const w of WAYS) assert.ok(all.some((x) => x.way === w.name), `${w.name} never comes`);
  for (const k of KINDS) assert.ok(all.some((x) => x.from === k.name), `${k.name} never comes`);
  for (const from of ['cover', 'daring']) assert.ok(all.some((x) => x.from === from), `${from} never comes`);
});

ok('light_and_dark_still_separate_things_and_nothing_is_mud', () => {
  RUNS.forEach((run, i) => run.forEach((scene, n) => {
    const at = `run ${i} scene ${n} (${scene.from}, ${scene.way})`;
    const tones = scene.hexes.map(oklchOf);
    assert.ok(Math.abs(tones[0][0] - tones[1][0]) > 0.05, `${at}: the two wide colours differ in light`);
    assert.ok(tones[HEX.base][0] < 0.26, `${at}: a real dark`);
    assert.ok(Math.max(tones[0][0], tones[1][0], tones[2][0], tones[HEX.spark][0]) > 0.6, `${at}: something is bright`);
    for (const [L, C, h] of scene.set) assert.ok(!(h > 72 && h < 128 && C > 0.07 && L < 0.8), `${at}: khaki ${[L, C, h]}`);
  }));
});

ok('a_song_starts_with_its_covers_colour_and_meets_it_often', () => {
  let met = 0;
  let all = 0;
  COVERS.forEach((cover, i) => {
    if (!cover) return;
    assert.ok(hueGap(RUNS[i][0].set[0][2], cover[0].h) < 16, `cover ${i}: the first scene leads ${RUNS[i][0].set[0][2]}`);
    for (const scene of RUNS[i]) {
      all++;
      if (scene.set.some((t) => t[1] > 0.02 && hueGap(t[2], cover[0].h) < 30)) met++;
    }
  });
  assert.ok(met / all > 0.5, `the cover's colour is in ${met / all} of its scenes`);
});

ok('a_scenes_context_leans_its_colours_and_the_same_song_gives_the_same_again', () => {
  const chroma = (loud) => {
    let sum = 0;
    for (let i = 0; i < 60; i++) for (const s of scenesOf(COVERS[i % 12], `ctx ${i}`, 6, () => ({ loud, land: 'ground' })).slice(1)) sum += s.set[0][1] + s.set[1][1];
    return sum / 360;
  };
  const [quiet, loud] = [chroma(0), chroma(1)];
  assert.ok(loud > quiet * 1.15, `a loud song's wide colours are the stronger: ${loud} against ${quiet}`);
  const again = scenesOf(COVERS[1], 'run 1', 39, contextOf(1)).map((x) => x.hexes);
  assert.deepEqual(again, RUNS[1].map((x) => x.hexes));
  assert.deepEqual(sceneColours(COVERS[1], 'run 1', 12, contextOf(1)), RUNS[1][12].hexes, 'asked alone');
});

ok('a_visits_set_rests_and_then_passes_smoothly_into_the_next', () => {
  const at = { k: 0, m: 0 };
  let still = 0;
  let last = null;
  const scene = sceneOf(1, 0);
  const out = ROLES.map(() => [0, 0, 0]);
  const N = 4000;
  for (let i = 0; i < N; i++) {
    stepOf((i / N) * PERIOD * 4, 'gas:veil:5', at);
    if (at.m === 0) still++;
    mixTones(tonesOf(scene, 'gas:veil:5', at.k), tonesOf(scene, 'gas:veil:5', at.k + 1), at.m, out);
    const [p, q] = [tonesOf(scene, 'gas:veil:5', at.k), tonesOf(scene, 'gas:veil:5', at.k + 1)];
    out.forEach(([L, C, h], r) => assert.ok(C >= Math.min(p[r][1], q[r][1]) * 0.6 || L < 0.35, `grey on the way: ${[L, C, h]}`));
    if (last) ROLES.forEach((_, r) => assert.ok((hueGap(out[r][2], last[r][2]) < 3 || out[r][0] < 0.4) && Math.abs(out[r][0] - last[r][0]) < 0.02, `jump at ${i}`));
    last = out.map((t) => [...t]);
  }
  assert.ok(still / N > 0.4, `at rest ${still / N}`);
});

const HEXES = (i, s = 0) => sceneColours(COVERS[i], `song ${i}`, s);
const hexOf = (node) => `#${node.value.getHexString()}`;

ok('at_a_new_part_the_colours_change_places_one_role_after_the_other_and_a_part_that_returns_has_its_own_again', () => {
  const lib = createLib(T, S, 'webgl2');
  const u = lib.uniformBlock();
  const hexes = HEXES(2);
  lib.setUniforms(u, { colRate: 1, time: 0 }, hexes, '', null, 'groove');
  // a visit whose slow turn rests for the whole of the case
  const visit = [...Array(40).keys()].find((v) => [0, 25, 50].every((t) => stepOf(t, `gas:veil:${v}`).m === 0 && stepOf(t, `gas:veil:${v}`).k === 0));
  const gas = lib.tones(`gas:veil:${visit}`, { levels: GAS_LEVELS });
  const show = () => ROLES.map((role) => hexOf(gas[role]));
  const groove = show();
  let time = 1;
  const play = (part, seconds) => {
    const began = ROLES.map(() => null);
    const from = show();
    for (let i = 0; i < seconds * 30; i++) {
      time += 1 / 30;
      lib.setUniforms(u, { colRate: 1 - Math.exp(-1.5 / 30), time }, hexes, '', null, part);
      show().forEach((hex, r) => { if (began[r] === null && hex !== from[r]) began[r] = i / 30; });
    }
    return began;
  };
  const near = (a, b) => a.every((hex, i) => {
    const [p, q] = [oklchOf(hex), oklchOf(b[i])];
    return Math.abs(p[0] - q[0]) < 0.02 && Math.abs(p[1] - q[1]) < 0.02;
  });
  const began = play('drop', 12);
  const drop = show();
  assert.ok(!near(groove, drop), 'another arrangement');
  assert.ok(began[0] < 0.5 && began[1] > began[0] + 0.8 && began[2] > began[1] + 0.8, `one after the other: ${began}`);
  play('break', 12);
  assert.ok(!near(drop, show()), 'and another');
  play('groove', 12);
  assert.ok(near(groove, show()), 'the part that returns has its own again');
  lib.setUniforms(u, { colRate: 1, time: time + 0.1 }, hexes, '', null, 'drop');
  assert.ok(near(drop, show()), 'a new scene has its part at once');
});

ok('the_live_colours_follow_the_scene_the_chord_and_the_palette_cue_and_are_let_go', () => {
  const lib = createLib(T, S, 'webgl2');
  const u = lib.uniformBlock();
  const rig = { colRate: 1, time: 0 };
  lib.setUniforms(u, rig, HEXES(1));
  const gas = gasTones({ lib }, 9);
  assert.deepEqual(Object.keys(gas), [...MOODS]);
  const want = tonesOf(sceneOf(1, 0), 'gas:ember:9', stepOf(0, 'gas:ember:9').k, { levels: GAS_LEVELS });
  const near = (node, t, what) => {
    const [L, C, h] = oklchOf(hexOf(node));
    assert.ok(Math.abs(L - t[0]) < 0.03 && (C < 0.03 || hueGap(h, t[2]) < 12), `${what}: ${[L, C, h]} for ${t}`);
  };
  if (stepOf(0, 'gas:ember:9').m === 0) near(gas.ember.main, want[0], 'main');
  const before = hexOf(gas.ember.main);
  lib.setUniforms(u, rig, HEXES(5));
  assert.notEqual(hexOf(gas.ember.main), before, 'another scene, other colours');
  const five = hexOf(gas.ember.main);
  lib.setUniforms(u, rig, HEXES(5), '', [1, 2, 0]);
  assert.equal(hexOf(gas.ember.main), five, 'a chord leaves the wide areas where they are');
  assert.notEqual(`#${u.colA.value.getHexString()}`, HEXES(5)[0], 'and turns the lights');
  lib.setUniforms(u, rig, HEXES(5));
  u.palShift = 0.25;
  lib.setUniforms(u, rig, HEXES(5));
  assert.ok(hueGap(oklchOf(hexOf(gas.ember.main))[2], oklchOf(five)[2]) > 30, 'the palette cue turns them');
  u.palShift = 0;
  lib.setUniforms(u, { colRate: 0.5, time: 0 }, HEXES(1));
  assert.notEqual(hexOf(gas.ember.main), before, 'a slow change is on its way');
  for (const name of MOODS) gas[name].drop();
  const left = hexOf(gas.ember.main);
  lib.setUniforms(u, rig, HEXES(3));
  assert.equal(hexOf(gas.ember.main), left, 'a dropped set no longer moves');
});

console.log(`${n} ok`);
