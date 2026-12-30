// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the endless zoom (themes/voidgarden/vj/zoom.js and the conductor's hooks): the nest hands over with no jump
// and is never blown up, a fall belongs to one build in eight and to a pair of worlds that differ, nothing else plays in it, and
// every way it can end (the drop, one that comes early, none, a breakdown, silence, a pause, Calm, a new track, a gap) is its own.
// Songs are fixtures/vj-songs.mjs's. Run: node voidgarden-zoom.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allocations, helperBody, scanModule } from './fixtures/alloc-scan.mjs';
import { songOf } from './fixtures/vj-songs.mjs';
import { Features } from '../../../bins/svolderd/web/themes/voidgarden/features.js';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { kindsOf } from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { SCENE } from '../../../bins/svolderd/web/themes/voidgarden/vj/scenes.js';
import { middle } from '../../../bins/svolderd/web/themes/voidgarden/tsl/zoom.js';
import { bigEffect, liteOf, restAccents, zoomLayer } from '../../../bins/svolderd/web/themes/voidgarden/layers/zoom.js';
import { hashStr, mulberry } from '../../../bins/svolderd/web/themes/voidgarden/rng.js';
import {
  LEVELS, PLAIN, STEP, ZOOM, beginZoom, leaveZoom, restZoom, stepZoom, zoomPose, zoomStill, zoomSuits,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/zoom.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} is not ${b}`);
const ALL = Object.freeze({ drift: 1, vjfx: true });

// ---- the nest --------------------------------------------------------------------------------------------------

/** A state at `phase` in the fall. */
const at = (phase, more = {}) => Object.assign(beginZoom({}, { seed: 3 }), { phase, turn: 0.4, ...more });

ok('the_nest_hands_over_with_no_jump', () => {
  for (const whole of [1, 2, 5]) {
    const before = zoomPose(at(whole - 1e-6));
    const after = zoomPose(at(whole));
    // the copy that fills the screen is the scene behind the next one: upright, at its own size, with no glass left
    near(before.levels[0].scale, 1, 1e-5, 'its size');
    near(before.levels[0].angle, 0, 1e-5, 'its turn');
    near(before.levels[0].glass, 0, 1e-5, 'its glass');
    near(after.base.log, 0, 1e-5, 'the scene behind, its size');
    near(after.base.angle, 0, 1e-5, 'the scene behind, its turn');
    near(after.dim, 0, 1e-5, 'as bright as the copy was');
    for (let j = 1; j < LEVELS; j++) {
      for (const key of ['scale', 'angle', 'reach', 'glass']) near(before.levels[j][key], after.levels[j - 1][key], 1e-5, `copy ${j} ${key}`);
    }
    // and it goes on at the speed it came with
    const h = 1e-4;
    near(zoomPose(at(whole + h)).base.log / h, STEP, 0.01, 'its speed');
  }
});

ok('a_copy_is_never_blown_up_and_the_scene_behind_hardly', () => {
  let most = 0;
  for (let p = ZOOM.from; p < 6; p += 0.01) {
    const pose = zoomPose(at(p));
    for (const l of pose.levels) assert.ok(l.scale <= 1 + 1e-9, `a copy at ${l.scale}`);
    most = Math.max(most, Math.exp(pose.base.log));
  }
  assert.ok(most > 1.1 && most < 1.4, `the scene behind is drawn ${most} times its size at most`);
});

/** Whether the picture point under the screen point `(x, y)` (from the middle, heights) of the scene behind is inside it. */
const inside = (pose, aspect, x, y) => {
  const s = Math.exp(-pose.base.log);
  const c = Math.cos(-pose.base.angle);
  const k = Math.sin(-pose.base.angle);
  return Math.max(Math.abs((x * c - y * k) * s) / (aspect / 2), Math.abs((x * k + y * c) * s) / 0.5);
};

ok('the_turned_scene_still_fills_the_screen_until_a_copy_does', () => {
  for (const aspect of [16 / 9, 4 / 3]) {
    for (let p = 0; p < 4; p += 0.01) {
      const pose = zoomPose(at(p, { turn: ZOOM.turn[1] }));
      const over = Math.max(inside(pose, aspect, aspect / 2, 0.5), inside(pose, aspect, aspect / 2, -0.5));
      // (past its edge the picture is mirrored: a sliver of that, never a band)
      assert.ok(over < 1.06, `aspect ${aspect}, ${p}: a corner looks ${over} out`);
    }
  }
  // the rim of the copy that comes has left over the corners before it takes over
  const last = zoomPose(at(0.97)).levels[0];
  const corner = (2 ** (1 / 2.5)) / last.reach / last.scale;
  assert.ok(corner < 0.86, `a corner is ${corner} of the way to its rim`);
});

ok('the_fall_lunges_on_the_beat_and_hurries_with_the_tension', () => {
  const run = (tension, from = 40) => {
    const Z = beginZoom({}, { seed: 1 });
    const way = [];
    for (let i = 1; i <= from * 30; i++) {
      const was = Z.phase;
      stepZoom(Z, 1 / 60, { bpm: 120, beat: i / 30, tension, kick: 0 });
      way.push(Z.phase - was);
    }
    return { Z, way };
  };
  const slow = run(0, 10);
  const fast = run(1, 10);
  assert.ok(fast.Z.phase > slow.Z.phase * 3, `${fast.Z.phase} and ${slow.Z.phase}`);
  // the first quarter of a beat against its last
  const beat = fast.way.slice(-30);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  assert.ok(sum(beat.slice(0, 8)) > 2.5 * sum(beat.slice(-8)), 'the lunge');
  near(sum(beat), ZOOM.rate[1], 0.02, 'a beat is the rate');
  // time alone hurries it too: a build that never says so still falls
  assert.ok(sum(run(0, 44).way.slice(-30)) > 0.7 * ZOOM.rate[1], 'the time');
  // a held breath hangs it, and it goes on from there
  const { Z } = fast;
  const p = Z.phase;
  for (let i = 0; i < 60; i++) stepZoom(Z, 1 / 60, { bpm: 120, beat: i / 30, tension: 1, hush: true });
  const hung = Z.phase - p;
  assert.ok(hung < 0.5 * 2 * ZOOM.rate[1], `it hangs (${hung})`);
});

ok('every_way_out_ends_on_a_whole_picture', () => {
  for (const stage of ['throw', 'land', 'close']) {
    for (const p of [-2.9, -0.4, 0, 0.2, 0.7, 1.05, 3.5, 5.99]) {
      const Z = at(p, { push: 0.6 });
      const first = zoomPose(Z);
      leaveZoom(Z, stage);
      const then = zoomPose(Z);
      near(then.base.log, first.base.log, 1e-9, 'nothing jumps as it leaves');
      if (stage !== 'close') {
        const l = then.levels.find((x) => x.fresh);
        assert.ok(l && l.scale <= ZOOM.scale ** ZOOM.wait + 1e-9, `${stage} from ${p}: the copy that changes is small (${l?.scale})`);
      }
      let ended = false;
      let was = Z.phase;
      let log = then.base.log;
      for (let i = 0; i < 60 * 8 && !ended; i++) {
        const n0 = Math.floor(Math.max(0, was));
        ended = stepZoom(Z, 1 / 60, { bpm: 120, beat: i / 30, tension: 1 });
        const pose = zoomPose(Z);
        assert.ok(Number.isFinite(Z.phase) && Number.isFinite(pose.base.log));
        if (stage !== 'close') assert.ok(Z.phase >= was - 1e-6, `${stage} from ${p}: never back`);
        if (Math.floor(Math.max(0, Z.phase)) === n0) assert.ok(Math.abs(pose.base.log - log) < 0.12, `${stage} from ${p}: a step of ${pose.base.log - log}`);
        log = pose.base.log;
        was = Z.phase;
      }
      assert.ok(ended, `${stage} from ${p} ends`);
      const pose = zoomPose(Z);
      near(pose.base.log, 0, 1e-6, `${stage} from ${p}: the picture's own size`);
      near(pose.base.angle, 0, 1e-6, `${stage} from ${p}: upright`);
      assert.ok(pose.levels.every((l) => !l.on), `${stage} from ${p}: no glass left`);
      if (stage !== 'close') assert.equal(pose.fresh, true, 'the new scene is what is seen');
    }
  }
});

