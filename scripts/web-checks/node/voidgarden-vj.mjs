/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the live VJ's brain (0.43.0 task 1.2, themes/voidgarden/vj/{grammar,surprise,memory,
// conductor}.js): the song's parts and tension, what a drop, a section and a groove spend, the crazy
// moments' rules (one at a time, never two in a row, never during a drift), Calm and Still, the shed
// rungs, silence, a step gap, the same timeline at every step rate, six simulated hours of tracks, and
// the fresh-first memory with its rare specials and its bad storage. The songs are fixtures/vj-songs.mjs's.
// Run: node voidgarden-vj.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KEY, createMemory } from '../../../bins/svolderd/web/themes/voidgarden/vj/memory.js';
import { CATEGORIES } from '../../../bins/svolderd/web/themes/voidgarden/vj/categories.js';
import {
  TUNING, createVj, kindsOf,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js';
import { planDrop } from '../../../bins/svolderd/web/themes/voidgarden/vj/surprise.js';
import { mulberry } from '../../../bins/svolderd/web/themes/voidgarden/rng.js';
import { FLASH, flashEnvelope, flashLength } from '../../../bins/svolderd/web/themes/voidgarden/tsl/hits.js';
import { SCENE } from '../../../bins/svolderd/web/themes/voidgarden/vj/scenes.js';
import { HEAVY, HITS, JERKY, RARE, createV } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { levelOf } from '../../../bins/svolderd/web/themes/voidgarden/layers/light-rig.js';
import { createFeed, drewOf } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { INK } from '../../../bins/svolderd/web/themes/voidgarden/layers/ink-plan.js';
import { MIX, heardOf, songOf } from './fixtures/vj-songs.mjs';
import { allocations, helperBody } from './fixtures/alloc-scan.mjs';
import { cases, n } from './tally.mjs';

const only = process.argv[2];
const { ok } = cases(only);

const ALL = Object.freeze({ drift: 1, vjfx: true });
const SHED = Object.freeze({ drift: 0, vjfx: false });
const TUNING0 = JSON.stringify(TUNING);
/** Run `fn` with `tune` applied to the tuning table, then put the table back. */
function tuned(tune, fn) {
  Object.assign(TUNING, tune);
  try { return fn(); } finally { Object.assign(TUNING, JSON.parse(TUNING0)); }
}
/** The tuning that makes every chance a certainty and the budget deep (for the rules' invariants). */
const BOLD = {
  cap: 99, start: 99, momentMeanS: 15, dropHit: 1, sectionHit: 1, swapBase: 1, swapGain: 0, momentGapS: 0,
};

const kindOfEvent = (e) => e.kind ?? e.part ?? (e.cat ? `${e.cat}:${e.item}` : '');

/**
 * Plays `songs` (`{ kind, seed, bars }`, one after another; a new track from the second on) through the
 * real director and the live VJ at `rate` steps a second. `onStep(step, V, events)` runs after each VJ
 * step (V is the live state). Returns `{ feed, events: [{ at, ...event }], jumps, V, seconds }`.
 */
function walk(songs, {
  rate = 30, motion = 'full', afford = ALL, force = null, memory, wallMs = 0, seed = 12.34,
  onStep = null, pause = () => false, mute = () => false, gap = () => 0, worlds = null, far = () => false, score = null,
} = {}) {
  const feed = createFeed(memory ? { force, memory } : { force });
  const level = levelOf(motion);
  const events = [];
  const jumps = [];
  // `worlds` (`(index) -> kind`): the track's worlds set by hand, for the director's state and its jumps
  if (worlds) {
    feed.director.state.worldSeed = (w) => 5 + w * 1.3;
    feed.director.state.worldAt = (w) => ({ kind: worlds(w), seed: 5 + w * 1.3 });
  }
  const jump = (index, cover, kind) => {
    jumps.push({ index, cover, at: now });
    feed.director.jump(index, cover, null, kind ?? worlds?.(index) ?? null);
  };
  let T = 0;
  let now = 0;
  feed.director.state.seed = seed;
  songs.forEach((spec, i) => {
    const song = songOf(spec.kind, { seed: spec.seed ?? 1, bars: spec.bars ?? null });
    if (i > 0) feed.director.track(`track ${i}`, `artist ${spec.seed ?? i}`);
    for (const step of song.steps(rate)) {
      const t = T + step.t;
      now = t;
      const dt = step.dt + gap(t);
      const evs = feed.director.step(dt, {
        frame: step.frame, raw: step.raw, values: step.values, now: t * 1000, offsetMs: 0,
        mute: mute(t), pause: pause(t),
      });
      feed.vj.step(dt, {
        director: feed.director.state, values: step.values, events: evs, level, afford,
        wallMs: wallMs + t * 1000, jump, far: far(t), score: score?.(feed.director.state) ?? null,
      });
      for (const e of evs) events.push({ at: t, ...e });
      onStep?.({ t, dt, step, feed }, feed.vj.V, evs);
    }
    T += song.seconds;
  });
  return { feed, events, jumps, V: feed.vj.V, seconds: T };
}

const spends = (events) => events.filter((e) => ['vj-swap', 'vj-moment', 'vj-hit', 'vj-warp', 'vj-journey'].includes(e.type));
const of = (events, type) => events.filter((e) => e.type === type);

// ---- parts, tension -------------------------------------------------------------------------------

ok('parts_follow_an_edm_song', () => {
  const r = walk([{ kind: 'edm', seed: 3 }]);
  const parts = of(r.events, 'vj-part').map((e) => e.part);
  assert.deepEqual(parts, ['break', 'build', 'drop', 'groove', 'build', 'break', 'drop', 'groove'].slice(0, parts.length));
  assert.equal(parts[0], 'break', 'an intro is a break');
  assert.ok(parts.includes('build') && parts.includes('drop') && parts.includes('groove'));
  assert.ok(!parts.includes('newtrack'), 'no reseed, no new track');
  // a drop lasts 4 bars, then the groove
  const at = (part, from = 0) => of(r.events, 'vj-part').filter((e) => e.part === part && e.at >= from)[0].at;
  const drop = at('drop');
  const bar = (60 / songOf('edm', { seed: 3 }).bpm) * 4;
  assert.ok(Math.abs(at('groove', drop) - drop - 4 * bar) < 0.5, 'the drop is 4 bars');
});

ok('tension_rises_through_a_build', () => {
  const samples = [];
  walk([{ kind: 'edm', seed: 3 }], {
    onStep: ({ t }, V) => { if (V.part === 'build' && t < 100) samples.push([t, V.tension, V.drain]); },
  });
  assert.ok(samples.length > 300);
  const early = samples.filter(([t]) => t < samples[0][0] + 5);
  const late = samples.slice(-60);
  const mean = (a, i) => a.reduce((s, x) => s + x[i], 0) / a.length;
  assert.ok(mean(late, 1) > mean(early, 1) + 0.4, `tension ${mean(early, 1)} -> ${mean(late, 1)}`);
  assert.ok(Math.max(...samples.map((s) => s[1])) <= 1);
  for (let i = 30; i < samples.length; i++) assert.ok(samples[i][1] >= samples[i - 30][1] - 0.12, 'tension does not fall in a build');
  assert.ok(mean(late, 2) > 0.1 && mean(late, 2) <= 0.25 + 1e-9, `drain follows tension: ${mean(late, 2)}`);
  // and it drains back to nothing after the drop
  let after = null;
  walk([{ kind: 'edm', seed: 3 }], { onStep: ({ t }, V) => { if (t > 100 && t < 110) after = V.drain; } });
  assert.ok(after < 0.03, `drain eases to 0 after the build: ${after}`);
});

// ---- spending --------------------------------------------------------------------------------------

/** A director's state by hand, stepped at 30 a second: the section, the energy and the beat. */
function synth({ seed = 5, section = 'build', energy = 0.5, level = 1, afford = ALL, force = null } = {}) {
  const feed = createFeed({ force });
  const vj = feed.vj;
  const d = {
    seed, beat: 0, bpm: 120, section, peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => seed + w * 1.3,
  };
  const values = { loud: 0.6, flux: 0.2 };
  const jumps = [];
  const out = [];
  const run = (seconds, pre) => {
    for (let i = 0; i < Math.round(seconds * 30); i++) {
      d.beat += (1 / 30) * 2;
      const events = [];
      pre?.(events);
      vj.step(1 / 30, {
        director: d, values, events, level, afford, wallMs: 0, jump: (index, cover) => jumps.push({ index, cover, at: d.beat }),
      });
      for (const e of events) out.push({ at: d.beat, ...e });
    }
  };
  return { d, values, vj, run, jumps, out };
}

ok('drop_changes_world_and_swings', () => {
  const s = synth({ energy: 0.5 });
  s.run(34); // past its least (12 to 16 bars), short of the most (vj/scenes.js): the drop changes it
  const before = s.out.length;
  s.d.section = 'drop';
  s.run(0.03); // the one step the drop enters in (a drift's switch is 0.1 s after it starts)
  const mark = s.out.slice(before);
  assert.deepEqual(of(mark, 'vj-part').map((e) => e.part), ['drop']);
  assert.equal(of(mark, 'vj-swap').length, 0, 'the swing waits for the world it changes to');
  const warps = of(mark, 'vj-warp');
  assert.equal(warps.length, 1, 'a world change');
  assert.equal(s.vj.V.warp.kind, warps[0].kind);
  // the world changes at the warp's switch point, taking one of the next 4 worlds, with a cover
  s.run(3);
  assert.equal(s.jumps.length, 1);
  const swaps = of(s.out.slice(before), 'vj-swap');
  assert.equal(swaps.length, 2, 'a small drop swings 2 categories');
  assert.ok(swaps.every((e) => e.at === s.jumps[0].at), 'shown in the step the new world shows');
  assert.equal(new Set(swaps.map((e) => e.cat)).size, 2, 'two different categories');
  for (const e of swaps) assert.ok(CATEGORIES[e.cat].includes(e.item), `${e.item} is a ${e.cat}`);
  assert.ok(['warp', 'drift'].includes(s.jumps[0].cover));
  assert.equal(s.jumps[0].cover, warps[0].kind === 'drift' ? 'drift' : 'warp');
  assert.ok(s.jumps[0].index >= 1 && s.jumps[0].index <= 4, `world ${s.jumps[0].index}`);
});

/** The swaps of the drop that entered at `entry`: in its step, or, when it changes the world, in the step the new
 * world shows (the first jump after it). */
function swingAt(r, entry) {
  // a change started on the pending drop's downbeat runs into the drop: its switch may come after the entry
  const start = r.events.find((e) => e.at <= entry && entry - e.at <= 4.5 && (e.type === 'vj-warp' || e.type === 'vj-journey'));
  const jump = start && r.jumps.find((j) => j.at >= start.at);
  const at = jump && jump.at >= entry ? jump.at : entry;
  return of(r.events, 'vj-swap').filter((e) => e.at === at);
}

ok('big_drop_swings_three_or_more', () => {
  const dense = walk([{ kind: 'dense', seed: 1, bars: 16 }]);
  const entry = dense.events.find((e) => e.type === 'vj-part' && e.part === 'drop').at;
  const swaps = swingAt(dense, entry);
  assert.ok(swaps.length >= 3 && swaps.length <= 5, `a big drop swings ${swaps.length}`);
  assert.equal(new Set(swaps.map((e) => e.cat)).size, swaps.length);
  const edm = walk([{ kind: 'edm', seed: 3 }]);
  const first = edm.events.find((e) => e.type === 'vj-part' && e.part === 'drop').at;
  const sw = swingAt(edm, first).length;
  assert.ok(sw >= 3 && sw <= 5, `the edm's drop (energy over 0.7): ${sw}`);
  // a quieter drop later in a track is big when it is the loudest of the track so far (a drop that changes the
  // world shows its swing at the switch, within 3 s)
  const s = synth({ energy: 0.4 });
  s.d.section = 'drop';
  s.run(3);
  assert.equal(of(s.out, 'vj-swap').length, 2, 'the first, quiet drop: 2');
  s.d.section = 'break';
  s.run(5);
  s.d.groove.energy = 0.6;
  s.d.section = 'drop';
  const mark = s.out.length;
  s.run(3);
  const more = of(s.out.slice(mark), 'vj-swap').length;
  assert.ok(more >= 3, `a drop louder than the track's earlier one: ${more}`);
});

ok('a_lift_is_a_small_drop', () => {
  // (the scene clock held: a lift makes no world change of its own, and the clock's would hide a change of the lift's)
  const sceneWas = { minBars: SCENE.minBars, dropBars: SCENE.dropBars, maxBars: SCENE.maxBars };
  Object.assign(SCENE, { minBars: [999, 999], dropBars: 999, maxBars: 999 });
  try {
    // flat loudness: a build of 16 bars with no drop turns groove; then a peak and an energy rise of 0.15 over 4 bars
    const s = synth({ energy: 0.4, section: 'build' });
    s.run(40);
    assert.equal(s.vj.V.part, 'groove', 'a 16-bar build with no drop turns groove');
    const before = s.out.length;
    s.d.groove.energy = 0.4;
    s.run(8);
    assert.equal(s.out.slice(before).filter((e) => e.type === 'vj-part').length, 0, 'flat energy: no lift');
    const mark = s.out.length;
    for (let i = 0; i < 5; i++) {
      s.d.groove.energy += 0.05;
      s.run(2, (events) => events.push({ type: 'peak' }));
    }
    const got = s.out.slice(mark);
    assert.ok(of(got, 'vj-part').some((e) => e.part === 'drop'), 'a lift starts a small drop');
    assert.equal(of(got, 'vj-swap').filter((e) => of(got, 'vj-part').some((p) => p.at === e.at && p.part === 'drop')).length, 2, 'a lift swings 2');
    assert.equal(of(got, 'vj-warp').length + of(got, 'vj-journey').length, 0, 'and changes no world');
    s.run(10);
    assert.equal(s.vj.V.part, 'groove', 'after 4 bars the groove again');
  } finally { Object.assign(SCENE, sceneWas); }
});

ok('groove_swaps_one_at_a_time', () => {
  const r = walk([{ kind: 'edm', seed: 3 }], { seed: 5 });
  const barS = (60 / songOf('edm', { seed: 3 }).bpm) * 4;
  const drops = of(r.events, 'vj-part').filter((e) => e.part === 'drop').map((e) => e.at);
  const swings = new Set(drops.flatMap((at) => swingAt(r, at)));
  const swaps = of(r.events, 'vj-swap').filter((e) => !swings.has(e) && !e.seq); // (a drop's sequence swaps on its own bars)
  assert.ok(swaps.length >= 3, `swaps in the groove: ${swaps.length}`);
  for (let i = 1; i < swaps.length; i++) {
    assert.ok(swaps[i].at - swaps[i - 1].at >= (TUNING.swapGapBars[0] - 0.2) * barS, 'swaps are at least 4 bars apart');
    assert.notEqual(swaps[i].at, swaps[i - 1].at, 'one at a time');
  }
  const kinds = new Set(swaps.map((e) => e.cat));
  assert.ok(kinds.size >= 2, 'different categories take turns');
});

ok('flat_track_still_varies_without_a_clock', () => {
  const swapsOf = (seed) => of(walk([{ kind: 'flat', seed: 1, bars: 320 }], { seed, rate: 12 }).events, 'vj-swap');
  const a = swapsOf(12.34);
  assert.ok(a.length >= 3, `a flat 10 minutes swaps ${a.length} times`);
  const gaps = a.slice(1).map((e, i) => e.at - a[i].at);
  const mean = gaps.reduce((s, x) => s + x, 0) / gaps.length;
  const sd = Math.sqrt(gaps.reduce((s, x) => s + (x - mean) ** 2, 0) / gaps.length);
  assert.ok(sd / mean > 0.3, `the gaps' spread is ${(sd / mean).toFixed(2)} of their mean`);
  const barS = (60 / songOf('flat', { seed: 1 }).bpm) * 4;
  assert.ok(new Set(gaps.map((g) => Math.round(g / barS))).size >= 4, 'no fixed number of bars');
  const b = swapsOf(47.5);
  const key = (list) => list.map((e) => `${e.cat}:${e.item}@${Math.round(e.at)}`).join(' ');
  assert.notEqual(key(a), key(b), 'two seeds differ');
  assert.notDeepEqual(a.map((e) => e.item), b.map((e) => e.item));
});

ok('silence_spends_nothing', () => {
  const silent = walk([{ kind: 'silence', seed: 1, bars: 160 }], { rate: 10 });
  assert.deepEqual(spends(silent.events), [], 'a silent song spends nothing');
  // paused and muted: nothing starts while the page is paused or muted, whatever the music
  for (const how of ['pause', 'mute']) {
    const window = [60, 200];
    const opts = { [how]: (t) => t >= window[0] && t < window[1] };
    let started = [];
    const r = tuned(BOLD, () => walk([{ kind: 'edm', seed: 3 }], opts));
    started = spends(r.events).filter((e) => e.at >= window[0] + 1 && e.at < window[1]);
    assert.deepEqual(started, [], `${how}: nothing spent while it lasts`);
    assert.ok(spends(r.events).length > 0, `${how}: and the music spends outside it`);
  }
});

ok('moments_keep_their_gap_and_never_overlap', () => {
  tuned(BOLD, () => {
    let moments = 0;
    for (const seed of [1, 2, 3, 4]) {
      const r = walk([{ kind: 'edm', seed, bars: 64 }], { seed: seed * 7.7 });
      moments += of(r.events, 'vj-moment').length;
    }
    assert.ok(moments >= 3, `the bold budget makes moments: ${moments}`);
  });
  // with the table's own gap: 20 s from the end of one moment to the start of the next
  tuned({ ...BOLD, momentGapS: 20 }, () => {
    const r = walk([{ kind: 'edm', seed: 2, bars: 64 }, { kind: 'edm', seed: 3, bars: 64 }]);
    const m = of(r.events, 'vj-moment').filter((e) => !e.seq); // (a drop's sequence has a moment every other bar)
    assert.ok(m.length >= 2, `moments: ${m.length}`);
    for (let i = 1; i < m.length; i++) assert.ok(m[i].at - m[i - 1].at >= 20 + 2, 'at least 20 s after the last one ended (2 s the least)');
  });
});

ok('at_most_one_moment_and_one_hit', () => {
  tuned(BOLD, () => {
    let seen = 0;
    for (const seed of [1, 2]) {
      walk([{ kind: 'edm', seed, bars: 64 }, { kind: 'dense', seed, bars: 24 }], {
        seed: seed * 3.3,
        onStep: (_, V, evs) => {
          const moments = of(evs, 'vj-moment').length;
          seen += moments + of(evs, 'vj-hit').length + of(evs, 'vj-warp').length + of(evs, 'vj-journey').length;
          const hits = of(evs, 'vj-hit').length;
          const warps = of(evs, 'vj-warp').length;
          assert.ok(moments <= 1 && hits <= 2 && warps <= 1, 'one of each per step (a flash warp is its hit)');
          if (warps) assert.ok(!moments && !V.moment.kind, 'a warp never overlaps a moment');
          if (moments) assert.ok(!V.warp.kind && !V.journey.kind, 'a moment never starts in a warp or a journey');
          const lens = (V.moment.kind ? 1 : 0) + (V.warp.kind ? 1 : 0) + (V.journey.kind ? 1 : 0);
          assert.ok(lens <= 1, 'the moment and the warp slots are never both in force');
        },
      });
    }
    assert.ok(seen >= 10, `the bold budget spends: ${seen}`);
  });
});

ok('no_moment_during_drift', () => {
  tuned(BOLD, () => {
    let drifts = 0;
    let moments = 0;
    for (const force of [{ warp: 'drift' }, { moment: 'drift' }, null]) {
      let before = false;
      walk([{ kind: 'edm', seed: 3, bars: 64 }, { kind: 'dense', seed: 2, bars: 24 }], {
        force,
        onStep: (_, V, evs) => {
          if (V.drift.on) drifts++;
          const started = of(evs, 'vj-moment');
          if (started.length) {
            moments++;
            assert.equal(before, false, `a ${started[0].kind} moment began during a drift`);
          }
          before = V.drift.on;
        },
      });
    }
    assert.ok(drifts > 100, `drifts ran: ${drifts}`);
    assert.ok(moments >= 3, `moments ran: ${moments}`);
  });
});

ok('calm_skips_jerky_and_halves', () => {
  tuned(BOLD, () => {
    const picked = { moment: new Set(), hit: new Set() };
    let ks = 0;
    for (const seed of [1, 2, 3]) {
      walk([{ kind: 'edm', seed, bars: 64 }, { kind: 'dense', seed, bars: 24 }], {
        motion: 'calm', seed: seed * 5.1,
        onStep: (_, V, evs) => {
          for (const e of of(evs, 'vj-moment')) { picked.moment.add(e.kind); assert.equal(V.moment.k, 0.5, 'half strength'); ks++; }
          for (const e of of(evs, 'vj-hit')) { picked.hit.add(e.kind); assert.ok(V.hit.k <= 0.5 || (e.kind === 'black' && V.warp.kind === 'dip'), `${e.kind} at ${V.hit.k}`); ks++; } // (a dip through black is as deep at Calm)
          for (const e of of(evs, 'vj-warp')) { assert.ok(V.warp.k <= 0.5); ks++; }
        },
      });
    }
    assert.ok(ks >= 5, `calm still spends: ${ks}`);
    for (const kind of [...picked.moment, ...picked.hit]) assert.ok(!JERKY.includes(kind), `calm picked ${kind}`);
    // forced: a jerky kind is held, the others last 1.5 x as long as at Full
    const durOf = (motion, kind, cat) => {
      let dur = null;
      walk([{ kind: 'edm', seed: 3, bars: 40 }], {
        motion, force: { [cat]: kind },
        onStep: (_, V) => { if (dur === null && V[cat].kind) dur = V[cat].dur; },
      });
      return dur;
    };
    assert.equal(durOf('calm', 'strobe', 'hit'), null, 'forced strobe is held by Calm');
    assert.equal(durOf('calm', 'stutter', 'moment'), null, 'forced stutter is held by Calm');
    assert.ok(durOf('full', 'strobe', 'hit') > 0);
    const full = durOf('full', 'black', 'hit');
    const calm = durOf('calm', 'black', 'hit');
    assert.ok(Math.abs(calm - 1.5 * full) < 1e-9, `a hit lasts 1.5 x in Calm: ${full} -> ${calm}`);
    const mf = durOf('full', 'bullet', 'moment');
    const mc = durOf('calm', 'bullet', 'moment');
    assert.ok(mc >= mf && mc <= 12 + 1e-9, `a moment is stretched in Calm: ${mf} -> ${mc}`);
  });
});

ok('warp_and_shatter_lengths_follow_the_look', () => {
  const grab = (force, cat, motion = 'full') => {
    let got = null;
    walk([{ kind: 'edm', seed: 3, bars: 40 }], {
      motion, force,
      onStep: (_, V) => { if (got === null && V[cat].kind) got = { ...V[cat] }; },
    });
    return got;
  };
  const bar = 240 / songOf('edm', { seed: 3 }).bpm;
  // streaks: fast in (the rise is the warp's own short length), slow out over about a bar after the switch
  const st = grab({ warp: 'streaks' }, 'warp');
  assert.ok(st.switchAt >= 0.7 && st.switchAt <= 1.1 + 1e-9, `streaks rise ${st.switchAt}`);
  assert.ok(Math.abs(st.dur - st.switchAt - Math.min(bar, 3.5)) < 1e-9, `streaks ease out over a bar: ${st.dur - st.switchAt} vs ${bar}`);
  // flash: white from just before the switch to just after it, then a quarter of a second of fade
  const fl = grab({ warp: 'flash' }, 'warp');
  assert.ok(Math.abs(fl.dur - flashLength(fl.switchAt)) < 1e-9);
  assert.ok(Math.abs(fl.dur - (fl.switchAt + FLASH.holdS + FLASH.fadeS)) < 1e-9);
  assert.equal(FLASH.fadeS, 0.25);
  // a shatter is long enough for its cracks and its fall
  const sh = grab({ moment: 'shatter' }, 'moment');
  assert.ok(sh.dur >= 3.4 - 1e-9, `shatter ${sh.dur}`);
});

ok('still_fires_nothing', () => {
  tuned(BOLD, () => {
    for (const opts of [{ motion: 'still' }, { motion: 'still', force: { moment: 'bullet', hit: 'white', warp: 'streaks' } }]) {
      let swaps = 0;
      let accents = 0;
      walk([{ kind: 'edm', seed: 3 }], {
        ...opts,
        onStep: (_, V, evs) => {
          for (const e of evs) {
            assert.ok(!['vj-moment', 'vj-hit', 'vj-warp'].includes(e.type), `${e.type} fired at Still`);
            if (e.type === 'vj-swap') swaps++;
            if (e.type === 'vj-accent') accents++;
          }
          assert.ok(!V.moment.kind && !V.hit.kind && !V.warp.kind && !V.drift.on, 'nothing in force');
          assert.equal(V.level, 0);
        },
      });
      assert.ok(swaps >= 2, `swaps (content) still come: ${swaps}`);
      assert.equal(accents, 0, 'no accents (they move the lens) at Still');
    }
  });
});

ok('shed_rungs_are_never_picked', () => {
  tuned(BOLD, () => {
    const seen = (afford) => {
      const out = { moment: new Set(), warp: new Set(), hit: new Set() };
      let drift = false;
      for (const seed of [1, 2, 3]) {
        walk([{ kind: 'edm', seed, bars: 64 }, { kind: 'dense', seed, bars: 16 }], {
          afford, seed: seed * 4.4,
          onStep: (_, V, evs) => {
            if (V.drift.on) drift = true;
            for (const e of of(evs, 'vj-moment')) out.moment.add(e.kind);
            for (const e of of(evs, 'vj-warp')) out.warp.add(e.kind);
            for (const e of of(evs, 'vj-hit')) out.hit.add(e.kind);
          },
        });
      }
      return { ...out, drift };
    };
    const shed = seen(SHED);
    assert.ok(shed.moment.size + shed.warp.size >= 2, 'surprises still happen with every rung shed');
    for (const kind of shed.moment) assert.ok(!HEAVY.includes(kind) && kind !== 'drift', `shed: moment ${kind}`);
    assert.ok(!shed.warp.has('drift'), 'shed: no drift warp');
    for (const kind of shed.warp) assert.ok(kind === 'flash' || kind === 'dip', `shed: only the flash and the dip (no frame stage) are left to change the world: ${kind}`);
    assert.equal(shed.drift, false, 'shed: V.drift never on');
    const noDrift = seen({ drift: 0, vjfx: true });
    assert.ok(!noDrift.warp.has('drift') && !noDrift.moment.has('drift') && !noDrift.drift);
    assert.ok([...noDrift.moment].some((k) => HEAVY.includes(k)) || noDrift.warp.size > 0, 'the heavy ones stay when only drift is shed');
    const noFx = seen({ drift: 1, vjfx: false });
    for (const kind of noFx.moment) assert.ok(!HEAVY.includes(kind), `vjfx off: ${kind}`);
    for (const kind of noFx.warp) assert.ok(kind === 'flash' || kind === 'drift' || kind === 'dip', `vjfx off: warp ${kind}`);
    // the control: with everything affordable the shed kinds are picked
    const all = seen(ALL);
    assert.ok([...all.moment].some((k) => HEAVY.includes(k) || k === 'drift') || all.warp.has('drift'), 'with every rung, heavy kinds and drift do come');
  });
});

ok('dense_spends_more_than_calm', () => {
  const count = (kind) => spends(walk([{ kind, seed: 1, bars: 960 }], { rate: 8 }).events).length;
  const dense = count('dense');
  const calm = count('calm');
  assert.ok(calm >= 1, `calm spends ${calm}`);
  assert.ok(dense >= 2 * calm, `dense ${dense} vs calm ${calm} in 30 min`);
});

// ---- forced words, a gap, determinism ----------------------------------------------------------------

ok('forced_words_fire_on_downbeats', () => {
  for (const [cat, kind] of [['moment', 'bullet'], ['hit', 'white'], ['warp', 'streaks'], ['moment', 'drift'], ['hit', 'plug']]) {
    const starts = [];
    const ends = [];
    let prev = null;
    let barPrev = null;
    walk([{ kind: 'edm', seed: 3, bars: 40 }], {
      force: { [cat]: kind },
      onStep: ({ t, feed }, V, evs) => {
        const bar = Math.floor(feed.director.state.beat / 4);
        const e = of(evs, `vj-${cat}`).find((x) => x.kind === kind);
        if (e) starts.push({ t, down: kind === 'plug' ? feed.director.state.beat % 4 >= 3 - 1e-9 : barPrev !== null && bar !== barPrev, bar });
        if (prev && !V[cat].kind) ends.push({ t, bar });
        prev = V[cat].kind;
        barPrev = bar;
      },
    });
    assert.ok(starts.length >= 2, `${cat}:${kind} fires again (${starts.length})`);
    assert.ok(starts.every((s) => s.down), `${cat}:${kind} fires on a downbeat (a plug on the bar's last beat)`);
    assert.ok(starts[0].t < 8, 'on the next downbeat');
    assert.ok(starts[1].bar >= ends[0].bar + 2, `again 2 bars after it ended: ${starts[1].bar} vs ${ends[0].bar}`);
  }
  // held by Still
  let n0 = 0;
  walk([{ kind: 'edm', seed: 3, bars: 40 }], { motion: 'still', force: { moment: 'bullet' }, onStep: (_, V) => { if (V.moment.kind) n0++; } });
  assert.equal(n0, 0);
  // part and title
  const t = walk([{ kind: 'edm', seed: 3, bars: 40 }], { force: { part: 'build', title: true } });
  assert.ok(of(t.events, 'vj-part').every((e) => e.part === 'build'));
  assert.equal(of(t.events, 'vj-title').length, 1);
});

ok('a_plug_that_is_picked_waits_for_the_last_beat_and_is_told_when_it_begins', () => {
  // a memory that lets the rare hit through each time: every hit that is picked is a plug
  const own = createMemory();
  const memory = { ...own, rareOk: (cat) => cat === 'hit' };
  let plugs = 0;
  let sequenced = 0;
  let prev = null;
  let since = 0;
  const r = walk([{ kind: 'edm', seed: 3 }, { kind: 'edm', seed: 5 }, { kind: 'edm', seed: 8 }], {
    memory,
    onStep: ({ t, dt, feed }, V, evs) => {
      const e = of(evs, 'vj-hit').find((x) => x.kind === 'plug');
      const { beat, bpm } = feed.director.state;
      if (V.hit.kind === 'plug' && prev !== 'plug') {
        plugs++;
        since = t;
        assert.ok(e, `a plug begins at ${t.toFixed(2)} s and is told`);
        assert.ok(beat % 4 >= 3 - 1e-6, `at beat ${(beat % 4).toFixed(2)} of its bar`);
        if (e.seq) sequenced++;
      } else assert.ok(!e, `told at ${t.toFixed(2)} s, not begun`);
      if (V.hit.kind === 'plug') assert.ok(t - since <= 0.5 + dt && V.hit.dur <= Math.min(0.5, 60 / bpm) + 1e-6, `${(t - since).toFixed(2)} s of it`);
      prev = V.hit.kind;
    },
  });
  assert.ok(plugs >= 6, `${plugs} plugs`);
  assert.ok(sequenced > 0, 'one of a drop\'s sequence is marked as such');
  assert.ok(r.events.every((e) => !e.seq || ['vj-hit', 'vj-moment', 'vj-swap', 'vj-cover-lens'].includes(e.type)), 'and nothing else is');
});

ok('a_drop_that_keeps_its_scene_does_not_hide_that_the_scenes_time_is_over', () => {
  // from the 20th bar on a drop falls again every eight bars and keeps the scene each time
  const said = { run: 1, fell: { on: false, no: 0, beat: -1 } };
  let from = 0;
  let kept = 0;
  walk([{ kind: 'edm', seed: 3 }], {
    score: ({ beat }) => {
      if (beat >= 80 && beat - from >= 32) { from = beat; Object.assign(said.fell, { on: true, no: said.fell.no + 1 }); }
      said.fell.beat = said.fell.on ? beat - from : -1;
      return said;
    },
    onStep: ({ t }, V) => {
      assert.equal(typeof V.sceneOwed, 'boolean');
      assert.ok(V.sceneLeft !== 0 || V.sceneOwed, `over at ${t.toFixed(2)} s, not told`);
      if (V.sceneOwed && V.sceneLeft > 0) kept++;
    },
  });
  assert.ok(kept > 0, 'a drop kept a scene whose time was over, and it was told');
});

ok('a_plug_that_waits_for_its_beat_is_let_go_by_a_drop', () => {
  // every hit that is picked is a plug, and every eight bars a drop falls on the second beat of a bar, where a plug may be waiting for the fourth
  const own = createMemory();
  const memory = { ...own, rareOk: (cat) => cat === 'hit' };
  let plugs = 0;
  let falls = 0;
  let from = null;
  let prev = null;
  const said = { run: 1, fell: { on: false, no: 0, beat: -1 } };
  walk([{ kind: 'edm', seed: 3 }, { kind: 'edm', seed: 5 }, { kind: 'edm', seed: 8 }], {
    memory,
    score: ({ beat }) => {
      if (beat % 32 >= 17 && beat % 32 < 18 && !said.fell.on) { from = beat; falls++; Object.assign(said.fell, { on: true, no: said.fell.no + 1 }); }
      if (said.fell.on && !(beat - from >= 0 && beat - from < 12)) said.fell.on = false;
      said.fell.beat = said.fell.on ? beat - from : -1;
      return said;
    },
    onStep: ({ t, feed }, V) => {
      if (V.hit.kind === 'plug' && prev !== 'plug') {
        plugs++;
        const since = feed.director.state.beat - from;
        assert.ok(!(said.fell.on && since < 4), `a plug ${since.toFixed(2)} beats into the drop at ${t.toFixed(2)} s`);
      }
      prev = V.hit.kind;
    },
  });
  assert.ok(falls >= 10 && plugs >= 4, `${falls} drops, ${plugs} plugs`);
});

ok('a_long_gap_resolves_everything', () => {
  // a forced moment, hit and warp are in force; one step of 3 s ends them at once
  for (const force of [{ moment: 'bullet' }, { hit: 'white' }, { warp: 'drift' }, { warp: 'streaks' }, { moment: 'drift' }]) {
    let t0 = null;
    let state = null;
    let gapped = false;
    const r = walk([{ kind: 'edm', seed: 3, bars: 40 }], {
      force,
      gap: (t) => {
        if (t0 === null || gapped || t < t0 + 0.2) return 0;
        gapped = true;
        return 3;
      },
      onStep: ({ t }, V) => {
        const inForce = V.moment.kind || V.hit.kind || V.warp.kind || V.drift.on;
        if (t0 === null && inForce) t0 = t;
        if (gapped && state === null) state = { t, inForce, hold: V.hold, drift: V.drift.on };
      },
    });
    assert.ok(t0 !== null && state !== null, `${JSON.stringify(force)}: a gap came`);
    assert.equal(state.inForce, false, `${JSON.stringify(force)}: everything ended at the gap`);
    assert.equal(state.drift, false);
    assert.equal(state.hold, false);
    if (force.warp) {
      assert.ok(r.jumps.length >= 1, 'the warp performed its owed world change');
      assert.ok(r.jumps[0].at <= state.t + 1e-6, `the world changed at the gap (${r.jumps[0].at} vs ${state.t})`);
      assert.ok(r.jumps.some((j) => j.at >= t0 && j.at <= state.t + 1e-6), 'a change owed is done by the gap');
    }
  }
  // a sticking hold is released
  const r = createFeed({});
  r.vj.V.hold = true;
  const d = { seed: 1, beat: 0, bpm: 120, section: 'build', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, groove: { energy: 0.5, kick: 0, snare: 0, hat: 0 }, worldSeed: () => 1 };
  r.vj.step(2, { director: d, values: { loud: 0.5, flux: 0 }, events: [], level: 1, afford: ALL, wallMs: 0, jump() {} });
  assert.equal(r.vj.V.hold, false);
});

ok('moments_end_on_a_downbeat_and_every_start_has_a_seed', () => {
  tuned(BOLD, () => {
    let ends = 0;
    for (const force of [{ moment: 'rewind' }, { moment: 'bullet' }, { warp: 'fold' }, { hit: 'white' }]) {
      let prev = null;
      let bar = null;
      walk([{ kind: 'edm', seed: 3, bars: 40 }], {
        force,
        onStep: ({ feed }, V) => {
          const b = Math.floor(feed.director.state.beat / 4);
          if (prev && !V.moment.kind) { assert.ok(b !== bar, 'a moment clears on a downbeat step'); ends++; }
          if (V.moment.kind) assert.ok(Number.isFinite(V.moment.seed) && V.moment.age >= 0);
          if (V.warp.kind) assert.ok(Number.isFinite(V.warp.seed), 'a warp has a seed');
          if (V.hit.kind) assert.ok(Number.isFinite(V.hit.seed));
          prev = V.moment.kind;
          bar = b;
        },
      });
    }
    assert.ok(ends >= 2);
    // a rewind lasts at most 4 s, in Calm too
    for (const motion of ['full', 'calm']) {
      let dur = 0;
      walk([{ kind: 'edm', seed: 3, bars: 40 }], { motion, force: { moment: 'rewind' }, onStep: (_, V) => { if (V.moment.kind) dur = Math.max(dur, V.moment.dur); } });
      assert.ok(dur > 0 && dur <= 4 + 1e-9, `rewind ${motion}: ${dur}`);
    }
  });
});

ok('a_title_is_a_chance_a_track_once_and_never_at_still', () => {
  assert.equal(TUNING.titleChance, 0.3, 'the default: about one track in three');
  const two = [{ kind: 'edm', seed: 3, bars: 64 }, { kind: 'edm', seed: 4, bars: 64 }];
  const titles = (opts, tune = {}) => tuned(tune, () => of(walk(two, { rate: 10, ...opts }).events, 'vj-title').length);
  assert.equal(titles({}, { titleChance: 1 }), 2, 'at most once a track');
  assert.equal(titles({}, { titleChance: 0 }), 0);
  // Still never titles (the layer refuses it too), forced or not
  assert.equal(titles({ motion: 'still' }, { titleChance: 1 }), 0);
  assert.equal(titles({ motion: 'still', force: { title: true } }), 0);
  // the draw is the seed's: a track's title is decided the same on every run, about 0.3 of the tracks
  const tracks = [];
  for (let i = 0; i < 24; i++) tracks.push({ kind: 'edm', seed: 3, bars: 64 });
  const first = walk(tracks, { rate: 10 });
  const n = of(first.events, 'vj-title').length;
  assert.ok(n >= 2 && n <= 14, `about 0.3 of 24 tracks: ${n}`);
  assert.equal(of(walk(tracks, { rate: 10 }).events, 'vj-title').length, n, 'the same every run');
});

ok('a_drift_world_change_snaps_on_a_downbeat', () => {
  tuned({ ...BOLD, dropSnap: 1, momentMeanS: 1e6 }, () => {
    let ended = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]) {
      let prev = null;
      let bar = null;
      let isDrift = false;
      walk([{ kind: 'edm', seed, bars: 64 }, { kind: 'dense', seed, bars: 24 }], {
        seed: seed * 5.1,
        onStep: ({ feed }, V, evs) => {
          const b = Math.floor(feed.director.state.beat / 4);
          if (V.warp.kind === 'drift') isDrift = true;
          if (prev === 'drift' && !V.warp.kind && isDrift) {
            // a new track (the reseed) ends a drift where it stands: only the world change snaps on a downbeat
            if (!evs.some((e) => e.type === 'reseed')) {
              assert.ok(b !== bar, 'a snapping drift ends on a downbeat step');
              ended++;
            }
            isDrift = false;
          }
          prev = V.warp.kind;
          bar = b;
        },
      });
    }
    assert.ok(ended >= 2, `drift warps ended: ${ended}`);
  });
});

