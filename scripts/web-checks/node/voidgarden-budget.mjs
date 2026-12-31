/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the theme Void Garden's frame budget (themes/voidgarden/budget.js): the ladder's
// hierarchy (a large frame's size, the backdrop in two rounds of small steps: the sky's, the water's and the land's
// detail, the trees, then the backdrop's share of the resolution; then the particles, the post
// chain's cost, the glow and the edges, the hero's particles, and the rest of the frame's resolution last of all),
// no step of a desktop's taking an effect away,
// the aim at 60 with the backdrop's steps only and the fall to 30 that goes back to the least step
// holding it, the way up
// (a calm spell, a step on trial, the way shut after a failed one), the same steps at 30, 60 and
// 144 draws a second, the GPU time and the draws-a-second rules, a slow processor beside an idle GPU
// (the picture keeps its size) and the same descents where the GPU is slow, a phone's start, the kept tier,
// the held step, and the pure functions of the module's file. No clock, no random, no DOM: the
// budget is handed the draw time and the seconds. Run: node voidgarden-budget.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BUDGET, GROUPS, baseScale, createBudget, groupOf, groupOfStep, ladderOf, paceUnder, rateFloors, stopsOf, tierKey,
} from '../../../bins/svolderd/web/themes/voidgarden/budget.js';
import { pulsesAt } from '../../../bins/svolderd/web/themes/voidgarden/layers/river-pulse.js';
import { EFFECTS, effectShown } from '../../../bins/svolderd/web/themes/voidgarden/layers/sky-kinds.js';
import { AA, aaLevelOf } from '../../../bins/svolderd/web/themes/voidgarden/tsl/post.js';
import { kindOf, noteFrame, pickKind } from '../../../bins/svolderd/web/themes/voidgarden/worlds/tunnel-sponge.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const near = (got, want, eps, what) =>
  assert.ok(Math.abs(got - want) <= eps, `${what}: ${got} is not within ${eps} of ${want}`);

const RATES = [30, 60, 144];

/** What the budget is at now, as one comparable object: every level, the target and the step. */
const view = (b) => {
  const out = {};
  for (const [k, v] of Object.entries(b.levels)) out[k] = typeof v === 'number' ? Number(v.toFixed(4)) : v;
  return { ...out, target: b.target, step: b.step };
};

/** The levels at the top of the ladder, for a base of 1. */
const TOP = {
  sky: 1, water: 1, det: 1, rings: 1, flora: 1, back: 1, q: 1, post: 1, bloom2: true, grit: true, fxaa: true, smaa: true,
  hero: 1, scale: 1, drift: 1, vjfx: true, wfx: true, lenses: 3,
};

/** The steps spent chasing 60 on the ladder of `base`: the live VJ's and the backdrop's. */
const quietOf = (base = 1) => ladderOf(base).findIndex((s) => groupOf(s.what) !== 'backdrop' && groupOf(s.what) !== 'vj');
/** The head of the ladder: the SMAA rung and the live VJ's steps. */
const VJ_STEPS = 2;
/** A phone's, which sheds what a desktop only draws smaller: the drift off, the heavy moments, the worlds' own effects, two of the lenses. */
const PHONE_VJ = 7;
/** What of the VJ's rungs a draw drew (`sample`'s `drew`): nothing, and everything. */
const IDLE = Object.freeze({
  drift: false, vjfx: false, wfx: false, lenses: 1,
});
const DREW_ALL = Object.freeze({
  drift: true, vjfx: true, wfx: true, lenses: 3,
});

/** A budget at 1920x1080 on a density-1 screen (base scale 1.0). */
const desktop = (opts) => {
  const b = createBudget(opts);
  b.size(1920, 1080, 1);
  return b;
};

/**
 * Draws of `ms` at `rate` a second for `seconds` (from `from`), the way a loop hands them in.
 * Returns the views after each change of step or target, with the clock of the change.
 */
function run(b, {
  rate, seconds, ms = 20, from = 0, full = true, gpuMs = null, drew = undefined,
}) {
  const out = [];
  const steps = Math.round(seconds * rate);
  for (let i = 1; i <= steps; i++) {
    const t = from + i / rate;
    const before = `${b.step}/${b.target}`;
    b.sample({ ms, gpuMs, seconds: t, full, drew: typeof drew === 'function' ? drew(t) : drew });
    if (`${b.step}/${b.target}` !== before) out.push({ at: t, view: view(b) });
  }
  return out;
}

/** The step of `what` that the ladder takes at step index `i` (1-based step number). */
const whatAt = (base, i) => ladderOf(base)[i - 1].what;

ok('the_ladder_drops_the_backdrop_first_and_the_sphere_and_effects_last_in_small_steps', () => {
  const ladder = ladderOf(1);
  const groups = ladder.map((s) => groupOf(s.what));
  const seq = groups.filter((g, i) => i === 0 || g !== groups[i - 1]);
  assert.deepEqual(seq, ['vj', 'backdrop', 'particles', 'post', 'effects', 'hero'], 'the groups once each, in order');
  assert.deepEqual(GROUPS, seq);
  // the backdrop: two rounds of the sky, the water, the land (its detail normals and rings), the
  // trees, then the backdrop's share of the resolution
  assert.deepEqual(ladder.slice(0, VJ_STEPS), [
    { what: 'smaa', value: 0 }, { what: 'drift', value: 0.5 },
  ], 'the SMAA pass first, then the drift\'s image at half size');
  assert.deepEqual(ladderOf(1, true).slice(0, PHONE_VJ), [
    { what: 'smaa', value: 0 }, { what: 'drift', value: 0.5 }, { what: 'drift', value: 0 }, { what: 'vjfx', value: 0 }, { what: 'wfx', value: 0 },
    { what: 'lenses', value: 2 }, { what: 'lenses', value: 1 },
  ], 'a phone: then the drift off, the heavy frame moments off, the worlds\' effects off, then the lenses 3 -> 2 -> 1');
  const back = ladder.slice(VJ_STEPS, quietOf(1)).map((s) => s.what);
  assert.deepEqual(back, [
    'sky', 'water', 'det', 'rings', 'flora', 'back', 'back', 'back',
    'sky', 'water', 'det', 'rings', 'flora', 'back', 'back', 'back', 'back', 'rings',
  ]);
  const shares = ladder.filter((s) => s.what === 'back').map((s) => s.value);
  assert.equal(shares.at(-1), 0.5, 'the backdrop share ends at 0.5');
  assert.ok(shares[2] === 0.75 && shares.indexOf(0.75) < ladder.filter((s) => s.what === 'back').length, 'a share of 0.75 in the first round');
  for (let i = 1; i < shares.length; i++) {
    assert.ok(shares[i] / shares[i - 1] >= 0.88, `each share step small (${shares[i - 1]} -> ${shares[i]})`);
  }
  // the sphere and the glow last: the bloom's second octave and the edge smoothing, the hero's particles,
  // then the whole frame's resolution, never before every other step
  const firstOf = (what) => ladder.findIndex((s) => s.what === what);
  assert.ok(firstOf('bloom2') > firstOf('post') && firstOf('post') > firstOf('q'), 'the effects after the post\'s cost after the particles');
  assert.ok(firstOf('hero') > firstOf('fxaa') && firstOf('fxaa') > firstOf('bloom2'), 'the hero\'s particles after the effects');
  assert.ok(ladder.slice(firstOf('scale')).every((s) => s.what === 'scale'), 'the frame\'s resolution is the last of all');
  const scales = ladder.filter((s) => s.what === 'scale').map((s) => s.value);
  for (let i = 1; i < scales.length - 1; i++) near(scales[i] / scales[i - 1], BUDGET.scaleStep, 0.01, 'the frame by 0.82 a step');
  assert.equal(scales.at(-1), BUDGET.scaleLast, 'down to 0.3');
  assert.deepEqual(ladder.filter((s) => s.what === 'q').map((s) => s.value), [0.7, 0.5, 0.3]);
  assert.deepEqual(ladderOf(0.668).filter((s) => s.what === 'scale').map((s) => Number(s.value.toFixed(3))), [0.548, 0.449, 0.368, 0.3], '4K: the frame from its base');
  assert.equal(ladderOf(0.3).filter((s) => s.what === 'scale').length, 0, 'a base at 0.3 keeps its frame');
  assert.deepEqual(ladderOf(0.668).slice(0, quietOf(0.668)), ladderOf(1).slice(0, quietOf(1)), 'the backdrop\'s steps are shares: the same at every base');
});

ok('no_step_of_a_desktop_takes_an_effect_away_what_goes_is_size_and_detail', () => {
  let carved = 0; // a visit of the tunnel's other kind
  while (kindOf(carved) !== 'sponge') carved++;
  for (const [w, h, density] of [[1280, 720, 1], [1920, 1080, 1], [2560, 1440, 1.5], [3840, 2160, 1]]) {
    const b = createBudget();
    b.size(w, h, density);
    for (let step = 0; step <= b.steps; step++) {
      b.hold(step, 30);
      const at = `${w}x${h} step ${step} of ${b.steps}`;
      assert.ok(b.grit, `${at}: the lenses, the glitches, the marks and the patterns stay`);
      assert.ok(b.vjfx && b.wfx && b.lenses === 3 && b.drift > 0, `${at}: the big moments, the scenes' own effects, three lenses, the drift`);
      assert.ok(EFFECTS.every((k) => effectShown(1, b.sky)), `${at}: an aurora, a nebula, a second sun, an eclipse, a red moon`);
      noteFrame({ budget: { back: b.back, rings: b.rings }, t: step });
      assert.equal(pickKind(carved, ''), 'sponge', `${at}: the carved tunnel`);
      assert.ok(pulsesAt(b.water) >= 4, `${at}: the music's light on the river`);
    }
  }
  // a phone gives them up, from its first picture or at its end
  const phone = createBudget({ coarse: true });
  phone.size(390, 844, 3);
  phone.hold(phone.steps, 30);
  assert.ok(!phone.grit && !phone.vjfx && !phone.wfx && phone.lenses === 1 && !effectShown(1, phone.sky) && pulsesAt(phone.water) === 0);
});

ok('a_frame_that_holds_30_but_not_60_ends_at_30_at_full_detail', () => {
  const b = desktop();
  b.forceDrawMs(20);
  const changes = run(b, { rate: 60, seconds: 40, ms: 1 });
  const quiet = quietOf(1);
  assert.equal(changes.at(-1).view.target, 30, 'the target falls to 30 once the quiet steps have not held 60');
  assert.equal(changes.at(-1).view.step, 0, 'and goes back to the least step that holds 30: the top');
  assert.equal(changes.filter((c) => c.view.target === 60).length, quiet, 'every quiet step was tried at 60 first');
  assert.deepEqual(view(b), { ...TOP, target: 30, step: 0 });
  assert.equal(b.capped, true, 'paced to 30');
  run(b, { rate: 30, seconds: 40, ms: 1, from: 30 });
  assert.equal(b.step, 0, 'and stays: 20 ms holds 30');
  assert.equal(b.target, 30);
});

ok('a_frame_that_holds_neither_steps_down_the_ladder_in_order_the_sphere_and_effects_last', () => {
  const b = desktop();
  b.forceDrawMs(28);
  const changes = run(b, { rate: 60, seconds: 100, ms: 1 });
  const total = b.steps;
  assert.equal(b.step, total, 'the whole ladder');
  assert.equal(b.target, 30);
  const seen = changes.map((c) => c.view);
  const quiet = quietOf(1);
  assert.ok(seen.slice(0, quiet).every((v) => v.target === 60 && v.grit && v.bloom2 && v.q === 1 && v.hero === 1 && v.scale === 1 && v.post === 1),
    'the backdrop\'s steps first, aiming at 60, the particles, the post, the effects and the hero untouched');
  assert.equal(seen[quiet].target, 30, 'then the target falls to 30');
  const order = [];
  for (let i = 1; i < seen.length; i++) {
    const was = seen[i - 1];
    const now = seen[i];
    // the level given up (the backdrop's share rises again as the frame goes under 1.0: not a step)
    const moved = Object.keys(TOP).find((k) => now[k] < was[k] || (was[k] === true && now[k] === false));
    if (moved) order.push(groupOf(moved));
  }
  const seq = order.filter((k, i) => i === 0 || k !== order[i - 1]);
  assert.deepEqual(seq, ['vj', 'backdrop', 'particles', 'post', 'effects', 'hero'], 'the groups in order, the hero last');
  assert.deepEqual(view(b), {
    sky: BUDGET.skyLeast, water: BUDGET.waterLeast, det: 0, rings: 0.4, flora: 0.5, back: 1, q: 0.3, post: 0.5, bloom2: false,
    grit: true, fxaa: false, smaa: false, hero: 0.35, scale: 0.3, drift: 0.5, vjfx: true, wfx: true, lenses: 3, target: 30, step: total,
  }, 'nothing below 0.3: the backdrop is drawn at the frame\'s 0.3, not under it');
  for (let i = 1; i < changes.length; i++) {
    const to30 = changes[i].view.target !== changes[i - 1].view.target;
    const group = groupOf(ladderOf(1)[changes[i - 1].view.step]?.what);
    const look = group === 'effects' || group === 'hero';
    near(changes[i].at - changes[i - 1].at, to30 ? 1 + BUDGET.lowBottomS : look ? 1 + BUDGET.lowLookS : 1, 0.05,
      to30 ? 'a lasting slow rate at the end of the quiet steps gives 60 up'
        : look ? 'the effects and the hero go only when the slowness lasts' : 'one slow second a step');
  }
});

ok('a_draw_time_forced_low_steps_back_up_by_a_trial_of_60_at_the_end_of_the_quiet_steps', () => {
  const b = desktop();
  b.forceDrawMs(28);
  run(b, { rate: 60, seconds: 100, ms: 1 });
  assert.equal(b.step, b.steps);
  b.forceDrawMs(2);
  const up = run(b, { rate: 30, seconds: 600, ms: 20, from: 100 });
  assert.equal(b.step, 0, 'every step comes back');
  assert.equal(b.target, 60, 'and the target 60');
  const quiet = quietOf(1);
  assert.deepEqual([up[0].view.target, up[0].view.step], [60, quiet], '30 is not for good: 60 is tried at the end of the quiet steps');
  near(up[0].at - 100, BUDGET.upAfterS, 0.2, 'after a calm spell');
  for (let i = 1; i < up.length; i++) {
    assert.ok(up[i].at - up[i - 1].at >= BUDGET.upAfterS - 0.1, 'each step back waits the calm spell');
    assert.equal(up[i].view.step, up[i - 1].view.step - 1, 'one step at a time, the render scale last');
  }
  assert.deepEqual(up.at(-1).view, { ...TOP, target: 60, step: 0 });
});

ok('the_same_steps_come_at_30_60_and_144_draws_a_second', () => {
  const seen = RATES.map((rate) => {
    const b = desktop();
    b.forceDrawMs(28);
    const down = run(b, { rate, seconds: 20, ms: 1 });
    b.forceDrawMs(2);
    const up = run(b, { rate, seconds: 70, ms: 20, from: 20 });
    return { down: down.map((c) => c.view), up: up.map((c) => c.view), downAt: down.map((c) => c.at), upAt: up.map((c) => c.at) };
  });
  assert.ok(seen[0].down.length >= 10, 'a step a second');
  assert.ok(seen[0].up.length >= 4);
  for (const s of seen.slice(1)) {
    assert.deepEqual(s.down, seen[0].down, 'the same steps down');
    assert.deepEqual(s.up, seen[0].up, 'the same steps up');
    s.downAt.forEach((at, i) => near(at, seen[0].downAt[i], 0.2, 'the same time down'));
    s.upAt.forEach((at, i) => near(at, seen[0].upAt[i], 0.2, 'the same time up'));
  }
});

ok('a_gpu_time_over_the_limit_steps_down_though_the_cpu_is_fast_and_none_is_not_slow', () => {
  const b = desktop();
  run(b, { rate: 60, seconds: 1.5, ms: 2, gpuMs: 30 });
  assert.equal(b.step, 1, 'a slow GPU second steps down');
  const c = desktop();
  run(c, { rate: 60, seconds: 3, ms: 2, gpuMs: null });
  assert.equal(c.step, 0, 'no GPU reading, a fast CPU: nothing');
  const d = desktop();
  run(d, { rate: 60, seconds: 3, ms: 11.9, gpuMs: 14.9 });
  assert.equal(d.step, 0, 'under 15 ms holds 60');
  assert.equal(d.target, 60);
  const e = desktop();
  run(e, { rate: 60, seconds: 1.5, ms: 15.5 });
  assert.equal(e.step, 1, 'a CPU mean over 15 ms steps down a second');
  const hitch = desktop();
  for (let i = 1; i <= 180; i++) hitch.sample({ ms: i % 20 === 0 ? 800 : 4, gpuMs: 4, seconds: i / 60, full: true });
  assert.equal(hitch.step, 0, 'a draw in twenty that hitches (a shader compiling) is not a slow second');
  const far = desktop();
  run(far, { rate: 60, seconds: 1.5, ms: 2, gpuMs: 60 });
  assert.equal(far.step, 2, 'a cost over twice the limit takes two steps');
});

