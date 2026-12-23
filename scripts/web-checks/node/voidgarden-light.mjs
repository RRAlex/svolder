// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for Void Garden's light rig (themes/voidgarden/layers/light-rig.js, read by sky.js, with
// the force word in debug.js): on a downbeat the whole world's light changes like a club's rig (the sky's
// hue, the sun's angle, the fog's colour, a step of the palette): about every 8 bars in a build, every 2
// in a drop, never in a break; the cadence and the action are the song's (seed and music), never a fixed
// bar clock; a cue is a quick move that then holds and the next starts from where the last left off;
// the same seed and music give the same cues at any step rate (the stills, which have no beats, stay at
// rest); Calm softens and slows it, Still and reduced motion turn it off; `?vg-debug=light:<action>`.
// Run: node voidgarden-light.mjs
import assert from 'node:assert/strict';
import {
  ACTIONS, GAP_BARS, STILL_BLACKOUT_S, createLightRig, gapOf, levelOf, litSpec, sunOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/light-rig.js';
import * as T from '../../../bins/svolderd/web/themes/voidgarden/vendor/three.core.js';
import { createLib, turnColour } from '../../../bins/svolderd/web/themes/voidgarden/tsl/lib.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';

import { vOf, swap, digestOf } from './fixtures/vj-parts.mjs';
import { createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { rankActions } from '../../../bins/svolderd/web/themes/voidgarden/layers/light-rig.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

const BPM = 120;
/**
 * Runs a rig of `seed` over `bars` bars of `section` at `rate` steps a second, with a beat event
 * on every beat (a 120 bpm piece). Returns the cues `{ bar, action, at }` and the rig.
 */
function run(seed, section, bars, {
  rate = 30, level = 1, force = null, loud = 0.5, rig = createLightRig({ seed, force }), from = 0,
  sampler = null,
} = {}) {
  const cues = [];
  const dt = 1 / rate;
  const total = Math.round(bars * 4 * (60 / BPM) * rate);
  let beat = from * 4;
  let nextBeatAt = (from * 4 + 1) * (60 / BPM);
  let t = from * 4 * (60 / BPM);
  for (let i = 0; i < total; i++) {
    t += dt;
    const events = [];
    while (t + 1e-9 >= nextBeatAt) {
      beat++;
      events.push({ type: 'beat', beat, bpm: BPM });
      nextBeatAt += 60 / BPM;
    }
    const fired = rig.step(dt, { section, events, loud, level });
    if (fired) cues.push({ bar: Math.floor(beat / 4), action: fired, at: t });
    sampler?.(t, rig);
  }
  return { cues, rig };
}
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const gaps = (cues) => cues.slice(1).map((c, i) => c.bar - cues[i].bar);

ok('the_gap_in_bars_is_about_8_in_a_build_2_in_a_drop_and_none_in_a_break', () => {
  assert.equal(gapOf({ seed: 5, index: 0, section: 'break', loud: 0.5 }), Infinity);
  const avg = (section) => mean(Array.from({ length: 400 }, (_, i) => gapOf({ seed: 1 + (i % 40), index: i, section, loud: 0.5 })));
  const b = avg('build');
  const d = avg('drop');
  assert.ok(b > 6 && b < 10.5, `build ${b}`);
  assert.ok(d > 1.5 && d < 2.8, `drop ${d}`);
  assert.ok(GAP_BARS.drop < GAP_BARS.build);
  for (let i = 0; i < 60; i++) {
    const g = gapOf({ seed: 3, index: i, section: 'drop', loud: 0.9 });
    assert.ok(Number.isInteger(g) && g >= 1, `gap ${g}`);
  }
});

ok('a_loud_song_cues_a_little_sooner_than_a_quiet_one', () => {
  const avg = (loud) => mean(Array.from({ length: 400 }, (_, i) => gapOf({ seed: 1 + (i % 40), index: i, section: 'build', loud })));
  assert.ok(avg(0.9) < avg(0.1), `${avg(0.9)} vs ${avg(0.1)}`);
});

ok('cues_come_on_downbeats_at_the_sections_rate_and_never_in_a_break', () => {
  for (const seed of [3, 11, 42]) {
    const drop = run(seed, 'drop', 64).cues;
    assert.ok(drop.length >= 16 && drop.length <= 48, `drop ${drop.length}`);
    const build = run(seed, 'build', 96).cues;
    assert.ok(build.length >= 5 && build.length <= 24, `build ${build.length}`);
    assert.ok(drop.length > build.length * 1.6, 'a drop cues more often');
    assert.equal(run(seed, 'break', 200).cues.length, 0, 'none in a break');
    for (const c of [...drop, ...build]) {
      // the beat that makes a cue is a downbeat: the bar's one, 2 s a bar at 120 bpm
      near(c.at % 2, 0, 0.04, `the cue's time ${c.at}`);
    }
  }
});

function near(got, want, eps, what) {
  const d = Math.abs(got - want);
  assert.ok(Math.min(d, Math.abs(d - 2)) <= eps, `${what}: ${got} is not within ${eps} of ${want}`);
}

ok('a_break_stops_the_cues_and_the_build_after_it_waits_again', () => {
  const rig = createLightRig({ seed: 8 });
  const a = run(8, 'drop', 20, { rig }).cues.length;
  assert.ok(a > 3);
  const b = run(8, 'break', 30, { rig, from: 20 }).cues.length;
  assert.equal(b, 0);
  const c = run(8, 'build', 1, { rig, from: 50 }).cues;
  assert.equal(c.length, 0, 'the first bar after a break makes no cue');
});

ok('the_gaps_are_not_a_fixed_bar_clock_and_vary_per_seed', () => {
  const sets = new Set();
  const means = [];
  for (let seed = 1; seed <= 12; seed++) {
    const { cues } = run(seed, 'drop', 96);
    const g = gaps(cues);
    assert.ok(new Set(g).size >= 2, `seed ${seed}: gaps ${[...new Set(g)]}`);
    const bg = gaps(run(seed, 'build', 400).cues);
    assert.ok(new Set(bg).size >= 4, `seed ${seed}: build gaps ${[...new Set(bg)]}`);
    sets.add(cues.slice(0, 12).map((c) => `${c.bar}${c.action}`).join());
    means.push(mean(g));
  }
  assert.ok(sets.size >= 11, `${sets.size} distinct runs of 12`);
  assert.ok(Math.max(...means) - Math.min(...means) > 0.25, `means ${means}`);
  const seqs = new Set();
  for (let seed = 1; seed <= 12; seed++) seqs.add(run(seed, 'drop', 96).cues.slice(0, 5).map((c) => c.action).join());
  assert.ok(seqs.size >= 6, `${seqs.size} action orders`);
});

ok('every_action_comes_and_none_twice_in_a_row', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 6; seed++) {
    const { cues } = run(seed, 'drop', 120);
    cues.forEach((c, i) => {
      seen.add(c.action);
      assert.ok(ACTIONS.includes(c.action));
      if (i) assert.notEqual(c.action, cues[i - 1].action, 'repeated');
    });
  }
  assert.deepEqual([...seen].sort(), [...ACTIONS].sort());
});