ok('a_drifts_k_is_calm_alone_never_the_rung', () => {
  const kOf = (motion, rung) => {
    let k = null;
    walk([{ kind: 'edm', seed: 3, bars: 24 }], {
      motion, afford: { drift: rung, vjfx: true }, force: { moment: 'drift' },
      onStep: (_, V) => { if (k === null && V.drift.on) k = V.drift.k; },
    });
    return k;
  };
  assert.equal(kOf('full', 1), 1);
  assert.equal(kOf('full', 0.5), 1, 'the half rung sets the size, not the strength');
  assert.equal(kOf('calm', 0.5), 0.5);
});

/** A rewind forced on a stub director whose tempo falls to 30 bpm: no downbeat comes for 8 s. */
ok('a_rewind_ends_by_4_s_whatever_the_tempo_does', () => {
  const feed = createFeed({ force: { moment: 'rewind' } });
  const d = {
    seed: 1, beat: 0, bpm: 120, section: 'build', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy: 0.5, kick: 0, snare: 0, hat: 0 }, worldSeed: () => 1,
  };
  let live = 0;
  let longest = 0;
  for (let i = 0; i < 40 * 30; i++) {
    const t = i / 30;
    d.bpm = t < 1 ? 120 : 30;
    d.beat += d.bpm / 60 / 30;
    feed.vj.step(1 / 30, {
      director: d, values: { loud: 0.6, flux: 0 }, events: [], level: 1, afford: ALL, wallMs: t * 1000, jump() {},
    });
    live = feed.vj.V.moment.kind === 'rewind' ? live + 1 / 30 : 0;
    longest = Math.max(longest, live);
  }
  assert.ok(longest > 0, 'a rewind ran');
  assert.ok(longest <= 4 + 0.1, `a rewind lasted ${longest} s`);
});