ok('too_few_draws_a_second_steps_down_where_the_gpu_gives_no_time', () => {
  const b = desktop();
  const down = run(b, { rate: 40, seconds: 6, ms: 1 });
  assert.ok(down.length >= 1, 'forty draws a second under 52 at the 60 target');
  near(down[0].at, 2, 0.2, 'after the first second and 1 s of it');
  assert.equal(down[0].view.target, 60);
  const calm = desktop();
  assert.equal(run(calm, { rate: 40, seconds: 8, ms: 1, full: false }).length, 0, 'not while the scene asks for fewer');
});

ok('a_slow_rate_that_the_chases_steps_do_not_raise_is_the_screens_and_the_target_falls_to_30_at_the_top', () => {
  const b = desktop();
  const changes = run(b, { rate: 40, seconds: 30, ms: 1, gpuMs: 5 });
  const at60 = changes.filter((c) => c.view.target === 60);
  assert.deepEqual(at60.map((c) => c.view.step), [stopsOf(ladderOf(1))[0], quietOf(1)], 'the chase\'s stops down to the end of the quiet steps, then the verdict');
  assert.deepEqual([changes.at(-1).view.target, changes.at(-1).view.step], [30, 0], 'then the picture is whole again and the draws are paced');
  near(changes[0].at, 2, 0.2, 'after the first second and 1 s');
  // a rate that each step raises is worth chasing: the steps go on until it is 55 or more
  const gain = desktop();
  for (let t = 0; t < 30;) {
    // the live VJ's rungs give no rate while V rests; each step after them gives 6
    t += 1 / (40 + 6 * Math.max(0, gain.step - VJ_STEPS));
    gain.sample({ ms: 1, gpuMs: 5, seconds: t, full: true });
  }
assert.equal(gain.target, 60, 'it stays at 60');
  assert.ok(gain.step >= VJ_STEPS + 2 && gain.step <= VJ_STEPS + 3 + BUDGET.backFine, `with little more given up than the three steps it takes, one of them on trial at most (${gain.step})`);
  const phone = createBudget({ coarse: true });
  phone.size(390, 844, 3);
  const down = run(phone, { rate: 20, seconds: 6, ms: 1, gpuMs: 5 });
  assert.ok(down.length >= 1 && down.every((c) => c.view.target === 30), 'a phone is at 30 already: a rate under it steps down, whatever the GPU time reads');
  assert.equal(run(createBudget({ coarse: true }), { rate: 29, seconds: 6, ms: 1, gpuMs: 5 }).length, 0, 'and 29 draws a second hold 30');
});

ok('a_dip_at_the_end_of_the_quiet_steps_is_not_the_screens_limit_but_a_lasting_one_is_and_60_is_tried_again_later', () => {
  const quiet = quietOf(1);
  /** Draws whose rate each backdrop step down raises by 45 / (quiet - 3) a second (the VJ rungs raise nothing), to 57 at the end of the quiet steps;
   * `dip` seconds of 40 a second at `from`. */
  const play = (b, { seconds, from = 0, dip = null, flat = null }) => {
    const out = [];
    let t = from;
    while (t < from + seconds) {
      let rate = flat ?? 57 - (45 / (quiet - VJ_STEPS)) * (quiet - Math.max(b.step, VJ_STEPS));
      if (dip && t >= dip[0] && t < dip[1]) rate = 40;
      t += 1 / rate;
      const was = `${b.step}/${b.target}`;
      b.sample({ ms: 2, gpuMs: 10, seconds: t, full: true });
      if (`${b.step}/${b.target}` !== was) out.push({ at: t, step: b.step, target: b.target });
    }
    return out;
  };
  const S0 = 60; // seconds the steps down take (the live VJ rungs are three of the quiet steps)
  const b = desktop();
  play(b, { seconds: S0 });
  assert.deepEqual([b.step, b.target], [quiet, 60], 'the rate rises with each step: down to the end of the quiet steps, 60 held there');
  const held = desktop();
  play(held, { seconds: S0 });
  assert.equal(play(held, { seconds: 30, from: S0, dip: [S0 + 2, S0 + 6] }).filter((c) => c.target === 30).length, 0, 'a low rate for 4 s is a hitch');
  const gone = play(b, { seconds: 80, from: S0, flat: 50 });
  const to30 = gone.find((c) => c.target === 30);
  assert.ok(to30, 'a lasting low rate at the end of the quiet steps gives 60 up');
  near(to30.at - S0, BUDGET.lowBottomS, 1.2, 'after 6 s of it');
  assert.equal(to30.step, stopsOf(ladderOf(1))[0], 'to the least stop that was read to give 30 (the top gave 12)');
  const back = gone.find((c) => c.target === 60);
  assert.ok(back, '60 is tried again');
  assert.ok(back.at - to30.at <= BUDGET.retry60S * (1 + BUDGET.retry60Jitter) + 3, `once what the chase took is back, within the minute (${(back.at - to30.at).toFixed(0)} s)`);
  assert.equal(back.step, 0, 'where the chase of it began');
  const second = gone.filter((c) => c.target === 30)[1];
  assert.ok(second && second.at - back.at < 8, 'and given up again when the rate is still low');
  const retry2 = play(b, { seconds: 200, from: S0 + 80, flat: 50 }).find((c) => c.target === 60);
  assert.ok(retry2.at - (gone.filter((c) => c.target === 30)[1].at) >= 2 * BUDGET.retry60S * (1 - BUDGET.retry60Jitter) - 3, 'the second wait is twice as long (within the jitter)');
});

ok('the_look_goes_only_when_a_slow_rate_lasts_not_for_a_hitch', () => {
  const ladder = ladderOf(1);
  const at = ladder.findIndex((x) => x.what === 'bloom2');
  const make = () => { const b = createBudget({ start: { v: BUDGET.version, key: tierKey('', 1), step: at, fps: 30 } }); b.size(1920, 1080, 1); return b; };
  const play = (b, dips) => {
    let t = 0;
    let most = b.step;
    while (t < 20) {
      const rate = dips.some(([a, z]) => t >= a && t < z) ? 22 : 30;
      t += 1 / rate;
      b.sample({ ms: 2, gpuMs: 20, seconds: t, full: true });
      most = Math.max(most, b.step);
    }
    return most;
  };
  const hitch = make();
  play(hitch, [[5, 8]]);
  assert.equal(hitch.bloom2, true, 'three slow seconds do not take the bloom');
  const lasting = make();
  assert.ok(play(lasting, [[5, 12]]) > at, 'seven do');
  assert.equal(lasting.bloom2, true, 'and it is back when they are over');
  const quiet = createBudget({ start: { v: BUDGET.version, key: tierKey('', 1), step: 1, fps: 30 } });
  quiet.size(1920, 1080, 1);
  assert.ok(play(quiet, [[5, 7.5]]) >= 2, 'a quiet step goes after one slow second');
});

ok('a_step_up_on_trial_that_is_too_much_is_undone_and_the_way_up_shuts_longer_each_time', () => {
  const b = desktop({ start: { v: BUDGET.version, key: tierKey('', 1), step: 3, fps: 60 } });
  // comfortable at the lower step; the next one up is too much
  b.forceDrawMs(2);
  const down = b.step;
  const first = run(b, { rate: 60, seconds: 14, ms: 1 });
  assert.equal(first.length, 1, 'a step up after the calm spell');
  assert.equal(b.step, down - 1);
  const at = first[0].at;
  b.forceDrawMs(28);
  const back = run(b, { rate: 60, seconds: 1.2, ms: 1, from: 14 });
  assert.equal(back[0].view.step, down, 'too much: undone at once');
  assert.ok(back[0].at - at < BUDGET.trialS);
  b.forceDrawMs(2);
  const shut = run(b, { rate: 60, seconds: 50, ms: 1, from: 15.2 });
  assert.equal(shut.filter((c) => c.view.step < down).length, 0, 'the way up is shut for 60 s');
  const open = run(b, { rate: 60, seconds: 40, ms: 1, from: 65.2 });
  assert.equal(open.length >= 1, true, 'and open after');
});

ok('a_step_given_up_is_not_tried_again_for_5_minutes', () => {
  const b = desktop({ start: { v: BUDGET.version, key: tierKey('', 1), step: 3, fps: 60 } });
  run(b, { rate: 60, seconds: 1.5, ms: 1, gpuMs: 28 });
  const lowered = b.step;
  assert.ok(lowered > 3, 'a slow second takes a step');
  const calm = run(b, { rate: 60, seconds: 200, ms: 2, gpuMs: 2, from: 1.5 });
  assert.equal(calm.filter((c) => c.view.step < lowered).length, 0, 'comfortable for 200 s, and the step it left stays given up');
  const later = run(b, { rate: 60, seconds: 120, ms: 2, gpuMs: 2, from: 201.5 });
  assert.ok(later.some((c) => c.view.step < lowered), 'and is tried after the 5 minutes');
});

ok('under_the_30_target_the_limit_is_27_ms_and_the_pace_is_the_caps', () => {
  const b = desktop();
  b.forceDrawMs(20);
  run(b, { rate: 60, seconds: 40, ms: 1 });
  assert.equal(b.target, 30);
  b.forceDrawMs(null);
  const before = b.step;
  run(b, { rate: 30, seconds: 6, ms: 1, from: 40 });
  assert.equal(b.step, before, '30 draws a second paced is the target, not slow');
  assert.equal(paceUnder({ asked: 0, capped: true }), 1000 / 30);
  assert.equal(paceUnder({ asked: 100, capped: true }), 100);
  assert.equal(paceUnder({ asked: 0, capped: false }), 0);
  run(b, { rate: 30, seconds: 3, ms: 1, gpuMs: 30, from: 46 });
  assert.ok(b.step > before, '30 ms a frame cannot hold 30');
});

ok('a_phone_aims_at_30_from_one_step_down_and_never_at_60', () => {
  const b = createBudget({ coarse: true });
  b.size(390, 844, 3);
  assert.deepEqual(view(b), { ...TOP, sky: 0.5, drift: 0, vjfx: false, wfx: false, lenses: 1, smaa: false, fxaa: false, target: 30, step: PHONE_VJ + 2 }, 'the backdrop\'s first step, every VJ rung shed, the SMAA pass and the edge smoothing shed from the start (Review Focus 3)');
  assert.equal(b.scale, 1, 'the first backdrop step is the sky\'s detail: a phone\'s frame stays at its base, 1.0');
  assert.equal(b.capped, true);
  // the VJ's rungs cost nothing while their features rest: idle draws bring none of them back
  run(b, { rate: 30, seconds: 120, ms: 2, gpuMs: 2, full: false, drew: IDLE });
  assert.equal(b.step, PHONE_VJ - 1, 'idle: the backdrop comes back, the last VJ rung waits on its trial');
  assert.deepEqual([b.drift, b.vjfx, b.wfx], [0, false, false], 'no drift, heavy moment or world effect comes back on idle draws');
  assert.equal(b.tier.step, PHONE_VJ, 'the kept tier names the step below the waiting trial');
  // the features run, cheap: the rungs come back, one trial of drawn draws each
  run(b, {
    rate: 30, seconds: 120, from: 120, ms: 2, gpuMs: 2, full: false, drew: DREW_ALL,
  });
  assert.equal(b.step, 1, 'comfortable while the features draw: every step comes back but the SMAA rung, which a phone never has');
  assert.equal(b.target, 30, 'and the target stays 30');
  assert.equal(b.scale, 1, 'a phone never draws denser than 1.0');
});

ok('a_vj_rung_on_trial_counts_only_the_draws_its_feature_drew', () => {
  const b = createBudget({ coarse: true });
  b.size(390, 844, 3);
  // up to the drift's rung: everything but the drift drawing
  run(b, {
    rate: 30, seconds: 200, ms: 2, gpuMs: 2, full: false, drew: { ...DREW_ALL, drift: false },
  });
  assert.equal(b.step, 2, 'the drift at half size waits on its trial (the SMAA rung given up before it)');
  assert.equal(b.drift, 0.5);
  // a drift held for 4 s is not yet a trial of 5
  run(b, {
    rate: 30, seconds: 4, from: 200, ms: 2, gpuMs: 2, full: false, drew: DREW_ALL,
  });
  run(b, {
    rate: 30, seconds: 60, from: 204, ms: 2, gpuMs: 2, full: false, drew: IDLE,
  });
  assert.equal(b.step, 2, '4 s of drift and a minute idle: still on trial');
  // a drift too costly on the trial: the step goes back
  run(b, {
    rate: 30, seconds: 3, from: 264, ms: 40, gpuMs: 40, full: false, drew: DREW_ALL,
  });
  assert.ok(b.step >= 3, `a drift over the limit undoes the step: ${b.step}`);
  assert.equal(b.drift, 0);
});

ok('a_probe_reads_in_half_the_window', () => {
  const b = desktop({ start: { v: BUDGET.version, key: tierKey('', 1), step: 0, fps: 60 } });
  b.probe();
  run(b, { rate: 60, seconds: 0.9, ms: 30 });
  assert.equal(b.step, 1, 'slow draws step down within the probe, in under a second');
});

ok('the_kept_tier_is_where_a_visit_starts_and_a_bad_one_is_ignored', () => {
  const kept = desktop({ start: { v: BUDGET.version, key: tierKey('', 1), step: 3, fps: 60 } });
  assert.equal(kept.step, 3);
  assert.equal(kept.target, 60);
  assert.deepEqual(kept.tier, { v: BUDGET.version, key: tierKey('', 1), step: 3, fps: 60 });
  const kept30 = desktop({ start: { v: BUDGET.version, key: tierKey('', 1), step: 2, fps: 30 } });
  assert.deepEqual([kept30.step, kept30.target], [2, 30], 'the kept 30 starts at 30');
  for (const bad of [{ v: 1, step: 3 }, { step: 3 }, { v: BUDGET.version, key: tierKey('', 1), step: -1 }, { v: BUDGET.version, key: tierKey('', 1), step: 1.5 },
    { v: BUDGET.version, key: tierKey('', 1), step: 'x' }, { v: BUDGET.version, key: tierKey('', 1), step: BUDGET.maxStep + 1 }, {}, null]) {
    assert.equal(desktop({ start: bad }).step, 0, JSON.stringify(bad));
  }
  const phone = createBudget({ coarse: true, start: { v: BUDGET.version, key: tierKey('', 1), step: 4, fps: 30 } });
  phone.size(390, 844, 3);
  assert.equal(phone.step, 4, 'a phone that has a kept step starts where it left off');
  const dense = desktop({ start: { v: BUDGET.version, key: tierKey('', 1), step: 99, fps: 60 } });
  assert.equal(dense.step, 0);
  const big = createBudget({ start: { v: BUDGET.version, key: tierKey('', 1), step: BUDGET.maxStep, fps: 60 } });
  big.size(1920, 1080, 1);
  assert.equal(big.step, big.steps, 'a step past the ladder is its end');
});

ok('a_pause_is_no_evidence_and_draws_far_apart_in_a_row_are', () => {
  const b = desktop();
  run(b, { rate: 60, seconds: 0.6, ms: 30 });
  b.pause();
  b.sample({ ms: 30, seconds: 100, full: true });
  assert.equal(b.step, 0, 'the first draw after a hidden page starts the reading over');
  const slow = desktop();
  slow.forceDrawMs(28);
  for (let i = 0; i < 6; i++) slow.sample({ ms: 2, seconds: i * 3.3, full: true });
  assert.equal(slow.step, 5, 'a forced slow draw steps down at each draw, however far apart');
  const rate = desktop();
  for (let i = 0; i < 6; i++) rate.sample({ ms: 2, seconds: i * 3.3, full: true });
  assert.ok(rate.step >= 1, 'under a draw a second for 2 s steps down as well');
});