ok('a_picture_that_stood_at_the_change_still_throws', () => {
  const Z = beginZoom({}, { seed: 3 });
  Z.phase = 2.2;
  leaveZoom(Z, 'throw');
  stepZoom(Z, 6, { bpm: 128, beat: 0 });
  const pose = zoomPose(Z);
  assert.ok(Z.stageBeats < 0.25 && Z.phase < Z.last - 1, `${Z.stageBeats} beats of the throw are gone`);
  assert.ok(pose.levels.some((l) => l.on && l.fresh && l.scale < 0.4), 'the new scene is still small');
});

ok('a_still_is_its_time_alone', () => {
  const a = zoomStill(9.3, {});
  zoomStill(3, a);
  assert.deepEqual(zoomStill(9.3, a), zoomStill(9.3, {}));
  const seen = new Set();
  for (let t = 0; t < 18; t += 0.25) seen.add(zoomStill(t, {}).stage);
  assert.ok(seen.has('fall') && seen.has('throw') && seen.has(null));
});

ok('a_pair_differs_in_kind_and_colour_and_is_never_plain', () => {
  const here = { kind: 'data', colours: 'a' };
  assert.equal(zoomSuits(here, { kind: 'space', colours: 'b' }), true);
  assert.equal(zoomSuits(here, { kind: 'data', colours: 'b' }), false);
  assert.equal(zoomSuits(here, { kind: 'space', colours: 'a' }), false);
  assert.equal(zoomSuits(here, { kind: 'underwater', colours: 'b' }), false);
  assert.ok(PLAIN.includes('underwater') && PLAIN.includes('mirror'));
});