ok('forced_words_keep_the_concurrency_rules', () => {
  for (const force of [{ moment: 'drift', warp: 'portal' }, { moment: 'bullet', warp: 'drift' }]) {
    let both = 0;
    walk([{ kind: 'edm', seed: 3, bars: 40 }], {
      force,
      onStep: (_, V) => {
        if ((V.moment.kind ? 1 : 0) + (V.warp.kind ? 1 : 0) > 1) both++;
      },
    });
    assert.equal(both, 0, `${JSON.stringify(force)}: never together`);
  }
});

ok('a_page_gap_resolves_everything_too', () => {
  const s = synth({ force: { moment: 'bullet' } });
  s.run(4);
  assert.ok(s.vj.V.moment.kind, 'a moment is in force');
  const events = [];
  s.vj.step(0.1, {
    director: s.d, values: s.values, events, level: 1, afford: ALL, wallMs: 0, gapS: 5, jump() {},
  });
  assert.equal(s.vj.V.moment.kind, null, 'gapS over 1 s ends it though the step is short');
});

ok('same_input_same_timeline_at_30_60_144', () => {
  const runs = [30, 60, 144].map((rate) => walk([{ kind: 'edm', seed: 3, bars: 56 }], { rate }));
  const key = (r) => r.events.filter((e) => e.type.startsWith('vj-') && e.type !== 'vj-accent').map((e) => `${e.type}:${kindOfEvent(e)}`);
  assert.ok(key(runs[0]).length >= 8);
  assert.deepEqual(key(runs[1]), key(runs[0]), '60 = 30');
  assert.deepEqual(key(runs[2]), key(runs[0]), '144 = 30');
  const at = (r) => r.events.filter((e) => e.type.startsWith('vj-') && e.type !== 'vj-accent').map((e) => e.at);
  for (const r of runs.slice(1)) at(r).forEach((x, i) => assert.ok(Math.abs(x - at(runs[0])[i]) < 0.25, `time ${x} vs ${at(runs[0])[i]}`));
});