ok('the_base_density_is_at_most_1_75_and_3_7_megapixels_and_4k_gives_two_steps_of_it_before_the_backdrop', () => {
  near(baseScale(1280, 800, 2), 1.75, 1e-9, 'a laptop at density 2');
  near(baseScale(1280, 800, 1), 1, 1e-9, 'density 1 is 1');
  near(baseScale(2560, 1440, 2), 1.0016, 0.001, '1440p at density 2 lands on 3.7 MP, about 1.0');
  near(baseScale(3840, 2160, 2), Math.sqrt(3.7e6 / (3840 * 2160)), 1e-9, '4K is held to the megapixels');
  const b = createBudget();
  b.size(3840, 2160, 1);
  near(b.scale, 0.668, 0.001, '4K starts at 0.668');
  b.forceDrawMs(28);
  run(b, { rate: 60, seconds: 30, ms: 1 });
  near(b.scale, 0.668 * 0.82 ** 2, 0.001, 'the frame by its two cuts, no more');
  near(b.back * b.scale, BUDGET.backLeast, 0.001, 'the backdrop down to its floor of 0.3 per CSS pixel');
  assert.equal(whatAt(0.668, 1), 'smaa', 'the SMAA pass first');
  assert.equal(whatAt(0.668, 2), 'drift', 'then the live VJ');
  assert.equal(whatAt(0.668, VJ_STEPS + 1), 'sky', 'then the backdrop');
  assert.equal(whatAt(0.668, quietOf(0.668) + 1), 'q', 'and the particles come after the backdrop');
});

ok('the_detail_pref_pins_the_top_or_the_whole_ladder_and_auto_is_the_budget', () => {
  const high = desktop({ detail: 'high', start: { v: BUDGET.version, key: tierKey('', 1), step: 5, fps: 30 } });
  assert.equal(high.step, 0, 'High ignores the kept tier');
  assert.equal(high.target, 60);
  assert.equal(high.detail, 'high');
  run(high, { rate: 60, seconds: 60, ms: 20 });
  assert.deepEqual([high.step, high.target], [0, 60], 'High does not step down for 60');
  const phone = createBudget({ coarse: true, detail: 'high' });
  phone.size(400, 800, 3);
  assert.equal(phone.capped, false, 'High lifts a phone\'s cap');
  const low = desktop({ detail: 'low' });
  assert.equal(low.step, low.steps, 'Low starts at the end of the ladder');
  assert.equal(low.target, 30);
  assert.equal(low.q, BUDGET.q.at(-1));
  assert.equal(low.scale, BUDGET.scaleLast);
  run(low, { rate: 60, seconds: 30, ms: 1 });
  assert.equal(low.step, low.steps, 'Low does not step up');
  // the pref changes at run time: the way back to the budget
  assert.equal(low.setDetail('auto'), false, 'nothing moves at once');
  assert.equal(low.step, low.steps, 'Auto goes on from where it stood');
  run(low, { rate: 30, seconds: 600, ms: 1, from: 30, gpuMs: 2 });
  assert.equal(low.step, 0, 'and steps up on its own');
  assert.equal(low.setDetail('nonsense'), false, 'a value the budget does not know is Auto');
  const b = desktop();
  assert.equal(b.setDetail('high'), false, 'no scale to change at the top');
  assert.equal(b.setDetail('low'), true);
  assert.equal(b.step, b.steps);
});

/** Plays `secs` seconds of a card whose frame costs `cost(b, t)` ms on a 60 Hz display: the draws' clocks, and where the budget went. */
function onCard(b, secs, cost) {
  const vs = 1 / 60;
  const at = [];
  const moves = [];
  let was = `${b.step}@${b.target}`;
  for (let t = 0; t < secs;) {
    const ms = cost(b, t);
    t += Math.max(b.capped ? 2 : 1, Math.ceil(ms / 1000 / vs - 1e-9)) * vs;
    at.push(t);
    b.offer(1000 / 60);
    b.sample({ ms: 5, gpuMs: ms, seconds: t, full: true });
    const now = `${b.step}@${b.target}`;
    if (now !== was) { was = now; moves.push(`${t.toFixed(0)}s:${now}`); }
  }
  return { rate: (from, to) => at.filter((t) => t >= from && t < to).length / (to - from), moves };
}

ok('high_keeps_the_whole_picture_from_30_to_60_and_gives_up_only_what_30_needs', () => {
  // about 40 a second with everything on: no step is given up for 60, and the draws are not held to 30
  const some = createBudget({ detail: 'high' });
  some.size(2560, 1440, 1);
  const mid = onCard(some, 300, () => 25);
  assert.deepEqual([some.step, some.capped, mid.moves], [0, false, []]);
  // the readings of a whirlpool at 2560x1440 (ms): 76 with everything on
  const b = createBudget({ detail: 'high' });
  b.size(2560, 1440, 1);
  const lad = ladderOf(1, false, 2560 * 1440 / 1e6);
  const details = lad.filter((s) => s.what !== 'scale').length;
  const heavy = (x) => 6 + x.scale ** 2 * (20 + 50 * (1 - lad.slice(0, x.step).filter((s) => s.what !== 'scale').length / details));
  const far = onCard(b, 600, heavy);
  assert.ok(far.rate(15, 600) > 28, `30 a second (${far.rate(15, 600)}; ${far.moves.slice(0, 20).join(' ')})`);
  assert.equal(far.moves.some((m) => m.endsWith('@60')), false, `60 is never tried (${far.moves.join(' ')})`);
  assert.equal(b.detail, 'high', 'the choice stays');
  // to Auto: it starts afresh from the top
  b.setDetail('auto');
  assert.deepEqual([b.step, b.target, b.detail], [0, 60, 'auto']);
});

ok('high_has_its_whole_picture_back_after_a_load', () => {
  const b = createBudget({ detail: 'high' });
  b.size(2560, 1440, 1);
  const r = onCard(b, 900, (x, t) => (t > 20 && t < 40 ? 60 : 12));
  assert.ok(r.moves.some((m) => /@30$/.test(m)), 'it gave way to the load');
  assert.deepEqual([b.step, b.capped], [0, false], r.moves.join(' ').slice(0, 600));
});

ok('a_held_step_stays_until_the_pref_changes_and_the_pref_read_again_does_not_end_it', () => {
  const b = desktop();
  assert.equal(b.hold(4, 30), false, 'a backdrop step: the frame keeps its size');
  assert.deepEqual([b.step, b.target], [4, 30]);
  assert.equal(desktop().hold(desktop().steps, 30), true, 'the frame\'s last resort: the render scale changed');
  b.forceDrawMs(2);
  run(b, { rate: 60, seconds: 30, ms: 1 });
  assert.equal(b.step, 4, 'no step on its own');
  assert.equal(b.setDetail('auto'), false, 'the pref read again is the same pref');
  assert.equal(b.step, 4);
  assert.equal(b.detail, 'auto');
  b.setDetail('high');
  assert.equal(b.step, 0, 'a changed pref ends the hold');
  assert.equal(desktop().hold(999, 60) && 1, 1);
});

ok('the_budget_is_pure_no_clock_no_random_no_dom', () => {
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/budget.js', import.meta.url), 'utf8')
    .replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const bad of ['Math\\.random', 'Date\\.now', 'performance\\.', '\\bdocument\\b', '\\bwindow\\b', 'setTimeout']) {
    assert.ok(!new RegExp(bad).test(src), `no ${bad}`);
  }
});

// ---- a vsync simulation (the loop's keepFrame pacing on a display of `hz`), the costs of
// a 1080p ladder (GPU ms at each step: the old ladder's measured top and bottom on radeonsi, the
// backdrop's steps between them alike, then the small steps of the particles, the post, the effects
// and the hero, and the frame's resolution), a GPU that is busy until its last frame is done. The
// same lcg each run: no random.
const Q = quietOf(1);
const HD = [
  ...Array.from({ length: Q + 1 }, (_, i) => Number((43.3 * (12.7 / 43.3) ** (i / Q)).toFixed(1))),
  12.5, 12.3, 12.1, 11.9, 11.8, 11.7, 11.6, 11.5, 9.3, 7.9, 6.5, 6.4, 6.3, 6.2,
];
assert.equal(HD.length, ladderOf(1).length + 1, 'a cost for every step');
const keepIt = ({ sinceMs, frameMs, paceMs }) => !(paceMs > 0) || sinceMs + frameMs / 2 >= paceMs;

/** Plays `secs` seconds on a `hz` display: the budget `b` (1080p) is offered every vsync, draws at the
 * pace it asks for, and is handed `costs[step]` ms (x `spike[2]` between `spike[0]` and `spike[1]`).
 * Returns the draws a second over the last 60 s and the final step/target. */
function play(b, { hz, costs, secs, spike = null, jitter = 0.3 }) {
  const vs = 1000 / hz;
  let t = 0;
  let drawnAt = -1e9;
  let offeredAt = 0;
  let busyUntil = 0;
  let rnd = 12345;
  const r = () => { rnd = (rnd * 1103515245 + 12345) % 2147483648; return rnd / 2147483648; };
  let late = 0;
  const events = [];
  let key = `${b.step}@${b.target}`;
  while (t < secs * 1000) {
    t += vs;
    const ts = t + (r() - 0.5) * jitter;
    if (ts < busyUntil) continue;
    const frameMs = Math.min(50, ts - offeredAt);
    offeredAt = ts;
    b.offer?.(frameMs);
    if (!keepIt({ sinceMs: ts - drawnAt, frameMs, paceMs: paceUnder({ asked: 0, capped: b.capped }) })) continue;
    drawnAt = ts;
    let gpu = costs[Math.min(b.step, costs.length - 1)];
    if (spike && ts / 1000 >= spike[0] && ts / 1000 < spike[1]) gpu *= spike[2];
    busyUntil = ts + Math.ceil(gpu / vs - 1e-9) * vs - vs / 2;
    b.sample({ ms: 2, gpuMs: gpu, seconds: ts / 1000, full: true });
    if (ts / 1000 > secs - 60) late++;
    const now = `${b.step}@${b.target}`;
    if (now !== key) { key = now; events.push({ at: ts / 1000, step: b.step, target: b.target }); }
  }
  return { fps: late / 60, step: b.step, target: b.target, events };
}

/** The kept tier of a budget that settled on `step` at `fps`, for the device and size class. */
const keptTier = (step, fps, device = '', base = 1, cuts = 0) =>
  ({ v: BUDGET.version, key: tierKey(device, base, cuts), step, fps });

ok('sim_a_load_spike_that_gave_60_up_does_not_keep_30_for_good', () => {
  const b = desktop();
  const r = play(b, { hz: 60, costs: HD, secs: 900, spike: [120, 140, 1.4] });
  assert.equal(r.target, 60, 'a GPU that held 60 holds it again after a 20 s load');
  assert.ok(r.fps > 58, `at ${r.fps} draws a second`);
  const next = createBudget({ start: b.tier });
  next.size(1920, 1080, 1);
  const again = play(next, { hz: 60, costs: HD, secs: 200 });
  assert.equal(again.target, 60, 'and the next visit from the kept tier too');
});

ok('sim_a_kept_30_on_a_gpu_whose_bottom_holds_60_reaches_60', () => {
  const hd13 = HD.map((c, i) => (i === Q ? 13.4 : c));
  const b = desktop({ start: keptTier(Q, 30) });
  const r = play(b, { hz: 60, costs: hd13, secs: 300 });
  assert.equal(r.target, 60);
  assert.ok(r.fps > 58, `at ${r.fps} draws a second`);
  const third = desktop({ start: keptTier(3, 30) });
  assert.equal(play(third, { hz: 60, costs: HD, secs: 300 }).target, 60, 'from a kept {3, 30} too');
});

ok('sim_a_failed_trial_of_60_goes_back_to_30_at_once_and_waits_longer', () => {
  const slow = HD.map((c) => c * 1.6);
  const b = desktop({ start: keptTier(Q, 30) });
  const r = play(b, { hz: 60, costs: slow, secs: 700 });
  const ups = r.events.filter((e) => e.target === 60);
  assert.ok(ups.length >= 2, 'a trial of 60 now and then');
  for (const up of ups) {
    const back = r.events.find((e) => e.at > up.at && e.target === 30);
    assert.ok(back && back.at - up.at < 6, `back at 30 within 6 s (${back && back.at - up.at})`);
  }
  assert.equal(r.fps > 28 && r.fps < 31, true, `30 held (${r.fps})`);
  assert.ok(ups.length >= 3 && ups[2].at - ups[1].at > ups[1].at - ups[0].at, 'the wait grows');
});

/** The trials of 60 in `events` (from `play`): when each began and how long it ran before 30 again. */
const trialsOf = (events) => events.flatMap((e, i) => {
  if (e.target !== 60) return [];
  const back = events.slice(i + 1).find((x) => x.target === 30);
  return back ? [{ at: e.at, len: back.at - e.at }] : [{ at: e.at, len: Infinity }];
}).filter((x, i, all) => i === 0 || all[i - 1].at + all[i - 1].len < x.at);

ok('sim_60_comes_back_by_itself_after_a_load_that_failed_its_trials', () => {
  // a load (1.6x the GPU time) for half an hour: every trial of 60 fails; then the load ends and 60
  // comes back within one retry wait, without a reload
  const b = desktop({ start: keptTier(Q, 30) });
  const r = play(b, { hz: 60, costs: HD, secs: 2700, spike: [0, 1800, 1.6] });
  const during = trialsOf(r.events).filter((x) => x.at < 1800);
  assert.ok(during.length >= 6, `trials of 60 all through the load (${during.length})`);
  assert.equal(r.target, 60, '60 is back after the load, no reload');
  const back = r.events.find((e) => e.at > 1800 && e.target === 60);
  assert.ok(back.at - 1800 <= BUDGET.retry60MaxS * (1 + BUDGET.retry60Jitter) + BUDGET.upAfterS,
    `back at 60 ${Math.round(back.at - 1800)} s after the load ended`);
  assert.ok(r.fps > 58, `and held (${r.fps} draws a second)`);
});

ok('sim_a_slow_gpu_that_fails_every_trial_costs_one_brief_trial_every_3_to_5_minutes', () => {
  const slow = HD.map((c) => c * 1.6);
  const b = desktop({ start: keptTier(Q, 30) });
  const r = play(b, { hz: 60, costs: slow, secs: 3600 });
  const trials = trialsOf(r.events);
  assert.equal(r.target, 30);
  assert.ok(trials.length >= 12 && trials.length <= 20, `${trials.length} trials of 60 in an hour`);
  for (const x of trials) assert.ok(x.len <= 2.5, `a failed trial is brief (${x.len.toFixed(2)} s at ${Math.round(x.at)})`);
  const gaps = trials.slice(1).map((x, i) => x.at - (trials[i].at + trials[i].len));
  const late = gaps.slice(3);
  for (const g of late) {
    assert.ok(g >= BUDGET.retry60MaxS * (1 - BUDGET.retry60Jitter) - 1 && g <= BUDGET.retry60MaxS * (1 + BUDGET.retry60Jitter) + BUDGET.upAfterS,
      `a wait of ${Math.round(g)} s: 3 to 5 minutes, never doubling past them`);
  }
  assert.ok(new Set(late.map((g) => Math.round(g))).size > 1, `the waits are jittered (${late.map(Math.round).join(', ')})`);
  // seeded: the same seed gives the same trials, another seed others
  const again = play(desktop({ start: keptTier(Q, 30) }), { hz: 60, costs: slow, secs: 3600 });
  assert.deepEqual(trialsOf(again.events).map((x) => x.at.toFixed(3)), trials.map((x) => x.at.toFixed(3)));
  const other = play(desktop({ start: keptTier(Q, 30), seed: 99 }), { hz: 60, costs: slow, secs: 3600 });
  assert.notDeepEqual(trialsOf(other.events).map((x) => x.at.toFixed(3)), trials.map((x) => x.at.toFixed(3)));
  const at60 = trials.reduce((a, x) => a + x.len, 0);
  console.log(`  slow GPU, 1 h: ${trials.length} trials, ${at60.toFixed(1)} s at 60 in all, longest ${Math.max(...trials.map((x) => x.len)).toFixed(2)} s, late waits ${late.map(Math.round).join(' ')} s`);
});