ok('the_same_seed_and_music_give_the_same_cues_at_any_step_rate', () => {
  const settle = (rig, rate) => {
    for (let i = 0; i < 4 * rate; i++) rig.step(1 / rate, { section: 'drop', events: [], loud: 0.5, level: 1 });
  };
  const base = run(7, 'drop', 40, { rate: 30 });
  settle(base.rig, 30);
  for (const rate of [60, 144]) {
    const other = run(7, 'drop', 40, { rate });
    settle(other.rig, rate);
    assert.deepEqual(other.cues.map((c) => [c.bar, c.action]), base.cues.map((c) => [c.bar, c.action]));
    for (const k of ['sky', 'az', 'el', 'fog', 'fogK', 'pal']) {
      assert.ok(Math.abs(other.rig.L[k] - base.rig.L[k]) < 0.02, `${k} ${other.rig.L[k]} ${base.rig.L[k]}`);
    }
  }
  const again = run(7, 'drop', 40, { rate: 30 });
  settle(again.rig, 30);
  assert.deepEqual(again.rig.L, base.rig.L);
});

ok('a_rig_with_no_events_stays_at_rest_whatever_the_time_so_a_still_is_pure', () => {
  const rig = createLightRig({ seed: 9 });
  for (let i = 0; i < 3000; i++) assert.equal(rig.step(1 / 30, { section: 'drop', events: [], loud: 0.9, level: 1 }), null);
  assert.deepEqual({ ...rig.L }, {
    sky: 0, az: 0, el: 0, fog: 0, fogK: 0, pal: 0, exp: 1, chase: 0, sweep: 0,
  });
});

ok('a_cue_is_a_quick_move_that_holds_and_the_next_starts_from_where_the_last_left_off', () => {
  const rig = createLightRig({ seed: 21, force: 'sun' });
  const trace = [];
  const { cues } = run(21, 'drop', 24, { rig, force: 'sun', sampler: (t, r) => trace.push([t, r.L.az, r.L.el]) });
  assert.ok(cues.length >= 5);
  for (const c of cues.slice(0, 4)) {
    const at = (s) => trace.find(([t]) => t >= c.at + s);
    const before = trace.filter(([t]) => t < c.at).at(-1);
    const end = at(0.6);
    const later = at(1.2);
    assert.ok(Math.hypot(end[1] - before[1], end[2] - before[2]) > 0.2, 'it moved');
    // it holds: no more than a thousandth of a move between 0.6 s and 1.2 s after
    assert.ok(Math.abs(later[1] - end[1]) < 0.03, `held ${end[1]} -> ${later[1]}`);
    // most of it is done within 0.4 s
    const mid = at(0.4);
    const total = Math.abs(later[1] - before[1]);
    assert.ok(Math.abs(mid[1] - before[1]) > 0.8 * total, 'a few hundred ms');
  }
  // continuity: no step of the trace jumps
  for (let i = 1; i < trace.length; i++) {
    assert.ok(Math.abs(trace[i][1] - trace[i - 1][1]) < 0.33, `jump at ${trace[i][0]}`);
  }
  // the next cue's target is a move from the held value, a real change
  const targets = [];
  const r2 = createLightRig({ seed: 21, force: 'sun' });
  run(21, 'drop', 24, { rig: r2, force: 'sun', sampler: () => { if (!targets.length || targets.at(-1) !== r2.T.az) targets.push(r2.T.az); } });
  for (let i = 1; i < targets.length; i++) assert.ok(Math.abs(targets[i] - targets[i - 1]) >= 0.5, `step ${i}`);
  assert.ok(targets.every((x) => Math.abs(x) <= 1.45));
});

ok('the_four_actions_move_what_they_say', () => {
  const only = (action) => {
    const { rig } = run(4, 'drop', 6, { force: action });
    return rig.L;
  };
  const s = only('sky');
  assert.ok(Math.abs(s.sky) > 0.08 && s.az === 0 && s.fogK === 0 && s.pal === 0, JSON.stringify(s));
  const u = only('sun');
  assert.ok((Math.abs(u.az) > 0.3 || Math.abs(u.el) > 0.03) && u.sky === 0 && u.fogK === 0 && u.pal === 0);
  const f = only('fog');
  assert.ok(f.fogK > 0.4 && f.sky === 0 && f.az === 0 && f.pal === 0);
  const p = only('palette');
  assert.ok(Math.abs(p.pal) > 0.05 && p.sky === 0 && p.fogK === 0 && p.az === 0);
});

