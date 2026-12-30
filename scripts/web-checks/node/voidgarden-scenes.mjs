// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the scenes and their transitions (themes/voidgarden/vj/scenes.js, the conductor's scene hooks,
// the dip warp, tsl/cover.js's dark bands): a world stays 12 to 24 bars (8 or more before a drop) and changes on a phrase
// boundary, a beatless track still changes by 24 bars, every change is a crafted transition (a journey, a warp, a drift, a dip through black:
// never a plain crossfade), and the scene clock is silent with the music.
// Songs are fixtures/vj-songs.mjs's and, for the share of drops that cut, fixtures/bar-songs.mjs's. Run: node voidgarden-scenes.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { SOUNDS, framesOf } from './fixtures/bar-songs.mjs';
import { heardOf, songOf, stepFeed } from './fixtures/vj-songs.mjs';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { levelOf } from '../../../bins/svolderd/web/themes/voidgarden/layers/light-rig.js';
import { TUNING as CADENCE } from '../../../bins/svolderd/web/themes/voidgarden/vj/cadence.js';
import { SCENE, createScenes } from '../../../bins/svolderd/web/themes/voidgarden/vj/scenes.js';
import { TUNING as SURPRISE } from '../../../bins/svolderd/web/themes/voidgarden/vj/surprise.js';
import { WARPS } from '../../../bins/svolderd/web/themes/voidgarden/vj/state.js';
import { WORLD_KINDS } from '../../../bins/svolderd/web/themes/voidgarden/worlds/index.js';
import { FLASH, flashEnvelope, flashLength } from '../../../bins/svolderd/web/themes/voidgarden/tsl/hits.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const ALL = Object.freeze({ drift: 1, vjfx: true });
/** The dip's quickest way into black at Full (conductor.js `DIP_IN_S`), seconds. */
const DIP_IN_S_MIN = 0.6;

/** A song through the real director and the live VJ: the world changes (`jumps`, seconds), the transitions started
 * (`starts`: `{ at, type, kind, since }`, `since` the seconds from the section's start) and the section starts. */
function walk(kind, opts, { force = null, motion = 'full', rate = 30 } = {}) {
  const song = songOf(kind, opts);
  const feed = createFeed({ force });
  const level = levelOf(motion);
  feed.director.state.seed = 12.34;
  const jumps = [];
  const starts = [];
  const sections = [];
  const pends = []; // the director beat each pending drop began at
  let lastSection = 0;
  let wasPending = null;
  const prepares = []; // when the next world was asked for
  const fliesOut = () => feed.vj.V.journey.kind === 'approach' && feed.vj.V.journey.reverse;
  // an ink begins before the change and opens on it: `lead` is the seconds between
  const note = (at, type, kind, beats = 0) => starts.push({
    lead: kind === 'ink' ? feed.vj.V.warp.switchAt : 0, at, type, kind, since: at - lastSection, part: feed.vj.V.part, phase: (feed.director.state.beat + beats) % 4, beat: feed.director.state.beat + beats,
  });
  for (const step of song.steps(rate)) {
    const evs = feed.director.step(step.dt, heardOf(step));
    if (feed.director.state.pending !== wasPending) {
      wasPending = feed.director.state.pending;
      if (wasPending === 'drop') pends.push(feed.director.state.beat);
    }
    for (const e of evs) {
      if (e.type === 'section') {
        lastSection = step.t;
        sections.push({ at: step.t, section: e.section });
      }
    }
    feed.vj.step(step.dt, {
      director: feed.director.state, values: step.values, events: evs, level, afford: ALL, wallMs: step.t * 1000, wayOut: true, outside: true,
      jump: (i, c) => {
        jumps.push({ at: step.t, cover: c, kind: feed.director.state.worldAt(i).kind });
        // the endless zoom begins in the build; its change is the throw, which stands on the bar line it ends on
        if (feed.vj.V.warp.kind === 'zoom') note(step.t, 'vj-warp', 'zoom', feed.vj.V.zoom.long);
        // so does the flight out of a passage: its change is the burst of the wall at its end
        if (fliesOut()) note(step.t, 'vj-journey', 'approach');
        feed.director.jump(i, c);
      },
    });
    for (const e of evs) {
      if (e.type === 'vj-prepare' && e.kind !== null) prepares.push(step.t);
      if ((e.type === 'vj-warp' && e.kind !== 'zoom') || (e.type === 'vj-journey' && !fliesOut())) note(step.t, e.type, e.kind);
    }
  }
  return {
    song, jumps, starts, sections, pends, prepares, barS: 240 / song.bpm,
  };
}

/** The bars between the world changes of a walk (the first from the start). */
const gapsOf = (r) => r.jumps.map((j, i) => (j.at - (i ? r.jumps[i - 1].at : 0)) / r.barS);

// ---- the clock -------------------------------------------------------------------------------------------------

ok('the_scene_clock_shares_the_cadence_grid_and_draws_its_least_from_the_seed', () => {
  assert.equal(SCENE.gridBars, CADENCE.gridBars, 'one grid with the lenses and the glitch windows');
  assert.ok(SCENE.minBars[0] >= 12 && SCENE.minBars[1] < SCENE.maxBars && SCENE.maxBars <= 24);
  const seen = new Set();
  for (let seed = 0; seed < 200; seed++) {
    const a = createScenes({ seed });
    const b = createScenes({ seed });
    assert.equal(a.want, b.want, 'seeded');
    assert.ok(a.want >= SCENE.minBars[0] && a.want <= SCENE.minBars[1], `want ${a.want}`);
    seen.add(a.want);
    a.changed();
    assert.ok(a.want >= SCENE.minBars[0] && a.want <= SCENE.minBars[1]);
  }
  assert.ok(seen.size >= 4, `the least varies from seed to seed (${seen.size})`);
});

/** Plays `bars` bar starts as beat events into a fresh clock: `at(bar)` may give `{ events, ctx }` for that bar (a section event,
 * the director's pending phase), and `part` is what `due` is asked with. Returns the bar `due(part)` first says yes, the clock. */
