/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the hero's life (layers/hero-life.js, and its use in layers/hero.js): the
// stages (seed, grow, whole, split, fuse, dissolve, motes, gather, shrink), the paths of different
// seeds over the same music, no 8- or 16-bar clock over a long run, the same life from the same
// seed and inputs, a song that never splits and one that dissolves on every drop, the children
// (2 to 5, in one draw, shed by the budget), the dissolve drawn as motes, and Calm. No clock, no
// random, no GPU. Run: node voidgarden-life.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const life = await import(`${WEB}layers/hero-life.js`);
const hero = await import(`${WEB}layers/hero.js`);
const { mulberry, hashStr } = await import(`${WEB}rng.js`);

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

/**
 * A made-up song as a list of timed moments: sections every 17 to 43 s (drop, break, build in a
 * rough order), peaks and flux jumps scattered with the energy, none on a bar. The same `song`
 * is the same list.
 */
function track(song, seconds = 600) {
  const r = mulberry(hashStr(`song:${song}`));
  const out = [];
  const kinds = ['build', 'drop', 'break', 'drop', 'build', 'drop', 'break'];
  let t = 4 + r() * 10;
  let i = 0;
  while (t < seconds) {
    out.push({ at: t, kind: 'section', section: kinds[i++ % kinds.length] });
    t += 17 + r() * 26;
  }
  for (let at = r() * 3; at < seconds;) {
    at += 1.5 + r() * 9;
    out.push({ at, kind: r() < 0.7 ? 'peak' : 'morph', section: 'build' });
  }
  out.sort((a, b) => a.at - b.at);
  return out;
}
/** The section at time `t` of a track (the last section moment before it). */
const sectionAt = (moments, t) => {
  let s = 'intro';
  for (const m of moments) {
    if (m.at > t) break;
    if (m.kind === 'section') s = m.section;
  }
  return s;
};

/** One life over a track at `rate` steps a second; returns the life and its stage entries. */
function run(seed, moments, { seconds = 600, rate = 30, calm = false } = {}) {
  const l = life.createLife(seed);
  const entries = [];
  let last = l.s.stage;
  const dt = 1 / rate;
  let next = 0;
  const note = (at) => {
    l.act.form = 0;
    l.act.burst = 0;
    l.act.wire = -1;
    if (l.s.stage !== last) {
      entries.push({ at, stage: l.s.stage });
      last = l.s.stage;
    }
  };
  for (let i = 0; i < seconds * rate; i++) {
    const at = (i + 1) * dt;
    const energy = 0.3 + 0.5 * Math.abs(Math.sin(at / 31));
    while (next < moments.length && moments[next].at <= at) {
      const m = moments[next++];
      l.moment(m.kind, m.kind === 'section' ? m.section : sectionAt(moments, at), energy, calm);
      note(at);
    }
    l.step({ sdt: dt, energy, flux: 0.3, calm });
    note(at);
  }
  return { l, entries };
}
const pathOf = (r) => r.entries.map((e) => e.stage).join('>');

await ok('a_new_life_is_a_seed_that_grows_into_a_whole_sphere', () => {
  const { l, entries } = run(3, [], { seconds: 40 });
  assert.deepEqual(entries.slice(0, 2).map((e) => e.stage), ['grow', 'whole']);
  assert.equal(l.s.body, 1);
  assert.ok(entries[0].at < 8, 'it starts growing within 8 s');
  assert.ok(entries[1].at - entries[0].at > 2, 'the growth takes seconds');
  assert.equal(life.STAGES.length, 9);
});

await ok('the_paths_of_different_seeds_over_the_same_music_differ', () => {
  const song = track(1);
  const paths = new Set();
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const p = pathOf(run(seed, song));
    paths.add(p);
    for (const s of p.split('>')) seen.add(s);
  }
  assert.ok(paths.size >= 30, `${paths.size} of 40 seeds took a path of their own`);
  // the stages that exist across the seeds: every one of them is taken by someone
  for (const s of life.STAGES) assert.ok(s === 'seed' || seen.has(s), `${s} is taken by some seed`);
});

