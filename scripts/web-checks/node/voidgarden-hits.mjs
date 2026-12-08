/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's full-page hits (0.43.0 task 1.4, themes/voidgarden/tsl/hits.js): the
// pure half of the stage. Every envelope starts and ends at zero, the freeze burst is irregular, seeded
// and never holds over 100 ms or 4 draws at 30, 60 and 144 a second (with the scene's guard), Calm
// softens and shows no jerky kind, Still stops everything, the plug ends on the downbeat, and a neutral
// V holds nothing; at Calm `V.hit.k` alone halves a soft kind; a blackout holds past its length; every
// release of a freeze burst (also a draw the guard forced) gets its jolt at 30, 60, 75 and 144 a second;
// the blackout's mask is the beacons' region. Run: node voidgarden-hits.mjs
import assert from 'node:assert/strict';

const THEME = '../../../bins/svolderd/web/themes/voidgarden';
const load = (path) => import(`${THEME}/${path}`);

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const hits = await load('tsl/hits.js');
const state = await load('vj/state.js');
const { createHoldGuard } = await load('scene-wire.js');
const {
  HIT_SPEC, HIT_STRENGTHS, FLASH_HITS, CAMERA_HITS, FRAME_KINDS, FREEZE, PATTERN_SIZE, MASK_W, MASK_H, hitEnvelope, freezePattern, holdAt, jolted, joltOf,
  holdOf, plugBox, beaconMask, createHitStage,
} = hits;
const fakeParts = () => ({ S: { uniform: (value) => ({ value }) } });
const KINDS = Object.keys(HIT_SPEC);

await ok('every_kind_has_a_spec', async () => {
  assert.deepEqual([...HIT_STRENGTHS].sort(), [...KINDS].sort());
  for (const kind of KINDS) {
    assert.ok(HIT_SPEC[kind].beats > 0 && (HIT_SPEC[kind].calm === 0 || HIT_SPEC[kind].calm === 1), `${kind}: calm is a gate`);
  }
  for (const kind of state.JERKY.filter((k) => k in HIT_SPEC)) assert.equal(HIT_SPEC[kind].calm, 0, `${kind} is jerky`);
});

await ok('envelopes_start_and_end_at_zero', async () => {
  for (const kind of KINDS) {
    const dur = 0.5 * HIT_SPEC[kind].beats * 4;
    assert.equal(hitEnvelope(kind, 0, dur, 1), 0, `${kind} at 0`);
    if (kind !== 'blackout') {
      assert.equal(hitEnvelope(kind, dur, dur, 1), 0, `${kind} at its end`);
      assert.equal(hitEnvelope(kind, dur * 2, dur, 1), 0, `${kind} after its end`);
    }
    let peak = 0;
    for (let i = 1; i < 200; i++) {
      const k = hitEnvelope(kind, (dur * i) / 200, dur, 1);
      assert.ok(k >= 0 && k <= 1, `${kind}: ${k} within 0..1`);
      peak = Math.max(peak, k);
    }
    if (FLASH_HITS.includes(kind) || CAMERA_HITS.includes(kind)) assert.equal(peak, 0, `${kind} is drawn elsewhere (its own pass or the camera): no envelope here`);
    else assert.ok(peak > 0.85, `${kind} reaches about full strength (${peak})`);
  }
});

await ok('the_flash_and_camera_hits_give_the_stage_no_strength_and_the_frame_kinds_take_the_whole_frame_flashes', async () => {
  const stage = createHitStage(fakeParts());
  for (const kind of [...FLASH_HITS, ...CAMERA_HITS]) {
    const V = state.createV();
    V.hit.kind = kind;
    V.hit.age = 0.4;
    V.hit.dur = 1;
    V.hit.k = 1;
    stage.update(V, {}, null);
    assert.equal(stage.uniforms.on.value, 0, `${kind}: the composite's hit branches do not run`);
    assert.equal(stage.strengths[kind].value, 0, `${kind}: no strength`);
  }
  assert.ok(!FRAME_KINDS.includes('strobe-run') && !FRAME_KINDS.includes('camflash'), 'their frames are the flash pass\'s, not the stage\'s');
});