function firstDue({ part = 'groove', bars = 80, beats = true, at = () => ({}), seed = 7 } = {}) {
  const s = createScenes({ seed });
  let found = -1;
  for (let b = 0; b < bars && found < 0; b++) {
    const { events = [], ctx = null } = at(b);
    const list = beats ? [...events, { type: 'beat', beat: b * 4 + 4, bpm: 120 }] : events;
    s.step(2, list, (b + 1) * 4, ctx);
    if (s.due(part)) found = b;
  }
  return { at: found, bars: s.bars, want: s.want, s };
}
/** The most a change may be decided at: the bar it must start by, less the retry bars. */
const CAP = SCENE.maxBars - 1 - SCENE.retryBars;

ok('a_scene_changes_only_past_its_least_on_a_section_start_the_grid_from_bar_16_or_at_the_most', () => {
  // nothing but beats: a groove or a drop takes the grid from bar 16 on, never before the least
  for (const part of ['groove', 'drop']) {
    const r = firstDue({ part });
    assert.ok(r.bars >= Math.max(r.want, SCENE.gridFrom) && r.bars <= CAP, `${part}: due at bar ${r.bars} (least ${r.want})`);
  }
  // a build, a breakdown and an intro wait for what follows them, until the most
  for (const part of ['build', 'break', 'intro']) {
    const r = firstDue({ part });
    assert.equal(r.bars, CAP, `${part}: only the most changes it (${r.bars})`);
  }
  // an owed change that something holds up is held no longer than the bar it must start by, sooner by a slower transition's lead
  for (const leadBars of [0, 3]) {
    const s = createScenes({ seed: 7 });
    let from = -1;
    for (let b = 0; b < 40 && from < 0; b++) {
      s.step(2, [{ type: 'beat', beat: b * 4 + 4, bpm: 120 }], (b + 1) * 4, { leadBars });
      if (s.due('groove') && s.last('groove')) from = s.bars;
    }
    assert.equal(from, SCENE.maxBars - 1 - leadBars, `lead ${leadBars}: the last bar is ${from}`);
  }
  // with no beat event at all the director's beat count stands in: the most is still reached
  assert.equal(firstDue({ beats: false, part: 'break', bars: 120 }).bars, CAP, 'no beat events: the most');
});

ok('a_drop_starts_the_change_on_its_first_downbeat_from_8_bars_and_the_bar_after_a_breakdown_from_12', () => {
  // a section event with no pending phase before it (a hand-made director): the first bar after it is the entry
  const early = firstDue({ part: 'build', at: (b) => (b === 6 ? { events: [{ type: 'section', section: 'drop' }] } : {}) });
  assert.ok(early.bars >= CAP, `a drop 6 bars in is too soon for a change (due at bar ${early.bars})`);
  const late = firstDue({ part: 'build', at: (b) => (b === 14 ? { events: [{ type: 'section', section: 'drop' }] } : {}) });
  assert.ok(late.bars >= SCENE.minBars[0] && late.at <= 15 + 1, `a drop at bar 14 takes the change on its downbeat (bar ${late.at}, ${late.bars} bars)`);
  assert.equal(late.s.entry, true);
  // a drop may cut a scene sooner than anything else: from its 8th bar, whether its event or its pending phase says so first
  assert.ok(SCENE.dropBars >= 8 && SCENE.dropBars < SCENE.minBars[0], `a drop's own least is ${SCENE.dropBars}`);
  for (const [how, at] of [['its event', (b) => (b === 9 ? { events: [{ type: 'section', section: 'drop' }] } : {})],
    ['its pending phase', (b) => ({ ctx: { active: true, section: 'build', pending: b >= 9 ? 'drop' : null, leadBars: 0 } })]]) {
    const r = firstDue({ part: 'build', at });
    assert.ok(r.bars >= SCENE.dropBars && r.bars <= SCENE.dropBars + 3, `a drop at bar 9 by ${how} takes the change (${r.bars} bars)`);
  }
  // the first bar after a breakdown does not, before the 12th
  for (const [how, at] of [['its event', (b) => (b === 4 ? { events: [{ type: 'section', section: 'break' }] } : b === 9 ? { events: [{ type: 'section', section: 'build' }] } : {})],
    ['its pending phase', (b) => (b === 4 ? { events: [{ type: 'section', section: 'break' }] } : { ctx: { active: true, section: 'break', pending: b >= 9 ? 'build' : null, leadBars: 0 } })]]) {
    const r = firstDue({ part: 'build', at });
    assert.ok(r.bars >= SCENE.minBars[0], `a build after a breakdown at bar 9 by ${how} changed a scene of ${r.bars} bars`);
  }
  // a build after an intro is no start; the section after a breakdown is one
  const build = firstDue({ part: 'build', at: (b) => (b === 14 ? { events: [{ type: 'section', section: 'build' }] } : {}) });
  assert.equal(build.bars, CAP, 'a build after an intro is not a start');
  const after = firstDue({ part: 'build', at: (b) => (b === 10 ? { events: [{ type: 'section', section: 'break' }] } : b === 15 ? { events: [{ type: 'section', section: 'build' }] } : {}) });
  assert.ok(after.at <= 20 + 1 && after.bars >= SCENE.minBars[0], `the section after a breakdown takes the change (bar ${after.at})`);
  // a breakdown is no start
  const brk = firstDue({ part: 'break', at: (b) => (b === 18 ? { events: [{ type: 'section', section: 'break' }] } : {}) });
  assert.equal(brk.bars, CAP, 'a breakdown is not a start');
});