// ---- the live VJ -----------------------------------------------------------------------------------------------

const QUIET = Object.freeze({ loud: 0 });
/** A song through the real director and the live VJ. `hook(ctx)` may change a step's input (`ctx.input`) or what the director hears
 * (`ctx.heard`) once it sees `ctx.V`. Returns the falls (`{ from, to, stages, jump, here, next }`) and what else played. */
function walk({ song, seed = 12.34, force = null, level = 1, afford = ALL, busy = false, hook = null }) {
  const feed = createFeed({ force });
  const { director, vj } = feed;
  director.state.seed = seed;
  const { V } = vj;
  const falls = [];
  const jumps = [];
  const during = [];
  let coming = null;
  let fall = null;
  let barS = 0;
  let build = 0; // the first build: 1 while it runs
  let turn = null; // the show the first build's scene was brought in by or had
  for (const step of song.steps(30)) {
    const heard = { frame: step.frame, raw: step.raw, values: step.values, mute: false, pause: false };
    const input = { level, afford, busy, gapS: 0, zoomReady: undefined };
    hook?.({ V, heard, input, t: step.t, director, feed, fall });
    const evs = director.step(step.dt, { ...heard, now: step.t * 1000, offsetMs: 0 });
    if (input.extra) evs.push(input.extra);
    const d = director.state;
    barS = 240 / song.bpm;
    const here = { kind: d.worldKind ?? 'ground', colours: kindsOf(d.seed).colours };
    const barsNow = vj.scenes.bars;
    vj.step(step.dt, {
      ...input, director: d, values: heard.values, events: evs, wallMs: step.t * 1000,
      jump: (i, c) => {
        const w = d.worldAt(i);
        const j = { at: step.t, cover: c, bars: barsNow, part: V.part, here, next: { kind: w.kind, seed: w.seed, colours: kindsOf(w.seed).colours }, zoom: V.zoom.stage };
        jumps.push(j);
        if (fall) fall.jump = j;
        director.jump(i, c);
      },
    });
    const running = V.zoom.stage !== null;
    if (build === 0 && V.part === 'build') {
      build = 1;
      turn = vj.shows.on;
    }
    if (V.zoom.coming) coming = { seed: V.zoom.nextSeed, kind: V.zoom.nextKind };
    if (running && !fall) {
      fall = {
        from: step.t, waited: coming, stages: [], jump: null, bars: barsNow, at: d.beat, phase: 0,
      };
      falls.push(fall);
    }
    if (fall && running && fall.stages.at(-1)?.stage !== V.zoom.stage) {
      if (V.zoom.stage === 'throw') fall.thrown = barsNow;
      fall.stages.push({ beat: d.beat, long: V.zoom.long, stage: V.zoom.stage, at: step.t, part: V.part, pending: d.pending, phase: V.zoom.phase });
    }
    if (fall) fall.phase = Math.max(fall.phase, V.zoom.phase);
    if (running) {
      assert.equal(V.warp.kind, 'zoom', 'the fall holds the transition');
      for (const e of evs) if (e.type.startsWith('vj-') && !['vj-part', 'vj-accent', 'vj-prepare', 'vj-centre', 'vj-centre-warm'].includes(e.type)) during.push({ type: e.type, kind: e.kind ?? e.cat ?? null, at: step.t, stage: V.zoom.stage, jumped: jumps.at(-1)?.at === step.t });
      if (V.hit.kind || V.moment.kind || V.journey.kind || V.drift.on) during.push({ type: 'plays', kind: V.hit.kind ?? V.moment.kind ?? V.journey.kind, at: step.t, stage: V.zoom.stage });
    }
    if (!running && fall) {
      fall.to = step.t;
      assert.equal(V.warp.kind, null, 'the transition is let go');
      fall = null;
    }
  }
  return {
    falls, jumps, during, barS, V, feed, turn,
  };
}

