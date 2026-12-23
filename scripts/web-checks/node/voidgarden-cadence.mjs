// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the effects' cadence (themes/voidgarden/vj/cadence.js and what reads it: layers/post.js's accents,
// layers/lens.js, layers/veil.js, layers/veil-kinds.js, vj/conductor.js): the glitch family (the noisy blocks, the CRT
// lines, the tear, the pixel sort) comes only as bursts on the snare and rarely, never as a layer that stays on; the
// flower and the side strips come less often; a lens enters and leaves on the 8-bar grid; one main thing and one accent
// at a time; and each part of a song has its own shape (a build tenses, a drop releases, a breakdown strips to the scene
// and one accent). Songs are fixtures/vj-songs.mjs's. Run: node voidgarden-cadence.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { songOf } from './fixtures/vj-songs.mjs';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { createAccents } from '../../../bins/svolderd/web/themes/voidgarden/layers/post.js';
import {
  GLITCH_ACCENTS, GLITCH_STYLES, TUNING as CADENCE, createBurst, createCadence, isGlitchStyle,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/cadence.js';
import {
  FLOWER_WEIGHT, GRID_BARS, KALEIDO_WEIGHT, STRIPS_WEIGHT, createLens, lensCount, onGridBars, pickExtraLens, pickLens, restBars, runBars, SHAPES,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';
import { levelOf } from '../../../bins/svolderd/web/themes/voidgarden/layers/light-rig.js';
import { VEILS, pickVeil } from '../../../bins/svolderd/web/themes/voidgarden/layers/veil-kinds.js';
import { createCoverLens, lensHeld, lensUsable } from '../../../bins/svolderd/web/themes/voidgarden/layers/cover-lens.js';
import { COVER_EFFECTS } from '../../../bins/svolderd/web/themes/voidgarden/layers/cover-effects.js';
import { veilLayer } from '../../../bins/svolderd/web/themes/voidgarden/layers/veil.js';
import { createMemory } from '../../../bins/svolderd/web/themes/voidgarden/vj/memory.js';
import { createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { TUNING as SURPRISE } from '../../../bins/svolderd/web/themes/voidgarden/vj/surprise.js';

const THEME = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const T = await import(new URL('vendor/three.webgpu.js', THEME));
const S = await import(new URL('vendor/three.tsl.js', THEME));

let n = 0;
const only = process.argv[2];
const ok = async (name, fn) => {
  if (only && !name.includes(only)) return;
  await fn();
  n++;
  console.log('ok', name);
};

const DT = 1 / 30;
/** A neutral VJ state at Motion `level` (1 Full, 0.5 Calm, 0 Still), a part and nothing in force. */
const vjOf = (level = 1, part = 'drop') => Object.assign(createV(), { level, part });
const GLITCH = new Set(GLITCH_STYLES);
const thr = 0.1;

/** A song through the real director and VJ at 30 steps a second; `each` is called per step with the step's events,
 * the director's state, the VJ's `V` and the step's values. */
function play(kind, seed, each, { motion = 'full', jumps = true, cover = false } = {}) {
  const song = songOf(kind, { seed });
  const feed = createFeed({ memory: createMemory() });
  const level = levelOf(motion, false);
  let first = true;
  for (const step of song.steps(30)) {
    if (first) {
      feed.director.state.seed = 12.34;
      first = false;
    }
    const events = feed.director.step(step.dt, {
      frame: step.frame, raw: step.raw, values: step.values, now: step.t * 1000, offsetMs: 0, mute: false, pause: false,
    });
    feed.vj.step(step.dt, {
      director: feed.director.state,
      values: step.values,
      events,
      level,
      afford: { drift: 1, vjfx: true },
      cover,
      wallMs: step.t * 1000,
      jump: (index, cover) => (jumps ? feed.director.jump?.(index, cover) : undefined),
    });
    each({
      t: step.t, dt: step.dt, events, d: feed.director.state, V: feed.vj.V, values: step.values,
    });
  }
  return song;
}

const lensInput = (c, more = {}) => ({
  section: c.d.section,
  bpm: c.d.bpm || 120,
  energy: c.d.groove.energy,
  flat: c.values.flat ?? 0.2,
  flux: c.values.flux ?? 0,
  entered: c.events.some((e) => e.type === 'section'),
  bar: c.events.some((e) => e.type === 'beat' && (e.beat ?? 0) % 4 === 0),
  kick: c.d.groove.kick,
  vj: c.V,
  events: c.events,
  ...more,
});

/** The glitch family's numbers for songs: seconds on screen (a glitch accent or lens over 0.1), the share of that
 * time within 0.45 s of a snare, and the accents' fires, from the real stream of events. `cadence` false runs the
 * accents as they were (no cadence), the comparison the numbers are read against. */
function measure(songs, { cadence = true } = {}) {
  const out = {
    seconds: 0, onScreen: 0, nearSnare: 0, barcode: 0, fires: { mosh: 0, vhs: 0, sort: 0, barcode: 0, flare: 0 }, windows: 0, snareFires: 0, bad: 0,
  };
  for (const [kind, seed] of songs) {
    const accents = createAccents(cadence ? { cadence: createCadence({ seed }) } : undefined);
    const lens = createLens();
    lens.reset(seed);
    let since = 99;
    let was = false;
    play(kind, seed, (c) => {
      const before = { ...accents.state.lastAt };
      accents.onEvents(c.events, { section: c.d.section, bpm: c.d.bpm || 120, t: c.t, calm: false, mute: false });
      accents.step(c.dt);
      lens.step(c.dt, lensInput(c));
      const snare = c.events.some((e) => e.type === 'snare');
      since = snare ? 0 : since + c.dt;
      for (const k of Object.keys(out.fires)) {
        if (accents.state.lastAt[k] !== before[k]) {
          out.fires[k]++;
          if (GLITCH_ACCENTS.includes(k)) {
            out.snareFires++;
            if (!snare) out.bad++;
          }
        }
      }
      const lv = accents.levels();
      let on = Math.max(lv.mosh, lv.vhs, lv.sort) > thr;
      for (const st of [lens.state, ...lens.slots]) if (st.amt > thr && GLITCH.has(st.name)) on = true;
      out.seconds += c.dt;
      if (lv.barcode > thr) out.barcode += c.dt;
      if (on) {
        out.onScreen += c.dt;
        if (since < 0.45) out.nearSnare += c.dt;
      }
      if (cadence && accents.cadence.open && !was) out.windows++;
      was = Boolean(cadence && accents.cadence.open);
    });
  }
  return out;
}

const SONGS = [['edm', 1], ['edm', 2], ['dense', 1]];

await ok('the_snare_burst_rises_on_a_hit_and_is_gone_within_half_a_second', async () => {
  const b = createBurst();
  assert.equal(b.step(DT, 0), 0, 'no hit, no burst');
  assert.ok(b.step(DT, 0.8) > 0.8, 'a hit raises it');
  assert.equal(b.step(DT, CADENCE.snareMin - 0.05) < 1, true, 'a hit under the least makes none of its own');
  let t = 0;
  while (b.level > 0.1 && t < 2) {
    b.step(DT, 0);
    t += DT;
  }
  assert.ok(t < 0.5, `under a tenth after ${t.toFixed(2)} s`);
  for (let i = 0; i < 30; i++) b.step(DT, 0);
  assert.equal(b.level, 0, 'and zero after a second');
});

await ok('the_glitch_accents_fire_only_on_a_snare_inside_a_window_and_rarely', async () => {
  const m = measure(SONGS);
  assert.ok(m.snareFires > 3, `the family does fire (${m.snareFires})`);
  assert.equal(m.bad, 0, 'every glitch accent fires on a step with a snare');
  const perMin = m.snareFires / (m.seconds / 60);
  assert.ok(perMin <= 8, `${perMin.toFixed(1)} glitch accents a minute (the base fires about 50)`);
  assert.ok(m.windows >= 1, 'a window opened');
});

await ok('the_glitch_family_is_on_screen_a_tenth_of_the_time_and_follows_the_snare_where_it_was_a_layer', async () => {
  // a glitch lens runs 8 bars or more, so one more or less in three songs is a third of the limit: twice the songs
  const m = measure([...SONGS, ['edm', 6], ['edm', 7], ['dense', 5]]);
  const perMin = m.onScreen / (m.seconds / 60);
  console.log(`  the glitch family: ${perMin.toFixed(1)} s a minute on screen`);
  assert.ok(perMin <= 6, `${perMin.toFixed(1)} s a minute on screen (the base: about 27)`);
  assert.ok(m.onScreen > 0.5, 'and it does show');
  assert.ok(m.nearSnare / m.onScreen >= 0.8, `${(m.nearSnare / m.onScreen).toFixed(2)} of it within 0.45 s of a snare (the base: 0.44)`);
});

await ok('the_old_accents_without_a_cadence_fire_on_every_bar_start_whatever_the_snare', async () => {
  // the comparison the numbers above are read against (the stream of events is the same)
  const old = measure(SONGS, { cadence: false });
  assert.ok(old.bad > 50, `${old.bad} glitch accents with no snare in the step`);
});

await ok('no_snare_no_glitch_a_song_with_none_and_a_silent_one_make_no_burst', async () => {
  for (const [kind, seed] of [['flat', 1], ['calm', 1], ['silence', 1]]) {
    const m = measure([[kind, seed]]);
    assert.equal(m.snareFires, 0, `${kind}: no glitch accent`);
    assert.equal(m.onScreen, 0, `${kind}: nothing on screen`);
  }
});

await ok('a_mute_a_pause_calm_and_still_end_a_burst_that_was_on_and_start_none', async () => {
  for (const hold of ['mute', 'pause', 'calm', 'still']) {
    const lens = createLens();
    lens.force('datamosh', 'full');
    const vj = vjOf(hold === 'still' ? 0 : 1);
    let peak = 0;
    for (let i = 0; i < 12; i++) {
      lens.step(DT, {
        section: 'drop', bpm: 128, events: i === 0 ? [{ type: 'snare', amp: 0.9 }] : [], vj: vjOf(1),
      });
      peak = Math.max(peak, lens.state.amt);
    }
    assert.ok(peak > 0.5, `${hold}: the burst shows first (${peak.toFixed(2)})`);
    // the events stop mid-burst and the hold comes: nothing is left after a second
    for (let i = 0; i < 30; i++) {
      lens.step(DT, {
        section: 'drop', bpm: 128, events: [], mute: hold === 'mute' || hold === 'pause', calm: hold === 'calm', vj,
      });
    }
    assert.ok(lens.state.amt < 0.01, `${hold}: gone (${lens.state.amt})`);
    // and a snare after it starts none
    lens.step(DT, {
      section: 'drop', bpm: 128, events: [{ type: 'snare', amp: 1 }], mute: hold === 'mute' || hold === 'pause', calm: hold === 'calm', vj,
    });
    for (let i = 0; i < 6; i++) {
      lens.step(DT, {
        section: 'drop', bpm: 128, events: [], mute: hold === 'mute' || hold === 'pause', calm: hold === 'calm', vj,
      });
    }
    assert.ok(lens.state.amt < 0.05, `${hold}: a snare starts none`);
    const accents = createAccents({ cadence: createCadence({ seed: 3 }) });
    for (let bar = 0; bar < 16; bar++) {
      accents.onEvents([{ type: 'beat', beat: bar * 4 }, { type: 'snare', amp: 1 }], {
        section: 'drop', bpm: 128, t: bar * 2, calm: hold === 'calm', mute: hold === 'mute' || hold === 'pause',
      });
    }
    if (hold !== 'still') assert.equal(accents.state.fires, 0, `${hold}: no accent`);
  }
});

await ok('a_glitch_lens_is_on_only_with_the_snare_and_any_other_lens_stays_on', async () => {
  const vj = vjOf(1);
  const lens = createLens();
  lens.force('crt', 'ring');
  let quiet = 0;
  for (let i = 0; i < 60; i++) {
    lens.step(DT, { section: 'drop', bpm: 128, events: [], vj });
    quiet = Math.max(quiet, lens.state.amt);
  }
  assert.ok(quiet < 0.01, `a glitch lens with no snare draws nothing (${quiet})`);
  let top = 0;
  let after = 0;
  for (let i = 0; i < 30; i++) {
    lens.step(DT, { section: 'drop', bpm: 128, events: i === 0 ? [{ type: 'snare', amp: 0.8 }] : [], vj });
    top = Math.max(top, lens.state.amt);
    if (i === 29) after = lens.state.amt;
  }
  assert.ok(top > 0.5 && after < 0.02, `a snare shows it (${top.toFixed(2)}) and it is gone (${after.toFixed(3)})`);
  const plain = createLens();
  plain.force('thermal', 'ring');
  for (let i = 0; i < 30; i++) plain.step(DT, { section: 'drop', bpm: 128, events: [], vj });
  assert.ok(plain.state.amt > 0.95, 'a lens of another family stays on');
  assert.ok(GLITCH_STYLES.every((s) => isGlitchStyle(s)) && !isGlitchStyle('thermal'));
  // a still has no VJ: the glitch lens is whole there, as a still always was
  const still = createLens();
  still.force('crt', 'ring');
  for (let i = 0; i < 30; i++) still.step(DT, { section: 'drop', bpm: 128, events: [] });
  assert.ok(still.state.amt > 0.95, 'no VJ: whole');
});

/** Scenes of 32 bars of a synthetic section script: the share of windows in which a slot shows the `shape`. */
function sceneShare(shapes, count) {
  const script = ['intro', 'build', 'drop', 'drop', 'break', 'build', 'drop', 'drop'];
  const hit = Object.fromEntries(shapes.map((s) => [s, 0]));
  let scenes = 0;
  for (let seed = 1; seed <= count; seed++) {
    const lens = createLens();
    lens.reset(seed);
    const bpm = 128;
    const per = Math.round((240 / bpm) * 30);
    const input = {
      section: 'build', bpm, energy: 0.6, flat: 0.5, flux: 0.3, entered: false, bar: false, vj: null, events: [], kick: 0,
    };
    const seen = new Set();
    let sec = 0;
    for (let b = 0; b < 32 * 8; b++) {
      input.bar = true;
      input.entered = b % 16 === 0;
      if (input.entered) input.section = script[sec++ % script.length];
      input.energy = input.section === 'drop' ? 0.8 : input.section === 'build' ? 0.5 : 0.25;
      input.flat = ((seed * 7 + b) % 10) / 10;
      input.flux = 0.3 + ((seed * 3 + b) % 5) / 10;
      for (let i = 0; i < per; i++) {
        lens.step(DT, input);
        input.bar = false;
        input.entered = false;
        for (const st of [lens.state, ...lens.slots]) {
          if (st.amt <= thr) continue;
          seen.add(st.shapeName);
          if (st.name === 'kaleidoscope' || st.name === 'mirror') seen.add('kal');
        }
      }
      if ((b + 1) % 32 === 0) {
        scenes++;
        for (const s of shapes) if (seen.has(s)) hit[s]++;
        seen.clear();
      }
    }
  }
  return Object.fromEntries(shapes.map((s) => [s, hit[s] / scenes]));
}

await ok('the_flower_is_one_scene_in_about_six_and_the_side_strips_under_half_as_often_as_before', async () => {
  // the bands fail on the base (star 0.566, strips 0.487 of the 32-bar scenes, measured on it)
  const share = sceneShare(['star', 'strips'], 60);
  assert.ok(share.star >= 0.14 && share.star <= 0.19, `the flower in ${share.star.toFixed(3)} of the scenes (the base: 0.57)`);
  assert.ok(share.strips >= 0.2 && share.strips <= 0.28, `the side strips in ${share.strips.toFixed(3)} of the scenes (the base: 0.49)`);
  assert.ok(FLOWER_WEIGHT < 1);
  // over 600 seeded picks (the main and the extra slots): the shares of one pick
  const secs = ['intro', 'build', 'drop', 'break'];
  const count = { n: 0, star: 0, strips: 0 };
  for (let i = 0; i < 600; i++) {
    const args = {
      seed: i, index: i, section: secs[i % 4], noisy: ((i * 37) % 100) / 100, energy: ((i * 53) % 100) / 100,
    };
    const p = i % 3 === 2 ? pickExtraLens({ ...args, slot: 1 }) : pickLens(args);
    if (!p) continue;
    count.n++;
    if (p.shape === 'star') count.star++;
    if (p.shape === 'strips') count.strips++;
  }
  assert.ok(count.n > 300, `${count.n} picks`);
  assert.ok(count.star / count.n >= 0.03 && count.star / count.n <= 0.06, `star ${(count.star / count.n).toFixed(3)} of a pick (the base: 0.075)`);
  assert.ok(count.strips / count.n <= 0.066, `strips ${(count.strips / count.n).toFixed(3)} of a pick (the base: 0.068)`);
});

await ok('the_kaleidoscope_and_the_mirror_are_in_about_one_scene_in_three_not_a_default', async () => {
  // the 32-bar scenes that show either (measured: the base 0.48, a weight of 4 gave 0.67 and made them the default)
  const share = sceneShare(['kal'], 60);
  assert.ok(KALEIDO_WEIGHT > 1 && KALEIDO_WEIGHT < 2.5, `weight ${KALEIDO_WEIGHT}`);
  assert.ok(share.kal >= 0.28 && share.kal <= 0.45, `in ${share.kal.toFixed(3)} of the scenes (the base: 0.48, a weight of 4: 0.67)`);
});

/** The share of the time, per section, that no slot shows a lens (the synthetic script, 60 seeds). */
function noLensShare() {
  const script = ['intro', 'build', 'drop', 'drop', 'break', 'build', 'drop', 'drop'];
  const none = {};
  const tot = {};
  for (let seed = 1; seed <= 60; seed++) {
    const lens = createLens();
    lens.reset(seed);
    const bpm = 128;
    const per = Math.round((240 / bpm) * 30);
    const input = {
      section: 'build', bpm, energy: 0.6, flat: 0.5, flux: 0.3, entered: false, bar: false, vj: null, events: [], kick: 0,
    };
    let sec = 0;
    for (let b = 0; b < 256; b++) {
      input.bar = true;
      input.entered = b % 16 === 0;
      if (input.entered) input.section = script[sec++ % script.length];
      input.energy = input.section === 'drop' ? 0.8 : input.section === 'build' ? 0.5 : 0.25;
      input.flat = ((seed * 7 + b) % 10) / 10;
      input.flux = 0.3 + ((seed * 3 + b) % 5) / 10;
      for (let i = 0; i < per; i++) {
        lens.step(DT, input);
        input.bar = false;
        input.entered = false;
        tot[input.section] = (tot[input.section] ?? 0) + 1;
        if (![lens.state, ...lens.slots].some((st) => st.amt > thr)) none[input.section] = (none[input.section] ?? 0) + 1;
      }
    }
  }
  return Object.fromEntries(Object.keys(tot).map((k) => [k, (none[k] ?? 0) / tot[k]]));
}

await ok('an_intro_and_a_break_keep_their_no_lens_share_near_the_base_only_a_build_and_a_drop_retry', async () => {
  // measured on the base: intro 0.52, break 0.43 (the retries at every section took them to 0.32 and 0.22)
  const none = noLensShare();
  assert.ok(none.intro >= 0.42 && none.intro <= 0.68, `intro with no lens ${none.intro.toFixed(3)} of the time (the base: 0.52)`);
  assert.ok(none.break >= 0.35 && none.break <= 0.55, `break with no lens ${none.break.toFixed(3)} of the time (the base: 0.43)`);
  assert.ok(none.drop < 0.15 && none.build < 0.25, `a drop (${none.drop.toFixed(3)}) and a build (${none.build.toFixed(3)}) nearly always have one`);
});

await ok('a_lens_that_takes_over_on_the_bar_the_last_leaves_fades_in_from_nothing', async () => {
  // slot 1's starts: the strength in the first frame (the old lens's full strength carried over: 0.75 of the starts)
  let starts = 0;
  let full = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const lens = createLens();
    lens.reset(seed);
    const input = {
      section: 'drop', bpm: 128, energy: 0.8, flat: 0.7, flux: 0.5, entered: true, bar: false, vj: null, events: [], kick: 0,
    };
    let key = '';
    for (let b = 0; b < 160; b++) {
      input.bar = true;
      lens.step(DT, input);
      input.bar = false;
      input.entered = false;
      const now = `${lens.state.name}/${lens.state.shapeName}/${lens.state.sd}`;
      if (lens.state.on && now !== key) {
        starts++;
        if (lens.state.amt > 0.8) full++;
      }
      key = lens.state.on ? now : '';
      for (let i = 1; i < 30; i++) lens.step(DT, input);
    }
  }
  assert.ok(starts > 300, `${starts} starts`);
  assert.ok(full / starts < 0.1, `${(full / starts).toFixed(3)} of the starts at full strength in their first frame (before: 0.75)`);
});

await ok('the_toon_is_picked_less_often_so_its_screen_time_is_about_half_of_the_others', async () => {
  const time = {};
  for (let seed = 1; seed <= 60; seed++) {
    const lens = createLens();
    lens.reset(seed);
    const input = {
      section: 'drop', bpm: 128, energy: 0.8, flat: 0.7, flux: 0.5, entered: true, bar: false, vj: null, events: [], kick: 0,
    };
    for (let b = 0; b < 256; b++) {
      input.bar = true;
      input.section = ['intro', 'build', 'drop', 'drop', 'break', 'build', 'drop', 'drop'][Math.floor(b / 16) % 8];
      input.entered = b % 16 === 0;
      for (let i = 0; i < 30; i++) {
        lens.step(DT, input);
        input.bar = false;
        input.entered = false;
        if (lens.state.amt > thr) time[lens.state.name] = (time[lens.state.name] ?? 0) + 1;
      }
    }
  }
  const others = Object.entries(time).filter(([k]) => k !== 'toon');
  const mean = others.reduce((a, [, v]) => a + v, 0) / others.length;
  const toon = (time.toon ?? 0) / mean;
  assert.ok(toon > 0.2 && toon < 0.45, `the toon's time is ${toon.toFixed(3)} of the mean style's (the base 0.36, a weight of 1 on the grid 0.50)`);
});

await ok('the_barcode_accent_is_on_screen_about_half_as_long_with_a_seeded_gap_of_at_least_its_length', async () => {
  // eighth-note hats at 128 bpm, the hat after a barcode that is not yet over passes
  const run = (cadence, seed) => {
    const a = createAccents(cadence ? { cadence: createCadence({ seed }) } : undefined);
    const starts = [];
    let shown = 0;
    let t = 0;
    for (let i = 0; i < 128 * 4; i++) {
      t = i * (60 / 128 / 2);
      const before = a.state.lastAt.barcode;
      a.onEvents([{ type: 'hat', amp: 0.8 }], { section: 'drop', bpm: 128, t });
      if (a.state.lastAt.barcode !== before) starts.push(t);
      for (let k = 0; k < 7; k++) {
        a.step((60 / 128 / 2) / 7);
        if (a.levels().barcode > thr) shown += (60 / 128 / 2) / 7;
      }
    }
    return { starts, shown: shown / t };
  };
  const old = run(false, 1);
  const now = run(true, 1);
  assert.ok(old.shown > 0.7, `the base shows it ${old.shown.toFixed(2)} of the time`);
  assert.ok(now.shown <= 0.6 * old.shown && now.shown > 0.1, `${now.shown.toFixed(2)} of the time (the base ${old.shown.toFixed(2)})`);
  const gaps = now.starts.slice(1).map((x, i) => +(x - now.starts[i]).toFixed(3));
  assert.ok(Math.min(...gaps) >= 0.6, `the least gap ${Math.min(...gaps)}: no new one before the last is over`);
  assert.ok(new Set(gaps).size >= 4, 'the gaps vary');
  assert.deepEqual(run(true, 1).starts, now.starts, 'seeded');
  assert.notDeepEqual(run(true, 2).starts, now.starts, 'another seed, other gaps');
  // in songs: seconds a minute on screen, the base's accents against the cadence's
  const songs = measure(SONGS, { cadence: false });
  const here = measure(SONGS);
  const perMin = (m) => m.barcode / (m.seconds / 60);
  assert.ok(perMin(here) <= 0.65 * perMin(songs), `${perMin(here).toFixed(1)} s a minute (the base: ${perMin(songs).toFixed(1)})`);
  assert.ok(perMin(here) > 3, 'and it does show');
});

await ok('a_drops_entry_fires_an_accent_a_glitch_turn_gives_way_to_the_next_other_kind', async () => {
  // whatever the family's turn was, a drop's entry has its accent (the glitch kinds come on the snare)
  for (let turn = 0; turn < 12; turn++) {
    const a = createAccents({ cadence: createCadence({ seed: 1 }) });
    a.state.turn = turn;
    a.onEvents([{ type: 'section', section: 'drop', flash: true }], { section: 'drop', bpm: 128, t: 5 });
    assert.equal(a.state.fires, 1, `turn ${turn}: the entry fires`);
    assert.ok(a.levels().flare === 0 && a.state.lastAt.flare === 5, `turn ${turn}: it is the flare`);
    // Calm: none
    const c = createAccents({ cadence: createCadence({ seed: 1 }) });
    c.state.turn = turn;
    c.onEvents([{ type: 'section', section: 'drop', flash: true }], { section: 'drop', bpm: 128, t: 5, calm: true });
    assert.equal(c.state.fires, 0, `turn ${turn}: none in Calm`);
  }
  // off the entry a glitch turn is passed over, as on the snare
  const b = createAccents({ cadence: createCadence({ seed: 1 }) });
  b.onEvents([{ type: 'peak', flash: true }], { section: 'drop', bpm: 128, t: 1 });
  assert.equal(b.state.fires, 0, 'a peak on a glitch turn fires none');
  // over songs: the drops' entries with an accent
  let drops = 0;
  let got = 0;
  for (const [kind, seed] of SONGS) {
    const a = createAccents({ cadence: createCadence({ seed }) });
    play(kind, seed, (c) => {
      const before = { ...a.state.lastAt };
      a.onEvents(c.events, { section: c.d.section, bpm: c.d.bpm || 120, t: c.t, calm: false, mute: false });
      a.step(c.dt);
      for (const e of c.events) {
        if (e.type !== 'section' || e.section !== 'drop') continue;
        drops++;
        if (Object.keys(a.state.lastAt).some((k) => k !== 'barcode' && a.state.lastAt[k] !== before[k])) got++;
      }
    });
  }
  assert.ok(drops >= 4 && got / drops >= 0.85, `${got} of ${drops} drop entries fire an accent`);
});

await ok('a_lens_enters_and_leaves_on_the_eight_bar_grid_from_its_sections_entry', async () => {
  assert.equal(GRID_BARS, 8);
  assert.equal(onGridBars(3, 0.9), 8);
  assert.equal(onGridBars(6, 0.9), 8);
  assert.equal(onGridBars(6, 0.1), 16);
  assert.equal(onGridBars(13, 0.9), 16);
  let starts = 0;
  let extraStarts = 0;
  let lengths = 0;
  for (let seed = 1; seed <= 24; seed++) {
    for (const section of ['drop', 'build', 'break']) {
      const lens = createLens();
      lens.reset(seed);
      const bpm = 128;
      const per = Math.round((240 / bpm) * 30);
      const input = {
        section, bpm, energy: 0.8, flat: 0.7, flux: 0.5, entered: true, bar: false, vj: null, events: [], kick: 0,
      };
      let bar = -1;
      const prev = { on: false, at: 0, shape: '', key: '' };
      const extraPrev = [false, false];
      // the state is read after a bar's first step: a start or a stop made on the bar
      const again = createLens();
      again.reset(seed);
      for (let b = 0; b < 100; b++) {
        input.bar = true;
        bar++;
        again.step(DT, input);
        input.bar = false;
        input.entered = false;
        const on = again.state.on;
        const key = `${again.state.name}/${again.state.shapeName}/${again.state.sd}`;
        // a lens that ends on a grid bar may be followed on that bar by the next (a rest of no steps)
        if (prev.on && (!on || key !== prev.key) && prev.shape !== 'full') {
          lengths++;
          assert.equal((bar - prev.at) % 8, 0, `${section} ${seed}: a lens ran ${bar - prev.at} bars`);
        }
        if (on && (!prev.on || key !== prev.key)) {
          starts++;
          assert.equal(bar % 8, 0, `${section} ${seed}: a lens started on bar ${bar}`);
          prev.at = bar;
          prev.shape = again.state.shapeName;
        }
        prev.key = key;
        prev.on = on;
        again.slots.forEach((st, k) => {
          if (st.on && !extraPrev[k]) {
            extraStarts++;
            assert.equal(bar % 8, 0, `${section} ${seed}: an extra lens started on bar ${bar}`);
          }
          extraPrev[k] = st.on;
        });
        for (let i = 1; i < per; i++) again.step(DT, input);
      }
    }
  }
  assert.ok(starts > 20 && lengths > 10, `${starts} starts, ${lengths} ends read`);
  assert.ok(extraStarts > 0, `${extraStarts} extra starts`);
});

await ok('one_main_and_one_accent_at_most_two_lenses_the_extra_gives_way_to_a_hit_every_lens_to_a_moment', async () => {
  for (const section of ['intro', 'build', 'drop', 'break']) {
    for (let k = 0; k <= 20; k++) {
      for (const noisy of [0, 0.5, 1]) {
        for (const energy of [0, 0.5, 1]) {
          assert.ok(lensCount({ section, noisy, energy, u: k / 20 }) <= 2, `${section} ${noisy} ${energy}`);
        }
      }
    }
  }
  assert.equal(lensCount({ section: 'break', noisy: 1, energy: 1, u: 0 }), 1, 'a breakdown: one lens');
  // a seed whose accent is no glitch style (those draw only with a snare): the first of 1 to 20
  const warm = (seed) => {
    const l = createLens();
    l.reset(seed);
    l.want(2);
    const v = vjOf(1);
    const inp = {
      section: 'drop', bpm: 128, energy: 0.8, flat: 0.7, flux: 0.5, entered: true, bar: true, vj: v, events: [],
    };
    for (let i = 0; i < 90; i++) {
      l.step(DT, inp);
      inp.bar = i % 60 === 59;
      inp.entered = false;
    }
    return { lens: l, vj: v, input: inp };
  };
  let found = null;
  for (let seed = 1; seed <= 20 && !found; seed++) {
    const w = warm(seed);
    if (w.lens.slots[0].name && !isGlitchStyle(w.lens.slots[0].name)) found = w;
  }
  assert.ok(found, 'a seed of 1 to 20 whose accent is no glitch style');
  const { lens, vj, input } = found;
  assert.ok(lens.state.amt > 0.9 && lens.slots[0].amt > 0.9, `both lenses on (${lens.state.amt.toFixed(2)}, ${lens.slots[0].amt.toFixed(2)})`);
  vj.hit.kind = 'white';
  for (let i = 0; i < 15; i++) lens.step(DT, input);
  assert.ok(lens.state.amt > 0.9, 'the main lens stays under a hit');
  assert.ok(lens.slots[0].amt < 0.05 && lens.slots[1].amt < 0.05, `the accent lens gives way (${lens.slots[0].amt.toFixed(3)})`);
  vj.hit.kind = null;
  for (let i = 0; i < 30; i++) lens.step(DT, input);
  assert.ok(lens.slots[0].amt > 0.9, 'and comes back');
  vj.moment.kind = 'stutter';
  for (let i = 0; i < 15; i++) lens.step(DT, input);
  assert.ok(lens.state.amt < 0.05 && lens.slots[0].amt < 0.05, 'every lens gives way to a moment');
});

/** A veil layer over the real namespaces with a fake renderer: each quad draw logged at its strength. */
function veilRig(name) {
  const log = [];
  const renderer = {
    autoClear: true, toneMapping: 0, outputColorSpace: 'srgb', getDrawingBufferSize: (v) => v.set(1280, 800), render() {},
  };
  const ctx = {
    T,
    S,
    gpu: { renderer },
    u: { time: S.uniform(0), calm: S.uniform(0), colA: S.uniform(new T.Color('#7fe0ff')), colB: S.uniform(new T.Color('#ff7a4d')) },
    chainTextures: { bloom: new T.Texture() },
    render() {},
    lensState: { on: false, amt: 0 },
    lensSlots: [{ on: false, amt: 0 }, { on: false, amt: 0 }],
  };
  const layer = veilLayer(ctx, { asked: name });
  const quadRender = T.QuadMesh.prototype.render;
  T.QuadMesh.prototype.render = function render() { log.push(layer.state.drawAmount); };
  return {
    ctx, layer, log, done() { T.QuadMesh.prototype.render = quadRender; },
  };
}

await ok('the_scanlines_veil_comes_on_the_snare_and_every_veil_gives_way_to_a_hit_an_extra_lens_or_a_breakdowns_lens', async () => {
  const r = veilRig('scanlines');
  const vj = vjOf(1);
  r.layer.build(5, false);
  // the strength the veil is drawn at now (0: no draw)
  const drawn = (rig) => {
    rig.log.length = 0;
    rig.layer.over();
    return rig.log.at(-1) ?? 0;
  };
  const frame = (events) => ({ dt: DT, director: { sections: 0 }, events, vj });
  for (let i = 0; i < 60; i++) r.layer.update(frame([]));
  assert.ok(drawn(r) < 0.01, `no scanlines between the hits (${drawn(r)})`);
  r.layer.update(frame([{ type: 'snare', amp: 0.9 }]));
  assert.ok(drawn(r) > 0.5, `the snare shows them (${drawn(r)})`);
  for (let i = 0; i < 30; i++) r.layer.update(frame([]));
  assert.ok(drawn(r) < 0.01, 'and they are gone');
  r.done();

  // a veil that is not the scanlines stays whole, and gives way to the accents
  const g = veilRig('grain');
  g.layer.build(5, false);
  const gframe = () => ({ dt: DT, director: { sections: 0 }, events: [], vj });
  for (let i = 0; i < 60; i++) g.layer.update(gframe());
  assert.ok(drawn(g) > 0.95, `a grain veil is whole (${drawn(g)})`);
  vj.hit.kind = 'white';
  for (let i = 0; i < 40; i++) g.layer.update(gframe());
  assert.ok(drawn(g) < 0.25, `it gives way to a hit (${drawn(g)})`);
  vj.hit.kind = null;
  for (let i = 0; i < 60; i++) g.layer.update(gframe());
  assert.ok(drawn(g) > 0.95, 'and comes back');
  g.ctx.lensSlots[0].on = true;
  for (let i = 0; i < 40; i++) g.layer.update(gframe());
  assert.ok(drawn(g) < 0.25, 'it gives way to an extra lens');
  g.ctx.lensSlots[0].on = false;
  vj.part = 'break';
  g.ctx.lensState.on = true;
  for (let i = 0; i < 60; i++) g.layer.update(gframe());
  assert.ok(drawn(g) < 0.25, 'and in a breakdown to the lens');
  // a still has no VJ: it shows the veil whole
  const s = veilRig('grain');
  s.layer.build(5, true);
  s.layer.update({ dt: 0, director: { sections: 0 }, events: [] });
  assert.equal(drawn(s), 1, 'a still is whole');
  s.done();
  g.done();
});

await ok('the_scanlines_veil_is_picked_half_as_often_and_the_pick_stays_pure', async () => {
  const seen = new Map();
  let shown = 0;
  for (let seed = 1; seed < 800; seed += 0.7) {
    for (let k = 0; k < 12; k++) {
      const v = pickVeil(seed, k);
      assert.equal(v, pickVeil(seed, k), 'pure');
      if (v) {
        shown++;
        seen.set(v, (seen.get(v) ?? 0) + 1);
      }
    }
  }
  assert.deepEqual([...seen.keys()].sort(), [...VEILS].sort());
  const share = seen.get('scanlines') / shown;
  assert.ok(share > 0.08 && share < 0.14, `scanlines ${share.toFixed(3)} of the veils (one in five before)`);
});

await ok('a_build_tenses_and_dims_a_drop_releases_and_a_breakdown_strips_to_the_scene_and_one_accent', async () => {
  const seen = {
    buildDrain: 0, buildTension: 0, dropDrain: 0, breakMoment: 0, breakOpen: 0, breakLens: 0, dropSteps: 0, buildSteps: 0, breakSteps: 0,
  };
  const accents = createAccents({ cadence: createCadence({ seed: 4 }) });
  const lens = createLens();
  lens.reset(4);
  let partAge = 0;
  let last = null;
  play('edm', 4, (c) => {
    accents.onEvents(c.events, { section: c.d.section, bpm: c.d.bpm || 120, t: c.t, calm: false, mute: false });
    accents.step(c.dt);
    lens.step(c.dt, lensInput(c));
    const { part } = c.V;
    partAge = part === last ? partAge + c.dt : 0;
    last = part;
    if (part === 'build') {
      seen.buildSteps++;
      seen.buildDrain = Math.max(seen.buildDrain, c.V.drain);
      seen.buildTension = Math.max(seen.buildTension, c.V.tension);
    } else if (part === 'drop' && partAge > 3) {
      seen.dropSteps++;
      seen.dropDrain = Math.max(seen.dropDrain, c.V.drain);
    } else if (part === 'break' && c.d.section === 'break') {
      seen.breakSteps++;
      if (c.V.moment.kind) seen.breakMoment++;
      if (accents.cadence.open) seen.breakOpen++;
      let on = 0;
      for (const st of [lens.state, ...lens.slots]) if (st.on) on++; // (the ones running: a lens of the drop still fades out for a third of a second)
      if (on > 1) seen.breakLens++;
    }
  });
  assert.ok(seen.buildSteps > 100 && seen.dropSteps > 100 && seen.breakSteps > 100, JSON.stringify(seen));
  assert.ok(seen.buildDrain > 0.05, `a build dims (drain ${seen.buildDrain.toFixed(3)})`);
  assert.ok(seen.buildTension > 0.5, `and adds tension (${seen.buildTension.toFixed(2)})`);
  assert.ok(seen.dropDrain < 0.02, `a drop releases (drain ${seen.dropDrain.toFixed(3)})`);
  assert.equal(seen.breakMoment, 0, 'no crazy moment in a breakdown');
  assert.equal(seen.breakOpen, 0, 'no glitch window in a breakdown');
  assert.equal(seen.breakLens, 0, 'a breakdown shows one lens at most');
});

await ok('the_conductor_offers_the_tear_at_its_chance_and_never_at_zero', async () => {
  const tears = (chance) => {
    const was = CADENCE.tearChance;
    CADENCE.tearChance = chance;
    const was2 = { ...SURPRISE };
    Object.assign(SURPRISE, { cap: 99, start: 99, dropHit: 1, sectionHit: 1 });
    let hits = 0;
    let tear = 0;
    for (let seed = 1; seed <= 16; seed++) {
      play('edm', seed, (c) => {
        for (const e of c.events) {
          if (e.type === 'vj-hit') {
            hits++;
            if (e.kind === 'tear') tear++;
          }
        }
      }, { jumps: false });
    }
    CADENCE.tearChance = was;
    Object.assign(SURPRISE, was2);
    return { hits, tear };
  };
  const none = tears(0);
  const all = tears(1);
  assert.ok(none.hits > 10, `${none.hits} hits`);
  assert.equal(none.tear, 0, 'no tear at chance 0');
  assert.ok(all.tear > 0, 'a tear at chance 1');
});

await ok('the_cadence_files_hold_no_clock_and_no_random_and_the_windows_are_seeded', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['vj/cadence.js', 'layers/veil-kinds.js']) {
    const src = readFileSync(new URL(f, THEME), 'utf8');
    assert.ok(!/Math\.random|Date\.now|performance\.now/.test(src), f);
  }
  const a = createCadence({ seed: 9 });
  const b = createCadence({ seed: 9 });
  const run = (c) => {
    const opens = [];
    for (let bar = 0; bar < 200; bar++) {
      c.step([{ type: 'beat', beat: bar * 4 }], 'drop');
      opens.push(c.open ? 1 : 0);
    }
    return opens.join('');
  };
  assert.equal(run(a), run(b), 'the same seed opens the same windows');
  assert.ok(run(createCadence({ seed: 10 })) !== run(createCadence({ seed: 9 })), 'another seed, others');
  assert.ok(run(createCadence({ seed: 9 })).includes('1'));
  // the windows open on the grid, last 2 to 4 bars, and none in a break
  const c = createCadence({ seed: 5 });
  let begin = -1;
  for (let bar = 0; bar < 400; bar++) {
    const was = c.open;
    c.step([{ type: 'beat', beat: bar * 4 }], 'drop');
    if (c.open && !was) {
      begin = bar;
      assert.equal(bar % 8, 0, `a window opened on bar ${bar}`);
    }
    if (!c.open && was) {
      const len = bar - begin;
      assert.ok(len >= CADENCE.windowBars[0] && len <= CADENCE.windowBars[1], `a window of ${len} bars`);
    }
  }
  const quiet = createCadence({ seed: 5 });
  for (let bar = 0; bar < 400; bar++) {
    quiet.step([{ type: 'beat', beat: bar * 4 }], 'break');
    assert.equal(quiet.open, false);
  }
});