ok('a_drop_pending_is_met_on_the_beat_grid_and_the_late_section_event_makes_no_second_entry', () => {
  // the director sees a drop 3.5 s late: the first downbeat after it began is the entry, the event 2 bars later is not
  const ctxOf = (pending) => ({ active: true, section: 'build', pending, leadBars: 0 });
  const s = createScenes({ seed: 7 });
  let dueAt = -1;
  for (let b = 0; b < 40 && dueAt < 0; b++) {
    const events = b === 21 ? [{ type: 'section', section: 'drop' }] : [];
    events.push({ type: 'beat', beat: b * 4 + 4, bpm: 120 });
    s.step(2, events, (b + 1) * 4, ctxOf(b >= 18 && b < 21 ? 'drop' : null));
    if (s.due('build')) dueAt = b;
  }
  assert.equal(dueAt, 18, `due on the downbeat the pending phase began on (bar ${dueAt})`);
  assert.equal(s.entry, true);
  s.changed();
  // and the section event two bars on does not make a second entry
  for (let b = 20; b < 23; b++) {
    const events = b === 21 ? [{ type: 'section', section: 'drop' }] : [];
    events.push({ type: 'beat', beat: b * 4 + 4, bpm: 120 });
    s.step(2, events, (b + 1) * 4, ctxOf(b < 21 ? 'drop' : null));
    assert.equal(s.due('drop'), false, `no second change at bar ${b}`);
  }
  // a pending phase that is gone before the next downbeat starts nothing; one still there at it does
  for (const stays of [false, true]) {
    const q = createScenes({ seed: 7 });
    let first = -1;
    let pend = null;
    for (let b = 0; b < 40 && first < 0; b++) {
      q.step(1, [{ type: 'beat', beat: b * 4 + 4, bpm: 120 }], (b + 1) * 4, { active: true, section: 'build', pending: pend, leadBars: 0 });
      if (b >= 12) {
        pend = b === 12 ? 'drop' : null;
        q.step(0.5, [], (b + 1.25) * 4, { active: true, section: 'build', pending: pend, leadBars: 0 });
        pend = b === 12 && stays ? 'drop' : null;
        q.step(0.5, [], (b + 1.5) * 4, { active: true, section: 'build', pending: pend, leadBars: 0 });
      }
      if (q.due('build')) first = b;
    }
    assert.equal(first, stays ? 13 : CAP - 1, `${stays ? 'a drop still pending at the downbeat' : 'a drop gone before it'}: due at bar ${first}`);
  }
});

ok('every_world_change_starts_on_a_downbeat_and_a_drop_s_on_the_drop_s_own', () => {
  const was = { ...SURPRISE };
  Object.assign(SURPRISE, { momentGapS: 1e6 }); // no crazy moment holds a change up: a held-up change is tried again a bar later
  try {
  // the scene clock's bar and the conductor's (`floor(beat / 4)`) are one count: through the real director a change starts
  // within half a beat of a bar line, never on the bar's 4th beat
  let all = 0;
  let drops = 0;
  for (const [label, kind, opts] of [['edm at 126 bpm', 'edm', { seed: 3, bars: 400, bpm: 126 }], ['edm at 177 bpm', 'edm', { seed: 4, bars: 400, bpm: 177 }],
    ['edm at 108 bpm', 'edm', { seed: 6, bars: 400, bpm: 108 }], ['dense at 130 bpm', 'dense', { seed: 2, bars: 400 }], ['flat at 128 bpm', 'flat', { seed: 2, bars: 400 }]]) {
    const r = walk(kind, opts);
    assert.ok(r.starts.length >= 6, `${label}: ${r.starts.length} changes`);
    for (const st of r.starts) {
      all++;
      // (a beat event that comes after the bar line still takes the change up to half a beat in: conductor.js)
      assert.ok(st.phase < 0.5 || st.phase > 3.95, `${label}: a ${st.kind} change started ${st.phase.toFixed(2)} beats into its bar (${(st.at / r.barS).toFixed(1)} bars in)`);
    }
    // a change that a drop takes starts within a quarter of a bar of the drop's entry: the first bar line after its pending phase began
    for (const beat of r.pends) {
      const entry = Math.ceil((beat - 0.05) / 4) * 4;
      const near = r.starts.find((st) => st.beat >= entry - 1 && st.beat <= entry + 8);
      if (!near || near.beat < entry - 0.25) continue;
      drops++;
      assert.ok(near.beat - entry <= 4 * 0.25, `${label}: the drop's entry is beat ${entry} and the world changed at beat ${near.beat.toFixed(2)}`);
    }
  }
  assert.ok(drops >= 4, `${drops} drops took their change`);
  console.log(`  ${all} changes, all on a bar line; ${drops} drop changes within a quarter bar of the drop's entry`);
  } finally { Object.assign(SURPRISE, was); }
});

ok('a_slower_transition_s_lead_owes_the_change_that_many_bars_sooner', () => {
  // `due()` with `leadBars: 3` (a Calm transition takes 3 bars off the most) is owed 3 bars before `leadBars: 0`
  const owedAt = (leadBars) => {
    const s = createScenes({ seed: 7 });
    for (let b = 0; b < 80; b++) {
      s.step(2, [{ type: 'beat', beat: b * 4 + 4, bpm: 120 }], (b + 1) * 4, { active: true, section: 'build', pending: null, leadBars });
      if (s.due('build')) return s.bars;
    }
    return -1;
  };
  assert.equal(owedAt(0) - owedAt(3), 3, `lead 3 owes at bar ${owedAt(3)}, lead 0 at bar ${owedAt(0)}`);
});

ok('a_drop_can_wait_past_the_most_by_the_grace_the_user_gives_and_by_default_waits_for_nothing', () => {
  assert.equal(SCENE.graceBars, 0, 'the most is a cap: no grace until the user says otherwise');
  assert.equal(typeof SCENE.graceBars, 'number');
  // the grace is read where the most is: a pending drop moves it by that many bars (0 here, so it does not)
  const r = firstDue({ part: 'groove', at: () => ({ ctx: { active: true, section: 'groove', pending: 'drop', leadBars: 0 } }) });
  assert.ok(r.bars <= CAP + SCENE.graceBars + 1, `a pending drop holds the change no longer than the grace (bar ${r.bars})`);
});