await ok('plug_ends_on_the_downbeat', async () => {
  const dur = 2;
  const before = hitEnvelope('plug', dur - 1e-3, dur, 1);
  assert.ok(before > 0.95, `still a dot just before the downbeat (${before})`);
  assert.equal(hitEnvelope('plug', dur, dur, 1), 0, 'gone on it');
  const out = [0, 0];
  plugBox(0, out);
  assert.deepEqual(out, [0.5, 0.5], 'the whole picture at first');
  const line = plugBox(0.6, [0, 0]);
  assert.ok(line[1] < 0.01 && line[0] > 0.45, `a line at 60 %: ${line}`);
  const dot = plugBox(1, [0, 0]);
  assert.ok(dot[0] < 0.01 && dot[1] < 0.01, `a dot at the end: ${dot}`);
  // it collapses monotonically
  let last = 1;
  for (let k = 0; k <= 1; k += 0.05) {
    const [w, h] = plugBox(k, [0, 0]);
    assert.ok(w * h <= last + 1e-9, 'the box only shrinks');
    last = w * h;
  }
});

await ok('blackout_holds_past_its_length_until_cleared', async () => {
  assert.ok(hitEnvelope('blackout', 3.99, 4, 1) > 0.95);
  assert.equal(hitEnvelope('blackout', 4, 4, 1), 1, 'the conductor clears it on the downbeat, a bar later at most');
  assert.equal(hitEnvelope('blackout', 7.5, 4, 1), 1);
  assert.equal(hitEnvelope('blackout', 7.5, 4, 0), 0, 'Still shows none');
  assert.equal(hitEnvelope('plug', 7.5, 4, 1), 0, 'only the blackout holds');
  const stage = createHitStage(fakeParts());
  const V = state.createV();
  V.moment.kind = 'blackout';
  V.moment.age = 5.2;
  V.moment.dur = 4;
  V.moment.k = 1;
  stage.update(V, {}, null);
  assert.equal(stage.strengths.blackout.value, 1, 'still dark while the moment is set');
  assert.equal(stage.uniforms.on.value, 1);
});

await ok('calm_softens_still_stops', async () => {
  for (const kind of KINDS) {
    const dur = 2;
    for (let i = 1; i < 40; i++) {
      const age = (dur * i) / 40;
      const full = hitEnvelope(kind, age, dur, 1);
      const calm = hitEnvelope(kind, age, dur, 0.5);
      assert.equal(hitEnvelope(kind, age, dur, 0), 0, `${kind}: Still shows nothing`);
      if (HIT_SPEC[kind].calm === 0) assert.equal(calm, 0, `${kind}: Calm does not show it`);
      else assert.equal(calm, full, `${kind}: Calm is the same shape (V.hit.k halves it)`);
    }
  }
  const V = state.createV();
  V.level = 0;
  V.hold = true;
  assert.equal(holdOf(V), false, 'Still never holds');
  V.level = 0.5;
  V.hold = false;
  V.hit.kind = 'freeze';
  V.hit.dur = 0.5;
  V.hit.seed = 7;
  const pattern = freezePattern(7, 0.5, new Float64Array(PATTERN_SIZE));
  V.hit.age = (pattern[1] + pattern[2]) / 2;
  assert.equal(holdOf(V), false, 'Calm never freezes');
  V.level = 1;
  assert.equal(holdOf(V), true, 'Full does, inside a window');
});

await ok('calm_is_halved_once_by_k', async () => {
  const stage = createHitStage(fakeParts());
  const V = state.createV();
  V.level = 0.5;
  V.hit.kind = 'white';
  V.hit.age = 0.06;
  V.hit.dur = 1;
  V.hit.k = 0.5;
  stage.update(V, {}, null);
  const full = hitEnvelope('white', 0.06, 1, 1);
  assert.ok(full > 0.99);
  assert.ok(Math.abs(stage.strengths.white.value - 0.5 * full) < 1e-9, `k 0.5 at Calm peaks at 0.5 (${stage.strengths.white.value})`);
  V.hit.kind = 'strobe';
  stage.update(V, {}, null);
  assert.equal(stage.strengths.strobe.value, 0, 'a jerky kind is gated off at Calm whatever k');
  V.level = 1;
  V.hit.kind = 'white';
  V.hit.k = 1;
  stage.update(V, {}, null);
  assert.ok(Math.abs(stage.strengths.white.value - full) < 1e-9, 'Full is not halved');
});

