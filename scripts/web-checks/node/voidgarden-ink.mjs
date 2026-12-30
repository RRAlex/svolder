/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The ink between two scenes: its plan (layers/ink-plan.js), when the live VJ takes it (vj/conductor.js) and its layer's life
// (layers/ink.js), on songs of the fixtures and with stand-ins for the post chain. The passes themselves (tsl/ink.js) need a
// browser: voidgarden_ink.py. Run: `node scripts/web-checks/node/voidgarden-ink.mjs`.
import assert from 'node:assert/strict';
import { FRAME_WARPS } from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { WARPS, createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import {
  INK, SLOTS, beatOf, bigNow, createDrive, createInkTurn, drive, dropsOf, flushOf, inkColours, inkMoment,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/ink-plan.js';
import { LET_GO_S, inkLayer } from '../../../bins/svolderd/web/themes/voidgarden/layers/ink.js';
import { pickCity } from '../../../bins/svolderd/web/themes/voidgarden/layers/city-plan.js';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { heardOf, songOf } from './fixtures/vj-songs.mjs';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const FULL = Object.freeze({ drift: 1, vjfx: true });

// ---- the plan ----------------------------------------------------------------------------------------------------

ok('the_drops_are_a_function_of_the_seed_lie_in_the_picture_and_land_before_the_change', () => {
  const places = new Set();
  for (let seed = 0; seed < 400; seed++) {
    for (const lead of [INK.lead.long, INK.lead.short]) {
      const drops = dropsOf(seed, lead);
      assert.deepEqual(drops, dropsOf(seed, lead));
      assert.ok(drops.length >= 2 && drops.length <= SLOTS, `${drops.length} drops`);
      assert.equal(drops[0].beat, 0);
      for (const d of drops) {
        assert.ok(d.x >= 0.08 && d.x <= 0.92 && d.y >= 0.12 && d.y <= 0.86, `seed ${seed}: ${d.x} ${d.y}`);
        assert.ok(d.beat < lead, 'it lands before the hearts open');
      }
      assert.equal(drops.filter((d) => d.hue === 1).length, 1, 'one drop is in the new scene\'s colour');
      places.add(`${drops.length}:${drops[0].x.toFixed(2)}`);
    }
  }
  assert.ok(places.size > 40, `${places.size} layouts`);
});

ok('the_hearts_open_at_the_change_one_after_the_other_and_never_before', () => {
  const drops = dropsOf(5);
  const out = createDrive();
  for (let beat = 0; beat < 4; beat += 0.05) {
    drive(out, drops, beat, 4);
    for (let i = 0; i < SLOTS; i++) assert.equal(out.ink[i * 4 + 2], 0, `closed at beat ${beat}`);
    assert.equal(out.wash, 0);
  }
  drive(out, drops, 4.01, 4);
  assert.equal(out.ink[2], 1, 'the first is open on the beat');
  assert.equal(out.ink[6], 0, 'the second is not yet');
  drive(out, drops, 5.5, 4);
  for (let i = 0; i < drops.length; i++) assert.equal(out.ink[i * 4 + 2], 1);
});

ok('the_wash_carries_every_corner_off_the_picture_before_the_end_from_any_eye', () => {
  // a point of the old scene as near to the eye as the opened heart leaves the picture's farthest corner behind
  for (let seed = 0; seed < 200; seed++) {
    const eye = dropsOf(seed)[0];
    const far = Math.hypot(Math.max(eye.x, 1 - eye.x) * 1.78, Math.max(eye.y, 1 - eye.y));
    assert.ok(INK.open * 1.05 * flushOf(0, INK.out) > far, `seed ${seed}: ${(INK.open * flushOf()).toFixed(2)} of ${far.toFixed(2)}`);
  }
});

ok('a_step_of_the_plan_writes_in_place_and_every_number_is_finite', () => {
  const out = createDrive();
  const { ink, push, shape } = out;
  for (let seed = 0; seed < 40; seed++) {
    const drops = dropsOf(seed);
    for (let beat = 0; beat <= 10.5; beat += 1 / 16) {
      drive(out, drops, beat, 4, 1);
      assert.ok(out.ink === ink && out.push === push && out.shape === shape);
      for (const list of [ink, push, shape, out.eye]) for (const v of list) assert.ok(Number.isFinite(v));
    }
  }
});

ok('the_two_inks_are_colours_of_their_scenes_and_stand_apart', () => {
  const old = ['#2ee6a8', '#30d0e0', '#4060ff', '#001010'];
  const next = ['#ff4050', '#ff8040', '#d040c0', '#100010'];
  const [a, b] = inkColours(old, next);
  assert.ok(old.slice(0, 3).includes(a) && next.slice(0, 3).includes(b));
  assert.notEqual(a, old[0], 'not the colour the old scene is full of');
  assert.equal(inkColours(old, null).length, 2);
});

// ---- the choice --------------------------------------------------------------------------------------------------

/** A song through the feed's director and VJ: the inks begun and the changes; `ink` is what the layer would say. */
function walk(kind, {
  seed = 1, bars = 160, level = 1, afford = FULL, force = null, ink = null, at = null, still = null, score = null, watch = null,
} = {}) {
  const song = songOf(kind, { seed, bars });
  const feed = createFeed({ force });
  feed.director.state.seed = 100 + seed * 7;
  feed.vj.reseed(100 + seed * 7);
  const jumps = [];
  const inks = [];
  let changes = 0;
  let was = null;
  let now = null;
  for (const step of song.steps(30)) {
    const d = feed.director.state;
    const pause = still?.(step.t, now) === true;
    const events = feed.director.step(step.dt, { ...heardOf(step), pause });
    const said = at ? at(step.t, d, now) : ink;
    feed.vj.step(step.dt, {
      director: d, values: step.values, events, level, afford, ink: said, score: score?.(now) ?? null, wallMs: step.t * 1000,
      jump: (i, c, k) => { jumps.push({ at: step.t, beat: d.beat }); feed.director.jump(i, c, null, k ?? null); },
    });
    const { V } = feed.vj;
    const running = V.warp.kind ?? V.journey.kind;
    if (running && !was) {
      changes++;
      now = null;
      if (running === 'ink') {
        now = {
          at: step.t, beat: d.beat, switchAt: V.warp.switchAt, dur: V.warp.dur, seed: V.warp.seed, opened: false, ended: null, bpm: d.bpm,
        };
        inks.push(now);
      }
    }
    if (now && V.warp.kind === 'ink' && V.warp.switched) now.opened = true;
    if (now && was === 'ink' && running !== 'ink') now.ended ??= step.t;
    was = running;
    watch?.(now, feed.vj);
  }
  return { inks, changes, jumps };
}
const READY = Object.freeze({ ready: true, busy: false, lost: false });

ok('the_ink_is_a_warp_with_a_frame_stage_of_its_own', () => {
  assert.ok(WARPS.includes('ink'));
  assert.ok(FRAME_WARPS.includes('ink'), 'the weak tier sheds it');
});

ok('about_one_change_in_ten_is_ink', () => {
  let inks = 0;
  let changes = 0;
  for (let seed = 1; seed <= 16; seed++) {
    for (const kind of ['edm', 'dense']) {
      const said = { ready: true, busy: false, lost: false };
      const r = walk(kind, {
        seed, at: (t, d) => { said.busy = pickCity(d.seed, d.worldKind ?? 'ground').on; return said; },
      });
      inks += r.inks.length;
      changes += r.changes;
    }
  }
  const share = inks / changes;
  console.log(`  ${inks} of ${changes} changes (${(share * 100).toFixed(1)} %)`);
  assert.ok(share > 0.06 && share < 0.16, `${share}`);
});

ok('a_forced_ink_runs_whatever_the_budget_has_shed', () => {
  const shed = { ...FULL, vjfx: false };
  assert.ok(walk('edm', { bars: 40, force: { warp: 'ink' }, ink: READY, afford: shed }).inks.length > 0, 'the debug word shows it on a weak card too');
});

ok('a_forced_ink_starts_on_a_bar_line_opens_on_a_beat_and_changes_the_world_there', () => {
  const r = walk('edm', { bars: 64, force: { warp: 'ink' }, ink: READY });
  assert.ok(r.inks.length >= 2, `${r.inks.length}`);
  for (const w of r.inks) {
    assert.ok(w.beat % 4 < 0.2, `it starts at beat ${(w.beat % 4).toFixed(2)} of its bar`);
    const beat = (w.dur - w.switchAt) / INK.out;
    assert.ok(Math.abs(beat - beatOf(240 / w.bpm)) < 0.02, `${beat}`);
  }
  const done = r.inks.filter((w) => w.opened);
  for (const w of done) {
    assert.ok(r.jumps.some((j) => Math.abs(j.at - w.at - w.switchAt) < 0.1), 'the world changes as the hearts open');
    assert.ok(w.dur - w.switchAt > 2.2 && w.dur - w.switchAt < 4.6, `gone ${(w.dur - w.switchAt).toFixed(1)} s after`);
  }
});

ok('no_ink_while_it_is_not_ready_while_a_big_effect_runs_on_a_weak_machine_or_at_calm', () => {
  const none = [
    ['not ready', { ink: { ready: false, busy: false, lost: false } }], ['a big effect', { ink: { ready: true, busy: true, lost: false } }],
    ['weak', { ink: READY, afford: { drift: 0, vjfx: false } }], ['calm', { ink: READY, level: 0.5 }], ['still', { ink: READY, level: 0 }],
  ];
  // songs that do have an ink, each played again under every one of these
  const seeds = [];
  for (let seed = 1; seed <= 16 && seeds.length < 2; seed++) if (walk('dense', { seed, bars: 90, ink: READY }).inks.length) seeds.push(seed);
  assert.equal(seeds.length, 2, 'songs with an ink');
  for (const [label, opts] of none) {
    for (const seed of seeds) assert.equal(walk('dense', { seed, bars: 90, ...opts }).inks.length, 0, label);
  }
  assert.equal(bigNow({ city: true }), true);
  assert.equal(bigNow({ liquid: { shown: true } }), true);
  assert.equal(bigNow({ melt: { lifting: false, coming: true } }), true);
  assert.equal(bigNow({ city: false, liquid: { shown: false }, melt: { lifting: false, coming: false } }), false);
});

ok('an_ink_a_drop_puts_off_gives_its_turn_back', () => {
  // a drop lands while the first ink of the song is still on its way in
  let hit = null;
  let after = null;
  let opened = null;
  let held = null; // the turns in the beats before it opens
  const fell = { run: 1, fell: { on: true, no: 1, beat: 0 } };
  for (let seed = 1; seed <= 16 && !(after && opened); seed++) {
    hit = null;
    walk('dense', {
      seed, bars: 90, ink: READY,
      score: (now) => (now && !now.opened && !now.ended && !hit && !after ? ((hit = now), fell) : null),
      watch: (now, vj) => {
        if (now && !now.opened && !now.ended) held ??= { on: vj.shows.on, ...vj.shows.free };
        if (now === hit && hit && now.ended) after ??= { opened: now.opened, on: vj.shows.on, ink: vj.shows.free.ink, zoom: vj.shows.free.zoom };
      },
    });
    if (!opened) walk('dense', { seed, bars: 90, ink: READY, watch: (now, vj) => { if (now?.opened) opened ??= { on: vj.shows.on, free: vj.shows.free.ink }; } });
  }
  assert.ok(after && opened, 'an ink was put off, and one opened');
  assert.deepEqual(held, { on: 'ink', zoom: false, ink: false, lights: false, fold: false, cover: false }, 'on its way in: no other big show starts');
  assert.deepEqual(after, { opened: false, on: null, ink: true, zoom: true }, 'put off: the scene still has its big show to give');
  assert.deepEqual(opened, { on: 'ink', free: false }, 'opened: it was this scene\'s');
});

ok('the_draw_is_one_a_scene_and_the_same_for_the_same_track', () => {
  const a = createInkTurn({ seed: 5 });
  const b = createInkTurn({ seed: 5 });
  let yes = 0;
  for (let world = 0; world < 4000; world++) {
    const w = a.want(world);
    assert.equal(a.want(world), w, 'asked again it stands');
    assert.equal(b.want(world), w);
    if (w) yes++;
  }
  assert.ok(Math.abs(yes / 4000 - INK.share) < 0.02, `${yes / 4000}`);
  // after an ink the next scenes have none, whatever is drawn
  for (let world = 4000; world < 6000; world++) {
    if (!a.want(world)) continue;
    a.took();
    for (let k = 1; k <= INK.apart; k++) assert.equal(a.want(world + k), false, 'an ink again too soon');
    world += INK.apart;
  }
});

ok('a_pause_or_a_new_shape_before_the_change_lets_go_of_the_ink_and_keeps_the_world', () => {
  // (a pause as the page tells it: the director's `still`)
  const paused = walk('edm', { bars: 40, force: { warp: 'ink' }, ink: READY, still: (t, w) => w !== null && !w.opened && t > w.at + 0.6 && t < w.at + 3 });
  const first = paused.inks[0];
  assert.equal(first.opened, false);
  assert.ok(first.ended - first.at < 0.8, `gone after ${(first.ended - first.at).toFixed(2)} s`);
  assert.ok(!paused.jumps.some((j) => j.at > first.at && j.at < first.at + 3), 'the world stays');
  const said = { ready: true, busy: false, lost: false };
  const lost = walk('edm', {
    bars: 40, force: { warp: 'ink' }, at: (t, d, w) => { said.lost = w !== null && !w.opened && t > w.at + 0.6 && t < w.at + 1.2; return said; },
  });
  assert.equal(lost.inks[0].opened, false);
  assert.ok(!lost.jumps.some((j) => j.at > lost.inks[0].at && j.at < lost.inks[0].at + 1.2), 'the world stays');
  // after the change the ink plays to its end, music or not
  const late = walk('edm', { bars: 40, force: { warp: 'ink' }, ink: READY, still: (t, w) => w !== null && w.opened && t < w.at + w.dur });
  assert.ok(Math.abs(late.inks[0].ended - late.inks[0].at - late.inks[0].dur) < 0.2, 'to its end');
});

// ---- the layer ---------------------------------------------------------------------------------------------------

class Colour {
  set(v) { this.v = v; return this; }
}
/** The layer with a stand-in for the post chain: what it was told, how often passes were made and freed. */
function bench() {
  const log = { made: 0, freed: 0, quality: null, pass: null };
  const ctx = {
    T: { Color: Colour }, camera: { aspect: 1.78 }, city: false, liquid: { shown: false }, melt: { lifting: false, coming: false },
  };
  ctx.chain = {
    ink(state, quality) {
      if (!state) {
        log.freed++;
        log.pass = null;
        return;
      }
      if (!log.pass) {
        log.made++;
        log.quality = quality;
        log.pass = { ready: false, state: {}, probe: () => ({}) };
      }
      Object.assign(log.pass.state, state);
    },
    get inkPass() { return log.pass; },
  };
  const layer = inkLayer(ctx);
  const V = createV();
  const frame = {
    vj: V, dt: 1 / 60, u: { kick: 0 }, cam: { aspect: 1.78 }, cues: {}, budget: { drift: 1 }, palette: ['#2ee6a8', '#30d0e0', '#4060ff'], coming: () => ['#ff4050', '#ff8040', '#d040c0'],
  };
  const start = (seed = 9) => Object.assign(V.warp, { kind: 'ink', seed, age: 0, switchAt: 2, dur: 5.25, switched: false });
  const run = (seconds) => {
    for (let t = 0; t < seconds; t += frame.dt) {
      if (V.warp.kind) {
        V.warp.age += frame.dt;
        V.warp.switched = V.warp.age >= V.warp.switchAt;
        if (V.warp.age >= V.warp.dur) V.warp.kind = null;
      }
      layer.update(frame);
    }
  };
  return { log, ctx, layer, V, frame, start, run };
}

ok('the_passes_are_made_when_an_ink_is_planned_and_freed_after_it', () => {
  const b = bench();
  b.run(1);
  assert.equal(b.log.made, 0, 'a scene without an ink has nothing of it');
  b.V.ink = true;
  b.run(0.5);
  assert.equal(b.log.made, 1);
  assert.equal(b.ctx.ink.ready, false, 'not before they are compiled');
  assert.equal(b.log.pass.state.on, false, 'and nothing is drawn');
  b.log.pass.ready = true;
  b.run(0.1);
  assert.equal(b.ctx.ink.ready, true);
  b.start();
  b.run(3);
  assert.equal(b.log.pass.state.on, true);
  assert.equal(b.log.pass.state.drops.length >= 2, true);
  b.V.ink = false;
  b.run(3);
  assert.equal(b.log.freed, 1, 'freed at its end');
  b.V.ink = true;
  b.run(0.1);
  b.V.ink = false;
  b.run(0.1);
  assert.equal(b.log.freed, 2, 'and when the plan is dropped');
});

ok('an_ink_that_goes_early_thins_out_and_is_freed', () => {
  const b = bench();
  b.V.ink = true;
  b.run(0.1);
  b.log.pass.ready = true;
  b.start();
  b.run(1);
  b.V.warp.kind = null;
  b.V.ink = false;
  b.run(LET_GO_S.calm / 2);
  assert.ok(b.log.pass.state.hold > 0.3 && b.log.pass.state.hold < 0.7, `${b.log.pass.state.hold}`);
  assert.equal(b.log.pass.state.switched, false);
  b.run(LET_GO_S.calm);
  assert.equal(b.log.pass, null);
});

ok('a_new_shape_ends_it_a_new_size_does_not_and_a_plan_is_made_again', () => {
  const b = bench();
  b.V.ink = true;
  b.run(0.1);
  b.frame.cam.aspect = 1.2;
  b.run(0.1);
  assert.equal(b.log.made, 2, 'made again for the new shape');
  b.log.pass.ready = true;
  b.start();
  b.run(1);
  assert.equal(b.ctx.ink.lost, false);
  b.frame.cam.aspect = 1.201;
  b.run(0.1);
  assert.equal(b.ctx.ink.lost, false, 'the same shape');
  b.frame.cam.aspect = 1.78;
  b.run(0.05);
  assert.equal(b.ctx.ink.lost, true, 'the conductor is told');
  b.V.warp.kind = null;
  b.run(LET_GO_S.shape + 0.1);
  assert.equal(b.log.pass?.state.on ?? false, false, 'gone');
  // after the change the conductor's ink runs on: the layer lets go of its own and makes nothing more for it
  const c = bench();
  c.V.ink = true;
  c.run(0.1);
  c.log.pass.ready = true;
  c.start();
  c.V.ink = false;
  c.run(2.5);
  c.frame.cam.aspect = 1.2;
  c.run(LET_GO_S.shape + 0.5);
  assert.equal(c.V.warp.kind, 'ink');
  assert.equal(c.log.made, 1, 'not made again');
  assert.equal(c.log.pass, null, 'and freed');
});

ok('a_weak_machine_gets_the_light_form_and_a_still_is_a_function_of_its_time', () => {
  const b = bench();
  b.frame.budget.drift = 0.5;
  b.V.ink = true;
  b.run(0.1);
  assert.equal(b.log.quality, 'light');
  const W = {};
  assert.equal(inkMoment(W, 1, false), false);
  assert.equal(inkMoment(W, 3, true), true);
  const at = { ...W };
  inkMoment(W, 3, true);
  assert.deepEqual({ ...W }, at);
  inkMoment(W, 3, true, 19);
  assert.equal(W.seed, 19, 'a seed is an ink of its own');
  assert.notDeepEqual(dropsOf(19), dropsOf(20));
  assert.equal(inkMoment(W, at.dur + 0.1, true), true);
  assert.equal(W.kind, null, 'after its end the new scene is drawn with no ink');
});

ok('a_still_past_the_end_has_no_ink_whatever_moment_the_last_one_showed', () => {
  const b = bench();
  b.frame.whole = true;
  b.frame.vj = b.V;
  inkMoment(b.V.warp, 2.5, true, 7);
  b.run(0.04);
  assert.equal(b.log.pass?.state.on, true);
  inkMoment(b.V.warp, 5.4, false, 7);
  b.run(0.04);
  assert.equal(b.log.pass?.state.on ?? false, false);
});

console.log(`voidgarden-ink: ${n} cases passed`);