/** The song's steps, its bar from `start` on again and again. */
function* patched(song, start, barS, rate) {
  const features = new Features();
  const dt = 1 / rate;
  for (let i = 1; i <= Math.floor(song.seconds * rate); i++) {
    const t = i * dt;
    const from = t < start ? t : start + ((t - start) % barS);
    const frame = { ...song.frameAt(from), t: t * 1000 };
    features.observe(frame);
    features.step(dt, { gate: 1, mute: false });
    yield {
      t, dt, frame, raw: features.raw, values: features.values,
    };
  }
}

const edm = (seed = 1, bars = 112) => songOf('edm', { seed, bars });
/** The first few falls the seeds draw: `{ seed, fall }` of a song. */
const found = [];
let changed = 0;
let fell = 0;
/** The tracks whose first build comes in a scene that is the ink's (vj/turns.js: one big show a scene). */
const inked = new Set();
const SEEDS = 44;
for (let s = 0; s < SEEDS; s++) {
  const r = walk({ song: edm(1 + (s % 5)), seed: 100 + s * 7.31 });
  const byDrop = r.jumps.filter((j) => j.part === 'build' || j.part === 'drop');
  changed += byDrop.length;
  fell += r.falls.filter((f) => f.jump).length;
  if (r.turn === 'ink') inked.add(s);
  if (r.falls.length) found.push({ s, song: 1 + (s % 5), seed: 100 + s * 7.31, r });
}

ok('one_build_in_four_draws_a_fall_and_a_build_that_draws_one_falls', () => {
  // the draw itself (the conductor's own stream, its first number), over many tracks
  const draws = (seed) => mulberry(hashStr(`vj-zoom:${seed}`))() < ZOOM.share;
  let hit = 0;
  for (let i = 0; i < 20000; i++) if (draws(i * 1.77 + 0.13)) hit++;
  near(hit / 20000, ZOOM.share, 0.01, 'the share');
  // and the tracks: those whose first build draws one are those that fall in it, but where the scene is the ink's
  const asked = Array.from({ length: SEEDS }, (_, s) => s).filter((s) => draws(100 + s * 7.31));
  const fallen = new Set(found.map((x) => x.s));
  console.log(`   ${found.reduce((a, x) => a + x.r.falls.length, 0)} falls, ${fell} that changed the world, in ${changed} changes at a build's end; ${asked.length} of ${SEEDS} tracks drew one`);
  assert.ok(asked.length >= 5 && asked.filter((s) => !fallen.has(s) && !inked.has(s)).length <= 1, `${asked} drew one, ${[...fallen]} fell, ${[...inked]} were the ink's`);
});