ok('the_bars_do_not_count_while_quiet_paused_muted_gapped_or_at_still_and_a_60_s_gap_leaves_them_as_they_were', () => {
  const s = createScenes({ seed: 7 });
  const play = (b0, n, ctx, beats = true) => {
    for (let b = b0; b < b0 + n; b++) s.step(2, beats ? [{ type: 'beat', beat: b * 4 + 4, bpm: 120 }] : [], (b + 1) * 4, ctx);
  };
  play(0, 12, { active: true });
  const before = s.bars;
  assert.ok(before >= 11);
  for (const beats of [true, false]) {
    play(12, 30, { active: false }, beats); // 60 s of silence, pause, mute (the beat events go on) or a gap
    assert.equal(s.bars, before, `${beats ? 'with' : 'without'} beat events: the bars stay`);
  }
  assert.equal(s.due('groove'), false, 'and nothing is due when the music comes back');
  play(42, 4, { active: true });
  assert.ok(s.bars <= before + 4, `4 bars of music add 4 bars at most (${s.bars})`);
});

ok('a_changed_scene_starts_over_with_a_new_least', () => {
  const s = createScenes({ seed: 3 });
  for (let b = 0; b < 20; b++) s.step(2, [{ type: 'beat', beat: b * 4 + 4 }], (b + 1) * 4);
  assert.ok(s.bars >= 12);
  const first = s.want;
  s.changed();
  assert.ok(s.bars <= 0, 'a fresh scene has no whole bar');
  assert.equal(s.due('groove'), false, 'a fresh scene is not due');
  assert.equal(s.scenes, 1);
  const wants = new Set([first]);
  for (let i = 0; i < 30; i++) { s.changed(); wants.add(s.want); }
  assert.ok(wants.size >= 5, 'each scene draws its own least');
});

// ---- the fixtures ----------------------------------------------------------------------------------------------

const FIXTURES = [
  ['edm at 128 bpm', 'edm', { seed: 3, bars: 400 }],
  ['edm at 175 bpm', 'edm', { seed: 4, bars: 400, bpm: 175 }],
  ['dense at 130 bpm', 'dense', { seed: 2, bars: 400 }],
  ['flat at 128 bpm', 'flat', { seed: 2, bars: 400 }],
];

/** The bars from the previous world change to the start of each transition (the first from the song's start). */
const startGaps = (r) => r.starts.map((st, i) => (st.at - (i ? r.jumps[i - 1]?.at ?? 0 : 0)) / r.barS);

/** Whether the change at `at` seconds of a walk is a drop's: the drop's section event is a few seconds from it. */
const dropAt = (r, at) => r.sections.some((x) => x.section === 'drop' && Math.abs(x.at - at) <= 6);

ok('a_world_stays_12_to_24_bars_on_three_fixtures_and_the_175_bpm_one', () => {
  for (const [label, kind, opts] of FIXTURES) {
    const r = walk(kind, opts);
    const gaps = gapsOf(r);
    assert.ok(gaps.length >= Math.floor(r.song.bars / 24), `${label}: ${gaps.length} changes in ${r.song.bars} bars`);
    // the 24 bars count to the transition's start (the switch comes a second or two into it); at least 12 to the switch, 8 to a drop's
    gaps.forEach((g, i) => assert.ok(g >= (dropAt(r, r.jumps[i].at) ? SCENE.dropBars : 12) && g <= 24 + 2, `${label}: a world stayed ${g.toFixed(1)} bars (${gaps.map((x) => x.toFixed(1))})`));
    for (const g of startGaps(r)) assert.ok(g <= SCENE.maxBars + SCENE.graceBars, `${label}: a change started ${g.toFixed(1)} bars in (most ${SCENE.maxBars} + ${SCENE.graceBars})`);
  }
});

/** Whether the song starts a drop, or what follows a breakdown, within 7 bars before `bar` (the pending phase is heard up to 3 bars late, and a change that something holds up, a moment of 4 bars at most, is tried again on the next downbeats; the next grid bar is 8 on). */
const onStart = (song, bar) => song.parts.some((p, i) => (p.part === 'drop' || song.parts[i - 1]?.part === 'break') && bar - p.from >= -0.1 && bar - p.from <= 7);

ok('the_users_boundaries_win_most_changes_start_on_a_drop_or_after_a_breakdown_when_the_music_allows', () => {
  // the edm song's drops are 48 bars apart (a 32-bar drop, a 16-bar breakdown): with at most 24 bars for a world, one change
  // in between is unavoidable, so every other change at best is on a start (the first world, from the song's start, is no start: 7 or 8 of 16)
  let all = 0;
  let on = 0;
  const lines = [];
  for (const [label, kind, opts] of [FIXTURES[0], FIXTURES[1], ['edm at 128 bpm, seed 5', 'edm', { seed: 5, bars: 400 }], ['edm at 150 bpm', 'edm', { seed: 6, bars: 400, bpm: 150 }]]) {
    const r = walk(kind, opts);
    const marks = r.starts.map((st) => onStart(r.song, st.at / r.barS));
    all += marks.length;
    on += marks.filter(Boolean).length;
    lines.push(`${label}: ${marks.filter(Boolean).length} of ${marks.length}`);
    for (const g of startGaps(r)) assert.ok(g <= SCENE.maxBars + SCENE.graceBars, `${label}: started ${g.toFixed(1)} bars in`);
  }
  console.log(`  changes on a drop start / after a breakdown: ${on} of ${all} (${((100 * on) / all).toFixed(0)} %): ${lines.join('; ')}`);
  // a world of 12 to 24 bars against drops 48 bars apart: under half of the changes can fall on one, and the most (the 19th bar
  // decides) comes before the grid has had a bar in many of them
  assert.ok(on / all >= 0.18, `${on} of ${all} changes start on a drop or after a breakdown`);
  // and in the 112-bar walk of the song the world changes at the first drop (bar 32)
  const r = walk('edm', { seed: 3, bars: 112 });
  assert.ok(r.starts.some((st) => { const b = st.at / r.barS; return b >= 31 && b <= 36; }), `no change at the drop at bar 32 (${r.starts.map((st) => (st.at / r.barS).toFixed(1))})`);
});