await ok('freeze_pattern_is_irregular_and_seeded', async () => {
  const gapsOf = (p) => Array.from({ length: p[0] }, (_, i) => p[1 + 2 * i] - (i ? p[2 + 2 * (i - 1)] : 0));
  const counts = new Set();
  let irregular = 0;
  for (let seed = 1; seed <= 200; seed++) {
    for (const beatS of [0.4, 0.5, 0.75, 1]) {
      const p = freezePattern(seed, beatS, new Float64Array(PATTERN_SIZE));
      const again = freezePattern(seed, beatS, new Float64Array(PATTERN_SIZE));
      assert.deepEqual([...p], [...again], 'the same seed gives the same burst');
      assert.ok(p[0] >= FREEZE.holdsMin && p[0] <= FREEZE.holdsMax, `3 to 6 holds (${p[0]})`);
      counts.add(p[0]);
      for (let i = 0; i < p[0]; i++) {
        const len = p[2 + 2 * i] - p[1 + 2 * i];
        const draws = len * 60;
        assert.ok(draws > 1.999 && draws < 4.001, `a hold is 2 to 4 draws at 60 (${draws})`);
        assert.ok(len <= 0.1, 'never over 100 ms');
      }
      for (const g of gapsOf(p)) assert.ok(g >= 0.035 - 1e-9, `a gap of at least 35 ms (${g})`);
      assert.ok(p[2 * p[0]] <= beatS + 1e-9, `inside the hit, about a beat (${p[2 * p[0]]} of ${beatS})`);
      const beats = Array.from({ length: p[0] - 1 }, (_, i) => p[3 + 2 * i] - p[1 + 2 * i]);
      if (Math.max(...beats) - Math.min(...beats) > 0.005) irregular++;
    }
  }
  assert.equal(counts.size, 4, 'every count from 3 to 6 occurs');
  // the holds fit the span: the shortest burst keeps its gaps, with fewer holds
  for (let seed = 1; seed <= 200; seed++) {
    const p = freezePattern(seed, 0.2, new Float64Array(PATTERN_SIZE));
    assert.ok(p[0] >= 1 && p[0] <= 5, `fitted to the 0.4 s span (${p[0]})`);
    assert.ok(p[2 * p[0]] <= FREEZE.spanMinS + 1e-9, 'inside the shortest span');
  }
  assert.ok(irregular > 700, `the rhythm is uneven (${irregular} of 800)`);
  const a = freezePattern(1, 0.5, new Float64Array(PATTERN_SIZE));
  const b = freezePattern(2, 0.5, new Float64Array(PATTERN_SIZE));
  assert.notDeepEqual([...a], [...b], 'two seeds differ');
});

await ok('freeze_never_holds_over_100_ms_at_30_60_144', async () => {
  for (const fps of [30, 60, 144]) {
    for (let seed = 1; seed <= 60; seed++) {
      const beatS = 0.45 + (seed % 5) * 0.1;
      const pattern = freezePattern(seed, beatS, new Float64Array(PATTERN_SIZE));
      const guard = createHoldGuard();
      const V = state.createV();
      V.hit.kind = 'freeze';
      V.hit.dur = beatS;
      V.hit.seed = seed;
      V.hit.k = 1;
      const step = 1 / fps;
      let drawn = 0;
      let longest = 0;
      let skipped = 0;
      let most = 0;
      let skips = 0;
      for (let i = 0; i * step < beatS + 0.2; i++) {
        const at = i * step;
        V.hit.age = at;
        assert.equal(holdOf(V), holdAt(pattern, at), 'holdOf asks the pattern');
        if (guard.skip(holdOf(V), at)) { skipped++; skips++; most = Math.max(most, skipped); } else {
          if (skipped) longest = Math.max(longest, at - drawn);
          drawn = at;
          skipped = 0;
        }
      }
      assert.ok(skips > 0, `${fps} fps seed ${seed}: the burst skips draws`);
      assert.ok(most <= 4, `${fps} fps: at most 4 skipped draws in a row (${most})`);
      assert.ok(longest <= 0.1 + 1e-6, `${fps} fps seed ${seed}: the picture is held at most 100 ms (${longest})`);
    }
  }
});