await ok('a_still_after_a_live_hit_is_a_fresh_still_nothing_of_the_live_duck_is_kept', async () => {
  for (const name of ['grain', 'scanlines']) {
    const fresh = veilRig(name);
    fresh.layer.build(5, true);
    fresh.layer.update({ dt: 0, director: { sections: 0 }, events: [] });
    const was = (() => { fresh.log.length = 0; fresh.layer.over(); return fresh.log.at(-1); })();
    fresh.done();
    const r = veilRig(name);
    const vj = vjOf(1);
    r.layer.build(5, false);
    vj.hit.kind = 'white';
    for (let i = 0; i < 40; i++) r.layer.update({ dt: DT, director: { sections: 0 }, events: i === 20 ? [{ type: 'snare', amp: 1 }] : [], vj });
    r.ctx.lensSlots[0].on = true;
    for (let i = 0; i < 10; i++) r.layer.update({ dt: DT, director: { sections: 0 }, events: [], vj });
    // a frame of a seed: no VJ, no time; and a still's own build
    for (const how of ['frame', 'build']) {
      if (how === 'build') r.layer.build(5, true);
      r.layer.update({ dt: 0, director: { sections: 0 }, events: [] });
      r.log.length = 0;
      r.layer.over();
      assert.equal(r.log.at(-1), was, `${name}: a ${how} after a live hit draws ${r.log.at(-1)}, a fresh still ${was}`);
    }
    r.done();
  }
});

