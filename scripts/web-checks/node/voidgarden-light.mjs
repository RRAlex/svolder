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
  ACTIONS, GAP_BARS, createLightRig, gapOf, levelOf, litSpec, sunOf,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/light-rig.js';
import * as T from '../../../bins/svolderd/web/themes/voidgarden/vendor/three.core.js';
import { createLib, turnColour } from '../../../bins/svolderd/web/themes/voidgarden/tsl/lib.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';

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
  assert.deepEqual({ ...rig.L }, { sky: 0, az: 0, el: 0, fog: 0, fogK: 0, pal: 0 });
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
  assert.deepEqual({ ...off.rig.L }, { sky: 0, az: 0, el: 0, fog: 0, fogK: 0, pal: 0 });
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

console.log(`${n} ok`);
