/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's slow-start option (themes/voidgarden/vj/slowstart.js and its hook in vj/conductor.js):
// the pace's table (off is 1; the start rises from the floor to 1 over 20 min and stays at 1 however late or long the
// session; Still, forced words and the debug words), the session clock (live music only, a new start after 45 min
// without, the option off and on), the pace never stepping, no hour or clock read anywhere, and the conductor: with the
// option on in the start it has fewer crazy moments (a longer mean gap) and a lower swap rate than without, a drop still
// fires its hit, the same fixture twice gives the same events.
// No wall clock and no TZ: every number is handed in. Run: node voidgarden-slowstart.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { START, createStart, paceOf } from '../../../bins/svolderd/web/themes/voidgarden/vj/slowstart.js';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { songOf } from './fixtures/vj-songs.mjs';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a} vs ${b}`);
const ON = { on: true };

ok('off_is_exactly_one_whatever_the_numbers', () => {
  for (const sessionS of [0, 600, 1200, 7201, 1e6]) assert.equal(paceOf({ on: false, sessionS }), 1);
  assert.equal(paceOf({}), 1, 'no arguments: off');
});

ok('the_start_rises_from_the_floor_to_one_over_twenty_minutes_and_never_falls', () => {
  near(paceOf({ ...ON, sessionS: 0 }), START.floor, 'the start');
  near(paceOf({ ...ON, sessionS: 0 }), 0.55, 'the floor is 0.55');
  near(paceOf({ ...ON, sessionS: 600 }), 0.775, 'the middle of a smoothstep');
  near(paceOf({ ...ON, sessionS: 1200 }), 1, 'the end');
  let prev = 0;
  for (let s = 0; s <= 1200; s += 10) {
    const k = paceOf({ ...ON, sessionS: s });
    assert.ok(k >= prev - 1e-12 && k >= 0.55 - 1e-12 && k <= 1, `monotone at ${s}`);
    prev = k;
  }
});

ok('after_the_start_the_pace_is_one_however_long_the_session_and_whatever_the_hour', () => {
  for (const s of [1200, 3600, 7200, 7201, 7800, 3 * 3600, 30000]) assert.equal(paceOf({ ...ON, sessionS: s }), 1, `full pace at ${s}`);
  // 03:00 local and after 3 h of live music: an hour handed in is ignored, and the session never lowers the pace
  assert.equal(paceOf({ ...ON, sessionS: 3 * 3600, hour: 3 }), 1, 'hour 03 and 3 h of music');
  for (const hour of [0, 1, 2, 3, 5, 6, 12, 23]) assert.equal(paceOf({ ...ON, sessionS: 5000, hour }), 1, `hour ${hour}`);
  near(paceOf({ ...ON, sessionS: 300, hour: 3 }), paceOf({ ...ON, sessionS: 300 }), 'the hour changes nothing in the start');
  const n3 = createStart();
  const at3 = { on: true, hour: 3, word: null };
  for (let i = 0; i < 3 * 3600; i++) n3.step(1, true, at3, 1, false);
  assert.equal(n3.k, 1, 'after 3 h of live music at 03:00 the stepped pace is 1');
});

ok('nothing_reads_an_hour_or_a_clock', () => {
  const dir = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
  const src = readFileSync(new URL('vj/slowstart.js', dir), 'utf8');
  assert.ok(!/hour|Date|performance\.now|Intl/i.test(src.replace(/^\s*\/\/.*$/gm, '')), 'vj/slowstart.js has no hour or clock');
  const wire = readFileSync(new URL('scene-wire.js', dir), 'utf8');
  assert.ok(!/LOCAL_HOUR|\.hour\b|slowStart\.hour/.test(wire), 'scene-wire.js hands no hour to the option');
});

ok('still_forced_words_and_the_debug_words_give_their_numbers', () => {
  assert.equal(paceOf({ ...ON, sessionS: 0, level: 0 }), 1, 'Still stops all as today: 1');
  assert.equal(paceOf({ ...ON, sessionS: 0, forced: true }), 1, 'a forced VJ word: 1');
  near(paceOf({ ...ON, sessionS: 0, level: 0.5 }), 0.55, 'Calm leaves the pace to its own calm');
  near(paceOf({ ...ON, sessionS: 5000, word: 'warm' }), 0.55, 'slowstart:warm');
  near(paceOf({ ...ON, sessionS: 0, word: 'full' }), 1, 'slowstart:full');
  assert.equal(paceOf({ ...ON, sessionS: 0, word: 'off' }), 1, 'slowstart:off');
  assert.equal(paceOf({ ...ON, sessionS: 0, word: 'late' }), 0.55, 'a word that is gone pins nothing');
  assert.equal(paceOf({ on: false, word: 'warm' }), 1, 'a word needs the option on');
  assert.equal(debugOf('?vg-debug=slowstart:full').slowstart, 'full');
  assert.equal(debugOf('?vg-debug=slowstart:late').slowstart, null, 'late is gone');
  assert.deepEqual(debugOf('?vg-debug=slowstart:warm').unknown, [], 'a known word');
});