ok('a_fall_ends_in_a_throw_at_the_drop_and_the_world_changes_in_it', () => {
  const long = [];
  let young = 0;
  for (const { r, s } of found) {
    for (const f of r.falls) {
      assert.deepEqual(f.stages.map((x) => x.stage), ['fall', 'throw'], `track ${s}`);
      const bars = (f.stages[1].at - f.from) / r.barS;
      long.push(bars);
      assert.ok(bars > 2 && bars < 16, `track ${s}: it fell for ${bars} bars`);
      if (!f.jump) {
        young++;
        assert.ok(f.thrown < SCENE.dropBars, `the scene was ${f.thrown} bars old and stayed`);
        continue;
      }
      assert.equal(f.jump.cover, 'warp');
      near(f.jump.at, f.stages[1].at, 1e-9, 'as the throw began');
      assert.deepEqual(f.waited, { seed: f.jump.next.seed, kind: f.jump.next.kind }, 'the world whose compile the page is told to wait for is the one it goes to');
      const stands = (f.stages[1].beat + f.stages[1].long) % 4;
      assert.ok(stands < 0.05 || stands > 3.95, `the new scene stands on a bar line (${stands})`);
      assert.ok(f.stages[1].long >= ZOOM.throwIn[0] && f.stages[1].long <= ZOOM.throwIn[1], `after ${f.stages[1].long} beats`);
      assert.ok(f.stages[1].pending === 'drop' || f.stages[1].part === 'drop', 'it is the drop');
      assert.ok(f.stages[1].phase > 0.5, `it fell a way (${f.stages[1].phase})`);
      assert.ok(zoomSuits(f.jump.here, f.jump.next), `${JSON.stringify(f.jump.here)} to ${JSON.stringify(f.jump.next)}`);
      assert.ok(f.jump.bars >= SCENE.dropBars && f.jump.bars < SCENE.maxBars, `after ${f.jump.bars} bars`);
    }
  }
  console.log(`   ${long.map((b) => b.toFixed(1)).join(' ')} bars; ${young} threw the scene itself`);
  assert.ok(long.length > young, 'most change the world');
});

const one = found[0];
const again = (more) => walk({ song: edm(one.song), seed: one.seed, ...more });

ok('nothing_else_plays_in_a_fall', () => {
  for (const { r, s } of found) {
    // (the swing the drop owes the new world comes at the switch, in the pictures that show it)
    const bad = r.during.filter((e) => !(e.type === 'vj-warp' && e.kind === 'zoom') && !(e.type === 'vj-swap' && e.jumped) && !(e.type === 'vj-swap' && e.stage === 'throw'));
    assert.deepEqual(bad.map((e) => `${e.type}:${e.kind}@${e.at.toFixed(1)}`), [], `track ${s}`);
  }
  // not even with a section starting on every step of it, each of which may bring a hit
  const r = again({ hook: ({ V, input }) => { if (V.zoom.stage === 'fall') input.extra = { type: 'section', section: 'groove' }; } });
  assert.ok(r.falls.length > 0);
  assert.deepEqual(r.during.filter((e) => e.type === 'vj-hit' || e.type === 'plays'), [], 'sections in the fall');
});

ok('it_is_never_picked_at_calm_or_still_or_short_of_budget_or_beside_another_big_effect', () => {
  assert.ok(again({}).falls.length > 0, 'the track falls');
  assert.equal(again({ level: 0.5 }).falls.length, 0, 'Calm');
  assert.equal(again({ level: 0 }).falls.length, 0, 'Still');
  assert.equal(again({ afford: { drift: 1, vjfx: false } }).falls.length, 0, 'the budget');
  assert.equal(again({ busy: true }).falls.length, 0, 'a city, blobs or a melt');
  assert.equal(again({ hook: ({ input }) => { input.zoomReady = false; } }).falls.length, 0, 'the pass is not compiled');
});

/** What happens to the first fall once it is `after` seconds old. */
const meanwhile = (after, change) => {
  let since = null;
  return ({ V, t, ...more }) => {
    if (since === null && V.zoom.stage === 'fall') since = t;
    if (since !== null && t - since > after) change({ V, t, since, ...more });
  };
};
const first = (r) => r.falls[0];

ok('a_breakdown_silence_a_pause_and_calm_close_the_glass_and_keep_the_world', () => {
  const cases = {
    silence: ({ heard }) => { heard.values = Object.assign(Object.create(heard.values), QUIET); },
    pause: ({ heard }) => { heard.pause = true; },
    calm: ({ input }) => { input.level = 0.5; },
  };
  for (const [name, change] of Object.entries(cases)) {
    const f = first(again({ hook: meanwhile(4, change) }));
    assert.deepEqual(f.stages.map((x) => x.stage), ['fall', 'close'], name);
    assert.equal(f.jump, null, `${name}: the world stays`);
    assert.ok(f.to - f.stages[1].at < 4, `${name}: it is gone in ${f.to - f.stages[1].at} s`);
    assert.ok(f.stages[1].at - f.from < 4 + ZOOM.hushS + 0.6, `${name}: it closes soon`);
  }
});

ok('a_breath_of_silence_before_the_drop_only_hangs_it', () => {
  const f = first(again({ hook: meanwhile(4, ({ heard, t, since }) => { if (t - since < 4 + ZOOM.hushS - 0.3) heard.values = Object.assign(Object.create(heard.values), QUIET); }) }));
  assert.deepEqual(f.stages.map((x) => x.stage), ['fall', 'throw']);
});