// ---- tracks, six hours, rares ------------------------------------------------------------------------

ok('a_new_track_is_a_new_part_and_jumps_through_the_fade', () => {
  const r = walk([{ kind: 'edm', seed: 3, bars: 40 }, { kind: 'edm', seed: 4, bars: 40 }]);
  const fadeJumps = r.jumps.filter((j) => j.cover === 'fade');
  assert.equal(fadeJumps.length, 1, 'one fade jump for the track change');
  assert.ok(fadeJumps[0].index >= 0, `a world of the new track's set: ${fadeJumps[0].index}`);
  const parts = of(r.events, 'vj-part');
  const nt = parts.find((e) => e.part === 'newtrack');
  assert.ok(nt, 'a new track starts the newtrack part');
  const after = parts.find((e) => e.at > nt.at);
  const bar = (60 / songOf('edm', { seed: 4 }).bpm) * 4;
  assert.ok(after.at - nt.at >= 4 * bar - 0.5, `newtrack lasts 4 bars: ${after.at - nt.at}`);
});

ok('kinds_of_a_seed_are_names_and_stable', () => {
  const k = kindsOf(31.25);
  assert.deepEqual(Object.keys(k), ['land', 'archetype', 'sky', 'flora', 'water', 'colours']);
  for (const v of Object.values(k)) assert.equal(typeof v, 'string');
  assert.deepEqual(kindsOf(31.25), k);
  assert.notDeepEqual(kindsOf(31.25), kindsOf(77.01));
  // only what the world seed decides: the palette is the track's pair (the cover or the text), not the world's
  assert.equal('palette' in k, false);
  // the sky is the mood it starts in: any of the twelve
  const skies = new Set();
  for (let i = 0; i < 200; i++) skies.add(kindsOf(i * 1.37 + 0.11).sky);
  assert.equal(skies.size, 12);
});

/** A track of 180 s by hand for `d` (a director's state): intro, build, drop, break, drop, and what the
 * director would say at each change (the section, a peak on each beat of a drop). */
const SCRIPT = [
  [0, 'intro', 0.3], [20, 'build', 0.5], [50, 'drop', 0.9], [100, 'break', 0.25], [130, 'drop', 0.9],
];
function playTracks(hours, {
  memory, level = 1, afford = ALL, seed0 = 3, onEvent = null, every = 60, rate = 20, script = SCRIPT,
}) {
  const feed = createFeed({ memory });
  const d = {
    seed: 0, beat: 0, bpm: 120, section: 'intro', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy: 0.3, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => d.base + w * 1.7,
  };
  const values = { loud: 0.6, flux: 0.3 };
  const total = hours * 3600;
  let beatsBefore = 0;
  let t = 0;
  let track = 0;
  const tally = [];
  for (let start = 0; start < total; start += 180, track++) {
    d.base = seed0 + track * 3.7;
    d.seed = d.base;
    d.world = 0;
    let first = true;
    let at = 0;
    for (let i = 0; i < 180 * rate; i++, at += 1 / rate, t += 1 / rate) {
      const events = [];
      if (first) { events.push({ type: 'reseed', seed: d.seed }); first = false; }
      for (const [from, section, energy] of script) {
        if (at >= from && at < from + 1 / rate) {
          d.section = section;
          d.groove.energy = energy;
          events.push({ type: 'section', section, flash: section === 'drop' });
        }
      }
      d.beat += 2 / rate;
      d.peak = d.section === 'drop' ? 0.9 : 0;
      if (d.section === 'drop' && Math.floor(d.beat) !== beatsBefore) events.push({ type: 'peak', flash: true });
      beatsBefore = Math.floor(d.beat);
      feed.vj.step(1 / rate, {
        director: d, values, events, level, afford, wallMs: t * 1000, jump: (index) => { d.seed = d.worldSeed(index); d.world = index; },
      });
      if (Math.abs(t % every) < 0.5 / rate) memory.save();
      for (const e of events) if (e.type.startsWith('vj-')) onEvent?.(e, t);
      void tally;
    }
  }
  return { seconds: t, feed };
}

