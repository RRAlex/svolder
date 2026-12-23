/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's effects seam (themes/voidgarden/vj/state.js HITS, MOMENTS, JERKY; motion.js SHOTS and
// CUTS; vj/categories.js `veil`; layers/veil-kinds.js, layers/veil.js, tsl/veil.js; debug.js's `hit:` `moment:` `shot:`
// and `veil:` words): the new names are registered once with a spec; a hit with no body still picks, costs its slot and
// draws nothing; the surprise sim keeps 0.43.0's rates with the names in the pools and the fresh-first memory spreads
// them; Still and reduced motion fire none of the new hits, moments, shots or cuts (one case for each category); the veil
// pick is pure, seeded, one in three sections, one at a time and held; the veil layer makes the next section's pass ahead,
// draws it once at no strength so the first frame it shows builds nothing, adopts it at the swap, frees what it does not
// use and never the one on show; a still shows the veil of its seed twice the same whatever the VJ does; the composite has no
// veil in it. Run: node voidgarden-effects.mjs [part of a case's name]. The sim cases run `FX_SEEDS` (default 5) sessions of an
// hour from `FX_FROM` (default 0); `VG_THEME` points the harness at another copy of the theme (the base, to see a case red).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { songOf } from './fixtures/vj-songs.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);

let n = 0;
const only = process.argv[2];
const ok = async (name, fn) => {
  if (only && !name.includes(only)) return;
  await fn();
  n++;
  console.log('ok', name);
};

const state = await load('vj/state.js');
const hits = await load('tsl/hits.js');
const motion = await load('motion.js');
const { CATEGORIES } = await load('vj/categories.js');
const { debugOf } = await load('debug.js');
const { SCENE } = await load('vj/scenes.js');
const { createFeed } = await load('scene-wire.js');
const { createMemory } = await load('vj/memory.js');
const { levelOf } = await load('layers/light-rig.js');
const { TUNING } = await load('vj/surprise.js');

const NEW_HITS = ['blinders', 'strobe-run', 'ring-burst', 'sweep', 'camflash', 'crash', 'roll'];
const NEW_MOMENTS = ['rise'];
const OLD_HITS = ['white', 'black', 'plug', 'negative', 'strobe', 'tear', 'freeze'];
const dups = (list) => list.filter((x, i) => list.indexOf(x) !== i);

await ok('the_new_names_are_registered_once_each_with_a_spec_and_a_word', async () => {
  const { HITS, MOMENTS, JERKY } = state;
  const { HIT_SPEC, HIT_STRENGTHS, NO_BODY, FLASH_HITS, CAMERA_HITS, WHEN } = hits;
  assert.deepEqual([...HITS], [...OLD_HITS, ...NEW_HITS]);
  assert.ok(MOMENTS.includes('rise') && dups([...MOMENTS]).length === 0);
  assert.equal(dups([...HITS]).length, 0);
  for (const name of NEW_HITS) {
    assert.ok(HIT_SPEC[name].beats > 0 && (HIT_SPEC[name].calm === 0 || HIT_SPEC[name].calm === 1), `${name}: a spec`);
    assert.ok(HIT_STRENGTHS.includes(name), `${name}: a strength in the hits stage`);
    assert.deepEqual(debugOf(`?vg-debug=hit:${name}`).unknown, [], `hit:${name} is a word`);
    assert.equal(debugOf(`?vg-debug=hit:${name}`).vj.hit, name);
  }
  assert.deepEqual(debugOf('?vg-debug=moment:rise').unknown, []);
  assert.equal(debugOf('?vg-debug=moment:rise').vj.moment, 'rise');
  assert.deepEqual([...FLASH_HITS, ...CAMERA_HITS].sort(), [...NEW_HITS].sort(), 'the new hits are drawn by the flash pass or the camera, never the composite');
  for (const name of NO_BODY) assert.ok(NEW_HITS.includes(name), `${name}: a hit with no body is one of the new ones (a body removes its line)`);
  assert.ok(!NO_BODY.includes('sweep'), 'the sweep has its body');
  for (const name of NEW_HITS) assert.ok(WHEN.includes(HIT_SPEC[name].when), `${name}: where it may be picked`);
  assert.equal(HIT_SPEC['strobe-run'].when, 'pre-drop');
  for (const name of ['crash', 'roll', 'camflash']) assert.equal(HIT_SPEC[name].when, 'drop', name);
  assert.ok(!state.NO_BODY_MOMENTS.includes('rise')); // 0.44.0 5.6 hook (the rise has its body)
  assert.equal((await load('vj/conductor.js')).PENDING_S, (await load('director.js')).SECTION.PENDING_S, 'the conductor\'s pending-drop warning is the director\'s');
  const src = readFileSync(new URL(`${THEME}tsl/hits.js`, import.meta.url), 'utf8');
  assert.ok(/NO_BODY = Object\.freeze\(\[\n(  '[a-z-]+',\n)*\]\)/.test(src), 'NO_BODY is one name a line');
  // the jerky kinds are never shown at Calm: a strobe run and a barrel roll
  for (const name of ['strobe-run', 'roll']) assert.ok(JERKY.includes(name) && HIT_SPEC[name].calm === 0, `${name} is jerky`);
  // the camera's names: race is a shot once, whip and barrel are cuts once (the VJ's roll hit is the hit; the cut stays)
  assert.equal(motion.SHOTS.filter((s) => s === 'race').length, 1);
  assert.equal(motion.CUTS.filter((c) => c === 'whip').length, 1);
  assert.equal(motion.CUTS.filter((c) => c === 'barrel').length, 1);
  assert.deepEqual(debugOf('?vg-debug=shot:race').unknown, []);
  assert.equal(CATEGORIES.hit, HITS);
  assert.equal(CATEGORIES.moment, MOMENTS);
});

await ok('a_hit_with_no_body_draws_nothing_at_any_age_and_level', async () => {
  const { HIT_SPEC, hitEnvelope } = hits;
  for (const name of NEW_HITS) {
    const dur = HIT_SPEC[name].beats * 0.5;
    for (let a = 0; a <= dur * 1.2; a += dur / 50) for (const level of [0, 0.5, 1]) assert.equal(hitEnvelope(name, a, dur, level), 0, `${name} at ${a}`);
  }
});

// ---------------------------------------------------------------- the veil pick

await ok('pick_veil_is_pure_seeded_one_in_three_one_at_a_time_and_held_for_the_section', async () => {
  const { VEILS, SHARE, pickVeil } = await load('layers/veil-kinds.js');
  assert.deepEqual([...VEILS], ['grain', 'leaks', 'scanlines', 'dirt', 'corners']);
  assert.ok(Object.isFrozen(VEILS) && SHARE === 1 / 3);
  assert.equal(pickVeil.length, 2, 'a function of the seed and the section (and the names that have a body, by default)');
  const seen = new Set();
  let shown = 0;
  let total = 0;
  for (let seed = 0; seed < 300; seed += 0.7) {
    for (let section = 0; section < 40; section++) {
      const a = pickVeil(seed, section);
      assert.equal(a, pickVeil(seed, section), 'pure: held for the whole section, whenever it is asked');
      assert.ok(a === null || VEILS.includes(a), 'one name or none');
      total++;
      if (a) {
        shown++;
        seen.add(a);
      }
    }
  }
  assert.deepEqual([...seen].sort(), [...VEILS].sort(), 'every name is reachable');
  assert.ok(Math.abs(shown / total - SHARE) < 0.02, `about 1 section in 3 (${(shown / total).toFixed(3)})`);
  // the names that have a body only
  let grain = 0;
  let any = 0;
  for (let s = 0; s < 2000; s++) {
    const a = pickVeil(1.5, s, ['grain']);
    assert.ok(a === null || a === 'grain');
    if (a) grain++;
    if (pickVeil(1.5, s, VEILS)) any++;
  }
  assert.equal(grain, any, 'the same sections show a veil whatever names have a body');
  assert.equal(pickVeil(1, 1, []), null);
  // the track's seed moves it
  const a = Array.from({ length: 40 }, (_, s) => pickVeil(11.1, s)).join();
  const b = Array.from({ length: 40 }, (_, s) => pickVeil(11.2, s)).join();
  assert.notEqual(a, b);
  assert.deepEqual(debugOf('?vg-debug=veil:grain').unknown, []);
  assert.equal(debugOf('?vg-debug=veil:grain').veil, 'grain');
  assert.equal(debugOf('?vg-debug=veil:none').veil, 'none');
  assert.deepEqual(debugOf('?vg-debug=veil:nope').unknown, ['veil:nope']);
  assert.equal(debugOf('?vg-debug=world:ground').veil, null);
  for (const name of VEILS) assert.deepEqual(debugOf(`?vg-debug=veil:${name}`).unknown, [], name);
  assert.equal(CATEGORIES.veil, VEILS);
});