ok('calm_softens_and_slows_the_cue_and_still_and_reduced_motion_turn_it_off', () => {
  const peak = (level) => {
    let top = 0;
    let last = 0;
    run(33, 'drop', 20, { force: 'sky', level, sampler: (t, r) => { top += Math.abs(r.L.sky - last); last = r.L.sky; } });
    return top; // the hue travelled
  };
  const full = peak(1);
  const calm = peak(0.5);
  assert.ok(full > 0.1);
  assert.ok(calm > 0 && calm < 0.7 * full, `calm ${calm} full ${full}`);
  // a cue's settle time: calm takes longer to cover 90 % of a move
  const settle = (level) => {
    const rig = createLightRig({ seed: 33, force: 'sky' });
    let first = null;
    let at = null;
    run(33, 'drop', 6, {
      rig, level, rate: 60,
      sampler: (t, r) => {
        if (first === null && r.T.sky !== 0) first = t;
        if (first !== null && at === null && Math.abs(r.L.sky) >= 0.9 * Math.abs(r.T.sky)) at = t - first;
      },
    });
    return at;
  };
  assert.ok(settle(0.5) > 1.5 * settle(1), `${settle(0.5)} vs ${settle(1)}`);
  assert.ok(settle(1) < 0.5, `a cue is a few hundred ms: ${settle(1)}`);
  const off = run(33, 'drop', 40, { level: 0 });
  assert.equal(off.cues.length, 0);
  assert.deepEqual({ ...off.rig.L }, {
    sky: 0, az: 0, el: 0, fog: 0, fogK: 0, pal: 0, exp: 1, chase: 0, sweep: 0,
  });
});

ok('turning_the_level_down_eases_the_light_back_to_neutral', () => {
  const rig = createLightRig({ seed: 12 });
  run(12, 'drop', 30, { rig });
  assert.ok(Math.abs(rig.L.sky) + Math.abs(rig.L.az) + rig.L.fogK + Math.abs(rig.L.pal) > 0.1);
  run(12, 'drop', 10, { rig, level: 0, from: 30 });
  // neutral in colour: the sky and palette on a whole turn, the fog's share gone (its hue is not shown)
  for (const k of ['az', 'el', 'fogK']) assert.ok(Math.abs(rig.L[k]) < 1e-3, `${k} ${rig.L[k]}`);
  for (const k of ['sky', 'pal']) assert.ok(Math.abs(rig.L[k] - Math.round(rig.L[k])) < 1e-3, `${k} ${rig.L[k]}`);
});

ok('turning_the_light_off_after_a_long_drop_sweeps_no_hue_round_the_circle', () => {
  const rig = createLightRig({ seed: 7 });
  run(7, 'drop', 300, { rig }); // 10 minutes at 120 bpm: many turns of hue gathered
  const was = { ...rig.L };
  let sky = 0;
  let pal = 0;
  let fog = 0;
  let last = { ...rig.L };
  for (let i = 0; i < 30 * 20; i++) {
    rig.step(1 / 30, { section: 'drop', events: [], loud: 0.5, level: 0 });
    sky += Math.abs(rig.L.sky - last.sky);
    pal += Math.abs(rig.L.pal - last.pal);
    fog += Math.abs(rig.L.fog - last.fog);
    last = { ...rig.L };
  }
  assert.ok(Math.abs(was.sky) <= 1.01 && Math.abs(was.pal) <= 1.01, `turns stay under one: ${JSON.stringify(was)}`);
  assert.ok(sky <= 0.5 && pal <= 0.5 && fog === 0, `swept sky ${sky} pal ${pal} fog ${fog}`);
  // neutral in colour: whole turns only, the fog's share gone
  assert.ok(Math.abs(rig.L.sky - Math.round(rig.L.sky)) < 1e-3 && Math.abs(rig.L.pal - Math.round(rig.L.pal)) < 1e-3);
  assert.ok(rig.L.fogK < 1e-3 && Math.abs(rig.L.az) < 1e-3);
});

ok('the_motion_level_maps_to_the_lights_level', () => {
  assert.equal(levelOf('full', false), 1);
  assert.equal(levelOf('calm', false), 0.5);
  assert.equal(levelOf('still', false), 0);
  for (const m of ['full', 'calm', 'still']) assert.equal(levelOf(m, true), 0, `reduced ${m}`);
  assert.equal(levelOf('full'), 1);
});

ok('the_sun_pair_is_written_into_the_callers_array', () => {
  const out = [9, 9];
  assert.equal(sunOf(0.1, 0.2, { az: 0.5, el: 0 }, out), out);
  assert.ok(Math.abs(out[0] - 0.6) < 1e-12 && out[1] === 0.2);
});

/** A lib over three's colours with a stub of the TSL namespace: only the uniform block and `setUniforms`. */
const lib = () => createLib(T, new Proxy({}, {
  get: (_, k) => (k === 'uniform' ? (value) => ({ value }) : () => ({})),
}), 'webgl2');
const hueOfColour = (c) => { const h = {}; c.getHSL(h, T.SRGBColorSpace); return h; };
const gap = (a, b) => Math.abs(((a - b + 1.5) % 1 + 1) % 1 - 0.5);