ok('six_hours_of_tracks', () => {
  const store = new Map();
  const memory = createMemory({
    store: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  });
  const rares = [];
  const bySwap = {};
  const r = playTracks(6, {
    memory,
    onEvent: (e, t) => {
      if (e.type === 'vj-swap') (bySwap[e.cat] ??= []).push(e.item);
      for (const [cat, type] of [['moment', 'vj-moment'], ['warp', 'vj-warp'], ['hit', 'vj-hit']]) {
        if (e.type === type && RARE[cat].includes(e.kind)) rares.push({ t, kind: e.kind });
      }
      if (e.type === 'vj-swap' && RARE[e.cat]?.includes(e.item)) rares.push({ t, kind: e.item });
    },
  });
  assert.ok(r.seconds >= 6 * 3600 - 1, `six hours: ${r.seconds}`);
  memory.save();
  const saved = store.get(KEY);
  assert.ok(saved.length < 8192, `memory serialises to ${saved.length} bytes`);
  const doc = JSON.parse(saved);
  const now = r.seconds * 1000;
  for (const [cat, items] of Object.entries(doc.cats)) {
    for (const [item, at] of Object.entries(items)) {
      const rare = RARE[cat]?.includes(item);
      assert.ok(now - at <= (rare ? TUNING.rareKeepMs : TUNING.keepMs) + 61000, `${cat}/${item} is ${(now - at) / 60000} min old`);
    }
  }
  // every item of a swap category shows before one repeats
  let checked = 0;
  for (const cat of ['shot', 'lens', 'object', 'river', 'light']) {
    // a rare item (the eclipse that becomes a black hole) comes on a big drop only: rounds are of the others
    const items = bySwap[cat].filter((x) => !RARE[cat]?.includes(x));
    const size = CATEGORIES[cat].filter((x) => !RARE[cat]?.includes(x)).length;
    assert.ok(items.length >= size * 2, `${cat}: ${items.length} swaps of ${size}`);
    for (let i = 0; i + size <= items.length; i += size) {
      // a track's swaps run about 44 an hour for 42 items: the hour's memory frees an item at 61 min, so a round
      // may repeat one at most
      const distinct = new Set(items.slice(i, i + size)).size;
      assert.ok(distinct >= size - 1, `${cat}: ${size - distinct} repeats before all ${size} showed (round ${i / size})`);
      if (distinct === size) checked++;
    }
  }
  assert.ok(checked >= 10, `rounds checked: ${checked}`);
  // rares: eligible 5 min after the last, then a 0.5 chance a pick; the memory's two hours cap each of the five at three in six hours
  assert.ok(rares.length >= 8 && rares.length <= 15, `rares in 6 h: ${rares.length}`);
  for (let i = 1; i < rares.length; i++) assert.ok(rares[i].t - rares[i - 1].t >= 5 * 60 - 30, 'rares 5 min apart');
  for (let i = 0; i < rares.length; i++) {
    for (let j = 0; j < i; j++) {
      if (rares[i].kind === rares[j].kind) assert.ok(rares[i].t - rares[j].t >= 2 * 3600 - 30, 'a rare is remembered for 2 h');
    }
  }
});

ok('a_rare_object_is_swapped_in_on_a_big_drop_only', () => {
  const swaps = (script) => {
    const items = [];
    tuned({ rareChance: 1, rareAfterMs: 0 }, () => {
      playTracks(1, {
        memory: createMemory(), script, rate: 10, onEvent: (e) => { if (e.type === 'vj-swap' && e.cat === 'object') items.push(e.item); },
      });
    });
    return items;
  };
  const rare = RARE.object;
  assert.deepEqual(rare, ['eclipsehole']);
  // drops of 0.3 are never big (the first drop is big at 0.7), so no rare object
  const quiet = swaps([[0, 'intro', 0.3], [20, 'build', 0.3], [50, 'drop', 0.3], [100, 'break', 0.25], [130, 'drop', 0.3]]);
  assert.ok(quiet.length >= 10, `object swaps ${quiet.length}`);
  assert.ok(!quiet.some((x) => rare.includes(x)), 'no rare object on a drop that is not big');
  const loud = swaps(SCRIPT);
  assert.ok(loud.some((x) => rare.includes(x)), 'a big drop can bring it');
});

ok('the_memory_gates_rares_5_min_apart_with_a_chance_a_pick', () => {
  // the gate, not the rate (the rate is six_hours_of_tracks's, the conductor's own picks); the memory alone: a pick every 45 s for 6 h, each a roll; a rare shows when rareOk says so
  const mem = createMemory();
  const roll = (() => { let a = 7; return () => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return a / 4294967296; }; })();
  const shown = [];
  for (let t = 0; t < 6 * 3600; t += 45) {
    for (const [cat, list] of Object.entries(RARE)) {
      const item = list[Math.floor(roll() * list.length)];
      if (mem.rareOk(cat, item, t * 1000, roll())) {
        mem.see(cat, item, t * 1000);
        shown.push(t);
        break;
      }
    }
  }
  assert.ok(shown.length >= 10 && shown.length <= 15, `${shown.length} rares in 6 h`);
  assert.ok(shown[0] >= 300 && shown[0] <= 900, `the first rare comes 5 min after the start: ${shown[0]}`);
  for (let i = 1; i < shown.length; i++) assert.ok(shown[i] - shown[i - 1] >= 300);
  assert.equal(mem.rareOk('moment', 'bullet', 0, 0.99), true, 'only rare items are held back');
  // not an item the hour's memory counts
  assert.equal(HITS.includes('plug'), true);
});

// ---- the memory --------------------------------------------------------------------------------------

ok('empty_memory_picks_the_seeded_first', () => {
  const mem = createMemory();
  assert.equal(mem.pick('shot', ['b', 'a', 'c'], 0), 'b');
  assert.equal(mem.pick('shot', [], 0), undefined);
  mem.see('shot', 'b', 1000);
  assert.equal(mem.pick('shot', ['b', 'a', 'c'], 2000), 'a', 'unseen first, in the ranking');
  mem.see('shot', 'a', 3000);
  mem.see('shot', 'c', 4000);
  assert.equal(mem.pick('shot', ['c', 'a', 'b'], 5000), 'b', 'all seen: the least recent');
  assert.equal(mem.pick('shot', ['c', 'a', 'b'], 1000 + 3600 * 1000 + 1), 'b', 'an hour on b is unseen again (and first of the least recent)');
  // a neutral V
  assert.equal(createV().fresh('shot', ['x', 'y']), 'x');
  // the VJ's V binds the memory and the wall clock
  const vj = createVj({ memory: createMemory() });
  assert.equal(vj.V.fresh('lens', ['p', 'q']), 'p');
  vj.V.seen('lens', 'p');
  assert.equal(vj.V.fresh('lens', ['p', 'q']), 'q');
  vj.reset();
  assert.equal(vj.V.fresh('lens', ['p', 'q']), 'q', 'reset keeps the binding');
  // the same seed, the same first swap; another seed another
  const first = (seed) => of(walk([{ kind: 'edm', seed: 3 }], { seed }).events, 'vj-swap').slice(0, 3).map((e) => e.item).join();
  assert.equal(first(12.34), first(12.34));
  assert.notEqual(first(12.34), first(88.2));
});

ok('memory_survives_bad_storage', () => {
  const stores = {
    throwingGet: { getItem() { throw new Error('denied'); }, setItem() {} },
    throwingSet: { getItem: () => null, setItem() { throw new Error('quota'); } },
    corrupt: { getItem: () => '{not json', setItem() {} },
    wrongShape: { getItem: () => JSON.stringify({ v: 1, cats: [1, 2], rare: 'x' }), setItem() {} },
    wrongVersion: { getItem: () => JSON.stringify({ v: 2, cats: { shot: { skim: 1 } } }), setItem() {} },
    junkEntries: { getItem: () => JSON.stringify({ v: 1, cats: { shot: { skim: 'x', orbit: null, dolly: 5 }, lens: 3 }, rare: null }), setItem() {} },
    absent: null,
    empty: { getItem: () => null, setItem() {} },
  };
  for (const [name, store] of Object.entries(stores)) {
    const mem = createMemory({ store });
    mem.load();
    mem.see('shot', 'skim', 100);
    mem.save();
    assert.equal(typeof mem.size(), 'number', name);
    assert.ok(['skim', 'orbit'].includes(mem.pick('shot', ['skim', 'orbit'], 200)), name);
    if (name !== 'junkEntries') assert.equal(mem.pick('shot', ['skim', 'orbit'], 200), 'orbit', `${name}: the seen one waits`);
  }
  const junk = createMemory({ store: stores.junkEntries });
  junk.load();
  assert.equal(junk.size(), 1, 'only the number entry survives');
});

// ---- a journey takes its turn among the transitions -----------------------------------------------------

/** One hour of a track whose worlds are the ground's but for one in six, the grid (its journey the dissolve), with the
 * candidates the memory ranked at each change. */
function hourOfOneJourney({ motion = 'full', afford = ALL, store = null } = {}) {
  const inner = createMemory({ store });
  inner.load();
  let asked = null;
  const memory = {
    ...inner,
    pick: (cat, ranked, now) => {
      if (cat === 'warp') asked = ranked.slice();
      return inner.pick(cat, ranked, now);
    },
  };
  const changes = [];
  walk([{ kind: 'dense', seed: 4, bars: 1920 }], {
    motion, afford, memory, rate: 10, worlds: (w) => (((w % 6) + 6) % 6 === 2 ? 'grid' : 'ground'),
    onStep: (_, V, evs) => {
      for (const e of evs) {
        if (e.type !== 'vj-warp' && e.type !== 'vj-journey') continue;
        changes.push({ kind: e.kind, journey: e.type === 'vj-journey', among: asked });
        asked = null;
      }
    },
  });
  return { changes, memory: inner };
}

ok('a_journey_takes_its_turn_among_the_transitions', () => {
  const { changes } = hourOfOneJourney();
  assert.ok(changes.length >= 30, `${changes.length} changes in the hour`);
  const count = {};
  for (const c of changes) count[c.kind] = (count[c.kind] ?? 0) + 1;
  assert.ok(count.dissolve >= 2, `the journey has its turns: ${JSON.stringify(count)}`);
  for (const [kind, k] of Object.entries(count)) assert.ok(k / changes.length <= 0.25, `${kind} is ${k} of ${changes.length} changes`);
  // no transition comes back before every other one allowed then has shown (the rare portal has its own gate)
  changes.forEach((c, i) => {
    if (RARE.warp.includes(c.kind)) return;
    if (c.kind === 'ink') { // a draw of its own, with a rest of its own
      assert.ok(!changes.slice(Math.max(0, i - INK.apart), i).some((x) => x.kind === 'ink'), 'an ink again too soon');
      return;
    }
    assert.ok(c.among !== null, `the ${c.kind} was picked from the memory`);
    let j = i - 1;
    while (j >= 0 && changes[j].kind !== c.kind) j--;
    if (j < 0) return;
    const since = new Set(changes.slice(j + 1, i).map((x) => x.kind));
    for (const other of c.among) {
      if (other !== c.kind && !RARE.warp.includes(other)) assert.ok(since.has(other), `change ${i}: ${c.kind} came back before ${other} showed`);
    }
  });
});

ok('the_vjfx_rung_sheds_the_dissolve_as_a_candidate_and_counts_it', () => {
  const shed = hourOfOneJourney({ afford: SHED }).changes;
  assert.ok(shed.length >= 30 && !shed.some((c) => c.kind === 'dissolve'), 'shed: no dissolve');
  const out = { drift: false, vjfx: false, wfx: false, lenses: 0 };
  const V = createV();
  V.journey.kind = 'dissolve';
  assert.equal(drewOf(V, null, out).vjfx, true, 'a dissolve drawn counts for the vjfx rung');
  V.journey.kind = 'climb';
  assert.equal(drewOf(V, null, out).vjfx, false);
  // the word still runs it
  const forced = walk([{ kind: 'edm', seed: 3, bars: 40 }], { afford: SHED, force: { journey: 'dissolve' } });
  assert.ok(of(forced.events, 'vj-journey').some((e) => e.kind === 'dissolve'), 'the forced word draws it');
});