ok('sim_a_clearly_idle_gpu_climbs_back_from_the_quiet_end_in_about_a_minute_and_a_half_without_oscillating', () => {
  // at 60 at the end of the quiet steps (a load spell's depth), the GPU time far under the limit at
  // every step: back to full detail in ~1.5 min (the VJ rungs' trials of 5 s, 3 s a step after them: the
  // window and the 2 s idle spell)
  const tiny = HD.map((c) => c / 10);
  const b = desktop({ start: keptTier(Q, 60) });
  const r = play(b, { hz: 60, costs: tiny, secs: 400 });
  const top = r.events.find((e) => e.step === 0);
  assert.ok(top && top.at <= 100, `full detail after ${top && Math.round(top.at)} s`);
  assert.ok(r.events.every((e, i) => i === 0 || e.step < r.events[i - 1].step), 'every change a step up: no oscillation');
  // a GPU idle at the quiet end but over the limit at the top: the idle steps are quick, then the
  // normal pace, and no more failed trials than the long spell gives
  const steep = HD.map((c, i) => (i <= 4 ? 16 + (4 - i) : c / 10));
  const fails = (events) => events.filter((e, i) => i > 0 && e.step > events[i - 1].step).length;
  const tip = play(desktop({ start: keptTier(Q, 60) }), { hz: 60, costs: steep, secs: 900 });
  // (the long spell alone fails the same 4 trials in 15 min: 60 s, 120 s, 240 s apart)
  assert.ok(fails(tip.events) <= 4, `failed trials ${fails(tip.events)}: the way up shuts after one, longer each time`);
  assert.ok(tip.step === 5 && tip.target === 60, `settles under the costly steps (${tip.step}@${tip.target})`);
  // without a GPU time (Firefox's WebGL2) there is no evidence of idle: the long calm spell
  const blind = desktop({ start: keptTier(Q, 60) });
  const up = run(blind, { rate: 60, seconds: 120, ms: 2 });
  assert.ok(up.length >= 2 && up[1].at - up[0].at >= BUDGET.upAfterS - 0.1, 'no GPU time: a 12 s spell a step');
});

ok('sim_a_fast_gpu_on_a_50_or_24_hz_display_keeps_the_look_and_the_top', () => {
  const strong = HD.map((c) => c / 4);
  for (const hz of [50, 48, 25, 24]) {
    const b = desktop();
    const r = play(b, { hz, costs: strong, secs: 300 });
    assert.equal(r.step, 0, `${hz} Hz: the top step (${r.step})`);
    assert.ok(b.bloom2 && b.grit, `${hz} Hz: the look kept`);
  }
  const fast = desktop();
  const r = play(fast, { hz: 144, costs: strong, secs: 120 });
  assert.equal(r.step, 0, '144 Hz, a strong GPU: the top');
  assert.ok(r.fps > 65, `and the GPU's own pace is drawn (${r.fps})`);
});

ok('sim_a_bottom_that_cost_far_over_60_is_not_tried_again_a_blip_for_nothing', () => {
  const far = HD.map((c) => c * 2.6);
  const b = desktop();
  const r = play(b, { hz: 60, costs: far, secs: 500 });
  const tries = r.events.filter((e) => e.target === 60 && e.at > 30);
  assert.equal(tries.length, 0, `no trial of 60 on a GPU that read ${(12.7 * 2.6).toFixed(0)} ms at the bottom (${tries.length})`);
  assert.equal(r.target, 30);
});

ok('sim_the_30_cap_holds_at_75_120_144_165_hz_and_a_slow_gpu_is_not_walked_down_by_the_rate', () => {
  const slow = HD.map((c) => c * 1.6);
  for (const hz of [60, 75, 120, 144, 165, 50]) {
    const b = desktop();
    const r = play(b, { hz, costs: slow, secs: 400 });
    assert.equal(r.target, 30, `${hz} Hz: 30`);
    assert.ok(r.step <= Q, `${hz} Hz: the least step that holds 30 with room (${r.step})`);
    assert.ok(b.bloom2 && b.grit, `${hz} Hz: the look kept`);
  }
});

ok('at_30_the_chases_steps_that_do_not_raise_the_rate_stop_the_descent_and_go_back', () => {
  // 26 draws a second whatever the step (a display that paces 25): the rate verdict at 30 is
  // not the GPU's, and steps do not raise it
  const descent = (from) => {
    const b = desktop({ start: keptTier(from, 30) });
    let t = 0;
    const seen = [];
    while (t < 12) {
      t += 1 / 26;
      const was = b.step;
      b.sample({ ms: 1, gpuMs: 4, seconds: t, full: true });
      if (b.step !== was) seen.push(b.step);
    }
    return seen;
  };
  const [first, second] = stopsOf(ladderOf(1));
  assert.equal(second, quietOf(1));
  assert.deepEqual(descent(VJ_STEPS + 2), [first, second, VJ_STEPS + 2], 'the descent stops at the end of the quiet steps and goes back to where it began');
  assert.deepEqual(descent(2), [first, second, 2], 'from the VJ rungs too');
});

ok('the_kept_tier_is_keyed_by_the_tier_gpu_and_size_class', () => {
  const tier = keptTier(10, 30, 'webgl2|amd radeonsi', 0.668, 2);
  const same = createBudget({ device: 'webgl2|amd radeonsi', start: tier });
  same.size(3840, 2160, 1);
  assert.deepEqual([same.step, same.target], [10, 30], 'the same GPU and size class starts where it left off');
  assert.equal(same.tier.key, tier.key);
  const small = createBudget({ device: 'webgl2|amd radeonsi', start: tier });
  small.size(1920, 1080, 1);
  assert.deepEqual([small.step, small.target], [0, 60], 'a 4K tier opened at 1080p starts fresh');
  const other = createBudget({ device: 'webgl2|nvidia', start: tier });
  other.size(3840, 2160, 1);
  assert.deepEqual([other.step, other.target], [0, 60], 'another GPU starts fresh');
  const late = createBudget({ device: null, start: tier });
  late.size(3840, 2160, 1);
  assert.equal(late.step, 0, 'before the GPU is known nothing is taken');
  late.device('webgl2|amd radeonsi');
  assert.deepEqual([late.step, late.target], [10, 30], 'the kept tier applies once the device is known');
});

ok('a_resize_maps_the_levels_by_their_meaning_not_by_step_number', () => {
  // the backdrop's steps are shares, the same on every ladder: a step there keeps its levels (and a large frame has given up
  // the two steps of its size that come before them)
  const b = desktop({ start: keptTier(Q, 30) });
  const before = view(b);
  assert.equal(b.back, 0.5);
  b.size(3840, 2160, 1);
  near(b.scale, 0.449, 0.001, 'at the 4K frame\'s base, cut twice');
  assert.deepEqual({ ...view(b), scale: 1, back: 0.5, step: 0 }, { ...before, step: 0 }, '4K: the same levels');
  near(b.back * b.scale, BUDGET.backLeast, 0.001, 'the backdrop at its floor');
  b.size(1920, 1080, 1);
  assert.deepEqual(view(b), before, 'and back');
  assert.equal(b.target, 30, 'the target stays');
  // the glow's second octave and the edge smoothing given up stay given up
  const look = desktop({ start: keptTier(ladderOf(1).findIndex((s) => s.what === 'fxaa') + 1, 30) });
  assert.equal(look.fxaa, false);
  look.size(3840, 2160, 1);
  assert.deepEqual([look.fxaa, look.bloom2], [false, false], 'they stay given up');
  // the frame's last resort stays about as small
  const last = desktop({ start: keptTier(ladderOf(1).findIndex((s) => s.what === 'scale' && s.value < 0.4) + 1, 30) });
  near(last.scale, 0.371, 0.001, 'the frame at 0.37');
  last.size(3840, 2160, 1);
  near(last.scale, 0.368, 0.001, 'the nearest of the 4K frame\'s steps');
  assert.equal(last.rings, 0.4);
  assert.equal(last.hero, 0.35, 'the hero\'s particles given up as before');
});

ok('a_resize_at_the_top_stays_at_the_top_and_a_backdrop_step_keeps_its_share', () => {
  const top = desktop();
  top.size(3840, 2160, 1);
  assert.equal(top.step, 0);
  near(top.scale, 0.668, 0.001, 'the new base');
  const shared = desktop({ start: keptTier(7 + VJ_STEPS, 60) });
  assert.equal(shared.back, 0.82);
  shared.size(3840, 2160, 1);
  assert.deepEqual([shared.step, shared.back, shared.q], [7 + VJ_STEPS + 2, 0.82, 1], 'the same backdrop share on the 4K ladder');
});

ok('a_phones_backdrop_share_stops_at_0_6_and_its_frame_is_not_below_0_75', () => {
  const lad = ladderOf(1, true);
  assert.deepEqual(lad.filter((s) => s.what === 'scale').map((s) => s.value), [0.75], 'the frame\'s last resort 0.75');
  assert.equal(Math.min(...lad.filter((s) => s.what === 'back').map((s) => s.value)), 0.6, 'the backdrop at 0.6 at least');
  const phone = createBudget({ coarse: true });
  phone.size(390, 844, 3);
  phone.forceDrawMs(40);
  run(phone, { rate: 30, seconds: 90, ms: 1 });
  assert.ok(phone.scale >= 0.75, `the phone never draws under 0.75 (${phone.scale})`);
  assert.equal(phone.step, phone.steps);
});

ok('the_backdrop_is_never_drawn_under_0_3_px_and_a_hidpi_frame_gives_its_density_above_1_with_the_backdrop', () => {
  for (const [w, h, d] of [[1920, 1080, 1], [3840, 2160, 1], [1280, 800, 2]]) {
    const b = createBudget();
    b.size(w, h, d);
    for (let step = 0; step <= b.steps; step++) {
      b.hold(step, 30);
      // (a frame of 1.0 or more keeps its own floor: the backdrop's share of 0.5 there)
      if (b.scale < 1) {
        assert.ok(b.back * b.scale >= BUDGET.backLeast - 1e-9,
          `${w}x${h}@${d} step ${step}: backdrop ${b.back} x frame ${b.scale}`);
      }
    }
  }
  const lad = ladderOf(1.75);
  const dense = lad.filter((s) => s.what === 'scale' && s.value >= 1);
  assert.deepEqual(dense.map((s) => Number(s.value.toFixed(2))), [1.43, 1.18, 1], 'a 2x screen: 1.75 to 1.0 by 0.82');
  assert.ok(dense.every((s) => groupOfStep(s) === 'backdrop'), 'with the backdrop\'s steps');
  const firstOf = (pred) => lad.findIndex(pred);
  assert.ok(firstOf((s) => s.what === 'scale' && s.value === 1) < firstOf((s) => s.what === 'q'), 'before the particles, the effects and the hero');
  assert.ok(lad.filter((s) => s.what === 'scale' && s.value < 1).every((s) => groupOfStep(s) === 'hero'), 'under 1.0 the frame is the last resort');
});

ok('the_samples_make_no_per_frame_arrays', () => {
  const b = desktop();
  run(b, { rate: 60, seconds: 20, ms: 2, gpuMs: 8 });
  const counts = { sort: 0, map: 0, filter: 0, slice: 0 };
  const real = {};
  for (const k of Object.keys(counts)) {
    real[k] = Array.prototype[k];
    Array.prototype[k] = function counted(...args) { counts[k]++; return real[k].apply(this, args); };
  }
  const stringify = JSON.stringify;
  let strings = 0;
  JSON.stringify = (...args) => { strings++; return stringify(...args); };
  try {
    for (let i = 0; i < 600; i++) {
      b.sample({ ms: 2, gpuMs: 8, seconds: 20 + i / 60, full: true });
      void [b.grit, b.bloom2, b.q, b.rings, b.scale, b.back, b.sky, b.hero, b.capped, b.target, b.step];
    }
  } finally {
    for (const k of Object.keys(counts)) Array.prototype[k] = real[k];
    JSON.stringify = stringify;
  }
  assert.deepEqual(counts, { sort: 0, map: 0, filter: 0, slice: 0 }, 'ten seconds of steady draws');
  assert.equal(strings, 0);
});

ok('a_held_step_is_told_apart_from_auto', () => {
  const b = desktop();
  b.hold(3, 60);
  assert.equal(b.held, true);
  b.setDetail('high');
  assert.equal(b.held, false);
});

/** Draws whose rate is `rateAt(t, b)` a second, from `from` for `seconds`; the steps and targets the
 * budget went through, and the deepest step. */
function playRate(b, {
  rateAt, seconds, from = 0, ms = 2, gpuMs = null, drew = undefined,
}) {
  const out = [];
  let deepest = b.step;
  for (let t = from; t < from + seconds;) {
    t += 1 / rateAt(t, b);
    const was = `${b.step}/${b.target}`;
    b.sample({
      ms, gpuMs, seconds: t, full: true, drew,
    });
    if (`${b.step}/${b.target}` !== was) out.push({ at: t, step: b.step, target: b.target });
    deepest = Math.max(deepest, b.step);
  }
  return { changes: out, deepest };
}

/** A budget at 30 from a kept tier, at step `step`, GPU `gpu`. */
const keptAt30 = (step, gpu = 'gpu') => {
  const b = createBudget({ start: { v: BUDGET.version, key: tierKey(gpu, 1), step, fps: 30 }, device: gpu });
  b.size(1920, 1080, 1);
  return b;
};

ok('a_rate_that_hovers_at_the_30_floor_does_not_walk_the_ladder_down_a_chase_at_a_time', () => {
  // a starved page (other work on the CPU): 24 a second with a burst to 34 every 3 s, so the draws of
  // the last second cross the 30 floor (27.6) now and then; the GPU time is cheap
  const b = keptAt30(0);
  const { changes, deepest } = playRate(b, { rateAt: (t) => (t % 3 < 0.6 ? 34 : 24), seconds: 120, gpuMs: 8 });
  assert.ok(deepest <= quietOf(1), `the chase spends the quiet steps, no more (deepest ${deepest} of ${b.steps})`);
  assert.equal(b.step, 0, 'and goes back where it began: the steps did not raise the rate');
  assert.ok(changes.every((c) => c.step < b.steps - 6), 'the frame\'s resolution is never touched');
});

ok('steps_a_chase_found_useless_and_vj_rungs_given_up_on_the_rate_are_not_shut_for_minutes', () => {
  // a 10 s starved spell at 60: only quiet steps go, and once the draws are free again they come back in
  // seconds, not after `retryStepS`
  const b = desktop();
  playRate(b, { rateAt: () => 60, seconds: 20, gpuMs: 4 });
  const dip = playRate(b, { rateAt: (t) => (t < 30 ? 26 : 60), seconds: 10, from: 20, gpuMs: 4 });
  assert.ok(dip.deepest >= 3 && dip.deepest <= quietOf(1), `the dip took quiet steps only (${dip.deepest})`);
  playRate(b, {
    rateAt: () => 60, seconds: 30, from: 30, gpuMs: 4, drew: DREW_ALL,
  });
  assert.deepEqual([b.step, b.target], [0, 60], 'back at the top within half a minute');
  // a chase of 60 whose steps did not raise the rate: those steps are not what held it down, and
  // the climb from the 60 retry's step (no GPU time: the end of the quiet steps) does not stall
  // at them
  const c = desktop();
  const quiet = quietOf(1);
  const starved = playRate(c, { rateAt: (t, x) => (t < 40 ? 40 : x.capped ? 30 : 60), seconds: 500, ms: 2 });
  const gaveUp = starved.changes.find((x) => x.target === 30);
  const retry = starved.changes.find((x) => x.target === 60 && x.at > gaveUp.at);
  assert.ok(retry && retry.step === quiet, '60 is tried again at the end of the quiet steps');
  const climb = starved.changes.filter((x) => x.at > retry.at);
  for (let i = 1; i < climb.length; i++) {
    assert.ok(climb[i].at - climb[i - 1].at < BUDGET.upAfterS + 3, `a calm spell a step, no stall (${climb[i - 1].step} at ${climb[i - 1].at.toFixed(1)} -> ${climb[i].step} at ${climb[i].at.toFixed(1)})`);
  }
  assert.deepEqual([c.step, c.target], [0, 60]);
});

ok('60_is_not_tried_while_the_draws_do_not_hold_30_and_is_tried_where_the_gpu_says_it_is_cheap', () => {
  // the draws of the last second hover at the 30 floor in spells shorter than a verdict: no step
  // down, and no trial of 60 either (it would fail for nothing)
  const b = keptAt30(0);
  const hover = playRate(b, { rateAt: (t) => (t % 1.6 < 0.8 ? 30 : 25), seconds: 200, gpuMs: 5 });
  assert.equal(hover.changes.filter((c) => c.target === 60).length, 0, 'no trial of 60 while 30 is not held');
  const free = playRate(b, {
    rateAt: (t, x) => (x.capped ? 30 : 60), seconds: 200, from: 200, gpuMs: 5,
  });
  assert.deepEqual([b.target, b.step], [60, 0], 'once the draws are free, 60 comes back');
  // the retry of 60 at a step whose GPU time is cheap at 60 too is tried there, the picture whole
  assert.equal(free.changes.find((c) => c.target === 60)?.step, 0, 'tried at the top, not at the end of the quiet steps');
  const costly = keptAt30(0);
  const at = playRate(costly, {
    rateAt: (t, x) => (x.capped ? 30 : 60), seconds: 60, gpuMs: 12,
  }).changes.find((c) => c.target === 60);
  assert.equal(at?.step, quietOf(1), 'a GPU time over the calm share of 60\'s limit: at the end of the quiet steps');
});