await ok('the_scanlines_in_a_still_are_whole_with_or_without_a_snare_in_the_frame', async () => {
  // an app still has no VJ and no time: not blank, and the snare changes nothing
  const draws = [];
  for (const events of [[], [{ type: 'snare', amp: 1 }]]) {
    const r = veilRig('scanlines');
    r.layer.build(5, true);
    for (let i = 0; i < 3; i++) r.layer.update({ dt: 0, director: { sections: 0 }, events });
    r.log.length = 0;
    r.layer.over();
    draws.push(r.log.at(-1));
    r.done();
  }
  assert.deepEqual(draws, [1, 1], 'whole either way');
});

await ok('a_live_time_stop_frame_keeps_the_scanlines_burst_and_the_duck', async () => {
  const frame = (dt, events, vj) => ({ dt, director: { sections: 0 }, events, vj });
  // the burst: a snare, then frames that do not advance time (a rewind, a stutter, a bullet: the VJ lives on)
  const r = veilRig('scanlines');
  const vj = vjOf(1);
  r.layer.build(5, false);
  const drawn = () => { r.log.length = 0; r.layer.over(); return r.log.at(-1) ?? 0; };
  for (let i = 0; i < 40; i++) r.layer.update(frame(DT, [], vj));
  r.layer.update(frame(DT, [{ type: 'snare', amp: 1 }], vj));
  const burst = drawn();
  assert.ok(burst > 0.5, `a burst before the stop (${burst})`);
  for (let i = 0; i < 3; i++) r.layer.update(frame(0, [], vj));
  assert.ok(Math.abs(drawn() - burst) < 1e-6, `the burst holds at dt 0 (${drawn()}, was ${burst})`);
  r.done();
  // the duck: a hit has pulled the veil down; a time-stop frame keeps it down
  const d = veilRig('scanlines');
  const hit = vjOf(1);
  d.layer.build(5, false);
  hit.hit.kind = 'white';
  for (let i = 0; i < 40; i++) d.layer.update(frame(DT, [], hit));
  const duck = d.layer.state.duck;
  assert.ok(duck > 0.5, `a running duck (${duck})`);
  for (let i = 0; i < 3; i++) d.layer.update(frame(0, [], hit));
  assert.ok(d.layer.state.duck >= duck - 1e-9, `the duck keeps running at dt 0 (${d.layer.state.duck})`);
  d.done();
});