ok('a_stored_memory_of_the_warps_loads_and_a_journey_and_its_way_back_are_one_item', () => {
  const db = new Map([[KEY, JSON.stringify({ v: 1, cats: { warp: { streaks: 1000, fold: 2000 } }, rare: null })]]);
  const store = { getItem: (k) => db.get(k) ?? null, setItem: (k, v) => db.set(k, v) };
  const old = createMemory({ store });
  old.load();
  assert.equal(old.size(), 2);
  assert.equal(old.pick('warp', ['streaks', 'fold', 'dissolve'], 3000), 'dissolve', 'the journey is new to it');
  const { changes, memory } = hourOfOneJourney({ store });
  const ways = changes.filter((c) => c.journey);
  assert.ok(ways.length >= 2 && ways.every((c) => c.kind === 'dissolve'), 'both ways carry the journey\'s one name');
  assert.equal(memory.fresh('warp', 'dissolve', 3600 * 1000), false);
});

ok('memory_survives_a_reload', () => {
  const db = new Map();
  const store = { getItem: (k) => db.get(k) ?? null, setItem: (k, v) => db.set(k, v) };
  const a = createMemory({ store });
  a.see('lens', 'ikeda', 1000);
  a.see('lens', 'type', 2000);
  a.see('moment', 'planet', 3000);
  a.save();
  assert.equal(JSON.parse(db.get(KEY)).v, 1);
  const b = createMemory({ store });
  b.load();
  assert.equal(b.size(), 3);
  assert.equal(b.pick('lens', ['ikeda', 'type', 'matrix'], 4000), 'matrix');
  assert.equal(b.pick('lens', ['ikeda', 'type'], 4000), 'ikeda', 'the least recent of the seen');
  assert.equal(b.rareOk('moment', 'planet', 4000, 0), false, 'the rare remembered through the reload');
  assert.equal(b.rareOk('moment', 'screens', 4000, 0), false, '5 min after the last rare, whichever');
  assert.equal(b.rareOk('moment', 'screens', 3000 + TUNING.rareAfterMs + 1, 0.4), true);
  assert.equal(b.rareOk('moment', 'screens', 3000 + TUNING.rareAfterMs + 1, 0.6), false, 'then a 0.5 chance');
  // an hour on, the ordinary ones are forgotten at the next save, the rare one is kept for two
  b.see('lens', 'matrix', 3 * 3600 * 1000);
  b.save();
  const doc = JSON.parse(db.get(KEY));
  assert.deepEqual(Object.keys(doc.cats), ['lens'], 'planet is 3 h old and gone too');
  assert.deepEqual(Object.keys(doc.cats.lens), ['matrix']);
  const c = createMemory({ store });
  c.see('moment', 'planet', 0);
  c.pick('shot', ['a'], 90 * 60 * 1000);
  c.save();
  assert.ok(JSON.parse(db.get(KEY)).cats.moment, 'a rare is kept 2 h');
});

ok('a_page_closed_before_its_first_picture_leaves_the_memory_as_it_was', () => {
  const now = 40 * 24 * 3600 * 1000;
  const db = new Map();
  const store = { getItem: (k) => db.get(k) ?? null, setItem: (k, v) => db.set(k, v) };
  const shown = createMemory({ store });
  for (let i = 0; i < 20; i++) shown.see('sky', `sky-${i}`, now - i * 60_000);
  shown.save();
  const was = db.get(KEY);
  // opened in a tab nobody looks at and closed; a rare special asked for before the first pick is no time either
  const unseen = createMemory({ store });
  unseen.load();
  unseen.save();
  unseen.rareOk('moment', 'planet', now, 1);
  unseen.save();
  assert.equal(db.get(KEY), was);
  const next = createMemory({ store });
  next.load();
  assert.equal(next.pick('sky', ['sky-3', 'sky-new'], now + 5000), 'sky-new');
  next.save();
  assert.equal(Object.keys(JSON.parse(db.get(KEY)).cats.sky).length, 20);
});

ok('a_rare_special_saved_with_the_clock_ahead_blocks_no_longer_than_one_just_shown', () => {
  const DAY = 24 * 3600 * 1000;
  const now = 10 * DAY;
  const raw = JSON.stringify({ v: 1, cats: { moment: { planet: now + DAY } }, rare: now + DAY });
  const mem = createMemory({ store: { getItem: () => raw, setItem() {} } });
  mem.load();
  assert.equal(mem.rareOk('moment', 'screens', now, 0), false, 'as if shown just now');
  assert.equal(mem.rareOk('moment', 'screens', now + TUNING.rareAfterMs + 1, 0), true);
  assert.equal(mem.rareOk('moment', 'planet', now + TUNING.rareKeepMs + 1, 0), true, 'and the one seen ages');
});

// ---- the whole-release review's fixes (0.43.0 R.2a fix 1) ------------------------------------------------

/** A director by hand whose set alternates the ground and `abstract` (world 0 the ground; `only`: every world
 * `abstract`), shown as `kind`. */
function setDirector({
  seed = 5, abstract = 'sky', kind = 'ground', only = false,
} = {}) {
  return {
    seed, beat: 0, bpm: 120, section: 'build', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    worldKind: kind, groove: { energy: 0.5, kick: 0, snare: 0, hat: 0 },
    worldSeed: (w) => seed + w * 1.3,
    worldAt: (w) => ({ kind: only || w % 2 ? abstract : 'ground', seed: seed + w * 1.3 }),
  };
}

/** `vj` stepped over `d` for `seconds` at 30 a second (the drop entries `sections` gives by time); returns the
 * events with their time and the jumps. */
function drive(vj, d, seconds, { sections = null, flux = 0.6, level = 1, afford = ALL } = {}) {
  const out = [];
  const jumps = [];
  for (let i = 0; i < Math.round(seconds * 30); i++) {
    const t = i / 30;
    d.beat += (1 / 30) * 2;
    if (sections) d.section = sections(t);
    const events = [];
    if (i % 15 === 0) events.push({ type: 'peak' });
    vj.step(1 / 30, {
      director: d, values: { loud: 0.6, flux }, events, level, afford, wallMs: t * 1000,
      jump: (index, cover) => jumps.push({ index, cover, at: t, zoom: vj.V.warp.kind === 'zoom' }),
    });
    for (const e of events) out.push({ at: t, ...e });
  }
  return { out, jumps };
}

/** Build, drop and break, 16 s each, over and over. */
const cycle = (t) => ['build', 'drop', 'break'][Math.floor(t / 16) % 3];

ok('the_fog_of_war_is_picked_in_any_world', () => {
  const moments = (kind) => tuned(BOLD, () => {
    const all = [];
    for (let seed = 1; seed <= 12; seed++) {
      const vj = createVj({ seed });
      const d = setDirector({ seed, kind, abstract: kind === 'ground' ? 'sky' : kind });
      all.push(...of(drive(vj, d, 240, { sections: cycle }).out, 'vj-moment').map((e) => e.kind));
    }
    return all;
  });
  const ground = moments('ground');
  assert.ok(ground.includes('blackout'), `the ground picks a blackout (${ground.length} moments)`);
  const tunnel = moments('tunnel');
  assert.ok(tunnel.length > 20, `the tunnel picks moments: ${tunnel.length}`);
  assert.ok(tunnel.includes('blackout'), 'the tunnel picks a blackout too: the fog needs no beacons');
});

ok('a_forced_world_reaches_the_journey_pick', () => {
  const journeys = (world) => {
    let count = 0;
    let warps = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const feed = createFeed({ world });
      const d = setDirector({ seed, abstract: 'sky', only: true });
      const { out } = tuned({ ...BOLD, momentMeanS: 1e6 }, () => drive(feed.vj, d, 200, { sections: cycle }));
      count += of(out, 'vj-journey').length;
      warps += of(out, 'vj-warp').length;
    }
    return { count, warps };
  };
  assert.ok(journeys(null).count > 0, 'from the ground the set (every world the sky) climbs');
  const forced = journeys('tunnel');
  assert.equal(forced.count, 0, 'a forced tunnel runs no journey of the set (every world is the tunnel)');
  assert.ok(forced.warps > 0, 'its world changes are warps');
});

ok('live_scenes_follow_the_rules_of_the_keys', () => {
  const songs = [];
  for (let i = 0; i < 24; i++) songs.push({ kind: ['edm', 'flat', 'dense', 'calm'][i % 4], seed: i + 1, bars: (i % 4) ? 90 : null });
  const scenes = [];
  walk(songs, {
    rate: 10,
    onStep: (step, V, events) => {
      for (const e of events) if (e.type === 'reseed') scenes.push({ seed: e.seed, at: step.feed.director.state.worldKind });
    },
  });
  assert.ok(scenes.length > 100, `${scenes.length} scenes`);
  const of3 = scenes.map((c) => ({ ...kindsOf(c.seed), kind: c.at }));
  for (let i = 1; i < of3.length; i++) {
    for (const cat of ['kind', 'sky', 'colours']) assert.notEqual(of3[i][cat], of3[i - 1][cat], `scene ${i}: the same ${cat} again`);
    assert.ok(!of3.slice(Math.max(0, i - 3), i).some((c) => c.land === of3[i].land), `scene ${i}: ${of3[i].land} back within four`);
  }
  const ground = of3.filter((c) => c.kind === 'ground').length / of3.length;
  assert.ok(ground > 0.18 && ground < 0.32, `the ground's share ${ground}`);
});

/** A director's state for a VJ stepped by hand, one bar every 2 s, and a song told by `songAt(t)`: what the VJ
 * showed (`{ t, seed, kind }`), its `vj-back` events and the worlds it asked for (`{ t, seed, pending }`). */
function parted(seconds, songAt, { pendingAt = () => null } = {}) {
  const vj = createVj({ seed: 40 });
  const d = {
    seed: 40, beat: 0, bpm: 120, section: 'drop', peak: 0, fade: 1, fadeDir: 0, trackFade: false, world: 0, still: false,
    worldKind: 'ground', groove: { energy: 0.6, kick: 0, snare: 0, hat: 0 },
  };
  d.worldAt = (w) => ({ kind: w === 0 ? 'ground' : ['ground', 'sky', 'space', 'grid'][w % 4], seed: 40 + w * 1.7 });
  d.worldSeed = (w) => d.worldAt(w).seed;
  const shown = [{ t: 0, seed: 40, kind: 'ground' }];
  const backs = [];
  const asked = [];
  for (let i = 0; i < seconds * 20; i++) {
    const t = i / 20;
    d.beat += 0.1;
    d.pending = pendingAt(t);
    const events = i % 10 === 0 ? [{ type: 'beat', beat: Math.floor(d.beat) + 1, bpm: 120 }] : [];
    vj.step(0.05, {
      director: d, values: { loud: 0.6, flux: 0.3 }, events, level: 1, afford: ALL, wallMs: t * 1000, song: songAt(t),
      jump: (index, cover, kind) => {
        d.world = index;
        d.seed = d.worldSeed(index);
        d.worldKind = kind ?? d.worldAt(index).kind;
        shown.push({ t, seed: d.seed, kind: d.worldKind });
      },
    });
    for (const e of events) {
      if (e.type === 'vj-back') backs.push({ t, seed: e.seed });
      if (e.type === 'vj-prepare' && e.kind !== null) asked.push({ t, seed: e.seed, pending: d.pending });
    }
  }
  return { shown, backs, asked };
}

/** A song of two parts: the first for `long` seconds, the other for twice that, then the two by turns. */
function twoParts(long) {
  const turns = (t) => (t < long ? 1 : t < 3 * long ? 2 : 1 + (Math.floor(t / long - 3) % 2));
  let was = 0;
  const times = { 1: 0, 2: 0 };
  return (t) => {
    const section = turns(t);
    const changed = section !== was;
    if (changed) times[section]++;
    was = section;
    return { section, times: times[section], returned: changed && times[section] > 1, strength: 1 };
  };
}