ok('the_palette_cue_turns_the_colours_every_layer_reads_and_returns_without_a_sweep', () => {
  const l = lib();
  const u = l.uniformBlock();
  const pair = ['#7fe0ff', '#ff7a4d'];
  l.setUniforms(u, { colRate: 1 }, pair);
  const a0 = hueOfColour(u.colA.value);
  const b0 = hueOfColour(u.colB.value);
  assert.ok(Math.abs(u.colA.value.r - new T.Color(pair[0]).r) < 1e-9, 'no cue: the cover pair as it was');
  u.palShift = 0.2;
  l.setUniforms(u, { colRate: 1 }, pair);
  const a1 = hueOfColour(u.colA.value);
  const b1 = hueOfColour(u.colB.value);
  assert.ok(gap(a1.h, a0.h + 0.2) < 1e-3 && gap(b1.h, b0.h + 0.2) < 1e-3, `${a0.h} -> ${a1.h}`);
  assert.ok(Math.abs(a1.s - a0.s) < 1e-3 && Math.abs(a1.l - a0.l) < 1e-3, 'only the hue turns');
  // the cover's own pair eases under the cue, and the cue is still applied on top
  l.setUniforms(u, { colRate: 1 }, ['#ff0000', '#00ff00']);
  assert.ok(gap(hueOfColour(u.colA.value).h, 0.2) < 1e-3, 'the cue turns the new pair');
  // a rig turning the light off: the shift eases to a whole turn, and the colours never sweep
  const rig = createLightRig({ seed: 7 });
  run(7, 'drop', 300, { rig });
  let last = null;
  let swept = 0;
  const colours = lib().uniformBlock();
  const l2 = lib();
  for (let i = 0; i < 30 * 20; i++) {
    rig.step(1 / 30, { section: 'drop', events: [], loud: 0.5, level: 0 });
    colours.palShift = rig.L.pal;
    l2.setUniforms(colours, { colRate: 1 }, pair);
    const h = hueOfColour(colours.colA.value).h;
    if (last !== null) swept += gap(h, last);
    last = h;
  }
  assert.ok(swept <= 0.5, `the palette swept ${swept} of a turn`);
  assert.ok(gap(last, a0.h) < 1e-2, 'back on the cover colour');
  // the helper allocates nothing and a whole turn is the colour
  const out = new T.Color();
  turnColour(out, new T.Color('#336699'), 1, T.SRGBColorSpace, {});
  assert.ok(Math.abs(out.b - new T.Color('#336699').b) < 1e-6);
});

ok('the_debug_word_keeps_one_action_at_the_drop_cadence_in_any_section_and_light_off_stops_it', () => {
  for (const action of ACTIONS) {
    const { cues } = run(5, 'build', 64, { force: action });
    assert.ok(cues.length >= 16, `${action} ${cues.length}`);
    assert.ok(cues.every((c) => c.action === action));
  }
  assert.equal(run(5, 'drop', 64, { force: 'off' }).cues.length, 0);
  assert.ok(run(5, 'break', 64, { force: 'sky' }).cues.length >= 16, 'forced runs through a break too');
  assert.equal(debugOf('?vg-debug=light:sky').light, 'sky');
  assert.equal(debugOf('?vg-debug=light:off').light, 'off');
  assert.equal(debugOf('?vg-debug=light:fog,nosky').light, 'fog');
  assert.equal(debugOf('?vg-debug=light:bogus').light, null);
  assert.ok(debugOf('?vg-debug=light:bogus').unknown.includes('light:bogus'));
  assert.equal(debugOf('?vg-debug=light:sun').unknown.length, 0);
  assert.equal(debugOf('?vg-debug=nosky').light, null);
});

ok('the_sky_cue_shifts_the_sky_hues_only_and_a_rig_at_rest_changes_nothing', () => {
  const spec = {
    hor: [0.1, 0.5, 0.3, 1], mid: [0.2, 0.5, 0.3, 1], zen: [0.3, 0.5, 0.2, 1], skyB: [0.4, 0.5, 0.3, 1],
    sun: [0.05, 0.8, 0.6, 1], light: [0.6, 1, 0.58, 2.4],
  };
  const rest = JSON.stringify(spec);
  litSpec(spec, { sky: 0 });
  assert.equal(JSON.stringify(spec), rest);
  litSpec(spec, { sky: 0.25 });
  assert.ok(Math.abs(spec.hor[0] - 0.35) < 1e-12 && Math.abs(spec.mid[0] - 0.45) < 1e-12);
  assert.ok(Math.abs(spec.zen[0] - 0.55) < 1e-12 && Math.abs(spec.skyB[0] - 0.65) < 1e-12);
  assert.equal(spec.sun[0], 0.05);
  assert.equal(spec.light[0], 0.6);
});

ok('the_sun_cue_swings_the_angle_and_never_under_the_horizon', () => {
  assert.deepEqual(sunOf(0.1, 0.05, { az: 0, el: 0 }), [0.1, 0.05]);
  const [az, el] = sunOf(0.1, 0.05, { az: 0.7, el: 0.1 });
  assert.ok(Math.abs(az - 0.8) < 1e-12 && Math.abs(el - 0.15) < 1e-12);
  assert.ok(sunOf(0, 0.01, { az: 0, el: -0.2 })[1] >= 0.005, 'the sun never goes under the horizon');
});

const W = await import('../../../bins/svolderd/web/themes/voidgarden/vendor/three.webgpu.js');
const TS = await import('../../../bins/svolderd/web/themes/voidgarden/vendor/three.tsl.js');
const { shading } = await import('../../../bins/svolderd/web/themes/voidgarden/layers/sky.js');

ok('a_rebuilt_frame_starts_on_the_cover_pair_whatever_a_palette_cue_left', () => {
  const l = lib();
  const u = l.uniformBlock();
  const ctx = { T: W, S: TS, gpu: {}, caps: { tier: 'webgl2', floatTargets: true }, lib: l, u };
  const sh = shading(ctx);
  const pair = ['#7fe0ff', '#ff7a4d'];
  u.palShift = 0.3; // a palette cue the live loop left held
  l.setUniforms(u, { colRate: 1 }, pair);
  assert.ok(Math.abs(u.colA.value.r - new T.Color(pair[0]).r) > 1e-3, 'the cue turned the colours');
  sh.reset(7);
  l.setUniforms(u, { colRate: 1 }, pair);
  assert.ok(Math.abs(u.colA.value.r - new T.Color(pair[0]).r) < 1e-9, 'colA is the cover pair after a reset');
  assert.ok(Math.abs(u.colB.value.g - new T.Color(pair[1]).g) < 1e-9, 'colB too');
});