await ok('calm_scales_the_scanlines_burst_by_the_level_and_still_shows_none_whole_and_steady', async () => {
  const peak = (level) => {
    const r = veilRig('scanlines');
    const vj = vjOf(level);
    r.layer.build(5, false);
    const drawn = () => { r.log.length = 0; r.layer.over(); return r.log.at(-1) ?? 0; };
    const frame = (events) => ({ dt: DT, director: { sections: 0 }, events, vj });
    for (let i = 0; i < 40; i++) r.layer.update(frame([]));
    const before = drawn();
    r.layer.update(frame([{ type: 'snare', amp: 1 }]));
    const hit = drawn();
    for (let i = 0; i < 30; i++) r.layer.update(frame([]));
    const after = drawn();
    r.done();
    return { before, hit, after };
  };
  const full = peak(1);
  assert.ok(full.before < 0.01 && full.hit > 0.9 && full.after < 0.01, JSON.stringify(full));
  const calm = peak(0.5);
  assert.ok(calm.before < 0.01 && calm.hit > 0.3 && calm.hit < 0.6 && calm.after < 0.01, `Calm: half the burst ${JSON.stringify(calm)}`);
  const still = peak(0);
  assert.ok(still.before > 0.95 && still.hit === still.before && still.after === still.before, `Still: no burst, whole ${JSON.stringify(still)}`);
});