ok('a_part_of_a_song_that_is_back_shows_a_new_scene', () => {
  const r = parted(600, twoParts(60));
  assert.ok(r.shown.length > 8, `${r.shown.length} scenes`);
  assert.equal(r.backs.length, 0);
  assert.equal(new Set(r.shown.map((s) => s.seed)).size, r.shown.length, 'no scene comes twice');
});

ok('a_part_that_may_bring_its_scene_back_never_brings_the_kind_on_show', () => {
  let backs = 0;
  for (let long = 30; long <= 120; long += 10) {
    const { shown } = tuned({ backPerPart: 9 }, () => parted(900, twoParts(long)));
    for (let i = 1; i < shown.length; i++) {
      if (shown.findIndex((s) => s.seed === shown[i].seed) === i) continue;
      backs++;
      assert.notEqual(shown[i].kind, shown[i - 1].kind, `parts of ${long} s, scene ${i}: ${shown[i].kind} again`);
    }
  }
  assert.ok(backs > 10, `${backs} scenes brought back`);
});

ok('a_part_of_a_song_that_may_bring_its_scene_back_does_so_once', () => {
  const r = tuned({ backPerPart: 1 }, () => parted(600, twoParts(60)));
  assert.equal(r.backs.length, 2, `each of the two parts brought its scene back once: ${r.backs.length}`);
  // the first return is the first part's: its scene is the one it was first heard over, and it is shown again
  const first = r.backs[0];
  assert.ok(first.t >= 180 && first.t < 240, `during the part: ${first.t}`);
  assert.equal(first.seed, 40, 'the scene the first part was first heard in');
  assert.ok(r.shown.some((s) => s.seed === first.seed && s.t === first.t), 'the event names the scene shown');
  // no other scene comes twice
  const seeds = r.shown.map((s) => s.seed);
  assert.equal(seeds.length - new Set(seeds).size, r.backs.length, 'only the parts brought back repeat');
});

ok('the_world_of_a_visit_stands_and_none_is_asked_under_a_coming_drop', () => {
  const r = parted(600, () => null, { pendingAt: (t) => (t % 30 >= 26 ? 'drop' : null) });
  assert.ok(r.shown.length > 8, `${r.shown.length} scenes`);
  for (let i = 1; i < r.shown.length; i++) {
    const visit = new Set(r.asked.filter((a) => a.t >= r.shown[i - 1].t && a.t < r.shown[i].t).map((a) => a.seed));
    assert.ok(visit.size <= 1, `visit ${i}: ${visit.size} worlds asked`);
    assert.ok(visit.has(r.shown[i].seed) || visit.size === 0, `visit ${i}: the world asked is the one shown`);
  }
});

/** Crazy moments over `kinds` of the song fixtures, one track after another: `{ minutes, at: [seconds] }`. */
function momentsOver(kinds, rounds) {
  const songs = [];
  for (let r = 0; r < rounds; r++) {
    kinds.forEach((kind, i) => songs.push({ kind, seed: 1 + r * kinds.length + i, bars: kind === 'edm' ? null : 90 }));
  }
  const r = walk(songs, { rate: 10 });
  // (the crazy moments' own clock: a drop's sequence has its moments on its bars, outside the rate, the gap and the turns)
  return { minutes: r.seconds / 60, at: of(r.events, 'vj-moment').filter((e) => !e.seq).map((e) => e.at), events: r.events, all: of(r.events, 'vj-moment').length };
}

let threeHours = null;
/** The production tuning over about 3 h of the fixture mix (once). */
const evening = () => { threeHours ??= momentsOver(MIX, 8); return threeHours; };

ok('crazy_moments_come_about_once_a_minute_at_least_20_s_apart_seeded', () => {
  const mix = momentsOver(MIX, 2);
  // every moment, the drops' among them: about 1 a minute without the drops' sequences, about 1.5 with them
  const perMin = mix.all / mix.minutes;
  if (process.env.VJ_NUMBERS) console.log(`  moments a minute, the mix: ${perMin.toFixed(3)}`);
  assert.ok(perMin > 1.1 && perMin < 1.9, `${mix.all} moments in ${mix.minutes.toFixed(0)} min: ${perMin.toFixed(2)} a minute`);
  const gaps = mix.at.slice(1).map((t, i) => t - mix.at[i]);
  assert.ok(Math.min(...gaps) >= 20, `the least gap is ${Math.min(...gaps).toFixed(1)} s`);
  // randomly spaced: the gaps are not one number
  assert.ok(new Set(gaps.map((g) => Math.round(g / 5))).size >= 5, 'the spacing is random');
  assert.deepEqual(momentsOver(MIX, 2).at, mix.at, 'the same every run');
  // a calm track has fewer, a loud dense one a bit more
  const calm = momentsOver(['calm', 'calm', 'calm', 'calm'], 1);
  const loud = momentsOver(['edm', 'dense', 'edm', 'dense'], 1);
  assert.ok(calm.all / calm.minutes < loud.all / loud.minutes, `calm ${calm.at.length / calm.minutes} loud ${loud.at.length / loud.minutes}`);
});

ok('never_two_crazy_in_a_row', () => {
  const { events } = evening();
  const list = events.filter((e) => ['vj-moment', 'vj-hit', 'vj-warp', 'vj-journey'].includes(e.type));
  let bare = 0;
  let pairs = 0;
  for (let i = 1; i < list.length; i++) {
    if (list[i].type !== 'vj-moment' || list[i - 1].type !== 'vj-moment' || list[i].seq) continue;
    pairs++;
    // no warp, hit or journey between: only after the due moment waited its whole bound out
    const wait = list[i].at - list[i - 1].at;
    assert.ok(wait >= TUNING.momentGapS + TUNING.momentWaitS, `two moments ${wait.toFixed(1)} s apart with no other surprise between (t ${list[i].at.toFixed(0)})`);
    bare++;
  }
  const moments = list.filter((e) => e.type === 'vj-moment').length;
  assert.ok(moments > 100, `moments: ${moments}`);
  assert.ok(bare < moments / 2, `most moments follow another kind of surprise: ${pairs} of ${moments} do not`);
});

ok('warps_over_3_h_are_at_least_1_3_x_the_base_28', () => {
  const { events, minutes } = evening();
  assert.ok(minutes >= 175, `about 3 h: ${minutes}`);
  const warps = of(events, 'vj-warp').length;
  const changes = warps + of(events, 'vj-journey').length;
  assert.ok(changes >= 1.3 * 28, `world changes (warps and journeys) over 3 h: ${changes} (${warps} warps) >= ${1.3 * 28}`);
  // moments and hits do not starve them: the rate holds beside them
  const perMin = of(events, 'vj-moment').length / minutes;
  if (process.env.VJ_NUMBERS) console.log(`  moments a minute, the evening: ${perMin.toFixed(3)}`);
  assert.ok(perMin >= 1.1 && perMin <= 1.9, `${perMin.toFixed(2)} moments a minute (the drops' sequences among them)`);
  // the warps' bucket is its own: its table is named
  for (const key of ['cap', 'start', 'refillBase', 'refillGain']) assert.equal(typeof TUNING.warp[key], 'number', key);
  assert.equal(typeof TUNING.momentWaitS, 'number');
});

ok('the_rare_specials_are_eligible_5_min_after_the_last_then_half_the_picks', () => {
  assert.equal(TUNING.rareAfterMs, 5 * 60 * 1000);
  assert.equal(TUNING.rareChance, 0.5);
  const mem = createMemory();
  mem.see('moment', 'planet', 1000);
  assert.equal(mem.rareOk('hit', 'plug', 1000 + 5 * 60 * 1000 - 1, 0), false, 'not before 5 min');
  assert.equal(mem.rareOk('hit', 'plug', 1000 + 5 * 60 * 1000, 0.49), true, 'at 5 min, a roll under a half');
  assert.equal(mem.rareOk('hit', 'plug', 1000 + 5 * 60 * 1000, 0.5), false);
  assert.equal(mem.rareOk('moment', 'planet', 1000 + 5 * 60 * 1000, 0), false, 'and the memory of the item stays');
});

ok('a_drop_that_changes_the_world_marks_seen_only_the_swing_it_shows', () => {
  const memory = createMemory();
  const seen = [];
  const see = memory.see.bind(memory);
  memory.see = (cat, item, at) => {
    seen.push({ cat, item });
    return see(cat, item, at);
  };
  const vj = createVj({ seed: 5, memory });
  const d = setDirector({ seed: 5, abstract: 'space' });
  const swing = new Set(['shot', 'lens', 'object', 'river', 'light']);
  tuned({ ...BOLD, momentMeanS: 1e6 }, () => {
    drive(vj, d, 34); // past the scene's least (12 to 16 bars, vj/scenes.js), short of its most
    seen.length = 0;
    d.section = 'drop';
    const entry = drive(vj, d, 0.03); // one step: a drift's switch is 0.1 s after it starts
    assert.equal(of(entry.out, 'vj-warp').length + of(entry.out, 'vj-journey').length, 1, 'the drop changes the world');
    assert.deepEqual(seen.filter((e) => swing.has(e.cat)), [], 'nothing of the swing is seen before the switch');
    const after = drive(vj, d, 4);
    assert.equal(after.jumps.length, 1, 'the switch');
    const swaps = of(after.out, 'vj-swap');
    assert.ok(swaps.length >= 2, `the swing: ${swaps.length}`);
    assert.ok(swaps.every((e) => e.at === after.jumps[0].at), 'shown in the switch\'s step');
    assert.deepEqual(seen.filter((e) => swing.has(e.cat)).map((e) => `${e.cat}:${e.item}`),
      swaps.map((e) => `${e.cat}:${e.item}`), 'seen are the swaps shown');
  });
});

ok('the_conductors_steps_allocate_nothing', () => {
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/vj/conductor.js', import.meta.url), 'utf8');
  // what runs every step (ageEffects ends a journey, a warp, a moment; endAll every step at Still)
  const found = [];
  for (const name of ['ageEffects', 'endAll', 'clearJourney', 'endDrift', 'clearSlot', 'performOwed', 'swingNow']) {
    const body = helperBody(src, name);
    if (body === null) found.push(`${name} not found`);
    else for (const w of allocations(body)) found.push(`${w} in ${name}`);
  }
  assert.deepEqual(found, []);
  // and the scan sees an escaping literal
  assert.deepEqual(allocations("  chain = [];\n  run.step(1, { from: 1 });"), ['an array literal', 'an object literal']);
});

// ---- the world made ahead of a world change --------------------------------------------------------

/** Plays `songs` through the feed and returns every world change that is no track change's fade, each with the
 * `vj-prepare` events before it: `{ at, cover, world: { kind, seed }, prepares: [{ at, kind, seed }], barS }`. */
function changesOf(songs, { force = null, seed = 5.1 } = {}) {
  const feed = createFeed({ force });
  const level = levelOf('full');
  const changes = [];
  const prepares = [];
  let now = 0;
  let bpm = 128;
  let startedAt = null;
  const jump = (index, cover, kind) => {
    const world = feed.director.worldAt(index);
    if (cover !== 'fade') {
      changes.push({
        at: now, cover, world: { kind: kind ?? world.kind, seed: world.seed }, prepares: prepares.slice(), barS: 240 / bpm, startedAt,
      });
    }
    feed.director.jump(index, cover, null, kind);
    prepares.length = 0;
    startedAt = null;
  };
  let T = 0;
  feed.director.state.seed = seed;
  songs.forEach((spec, i) => {
    const song = songOf(spec.kind, { seed: spec.seed ?? 1, bars: spec.bars ?? null });
    if (i > 0) feed.director.track(`track ${i}`, `artist ${spec.seed ?? i}`);
    for (const step of song.steps(30)) {
      now = T + step.t;
      const evs = feed.director.step(step.dt, heardOf(step, now));
      bpm = feed.director.state.bpm || bpm;
      feed.vj.step(step.dt, {
        director: feed.director.state, values: step.values, events: evs, level, afford: ALL, wallMs: now * 1000, jump,
      });
      for (const e of evs) {
        if (e.type === 'vj-prepare' && e.kind !== null) prepares.push({ at: now, kind: e.kind, seed: e.seed });
        if (e.type === 'vj-journey') startedAt = now;
      }
    }
    T += song.seconds;
  });
  return changes;
}