await ok('every_release_is_jolted_at_30_60_75_144', async () => {
  for (const fps of [30, 60, 75, 144]) {
    let releases = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const beatS = 0.45 + (seed % 5) * 0.1;
      const pattern = freezePattern(seed, beatS, new Float64Array(PATTERN_SIZE));
      const gaps = Array.from({ length: pattern[0] - 1 }, (_, i) => pattern[3 + 2 * i] - pattern[2 + 2 * i]);
      assert.ok(Math.min(...gaps) >= 0.035 - 1e-9, `${fps} fps: a draw shows between two holds`);
      const guard = createHoldGuard();
      const stage = createHitStage(fakeParts());
      const V = state.createV();
      V.hit.kind = 'freeze';
      V.hit.dur = beatS;
      V.hit.seed = seed;
      V.hit.k = 1;
      let afterSkip = false;
      for (let i = 0; i / fps < beatS + 0.2; i++) {
        const at = i / fps;
        V.hit.age = at;
        if (guard.skip(holdOf(V), at)) { afterSkip = true; continue; }
        stage.update(V, {}, null);
        if (afterSkip) {
          releases++;
          assert.ok(stage.uniforms.jolt.value > 0, `${fps} fps seed ${seed} t ${at.toFixed(3)}: the draw after a hold shows the jolt`);
        }
        afterSkip = false;
      }
    }
    assert.ok(releases > 100, `${fps} fps: releases were drawn (${releases})`);
  }
});

await ok('a_forced_draw_inside_a_hold_is_a_release', async () => {
  const pattern = freezePattern(5, 0.5, new Float64Array(PATTERN_SIZE));
  const mid = (pattern[1] + pattern[2]) / 2;
  assert.equal(joltOf(pattern, pattern[1] - 0.001, mid), 0, 'a draw inside window 0 is its release');
  assert.equal(joltOf(pattern, mid, pattern[2] + 0.001), 0, 'its end is jolted once');
  assert.equal(joltOf(pattern, pattern[2], pattern[2] + 0.001), -1, 'no window in play, no jolt');
});

await ok('the_blackout_mask_is_the_beacons_region', async () => {
  const cam = { x: 0, y: 6, z: 0, lookX: 0, lookY: 6, lookZ: -50, fov: 55, aspect: 1.6 };
  const out = new Uint8Array(MASK_W * MASK_H);
  assert.equal(beaconMask([], cam, out, MASK_W, MASK_H).some((v) => v > 0), false, 'no beacons, no region');
  const at = (members) => beaconMask(members, cam, out, MASK_W, MASK_H);
  const m = at([{ x: 0, y: 4, z: -30, h: 6 }]);
  const row = (y) => m[y * MASK_W + MASK_W / 2];
  assert.ok(row(MASK_H / 2) > 200, 'the beacon ahead is at the screen centre');
  assert.equal(m[0], 0, 'a corner is not');
  assert.equal(m[MASK_W - 1 + (MASK_H - 1) * MASK_W], 0);
  const lit = m.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
  assert.ok(lit > 4 && lit < MASK_W * MASK_H * 0.1, `a small region (${lit})`);
  // to the right of the camera it lights the right half only
  const right = at([{ x: 12, y: 4, z: -30, h: 3 }]);
  let left = 0;
  let rightHalf = 0;
  for (let y = 0; y < MASK_H; y++) {
    for (let x = 0; x < MASK_W; x++) (x < MASK_W / 2 ? (left += right[y * MASK_W + x]) : (rightHalf += right[y * MASK_W + x]));
  }
  assert.ok(left === 0 && rightHalf > 0, 'a beacon to the right is lit on the right');
  assert.equal(at([{ x: 0, y: 4, z: 30, h: 6 }]).some((v) => v > 0), false, 'behind the camera: left out');
  assert.equal(at([{ x: 0, y: 4, z: -900, h: 6 }]).some((v) => v > 0), false, 'beyond the far limit: left out');
  // the stage fills it for the blackout moment from the beacons it is given and the frame's camera
  const stage = createHitStage(fakeParts());
  const V = state.createV();
  V.moment.kind = 'blackout';
  V.moment.age = 1;
  V.moment.dur = 4;
  V.moment.k = 1;
  stage.update(V, { cam }, { members: [{ x: 0, y: 4, z: -30, h: 6 }] });
  assert.ok(stage.mask.data[(MASK_H / 2) * MASK_W + MASK_W / 2] > 200, 'the stage mask holds the region');
});