// the song's parts in the layers
const PINNED_RUNS = 'd1658f533a041a8f';
/** `bars` bars of `section` with a beat on every beat and the VJ's `V`; `swaps(bar)` its events of a bar's first beat. */
function partsRun(seed, section, bars, { V = null, swaps = () => [], level = 1, force = null } = {}) {
  const rig = createLightRig({ seed, force });
  const cues = [];
  for (let beat = 1; beat <= bars * 4; beat++) {
    const events = [{ type: 'beat', beat, bpm: BPM }];
    if (beat % 4 === 0) events.push(...swaps(beat / 4));
    for (let k = 0; k < 15; k++) {
      const fired = rig.step(1 / 30, { section, events: k === 0 ? events : null, loud: 0.5, level, vj: V });
      if (fired) cues.push({ bar: beat >> 2, action: fired });
    }
  }
  return { rig, cues };
}

ok('empty_memory_picks_are_unchanged', () => {
  const runs = [];
  for (let seed = 1; seed <= 40; seed++) {
    for (const section of ['intro', 'build', 'drop', 'break']) {
      const a = partsRun(seed, section, 40);
      runs.push([a.cues, { ...a.rig.L }]);
      const b = partsRun(seed, section, 40, { V: createV() });
      assert.deepEqual(a.cues, b.cues, `${seed} ${section}`);
      assert.deepEqual({ ...a.rig.L }, { ...b.rig.L });
    }
  }
  // pinned at the eight cues (the cues and the light of 40 seeds x sections)
  assert.equal(digestOf(runs), PINNED_RUNS, 'the old cue path changed');
  for (let seed = 1; seed <= 40; seed++) {
    for (const last of [null, 'sun']) {
      const ranked = rankActions({ seed, index: 3, loud: 0.5, last });
      assert.equal(new Set(ranked).size, ACTIONS.length);
      if (last) assert.notEqual(ranked[0], last);
    }
  }
});

ok('fresh_takes_the_first_unseen', () => {
  const rest = vOf();
  const a = partsRun(9, 'drop', 8, { V: rest });
  const [, ranked] = rest.asked[0];
  assert.equal(a.cues[0].action, ranked[0]);
  const V = vOf({ shown: [['light', ranked[0]]] });
  const b = partsRun(9, 'drop', 8, { V });
  assert.deepEqual(V.asked[0][1], ranked);
  assert.equal(b.cues[0].action, ranked[1]);
  assert.deepEqual(V.log[0], ['light', ranked[1]]);
});

ok('drop_swap_fires_a_light_cue', () => {
  const V = createV();
  V.part = 'drop';
  const { cues, rig } = partsRun(4, 'drop', 6, { V, swaps: (bar) => (bar === 3 ? [swap('light', 'sun')] : []) });
  assert.equal(cues.find((c) => c.bar === 3)?.action, 'sun');
  assert.ok(Math.abs(rig.L.az) > 0.1 || Math.abs(rig.T.az) > 0.1, 'the sun swung');
  // the next cue of its own does not repeat it
  const run2 = partsRun(4, 'drop', 20, { V, swaps: (bar) => (bar === 1 ? [swap('light', 'fog')] : []) });
  assert.equal(run2.cues[0].action, 'fog');
  assert.notEqual(run2.cues[1].action, 'fog');
  // a break is soft light with no cues: a swap there is ignored
  assert.equal(partsRun(4, 'break', 6, { V, swaps: () => [swap('light', 'sun')] }).cues.length, 0);
  // Still, a forced word and no V ignore it
  assert.equal(partsRun(4, 'drop', 6, { V, level: 0, swaps: () => [swap('light', 'sun')] }).cues.length, 0);
  assert.deepEqual(partsRun(4, 'drop', 12, { swaps: () => [swap('light', 'sun')] }).cues, partsRun(4, 'drop', 12).cues);
  assert.ok(partsRun(4, 'drop', 6, { V, force: 'sky', swaps: () => [swap('light', 'sun')] }).cues.every((c) => c.action === 'sky'));
});

ok('swap_applies_until_the_next_pick', () => {
  const V = createV();
  const { cues } = partsRun(6, 'build', 60, { V, swaps: (bar) => (bar === 2 ? [swap('light', 'palette')] : []) });
  assert.equal(cues[0].action, 'palette');
  assert.equal(cues[0].bar, 2);
  assert.ok(cues.length > 2 && cues[1].action !== 'palette', 'the module goes on with its own picks');
});

const T1 = () => {
  const V = createV();
  V.part = 'build';
  V.tension = 1;
  return V;
};

ok('tension_quickens_light_cues', () => {
  let rest = 0;
  let tense = 0;
  for (const seed of [2, 7, 19, 33]) {
    const R = createV();
    R.part = 'build';
    const T = createV();
    T.part = 'build';
    T.tension = 1;
    rest += partsRun(seed, 'build', 96, { V: R }).cues.length;
    tense += partsRun(seed, 'build', 96, { V: T }).cues.length;
  }
  assert.ok(tense > rest * 1.8, `${tense} against ${rest}`);
  assert.equal(gapOf({ seed: 3, index: 1, section: 'build', loud: 0.5, tension: 1 }) <= gapOf({ seed: 3, index: 1, section: 'build', loud: 0.5 }), true);
  assert.equal(gapOf({ seed: 3, index: 1, section: 'break', tension: 1 }), Infinity);
  // Calm halves the tension once: V.level 0.5 at tension 1 is tension 0.5 at level 1
  const C = createV();
  C.part = 'build';
  C.tension = 1;
  C.level = 0.5;
  const H = createV();
  H.part = 'build';
  H.tension = 0.5;
  for (const seed of [2, 7, 19]) {
    assert.deepEqual(partsRun(seed, 'build', 96, { V: C }).cues, partsRun(seed, 'build', 96, { V: H }).cues, `calm ${seed}`);
  }
  assert.ok(partsRun(2, 'build', 96, { V: C }).cues.length < partsRun(2, 'build', 96, { V: T1() }).cues.length);
  // another part's tension and a break stay as they were
  const G = createV();
  G.part = 'groove';
  G.tension = 1;
  assert.deepEqual(partsRun(5, 'build', 60, { V: G }).cues, partsRun(5, 'build', 60).cues);
  const B = createV();
  B.part = 'break';
  B.tension = 1;
  assert.equal(partsRun(5, 'break', 80, { V: B }).cues.length, 0, 'a break stays dark');
});