ok('a_page_starved_below_30_sheds_the_vj_rungs_for_nothing_less_and_less_often', () => {
  // 25 draws a second whatever the step (the display or the CPU, not the GPU): each chase of 30 spends the
  // quiet steps, finds nothing and goes back; it is looked at once more after `lookAgainS`, then the rate rule rests
  // 300 s, 600, 1200
  const b = keptAt30(0);
  const { changes } = playRate(b, { rateAt: () => 25, seconds: 2700, gpuMs: 5 });
  const chases = changes.filter((c, i) => c.step > 0 && (i === 0 || changes[i - 1].step === 0)).map((c) => Math.round(c.at));
  assert.ok(chases.length <= 5, `chases at ${chases.join(', ')} s`);
  assert.ok(chases[2] - chases[1] >= BUDGET.retryStepS, 'two chases that agree: a long rest');
  assert.ok(chases[3] - chases[2] >= 2 * BUDGET.retryStepS, 'the next rest is twice as long');
  assert.equal(b.step, 0, 'and between them the picture is whole');
});

ok('a_page_that_holds_30_but_not_60_tries_60_every_few_minutes_and_each_trial_is_judged_by_the_rate', () => {
  // the user's numbers: the draws hover at the 30 floor capped (27.5 +- 1.5 a second, so 30 holds in spells)
  // and reach 34 uncapped,
  // the GPU time 8.3 ms (cheap at 60): the retries never stop, but each fails on the rate in a few seconds,
  // never held on the GPU time alone, also while the rate rule rests
  const b = keptAt30(0);
  let at60 = 0;
  let longest = 0;
  let since = null;
  let trials = 0;
  for (let t = 0; t < 1800;) {
    t += 1 / (b.capped ? 27.5 + 1.5 * Math.sin(t / 3) : 34);
    b.sample({ ms: 3, gpuMs: 8.3, seconds: t, full: true });
    if (b.target === 60) {
      if (since === null) { since = t; trials++; }
    } else if (since !== null) {
      at60 += t - since;
      longest = Math.max(longest, t - since);
      since = null;
    }
  }
  console.log(`  hovering page, 30 min: ${trials} trials of 60, ${at60.toFixed(1)} s at 60, longest ${longest.toFixed(2)} s`);
  assert.ok(trials >= 5, `60 is tried again and again (${trials} trials)`);
  assert.ok(longest <= 3, `a trial of 60 lasts ${longest.toFixed(2)} s at most`);
  assert.ok(at60 <= 60, `${at60.toFixed(1)} s at 60 in 30 minutes (${trials} trials)`);
});

ok('a_resting_rate_rule_does_not_let_a_trial_of_60_pass_on_the_gpu_time_alone', () => {
  // the user's numbers: capped 26 a second, swinging 1.5 either side every 31 s, uncapped 34, GPU 8.3 ms, CPU 3 ms, 30 minutes: the
  // screen cannot show 60; the time spent at 60 stays the first try's, not the rest's
  const b = desktop();
  let at60 = 0;
  let prev = 0;
  for (let t = 0; t < 1800;) {
    const r = b.capped ? 26 + 1.5 * Math.sin(t / 5) : 34;
    t += 1 / r;
    b.sample({ ms: 3, gpuMs: 8.3, seconds: t, full: true });
    if (b.target === 60) at60 += t - prev;
    prev = t;
  }
  assert.ok(at60 < 120, `time at 60 ${at60.toFixed(0)} s`);
});

ok('a_rate_that_rises_above_the_floor_for_three_seconds_a_cycle_does_not_walk_the_ladder_down', () => {
  const b = keptAt30(0);
  const { deepest } = playRate(b, { rateAt: (t) => 26 + 2 * Math.sin(t / 2), seconds: 1800, gpuMs: 8 });
  assert.ok(deepest <= quietOf(1), `deepest step ${deepest}`);
});

ok('a_slow_hover_at_the_60_floor_does_not_walk_down_from_60_every_two_minutes', () => {
  // capped 29.8 a second, uncapped 50 +- 8 on a ~2 min swing, GPU 8.3 ms, one hour: the 30 s hold
  // of 60 counts only while the rate holds, so the steps a chase sheds do not restart the wait; a
  // walk is an episode at 60 that went at least 5 steps down
  const b = keptAt30(0);
  const walks = [];
  let t = 0;
  let from = null;
  let deepest = 0;
  while (t < 3600) {
    const r = b.capped ? 29.8 : 50 + 8 * Math.sin(t / 20);
    t += 1 / r;
    b.sample({ ms: 3, gpuMs: 8.3, seconds: t, full: true });
    if (b.target === 60) {
      from ??= t;
      deepest = Math.max(deepest, b.step);
    } else if (from !== null) {
      if (deepest >= 5) walks.push(from);
      from = null;
      deepest = 0;
    }
  }
  console.log(`  slow hover at 60, 1 h: ${walks.length} walks at ${walks.map((x) => x.toFixed(0)).join(' ')} s`);
  for (let i = 1; i < walks.length; i++) assert.ok(walks[i] - walks[i - 1] >= 150, `walks at ${walks[i - 1].toFixed(0)} and ${walks[i].toFixed(0)} s are ${(walks[i] - walks[i - 1]).toFixed(0)} s apart`);
  assert.ok(walks.length <= 4, `${walks.length} walks from 60 in an hour`);
});

// ---- a slow processor: the draws take what the processor needs, and the GPU is idle

/** The first of the whole frame's steps on the 1080p ladder. */
const FIRST_FRAME = ladderOf(1).findIndex((s) => s.what === 'scale');

/** Plays `secs` seconds (from `from`) of draws of `cpu(t, step)` ms of the processor's and `gpu(t, step)` ms of the GPU's
 * (`timer` false: no GPU time is read; `every`: it is read every so many draws and known for 2 s; `waits`: the draw
 * itself waits for the GPU), paced by the longest of the two and `late(t)` ms on a 60 Hz display. Returns the changes, the deepest step and the seconds under the whole frame's size. */
function busy(b, {
  secs, from = 0, cpu, gpu = () => 4, timer = true, every = 1, waits = false, late = () => 0,
}) {
  const changes = [];
  let deepest = b.step;
  let small = 0;
  let draws = 0;
  let readAt = -Infinity;
  let read = null;
  for (let t = from; t < from + secs;) {
    const g = gpu(t, b.step);
    const ms = waits ? Math.max(cpu(t, b.step), g) : cpu(t, b.step);
    const frame = Math.max(b.capped ? 2 : 1, Math.ceil(Math.max(ms, g, late(t)) / (1000 / 60) - 1e-9)) / 60;
    t += frame;
    if (++draws % every === 0) { readAt = t; read = g; }
    const was = `${b.step}/${b.target}`;
    b.sample({ ms, gpuMs: timer && t - readAt <= 2 ? read : null, gpuAt: readAt, seconds: t, full: true });
    if (`${b.step}/${b.target}` !== was) changes.push({ at: t, step: b.step, target: b.target });
    deepest = Math.max(deepest, b.step);
    if (b.scale < 1) small += frame;
  }
  return { changes, deepest, small };
}
/** The steps of a slow GPU (`where_the_gpu_is_slow_...`), as the GPU's and the rate's verdicts give them. */
const SLOW_GPU = {
  'timer 1.6': "1.1:2 2.1:4 3.1:6 4.1:8 5.1:10 6.1:12 7.1:14 8.1:15 9.1:16 10.1:17 11.1:18 12.1:19 13.1:20 20.1:20' 76.4:20 77.4:20'",
  'timer 4': "1.3:2 2.4:4 3.4:6 4.4:8 5.5:10 6.5:12 7.5:14 8.5:16 9.5:18 10.5:20 11.5:20' 12.5:21' 13.6:22' 14.6:23' 15.6:24' 20.6:25' 25.6:26' 30.6:27' 35.6:28' 40.6:29' 45.6:30' 50.6:31'",
  'timer, the draw waits, 4': "1.3:2 2.4:4 3.4:6 4.4:8 5.5:10 6.5:12 7.5:14 8.5:16 9.5:18 10.5:20 11.5:20' 12.5:21' 13.6:22' 14.6:23' 15.6:24' 20.6:25' 25.6:26' 30.6:27' 35.6:28' 40.6:29' 45.6:30' 50.6:31'",
  'no timer, the draw waits, 1.6': "1.1:2 2.1:4 3.1:6 4.1:8 5.1:10 6.1:12 7.1:14 8.1:15 9.1:16 10.1:17 11.1:18 12.1:19 13.1:20 20.1:20' 76.4:20 77.4:20'",
  'no timer, the draw waits, 4': "1.3:2 2.4:4 3.4:6 4.4:8 5.5:10 6.5:12 7.5:14 8.5:16 9.5:18 10.5:20 11.5:20' 12.5:21' 13.6:22' 14.6:23' 15.6:24' 20.6:25' 25.6:26' 30.6:27' 35.6:28' 40.6:29' 45.6:30' 50.6:31'",
  'no timer, the rate alone, 2.6': "2.5:10 4.5:20 9.2:28' 14.2:24' 17.2:23' 19.7:21' 22.7:17' 24.7:21'",
  'a phone, timer 2.6': "1.1:10' 2.1:11' 3.0:12' 4.0:13' 5.0:14' 6.1:15' 7.1:16' 8.1:17' 9.1:18' 10.1:19' 11.1:20' 12.1:21' 13.1:22' 14.1:23'",
  'a phone, no timer, the draw waits, 4': "1.1:11' 2.1:13' 3.1:15' 4.2:16' 5.2:17' 6.2:18' 7.2:19' 8.2:20' 9.2:21' 10.2:22' 11.2:23' 12.2:24' 13.2:25'",
  'a phone, no timer, the rate alone, 2.6': "2.1:16' 7.1:12' 9.1:16' 12.1:15' 15.2:13' 17.2:15'",
};
/** 40 to 60 ms a draw. */
const LOADED = (t) => 50 + 10 * Math.sin(t * 7);
/** The changes of `r` as `second:step`, a `'` where the target is 30. */
const told = (r) => r.changes.map((c) => `${c.at.toFixed(1)}:${c.step}${c.target === 30 ? "'" : ''}`).join(' ');

/** What the steps past the backdrop's leave as it is at the end of the backdrop's: the particles, the bloom, the
 * effects, the edge smoothing, the hero and the whole frame. */
const whole = (b) => [b.q, b.post, b.bloom2, b.grit, b.hero, b.scale];
const WHOLE = [1, 1, true, true, 1, 1];

ok('a_slow_processor_beside_an_idle_gpu_stops_at_the_end_of_the_backdrops_steps', () => {
  const b = desktop();
  const r = busy(b, { secs: 600, cpu: LOADED });
  assert.equal(r.deepest, Q, `no step past the backdrop's (deepest ${r.deepest} of ${b.steps})`);
  assert.deepEqual([b.step, b.target, ...whole(b)], [Q, 30, ...WHOLE], 'the particles, the effects, the hero and the whole frame as they were, at 30');
  assert.ok(r.changes.at(-1).at < 40, `settled after ${r.changes.at(-1).at.toFixed(0)} s, then still`);
  // the draw gets quicker with the backdrop's steps, still over the limit at their end
  const real = desktop();
  const q = busy(real, { secs: 600, cpu: (t, step) => LOADED(t) * 1.6 * (1 - 0.4 * Math.min(1, step / Q)) });
  assert.deepEqual([real.step, real.target, q.deepest], [Q, 30, Q], told(q));
  // over 60's limit and not 30's: 30 near the top, and 60 is still tried now and then
  const mild = desktop();
  const m = busy(mild, { secs: 1200, cpu: (t) => 20 + 2 * Math.sin(t * 7) });
  assert.ok(m.deepest <= Q, `deepest ${m.deepest}`);
  assert.ok(m.changes.some((c) => c.target === 60 && c.at > 60), '60 is still tried now and then');
  assert.equal(mild.target, 30);
  // a phone, on its own ladder: at 30 from the start
  const phone = createBudget({ coarse: true });
  phone.size(390, 844, 3);
  const p = busy(phone, { secs: 300, cpu: LOADED });
  const last = ladderOf(1, true).findLastIndex((s) => ['back', 'rings'].includes(s.what)) + 1;
  assert.deepEqual([phone.step, p.deepest, ...whole(phone)], [last, last, ...WHOLE], 'the end of its backdrop steps');
});

ok('late_frames_beside_a_draw_that_dips_under_the_limit_stop_at_the_end_of_the_backdrops_steps_too', () => {
  // the draw's own time swings about 30's limit and the frames come late all along: the browser's other processes
  // wait for the same processor, and the GPU needs 12 ms
  const b = desktop();
  const r = busy(b, { secs: 600, cpu: (t) => (t % 9 < 4 ? 45 : 20), late: () => 50, gpu: () => 12 });
  assert.equal(r.deepest, Q, told(r));
  assert.deepEqual([b.target, ...whole(b)], [30, ...WHOLE]);
  // a GPU near its limit with the compositor's share on top is slow, though its own time holds: as many steps as it needs
  const near = desktop({ start: keptTier(Q, 30) });
  const g = busy(near, { secs: 60, cpu: () => 5, late: () => 40, gpu: () => 22 });
  assert.ok(g.deepest > Q, `the draws a second are the verdict (deepest ${g.deepest})`);
});

ok('steps_past_the_backdrops_come_back_while_the_processor_is_slow_and_the_backdrops_do_not', () => {
  const b = desktop({ start: keptTier(ladderOf(1).length, 30) });
  assert.equal(b.scale, BUDGET.scaleLast);
  const r = busy(b, { secs: 600, cpu: LOADED });
  assert.deepEqual([b.step, ...whole(b)], [Q, ...WHOLE], told(r));
  assert.ok(r.changes.every((c, i) => i === 0 || c.step < r.changes[i - 1].step), 'every change a step up');
  assert.ok(r.changes.at(-1).at < 150, `the whole frame and the effects back after ${r.changes.at(-1).at.toFixed(0)} s, then still`);
  // a GPU that is slow at the top as well: the steps it needs stay
  const both = desktop();
  busy(both, { secs: 300, cpu: LOADED, gpu: (t, step) => HD[step] * 1.6 });
  assert.equal(both.scale, 1);
  assert.ok(HD[both.step] * 1.6 <= BUDGET.limit30Ms, `the GPU's own time holds 30 (${both.step})`);
});

ok('a_step_up_on_the_gpus_time_that_costs_the_draws_their_pace_is_undone_and_waits_longer_each_time', () => {
  // the whole frame's first step costs the processor half its pace: 50 ms a draw with it, 100 without
  const dear = (t, step) => LOADED(t) * (step > FIRST_FRAME ? 1 : 2);
  const b = desktop({ start: keptTier(ladderOf(1).length, 30) });
  const r = busy(b, { secs: 1800, cpu: dear });
  assert.equal(b.step, FIRST_FRAME + 1, told(r));
  const tries = r.changes.filter((c) => c.step === FIRST_FRAME).map((c) => c.at);
  const rests = tries.slice(1).map((x, i) => x - tries[i]);
  assert.ok(tries.length >= 3 && tries.length <= 8, `${tries.length} tries in half an hour`);
  assert.ok(rests[0] > BUDGET.heldS && rests.every((x, i) => i === 0 || x >= rests[i - 1] - 1), `rests of ${rests.map((x) => x.toFixed(0)).join(', ')} s`);
  // the same with the load on and off: it settles
  for (const [on, off] of [[20, 20], [6, 6], [40, 15]]) {
    const c = desktop({ start: keptTier(ladderOf(1).length, 30) });
    const x = busy(c, { secs: 2400, cpu: (t, step) => (t % (on + off) < on ? dear(t, step) : 4) });
    const late = x.changes.filter((k) => k.at > 1800);
    assert.ok(late.length <= 40, `${on} s on, ${off} s off: ${late.length} changes in the last ten minutes`);
    assert.ok(!late.some((k) => k.step > Q), `${on} s on, ${off} s off: only the quiet steps move at the end`);
  }
});

ok('a_load_that_comes_and_goes_settles_and_a_short_one_does_not_give_60_up', () => {
  for (const [on, off] of [[20, 20], [6, 6], [5, 15], [90, 90]]) {
    const b = desktop();
    const r = busy(b, { secs: 1200, cpu: (t) => (t % (on + off) < on ? LOADED(t) : 4) });
    assert.ok(r.deepest <= Q, `${on} s on, ${off} s off: the backdrop's steps at most (deepest ${r.deepest})`);
    const late = r.changes.filter((c) => c.at > 600).length;
    assert.ok(late <= (on === 90 ? 90 : 40), `${on} s on, ${off} s off: ${late} changes in the last ten minutes`);
  }
  const b = desktop();
  const r = busy(b, { secs: 60, cpu: (t) => (t > 20 && t < 25 ? 50 : 4) });
  assert.equal(b.target, 60, 'five slow seconds: 60 stays');
  assert.ok(r.deepest < Q, `deepest ${r.deepest}`);
});