await ok('the_jolt_is_the_release_draw', async () => {
  const pattern = freezePattern(5, 0.5, new Float64Array(PATTERN_SIZE));
  const end = pattern[2];
  assert.equal(jolted(pattern, end - 0.01, end - 0.001), -1, 'no jolt while held');
  assert.equal(jolted(pattern, end - 0.01, end), 0, 'the draw after the first hold shows the jolt');
  assert.equal(jolted(pattern, end, end + 0.01), -1, 'one jolt, not two');
  assert.equal(jolted(pattern, 0, 5), pattern[0] - 1, 'a long gap between draws jolts once, for the last');
});

await ok('a_neutral_v_holds_and_draws_nothing', async () => {
  const V = state.createV();
  assert.equal(holdOf(V), false);
  assert.equal(holdOf(null), false);
  for (const kind of KINDS) assert.equal(hitEnvelope(kind, 0.1, 0, 1), 0, 'no length, no strength');
  V.hit.kind = 'white';
  V.hit.age = 0.2;
  V.hit.dur = 1;
  assert.equal(holdOf(V), false, 'only a freeze holds');
  V.hit.kind = 'freeze';
  V.hit.dur = 0.5;
  V.hit.seed = 9;
  const pattern = freezePattern(9, 0.5, new Float64Array(PATTERN_SIZE));
  V.hit.age = pattern[1] + 0.001;
  assert.equal(holdOf(V), true);
  V.hit.age = 0.5;
  assert.equal(holdOf(V), false, 'nothing is held once the hit is over');
});

await ok('a_full_frame_hit_is_the_last_word_over_a_worlds_post_hook', async () => {
  // the stage's `full`: the strength of the kinds that set the frame's colour (white, black, plug, strobe, blackout)
  const stage = createHitStage(fakeParts());
  const V = state.createV();
  assert.equal(stage.uniforms.full?.value, 0, 'at rest');
  for (const kind of ['white', 'black', 'plug', 'strobe']) {
    V.hit.kind = kind;
    V.hit.dur = 1;
    V.hit.age = kind === 'white' ? 0.06 : 0.5;
    V.hit.k = 1;
    stage.update(V, {}, null);
    assert.ok(stage.uniforms.full.value > 0.5, `${kind}: ${stage.uniforms.full.value}`);
    assert.equal(stage.uniforms.full.value, Math.min(1, stage.strengths[kind].value));
  }
  V.hit.kind = 'tear';
  stage.update(V, {}, null);
  assert.equal(stage.uniforms.full.value, 0, 'a tear moves the picture, the world keeps its look');
  V.hit.kind = null;
  V.moment.kind = 'blackout';
  V.moment.dur = 2;
  V.moment.age = 1;
  V.moment.k = 1;
  stage.update(V, {}, null);
  assert.equal(stage.uniforms.full.value, 1, 'a blackout');
  // the chain's output under a world's hook: the hook is handed `full` and its answer is the output
  const { worldOutput } = await load('tsl/post.js');
  const pass = { op: 'composite' };
  const hook = (tex, full) => ({ op: 'haze', of: tex, full });
  assert.deepEqual(worldOutput({}, hook, pass, stage.uniforms.full), { op: 'haze', of: pass, full: stage.uniforms.full });
  // the haze world scales its colouring by 1 - full (0 at full = 1); the mirror world ignores `full`
  const { hazeKeep, createHazeHook } = await load('tsl/underwater.js');
  const { createMirrorHook } = await load('tsl/mirror.js');
  const num = (v) => ({ v, add: (o) => num(v + (o.v ?? o)), sub: (o) => num(v - (o.v ?? o)) });
  assert.equal(hazeKeep({ float: (x) => num(x) }, num(1)).v, 0, 'the haze term is 0 at full = 1');
  assert.equal(hazeKeep({ float: (x) => num(x) }, num(0)).v, 1, 'and whole at rest');
  // a recording S: every call and method returns a node that remembers its inputs
  const recorder = () => {
    const mk = (op, args) => new Proxy({ op, args }, { get: (t, k) => (k in t ? t[k] : k === 'then' || typeof k === 'symbol' ? undefined : /^[xyzwrgb]{1,3}$/.test(k) ? mk(k, [t]) : (...a) => mk(k, [t, ...a])) });
    const S = new Proxy({}, { get: (_, k) => (k === 'screenUV' ? mk('screenUV', []) : (...a) => mk(k, a)) });
    return S;
  };
  const refs = (node, target, seen = new Set()) => {
    if (node === target) return true;
    if (node === null || typeof node !== 'object' || seen.has(node)) return false;
    seen.add(node);
    return Object.values(node.args ?? node).some((x) => refs(x, target, seen));
  };
  const R = recorder();
  const parts = { h: R.n(), roll: R.n(), aspect: R.n(), time: R.n(), tint: R.n(), rich: R.n() };
  const full = { full: true };
  const tex = { sample: () => R.vec3() };
  assert.equal(refs(createHazeHook(R, { time: R.n(), colA: R.n(), colB: R.n(), light: R.n() })(tex, full), full), true, 'the haze depends on full');
  assert.equal(refs(createMirrorHook(R, parts)(tex, full), full), false, 'the mirror ignores full');
  // and the chain wires it so
  const src = (await import('node:fs')).readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/post.js', import.meta.url), 'utf8');
  assert.ok(/pipeline\.outputNode = worldOutput\(S, next, worldPass, hits\.uniforms\.full\)/.test(src), 'setWorld uses worldOutput');
});