await ok('the_same_seed_and_inputs_give_the_same_life_and_a_changed_input_another', () => {
  const song = track(2);
  const a = run(9, song);
  const b = run(9, song);
  assert.equal(pathOf(a), pathOf(b));
  assert.deepEqual(a.entries, b.entries);
  assert.deepEqual(Array.from(a.l.s.kids), Array.from(b.l.s.kids));
  // another song's moments move the life
  assert.notDeepEqual(run(9, track(3)).entries, a.entries);
});

await ok('the_life_has_no_8_or_16_bar_clock_over_a_long_run', () => {
  const bar = 2; // 120 bpm
  const hit = { 8: 0, 16: 0 };
  let total = 0;
  const gaps = [];
  for (let seed = 1; seed <= 30; seed++) {
    const { entries } = run(seed, track(seed + 100), { seconds: 1200 });
    const times = entries.filter((e) => e.stage !== 'grow').map((e) => e.at);
    for (let i = 0; i < times.length; i++) {
      total++;
      for (const k of [8, 16]) {
        const ph = (times[i] / bar) % k;
        if (ph < 0.5 || ph > k - 0.5) hit[k]++;
      }
      if (i) gaps.push(times[i] - times[i - 1]);
    }
  }
  assert.ok(total > 400, `${total} stage changes`);
  // chance is 1/8 of the changes within half a bar of an 8-bar line, 1/16 of a 16-bar line
  assert.ok(hit[8] / total < 0.2, `${hit[8]} of ${total} on an 8-bar line`);
  assert.ok(hit[16] / total < 0.12, `${hit[16]} of ${total} on a 16-bar line`);
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
  assert.ok(sd / mean > 0.5, `the gaps vary (cv ${(sd / mean).toFixed(2)})`);
});

await ok('a_song_may_never_split_and_another_dissolves_on_every_drop', () => {
  let never = 0;
  let dropper = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const c = life.createLife(seed).character;
    if (c.split === 0 && !c.dropSplit) {
      never++;
      const { entries } = run(seed, track(7), { seconds: 900 });
      assert.ok(!entries.some((e) => e.stage === 'split'), `seed ${seed} never splits`);
    }
    if (c.dropDissolve) {
      dropper++;
      // drops 90 s apart, with a break between: each drop dissolves
      const moments = [];
      for (let k = 0; k < 8; k++) {
        moments.push({ at: 30 + k * 90, kind: 'section', section: 'drop' });
        moments.push({ at: 75 + k * 90, kind: 'section', section: 'break' });
      }
      const { entries } = run(seed, moments, { seconds: 800 });
      const dissolves = entries.filter((e) => e.stage === 'dissolve').length;
      assert.ok(dissolves >= 7, `seed ${seed} dissolved ${dissolves} of 8 drops`);
    }
  }
  assert.ok(never >= 5, `${never} of 60 songs never split`);
  assert.ok(dropper >= 3, `${dropper} of 60 songs dissolve on every drop`);
});

await ok('the_stages_follow_each_other_in_the_allowed_order', () => {
  const next = {
    seed: ['grow'], grow: ['whole'], whole: ['split', 'dissolve', 'shrink'], split: ['fuse'],
    fuse: ['whole'], dissolve: ['motes'], motes: ['gather'], gather: ['whole'], shrink: ['seed'],
  };
  for (let seed = 1; seed <= 30; seed++) {
    const { l } = run(seed, track(seed), { seconds: 900 });
    const path = l.path;
    for (let i = 1; i < path.length; i++) {
      assert.ok(next[path[i - 1]].includes(path[i]), `${path[i - 1]} to ${path[i]} (seed ${seed})`);
    }
  }
});