ok('a_page_too_slow_for_a_gpu_time_every_second_still_knows_the_gpu_is_idle', () => {
  // two draws a second, the GPU's time read every eighth: seconds pass without one
  const b = desktop();
  const r = busy(b, { secs: 300, cpu: (t) => (t < 20 ? LOADED(t) : 500 + 60 * Math.sin(t)), every: 8 });
  assert.ok(r.deepest <= Q, `no step past the backdrop's (deepest ${r.deepest})`);
  assert.deepEqual([b.step, b.target], [Q, 30]);
});

/** Six seconds of a page on a computer full of other work, as read on a Radeon under WebGL2: the seconds since the draw before,
 * the draw's ms and the GPU's. The draw that came after 1.2 s has a reading of 35.6 ms, and the one there 1.7 s before 40.6. */
const STRAY = [
  [0.4, 208, 12.4], [0.1, 104, 15], [0.5, 205, 11.7], [0.3, 113, 14.4], [0.2, 174, 14.9], [0.4, 115, 40.6], [0.1, 33, 13.7], [0.4, 90, 14],
  [1.2, 260, 35.6], [0.1, 67, 15.6], [0.4, 345, 11.3], [0.1, 41, 13.5], [0.3, 114, 13.3], [0.1, 61, 12.3], [0.1, 65, 13], [0.2, 146, 14.4],
];

ok('one_gpu_reading_alone_over_the_limit_does_not_make_the_gpu_slow', () => {
  const b = desktop({ start: keptTier(Q, 30) });
  const was = [];
  let t = 0;
  const draw = ([dt, ms, gpuMs]) => {
    t += dt;
    b.sample({ ms, gpuMs, gpuAt: t, seconds: t, full: true });
    if (b.step !== (was.at(-1)?.[1] ?? Q)) was.push([Math.round(t), b.step]);
  };
  // an hour with those seconds in every 105 s
  while (t < 3600) {
    for (let i = 0; i < 700; i++) draw([0.143, 60 + 25 * Math.sin(i), 13 + 1.5 * Math.sin(i * 1.7)]);
    STRAY.forEach(draw);
  }
  assert.deepEqual([b.step, b.target, ...whole(b)], [Q, 30, ...WHOLE], `the steps: ${was.slice(0, 12).join(' ')}`);
  assert.deepEqual(was, []);
  // a reading that stands for many draws is still one; the next one says it too: the GPU is slow
  const c = desktop({ start: keptTier(Q, 30) });
  const at = (from, to, gpuMs, gpuAt) => { for (let i = from * 30; i < to * 30; i++) c.sample({ ms: 5, gpuMs, gpuAt, seconds: i / 30, full: true }); };
  at(0, 2, 13, 0);
  at(2, 4, 40, 2);
  assert.equal(c.step, Q, 'one reading of 40 ms for two seconds');
  at(4, 4.1, 40, 4);
  assert.ok(c.step > Q, 'and a second one after it');
});

ok('later_steps_that_a_chase_of_30_took_come_back_once_the_draw_itself_is_what_is_slow', () => {
  // the frames come late beside a quick draw and a GPU not far from its limit (a chase of 30 begins), then the GPU
  // is idle and the draw is what is slow: no step more, and those taken come back when their wait is over
  const b = keptAt30(Q);
  const r = busy(b, { secs: 600, cpu: (t) => (t < 7 ? 8 : 45), late: (t) => (t < 7 ? 60 : 0), gpu: (t) => (t < 7 ? 22 : 4) });
  assert.ok(r.deepest > Q, `the chase took steps past the backdrop's (deepest ${r.deepest})`);
  assert.ok(r.changes.every((c) => c.at < 7 || c.step < r.deepest), `none after it: ${told(r)}`);
  const back = r.changes.find((c) => c.step === Q);
  assert.ok(b.step === Q && back.at < BUDGET.retryStepS + 60, told(r));
});

ok('spells_of_late_frames_beside_an_idle_gpu_never_reach_the_whole_frame', () => {
  // the draw itself is quick (8 ms) and the GPU idle, the frames come late for 8 s of 28: each spell is over before
  // the chase of 30 has judged its steps, so the chase goes on in the next one
  const b = keptAt30(0);
  const { deepest, changes } = playRate(b, { rateAt: (t, x) => (t % 28 < 8 ? 20 : x.capped ? 30 : 60), seconds: 3600, ms: 8, gpuMs: 4 });
  assert.ok(deepest <= Q, `the backdrop's steps at most (deepest ${deepest}, the whole frame's first is ${FIRST_FRAME + 1})`);
  assert.ok(changes.length > 0);
});

// ---- other work on the same graphics card, or on the same processors

/** The value at `x` on the line through `points` (`[x, y]`, in order). */
const along = (points, x) => {
  const i = Math.max(1, points.findIndex(([at], k) => k > 0 && x <= at));
  const [[a, u], [b, v]] = [points[i - 1], points[i]];
  return u + ((v - u) * (x - a)) / (b - a);
};
/** GPU ms a frame at every step of the 1080p ladder, as read on a Radeon in a drawn place (37 at the top, 22 at the end of the quiet
 * steps, 17 with all but the frame's size given up), and a place of two fifths of it, which holds 60 at the top. */
const HEAVY = Array.from({ length: ladderOf(1).length + 1 }, (_, i) => along([[0, 37], [2, 37], [10, 29], [20, 22], [29, 17], [31, 11], [32, 9.4], [35, 6]], i));
const LIGHT = HEAVY.map((c) => c * 0.4);
/** What the card does for the others between two frames of `own` ms, ms: another page held at the full picture there, as read. */
const NEIGHBOUR = (own) => along([[0, 38], [17, 35], [22, 45], [40, 49]], own);

/** Plays `secs` seconds from `from` of a page of `own[step]` ms on a card whose others take `others(t, own)` ms between two of its frames,
 * no frame sooner than `late(t)` ms (the processors), and `draw(t)` ms in the draw's own script; `timer`: whether the browser tells the GPU's own time (or what it tells). A step shows in the
 * draws a third of a second after it. Returns the changes and `rate(a, b)`, the draws a second between two moments. */
function beside(b, {
  secs, from = 0, own, others = () => 0, late = () => 0, draw = () => 5, timer = false, noise = 0.08,
}) {
  let rnd = 12345;
  const r = () => { rnd = (rnd * 1103515245 + 12345) % 2147483648; return 1 + noise * (2 * (rnd / 2147483648) - 1); };
  const changes = [];
  const at = [];
  let drawn = b.step;
  let moved = -1;
  for (let t = from; t < from + secs;) {
    if (t - moved >= 0.3) drawn = b.step;
    const c = own[drawn];
    const ms = Math.max(b.capped ? 1000 / 30 : 1000 / 60, (c + others(t, c)) * r(), late(t) * r(), draw(t));
    t += ms / 1000;
    at.push(t);
    const was = `${b.step}/${b.target}`;
    b.sample({ ms: draw(t), gpuMs: typeof timer === 'function' ? timer(c) : timer ? c : null, seconds: t, full: true });
    if (`${b.step}/${b.target}` !== was) {
      changes.push({ at: t, step: b.step, target: b.target });
      moved = t;
    }
  }
  return { changes, rate: (a, z) => at.filter((x) => x >= a && x < z).length / (z - a) };
}
const TIMERS = [[false, 'no GPU time'], [true, 'a GPU time']];

ok('beside_another_page_on_the_card_what_raises_the_draws_is_given_up_in_seconds_and_kept_and_the_rest_is_not', () => {
  for (const [timer, name] of TIMERS) {
    const b = desktop();
    const r = beside(b, { secs: 120, own: HEAVY, others: (t, own) => NEIGHBOUR(own), timer });
    assert.equal(b.target, 30, name);
    assert.deepEqual([b.step, b.scale], [FIRST_FRAME, 1], `${name}: all but the frame's own size, which gives nothing here (${told(r)})`);
    assert.ok(r.changes.at(-1).at < 16, `${name}: settled after ${r.changes.at(-1).at.toFixed(1)} s, then still (${told(r)})`);
    assert.ok(r.rate(100, 120) > 1.5 * r.rate(0.5, 2), `${name}: ${r.rate(0.5, 2).toFixed(1)} -> ${r.rate(100, 120).toFixed(1)} draws a second`);
    assert.ok(r.changes.every((c, i) => i === 0 || c.step >= r.changes[i - 1].step || i === r.changes.length - 1), `${name}: straight down (${told(r)})`);
  }
});

/** What each step costs a card of whose `ms` a frame the backdrop is `share`: all its steps together raise the draws by a few hundredths, the
 * frame's own size by far. */
const sized = (ms, share) => Array.from({ length: ladderOf(1).length + 1 }, (_, i) => {
  const small = ladderOf(1).slice(0, i).filter((s) => s.what === 'scale').at(-1)?.value ?? 1;
  return 4 + ms * (1 - share * Math.min(1, i / Q)) * small ** 2;
});

ok('where_the_details_give_little_the_frames_own_size_is_tried_before_a_slow_page_rests_whole', () => {
  // (a screen without the size steps of a large frame, and a browser that tells no GPU time)
  for (const [ms, share, by] of [[90, 0.06, 30], [60, 0, 30], [200, 0.08, 40], [1400, 0.05, 75]]) {
    const b = desktop();
    const own = sized(ms, share);
    const r = beside(b, { secs: 120, own });
    const name = `${ms} ms a frame, ${share * 100} % of them the backdrop's (${told(r)})`;
    assert.ok(b.scale < 1, `${name}: the frame is smaller`);
    const least = own.findIndex((c) => c <= 1000 / rateFloors(60).f30);
    const there = r.changes.find((c) => c.step >= (least < 0 ? own.length - 1 : least));
    assert.ok(there && there.at < by, `${name}: at the size that holds 30, or the least, within ${by} s`);
    if (least >= 0) assert.ok(r.rate(100, 120) > 0.95 * rateFloors(60).f30, `${name}: ${r.rate(100, 120).toFixed(1)} draws a second`);
    assert.ok(r.changes.every((c, i) => i === 0 || c.at > 90 || c.step > r.changes[i - 1].step || c.step > Q), `${name}: never whole again on the way`);
  }
});

ok('a_size_that_helps_stays_where_the_last_of_it_gives_little', () => {
  // the page's own script is a good part of a frame: the last stop of the size raises the draws by less than it must, the ones before it by enough
  const b = desktop();
  const own = sized(250, 0.05).map((c) => c + 180);
  const r = beside(b, { secs: 120, own });
  const last = stopsOf(ladderOf(1)).at(-2);
  assert.ok(own[last] / own[ladderOf(1).length] < BUDGET.chaseGainLook && own[0] / own[last] > 1.8, 'as said');
  assert.ok(b.step >= last && r.changes.every((c) => c.step > 0), `smaller, and never whole again on the way (${told(r)})`);
});

ok('a_size_that_held_30_is_not_taken_for_chance_when_others_take_the_processors_for_a_while', () => {
  // a page that holds 30 with a smaller frame, and other work that comes for 40 s every five minutes, or for 5 s every minute
  for (const [every, long] of [[300, 40], [60, 5]]) {
    const b = desktop();
    const r = beside(b, { secs: 1440, own: sized(60, 0.05), late: (t) => (t % every > every - long ? 60 : 0) });
    const whole = r.changes.reduce((sum, c, i) => sum + (c.at > 30 && c.step <= Q ? (r.changes[i + 1]?.at ?? 1440) - c.at : 0), 0);
    assert.ok(whole < 60, `${long} s every ${every} s: ${whole.toFixed(0)} s of 1440 at the full size again (${told(r)})`);
  }
});

ok('a_wait_while_a_program_is_built_does_not_leave_a_slow_page_at_its_full_size', () => {
  // one long wait in the first half minute spoils the reading it falls into: the size is looked at a second time soon, not in five minutes
  const own = sized(200, 0.08);
  const whole = [];
  for (const wait of [3000, 6000, 12000]) {
    for (let at = 1; at <= 28; at += 0.5) {
      const b = desktop();
      let left = 1;
      beside(b, { secs: 120, own, late: (t) => (t >= at && left-- > 0 ? wait : 0) });
      if (b.scale === 1) whole.push(`${wait / 1000} s at ${at}`);
    }
  }
  assert.deepEqual(whole, [], 'still whole after two minutes');
});

ok('a_frames_size_that_gave_nothing_comes_back_whatever_a_draw_takes_and_is_not_tried_where_30_holds', () => {
  // (a draw's own script that leaves 30 no room: no step's reading says that it would hold it)
  for (const ms of [5, 22, 24, 26.5]) {
    const b = desktop();
    const r = beside(b, { secs: 600, own: LIGHT, late: () => 60, draw: () => ms });
    const small = r.changes.reduce((sum, c, i) => sum + (c.step > Q ? (r.changes[i + 1]?.at ?? 600) - c.at : 0), 0);
    assert.ok(b.scale === 1 && small < 15, `a draw of ${ms} ms: ${small.toFixed(0)} s of 600 with a smaller frame (${told(r)})`);
  }
  // the others let go for just the two seconds in which the size is tried: its next stop says that it was them
  const once = desktop();
  const o = beside(once, { secs: 60, own: LIGHT, late: (t) => (t > 6.4 && t < 8.5 ? 42 : 60) });
  assert.ok(o.changes.some((c) => c.step > 30), `it seemed to help (${told(o)})`);
  assert.ok(once.scale === 1 && o.changes.filter((c) => c.step === 0).length === 2, `and came back both times (${told(o)})`);
  // 40 draws a second whatever is given up: 60 is not to be had, 30 is
  const b = desktop();
  const r = beside(b, { secs: 300, own: LIGHT, late: () => 25 });
  assert.ok(b.scale === 1 && r.changes.every((c) => c.step <= Q), `the frame's size is left alone (${told(r)})`);
  // a large frame's first steps are its size already: they gave nothing, and no more of it is tried
  const large = createBudget();
  large.size(2560, 1440, 1);
  const quiet = ladderOf(1, false, 2560 * 1440 / 1e6).findIndex((x) => !['backdrop', 'vj'].includes(groupOfStep(x)));
  const l = beside(large, { secs: 600, own: Array(60).fill(8), late: () => 60 });
  assert.ok(large.scale === 1 && l.changes.every((c) => c.step <= quiet), `nothing past the quiet end, ${quiet} (${told(l)})`);
});

ok('beside_light_work_on_the_card_about_the_least_that_holds_30_is_given_up_the_backdrop_before_the_sphere', () => {
  for (const [ms, name] of [[8, 'the quiet steps'], [15, 'a step past them']]) {
    const b = desktop();
    const r = beside(b, { secs: 240, own: HEAVY, others: () => ms });
    const least = HEAVY.findIndex((c) => c + ms <= 1000 / rateFloors(60).f30);
    assert.equal(b.target, 30);
    assert.ok(b.step >= least - 1 && b.step <= least + BUDGET.backFine + 1, `${name}: step ${b.step}, the least that holds 30 is ${least} (${told(r)})`);
    assert.ok(r.rate(200, 240) > 0.97 * rateFloors(60).f30, `${r.rate(200, 240).toFixed(1)} draws a second`);
    const late = r.changes.filter((c) => c.at > 60);
    assert.ok(late.length <= 24 && late.every((c, i) => i === 0 || Math.abs(c.step - late[i - 1].step) <= BUDGET.backFine), `${name}: then a try of a few steps now and then (${told(r)})`);
  }
});

ok('when_the_load_on_the_card_ends_the_whole_picture_and_60_are_back_in_seconds', () => {
  for (const [timer, name] of TIMERS) {
    for (const long of [15, 60, 1200]) {
      for (const ms of [20, 30, 45]) {
        const b = desktop();
        beside(b, { secs: 40, own: LIGHT, timer });
        assert.deepEqual([b.step, b.target], [0, 60], `${name}: 60 at the top before it`);
        beside(b, { secs: long, from: 40, own: LIGHT, others: () => ms, timer });
        const { changes } = beside(b, { secs: 60, from: 40 + long, own: LIGHT, timer });
        assert.deepEqual([b.step, b.target], [0, 60], `${name}, ${ms} ms for ${long} s: ${told({ changes })}`);
        const back = changes.at(-1).at - 40 - long;
        assert.ok(back < 50, `${name}, ${ms} ms for ${long} s: back after ${back.toFixed(0)} s (${told({ changes })})`);
      }
    }
  }
});