ok('the_session_counts_live_music_only_and_a_new_start_begins_after_45_minutes_without', () => {
  const run = createStart();
  for (let i = 0; i < 600; i++) run.step(1, true, ON, 1, false);
  near(run.sessionS, 600, 'ten minutes of live music');
  for (let i = 0; i < 600; i++) run.step(1, false, ON, 1, false);
  near(run.sessionS, 600, 'quiet, paused, muted, Still, gapped steps are not counted');
  for (let i = 0; i < 2100; i++) run.step(1, false, ON, 1, false);
  assert.equal(run.sessionS, 0, '45 minutes without live music: a new start');
  near(run.k, 0.55, 'and the pace starts again from the floor');
  for (let i = 0; i < 300; i++) run.step(1, true, ON, 1, false);
  run.step(1, true, { on: false }, 1, false);
  assert.equal(run.sessionS, 0, 'turning the option off ends the start');
  assert.equal(run.k, 1);
  run.step(1, true, ON, 1, false);
  near(run.sessionS, 1, 'turning it on starts a new one');
  const gapped = createStart();
  gapped.step(1, true, ON, 1, false);
  gapped.step(1, false, ON, 1, false, 3000);
  assert.equal(gapped.sessionS, 0, 'a gap of 50 minutes is a new start');
});

ok('the_pace_never_steps_and_a_forced_word_gives_one_at_once', () => {
  const run = createStart();
  let prev = null;
  let worst = 0;
  for (let i = 0; i < 2400; i++) {
    run.step(1, true, ON, 1, false);
    if (prev !== null) worst = Math.max(worst, Math.abs(run.k - prev));
    prev = run.k;
  }
  assert.ok(worst < 0.002, `largest step of the pace ${worst}`);
  near(run.k, 1, 'full pace');
  run.step(1, true, ON, 1, true);
  assert.equal(run.k, 1, 'a forced word gives 1 at once');
});

ok('an_override_never_writes_into_the_curve_still_for_ten_seconds_then_back_on_it_at_once', () => {
  const n1 = createStart();
  for (let i = 0; i < 300; i++) n1.step(1, true, ON, 1, false);
  const before = n1.k;
  for (let i = 0; i < 10; i++) n1.step(1, false, ON, 0, false);
  assert.equal(n1.k, 1);
  n1.step(1, true, ON, 1, false);
  near(n1.k, paceOf({ on: true, sessionS: 301 }), 'back on the curve at once');
  assert.ok(n1.k - before < 0.001 && n1.k < 0.7, `${before} -> ${n1.k}`);
  for (const word of ['warm', 'full', 'off']) {
    const m = createStart();
    for (let i = 0; i < 300; i++) m.step(1, true, { on: true, word: i < 100 ? word : null }, 1, i < 100);
    near(m.k, paceOf({ on: true, sessionS: 300 }), `after the ${word} override the curve is untouched`);
  }
});

// ---- the conductor ------------------------------------------------------------------------------------------

/** A 20-minute edm fixture through the real director and the live VJ with `slowStart`; `{ events, secs, start }`. */
function start(slowStart, { kind = 'edm', seed = 3, show = 12.34, bars = 640, level = 1, force = null, rate = 15, sdtAt = null, pause = false, mute = false } = {}) {
  const feed = createFeed({ force });
  feed.director.state.seed = show;
  const song = songOf(kind, { seed, bars });
  const events = [];
  for (const s of song.steps(rate)) {
    const evs = feed.director.step(s.dt, {
      frame: s.frame, raw: s.raw, values: s.values, now: s.t * 1000, offsetMs: 0, mute, pause,
    });
    feed.vj.step(sdtAt ? sdtAt(s.dt, s.t) : s.dt, {
      director: feed.director.state, values: s.values, events: evs, level, afford: { drift: 1, vjfx: true },
      wallMs: s.t * 1000, slowStart, jump: (i, c) => feed.director.jump(i, c),
    });
    for (const e of evs) events.push({ at: s.t, ...e });
  }
  return { events, secs: song.seconds, start: feed.vj.start };
}
const count = (r, type, until = Infinity) => r.events.filter((e) => e.type === type && e.at < until).length;
const meanGap = (r, until) => {
  const at = r.events.filter((e) => e.type === 'vj-moment' && e.at < until).map((e) => e.at);
  return (at[at.length - 1] - at[0]) / (at.length - 1);
};