/** The first `vj-prepare` of the world a change goes to since the change before it, or null. */
const preparedFor = (c) => c.prepares.find((p) => p.kind === c.world.kind && p.seed === c.world.seed) ?? null;

ok('prepare_comes_before_every_world_change_by_a_bar', () => {
  tuned({ ...BOLD, momentMeanS: 1e6, dropSnap: 1 }, () => {
    let cuts = 0;
    let journeys = 0;
    for (let seed = 1; seed <= 20; seed++) {
      for (const c of changesOf([{ kind: 'edm', seed, bars: 64 }, { kind: 'dense', seed, bars: 24 }], { seed: seed * 5.1 })) {
        const p = preparedFor(c);
        assert.ok(p, `seed ${seed}: the ${c.cover} to ${c.world.kind} at ${c.at.toFixed(2)} s was prepared`);
        if (c.cover === 'journey') journeys++;
        else cuts++;
        assert.ok(c.at - p.at >= c.barS - 1e-6, `a ${c.cover} to ${c.world.kind} prepared ${(c.at - p.at).toFixed(2)} s ahead, a bar is ${c.barS.toFixed(2)}`);
      }
    }
    assert.ok(cuts >= 3 && journeys >= 3, `${cuts} cuts and ${journeys} journeys seen`);
  });
});

ok('a_flight_that_has_come_far_changes_its_world_through_black_which_hides_the_depth_starting_over', () => {
  for (const kind of ['edm', 'dense']) {
    for (const [motion, seed] of [['full', 1], ['calm', 2]]) {
      const from = 40;
      let homeAt = null;
      let waiting = null; // the warp that ran as the flight came far
      walk([{ kind, seed, bars: 64 }], {
        seed: seed * 5.1,
        motion,
        far: (t) => t >= from && homeAt === null,
        onStep: ({ t }, V) => {
          if (t < from) { waiting = V.warp.kind; return; }
          if (V.warp.kind !== waiting) waiting = null;
          if (homeAt !== null || waiting !== null || V.warp.kind !== 'dip' || !V.warp.switched) return;
          homeAt = t;
          assert.equal(V.hit.kind, 'black');
          assert.equal(flashEnvelope(V.hit.age, V.warp.switchAt, V.hit.dur), 1, 'the picture is black at the switch');
        },
      });
      assert.ok(homeAt !== null && homeAt - from < 60, `${kind} ${motion}: ${homeAt === null ? 'never' : `after ${(homeAt - from).toFixed(0)} s`}`);
    }
  }
});

ok('a_forced_journey_prepares_its_world_a_bar_before_it_starts', () => {
  tuned({ ...BOLD, momentMeanS: 1e6 }, () => {
    for (const word of ['approach', 'dive', 'flip']) {
      const changes = changesOf([{ kind: 'edm', seed: 3, bars: 48 }], { force: { journey: word } });
      assert.ok(changes.length >= 2, `${changes.length} forced ${word}s`);
      for (const c of changes) {
        const p = preparedFor(c);
        assert.ok(p && c.startedAt !== null, `the ${word} to ${c.world.kind} at ${c.at.toFixed(2)} s was prepared`);
        assert.ok(c.startedAt - p.at >= c.barS - 0.05, `the ${word} started ${(c.startedAt - p.at).toFixed(2)} s after its world was prepared, a bar is ${c.barS.toFixed(2)}`);
      }
    }
  });
});

ok('a_forced_warp_waits_a_bar_for_its_world', () => {
  tuned({ ...BOLD, momentMeanS: 1e6 }, () => {
    const changes = changesOf([{ kind: 'edm', seed: 3, bars: 48 }], { force: { warp: 'streaks' } });
    assert.ok(changes.length >= 2, `${changes.length} forced warps`);
    for (const c of changes) {
      const p = preparedFor(c);
      assert.ok(p && c.at - p.at >= c.barS - 1e-6, `a forced warp to ${c.world.kind} at ${c.at.toFixed(2)} s was prepared a bar ahead`);
    }
  });
});

ok('the_world_prepared_is_let_go_when_a_new_track_resets_the_conductor', () => {
  tuned({ ...BOLD, momentMeanS: 1e6, dropSnap: 1 }, () => {
    const feed = createFeed({});
    const level = levelOf('full');
    const song = songOf('edm', { seed: 2, bars: 64 });
    feed.director.state.seed = 5.1;
    let now = 0;
    let prepared = 0;
    let released = 0;
    let reseeded = -1;
    let k = 0;
    for (const step of song.steps(30)) {
      now = step.t;
      const evs = feed.director.step(step.dt, heardOf(step, now));
      feed.vj.step(step.dt, {
        director: feed.director.state, values: step.values, events: evs, level, afford: ALL, wallMs: now * 1000, jump: (i, c, w) => feed.director.jump(i, c, evs, w),
      });
      for (const e of evs) {
        if (e.type !== 'vj-prepare') continue;
        if (e.kind === null) {
          if (reseeded >= 0) released++;
        } else {
          prepared++;
        }
      }
      k++;
      // a world stands prepared (nothing owed); a new seed reaches the conductor, and the next step lets the world go
      if (reseeded < 0 && prepared > 0) {
        feed.vj.reseed(99.5);
        reseeded = k;
      } else if (reseeded >= 0 && k > reseeded + 3) {
        break;
      }
    }
    const pending = reseeded >= 0;
    assert.ok(pending && released >= 1, `a prepared world was let go at the new seed (${prepared} prepared, ${released} released)`);
  });
});

ok('a_journey_and_its_cover_wait_while_the_change_waits_for_its_world', () => {
  tuned({ ...BOLD, momentMeanS: 1e6 }, () => {
    const feed = createFeed({ force: { journey: 'approach' } });
    const level = levelOf('full');
    const song = songOf('edm', { seed: 3, bars: 48 });
    feed.director.state.seed = 5.1;
    const V = feed.vj.V;
    let held = 0;
    let at = null;
    let now = 0;
    for (const step of song.steps(30)) {
      now = step.t;
      const evs = feed.director.step(step.dt, heardOf(step, now));
      // the change has been made (the journey is past its switch) and its world is not ready: 40 steps of waiting
      const waiting = V.journey.kind !== null && V.journey.switched && held < 40;
      feed.vj.step(step.dt, {
        director: feed.director.state, values: step.values, events: evs, level, afford: ALL, wallMs: now * 1000, holdBuild: waiting, jump: (i, c, w) => feed.director.jump(i, c, evs, w),
      });
      if (waiting) {
        held++;
        if (at === null) at = { k: V.journey.k, age: V.journey.age };
        assert.equal(V.journey.k, at.k, 'the journey does not move while its world is waited for');
        assert.equal(V.journey.age, at.age, 'nor does its clock');
      }
      if (held >= 40) break;
    }
    assert.ok(held >= 40, `waited ${held} steps`);
  });
});

console.log(`${n} ok`);

// ---- the drop's sequence, the hot groove, the rests ------------------------------------------------

/** A song's events with each one's bar, the VJ's part and its tension. */
function barred(kind, seed, { bars = null, motion = 'full' } = {}) {
  const barS = 240 / songOf(kind, { seed, bars }).bpm;
  const out = [];
  const r = walk([{ kind, seed, bars }], {
    motion,
    onStep: ({ t, feed }, V, events) => {
      const { pending } = feed.director.state;
      for (const e of events) out.push({ ...e, bar: Math.floor(t / barS), part: V.part, tension: V.tension, pending });
    },
  });
  return { list: out, minutes: r.seconds / 60 };
}
const BIG = (e) => e.type === 'vj-moment' || e.type === 'vj-hit';

ok('a_drop_s_plan_is_an_event_a_bar_when_big_and_two_or_three_when_small', () => {
  const r = mulberry(7);
  const seen = new Set();
  for (let i = 0; i < 50; i++) {
    const big = planDrop(r, { big: true });
    assert.equal(big.length, TUNING.drop.bars);
    assert.deepEqual(big.map((s) => s.bar), [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.ok(big[0].what === 'open' && big[0].cut && big.at(-1).what === 'end');
    assert.ok(big.some((s) => s.what === 'moment') && big.some((s) => s.what === 'hit') && big.some((s) => s.swap) && big[4].cut);
    seen.add(big.map((s) => `${s.what}${s.swap}`).join());
    const small = planDrop(r, { big: false });
    assert.ok(small.length === 2 || small.length === 3, `${small.length}`);
    assert.ok(small.every((s, j) => j === 0 || s.bar > small[j - 1].bar), 'bars rise');
    assert.equal(small.at(-1).what, 'end');
  }
  assert.ok(seen.size > 10, 'the plans differ');
});

ok('a_big_drop_is_eight_events_from_its_first_downbeat_each_of_another_kind_and_no_two_drops_alike', () => {
  const { list } = barred('edm', 1, { bars: 176 });
  const drops = [];
  for (const e of list) {
    if (!e.seq || !BIG(e)) continue;
    const last = drops.at(-1);
    if (last && e.bar - last[0].bar < TUNING.drop.bars + 4) last.push(e); else drops.push([e]);
  }
  assert.ok(drops.length >= 2, `${drops.length} drops`);
  for (const d of drops) {
    assert.ok(d.length >= 8, `${d.length} events: ${d.map((e) => e.kind)}`);
    assert.ok(d.at(-1).bar - d[0].bar <= TUNING.drop.bars - 1, 'inside 8 bars');
    for (let i = 1; i < d.length; i++) assert.notEqual(d[i].kind, d[i - 1].kind);
    assert.ok(list.some((e) => e.type === 'vj-cut' && e.bar === d[0].bar), 'a cut with the first');
    assert.ok(!d.some((e) => e.kind === 'inverse'), 'no bar of the negative in a drop');
    assert.ok(!list.some((e) => e.type === 'vj-warp' && e.kind === 'flash' && e.bar >= d[0].bar && e.bar < d[0].bar + TUNING.drop.bars), 'no held white on a drop');
  }
  assert.notEqual(drops[0].map((e) => e.kind).join(), drops[1].map((e) => e.kind).join());
  const calm = barred('edm', 1, { bars: 176, motion: 'calm' }).list;
  assert.equal(calm.filter((e) => e.seq || e.type === 'vj-cut').length, 0, 'Calm keeps the plain drop');
});

ok('a_loud_dense_groove_has_about_three_times_the_big_effects', () => {
  const rate = (kind) => {
    let n = 0;
    let min = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const r = barred(kind, seed, { bars: 128 });
      n += r.list.filter(BIG).length;
      min += r.minutes;
    }
    return n / min;
  };
  const dense = rate('dense');
  const flat = rate('flat');
  const calm = rate('calm');
  // (without the accents: dense 2.1, flat 2.0, calm 0.5 a minute)
  assert.ok(dense > 5 && dense < 9, `dense ${dense.toFixed(2)}`);
  assert.ok(flat < 3, `flat ${flat.toFixed(2)}`);
  assert.ok(calm <= 1.2, `calm ${calm.toFixed(2)}`);
});

ok('the_last_bars_of_a_build_bring_no_swap_and_no_moment_and_a_breakdown_rests', () => {
  let held = 0;
  let swaps = 0;
  for (let seed = 1; seed <= 6; seed++) {
    // (a budget and a clock that would put a moment on every bar they may)
    const { list } = tuned({ ...BOLD, momentMeanS: 0.01, momentWaitS: 0 }, () => barred('edm', seed, { bars: 176 }));
    held += list.filter((e) => e.part === 'build' && e.tension >= TUNING.holdTension + 0.05 && e.pending !== 'drop' && (e.type === 'vj-moment' || e.type === 'vj-swap')).length;
    swaps += list.filter((e) => e.part === 'break' && e.type === 'vj-moment').length;
  }
  assert.equal(held, 0, 'nothing in the held bars');
  assert.equal(swaps, 0, 'no moment in a breakdown');
});