await ok('the_glitch_windows_roll_on_the_lenses_grid_every_eighth_bar_from_the_sections_entry', async () => {
  for (const entry of [0, 3, 5]) {
    for (let seed = 1; seed <= 12; seed++) {
      const c = createCadence({ seed });
      let was = false;
      let opened = 0;
      for (let bar = 0; bar < 120; bar++) {
        const events = [];
        if (bar === entry) events.push({ type: 'section', section: 'drop' });
        events.push({ type: 'beat', beat: bar * 4 });
        c.step(events, 'drop');
        if (c.open && !was && bar >= entry) {
          opened++;
          assert.equal((bar - entry) % 8, 0, `entry ${entry} seed ${seed}: a window opened on bar ${bar}`);
        }
        was = c.open;
      }
      assert.ok(opened >= 0);
    }
  }
  // a new section closes the window and counts again from its entry
  const c = createCadence({ seed: 2 });
  let bar = 0;
  let opened = 0;
  for (let k = 0; k < 20; k++) {
    for (let i = 0; i < 6 + k; i++, bar++) {
      const events = i === 0 ? [{ type: 'section', section: 'drop' }] : [];
      events.push({ type: 'beat', beat: bar * 4 });
      const was = c.open;
      c.step(events, 'drop');
      if (c.open && !was) {
        opened++;
        assert.equal(i % 8, 0, `section ${k}: a window opened ${i} bars into it`);
      }
    }
  }
  assert.ok(opened > 0, 'windows do open');
});