ok('a_drop_that_comes_early_throws_at_once', () => {
  for (const after of [0.2, 1.5, 5]) {
    let done = false;
    const f = first(again({ hook: meanwhile(after, ({ director, V }) => { if (V.zoom.stage === 'fall' && !done) { director.state.pending = 'drop'; done = false; } }) }));
    const thrown = f.stages.find((x) => x.stage === 'throw');
    assert.ok(thrown, `after ${after} s`);
    assert.equal(f.jump !== null, f.thrown >= SCENE.minBars[0], `after ${after} s: the world changes only in a scene ${f.thrown} bars old`);
  }
});

ok('a_gap_a_still_page_and_a_new_track_end_it_at_once', () => {
  const gap = first(again({ hook: meanwhile(4, ({ input, t, since }) => { if (t - since < 4.05) input.gapS = 20; }) }));
  assert.ok(gap.to - gap.from < 4.2 && gap.jump === null, 'a page hidden and shown');
  const still = first(again({ hook: meanwhile(4, ({ input }) => { input.level = 0; }) }));
  assert.ok(still.to - still.from < 4.2 && still.jump === null, 'Still');
  let told = false;
  const track = first(again({ hook: meanwhile(4, ({ director }) => { if (!told) director.track('another', 'track'); told = true; }) }));
  assert.equal(track.stages[1]?.stage ?? 'none', 'close', 'a new track closes it under its fade');
});

ok('a_build_that_never_drops_lets_the_new_scene_down_softly', () => {
  // the build goes on for ever: one of its bars again and again
  const song = edm(one.song);
  const { from } = first(again({}));
  const barS = 240 / song.bpm;
  const start = (Math.floor(from / barS) + 2) * barS;
  const endless = { ...song, steps: (rate) => patched(song, start, barS, rate) };
  const f = first(walk({ song: endless, seed: one.seed }));
  assert.deepEqual(f.stages.map((x) => x.stage), ['fall', 'land'], JSON.stringify(f.stages));
  assert.ok(f.jump && f.jump.bars < SCENE.maxBars, `the world changed, after ${f.jump?.bars} bars`);
});

ok('the_debug_word_falls_in_any_music_and_throws', () => {
  const r = walk({ song: songOf('flat', { bars: 40 }), force: { warp: 'zoom' } });
  assert.ok(r.falls.length >= 2, `${r.falls.length} falls`);
  assert.deepEqual(r.falls[0].stages.map((x) => x.stage), ['fall', 'throw']);
  assert.ok(r.falls[0].jump, 'and changes the world');
});

ok('the_visit_s_other_effects_and_the_budget_are_read_as_they_are', () => {
  assert.equal(bigEffect({}), false);
  assert.equal(bigEffect(undefined), false);
  for (const ctx of [{ city: true }, { liquid: { shown: true } }, { melt: { lifting: true } }, { melt: { coming: true } }]) assert.equal(bigEffect(ctx), true, JSON.stringify(ctx));
  assert.equal(liteOf({ drift: 1, post: 1, bloom2: true }), false);
  for (const less of [{ drift: 0.5 }, { post: 0.5 }, { bloom2: false }]) assert.equal(liteOf({ drift: 1, post: 1, bloom2: true, ...less }), true, JSON.stringify(less));
  // the accents make way, what a weak link does to the picture stays
  const levels = () => ({ strengths: { barcode: 1, lens: 1, vhs: 1, mosh: 0.6, sort: 0.4, bloom: 0.8 }, lenses: [{ amt: 1 }] });
  const signal = { vhs: 0.3, block: 0, sort: 0 };
  assert.deepEqual(restAccents(levels(), 1, signal), { strengths: { barcode: 0, lens: 0, vhs: 0.3, mosh: 0, sort: 0, bloom: 0.8 }, lenses: [{ amt: 0 }] });
  assert.deepEqual(restAccents(levels(), 0, signal), levels());
});