/** Six shapes of a song, in bars: intro, build, drop, breakdown, verse, chorus. */
const PARTS = {
  i: [16, SOUNDS.pads], b: [16, { ...SOUNDS.band, level: -30, kick: -26 }], h: [8, { ...SOUNDS.band, level: -30, kick: -26 }],
  D: [32, SOUNDS.drop], d: [16, SOUNDS.drop], k: [16, SOUNDS.pads], j: [8, SOUNDS.bridge], v: [16, SOUNDS.verse], w: [24, SOUNDS.verse],
};
const SHAPES = ['ibDkDkbD', 'idkdjDkd', 'vjdvjdkd', 'whdwhdjD', 'ihDjhDkD', 'vhdkbDjd'];

/** A bar song live, 30 frames a second: its drops (`{ t, bars }`: the scene's bars when the drop was first heard), its changes and
 * the lengths of its scenes in seconds with whether a drop ended each. */
function playBars(shape, bpm, seed) {
  const chords = [[0, false], [9, true], [5, false], [7, false]];
  const parts = [...shape].map((k) => ({ name: k, bars: PARTS[k][0], chords, sound: PARTS[k][1], beatless: PARTS[k][1] === SOUNDS.pads }));
  const feed = createFeed({ force: null });
  let heard = null;
  feed.model.step = () => ({ frame: heard });
  feed.capture({ capture: 'running', sink: 'x', why: null });
  const page = { host: { track: { headline: `${shape} ${seed}`, artist: 'x' } } };
  const frames = framesOf({ bpm, seed, vary: 0.3, parts });
  const out = { drops: [], starts: [], scenes: [] };
  let ms = 0;
  let from = 0;
  let pend = null; // the scene's bars when the drop on the way was first heard
  for (let f = frames.next(); f; f = frames.next()) {
    heard = { ...f, t: ms };
    for (let b = 0; b < f.left.length; b++) {
      feed.model.left[b] = f.left[b] / 255;
      feed.model.right[b] = f.right[b] / 255;
    }
    ms += 1000 / 30;
    const bars = feed.vj.scenes.bars;
    const s = feed.step(1 / 30, ms, { page, level: 1, wallMs: ms, afford: ALL });
    if (s.director.pending === 'drop') pend ??= bars;
    for (const e of s.events) {
      if (e.type === 'section') {
        if (e.section === 'drop') out.drops.push({ t: ms / 1000, bars: pend ?? bars });
        pend = null;
      } else if ((e.type === 'vj-warp' && e.kind !== 'zoom') || e.type === 'vj-journey') out.starts.push(ms / 1000);
      else if (e.type === 'reseed') {
        // (the endless zoom begins in the build: its cut is the throw)
        if (feed.vj.V.warp.kind === 'zoom') out.starts.push(ms / 1000);
        out.scenes.push(ms / 1000 - from);
        from = ms / 1000;
      }
    }
  }
  return out;
}

ok('most_drops_cut_and_few_scenes_are_under_20_s', () => {
  const all = { drops: 0, cut: 0, old: 0, missed: 0, scenes: 0, short: 0 };
  for (const bpm of [90, 125, 174]) for (const [i, shape] of SHAPES.entries()) {
    const r = playBars(shape, bpm, 10 + i);
    for (const drop of r.drops) {
      // (a loud verse that opens a song is heard as a drop: the song's own first world has just begun)
      if (drop.t < (8 * 240) / bpm) continue;
      const cut = r.starts.some((at) => at >= drop.t - 4.5 && at <= drop.t + 1);
      all.drops++;
      if (cut) all.cut++;
      if (drop.bars >= SCENE.dropBars) {
        all.old++;
        if (!cut) all.missed++;
      }
    }
    all.scenes += r.scenes.length;
    all.short += r.scenes.filter((x) => x < 20).length;
  }
  console.log(`  drops that cut: ${all.cut} of ${all.drops} (${((100 * all.cut) / all.drops).toFixed(0)} %); drops that met a scene of ${SCENE.dropBars} bars or more and did not: ${all.missed} of ${all.old}; scenes under 20 s: ${all.short} of ${all.scenes}`);
  assert.ok(all.cut / all.drops >= 0.55, `${all.cut} of ${all.drops} drops cut`);
  assert.ok(all.missed <= all.old * 0.1, `${all.missed} of ${all.old} drops found the scene old enough and did not cut`);
  assert.ok(all.short / all.scenes <= 0.12, `${all.short} of ${all.scenes} scenes were under 20 s`);
});

/** The abstract world kinds. */
const ABSTRACT = WORLD_KINDS.filter((k) => k !== 'ground');

ok('a_scene_lasts_about_40_s_at_128_bpm_and_the_next_world_is_ready_a_bar_ahead', () => {
  const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
  const seconds = [];
  for (const [kind, seed] of [['edm', 3], ['flat', 2], ['dense', 2], ['calm', 2]]) {
    const r = walk(kind, { seed, bars: 400 });
    r.jumps.forEach((j, i) => seconds.push(j.at - (i ? r.jumps[i - 1].at : 0)));
  }
  console.log(`  a scene at 128 bpm: ${mean(seconds).toFixed(1)} s over ${seconds.length}`);
  assert.ok(mean(seconds) >= 36 && mean(seconds) <= 44, `a scene lasts ${mean(seconds).toFixed(1)} s on average`);
  // at 175 bpm, the shortest scenes in seconds, the world is asked for a bar or more before its change starts
  for (const [kind, seed] of [['edm', 4], ['flat', 4]]) {
    const r = walk(kind, { seed, bars: 400, bpm: 175 });
    r.starts.forEach((st) => {
      const asked = r.prepares.filter((at) => at < st.at).at(-1);
      assert.ok(asked !== undefined && (st.at - asked) / r.barS >= 1, `${kind}: ${((st.at - asked) / r.barS).toFixed(2)} bars ahead`);
    });
  }
});