ok('no_vj_input_is_todays_behaviour', () => {
  for (const seed of [3, 11]) {
    const a = run(seed, 'drop', 32);
    const b = partsRun(seed, 'drop', 32, { V: null, swaps: () => [swap('light', 'sky')] });
    assert.equal(b.cues.length, a.cues.length, 'a swap with no V does nothing');
  }
});

ok('eight_cues_the_first_four_keep_their_places_and_each_new_one_is_picked_by_some_song', () => {
  assert.deepEqual([...ACTIONS], ['sky', 'sun', 'fog', 'palette', 'laser', 'blackout', 'chase', 'sweep']);
  const seen = new Set();
  for (const seed of [2, 3, 5, 7, 11, 13, 17, 19]) for (const c of run(seed, 'drop', 60).cues) seen.add(c.action);
  for (const a of ['laser', 'blackout', 'chase', 'sweep']) assert.ok(seen.has(a), a);
  for (let i = 0; i < 20; i++) {
    const ranked = rankActions({ seed: 4, index: i, loud: 0.6, last: 'sky' });
    assert.equal(new Set(ranked).size, ACTIONS.length);
  }
  // the gentle intro takes no laser and no blackout (a forced word still does)
  for (const seed of [2, 3, 5, 7, 11]) {
    const intro = run(seed, 'intro', 160).cues;
    assert.ok(intro.length > 3);
    assert.ok(intro.every((c) => c.action !== 'laser' && c.action !== 'blackout'), `seed ${seed}`);
  }
  assert.equal(debugOf('?vg-debug=light:laser').light, 'laser');
  assert.equal(debugOf('?vg-debug=light:blackout,light:sweep').unknown.length, 0);
});

ok('blackout_pop_the_light_drops_then_pops_back_brighter_and_settles_at_one', () => {
  const trace = [];
  const { cues } = run(9, 'drop', 8, { force: 'blackout', sampler: (t, rig) => trace.push([t, rig.L.exp, rig.cue.kind]) });
  assert.ok(cues.length >= 2);
  const at = cues[0].at;
  const win = trace.filter(([t]) => t >= at && t <= at + 2.5);
  const lo = Math.min(...win.map((x) => x[1]));
  const hi = Math.max(...win.map((x) => x[1]));
  assert.ok(lo < 0.3, `dark ${lo}`);
  assert.ok(hi > 1.1 && hi <= 2, `pop ${hi}`);
  assert.ok(Math.abs(win.at(-1)[1] - 1) < 0.05, `settles ${win.at(-1)[1]}`);
  assert.ok(win.some((x) => x[2] === 'blackout'));
  // Calm is shallower
  const calm = [];
  run(9, 'drop', 8, { force: 'blackout', level: 0.5, sampler: (t, rig) => calm.push(rig.L.exp) });
  assert.ok(Math.min(...calm) > lo + 0.1 && Math.min(...calm) < 1, `calm ${Math.min(...calm)}`);
});

ok('colour_chase_the_palette_runs_one_full_turn_in_steps_on_the_beats_and_ends_on_the_same_colour', () => {
  const vals = [];
  const { cues } = run(4, 'drop', 3, { force: 'chase', sampler: (t, rig) => vals.push(rig.L.chase) });
  assert.ok(cues.length >= 1);
  assert.ok(vals.every((v) => v > -0.02 && v < 1.02), 'one turn, never backward round the circle');
  assert.ok(Math.max(...vals) > 0.6, `reaches ${Math.max(...vals)}`);
  // it moves in steps of the beats: several distinct plateaus
  const plateaus = new Set(vals.map((v) => Math.round(v * 8)));
  assert.ok(plateaus.size >= 4, `${plateaus.size}`);
  // in a long run it never sweeps backward by more than a hair except at the wrap to the same colour
  let back = 0;
  for (let i = 1; i < vals.length; i++) {
    if (vals[i] < vals[i - 1] - 0.05) back++;
  }
  assert.ok(back <= cues.length * 2, `back ${back}`);
  // a lone chase ends on the same colour: its beats done and no more cues, the number is back at 0
  const lone = createLightRig({ seed: 4, force: 'chase' });
  let beat = 0;
  let fired = null;
  while (!fired && beat < 99) fired = lone.step(0.5, { section: 'drop', events: [{ type: 'beat', beat: ++beat, bpm: BPM }], level: 1 });
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 15; k++) lone.step(1 / 30, { section: 'drop', events: k === 0 ? [{ type: 'beat', beat: ++beat, bpm: BPM }] : null, level: 1 });
  }
  for (let i = 0; i < 90; i++) lone.step(1 / 30, { section: 'drop', events: null, level: 1 });
  assert.ok(Math.abs(lone.L.chase) < 0.02 && Math.abs(lone.T.chase) < 1e-9, `${lone.L.chase} ${lone.T.chase}`);
});