await ok('the_flash_warp_covers_the_switch_then_fades_quickly', async () => {
  const { FLASH, flashEnvelope, flashLength } = hits;
  for (const switchAt of [0.3, 0.37, 0.45]) {
    const dur = flashLength(switchAt);
    // full from just before the switch until just after it: every draw of that window is white
    for (let age = switchAt - FLASH.leadS; age <= switchAt + FLASH.holdS + 1e-9; age += 1 / 240) {
      assert.equal(flashEnvelope(age, switchAt, dur), 1, `white at ${age} (switch ${switchAt})`);
    }
    assert.ok(flashEnvelope(switchAt - 0.3, switchAt, dur) < 0.9, 'it builds up before');
    assert.equal(flashEnvelope(0, switchAt, dur), 0);
    assert.equal(flashEnvelope(dur, switchAt, dur), 0);
    // the fade is quick: a quarter of a second, down to nothing, never rising again
    assert.equal(FLASH.fadeS, 0.25);
    let last = 1;
    for (let age = switchAt + FLASH.holdS; age < dur; age += 1 / 120) {
      const e = flashEnvelope(age, switchAt, dur);
      assert.ok(e <= last + 1e-12);
      last = e;
    }
    assert.ok(flashEnvelope(switchAt + FLASH.holdS + 0.5 * FLASH.fadeS, switchAt, dur) < 0.6);
  }
  // the stage draws it for a flash warp (white hit under `V.warp.kind` flash), at its own level
  const stage = createHitStage(fakeParts());
  const V = state.createV();
  V.level = 1;
  V.hit.kind = 'white'; V.hit.dur = flashLength(0.4); V.hit.k = 1; V.hit.seed = 1;
  V.warp.kind = 'flash'; V.warp.switchAt = 0.4; V.warp.dur = V.hit.dur;
  V.hit.age = 0.4;
  stage.update(V, {});
  assert.equal(stage.strengths.white.value, 1, 'the switch frame is white');
  // the same hit as a plain white keeps its own envelope (a fast in and a long tail)
  V.warp.kind = null;
  stage.update(V, {});
  assert.ok(stage.strengths.white.value < 1);
});

console.log(`voidgarden-hits: ${n} cases ok`);