ok('the_conductor_in_the_start_has_fewer_moments_a_longer_gap_and_fewer_swaps', () => {
  const base = start({ on: false });
  const warm = start({ on: true, word: 'warm' });
  assert.ok(count(warm, 'vj-moment', 1200) < count(base, 'vj-moment', 1200),
    `moments ${count(warm, 'vj-moment', 1200)} vs ${count(base, 'vj-moment', 1200)}`);
  assert.ok(meanGap(warm, 1200) > meanGap(base, 1200), `mean gap ${meanGap(warm, 1200)} vs ${meanGap(base, 1200)}`);
  // a drop's swing is not paced, so one show's count can tie: the swaps are summed over several shows
  const swaps = (on) => [12.34, 2.5, 46.6].reduce((sum, show) => sum + count(start(on, { show }), 'vj-swap', 1200), 0);
  const [slow, full] = [swaps({ on: true, word: 'warm' }), swaps({ on: false })];
  assert.ok(slow < full, `swaps ${slow} vs ${full}`);
  // the option on without a word walks the real warm-up: the first ten minutes are calmer than without
  const live = start({ on: true });
  assert.ok(count(live, 'vj-moment', 600) + count(live, 'vj-swap', 600) < count(base, 'vj-moment', 600) + count(base, 'vj-swap', 600),
    'the first ten minutes of a live start do less');
  assert.ok(live.start.k > 0.9, `the warm-up is over after 20 minutes: ${live.start.k}`);
});

ok('the_option_off_or_absent_is_the_conductor_as_it_is', () => {
  const none = start(undefined);
  const off = start({ on: false, hour: 3, word: 'warm' });
  assert.deepEqual(off.events, none.events, 'off: the same events, hour or word or not');
  assert.equal(none.start.k, 1);
});

ok('the_same_fixture_and_seed_give_the_same_events_twice', () => {
  const a = start({ on: true, word: 'warm' }, { bars: 200 });
  const b = start({ on: true, word: 'warm' }, { bars: 200 });
  assert.deepEqual(a.events, b.events);
  assert.ok(a.events.length > 20);
});

ok('a_drop_still_fires_its_hit_the_music_wins', () => {
  // a drop's hit is a roll of its own (`dropHit`), so the count is over several shows
  let drops = 0;
  let hits = 0;
  for (let show = 0; show < 8; show++) {
    const r = start({ on: true, word: 'warm' }, { show: 12.34 + show, bars: 100 });
    for (const d of r.events.filter((e) => e.type === 'vj-part' && e.part === 'drop')) {
      drops++;
      if (r.events.some((e) => e.type === 'vj-hit' && e.at >= d.at && e.at < d.at + 1)) hits++;
    }
  }
  assert.ok(drops >= 8, `the fixtures drop: ${drops}`);
  assert.ok(hits >= drops / 4, `hits at ${hits} of ${drops} drops`);
});

ok('silence_pause_mute_and_a_gap_count_no_session_time', () => {
  const silent = start({ on: true }, { kind: 'silence', bars: 120 });
  assert.ok(silent.start.sessionS < 10, `silence: only the features' first settling counts (${silent.start.sessionS} s)`);
  const still = start({ on: true }, { bars: 120, level: 0 });
  assert.equal(still.start.sessionS, 0, 'Still: nothing counted');
  assert.equal(still.start.k, 1);
  const paused = start({ on: true }, { bars: 120, pause: true });
  assert.ok(paused.start.sessionS < 10, `pause: nothing counted beyond the settling (${paused.start.sessionS} s)`);
  const muted = start({ on: true }, { bars: 120, mute: true });
  assert.ok(muted.start.sessionS < 10, `mute: nothing counted beyond the settling (${muted.start.sessionS} s)`);
  const live = start({ on: true }, { bars: 120 });
  assert.ok(live.start.sessionS > 0.8 * live.secs - 20, `live music counts: ${live.start.sessionS} of ${live.secs}`);
  const gapped = start({ on: true }, { bars: 120, sdtAt: (dt, t) => (Math.floor(t) % 10 === 5 ? dt + 2 : dt) });
  assert.ok(gapped.start.sessionS < live.start.sessionS, 'gapped steps are not counted');
});

ok('a_forced_vj_word_gives_one', () => {
  const r = start({ on: true, word: null }, { bars: 60, force: { part: 'groove' } });
  assert.equal(r.start.k, 1);
});

console.log(`${n} passed`);