ok('one_hour_tracks_show_every_abstract_kind_between_them_and_none_takes_over', () => {
  // (the music leans the pick: a loud hour has no call for the sky or the sea, so the kinds are counted over both)
  const shown = new Set();
  for (const [kind, seed] of [['flat', 500], ['dense', 501]]) {
    const r = walk(kind, { seed, bars: 1920 }, { rate: 10 });
    const count = {};
    for (const j of r.jumps) count[j.kind] = (count[j.kind] ?? 0) + 1;
    const total = r.jumps.length;
    const line = ABSTRACT.map((k) => `${k} ${(100 * (count[k] ?? 0) / total).toFixed(0)}`).join(', ');
    console.log(`  ${kind}: ${total} scenes in ${(r.song.seconds / 60).toFixed(0)} min, % ${line}`);
    for (const k of ABSTRACT) if (count[k] > 0) shown.add(k);
    assert.ok(ABSTRACT.filter((k) => count[k] > 0).length >= 5, `${kind}: few kinds (${line})`);
    for (const k of ABSTRACT) assert.ok((count[k] ?? 0) <= total * 0.25, `${kind}: ${k} takes over (${line})`);
  }
  assert.equal(shown.size, ABSTRACT.length, `${[...shown]}`);
});

ok('a_beatless_track_still_changes_its_world_by_24_bars', () => {
  // the calm fixture has no kick, so its frames carry no beat flag: the changes come on the scene clock alone
  const r = walk('calm', { seed: 2, bars: 400 });
  const gaps = gapsOf(r);
  assert.ok(gaps.length >= 10, `${gaps.length} changes`);
  for (const g of gaps) assert.ok(g >= 12 && g <= 24, `a calm world stayed ${g.toFixed(1)} bars`);
  // and by hand: a director whose beat count runs and whose events are always empty
  const feed = createFeed({ force: null });
  const seed = 5;
  const d = {
    seed, beat: 0, bpm: 120, section: 'intro', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy: 0.3, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => seed + w * 1.3,
  };
  const at = [];
  for (let i = 0; i < 30 * 400; i++) {
    d.beat += (1 / 30) * 2;
    feed.vj.step(1 / 30, {
      director: d, values: { loud: 0.3, flux: 0.1 }, events: [], level: 1, afford: ALL, wallMs: 0,
      jump: (index) => { at.push(d.beat / 4); d.world = index; },
    });
  }
  assert.ok(at.length >= 6, `empty events: ${at.length} changes in ${(d.beat / 4).toFixed(0)} bars`);
  at.forEach((bar, i) => {
    const gap = bar - (i ? at[i - 1] : 0);
    assert.ok(gap >= 12 && gap <= 24, `empty events: a world stayed ${gap.toFixed(1)} bars`);
  });
});

ok('a_change_starts_on_a_phrase_boundary_or_at_the_most', () => {
  for (const [label, kind, opts] of FIXTURES.slice(0, 3)) {
    const r = walk(kind, opts);
    const gaps = startGaps(r);
    r.starts.forEach((s, i) => {
      const scene = gaps[i] + s.lead / r.barS;
      const since = s.since + s.lead;
      const forced = scene >= CAP - 1.5; // the first scene's bar line at the song's start is a whole bar (1 more than a later scene's count)
      const entry = onStart(r.song, s.at / r.barS);
      const onGrid = [0, 1].includes(Math.round(since / r.barS) % SCENE.gridBars) || since / r.barS < 1.5;
      assert.ok(forced || entry || (onGrid && scene >= SCENE.gridFrom - 0.5), `${label}: a ${s.kind} change at scene bar ${scene.toFixed(1)}, ${(since / r.barS).toFixed(1)} bars into its section`);
      assert.ok(s.part !== 'build' || forced || entry, `${label}: a build changes its world only at the most or after a breakdown`);
    });
  }
});

ok('every_world_change_is_a_crafted_transition_never_a_plain_crossfade', () => {
  assert.ok(WARPS.includes('dip'), 'the fade through black is a warp');
  const known = new Set([...WARPS, 'climb', 'dive', 'dissolve', 'glyph-rise', 'flip']);
  for (const [label, kind, opts] of FIXTURES) {
    const r = walk(kind, opts);
    assert.equal(r.starts.length >= r.jumps.length - 1, true, `${label}: a transition for every change`);
    r.jumps.forEach((j) => assert.ok(['warp', 'drift', 'journey'].includes(j.cover), `${label}: a change under cover ${j.cover}`));
    for (const s of r.starts) assert.ok(s.type === 'vj-journey' || WARPS.includes(s.kind), `${label}: ${s.type} ${s.kind}`);
    // each change comes at the switch of its transition: a start within 6 s before it
    r.jumps.forEach((j) => assert.ok(r.starts.some((s) => j.at - s.at >= 0 && j.at - s.at <= 8), `${label}: a change at ${j.at.toFixed(1)} s with no transition before it`));
  }
  assert.ok(known.size >= 6);
});