ok('the_layer_hands_the_pass_a_fall_and_lets_it_go_and_takes_a_state_with_none', () => {
  const given = [];
  const colour = { value: {} };
  const ctx = { T: { Group: class {} }, u: { colA: colour, colB: colour, colAccent: colour }, chain: { zoom: (z) => given.push(z && z.on) } };
  const layer = zoomLayer(ctx);
  for (const vj of [null, undefined, { level: 1 }, { level: 0, zoom: { stage: 'fall' } }]) layer.update({ vj, dt: 0.1 });
  assert.deepEqual([given, ctx.zoomFalls, ctx.zoomRest], [[], false, 0], 'no fall, no pass');
  layer.update({ dt: 0.1, vj: { level: 1, warp: {}, zoom: { stage: null, coming: true } } });
  layer.update({ dt: 0.1, vj: { level: 1, warp: {}, zoom: { stage: 'fall', coming: false } } });
  assert.ok(ctx.zoomFalls && ctx.zoomRest > 0);
  layer.update({ dt: 1, vj: { level: 1, warp: {}, zoom: { stage: null, coming: false } } });
  layer.update({ dt: 1, vj: { level: 1, warp: {}, zoom: { stage: null, coming: false } } });
  assert.deepEqual([given, ctx.zoomFalls, ctx.zoomRest], [[false, true, null], false, 0], 'made while one comes, drawn in it, let go once');
});

ok('the_middle_of_a_fall_moves_by_time_and_a_still_has_it_at_once', () => {
  const colour = { value: {} };
  const seen = [];
  const ctx = { T: { Group: class {} }, u: { colA: colour, colB: colour, colAccent: colour }, chain: { zoom: (z) => z && seen.push(z.dt) } };
  const layer = zoomLayer(ctx);
  const vj = { level: 1, warp: {}, zoom: { stage: 'fall', coming: false } };
  for (const frame of [{ dt: 1 / 60 }, { dt: 1 / 30 }, { dt: 0 }, { dt: 0, whole: true }]) layer.update({ ...frame, vj });
  assert.deepEqual(seen, [1 / 60, 1 / 30, 0, Infinity]);
  const after = (dt, frames) => { let v = 0; for (let i = 0; i < frames; i++) v = middle(v, 1, dt); return v; };
  near(after(1 / 30, 30), after(1 / 120, 120), 1e-9, 'as far after a second at any pace');
  assert.deepEqual([middle(0.2, 0.5, 0), middle(0.2, 0.5, Infinity), middle(null, 0.5, 0)], [0.2, 0.5, 0.5]);
});

ok('a_frame_of_a_fall_allocates_nothing', () => {
  const read = (name) => readFileSync(new URL(`../../../bins/svolderd/web/themes/voidgarden/${name}`, import.meta.url), 'utf8');
  const found = scanModule(read('layers/zoom.js'), ['bigEffect', 'restAccents'], { min: 1 });
  for (const [file, names] of [['vj/zoom.js', ['stepZoom', 'zoomPose', 'behind', 'throwNow']], ['vj/conductor.js', ['zoomStep', 'zoomForced']],
    ['tsl/zoom.js', ['update', 'heldOf', 'pass', 'blurOf']]]) {
    const src = read(file);
    for (const name of names) {
      const body = helperBody(src, name);
      if (body === null) found.push(`${file}: ${name} not found`);
      else for (const w of allocations(body)) found.push(`${file}: ${w} in ${name}`);
    }
  }
  // the pass's own two methods of a frame
  for (const name of ['before', 'draw']) {
    const body = new RegExp(`^ {4}${name}\\(.*\\{\\n([\\s\\S]*?)^ {4}\\},$`, 'm').exec(read('tsl/zoom.js'))?.[1];
    if (!body) found.push(`${name} not found`);
    else for (const w of allocations(body)) found.push(`${w} in ${name}`);
  }
  assert.deepEqual(found, []);
});

ok('the_light_at_the_heart_grows_with_the_build_and_goes_with_the_throw', () => {
  const Z = beginZoom(restZoom({}), { seed: 3 });
  const input = { bpm: 120, beat: 0, tension: 0, kick: 0, hush: false };
  const run = (beats, tension) => {
    for (let i = 0; i < beats * 30; i++) { input.beat += 1 / 30; input.tension = tension; stepZoom(Z, 1 / 60, input); }
    return Z.heat;
  };
  assert.equal(Z.heat, 0, 'none before it opens');
  const [early, late] = [run(4, 0), run(10, 1)];
  assert.ok(early > 0.05 && early < ZOOM.heat[1] / 2 && late > 0.85 && late <= ZOOM.heat[1], `${early} then ${late}`);
  leaveZoom(Z, 'throw');
  assert.ok(run(1.6, 1) < late * 0.1, `gone as the new scene stands: ${Z.heat}`);
  assert.equal(restZoom(Z).heat, 0);
});