ok('a_moment_of_a_dear_frame_beside_a_load_does_not_end_the_way_down', () => {
  // at the end of the quiet steps the frame costs twice as much for two seconds and the others leave it the card: its own cost takes a step
  const b = desktop();
  const dear = (t) => t > 5.4 && t < 7.4;
  let now = 0;
  const r = beside(b, {
    secs: 60, own: HEAVY, timer: (c) => (dear(now) ? c * 2 : c),
    others: (t, own) => { now = t; return dear(t) ? 20 : NEIGHBOUR(own); },
  });
  assert.ok(r.changes.some((c) => c.step > Q && c.step < FIRST_FRAME && c.at < 8), `the cost took a step (${told(r)})`);
  assert.equal(b.step, FIRST_FRAME, `and the way down went on to all but the frame's own size (${told(r)})`);
});

ok('a_draw_that_is_slow_for_a_moment_beside_a_load_does_not_slow_the_way_back', () => {
  const draw = (t) => (t % 15 < 1.4 ? 38 : 12);
  for (const [timer, name] of TIMERS) {
    const b = desktop();
    beside(b, { secs: 45, own: HEAVY, others: (t, own) => NEIGHBOUR(own), draw, timer });
    assert.ok(b.step > Q, `${name}: ${b.step}`);
    const r = beside(b, { secs: 60, from: 45, own: LIGHT, draw, timer });
    const back = r.changes.find((c) => c.step === 0)?.at - 45;
    assert.ok(back < 40, `${name}: the whole picture is back after ${back} s (${told(r)})`);
  }
});

ok('a_heavy_place_opened_beside_a_load_has_the_picture_its_own_cost_allows_soon_after_the_load_ends', () => {
  for (const [timer, name, least] of [[true, 'a GPU time', HEAVY.findIndex((c) => c <= BUDGET.limit30Ms)], [false, 'no GPU time', 0]]) {
    const b = desktop();
    beside(b, { secs: 60, own: HEAVY, others: (t, own) => NEIGHBOUR(own), timer });
    assert.equal(b.step, FIRST_FRAME, name);
    const r = beside(b, { secs: timer ? 45 : 120, from: 60, own: HEAVY, timer }); // (a failed try of 60 on the way costs the rate alone a while)
    assert.equal(b.target, 30, name);
    assert.ok(b.step >= least && b.step <= least + BUDGET.backFine, `${name}: step ${b.step}, the least is ${least} (${told(r)})`);
  }
});

ok('where_30_is_never_quite_held_what_a_load_on_the_card_took_still_comes_back_when_it_ends_and_a_new_one_is_met', () => {
  // the processors give no frame sooner than 37 ms (27 a second, just under 30's floor) all along; another page draws for 60 s of every 180
  for (const [timer, name] of TIMERS) {
    const b = desktop();
    const late = () => 37;
    const r = [beside(b, { secs: 60, own: LIGHT, late, timer })];
    assert.deepEqual([b.step, b.target], [0, 30], `${name}: nothing given up for the processors (${told(r[0])})`);
    for (const from of [60, 240, 420]) {
      r.push(beside(b, { secs: 60, from, own: LIGHT, others: () => 45, late, timer }));
      assert.ok(b.step >= Q, `${name}, ${from} s: the load is met (${told(r.at(-1))})`);
      assert.ok(r.at(-1).changes.find((c) => c.step >= Q).at < from + 12, `${name}, ${from} s: in seconds (${told(r.at(-1))})`);
      r.push(beside(b, { secs: 120, from: from + 60, own: LIGHT, late, timer }));
      assert.equal(b.step, 0, `${name}, ${from + 60} s: the whole picture is back (${told(r.at(-1))})`);
      const back = r.at(-1).changes.find((c) => c.step === 0).at - from - 60;
      assert.ok(back < 50, `${name}, ${from + 60} s: after ${back.toFixed(0)} s (${told(r.at(-1))})`);
    }
  }
});

ok('a_place_that_holds_60_only_with_quiet_steps_given_up_is_at_60_again_soon_after_a_load_too', () => {
  const own = HEAVY.map((c) => c * 0.55);
  for (const [timer, name] of TIMERS) {
    for (const from of [0, 40]) {
      const b = desktop();
      if (from) beside(b, { secs: from, own, timer });
      beside(b, { secs: 40, from, own, others: (t, c) => NEIGHBOUR(c), timer });
      assert.equal(b.target, 30, `${name}: 30 beside the load`);
      const r = beside(b, { secs: 60, from: from + 40, own, timer });
      const at = r.changes.findLast((c) => c.target === 60 && c.step <= Q)?.at - from - 40;
      assert.equal(b.target, 60, `${name}, the load from ${from} s: ${told(r)}`);
      assert.ok(b.step <= Q && b.step > 0 && b.scale === 1, `${name}: ${b.step}`);
      assert.ok(r.rate(from + 85, from + 100) > rateFloors(60).f60, `${name}: ${r.rate(from + 85, from + 100).toFixed(1)} draws a second, ${at} (${told(r)})`);
    }
  }
});

ok('a_place_too_heavy_for_60_walks_the_quiet_steps_for_it_once_after_the_first_not_again_and_again', () => {
  for (const [timer, name] of TIMERS) {
    const b = desktop();
    const r = beside(b, { secs: 300, own: HEAVY, timer });
    const walks = r.changes.filter((c, i) => c.target === 60 && c.step === Q && r.changes[i - 1]?.step < Q).length;
    assert.ok(walks <= 2, `${name}: ${walks} walks for 60 in 300 s (${told(r)})`);
  }
});

ok('beside_work_on_the_card_that_wanders_one_reading_does_not_decide_for_five_minutes', () => {
  // the others' share goes up and down by up to 30 % every two seconds, as it is read on a computer in use
  const visits = 40;
  for (const [timer, name] of [...TIMERS, [(c) => 1.3 * c, 'a GPU time that reads high beside the others']]) {
    const steps = [];
    for (let k = 1; k <= visits; k++) {
      let x = k * 7919;
      const share = Array.from({ length: 48 }, () => {
        x = (x * 1103515245 + 12345) % 2147483648;
        return 0.7 + 0.6 * (x / 2147483648);
      });
      const wander = (t) => along(share.map((v, i) => [2 * i, v]), t);
      const b = desktop();
      beside(b, { secs: 75, own: HEAVY, others: (t, c) => NEIGHBOUR(c) * wander(t), timer });
      steps.push(b.step);
    }
    const high = steps.filter((n) => n < FIRST_FRAME).length;
    assert.ok(high <= visits / 10, `${name}: ${high} of ${visits} visits have not found after a minute what raises the draws (${steps.join(' ')})`);
  }
});

ok('a_way_back_begun_by_a_moment_of_less_load_does_not_end_the_search_for_what_raises_the_draws', () => {
  // the others take 42 ms between two frames whatever they cost, up to 30 % more or less every two seconds
  const visits = 60;
  for (const [timer, name] of [[true, 'a GPU time'], [(c) => 1.3 * c, 'a GPU time that reads high beside the others']]) {
    const steps = [];
    for (let k = 1; k <= visits; k++) {
      let x = k * 7919;
      const share = Array.from({ length: 48 }, () => {
        x = (x * 1103515245 + 12345) % 2147483648;
        return 42 * (0.7 + 0.6 * (x / 2147483648));
      });
      const b = desktop();
      beside(b, { secs: 90, own: HEAVY, others: (t) => along(share.map((v, i) => [2 * i, v]), t), timer });
      steps.push(b.step);
    }
    const high = steps.filter((n) => n < FIRST_FRAME).length;
    assert.ok(high <= visits / 20, `${name}: ${high} of ${visits} visits stand above what raises the draws (${steps.join(' ')})`);
  }
});

ok('a_page_that_draws_late_while_it_starts_beside_a_load_does_not_take_that_for_a_load_that_got_less', () => {
  // some seconds of the start come later than the rest, while the first stops are read
  let all = 0;
  const back = [];
  for (const timer of [true, (c) => 1.3 * c]) {
    for (const from of [2, 3, 4, 5, 6]) {
      for (const to of [8, 10, 12, 14]) {
        for (const more of [1.3, 1.5, 1.8]) {
          const b = desktop();
          const r = beside(b, { secs: 60, own: HEAVY, others: (t, c) => NEIGHBOUR(c) * (t > from && t < to ? more : 1), timer });
          all++;
          if (r.changes.some((c, i) => i > 0 && c.step < Q && r.changes[i - 1].step >= Q)) back.push(told(r));
          assert.ok(b.step >= FIRST_FRAME, `${from} to ${to} s, x${more}: step ${b.step} (${told(r)})`);
        }
      }
    }
  }
  assert.ok(back.length <= all / 10, `${back.length} of ${all} give picture back beside the load (${back[0]})`);
});

ok('another_page_that_draws_and_stands_still_in_turn_makes_the_picture_come_and_go_seldom', () => {
  // round trips (something comes back and is given up again, or the other way) in the 100 s after the first 20
  const trips = (r) => {
    const way = r.changes.filter((c, i) => c.at > 20 && i > 0 && c.step !== r.changes[i - 1].step)
      .map((c) => Math.sign(c.step - r.changes[r.changes.indexOf(c) - 1].step));
    return way.filter((v, i) => v === 1 && way[i - 1] === -1).length;
  };
  const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
  const read = {};
  for (const half of [3, 5, 8]) {
    read[half] = [];
    for (const own of [HEAVY, HEAVY.map((c) => 0.7 * c), LIGHT]) {
      for (const timer of [false, true, (c) => 1.3 * c]) {
        read[half].push(trips(beside(desktop(), { secs: 120, own, others: (t) => (t % (2 * half) < half ? 45 : 0), timer })));
      }
    }
  }
  assert.ok(mean(read[5]) <= 3.5, `5 s each: ${read[5].join(' ')}`);
  assert.ok(mean(Object.values(read).flat()) <= 3, `3, 5 and 8 s each: ${JSON.stringify(read)}`);
});

ok('beside_a_load_the_way_back_does_not_pass_a_step_whose_own_gpu_time_is_over_the_limit', () => {
  // the quiet steps but the last few cost the GPU more than 30 allows; the others' share goes up and down by half every three seconds
  const visits = 40;
  const loops = [];
  for (let k = 1; k <= visits; k++) {
    let x = k * 7919;
    const share = Array.from({ length: 44 }, () => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return 60 * (0.5 + x / 2147483648);
    });
    const r = beside(desktop(), { secs: 120, own: HEAVY, others: (t) => along(share.map((v, i) => [3 * i, v]), t), timer: (c) => 1.2 * c });
    loops.push(r.changes.filter((c, i) => c.at > 20 && c.step < Q && r.changes[i - 1].step >= Q - 1).length);
  }
  assert.ok(loops.reduce((a, b) => a + b, 0) <= visits / 10, `ways back to a step that costs too much, a visit each: ${loops.join(' ')}`);
});

ok('a_change_of_detail_forgets_what_a_load_took', () => {
  const b = desktop();
  beside(b, { secs: 24, own: HEAVY, others: (t, own) => NEIGHBOUR(own) });
  assert.equal(b.step, FIRST_FRAME);
  beside(b, { secs: 6, from: 24, own: HEAVY });
  assert.ok(b.step > 0 && b.step < FIRST_FRAME, 'on its way back');
  b.setDetail('high');
  b.setDetail('auto');
  assert.deepEqual([b.step, b.target], [0, 60], 'the top');
  const r = beside(b, { secs: 4, from: 30, own: LIGHT, others: () => 20 });
  assert.equal(r.changes[0].step, stopsOf(ladderOf(1))[0], `the first stop, not the step the load had taken (${told(r)})`);
});

ok('a_visit_that_starts_where_a_load_left_the_last_one_has_the_whole_picture_and_60_back_in_seconds_with_no_gpu_time_too', () => {
  for (const [timer, name, most] of [[false, 'no GPU time', 40], [true, 'a GPU time', 130]]) {
    const b = createBudget({ start: { v: BUDGET.version, key: tierKey('', 1), step: FIRST_FRAME, fps: 30 } });
    b.size(1920, 1080, 1);
    b.device('');
    assert.deepEqual([b.step, b.target], [FIRST_FRAME, 30]);
    const r = beside(b, { secs: 160, from: 0.1, own: LIGHT, timer });
    assert.deepEqual([b.step, b.target], [0, 60], `${name}: ${told(r)}`);
    assert.ok(r.changes.at(-1).at < most, `${name}: after ${r.changes.at(-1).at.toFixed(0)} s (${told(r)})`);
  }
});

ok('beside_busy_processors_nothing_stays_given_up_and_it_is_tried_seldom', () => {
  for (const [timer, name] of TIMERS) {
    for (const ms of [45, 60, 90]) {
      const b = desktop();
      const r = beside(b, { secs: 1500, own: LIGHT, late: () => ms, timer, noise: 0.15 });
      assert.deepEqual([b.step, b.target], [0, 30], `${name}, ${ms} ms: the whole picture (${told(r)})`);
      const spent = (past) => r.changes.reduce((sum, c, i) => sum + (c.step > past ? (r.changes[i + 1]?.at ?? 1500) - c.at : 0), 0);
      // (a browser that tells no GPU time cannot know that the frame's size is not what costs: it is tried too, for some seconds, as seldom)
      assert.ok(spent(0) < (timer ? 25 : 40), `${name}, ${ms} ms: ${spent(0).toFixed(0)} s of 1500 with something given up (${told(r)})`);
      assert.ok(spent(Q) <= (timer ? 0 : 12), `${name}, ${ms} ms: ${spent(Q).toFixed(1)} s past the quiet steps (${told(r)})`);
    }
  }
});

ok('a_load_on_the_card_that_comes_and_goes_every_few_seconds_does_not_make_the_picture_pump', () => {
  for (const [timer, name] of TIMERS) {
    for (const [on, off] of [[2, 2], [3, 3], [5, 5], [8, 8], [4, 12], [12, 4]]) {
      const b = desktop();
      const r = beside(b, { secs: 900, own: LIGHT, others: (t) => (t % (on + off) < on ? 32 : 0), timer });
      const big = (from, to) => r.changes.filter((c, i) => i > 0 && c.at >= from && c.at < to && c.step < r.changes[i - 1].step - BUDGET.backFine).length;
      assert.ok(big(0, 120) <= 8, `${name}, ${on} s on, ${off} s off: ${big(0, 120)} returns in the first two minutes (${told(r)})`);
      assert.ok(big(300, 900) <= 6, `${name}, ${on} s on, ${off} s off: ${big(300, 900)} returns in ten minutes (${told(r)})`);
    }
  }
});

ok('where_the_gpu_is_slow_the_steps_and_their_moments_are_these', () => {
  const cost = (k) => (t, step) => HD[step] * k * (1 + 0.05 * Math.sin(t * 5));
  const phoneCost = (k) => (t, step) => HD[Math.min(step + 6, HD.length - 1)] * k * (1 + 0.05 * Math.sin(t * 5));
  const phone = () => { const b = createBudget({ coarse: true }); b.size(390, 844, 3); return b; };
  const cases = {
    'timer 1.6': [desktop(), { gpu: cost(1.6) }],
    'timer 4': [desktop(), { gpu: cost(4) }],
    'timer, the draw waits, 4': [desktop(), { gpu: cost(4), waits: true }],
    'no timer, the draw waits, 1.6': [desktop(), { gpu: cost(1.6), waits: true, timer: false }],
    'no timer, the draw waits, 4': [desktop(), { gpu: cost(4), waits: true, timer: false }],
    'no timer, the rate alone, 2.6': [desktop(), { gpu: cost(2.6), timer: false }],
    'a phone, timer 2.6': [phone(), { gpu: phoneCost(2.6) }],
    'a phone, no timer, the draw waits, 4': [phone(), { gpu: phoneCost(4), waits: true, timer: false }],
    'a phone, no timer, the rate alone, 2.6': [phone(), { gpu: phoneCost(2.6), timer: false }],
  };
  const got = Object.fromEntries(Object.entries(cases).map(([name, [b, o]]) => [name, told(busy(b, { secs: 110, cpu: () => 5, ...o }))]));
  assert.deepEqual(got, SLOW_GPU);
});