ok('the_dip_fades_through_black_and_never_on_a_drop', () => {
  // forced: a black hit of the warp's own length, the world changes in its black
  const feed = createFeed({ force: { warp: 'dip' } });
  const song = songOf('edm', { seed: 3, bars: 112 });
  feed.director.state.seed = 12.34;
  let kind = null;
  let dur = 0;
  let switchAt = 0;
  let jumpAge = -1;
  const level = levelOf('full');
  for (const step of song.steps(30)) {
    stepFeed(feed, step, {
      level, afford: ALL,
      jump: (i, c) => { if (kind !== null && jumpAge < 0) jumpAge = feed.vj.V.warp.age; feed.director.jump(i, c); },
    });
    const V = feed.vj.V;
    if (V.warp.kind === 'dip' && kind === null) {
      kind = V.hit.kind;
      dur = V.hit.dur;
      switchAt = V.warp.switchAt;
    }
  }
  assert.equal(kind, 'black', 'the dip is a black hit');
  assert.ok(switchAt >= 0.6 && switchAt <= 0.9, `it goes under black in ${switchAt.toFixed(2)} s (a flash: ${FLASH.inS})`);
  assert.equal(dur, flashLength(switchAt), 'its length: the way in, the hold, the fade out');
  assert.ok(jumpAge >= switchAt - 1e-6 && jumpAge <= switchAt + 0.1, `the world changes at the switch (${jumpAge} vs ${switchAt})`);
  assert.equal(flashEnvelope(switchAt, switchAt, dur), 1, 'full black at the switch');
  assert.equal(flashEnvelope(0.001, switchAt, dur) < 0.1, true, 'and not at the start');
  // unforced, over a long mix: dips come, and never at a drop
  let dips = 0;
  for (const [, kindName, opts] of FIXTURES) {
    for (const s of walk(kindName, opts).starts) {
      if (s.kind !== 'dip') continue;
      dips++;
      assert.notEqual(s.part, 'drop', 'a drop is released by light, not by black');
    }
  }
  assert.ok(dips >= 1, `a dip is picked now and then (${dips})`);
});

ok('the_dip_at_calm_is_slower_but_still_goes_to_full_black', () => {
  const feed = createFeed({ force: { warp: 'dip' } });
  const song = songOf('edm', { seed: 3, bars: 112 });
  feed.director.state.seed = 12.34;
  const level = levelOf('calm');
  let seen = null;
  for (const step of song.steps(30)) {
    stepFeed(feed, step, { level, afford: ALL });
    const V = feed.vj.V;
    if (V.warp.kind === 'dip' && seen === null) seen = { k: V.hit.k, kind: V.hit.kind, switchAt: V.warp.switchAt, dur: V.hit.dur };
  }
  assert.ok(seen, 'a dip ran at Calm');
  assert.equal(seen.kind, 'black');
  assert.ok(seen.switchAt >= DIP_IN_S_MIN * 1.5 - 1e-9, `slower at Calm: ${seen.switchAt.toFixed(2)} s in`);
  assert.equal(seen.k * flashEnvelope(seen.switchAt, seen.switchAt, seen.dur), 1, `full black at the switch (strength ${seen.k})`);
});