ok('at_rest_the_state_draws_nothing', () => {
  const pose = zoomPose(restZoom({}));
  assert.ok(pose.levels.every((l) => !l.on) && pose.base.log === 0);
});

// ---- the pass --------------------------------------------------------------------------------------------------

/** The pass's shaders as three writes them for a renderer, built with no GPU: `[name, fragment shader]` each. */
async function shadersOf({ lite, webgl }) {
  globalThis.self ??= globalThis;
  const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
  const T = await import(`${WEB}vendor/three.webgpu.js`);
  const S = await import(`${WEB}vendor/three.tsl.js`);
  const { createZoom } = await import(`${WEB}tsl/zoom.js`);
  const canvas = { width: 64, height: 36, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null };
  const renderer = new T.WebGPURenderer({ canvas, forceWebGL: webgl });
  renderer.hasFeature = () => true;
  renderer._bindings = { getSharedBindGroup: (group) => group };
  const picture = new T.RenderTarget(64, 36);
  picture.depthTexture = new T.DepthTexture(64, 36);
  const pass = createZoom(T, S, { camera: new T.PerspectiveCamera(60, 1.7, 0.1, 500), lite });
  const quads = new Set();
  const { render } = T.QuadMesh.prototype;
  T.QuadMesh.prototype.render = function keep() { quads.add(this); };
  for (const step of pass.warmSteps({ setRenderTarget() {} }, picture, picture.depthTexture)) step();
  T.QuadMesh.prototype.render = render;
  return [...quads].map((quad) => {
    const builder = renderer.backend.createNodeBuilder(quad, renderer);
    Object.assign(builder, { camera: quad.camera, scene: new T.Scene(), material: quad.material });
    builder.build();
    return [quad.material.name, builder.fragmentShader];
  });
}

/** The variables a WGSL main reads in a place where no assignment before it is sure to have run (a node first met inside a branch and
 * used outside it: three assigns it only there). */
function unset(code) {
  const scopes = [new Set()];
  const bad = [];
  for (const raw of code.slice(code.indexOf('fn main')).split('\n')) {
    const line = raw.trim();
    const set = /^(nodeVar\w+)(\.\w+)?\s*=(.*)/.exec(line);
    for (const name of (set ? set[3] : line).match(/nodeVar\w+/g) ?? []) if (!scopes.some((s) => s.has(name))) bad.push(line);
    if (set) scopes.at(-1).add(set[1]);
    for (const ch of line) {
      if (ch === '{') scopes.push(new Set());
      else if (ch === '}' && scopes.length > 1) scopes.pop();
    }
  }
  return bad;
}

const built = {};
for (const lite of [false, true]) for (const webgl of [false, true]) built[`${webgl ? 'webgl2' : 'webgpu'}${lite ? ' lite' : ''}`] = await shadersOf({ lite, webgl });

ok('the_shaders_build_for_both_renderers_and_set_what_they_read', () => {
  // (the reader itself: a variable set in one branch only and read after it)
  assert.equal(unset('fn main() {\nif ( a ) {\nnodeVar1 = 1.0;\n}\nnodeVar2 = nodeVar1;\n}').length, 1);
  assert.equal(unset('fn main() {\nnodeVar1 = 1.0;\nif ( a ) {\nnodeVar2 = nodeVar1;\n}\n}').length, 0);
  for (const [cell, list] of Object.entries(built)) {
    assert.equal(list.length, cell.endsWith('lite') ? 4 : 6, `${cell}: its materials`);
    for (const [name, code] of list) {
      assert.ok(code.length > 500 && !/undefined|NaN/.test(code), `${cell}: ${name}`);
      if (cell.startsWith('webgpu')) assert.deepEqual(unset(code), [], `${cell}: ${name}`);
      const textures = new Set(code.match(/(?:sampler2D|texture_2d<f32>|texture_depth_2d)/g) ? code.match(/(?:uniform (?:highp )?sampler2D \w+|var \w+ : texture_(?:2d<f32>|depth_2d))/g) : []);
      assert.ok(textures.size <= 2, `${cell}: ${name} reads ${textures.size} textures`);
    }
  }
});

console.log(`${n} cases`);