await ok('a_split_makes_2_to_5_children_that_orbit_and_fuse_back', () => {
  const counts = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const l = life.createLife(seed);
    l.to('split');
    counts.add(l.s.n);
    assert.ok(l.s.n >= 2 && l.s.n <= life.KID_MAX);
    // every child out has a size and a place off the centre, the rest are zero
    for (let k = 0; k < life.KID_MAX; k++) {
      const [x, y, z, s] = Array.from(l.s.kids.slice(k * 4, k * 4 + 4));
      if (k < l.s.n) assert.ok(s > 0.1 && Math.hypot(x, y, z) > 1, `child ${k} of ${l.s.n}`);
      else assert.deepEqual([x, y, z, s], [0, 0, 0, 0]);
    }
    // they orbit: a second later each is elsewhere
    const before = Array.from(l.s.kids);
    for (let i = 0; i < 60; i++) l.step({ sdt: 1 / 30, energy: 0.5 });
    assert.notDeepEqual(Array.from(l.s.kids), before);
  }
  assert.deepEqual([...counts].sort(), [2, 3, 4, 5]);
});

await ok('the_step_allocates_nothing_and_keeps_its_buffers', () => {
  const l = life.createLife(5);
  const kids = l.s.kids;
  const o = l.step({ sdt: 1 / 30 });
  for (let i = 0; i < 300; i++) assert.equal(l.step({ sdt: 1 / 30, energy: 0.6 }), o);
  assert.equal(l.s.kids, kids);
});

await ok('calm_never_splits_or_dissolves_and_closes_what_is_open', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const { entries } = run(seed, track(seed), { seconds: 600, calm: true });
    assert.ok(!entries.some((e) => e.stage === 'split' || e.stage === 'dissolve'),
      `seed ${seed} in Calm`);
  }
  const l = life.createLife(4);
  l.to('split');
  for (let i = 0; i < 30 * 12; i++) l.step({ sdt: 1 / 30, calm: true });
  assert.equal(l.s.stage, 'whole');
  assert.equal(l.s.kidMix, 0);
});

// ----------------------------------------------------------------------------- in the hero state
const CAM = {
  x: 0, y: 6, z: -4, fov: 55, aspect: 1.6, right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1],
};
const U = { bass: 0.5, mid: 0.4, high: 0.3, loud: 0.5, l: 0.4, r: 0.4, flux: 0.2, cent: 0.45,
  flat: 0.2, calm: 0, morph: 0, time: 1, peak: 0 };
const go = (s, over = {}) => s.step({
  dt: 1 / 30, sdt: 1 / 30, u: U, cam: CAM, events: [], snap: false, ...over,
});

await ok('the_hero_state_runs_the_life_and_draws_the_dissolve_as_motes', () => {
  let seed = 0;
  for (let k = 1; k < 200 && !seed; k++) if (life.createLife(k).character.dropDissolve) seed = k;
  assert.ok(seed, 'a seed dissolves on every drop');
  const s = hero.createHeroState(seed);
  go(s, { dt: 0, sdt: 0, snap: true });
  assert.equal(s.life.s.stage, 'whole', 'a probe frame settles');
  assert.equal(s.plan.state.form, 0);
  go(s, { events: [{ type: 'section', section: 'drop' }] });
  assert.equal(s.life.s.stage, 'dissolve');
  assert.equal(s.out.burst, 1, 'the dissolve bursts');
  for (let i = 0; i < 30 * 3; i++) go(s);
  const w = s.plan.state.w;
  assert.ok(w[2] > 0.8 && w[0] < 0.1, `the wires become motes: ${w}`);
  assert.ok(s.life.s.mote > 0.9);
  // the gathering brings the sphere back
  s.life.to('gather');
  for (let i = 0; i < 30 * 12; i++) go(s);
  assert.equal(s.life.s.stage, 'whole');
  assert.ok(s.plan.state.w[0] > 0.9, 'the lattice is back');
});

await ok('a_split_from_a_particle_form_goes_to_a_wire_form_and_a_probe_frame_is_whole', () => {
  let seed = 0;
  for (let k = 1; k < 200 && !seed; k++) if (life.createLife(k).character.dropSplit) seed = k;
  assert.ok(seed, 'a seed splits on every drop');
  const s = hero.createHeroState(seed);
  go(s, { dt: 0, sdt: 0, snap: true });
  s.plan.to(3);
  s.plan.settle();
  go(s, { events: [{ type: 'section', section: 'drop' }] });
  assert.equal(s.life.s.stage, 'split');
  assert.ok(s.plan.state.form <= 1, 'the children are wire spheres');
  // a snap frame later: the whole sphere, no children
  go(s, { dt: 0, sdt: 0, snap: true });
  assert.equal(s.life.s.stage, 'whole');
  assert.equal(s.life.s.kidMix, 0);
});