ok('a_breakdown_ends_a_crazy_moment_that_runs_into_it', () => {
  // a breakdown strips to the scene and one accent: nothing of the drop's moments is left in it
  // (the budget deep and the wait short, so a moment is in force at many of the flips to the breakdown)
  const was = { ...SURPRISE };
  Object.assign(SURPRISE, { cap: 99, start: 99, momentGapS: 0, momentMeanS: 1 });
  try {
    let running = 0;
    for (let k = 0; k < 60; k++) {
      const feed = createFeed({ force: null });
      const seed = 5;
      const d = {
        seed, beat: 0, bpm: 120, section: 'drop', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
        groove: { energy: 0.5, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => seed + w * 1.3,
      };
      const step = () => {
        d.beat += (1 / 30) * 2;
        feed.vj.step(1 / 30, {
          director: d, values: { loud: 0.6, flux: 0.2 }, events: [], level: 1, afford: ALL, wallMs: 0, jump: () => {},
        });
      };
      for (let i = 0; i < Math.round((24 + k * 0.45) * 30); i++) step();
      const was = feed.vj.V.moment.kind;
      d.section = 'break';
      step();
      step();
      if (was) running++;
      assert.equal(feed.vj.V.moment.kind, null, `flip ${k}: a ${was} moment is left in the breakdown`);
    }
    assert.ok(running >= 2, `a moment was running at ${running} of the flips`);
  } finally { Object.assign(SURPRISE, was); }
});

ok('a_drop_ends_a_crazy_moment_that_runs_into_it_and_takes_the_world_change_on_its_downbeat', () => {
  // the scene is old enough (20 bars of a build) when a drop is pending; a crazy moment in force at that time does not hold the
  // change up: the moment ends on the drop's downbeat and the change starts there (the budget deep and the wait short, so a
  // moment is in force at many of the drops)
  const was = { ...SURPRISE };
  Object.assign(SURPRISE, { cap: 99, start: 99, momentGapS: 0, momentMeanS: 1, momentWaitS: 0 });
  try {
    let running = 0;
    let late = 0;
    for (let k = 0; k < 60; k++) {
      const jumps = [];
      const feed = createFeed({ force: null });
      const seed = 5;
      const d = {
        seed, beat: 0, bpm: 120, section: 'build', pending: null, peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
        groove: { energy: 0.5, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => seed + w * 1.3,
      };
      const step = (events = []) => {
        d.beat += (1 / 30) * 2;
        feed.vj.step(1 / 30, {
          director: d, values: { loud: 0.6, flux: 0.2 }, events, level: 1, afford: ALL, wallMs: 0, jump: (i, c) => jumps.push({ i, c, beat: d.beat }),
        });
      };
      for (let i = 0; i < Math.round((34 + k * 0.17) * 30); i++) step();
      const had = jumps.length;
      const kind = feed.vj.V.moment.kind;
      d.pending = 'drop';
      const entry = Math.ceil(d.beat / 4) * 4;
      for (let i = 0; i < Math.round(3.5 * 30); i++) step();
      d.pending = null;
      d.section = 'drop';
      step([{ type: 'section', section: 'drop' }]);
      for (let i = 0; i < 60; i++) step();
      if (kind) running++;
      const first = jumps[had];
      if (kind && had === 0 && !(first && first.beat <= entry + 4)) late++;
    }
    assert.ok(running >= 2, `a moment was in force at ${running} of the drops`);
    assert.equal(late, 0, `${late} drops lost their world change to a moment that was running`);
  } finally { Object.assign(SURPRISE, was); }
});

ok('the_scene_clock_is_silent_with_the_music_and_at_still', () => {
  const silent = walk('silence', { seed: 1, bars: 200 });
  assert.equal(silent.jumps.length, 0, 'no change in silence');
  const still = walk('edm', { seed: 3, bars: 400 }, { motion: 'still' });
  assert.equal(still.starts.length, 0, 'no transition at Still');
});

// ---- the clock through the conductor: silence, a new track, Calm ------------------------------------------------

/** A hand-made director (a beat count that runs at 120 bpm and no events) through the live VJ. */
function bed(level = 1) {
  const feed = createFeed({ force: null });
  const d = {
    seed: 5, beat: 0, bpm: 120, section: 'intro', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
    groove: { energy: 0.3, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => 5 + w * 1.3,
  };
  const jumps = [];
  const run = (seconds, { loud = 0.3, still = false, lvl = level, dt = 1 / 30 } = {}) => {
    for (let i = 0; i < Math.round(seconds / dt) && jumps.length === 0; i++) {
      d.beat += dt * 2;
      d.still = still;
      feed.vj.step(dt, {
        director: d, values: { loud, flux: 0.1 }, events: [], level: lvl, afford: ALL, wallMs: 0,
        jump: (index) => { jumps.push(d.beat / 4); d.world = index; },
      });
    }
  };
  return { feed, d, jumps, run, bars: () => feed.vj.scenes.bars };
}

ok('a_60_s_gap_in_the_music_leaves_the_scene_s_bars_where_they_were', () => {
  const modes = {
    paused_or_muted: { still: true },
    silent: { loud: 0.01 },
    still_motion: { lvl: 0 },
    step_gaps: { dt: 1.5 },
  };
  for (const [name, mode] of Object.entries(modes)) {
    const b = bed();
    b.run(24); // 12 bars of music
    assert.equal(b.jumps.length, 0);
    const before = b.bars();
    assert.ok(before >= 10 && before <= 12, `${name}: ${before} bars before the gap`);
    b.run(60, mode);
    assert.equal(b.jumps.length, 0, `${name}: no change in the gap`);
    assert.equal(b.bars(), before, `${name}: the bars stay through 60 s`);
    const at = b.d.beat;
    b.run(100); // the music is back
    assert.equal(b.jumps.length, 1, `${name}: the world changes`);
    assert.ok(b.jumps[0] - at / 4 >= 16 - before, `${name}: the change comes ${(b.jumps[0] - at / 4).toFixed(1)} music bars after the gap, from ${before} bars in`);
  }
});

ok('a_new_track_restarts_the_scene_clock_so_its_first_world_gets_its_full_12_to_24_bars', () => {
  for (const seed of [3, 5, 8]) {
    const b = bed();
    b.d.seed = seed;
    b.run(22); // 11 bars: not yet (the least is 12 to 16)
    if (b.jumps.length) continue; // a seed whose first world has changed already says nothing
    const at = b.d.beat;
    b.d.seed = seed + 100; // a new track
    b.run(2);
    assert.ok(b.bars() <= 1, `a new track starts its scene over (${b.bars()} bars)`);
    b.run(200);
    const stayed = b.jumps[0] - at / 4;
    assert.ok(stayed >= 12 && stayed <= 24, `seed ${seed}: the new track's first world stayed ${stayed.toFixed(1)} bars`);
  }
});

ok('calm_at_175_bpm_stays_within_24_bars_to_the_switch_and_starts_every_change_by_the_24th', () => {
  for (const [label, kind, opts] of [FIXTURES[1], ['dense at 175 bpm', 'dense', { seed: 4, bars: 400, bpm: 175 }], ['flat at 175 bpm', 'flat', { seed: 4, bars: 400, bpm: 175 }]]) {
    const calm = walk(kind, opts, { motion: 'calm' });
    assert.ok(calm.jumps.length >= 6, `${label}: ${calm.jumps.length} changes at Calm`);
    // Calm's transitions are slower (x1.5): it decides earlier by the difference, so a world is gone by the 24th bar
    for (const g of gapsOf(calm)) assert.ok(g <= SCENE.maxBars + SCENE.graceBars, `${label}: a Calm world stayed ${g.toFixed(1)} bars to its switch`);
    for (const g of startGaps(calm)) assert.ok(g <= SCENE.maxBars + SCENE.graceBars, `${label}: a Calm change started ${g.toFixed(1)} bars in`);
  }
});

ok('the_grace_is_read_while_a_build_a_breakdown_or_a_drop_runs_and_never_past_the_most_plus_the_grace', () => {
  const was = SCENE.graceBars;
  try {
    for (const part of ['build', 'break']) {
      SCENE.graceBars = 0;
      const none = firstDue({ part }).bars;
      SCENE.graceBars = 8;
      const with8 = firstDue({ part }).bars;
      assert.equal(none, CAP, `${part}: grace 0 changes at the most (${none})`);
      assert.equal(with8, CAP + 8, `${part}: grace 8 waits ${with8 - none} bars more (8)`);
    }
    // a groove is not waiting for anything: the grace does not move it
    SCENE.graceBars = 8;
    assert.ok(firstDue({ part: 'groove' }).bars <= CAP, 'a groove is not held');
    // through the director: a world runs past the most only in a build, a breakdown or a drop, and never past the most + 8
    let past = 0;
    for (const [kind, opts] of [['edm', { seed: 3, bars: 400 }], ['edm', { seed: 4, bars: 400, bpm: 175 }], ['flat', { seed: 2, bars: 400 }]]) {
      const r = walk(kind, opts);
      const gaps = startGaps(r);
      r.starts.forEach((st, i) => {
        assert.ok(gaps[i] <= SCENE.maxBars + 8, `grace 8: a change started ${gaps[i].toFixed(1)} bars in`);
        if (gaps[i] > SCENE.maxBars) { past++; assert.ok(['build', 'break', 'drop'].includes(st.part), `grace 8: a change past the most in a ${st.part}`); }
      });
    }
    console.log(`  grace 8: ${past} changes past the most`);
  } finally { SCENE.graceBars = was; }
});

console.log(`voidgarden-scenes: ${n} ok`);