await ok('a_ducked_lens_holds_a_running_cover_and_a_glitch_lens_never_gives_it_a_place', async () => {
  const lens = {
    on: true, amt: 1, name: 'thermal', shapeName: 'ring', cx: 0.4, cy: 0.5, r: 0.2, rot: 0, ph: 0,
  };
  assert.ok(lensUsable(lens) && lensHeld(lens));
  for (const name of GLITCH_STYLES) assert.ok(!lensHeld({ ...lens, name }) && !lensUsable({ ...lens, name }), `${name} is no shape for a cover`);
  const bars = (c, n, l) => {
    for (let i = 0; i < n; i++) c.step(DT, { events: [{ type: 'beat', beat: 0 }], lens: l, live: true });
  };
  const offer = (c, l) => c.step(DT, { events: [{ type: 'vj-cover-lens', effect: COVER_EFFECTS[0], bars: 4 }], lens: l, live: true });
  // a cover in a thermal lens runs; the lens ducked (amt near 0, still on) does not end it
  const c = createCoverLens();
  offer(c, lens);
  c.step(DT, { events: [], lens, live: true });
  assert.ok(c.state.on, 'the cover starts in a thermal lens');
  lens.amt = 0.05;
  for (let i = 0; i < 20; i++) c.step(DT, { events: [], lens, live: true });
  assert.ok(c.state.on && c.state.shape === SHAPES.indexOf('ring') && c.state.cx === 0.4, 'a ducked lens holds the cover where the lens is');
  lens.on = false;
  c.step(DT, { events: [], lens, live: true });
  assert.ok(!c.state.on, 'the lens ran out: the cover goes with it');
  // in a glitch lens an offer finds no shape: it waits, then is let go
  const g = createCoverLens();
  const vhs = { ...lens, on: true, amt: 1, name: 'vhs' };
  offer(g, vhs);
  for (let i = 0; i < 60; i++) g.step(DT, { events: [], lens: vhs, live: true });
  assert.ok(!g.state.on && g.busy, 'an offer waits in a glitch lens');
  bars(g, 12, vhs);
  assert.ok(!g.state.on && !g.busy, 'and is let go');
  // the same over songs: covers that began in a glitch lens: none
  let began = 0;
  let inGlitch = 0;
  for (const [kind, seed] of SONGS) {
    const l = createLens();
    l.reset(seed);
    const cover = createCoverLens();
    let was = false;
    play(kind, seed, (x) => {
      l.step(x.dt, lensInput(x));
      cover.step(x.dt, { events: x.events, lens: l.state, live: true });
      if (cover.state.on && !was) {
        began++;
        if (GLITCH.has(l.state.name)) inGlitch++;
      }
      was = cover.state.on;
    }, { cover: true });
  }
  assert.ok(began >= 2, `${began} covers`);
  assert.equal(inGlitch, 0, 'none began in a glitch lens');
});