// ---------------------------------------------------------------- the sim (the real conductor)

const KINDS_OF_SONG = ['edm', 'flat', 'dense', 'edm', 'calm', 'flat', 'edm', 'dense'];

/** One session of `seconds` through the real conductor at Motion `motionName` (a track after another): the VJ's hit,
 * moment and rare events with their times, the tokens a hit started with, and the sections there were. `force` the
 * debug words' (`{ hit }`, `{ moment }`). */
function session(seed, seconds, motionName = 'full', { force = null, rate = 20 } = {}) {
  const store = new Map();
  const memory = createMemory({ store: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  const feed = createFeed({ memory, force });
  const see = memory.see;
  // the conductor's own picks (a white flash a warp or a swap asks for goes round the pick): the memory is told of each
  memory.see = (cat, item, ms) => {
    if (cat === 'hit') out.picks.push({ t: ms / 1000, kind: item, pending: feed.director.state.pending, part: feed.vj.V.part });
    return see(cat, item, ms);
  };
  const level = levelOf(motionName, false);
  feed.director.state.seed = 12.34 + seed;
  const out = {
    hits: [], picks: [], moments: [], sections: 0, rares: 0, heldBy: [], maxHeld: 0, seconds,
  };
  let T = 0;
  let track = 0;
  let live = null;
  while (T < seconds) {
    const kind = KINDS_OF_SONG[track % KINDS_OF_SONG.length];
    const song = songOf(kind, { seed: seed + track, bars: kind === 'edm' ? null : 90 });
    if (track > 0) feed.director.track(`t${track}`, `a${seed + track}`);
    for (const step of song.steps(rate)) {
      const t = T + step.t;
      if (t > seconds) break;
      const events = feed.director.step(step.dt, {
        frame: step.frame, raw: step.raw, values: step.values, now: t * 1000, offsetMs: 0, mute: false, pause: false,
      });
      const before = feed.vj.tokens;
      feed.vj.step(step.dt, {
        director: feed.director.state, values: step.values, events, level, afford: { drift: 1, vjfx: true, wfx: true },
        wallMs: t * 1000, jump: (i, c, k) => feed.director.jump(i, c, events, k),
      });
      for (const e of events) {
        if (e.type === 'section') out.sections++;
        else if (e.type === 'vj-hit') {
          const dur = feed.vj.V.hit.dur;
          out.hits.push({ t, kind: e.kind, dur, drop: before - feed.vj.tokens, kindOn: feed.vj.V.hit.kind });
          if (live && live.until > t) out.maxHeld = Math.max(out.maxHeld, 1);
          live = { kind: e.kind, until: t + dur };
        } else if (e.type === 'vj-moment') out.moments.push({ t, kind: e.kind });
        if ((e.type === 'vj-hit' && state.RARE.hit.includes(e.kind)) || (e.type === 'vj-moment' && state.RARE.moment.includes(e.kind))) out.rares++;
      }
    }
    T += song.seconds;
    track++;
  }
  return out;
}

const SEEDS = Number(process.env.FX_SEEDS ?? 5); // (5: enough hours that a rare name's count is not left to one draw)
const FROM = Number(process.env.FX_FROM ?? 0);
const sessions = [];
const hour = (s) => {
  if (!sessions[s]) sessions[s] = session(s, 3600);
  return sessions[s];
};

await ok('the_surprise_sim_over_an_hour_keeps_the_rates_and_the_fresh_first_memory_spreads_the_new_names', async () => {
  const { RARE } = state;
  let moments = 0;
  const count = {};
  let hitsAll = 0;
  let rares = 0;
  for (let s = FROM; s < FROM + SEEDS; s++) {
    const r = hour(s);
    moments += r.moments.length;
    rares += r.rares;
    hitsAll += r.picks.length;
    for (const h of r.picks) count[h.kind] = (count[h.kind] ?? 0) + 1;
    // fresh-first: within the hour no name of the hits picked anywhere (`when` any) that is not a rare special comes round again
    // before every other one has shown
    // (the tear is left out: the conductor offers it at a chance, vj/cadence.js `tearChance`, so it may wait through a window)
    const anyKinds = state.HITS.filter((k) => !RARE.hit.includes(k) && k !== 'tear' && (hits.HIT_SPEC[k].when ?? 'any') === 'any');
    const plain = r.picks.filter((h) => anyKinds.includes(h.kind));
    const pool = anyKinds.length;
    for (let i = 0; i + pool <= plain.length; i++) {
      const window = plain.slice(i, i + pool);
      if (window.at(-1).t - window[0].t > TUNING.keepMs / 1000) continue;
      assert.equal(new Set(window.map((h) => h.kind)).size, pool, `seed ${s}: ${pool} hits in a row (from #${i}) are ${pool} different names`);
    }
  }
  const perHour = (x) => x / SEEDS;
  if (process.env.FX_NUMBERS) console.log(JSON.stringify({ perHour: { moments: perHour(moments), hits: perHour(hitsAll), rares: perHour(rares) }, count }));
  // 0.43.0's rates, as the same sim measured them over 6 hours before the new names joined the pools: 51.7 moments, 10.5 hit
  // picks and 3.0 rare specials an hour
  assert.ok(perHour(moments) > 51.7 * 0.75 && perHour(moments) < 51.7 * 1.25, `moments an hour: ${perHour(moments).toFixed(1)} (about a minute)`);
  console.log(`  hit picks an hour ${perHour(hitsAll).toFixed(1)}, moments an hour ${perHour(moments).toFixed(1)}`);
  // a drop that lands on a world younger than its least (12 bars; worlds are short, so it happens often) takes its hit instead
  // of a world change: more hit picks than with long worlds
  assert.ok(perHour(hitsAll) > 10.5 * 0.8 && perHour(hitsAll) < 10.5 * 1.9, `hit picks an hour: ${perHour(hitsAll).toFixed(1)}`);
  assert.ok(perHour(rares) < 6.5, `rare specials an hour: ${perHour(rares).toFixed(1)} (about one every 5 minutes at most)`);
  for (const name of NEW_HITS) assert.ok((count[name] ?? 0) > 0, `${name} is picked (${JSON.stringify(count)})`);
  const plainCounts = state.HITS.filter((k) => !RARE.hit.includes(k) && (hits.HIT_SPEC[k]?.when ?? 'any') !== 'drop').map((k) => count[k] ?? 0);
  assert.ok(Math.max(...plainCounts) <= Math.min(...plainCounts) * 2 + 3, `the names are spread (${JSON.stringify(count)})`);
});

await ok('rise_comes_up_among_the_moments_and_a_rare_special_keeps_its_five_minutes', async () => {
  const { RARE } = state;
  const names = {};
  for (let s = FROM; s < FROM + SEEDS; s++) {
    const r = hour(s);
    for (const m of r.moments) names[m.kind] = (names[m.kind] ?? 0) + 1;
    const rares = [...r.moments.filter((m) => RARE.moment.includes(m.kind)), ...r.hits.filter((h) => RARE.hit.includes(h.kind))].sort((a, b) => a.t - b.t);
    for (let i = 1; i < rares.length; i++) assert.ok(rares[i].t - rares[i - 1].t >= TUNING.rareAfterMs / 1000 - 1, `seed ${s}: rare specials are ${TUNING.rareAfterMs / 60000} minutes apart`);
  }
  assert.ok(names.rise > 0, `rise is picked (${JSON.stringify(names)})`);
  for (const m of state.MOMENTS) assert.ok(names[m] > 0, `${m} is picked`);
});

await ok('a_hit_with_no_body_that_the_conductor_picks_costs_its_budget_and_holds_the_slot', async () => {
  const { NO_BODY } = hits;
  let seen = 0;
  for (let s = FROM; s < FROM + SEEDS; s++) {
    const r = hour(s);
    for (let i = 0; i < r.hits.length; i++) {
      const h = r.hits[i];
      if (!NO_BODY.includes(h.kind)) continue;
      seen++;
      assert.equal(h.kindOn, h.kind, 'the hit is in force');
      assert.ok(h.dur > 0, 'it has a length');
      assert.ok(h.drop > TUNING.cost.hit * 0.9, `it paid the hit's cost (${h.drop.toFixed(2)})`);
      const next = r.hits[i + 1];
      if (next) assert.ok(next.t >= h.t + h.dur - 0.06, `no second hit while it holds the slot (${h.kind} at ${h.t.toFixed(1)}, next at ${next.t.toFixed(1)}, it lasts ${h.dur.toFixed(2)})`);
    }
  }
  assert.ok(NO_BODY.length === 0 || seen >= NO_BODY.length, `body-less hits were picked (${seen})`);
});

/** One edm track through the real conductor with a spurious pending drop injected `ahead` seconds before the music's first
 * drop (the director's `pending` and `pendingFor` set for 1 s, and no other pending drop): `TUNING.dropHit` is `during` for the roll
 * at the pending drop and `atDrop` for the real drop. The hits that start at the drop (within 0.3 s of it). */
function pendingScenario(seed, ahead, during, atDrop, level = 1) {
  const run = (inject, tdKnown) => {
    const store = new Map();
    const memory = createMemory({ store: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
    const feed = createFeed({ memory });
    feed.director.state.seed = 12.34 + seed;
    const song = songOf('edm', { seed, bars: null });
    const out = { drop: null, near: [] };
    let partWas = null;
    for (const step of song.steps(20)) {
      const t = step.t;
      const events = feed.director.step(step.dt, {
        frame: step.frame, raw: step.raw, values: step.values, now: t * 1000, offsetMs: 0, mute: false, pause: false,
      });
      // the injected pending drop (`ahead` null: none, the music's own warning is the roll); it is held as a pending drop up
      // to the music's own warning, so that the warning is no new pending drop with a roll of its own
      if (inject && ahead !== null && tdKnown !== null && t >= tdKnown - ahead && out.drop === null) {
        const st = feed.director.state;
        if (t < tdKnown - ahead + 1) {
          st.pending = 'drop';
          st.pendingFor = PENDING_S_VALUE;
        } else if (st.pending !== 'drop') {
          st.pending = 'drop';
          st.pendingFor = 0.1;
        }
      }
      TUNING.dropHit = inject && tdKnown !== null && t >= tdKnown - (ahead === null ? 0.5 : ahead - 1) ? atDrop : during;
      feed.vj.step(step.dt, {
        director: feed.director.state, values: step.values, events, level, afford: { drift: 1, vjfx: true, wfx: true },
        wallMs: t * 1000, jump: (i, c, k) => feed.director.jump(i, c, events, k),
      });
      if (feed.vj.V.part === 'drop' && partWas !== 'drop' && out.drop === null) out.drop = t;
      partWas = feed.vj.V.part;
      if (out.drop !== null && t >= out.drop - 0.05 && t <= out.drop + 0.3) for (const e of events) if (e.type === 'vj-hit') { out.near.push(e.kind); }
      if (out.drop !== null && t > out.drop + 2) break;
    }
    return out;
  };
  // a full budget, so a hit that is owed can be paid at the first drop of the track
  // and no warp budget, so the drop is not a world change (which takes the drop's hit)
  const was = { dropHit: TUNING.dropHit, start: TUNING.start, cap: TUNING.cap };
  const warpWas = { ...TUNING.warp };
  const sceneWas = { minBars: SCENE.minBars, maxBars: SCENE.maxBars };
  TUNING.start = 100;
  TUNING.cap = 100;
  Object.assign(TUNING.warp, { start: 0, cap: 0, refillBase: 0, refillGain: 0 });
  Object.assign(SCENE, { minBars: [999, 999], maxBars: 999 }); // the scene clock changes no world either
  try {
    const base = run(false, null);
    return run(true, base.drop);
  } finally {
    Object.assign(TUNING, was);
    Object.assign(TUNING.warp, warpWas);
    Object.assign(SCENE, sceneWas);
  }
}

const PENDING_S_VALUE = (await load('vj/conductor.js')).PENDING_S;

await ok('a_drop_ignores_a_hit_roll_older_than_the_pending_warning_and_rolls_for_itself', async () => {
  // hits at the music's first drop, over 20 seeds, for a spurious pending drop `ahead` seconds before
  // it, the roll `during` it and the drop's own roll `atDrop` (a hit the section start or a warp makes is in every count)
  const near = (ahead, during, atDrop) => {
    let n = 0;
    for (let seed = 0; seed < 20; seed++) n += pendingScenario(seed, ahead, during, atDrop).near.length;
    return n;
  };
  const counts = { a: near(null, 1, 0), b: near(null, 0, 0), c: near(9, 1, 0), d: near(9, 0, 0) };
  const fresh = counts.a - counts.b;
  const stale = counts.c - counts.d;
  if (process.env.FX_NUMBERS) console.log(JSON.stringify(counts));
  assert.ok(fresh >= 1, `the music's own warning, a roll that passed, gives the drop its hit (${fresh}), though the drop's own roll fails`);
  assert.equal(stale, 0, 'a roll made 9 s before a drop is not the drop\'s: its own roll (which fails) decides');
});

await ok('at_calm_the_drop_pool_holds_no_jerky_kind_and_drop_hits_are_not_lost', async () => {
  const was = TUNING.dropHit;
  TUNING.dropHit = 1;
  try {
    const drops = (r) => r.picks.filter((p) => p.part === 'drop' || p.pending === 'drop');
    let calm = 0;
    let full = 0;
    for (let s = 0; s < 2; s++) {
      const c = session(s, 1800, 'calm');
      const f = session(s, 1800, 'full');
      for (const p of c.picks) assert.ok(!state.JERKY.includes(p.kind), `${p.kind}: a jerky kind is never picked at Calm`);
      calm += drops(c).length;
      full += drops(f).length;
    }
    assert.ok(full >= 4, `drops pick hits (${full})`);
    // a count, not a share of Full's: the two walk different worlds, and a drop takes a hit when its world is too young to change
    assert.ok(calm >= 4, `Calm keeps its drop hits (${calm}; ${full} at Full)`);
  } finally {
    TUNING.dropHit = was;
  }
});

await ok('hits_are_picked_where_their_spec_says_a_strobe_run_before_a_drop_and_the_others_at_a_drop_or_a_section', async () => {
  let pre = 0;
  let atDrop = 0;
  for (let s = FROM; s < FROM + SEEDS; s++) {
    for (const p of hour(s).picks) {
      const when = hits.HIT_SPEC[p.kind]?.when ?? 'any';
      if (p.pending === 'drop') {
        assert.equal(p.kind, 'strobe-run', `${p.kind} was picked with a drop pending: only the pre-drop kinds are`);
        pre++;
      }
      if (when === 'pre-drop') assert.equal(p.pending, 'drop', `${p.kind} was picked with a drop pending`);
      if (when === 'drop') {
        assert.ok(p.part === 'drop' || p.pending === 'drop', `${p.kind} is picked at a drop (or the bar before it)`);
        atDrop++;
      }
    }
  }
  assert.ok(pre >= 1, `strobe runs are picked before drops (${pre})`);
  assert.ok(atDrop >= 3, `drop hits are picked at drops (${atDrop})`);
});

await ok('veil_sections_are_a_third_of_the_sections_a_session_has', async () => {
  const { pickVeil } = await load('layers/veil-kinds.js');
  let shown = 0;
  let total = 0;
  for (let s = FROM; s < FROM + SEEDS; s++) {
    const r = hour(s);
    for (let k = 0; k < r.sections; k++) {
      total++;
      if (pickVeil(12.34 + s, k)) shown++;
    }
  }
  assert.ok(total > 50 && Math.abs(shown / total - 1 / 3) < 0.1, `${shown} of ${total} sections`);
});

// ---------------------------------------------------------------- Still and reduced motion, one case for each category

await ok('hits_at_still_and_reduced_motion_none_fire_and_calm_shows_no_jerky_one', async () => {
  const still = session(FROM + 1, 1500, 'still');
  assert.equal(still.hits.length, 0, 'no hit at Still');
  const forced = session(FROM + 1, 600, 'still', { force: { hit: 'blinders' } });
  assert.equal(forced.hits.length, 0, 'a forced word fires none at Still');
  const reduced = levelOf('full', true);
  assert.equal(reduced, 0, 'reduced motion is level 0');
  const calm = session(FROM + 1, 1800, 'calm');
  assert.ok(calm.hits.length > 3, `Calm picks hits (${calm.hits.length})`);
  for (const h of calm.hits) assert.ok(!state.JERKY.includes(h.kind), `${h.kind}: no jerky hit at Calm`);
  for (const name of NEW_HITS) {
    const f = session(FROM + 1, 300, 'still', { force: { hit: name } });
    assert.equal(f.hits.length, 0, `hit:${name} fires none at Still`);
  }
});

await ok('moments_at_still_and_reduced_motion_none_fire', async () => {
  const still = session(FROM + 2, 1500, 'still');
  assert.equal(still.moments.length, 0, 'no moment at Still');
  const forced = session(FROM + 2, 600, 'still', { force: { moment: 'rise' } });
  assert.equal(forced.moments.length, 0, 'moment:rise fires none at Still');
  const calm = session(FROM + 2, 1200, 'calm');
  assert.ok(calm.moments.length > 3, `Calm picks moments (${calm.moments.length})`);
});

/** The rig stepped `steps` times at 30 a second. */
function trace(seed, steps, motionName, force, section = 'build') {
  const rig = motion.createRig({ seed, force });
  const out = [];
  for (let i = 0; i < steps; i++) {
    rig.step(1 / 30, {
      motion: motionName, aspect: 1.6, features: { loud: 0.5 }, director: { section: i < 150 ? section : 'drop', sections: i < 150 ? 1 : 2 },
      events: i % 90 === 0 ? [{ type: 'peak' }] : [],
    });
    out.push([rig.cam.x, rig.cam.y, rig.cam.z, rig.cam.fov, rig.cam.roll, rig.cam.lookX]);
  }
  return out;
}

await ok('shots_at_still_and_reduced_motion_the_race_is_the_plain_flight', async () => {
  assert.ok(motion.SHOTS.includes('race'));
  for (const name of ['race']) {
    assert.deepEqual(trace(6, 300, 'still', { shot: name }), trace(6, 300, 'still', { shot: 'plain' }), `${name}: Still is the plain flight`);
  }
  assert.notDeepEqual(trace(6, 300, 'full', { shot: 'race' }), trace(6, 300, 'full', { shot: 'plain' }), 'at Full it is not');
});

await ok('cuts_at_still_and_calm_the_whip_and_the_barrel_show_none', async () => {
  for (const cut of ['whip', 'barrel']) {
    for (const m of ['still', 'calm']) {
      assert.deepEqual(trace(4, 360, m, { shot: 'aerial', cut }, 'build'), trace(4, 360, m, { shot: 'aerial', cut: false }, 'build'), `${cut}: nothing at ${m}`);
    }
    assert.notDeepEqual(trace(4, 360, 'full', { shot: 'aerial', cut }), trace(4, 360, 'full', { shot: 'aerial', cut: false }), `${cut}: a cut at Full`);
  }
});

// ---------------------------------------------------------------- the veil layer (the real module over the real T and S, a fake renderer)

const T = await import(new URL('vendor/three.webgpu.js', THEME));
const S = await import(new URL('vendor/three.tsl.js', THEME));
const { veilLayer, IN_S, OUT_S } = await load('layers/veil.js');
const { createVeilMaterial, BODIES, SHADERS } = await load('tsl/veil.js');
const { pickVeil } = await load('layers/veil-kinds.js');

const FRAME = (o = {}) => ({ dt: 0.05, director: { sections: 0 }, events: [], ...o });
/** The half bar (the third beat of bar 2), and a downbeat. */
const BEAT = [{ type: 'beat', beat: 6 }];
const DOWN = [{ type: 'beat', beat: 8 }];

/** The quiet point of a section: time enough for two bars (at 120 a minute: 4 s), then a half bar. */
function quiet(r, section) {
  for (let i = 0; i < 9; i++) r.layer.update(FRAME({ dt: 0.5, director: { sections: section } }));
  r.layer.update(FRAME({ dt: 0.05, director: { sections: section }, events: BEAT }));
}

/** A layer over a context with the real namespaces and a fake renderer. `ctx.render` is the chain's (it counts). Each quad
 * draw is logged as `{ material, amount }` (the strength the layer drew it at, `layer.state.drawAmount`), each material
 * freed in `disposed`. `done()` puts the patched prototypes back. */
function rig(options = {}) {
  const log = [];
  const disposed = [];
  let chain = 0;
  const renderer = {
    autoClear: true,
    toneMapping: 0,
    outputColorSpace: 'srgb',
    getDrawingBufferSize: (v) => v.set(1280, 800),
    render() {},
  };
  const ctx = {
    T, S, gpu: { renderer }, u: { time: S.uniform(0), calm: S.uniform(0), colA: S.uniform(new T.Vector3(1, 1, 1)) }, render() { chain++; },
  };
  const layer = veilLayer(ctx, { asked: null, ...options });
  // what the layer list installs: the chain's render, then each pass's `over`
  const chainRender = ctx.render;
  ctx.render = () => { chainRender(); layer.over(); };
  const quadRender = T.QuadMesh.prototype.render;
  T.QuadMesh.prototype.render = function render(r) {
    log.push({ material: this.material, amount: layer.state.drawAmount });
    r.render(this, this.camera);
  };
  T.NodeMaterial.prototype.dispose = function dispose() { disposed.push(this); };
  return {
    ctx, layer, log, disposed, get chain() { return chain; },
    drawnAt: () => log.filter((d) => d.amount > 0),
    done() {
      T.QuadMesh.prototype.render = quadRender;
      delete T.NodeMaterial.prototype.dispose;
    },
  };
}

/** A seed and a section for the pick `name` with `next` after it (names or null), among the grain. */
function find(name, next) {
  for (let seed = 1; seed < 400; seed += 0.37) {
    for (let section = 1; section < 30; section++) {
      if (pickVeil(seed, section, BODIES) === name && pickVeil(seed, section + 1, BODIES) === next) return { seed, section };
    }
  }
  throw new Error(`no seed with ${name} then ${next}`);
}

/** A seed and a section `k` where the picks of sections k.. k + pattern.length - 1 are `pattern`. */
function findRun(pattern) {
  for (let seed = 1; seed < 800; seed += 0.37) {
    for (let k = 1; k < 30; k++) {
      if (pattern.every((want, i) => pickVeil(seed, k + i, BODIES) === want)) return { seed, k };
    }
  }
  throw new Error(`no seed with ${pattern}`);
}

await ok('the_grain_is_one_pass_of_its_own_a_blended_quad_with_no_depth_and_a_strength_uniform', async () => {
  assert.deepEqual([...BODIES], ['grain', 'leaks', 'scanlines', 'dirt', 'corners']); // 0.44.0 5.5 hook
  assert.ok(Object.isFrozen(SHADERS));
  const { material, uniforms } = createVeilMaterial({ T, S, u: { time: S.uniform(0) } }, 'grain');
  assert.ok(material.transparent && !material.depthTest && !material.depthWrite);
  assert.ok(material.fragmentNode, 'a fragment node');
  assert.equal(uniforms.amount.value, 0, 'it starts at no strength');
  assert.ok(uniforms.res.value.isVector2);
});

await ok('the_composite_and_the_post_chain_have_no_veil_in_them', async () => {
  for (const file of ['tsl/post.js', 'layers/post.js', 'tsl/lens.js', 'tsl/hits.js', 'tsl/moments.js', 'tsl/drift.js']) {
    const text = readFileSync(new URL(`${THEME}${file}`, import.meta.url), 'utf8');
    assert.ok(!/veil/i.test(text), `${file}: no veil in it`);
  }
  const layers = readFileSync(new URL(`${THEME}layers.js`, import.meta.url), 'utf8');
  assert.ok(layers.indexOf("['veil'") > 0 && layers.indexOf("['veil'") < layers.indexOf("['post'"), 'the veil layer is built before the post layer and wraps its render');
});

await ok('the_next_sections_veil_is_made_ahead_and_warmed_by_the_real_module_so_the_swap_builds_nothing', async () => {
  const { seed, section } = find(null, 'grain');
  const r = rig();
  r.layer.build(seed);
  // the section shows none; the next one's grain is made ahead on the first update of the section
  r.layer.update(FRAME({ director: { sections: section } }));
  assert.equal(r.layer.state.wanted, null);
  assert.equal(r.layer.state.next, null, 'nothing is made on the frame the section changes');
  assert.equal(r.layer.state.made, 0);
  r.ctx.render();
  assert.equal(r.log.length, 0, 'and nothing is drawn on it');
  for (let i = 0; i < 12; i++) r.layer.update(FRAME({ dt: 0.1, director: { sections: section }, events: BEAT }));
  assert.equal(r.layer.state.made, 0, 'a half bar in the first bar is too early');
  for (let i = 0; i < 9; i++) r.layer.update(FRAME({ dt: 0.5, director: { sections: section } }));
  r.layer.update(FRAME({ dt: 0.05, director: { sections: section }, events: DOWN }));
  assert.equal(r.layer.state.made, 0, 'a downbeat is not the point: the half bar is');
  r.layer.update(FRAME({ dt: 0.05, director: { sections: section }, events: BEAT }));
  assert.equal(r.layer.state.next, 'grain', 'the next section\'s veil is made ahead on the half bar two bars in');
  assert.equal(r.layer.state.made, 1);
  assert.equal(r.log.length, 0, 'made, not yet drawn');
  r.ctx.render();
  assert.equal(r.chain, 2, 'the chain\'s own render ran on each render call');
  assert.equal(r.log.length, 1, '(a) the warm is called: the render wrapper drew the pass once');
  assert.equal(r.log[0].amount, 0, 'at no strength');
  assert.equal(r.layer.state.warmed, 1);
  const warmed = r.log[0].material;
  r.ctx.render();
  assert.equal(r.log.length, 1, 'and only once');
  // the section changes: the veil swaps in, taking the pass made ahead
  const madeBefore = r.layer.state.made;
  r.layer.update(FRAME({ director: { sections: section + 1 } }));
  assert.equal(r.layer.state.wanted, 'grain');
  assert.equal(r.layer.state.name, 'grain');
  assert.equal(r.layer.state.made, madeBefore, '(b) the swap built nothing: the pass made ahead was taken');
  for (let i = 0; i < 40; i++) {
    r.layer.update(FRAME({ director: { sections: section + 1 } }));
    r.ctx.render();
  }
  const shown = r.drawnAt();
  assert.ok(shown.length > 0, 'it shows');
  assert.ok(shown.every((d) => d.material === warmed), 'every frame it shows draws the pass that was warmed');
  assert.ok(r.log.slice(0, r.log.findIndex((d) => d.amount > 0)).some((d) => d.material === warmed && d.amount === 0), 'the first shown frame comes after a draw of the same pass at no strength');
  assert.equal(r.disposed.length, 0, 'nothing was freed on the way');
  r.done();
});

await ok('a_veil_with_nothing_ahead_of_it_is_made_when_its_section_starts_and_the_pass_that_goes_is_freed', async () => {
  const { seed, section } = find('grain', null);
  const r = rig();
  r.layer.build(seed);
  r.layer.update(FRAME({ director: { sections: section } }));
  assert.equal(r.layer.state.name, 'grain');
  assert.equal(r.layer.state.made, 1);
  assert.equal(r.layer.state.next, null, 'the section after it shows none: nothing waits');
  for (let i = 0; i < 30; i++) r.layer.update(FRAME({ director: { sections: section } }));
  assert.equal(r.layer.state.k, 1);
  r.layer.update(FRAME({ director: { sections: section + 1 } }));
  assert.equal(r.layer.state.wanted, null);
  assert.ok(r.layer.state.name !== null, 'it is fading out, still on show');
  assert.equal(r.disposed.length, 0, 'the pass on show is not freed before its fade is done');
  for (let i = 0; i < 20; i++) r.layer.update(FRAME({ director: { sections: section + 1 } }));
  assert.equal(r.layer.state.name, null, 'it fades out and goes');
  assert.equal(r.disposed.length, 1, 'the pass that went is freed');
  r.done();
});

await ok('a_pass_made_ahead_that_the_section_does_not_want_is_freed_unused', async () => {
  // the next section's grain is waiting; the track jumps on to a section whose next shows none: the wait is let go
  const { seed, k } = findRun([null, 'grain', null, null, null]);
  const r = rig();
  r.layer.build(seed);
  quiet(r, k);
  assert.equal(r.layer.state.next, 'grain');
  r.ctx.render();
  assert.equal(r.disposed.length, 0);
  r.layer.update(FRAME({ director: { sections: k + 3 } }));
  assert.equal(r.layer.state.next, null, 'a wait the section does not want is let go');
  assert.equal(r.disposed.length, 1, 'freed once, unused');
  assert.equal(r.layer.state.name, null);
  r.layer.dispose();
  assert.equal(r.disposed.length, 1, 'nothing more to free');
  r.done();
});

await ok('with_two_bodies_the_swap_adopts_the_wait_and_the_veil_on_show_is_freed_after_its_fade_and_never_by_the_wait', async () => {
  // a second body (the grain's own function under another name) lets a veil on show and another wait together
  const shaders = { grain: SHADERS.grain, leaks: SHADERS.grain };
  const avail = ['grain', 'leaks'];
  let found = null;
  for (let s = 1; s < 800 && !found; s += 0.37) {
    for (let k = 1; k < 30 && !found; k++) {
      const a = pickVeil(s, k, avail);
      const b = pickVeil(s, k + 1, avail);
      if (a && b && a !== b) found = { seed: s, k, a, b };
    }
  }
  assert.ok(found, 'a seed with two different veils in a row');
  const r = rig({ bodies: avail, shaders });
  r.layer.build(found.seed);
  r.layer.update(FRAME({ director: { sections: found.k } }));
  for (let i = 0; i < 30; i++) r.layer.update(FRAME({ director: { sections: found.k } }));
  quiet(r, found.k);
  assert.equal(r.layer.state.name, found.a);
  assert.equal(r.layer.state.next, found.b, 'the next one waits beside the one on show');
  r.ctx.render();
  const live = r.log.find((d) => d.amount > 0).material;
  const waiting = r.log.find((d) => d.amount === 0).material;
  assert.ok(live !== waiting);
  const made = r.layer.state.made;
  // the section changes: the one on show fades out (not freed), the wait is held for the swap
  r.layer.update(FRAME({ director: { sections: found.k + 1 } }));
  assert.equal(r.layer.state.name, found.a, 'still on show, fading');
  assert.ok(r.layer.state.k < 1 && r.layer.state.k > 0);
  assert.equal(r.layer.state.next, found.b, 'the wait is kept for the swap');
  assert.equal(r.disposed.length, 0, 'nothing freed while it fades');
  for (let i = 0; i < 20; i++) {
    r.layer.update(FRAME({ director: { sections: found.k + 1 } }));
    r.ctx.render();
  }
  assert.equal(r.layer.state.name, found.b, 'the wait was adopted');
  assert.ok(r.disposed.includes(live), 'the faded veil was freed after its fade');
  assert.ok(!r.disposed.includes(waiting), 'and the wait, now on show, was not');
  assert.equal(r.layer.state.made, made, 'the swap built none (the section after is made at its own quiet point)');
  assert.ok(r.drawnAt().some((d) => d.material === waiting), 'it shows the pass that was warmed');
  const freed = r.disposed.length;
  r.layer.dispose();
  assert.ok(r.disposed.includes(waiting) && r.disposed.length > freed, 'the layer frees the one on show when it goes');
  r.done();
});

await ok('a_wait_under_the_wanted_name_is_adopted_not_rebuilt_even_when_the_section_jumps', async () => {
  const { seed, k } = findRun([null, 'grain', null, 'grain']);
  const r = rig();
  r.layer.build(seed);
  quiet(r, k);
  assert.equal(r.layer.state.next, 'grain');
  const made = r.layer.state.made;
  r.layer.update(FRAME({ director: { sections: k + 3 } }));
  assert.equal(r.layer.state.name, 'grain');
  assert.equal(r.layer.state.made, made, 'the wait under the same name is the one taken');
  assert.equal(r.disposed.length, 0, 'nothing freed');
  r.done();
});

await ok('a_veil_fades_in_whole_is_held_for_the_section_one_at_a_time_and_ignores_the_vj_and_the_motion_level', async () => {
  const { seed, section } = find('grain', null);
  const r = rig();
  r.layer.build(seed);
  const vj = { level: 0, hit: { kind: 'white' }, moment: { kind: 'rise' } };
  let last = 0;
  for (let i = 0; i < 100; i++) {
    r.layer.update(FRAME({ director: { sections: section }, vj }));
    assert.ok(r.layer.state.k >= last - 1e-9, 'it only comes in during the section');
    last = r.layer.state.k;
    const before = r.log.length;
    r.ctx.render();
    assert.ok(r.log.slice(before).filter((d) => d.amount > 0).length <= 1, 'one veil drawn at a time');
  }
  assert.equal(last, 1, 'it comes in whole, whatever the VJ and its level say');
  assert.ok(Math.abs(IN_S - 1.2) < 1e-9 && OUT_S > 0);
  assert.equal(r.layer.state.name, 'grain', 'held');
  r.done();
});

await ok('a_still_shows_the_veil_of_its_seed_whole_twice_the_same_with_a_snare_in_its_frames_and_never_makes_ahead', async () => {
  let shows = 0;
  const digest = (seed, events = []) => {
    const r = rig();
    r.layer.build(seed, true);
    r.layer.update(FRAME({ dt: 0, director: { sections: 0 }, events }));
    r.ctx.render();
    r.ctx.render();
    const out = {
      draws: r.log.map((d) => d.amount).join(), made: r.layer.state.made, next: r.layer.state.next, name: r.layer.state.name,
    };
    r.done();
    return out;
  };
  for (let seed = 1; seed < 200; seed += 1.3) {
    const a = digest(seed);
    const b = digest(seed, [{ type: 'snare', amp: 1 }]);
    const c = digest(seed);
    assert.deepEqual(a, b, `seed ${seed}: a snare in the frame changes nothing`);
    assert.deepEqual(a, c, `seed ${seed}: twice the same`);
    assert.equal(a.name, pickVeil(seed, 0, BODIES), `seed ${seed}: the veil of section 0`);
    assert.equal(a.next, null, 'a still makes nothing ahead');
    if (a.name) {
      shows++;
      assert.equal(a.draws, '0,1,1', 'warmed at no strength, then shown whole, once for each draw of the still');
    } else {
      assert.equal(a.draws, '', 'no veil: no draw');
    }
  }
  assert.ok(shows > 20 && shows < 100, `about a third of the seeds show one (${shows})`);
});

await ok('no_pick_is_made_per_frame_only_when_a_section_starts', async () => {
  let calls = 0;
  const pick = (...a) => { calls++; return pickVeil(...a); };
  const { seed, section } = find('grain', null);
  const r = rig({ pick });
  r.layer.build(seed);
  r.layer.update(FRAME({ director: { sections: section } }));
  const first = calls;
  assert.ok(first <= 2, `a section start picks its veil and the next (${first})`);
  for (let i = 0; i < 100; i++) r.layer.update(FRAME({ director: { sections: section }, events: i % 10 === 0 ? BEAT : [] }));
  assert.equal(calls, first, '100 updates of one section pick nothing more');
  r.done();
});

await ok('the_pass_for_the_next_section_is_not_made_on_the_section_change_frame_even_after_a_veil_fades', async () => {
  // grain on show, then a section with none that is followed by grain: the change frame makes nothing, the quiet point does
  const { seed, k } = findRun(['grain', null, 'grain']);
  const r = rig();
  r.layer.build(seed);
  for (let i = 0; i < 40; i++) r.layer.update(FRAME({ director: { sections: k } }));
  const made = r.layer.state.made;
  r.layer.update(FRAME({ director: { sections: k + 1 } }));
  assert.equal(r.layer.state.made, made, 'the change frame builds nothing');
  for (let i = 0; i < 20; i++) r.layer.update(FRAME({ director: { sections: k + 1 } }));
  assert.equal(r.layer.state.made, made, 'nor does the fade');
  quiet(r, k + 1);
  assert.equal(r.layer.state.made, made + 1, 'the half bar two bars in does');
  assert.equal(r.layer.state.next, 'grain');
  r.done();
});

await ok('the_veil_pass_gets_a_seed_for_each_section_and_the_bloom_and_the_chain_draws_the_passes_in_the_layers_order', async () => {
  const { veilSeed } = await load('layers/veil-kinds.js');
  assert.equal(veilSeed(3.3, 4), veilSeed(3.3, 4));
  assert.notEqual(veilSeed(3.3, 4), veilSeed(3.3, 5));
  assert.ok(veilSeed(1, 1) >= 0 && veilSeed(1, 1) < 1);
  const { seed, section } = find('grain', null);
  const r = rig();
  r.layer.build(seed);
  r.layer.update(FRAME({ director: { sections: section } }));
  r.ctx.render();
  const parts = [];
  const shaders = { grain: (p) => { parts.push(p); return SHADERS.grain(p); } };
  const tex = new T.Texture();
  const withBloom = createVeilMaterial({ T, S, u: r.ctx.u, bloom: tex }, 'grain', shaders);
  const without = createVeilMaterial({ T, S, u: r.ctx.u }, 'grain', shaders);
  assert.ok(parts[0].seed === withBloom.uniforms.seed && typeof parts[0].bloom === 'function', 'a body is handed the seed and bloom(uv)');
  assert.ok(parts[0].bloom().isNode && parts[1].bloom().isNode, 'bloom(uv) is a colour node with a texture and without one');
  void without;
  r.done();
  // the passes are drawn by the one wrapper in the layers' order
  const WEBDIR = new URL('layers.js', THEME).href;
  const { createLayers, ORDER } = await import(WEBDIR);
  assert.ok(ORDER.indexOf('coverlens') < ORDER.indexOf('flash') && ORDER.indexOf('flash') < ORDER.indexOf('veil') && ORDER.indexOf('veil') < ORDER.indexOf('post'));
  const caps = { tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000 };
  const drawn = [];
  const gpu = { T, S, tier: 'webgl2', caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() { drawn.push('chain'); } };
  const layers = createLayers(gpu, { seed: 1 });
  layers.list.find((l) => l.name === 'post').object.visible = false;
  for (const name of ['coverlens', 'flash', 'veil']) {
    const layer = layers.list.find((l) => l.name === name);
    assert.equal(typeof layer.over, 'function', `${name} has an over()`);
    layer.over = () => drawn.push(name);
  }
  layers.ctx.render();
  assert.deepEqual(drawn, ['chain', 'coverlens', 'flash', 'veil'], 'one wrapper: the chain, then each pass in order');
  layers.setOff(['coverlens']);
  layers.list.find((l) => l.name === 'post').object.visible = false;
  drawn.length = 0;
  layers.ctx.render();
  assert.deepEqual(drawn, ['chain', 'flash', 'veil'], 'a layer that is off draws no pass, and the others keep their order');
});

await ok('the_grain_hash_wraps_its_time_step_and_holds_while_calm', async () => {
  const text = readFileSync(new URL(`${THEME}tsl/veil.js`, import.meta.url), 'utf8');
  assert.ok(/mod\(floor\(u\.time\.mul\(GRAIN\.hz\)\), 997\)/.test(text), 'the step wraps');
  assert.ok(/step\(u\.calm, 0\.5\)/.test(text), 'the set is held while Calm slows the picture');
});

await ok('a_world_change_within_a_track_keeps_the_veil_and_a_new_track_lets_it_go', async () => {
  const { seed, section } = find('grain', null);
  const r = rig();
  r.layer.build(seed);
  for (let i = 0; i < 40; i++) r.layer.update(FRAME({ director: { sections: section } }));
  assert.equal(r.layer.state.k, 1);
  const made = r.layer.state.made;
  r.layer.build(seed);
  r.layer.update(FRAME({ director: { sections: section } }));
  assert.equal(r.layer.state.name, 'grain');
  assert.equal(r.layer.state.k, 1, 'the world change keeps it whole');
  assert.equal(r.layer.state.made, made, 'and makes no new pass');
  assert.equal(r.disposed.length, 0);
  r.layer.build(seed + 1);
  r.layer.update(FRAME({ director: { sections: section } }));
  assert.equal(r.layer.state.made, made + (r.layer.state.name ? 1 : 0), 'a new track lets the old one go');
  assert.ok(r.disposed.length >= 1);
  r.done();
});

await ok('a_world_change_with_its_own_seed_inside_a_track_keeps_the_veil_and_builds_no_pass_and_a_new_track_drops_it', async () => {
  const { seed, section } = find('grain', null);
  // the director's frame: each world has its own seed, the track's set starts at world 0's (`worldSeed(0)`)
  const dir = (world, track) => ({ sections: section, seed: world, worldSeed: () => track });
  const r = rig();
  r.layer.build(seed);
  for (let i = 0; i < 40; i++) r.layer.update(FRAME({ director: dir(seed, seed) }));
  assert.equal(r.layer.state.name, 'grain');
  const made = r.layer.state.made;
  for (const world of [seed + 5, seed + 9]) {
    r.layer.build(world);
    r.layer.update(FRAME({ director: dir(world, seed) }));
    assert.equal(r.layer.state.name, 'grain', 'the world change keeps the veil');
    assert.equal(r.layer.state.k, 1, 'whole');
    assert.equal(r.layer.state.made, made, 'and makes no pass');
    assert.equal(r.disposed.length, 0, 'and frees none');
  }
  r.layer.build(seed + 20);
  r.layer.update(FRAME({ director: dir(seed + 20, seed + 20) }));
  assert.equal(r.disposed.length >= 1, true, 'a new track frees the veil of the old one');
  assert.equal(r.layer.state.k < 1, true, 'and begins its own');
  r.done();
});

/** A track seed whose section `s` shows one veil and section `s + 1` another. */
function findPair() {
  for (let seed = 1; seed < 400; seed += 0.37) {
    for (let s = 1; s < 30; s++) {
      const a = pickVeil(seed, s, BODIES);
      const b = pickVeil(seed, s + 1, BODIES);
      if (a && b && a !== b) return { seed, s, a, b };
    }
  }
  throw new Error('no seed with two veils in a row');
}

await ok('the_pass_made_ahead_lives_through_a_world_change_and_the_section_change_builds_nothing', async () => {
  const { seed, s, a, b } = findPair();
  const dir = (world, sections) => ({ sections, seed: world, bpm: 120, worldSeed: () => seed });
  for (const onSectionFrame of [false, true]) {
    const r = rig();
    r.layer.build(seed);
    for (let i = 0; i < 9; i++) r.layer.update(FRAME({ dt: 0.5, director: dir(seed, s) }));
    r.layer.update(FRAME({ dt: 0.05, director: dir(seed, s), events: BEAT }));
    assert.equal(r.layer.state.name, a);
    assert.equal(r.layer.state.next, b, 'made ahead');
    r.layer.warm();
    const made = r.layer.state.made;
    r.layer.build(seed + 11);
    r.layer.update(FRAME({ director: dir(seed + 11, onSectionFrame ? s + 1 : s) }));
    if (!onSectionFrame) {
      assert.equal(r.layer.state.next, b, 'the pass made ahead is kept through the world change');
      assert.equal(r.layer.state.name, a, 'and the one on show');
    }
    for (let i = 0; i < 40; i++) r.layer.update(FRAME({ director: dir(seed + 11, s + 1) }));
    assert.equal(r.layer.state.name, b, 'the next veil shows');
    assert.equal(r.layer.state.made, made, 'the swap builds no pass');
    r.done();
  }
});

await ok('a_build_with_another_director_of_the_same_seed_hands_the_live_veil_back_the_tracks_key', async () => {
  // the live scene on world W of track TR; a still's frame (a fresh director: worldSeed(0) = W), then the live build
  const { seed: TR, s, a } = findPair();
  let W = TR + 17.3;
  while (pickVeil(W, s, BODIES) === pickVeil(TR, s, BODIES)) W += 1.3;
  const live = { sections: s, seed: W, bpm: 120, worldSeed: () => TR };
  const still = { sections: 0, seed: W, bpm: 120, worldSeed: () => W };
  const r = rig();
  r.layer.build(TR);
  for (let i = 0; i < 40; i++) r.layer.update(FRAME({ director: { ...live, seed: TR } }));
  r.layer.build(W);
  for (let i = 0; i < 40; i++) r.layer.update(FRAME({ director: live }));
  assert.equal(r.layer.state.name, a, 'the track veil on world W');
  r.layer.build(W, true);
  r.layer.update(FRAME({ dt: 0, director: still }));
  r.layer.build(W);
  for (let i = 0; i < 60; i++) r.layer.update(FRAME({ director: live }));
  assert.equal(r.layer.state.wanted, pickVeil(TR, s, BODIES), 'the live picks are the track\'s again');
  r.done();
});

await ok('a_forced_word_keeps_one_veil_in_every_section_and_none_keeps_none', async () => {
  for (const [asked, want] of [['grain', 'grain'], ['none', null], ['nope', null]]) { // 0.44.0 5.5 hook (a name with no body keeps none)
    const r = rig({ asked });
    r.layer.build(3.3);
    for (let sec = 0; sec < 12; sec++) {
      r.layer.update(FRAME({ director: { sections: sec } }));
      assert.equal(r.layer.state.wanted, want, `${asked}: section ${sec}`);
      assert.equal(r.layer.state.next, null, 'a forced word makes nothing ahead');
    }
    for (let i = 0; i < 60; i++) r.layer.update(FRAME({ director: { sections: 11 } }));
    assert.equal(r.layer.state.name, want);
    r.done();
  }
});

await ok('a_hidden_layer_draws_nothing_until_its_next_update_and_dispose_frees_what_it_made', async () => {
  const r = rig({ asked: 'grain' });
  r.layer.build(1);
  for (let i = 0; i < 60; i++) r.layer.update(FRAME());
  r.ctx.render();
  const shown = r.log.length;
  assert.ok(r.drawnAt().length >= 1);
  r.layer.hide();
  r.ctx.render();
  assert.equal(r.log.length, shown, 'hidden: no draw');
  r.layer.update(FRAME());
  r.ctx.render();
  assert.ok(r.log.length > shown, 'drawn again after an update');
  r.layer.dispose();
  assert.equal(r.disposed.length, 1);
  assert.equal(r.layer.built, false);
  r.done();
});

await ok('the_layer_has_the_force_and_warm_calls_the_checks_use', async () => {
  const r = rig();
  assert.equal(typeof r.layer.force, 'function');
  assert.equal(typeof r.layer.warm, 'function');
  r.layer.force('grain');
  r.layer.build(3);
  r.layer.update(FRAME({ dt: 0.1 }));
  assert.equal(r.layer.state.wanted, 'grain', 'a forced name is the veil of every section');
  r.done();
});

// ---------------------------------------------------------------- the flash pass

const flashTsl = await load('tsl/flash.js');
const { flashLayer } = await load('layers/flash.js');

await ok('the_flash_levels_are_pure_and_each_pattern_that_has_a_body_has_one', async () => {
  const { levelOf, LEVELS, FLASH_NAMES } = flashTsl;
  assert.deepEqual([...FLASH_NAMES], [...hits.FLASH_HITS]);
  assert.deepEqual(Object.keys(LEVELS).sort(), [...FLASH_NAMES].filter((k) => !hits.NO_BODY.includes(k)).sort());
  assert.equal(levelOf('sweep', 0), 0);
  assert.equal(levelOf('sweep', 1), 0);
  assert.ok(levelOf('sweep', 0.5) > 0.99);
  assert.equal(levelOf('sweep', 0.3), levelOf('sweep', 0.3));
  assert.equal(levelOf('white', 0.5), 0, 'a hit that is not a flash pattern draws nothing here');
});

function flashRig(options = {}) {
  const log = [];
  const disposed = [];
  const renderer = {
    autoClear: true, toneMapping: 0, outputColorSpace: 'srgb', getDrawingBufferSize: (v) => v.set(1280, 800), render() {},
  };
  const camera = new T.PerspectiveCamera(55, 1.6, 0.05, 400);
  camera.position.set(0, 0, 0);
  camera.lookAt(0, 0, -10);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const ctx = {
    T, S, gpu: { renderer }, u: { time: S.uniform(0), calm: S.uniform(0), colA: S.uniform(new T.Vector3(1, 1, 1)), colB: S.uniform(new T.Vector3(1, 1, 1)) },
  };
  const layer = flashLayer(ctx, options);
  const quadRender = T.QuadMesh.prototype.render;
  T.QuadMesh.prototype.render = function render(r) {
    log.push({ material: this.material, level: layer.state.level });
    r.render(this, this.camera);
  };
  T.NodeMaterial.prototype.dispose = function dispose() { disposed.push(this); };
  const V = state.createV();
  const hit = (kind, age, dur = 2, k = 1) => Object.assign(V.hit, { kind, age, dur, k, seed: 300 });
  return {
    ctx, layer, log, disposed, V, hit, camera,
    frame: (o = {}) => ({ dt: 0.05, vj: V, camera, ...o }),
    done() { T.QuadMesh.prototype.render = quadRender; delete T.NodeMaterial.prototype.dispose; },
  };
}

await ok('the_flash_pass_is_made_with_the_first_flash_hit_warmed_on_its_first_frame_and_shows_from_the_next', async () => {
  const r = flashRig();
  r.layer.build(1);
  r.layer.update(r.frame());
  r.layer.over();
  assert.equal(r.layer.state.made, 0, 'no hit, no pass');
  assert.equal(r.log.length, 0);
  r.hit('sweep', 0.01);
  r.layer.update(r.frame());
  assert.equal(r.layer.state.made, 1);
  assert.equal(r.layer.state.level, 0, 'the first frame is the warm: no strength');
  r.layer.over();
  assert.equal(r.log.length, 1, 'drawn once at no strength');
  assert.equal(r.log[0].level, 0);
  r.hit('sweep', 1);
  r.layer.update(r.frame());
  assert.ok(r.layer.state.level > 0.9);
  r.layer.over();
  assert.equal(r.log.length, 2);
  assert.equal(r.log[1].material, r.log[0].material, 'the same pass, already built');
  assert.equal(r.layer.state.made, 1, 'one pass for the patterns');
  // a hit the flash pass does not draw (the camera's): no strength, nothing drawn after the warm
  r.hit('crash', 1);
  r.layer.update(r.frame());
  assert.equal(r.layer.state.level, 0);
  r.layer.over();
  assert.equal(r.log.length, 2);
  // Calm halves it (V.hit.k), and the hit's own half is the conductor's
  r.hit('sweep', 1, 2, 0.5);
  r.layer.update(r.frame());
  assert.ok(Math.abs(r.layer.state.level - 0.5 * flashTsl.levelOf('sweep', 0.5)) < 1e-9);
  r.done();
});

await ok('the_flash_pass_is_made_once_at_a_half_bar_and_kept_through_a_world_change_so_a_hit_after_it_builds_nothing', async () => {
  const r = flashRig();
  r.layer.build(1);
  const HALF = [{ type: 'beat', beat: 6 }];
  const DOWNBEAT = [{ type: 'beat', beat: 8 }];
  r.layer.update(r.frame({ events: HALF }));
  assert.equal(r.layer.state.made, 0, 'not on the first live frame');
  for (let i = 0; i < 9; i++) r.layer.update(r.frame({ dt: 0.5 }));
  r.layer.update(r.frame({ events: DOWNBEAT }));
  assert.equal(r.layer.state.made, 0, 'a downbeat is not the point');
  r.layer.update(r.frame({ events: HALF }));
  assert.equal(r.layer.state.made, 1, 'made at the half bar after a bar of running, no hit needed');
  r.layer.over();
  assert.equal(r.log.length, 1, 'drawn once at no strength');
  assert.equal(r.log[0].level, 0);
  // a world change (a layers build) and a long quiet spell leave it
  r.layer.build(2);
  r.layer.update(r.frame({ dt: 600 }));
  assert.equal(r.layer.built, true, 'kept through the build and a long quiet');
  assert.equal(r.disposed.length, 0);
  // the first frame of a flash hit builds nothing: no pass made, the draw is at strength at once
  r.hit('sweep', 1);
  r.layer.update(r.frame());
  assert.equal(r.layer.state.made, 1, 'the hit made no pass');
  assert.ok(r.layer.state.level > 0.9);
  r.layer.over();
  assert.equal(r.log.length, 2);
  assert.equal(r.log[1].material, r.log[0].material, 'the pass warmed before');
  assert.ok(r.log[1].level > 0.9);
  // idle: nothing is drawn
  r.V.hit.kind = null;
  r.layer.update(r.frame());
  r.layer.over();
  assert.equal(r.log.length, 2, 'an idle pass draws nothing');
  r.layer.dispose();
  assert.equal(r.disposed.length, 1, 'let go by dispose');
  // a hit before the quiet point makes the pass on its own first frame, drawn at no strength first
  const early = flashRig();
  early.layer.build(1);
  early.hit('sweep', 1);
  early.layer.update(early.frame());
  assert.equal(early.layer.state.made, 1);
  assert.equal(early.layer.state.level, 0);
  early.done();
  r.done();
});

await ok('at_still_or_with_no_vj_the_flash_layer_makes_nothing_even_at_a_half_bar', async () => {
  const none = flashRig();
  none.layer.build(1);
  none.hit('sweep', 0.5);
  none.V.level = 0;
  for (let i = 0; i < 12; i++) none.layer.update(none.frame({ dt: 0.5, events: [{ type: 'beat', beat: 6 }] }));
  assert.equal(none.layer.state.made, 0, 'Still: nothing is made');
  for (let i = 0; i < 12; i++) none.layer.update({ dt: 0.5, camera: none.camera, events: [{ type: 'beat', beat: 6 }] });
  assert.equal(none.layer.state.made, 0, 'no V (a still, a frame of a seed): nothing is made');
  none.done();
});

await ok('the_ring_bursts_place_is_the_centre_records_projected_y_down', async () => {
  const r = flashRig();
  r.layer.build(1);
  r.ctx.hero = { at: { x: 0, y: 3, z: -10 } };
  r.hit('ring-burst', 0.3);
  r.layer.update(r.frame());
  r.layer.update(r.frame());
  const p = new T.Vector3(0, 3, -10).project(r.camera);
  const c = r.layer.state;
  assert.ok(Math.abs(c.cx - (p.x * 0.5 + 0.5)) < 1e-9, `x ${c.cx}`);
  assert.ok(Math.abs(c.cy - (0.5 - p.y * 0.5)) < 1e-9, `y ${c.cy}`);
  assert.ok(c.cy < 0.5, 'above the middle of the picture is a small y: y down');
  assert.ok(Math.abs(c.cx - 0.5) < 1e-6, 'straight ahead is the middle in x');
  r.done();
});

await ok('the_flash_material_is_blended_premultiplied_with_no_depth', async () => {
  const { material, uniforms } = flashTsl.createFlashMaterial({ T, S, u: { time: S.uniform(0), colA: S.uniform(new T.Vector3(1, 1, 1)), colB: S.uniform(new T.Vector3(1, 1, 1)) } });
  assert.ok(material.transparent && !material.depthTest && !material.depthWrite && material.blending === T.CustomBlending && material.blendSrc === T.OneFactor && material.blendDst === T.OneMinusSrcAlphaFactor);
  assert.equal(uniforms.level.value, 0);
  assert.ok(uniforms.centre.value.isVector2);
});

if (process.env.FX_RELEASE) {
  await ok('release_guard_no_hit_or_moment_ships_without_a_body', async () => {
    assert.deepEqual([...hits.NO_BODY], [], `hits with no body: ${hits.NO_BODY}`);
    assert.deepEqual([...state.NO_BODY_MOMENTS], [], `moments with no body: ${state.NO_BODY_MOMENTS}`);
  });
} else {
  console.log('skip release_guard_no_hit_or_moment_ships_without_a_body: NO_BODY and NO_BODY_MOMENTS must be empty at the release (FX_RELEASE=1); a lane that is cut leaves its names out of the pools instead');
}

console.log(`${n} cases`);
