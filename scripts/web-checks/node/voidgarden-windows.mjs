/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the `windows` transition (themes/voidgarden/tsl/windows.js and its place among the VJ's warps): the windows
// of a warp, their timeline in beats, the camera's dive (at its end the nearest window covers the whole picture) and the
// conductor's forced warp (timed in beats, the world changing at once).
// Run: node voidgarden-windows.mjs
import assert from 'node:assert/strict';
import {
  FORMS, WINDOWS, inradiusOf, windowOutline, windowsCamera, windowsPlan, windowsTimeline,
} from '../../../bins/svolderd/web/themes/voidgarden/tsl/windows.js';
import { FRAME_WARPS, createVj } from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { WARPS } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { songOf, stepFeed } from './fixtures/vj-songs.mjs';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const BEAT = 0.5;
const DUR = WINDOWS.beats * BEAT;
const SW = WINDOWS.switchAt * BEAT;

ok('a_warp_has_three_to_six_windows_of_different_forms_the_nearest_the_biggest_and_last', () => {
  const counts = new Set();
  for (let seed = 0; seed < 300; seed++) {
    const p = windowsPlan(seed);
    counts.add(p.count);
    assert.equal(p.list.length, p.count);
    assert.equal(new Set(p.list.map((w) => w.form)).size, p.count, 'the forms differ');
    assert.equal(p.target, p.count - 1);
    const near = p.list[p.target];
    assert.ok(p.list.every((w, i) => i === p.target || (w.r < near.r && w.z < near.z)), `seed ${seed}: the nearest is the biggest`);
    for (let i = 1; i < p.target; i++) assert.ok(p.list[i].z >= p.list[i - 1].z, 'farthest first');
    for (const w of p.list) assert.ok(FORMS.includes(w.form) && Math.abs(w.x) < 1 && Math.abs(w.y) < 0.5, JSON.stringify(w));
  }
  assert.deepEqual([...counts].sort(), [3, 4, 5, 6]);
  assert.deepEqual(windowsPlan(7), windowsPlan(7));
  assert.notDeepEqual(windowsPlan(7).list[0], windowsPlan(8).list[0]);
});

ok('the_timeline_starts_plain_brings_one_window_a_beat_and_dives_to_the_end', () => {
  const t = windowsTimeline(0, DUR, SW, 6);
  assert.deepEqual([t.since, t.push, t.dim, t.dive, t.punch], [0, 0, 0, 0, 0]);
  assert.ok(windowsTimeline(SW, DUR, SW, 6).appear.every((a) => a === 0), 'nothing before the first beat');
  for (let i = 0; i < 6; i++) {
    assert.equal(windowsTimeline((i + 1) * BEAT - 0.01, DUR, SW, 6).appear[i], 0);
    assert.ok(windowsTimeline((i + 1) * BEAT + 0.1, DUR, SW, 6).appear[i] > 0.1);
  }
  const before = windowsTimeline(WINDOWS.dive * BEAT - 0.01, DUR, SW, 6);
  assert.equal(before.dive, 0);
  assert.ok(before.appear.every((a) => Math.abs(a - 1) < 0.02), 'all in before the dive');
  const end = windowsTimeline(DUR, DUR, SW, 6);
  assert.equal(end.dive, 1);
  assert.ok(end.punch < 1e-9);
  assert.ok(windowsTimeline((WINDOWS.dive + WINDOWS.diveLen / 2) * BEAT, DUR, SW, 6).punch > 0.99);
});

ok('at_the_end_of_the_dive_the_nearest_window_covers_the_picture_in_every_shape_and_size', () => {
  const end = windowsTimeline(DUR, DUR, SW, 6);
  for (const aspect of [16 / 9, 16 / 10, 390 / 844, 21 / 9]) {
    for (let seed = 0; seed < 60; seed++) {
      const plan = windowsPlan(seed);
      const w = plan.list[plan.target];
      const cam = windowsCamera(plan, end, aspect, 1);
      assert.ok(Math.abs(cam.fov - 50) < 1e-9, 'the punch is over');
      // the window's face at the end faces the camera, on its axis: the nearest edge reaches past the picture's corners
      // (the target's own world place: windowsCamera's end distance is from its centre)
      const r = w.r * Math.min(1, 0.35 + aspect * 0.45);
      const dist = cam.z - w.z;
      const reach = (inradiusOf(windowOutline(w.form, w.seed)) * r * (0.5 / Math.tan((25 * Math.PI) / 180))) / dist;
      assert.ok(reach > Math.hypot(aspect / 2, 0.5) * 1.05, `${aspect} seed ${seed} ${w.form}: reach ${reach}`);
    }
  }
});

ok('windows_is_a_warp_with_a_frame_stage_of_its_own', () => {
  assert.ok(WARPS.includes('windows'));
  assert.ok(FRAME_WARPS.includes('windows'), 'the weak tier sheds it');
});

/** A forced `warp:windows` over 120 bpm: what each warp was. */
function forced(afford) {
  const feed = createFeed({ force: { warp: 'windows' } });
  const vj = createVj({ force: { warp: 'windows' } });
  const out = [];
  let now = 0;
  let last = null;
  const jumps = [];
  const jump = (index, cover, kind) => {
    jumps.push(now);
    feed.director.jump(index, cover, null, kind ?? null);
  };
  const song = songOf('edm', { seed: 3, bars: 48 });
  for (const step of song.steps(30)) {
    now = step.t;
    stepFeed({ director: feed.director, vj }, step, { afford, jump });
    const W = vj.V.warp;
    if (W.kind && !last) out.push({ at: now, kind: W.kind, dur: W.dur, switchAt: W.switchAt, bpm: feed.director.state.bpm });
    last = W.kind;
  }
  return { out, jumps };
}

ok('a_forced_windows_warp_is_timed_in_beats_and_changes_the_world_at_its_start', () => {
  const { out, jumps } = forced({ drift: 1, vjfx: true });
  assert.ok(out.length >= 2, `${out.length}`);
  for (const w of out) {
    assert.equal(w.kind, 'windows');
    const beat = w.dur / WINDOWS.beats;
    assert.ok(Math.abs(beat - 60 / w.bpm) < 0.02 || beat === WINDOWS.beatS[0] || beat === WINDOWS.beatS[1], `${beat} at ${w.bpm}`);
    assert.ok(Math.abs(w.switchAt - beat / 2) < 1e-9);
    assert.ok(jumps.some((j) => j > w.at && j <= w.at + w.switchAt + 0.1), 'the world changed at the start');
  }
});

console.log(`voidgarden-windows: ${n} cases passed`);