ok('spotlight_sweep_the_sun_swings_wide_and_back_and_sunOf_reads_it', () => {
  const rig = createLightRig({ seed: 6, force: 'sweep' });
  let beat = 0;
  let fired = null;
  while (!fired && beat < 400) {
    beat++;
    fired = rig.step(0.5, { section: 'drop', events: [{ type: 'beat', beat, bpm: BPM }], loud: 0.5, level: 1 });
  }
  assert.equal(fired, 'sweep');
  const swing = [];
  for (let i = 0; i < 150; i++) {
    rig.step(1 / 30, { section: 'drop', events: null, loud: 0.5, level: 1 });
    swing.push(rig.L.sweep);
  }
  assert.ok(Math.max(...swing.map(Math.abs)) > 0.8, `swing ${Math.max(...swing.map(Math.abs))}`);
  assert.ok(Math.abs(swing.at(-1)) < 0.01, 'back at rest');
  assert.equal(rig.cue.kind, null);
  const out = [0, 0];
  sunOf(0.2, 0.3, { az: 0.1, el: 0, sweep: 0.9 }, out);
  assert.ok(Math.abs(out[0] - 1.2) < 1e-9);
  assert.ok(Math.abs(sunOf(0.2, 0.3, { az: 0.1, el: 0 }, [0, 0])[0] - 0.3) < 1e-9, 'a light with no sweep field');
});

ok('the_laser_cues_gap_table_and_timing_are_the_bases_whatever_the_fan_looks_like', () => {
  // the gap table and the cue's length belong to the rig; the fan's look (lightshow.js) draws within them
  assert.deepEqual({ ...GAP_BARS }, { drop: 2, build: 8, intro: 16, break: 0 });
  const got = [];
  for (const section of ['drop', 'build', 'intro', 'break']) for (const seed of [1, 7, 23]) for (const index of [0, 1, 5]) for (const loud of [0.2, 0.8]) got.push(gapOf({ seed, index, section, loud }));
  assert.equal(got.join(','), '2,1,3,2,2,2,3,2,3,2,1,1,1,1,1,1,4,3,6,5,11,9,8,6,11,9,11,9,4,3,5,4,4,3,15,12,12,10,22,17,16,12,22,17,22,17,9,7,10,8,8,6,30,24,'
    + new Array(18).fill('Infinity').join(','));
  const trace = [];
  run(6, 'drop', 8, { force: 'laser', sampler: (t, r) => trace.push([t, r.cue.kind]) });
  const first = trace.findIndex((x) => x[1] === 'laser');
  let last = first;
  while (trace[last + 1] && trace[last + 1][1] === 'laser') last++;
  const length = trace[last][0] - trace[first][0];
  assert.ok(length > 3.0 && length < 3.4, `the laser cue plays 3.2 s (${length.toFixed(2)})`);
});

ok('laser_fan_sets_the_shared_cue_while_it_runs_and_the_sun_fans_to_and_fro', () => {
  const trace = [];
  const { rig } = run(6, 'drop', 8, { force: 'laser', sampler: (t, r) => trace.push([r.cue.kind, r.cue.amp, r.L.sweep]) });
  const on = trace.filter((x) => x[0] === 'laser');
  assert.ok(on.length > 30 && on.some((x) => x[1] > 0.9));
  assert.ok(trace.some((x) => x[0] === null && x[1] === 0), 'it ends');
  let flips = 0;
  for (let i = 1; i < on.length; i++) if (Math.sign(on[i][2]) !== Math.sign(on[i - 1][2]) && on[i][2] !== 0) flips++;
  assert.ok(flips >= 2, `fans to and fro ${flips}`);
  // one object, never remade (nothing allocates per step)
  const a = rig.cue;
  rig.step(0.033, { section: 'drop', events: [], loud: 0.5, level: 1 });
  assert.equal(rig.cue, a);
});

ok('the_new_cues_stay_off_in_Still_and_reduced_motion_and_are_gone_when_the_light_is_turned_off', () => {
  for (const a of ['laser', 'blackout', 'chase', 'sweep']) {
    const { cues, rig } = run(7, 'drop', 12, { force: a, level: 0 });
    assert.equal(cues.length, 0);
    assert.equal(rig.L.exp, 1);
    assert.equal(rig.L.chase, 0);
    assert.equal(rig.L.sweep, 0);
    assert.equal(rig.cue.kind, null);
  }
  // turned off in the middle of one: it is neutral at once, nothing is left in the light
  const r = createLightRig({ seed: 7, force: 'blackout' });
  run(7, 'drop', 2, { rig: r });
  for (let i = 0; i < 40; i++) r.step(1 / 30, { section: 'drop', events: [], level: 0 });
  assert.equal(r.L.exp, 1);
  assert.equal(r.cue.kind, null);
});

ok('the_new_cues_give_the_same_picks_at_any_step_rate', () => {
  const at = (rate) => {
    const { cues } = run(12, 'drop', 24, { rate });
    return { cues: cues.map((c) => `${c.bar}:${c.action}`) };
  };
  const a = at(30);
  const b = at(90);
  assert.deepEqual(a.cues, b.cues);
});

// the fix-round cases
/** Steps `rig` through `plan`: each step runs `n` (15) steps of 1/30 s, with a beat and/or a swap on its first. */
function hand(rig, V, plan, section = 'drop', level = 1) {
  const trace = [];
  let beat = 0;
  for (const step of plan) {
    if (step.beat) beat++;
    const events = [];
    if (step.swap) events.push(swap('light', step.swap));
    if (step.beat) events.push({ type: 'beat', beat, bpm: BPM });
    for (let k = 0; k < (step.n ?? 15); k++) {
      rig.step(1 / 30, { section, events: k === 0 && events.length ? events : null, loud: 0.5, level, vj: V });
      trace.push([rig.L.chase, rig.T.chase, rig.L.az + rig.L.sweep, rig.cue.kind]);
    }
  }
  return trace;
}