ok('the lenses at once: a phone with its backdrop at half size or lower never carries three, a desktop always can', () => {
  for (const [w, h, density, coarse] of [[1920, 1080, 1, false], [1920, 1080, 2, false], [390, 844, 3, true]]) {
    const b = createBudget({ coarse });
    b.size(w, h, density);
    let low = 0;
    for (let step = 0; step <= b.steps; step++) {
      b.hold(step, step > quietOf(baseScale(w, h, density)) ? 30 : 60);
      if (b.back <= 0.5 + 1e-6) {
        low++;
        assert.ok(coarse ? b.lenses <= 2 : b.lenses === 3, `step ${step} of ${w}x${h}@${density}: back ${b.back} reports ${b.lenses} lenses`);
      }
    }
    if (!coarse) assert.ok(low > 0, `${w}x${h}@${density}: some steps have the backdrop at half size or lower`);
  }
});

ok('the edge smoothing is the last of the effects to go: on from the top, off on the weakest step; a phone starts without it', () => {
  for (const density of [0.668, 1, 1.75]) {
    const lad = ladderOf(baseScale(1920, 1080, density));
    const at = lad.findIndex((st) => st.what === 'fxaa');
    assert.ok(at > lad.findIndex((st) => st.what === 'bloom2'), 'after the bloom\'s second octave');
    assert.ok(at < lad.findIndex((st) => st.what === 'hero'), 'before the hero');
    assert.equal(groupOf('fxaa'), 'effects');
    const b = createBudget();
    b.size(1920, 1080, density);
    b.hold(0, 60);
    assert.equal(b.fxaa, true, 'the top');
    b.hold(VJ_STEPS + 1, 60);
    assert.equal(b.fxaa, true, 'the first backdrop step');
    b.hold(at, 30);
    assert.equal(b.fxaa, true, 'up to the step before');
    b.hold(at + 1, 30);
    assert.equal(b.fxaa, false, 'given up at its step');
    assert.ok(b.hero === 1 && b.bloom2 === false, 'the hero is untouched, the second octave already gone');
    b.hold(b.steps, 30);
    assert.equal(b.fxaa, false, 'the weakest step: none');
  }
  // a phone starts with the edge smoothing shed (the weakest tier's reading of the plan), the SMAA pass with it, and keeps both
  // off at the start whatever the screen's size
  for (const [w, h, d] of [[390, 844, 3], [412, 915, 2.6], [360, 640, 2]]) {
    const phone = createBudget({ coarse: true });
    phone.size(w, h, d);
    assert.equal(phone.fxaa, false, `${w}x${h}: a phone starts without the edge smoothing`);
    assert.equal(phone.smaa, false, `${w}x${h}: and without SMAA`);
    assert.equal(phone.smaaable, false, 'the post is never told to load the SMAA pass on a phone');
    assert.ok(phone.step > 0 && phone.target === 30, 'from a step down at 30');
    phone.hold(0, 30);
    assert.equal(phone.smaa, false, 'a phone never has the SMAA pass, held at the top either');
    assert.equal(phone.fxaa, true, 'the edge smoothing comes back with the step above its rung');
  }
});

ok('the SMAA pass is the first rung: shed before the VJ rungs; where a tier cannot run it (WebGL2) it is shed from the start and never tried', () => {
  const lad = ladderOf(1);
  assert.deepEqual(lad[0], { what: 'smaa', value: 0 }, 'the first step of the ladder');
  assert.equal(lad.filter((st) => st.what === 'smaa').length, 1, 'one rung');
  assert.equal(groupOf('smaa'), 'vj', 'at the head, no part of the chase\'s backdrop steps');
  const top = createBudget();
  top.size(1920, 1080, 1);
  top.hold(0, 60);
  assert.deepEqual([top.smaa, top.fxaa, top.smaaable, top.drift], [true, true, true, 1], 'a WebGPU desktop at the top: SMAA on');
  top.hold(1, 60);
  assert.deepEqual([top.smaa, top.fxaa, top.drift, top.lenses], [false, true, 1, 3], 'one step down: only SMAA is gone (the edge pass stands in)');
  top.hold(top.steps, 30);
  assert.equal(top.smaa, false);
  // the budget given up from the top sheds it first
  const walk = createBudget();
  walk.size(1920, 1080, 1);
  walk.forceDrawMs(28);
  const first = [];
  for (let i = 0; i < 40 && first.length < 2; i++) {
    const was = walk.step;
    run(walk, { rate: 60, seconds: 6, ms: 1, from: i * 6 });
    if (walk.step !== was) first.push(walk.levels.smaa);
  }
  assert.equal(first[0], false, 'the first rung the budget gives up is the SMAA pass');
  // WebGL2 (and a tier that cannot run it): the rung is shed from the start, held at the top or climbed back to
  const gl = createBudget();
  gl.size(1920, 1080, 1);
  gl.allowSmaa(false);
  assert.deepEqual([gl.smaa, gl.smaaable, gl.step], [false, false, 1], 'shed from the start');
  gl.hold(0, 60);
  assert.deepEqual([gl.smaa, gl.fxaa, gl.step], [false, true, 1], 'never at the top: the edge pass stands');
  const kept = createBudget({ start: { v: BUDGET.version, key: tierKey('', 1), step: 0, fps: 60 } });
  kept.size(1920, 1080, 1);
  kept.allowSmaa(false);
  assert.equal(kept.smaa, false, 'a kept tier at the top does not turn it on');
  const calm = createBudget();
  calm.size(1920, 1080, 1);
  calm.allowSmaa(false);
  calm.hold(3, 60);
  calm.forceDrawMs(2);
  run(calm, { rate: 60, seconds: 400, ms: 1, gpuMs: 1 });
  assert.ok(calm.step >= 1 && calm.smaa === false, `a calm climb stops at the rung's floor (step ${calm.step})`);
  const yes = createBudget();
  yes.size(1920, 1080, 1);
  yes.allowSmaa(true);
  assert.equal(yes.smaa, true, 'a WebGPU tier keeps it');
  assert.equal(aaLevelOf({ fxaa: true, smaa: true }, null), AA.smaa);
  assert.equal(aaLevelOf({ fxaa: true, smaa: false }, null), AA.fxaa, 'SMAA shed: the edge pass');
  assert.equal(aaLevelOf({ fxaa: false, smaa: false }, null), AA.off);
  assert.equal(aaLevelOf({ fxaa: true, smaa: true }, new Set(['smaa'])), AA.fxaa, 'the bisect switch for SMAA alone');
  assert.equal(aaLevelOf({ fxaa: true, smaa: true }, new Set(['fxaa'])), AA.off, 'and for the whole smoothing');
});

/** A window of 2560x1440 on a density-1 screen: 3.69 megapixels at a base scale of 1.0 (a 4K screen at 150 % too). */
const large = (opts) => {
  const b = createBudget(opts);
  b.size(2560, 1440, 1);
  return b;
};
const LARGE_MP = 2560 * 1440 / 1e6;

ok('no_step_of_a_desktops_ladder_switches_an_effect_off_only_its_size_and_detail', () => {
  for (const [w, h, d] of [[1920, 1080, 1], [2560, 1440, 1.5], [3840, 2160, 1], [1280, 800, 2]]) {
    const b = createBudget();
    b.size(w, h, d);
    for (let step = 0; step <= b.steps; step++) {
      b.hold(step, 30);
      assert.deepEqual([b.vjfx, b.wfx, b.lenses, b.drift > 0], [true, true, 3, true], `${w}x${h}@${d}, step ${step}: every transition, moment, scene effect and lens can come`);
    }
  }
});

ok('a_large_frame_gives_its_size_up_after_the_vjs_steps_and_before_every_detail', () => {
  const lad = ladderOf(1, false, LARGE_MP);
  assert.deepEqual(lad.slice(0, VJ_STEPS), ladderOf(1).slice(0, VJ_STEPS));
  assert.deepEqual(lad.slice(VJ_STEPS, VJ_STEPS + 3).map((s) => [s.what, Number(s.value.toFixed(3))]), [['scale', 0.82], ['scale', 0.672], ['sky', 0.5]]);
  const cuts = lad.filter((s) => s.cut);
  assert.ok(cuts.every((s) => groupOfStep(s) === 'backdrop'), 'they are quiet steps: spent for 60 too');
  assert.ok(LARGE_MP * cuts.at(-1).value ** 2 >= BUDGET.cutLeast, 'never under cutLeast megapixels');
  const rest = (l) => l.filter((s) => s.what !== 'scale');
  assert.deepEqual(rest(lad), rest(ladderOf(1)), 'every other step stands as it was');
  assert.deepEqual(lad.filter((s) => s.what === 'scale' && !s.cut).map((s) => Number(s.value.toFixed(2))), [0.55, 0.45, 0.37, 0.3], 'the last resort goes on from there');
  assert.deepEqual(ladderOf(1, false, 1920 * 1080 / 1e6), ladderOf(1), 'a 1080p frame has no such step');
  assert.deepEqual(ladderOf(1, true, LARGE_MP), ladderOf(1, true), 'nor has a phone');
  const dense = ladderOf(1.75, false, 1280 * 800 * 1.75 ** 2 / 1e6).filter((s) => s.what === 'scale').map((s) => s.value);
  assert.ok(dense.every((v, i) => i === 0 || v < dense[i - 1] - 1e-9), 'a dense screen gives no size up twice');
  assert.equal(large().steps, lad.length);
});

ok('sim_a_card_far_too_slow_for_a_large_frame_holds_30_within_seconds_and_keeps_its_effects', () => {
  // the readings of a whirlpool at 2560x1440 (ms): 76 with everything on, 26 with every detail given up, 14 at 0.67 of the size, 8 at 0.3
  for (const timer of [true, false]) {
    const b = large();
    const lad = ladderOf(1, false, LARGE_MP);
    const details = lad.filter((s) => s.what !== 'scale').length;
    const cost = () => 6 + b.scale ** 2 * (20 + 50 * (1 - lad.slice(0, b.step).filter((s) => s.what !== 'scale').length / details));
    const vs = 1000 / 60;
    const rateIn = (from, to, at) => at.filter((t) => t >= from && t < to).length / (to - from);
    const at = [];
    for (let t = 0; t < 40000;) {
      const ms = cost();
      t += Math.max(b.capped ? 2 : 1, Math.ceil(ms / vs)) * vs;
      at.push(t / 1000);
      b.offer(vs);
      b.sample({ ms: 5, gpuMs: timer ? ms : null, seconds: t / 1000, full: true });
    }
    const name = timer ? 'with a timer' : 'by the rate alone';
    const from = timer ? 8 : 20; // (a timer says it every second and takes two steps when far over, the rate alone every two and one)
    assert.ok(rateIn(from, from + 4, at) >= 28, `${name}: 30 a second after ${from} s (${rateIn(from, from + 4, at)})`);
    assert.ok(rateIn(from, 40, at) >= (timer ? 28 : 27), `${name}: and from then on (${rateIn(from, 40, at)})`); // (the rate alone tries the whole size once, for two seconds)
    assert.ok(b.scale > 0.67, `${name}: no less than the two cuts (${b.scale})`);
    assert.deepEqual([b.q, b.post, b.grit, b.hero], [1, 1, true, 1], `${name}: the particles, the glow, the grit and the hero stay`);
  }
});

ok('sim_a_hitch_does_not_leave_a_large_picture_soft_for_good_the_size_waits_for_no_feature_of_the_vj', () => {
  const b = large();
  run(b, { rate: 12, seconds: 8, ms: 5, gpuMs: 80, drew: IDLE });
  assert.ok(b.scale < 0.68, `given up in the hitch (${b.scale})`);
  // a step given up on the GPU's own time is not tried again for five minutes: the size is the first detail back then
  run(b, { rate: 60, seconds: 400, from: 8, ms: 2, gpuMs: 4, drew: IDLE });
  assert.equal(b.scale, 1, `back, whether the VJ's features draw or not (step ${b.step})`);
});

ok('sim_a_card_that_clocks_down_for_want_of_work_gets_its_details_back_and_its_30', () => {
  // an integrated card at 2560x1440: under 16 ms of work a frame it saves power and its draws come at every third refresh (20 a second), with
  // more they come at 30. The visit begins from a level kept when something else had slowed the page
  const b = large({ start: keptTier(31, 30, '', 1, 2) });
  assert.equal(b.step, 31);
  const lad = ladderOf(1, false, LARGE_MP);
  const quiet = lad.findIndex((s) => groupOfStep(s) !== 'backdrop' && groupOfStep(s) !== 'vj');
  const gpu = () => 12 + (31 - b.step) * 0.8;
  const at = [];
  const moves = [];
  let was = b.step;
  for (let t = 0; t < 200;) {
    const ms = gpu();
    t += ms < 16 ? 0.05 : 1 / 30;
    at.push(t);
    b.offer(1000 / 60);
    b.sample({ ms: 5, gpuMs: ms, seconds: t, full: true });
    if (b.step !== was) { was = b.step; moves.push(`${t.toFixed(0)}s:${was}`); }
  }
  const rate = (from, to) => at.filter((t) => t >= from && t < to).length / (to - from);
  assert.ok(rate(8, 60) > 28, `30 a second from the eighth second on (${rate(8, 60)}; ${moves.join(' ')})`);
  assert.ok(rate(60, 200) > 28, `and it stays (${rate(60, 200)}; ${moves.join(' ')})`);
  assert.ok(b.step <= quiet, `what was given up for nothing past the quiet steps is back (${b.step})`);
});

ok('sim_a_failed_trial_of_60_from_a_low_level_stays_where_30_holds_instead_of_going_back_down', () => {
  // the same card holding its 30 at the low level: clocked down, its time reads 20 ms there, as much as the quiet steps' end costs at its full
  // clock, so no step looks cheap enough to come back by itself
  const b = large({ start: keptTier(31, 30, '', 1, 2) });
  const cost = () => (b.step > 25 ? 20 : 17 + (22 - b.step) * 0.6);
  const seen = [];
  let was = `${b.step}@${b.target}`;
  for (let t = 0; t < 60;) {
    const ms = cost();
    t += Math.max(b.capped ? 2 : 1, Math.ceil(ms / (1000 / 60))) / 60;
    b.offer(1000 / 60);
    b.sample({ ms: 5, gpuMs: ms, seconds: t, full: true });
    if (`${b.step}@${b.target}` !== was) { was = `${b.step}@${b.target}`; seen.push(`${t.toFixed(0)}s:${was}`); }
  }
  assert.deepEqual([b.step <= 22, b.target], [true, 30], seen.join(' '));
  // a card for which the quiet steps' end is too much at 30 too goes back to where it was
  const slow = large({ start: keptTier(31, 30, '', 1, 2) });
  for (let t = 0; t < 40; t += 1 / 30) slow.sample({ ms: 5, gpuMs: slow.step > 25 ? 20 : 26, seconds: t, full: true });
  assert.deepEqual([slow.step, slow.target], [31, 30]);
});

ok('steps_past_the_quiet_ones_that_do_not_help_are_given_back_once_not_over_and_over', () => {
  // the draws come at 20 a second whatever the page gives up: others hold them back
  const b = large({ start: keptTier(31, 30, '', 1, 2) });
  const seen = [];
  let was = b.step;
  for (let i = 1; i <= 20 * 280; i++) {
    b.sample({ ms: 5, gpuMs: 12, seconds: i / 20, full: true });
    if (b.step !== was) { was = b.step; seen.push(was); }
  }
  assert.equal(seen[0], 22, 'back to the end of the quiet steps at once');
  assert.ok(seen.every((n) => n <= 22), `and no way down again while the rule rests (${seen})`);
});

ok('a_resize_between_a_large_window_and_a_small_one_keeps_what_was_given_up', () => {
  const b = large({ start: keptTier(14, 30, '', 1, 2) });
  assert.equal(b.step, 14);
  const { scale, ...before } = b.levels;
  near(scale, 0.672, 0.001, 'both cuts');
  b.size(1920, 1080, 1);
  const { scale: small, ...after } = b.levels;
  assert.deepEqual([small, after, b.step], [1, before, 12], 'the small window: its whole size, the same details, nothing more');
  b.size(2560, 1440, 1);
  assert.deepEqual([b.step, b.levels.scale], [14, scale], 'and back');
  const first = large({ start: keptTier(VJ_STEPS + 1, 30, '', 1, 2) });
  first.size(3840, 2160, 1);
  assert.equal(first.step, VJ_STEPS + 1, 'one cut of a large window is one cut of another');
});

ok('a_kept_tier_of_a_small_window_is_not_a_large_ones', () => {
  assert.equal(tierKey('gpu', 1), 'gpu|20');
  assert.notEqual(large({ device: 'gpu' }).tier.key, tierKey('gpu', 1));
  assert.equal(large({ start: keptTier(9, 30) }).step, 0);
});

console.log(`voidgarden-budget: ${n} ok`);
process.exit(0);