await ok('an_explore_morph_is_always_taken_and_other_morphs_are_the_songs_to_take', () => {
  const taken = [];
  for (let seed = 1; seed <= 40; seed++) {
    const s = hero.createHeroState(seed);
    go(s, { dt: 0, sdt: 0, snap: true });
    for (let i = 0; i < 60; i++) go(s, { dt: 1, sdt: 1, events: [{ type: 'morph' }] });
    taken.push(s.plan.state.morphs);
    const e = hero.createHeroState(seed);
    go(e, { dt: 0, sdt: 0, snap: true });
    go(e, { dt: 1, sdt: 1, events: [{ type: 'morph', explore: true }] });
    assert.equal(e.plan.state.morphs, 1);
  }
  assert.ok(taken.some((k) => k < 10), 'some songs take few of the morphs');
  assert.ok(new Set(taken).size >= 5, `songs take their own number of them: ${taken}`);
});

await ok('an_explore_morph_in_an_open_stage_is_kept_and_paid_when_whole_again', () => {
  for (const stage of ['dissolve', 'fuse', 'gather', 'shrink', 'split', 'motes']) {
    const s = hero.createHeroState(11);
    go(s, { dt: 0, sdt: 0, snap: true });
    s.life.to(stage);
    const was = s.plan.state.morphs;
    go(s, { events: [{ type: 'morph', explore: true }] });
    for (let i = 0; i < 30 * 40 && s.plan.state.morphs === was; i++) go(s);
    assert.equal(s.plan.state.morphs, was + 1, `${stage}: the morph is applied once whole`);
  }
});

await ok('a_section_event_changes_the_form_for_a_song_that_takes_it', () => {
  let changed = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const s = hero.createHeroState(seed);
    go(s, { dt: 0, sdt: 0, snap: true });
    const c = s.life.character;
    c.take.section = 1; c.split = 0; c.dissolve = 0; c.rebirth = 0;
    c.dropSplit = false; c.dropDissolve = false;
    const was = s.plan.state.form;
    go(s, { events: [{ type: 'section', section: 'build' }] });
    if (s.plan.state.form !== was) changed++;
  }
  assert.ok(changed >= 15, `${changed} of 20 changed form`);
});

await ok('the_motes_keep_drawn_while_they_gather', () => {
  const l = life.createLife(2);
  l.to('gather');
  assert.equal(l.s.moting, true, 'at mote 0.4');
  for (let i = 0; i < 30 * 20 && l.s.stage === 'gather'; i++) l.step({ sdt: 1 / 30 });
  assert.equal(l.s.stage, 'whole');
  assert.equal(l.s.moting, false);
});

await ok('the_life_files_use_no_clock_no_random_and_keep_to_100_columns', () => {
  const text = readFileSync(new URL(`${WEB}layers/hero-life.js`, import.meta.url), 'utf8');
  for (const bad of [/Math\.random/, /Date\.now/, /performance\.now/]) {
    assert.ok(!bad.test(text.replace(/\/\/.*$/gm, '')), `${bad}`);
  }
  for (const [i, line] of text.split('\n').entries()) {
    assert.ok(line.length <= 100, `hero-life.js:${i + 1} is ${line.length} columns`);
  }
});

await ok('the_wires_are_capped_below_white_and_never_added_up', () => {
  assert.ok(hero.HERO.wireCap > 0.5 && hero.HERO.wireCap < 1);
  const text = readFileSync(new URL(`${WEB}layers/hero.js`, import.meta.url), 'utf8');
  const wires = text.slice(text.indexOf('const wireMaterial'), text.indexOf('const latticeMat'));
  assert.ok(wires.includes('T.NormalBlending') && !wires.includes('AdditiveBlending'));
  const kids = text.slice(text.indexOf('const kidMaterial'), text.indexOf('const kids = new'));
  assert.ok(kids.includes('T.NormalBlending'));
});

console.log(`voidgarden-life: ${n} passed`);