ok('a_chase_cut_short_by_another_cue_never_parks_the_palette_off_its_pair', () => {
  const V = vOf({ part: 'drop' });
  const rig = createLightRig({ seed: 4 });
  const tr = hand(rig, V, [
    { swap: 'chase' }, { beat: true }, { beat: true, swap: 'laser' },
    ...Array(8).fill({ n: 30 }),
    { swap: 'chase' }, ...Array(8).fill({ beat: true }), ...Array(6).fill({ n: 30 }),
  ]);
  for (let i = 1; i < tr.length; i++) {
    const d = tr[i][0] - tr[i - 1][0];
    assert.ok(d > -0.05 || Math.abs(d + 1) < 0.15, `chase went back by ${d} at ${i}`);
  }
  const last = tr[tr.length - 1];
  assert.ok(Math.abs(last[0]) < 0.03 && Math.abs(last[1]) < 1e-9, `not whole: ${last}`);
});

ok('Calm_drop_run_of_40_seeds_leaves_no_chase_parked', () => {
  let parked = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { rig } = partsRun(seed, 'drop', 100, { level: 0.5 });
    // a chase still running gets its remaining beats (off the downbeats: no new cue), then every cue ends
    for (let b = 0; b < 12; b++) {
      for (let k = 0; k < 15; k++) {
        rig.step(1 / 30, { section: 'drop', events: k === 0 ? [{ type: 'beat', beat: 1 + (b % 3), bpm: BPM }] : null, loud: 0.5, level: 0.5, vj: null });
      }
    }
    for (let i = 0; i < 600; i++) rig.step(1 / 30, { section: 'drop', events: null, loud: 0.5, level: 0.5, vj: null });
    if (Math.abs(rig.L.chase - Math.round(rig.L.chase)) > 0.03 || Math.abs(rig.T.chase - Math.round(rig.T.chase)) > 1e-9) parked++;
  }
  assert.equal(parked, 0);
});

ok('a_swap_respects_the_sections_allowed_cues_no_laser_or_blackout_in_the_intro', () => {
  for (const item of ['laser', 'blackout']) {
    const rig = createLightRig({ seed: 4 });
    const tr = hand(rig, vOf({}), [{ swap: item }, { n: 30 }], 'intro');
    assert.ok(tr.every((x) => x[3] === null), item);
    assert.equal(rig.state.cues, 0);
  }
  const rig = createLightRig({ seed: 4 });
  hand(rig, vOf({}), [{ swap: 'sun' }], 'intro');
  assert.equal(rig.state.cues, 1);
});

ok('the_sweep_never_pushes_the_sun_past_the_limit_of_the_moods_side', () => {
  const out = [0, 0];
  assert.ok(sunOf(0, 0.3, { az: 1.4, el: 0, sweep: 1.25 }, out)[0] <= 1.4 + 1e-9);
  assert.ok(sunOf(0, 0.3, { az: -1.4, el: 0, sweep: -1.25 }, out)[0] >= -1.4 - 1e-9);
  for (const side of [1.4, -1.4]) {
    for (const force of ['sweep', 'laser']) {
      const rig = createLightRig({ seed: 6, force });
      rig.T.az = side;
      rig.L.az = side;
      let worst = 0;
      run(6, 'drop', 6, { rig, sampler: (t, r) => { worst = Math.max(worst, Math.abs(sunOf(0, 0.3, r.L, out)[0])); } });
      assert.ok(worst <= 1.4 + 1e-9, `${force} ${side}: ${worst}`);
    }
  }
});

ok('a_still_under_the_blackout_word_shows_the_cue_starting_over_every_2_5_s_and_no_other_word_or_none_changes_a_still', () => {
  // a still has no beats to cue the blackout: `hold(t)` puts the held cue where its repeating schedule has it (dark by 0.1 s, the pop
  // after the 0.5 s hold), several times in an 8 s clip; a rig with another word, or none, is not touched
  const expAt = (t) => {
    const rig = createLightRig({ seed: 7, force: 'blackout' });
    rig.hold(t);
    rig.step(0, { section: 'build', events: null });
    return rig.L.exp;
  };
  let dips = 0;
  let pops = 0;
  let was = 1;
  for (let i = 0; i < 8 * 24; i++) {
    const e = expAt(20 + i / 24);
    if (e < 0.2 && was >= 0.2) dips++;
    if (e > 1.4 && was <= 1.4) pops++;
    was = e;
  }
  assert.ok(dips >= 3 && pops >= 3, `${dips} dips and ${pops} pops in an 8 s clip`);
  assert.ok(Math.abs(expAt(0.3) - 0.08) < 1e-9, `dark ${expAt(0.3)} at 0.3 s`);
  assert.equal(expAt(STILL_BLACKOUT_S * 3 + 0.3), expAt(0.3), 'the schedule repeats');
  for (const force of [null, 'sky', 'laser']) {
    const rig = createLightRig({ seed: 7, force });
    rig.hold(0.3);
    rig.step(0, { section: 'build', events: null });
    assert.equal(rig.L.exp, 1, `${force}: a still is as before`);
  }
});

ok('the_rigs_blackout_is_skipped_while_the_VJs_blackout_moment_runs', () => {
  const V = vOf({ part: 'drop' });
  V.moment.kind = 'blackout';
  const rig = createLightRig({ seed: 4 });
  const tr = hand(rig, V, [{ swap: 'blackout' }, { n: 30 }]);
  assert.ok(tr.every((x) => x[3] === null) && rig.L.exp === 1);
  V.moment.kind = null;
  hand(rig, V, [{ swap: 'blackout' }, { n: 3 }]);
  assert.equal(rig.cue.kind, 'blackout');
});

console.log(`${n} ok`);