await ok('a_rest_may_be_no_steps_the_next_lens_takes_over_on_the_grid_bar_and_the_toon_never_runs_sixteen', async () => {
  assert.equal(restBars(3, 0.5), 0);
  assert.equal(restBars(5, 0.5), 8);
  assert.equal(restBars(1.5, 0.5), 0);
  assert.equal(restBars(1.5, 0.9), 8, 'a short rest rounds up now and then: the average holds');
  const runs = new Set();
  const toon = new Set();
  for (let k = 0; k < 40; k++) {
    runs.add(runBars('thermal', 'drop', k / 40));
    toon.add(runBars('toon', 'drop', k / 40));
    toon.add(runBars('toon', 'break', k / 40));
  }
  assert.deepEqual([...runs].sort((x, y) => x - y), [8, 16], 'a lens runs 8 or 16 bars');
  assert.deepEqual([...toon], [8], 'the toon runs 8');
  // a lens that is followed on the very bar it leaves on
  let takeovers = 0;
  for (let seed = 1; seed <= 16; seed++) {
    const lens = createLens();
    lens.reset(seed);
    const input = {
      section: 'drop', bpm: 128, energy: 0.8, flat: 0.7, flux: 0.5, entered: true, bar: false, vj: null, events: [], kick: 0,
    };
    let key = '';
    let bar = -1;
    for (let b = 0; b < 160; b++) {
      input.bar = true;
      bar++;
      lens.step(DT, input);
      input.bar = false;
      input.entered = false;
      const now = `${lens.state.name}/${lens.state.shapeName}/${lens.state.sd}`;
      if (lens.state.on && key && now !== key) {
        takeovers++;
        assert.equal(bar % 8, 0, `seed ${seed}: a lens took over on bar ${bar}`);
      }
      key = lens.state.on ? now : '';
      for (let i = 1; i < 30; i++) lens.step(DT, input);
    }
  }
  assert.ok(takeovers > 5, `${takeovers} takeovers`);
});

console.log(`voidgarden-cadence.mjs: ${n} ok`);
