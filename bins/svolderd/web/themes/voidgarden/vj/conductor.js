/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The live VJ: picks the crazy moments, the full-page hits, the warps, the motion image drift, the
// swaps of content and the big swings from the song grammar (vj/grammar.js), the surprise budget
// (vj/surprise.js) and the memory (vj/memory.js), and writes them into `V` (vj/state.js). Stepped by the
// feed right after the director. Pure: no DOM, no timers, no randomness but the seeded kind; the wall
// clock arrives as `wallMs` and goes to the memory only.
//
//   createVj({ seed, force, memory, world })   `V`, `step(sdt, input)`, `reseed(seed)`, `reset()`; `world` the
//                                       kind the debug word `world:<kind>` shows for every seed (null: the set's)
//   kindsOf(seed)                       the world kinds a seed makes: `{ land, archetype, sky, flora,
//                                       water }`, each a name (the memory's `world:<kind>` categories)
//
// `force` (the address's words, debug.js `vj`): `{ part, moment, hit, warp, journey, title }`, each a name or
// null: a forced moment, hit, warp or journey fires on the next downbeat and again 2 bars after it ends, and
// obeys the level (Still: nothing; Calm: no jerky kind); `part` keeps a part; `title` asks for the
// title once (never at Still). A forced word skips the budget's `afford` (a forced
// `warp:streaks` runs at `vjfx` 0), as debugging wants; the concurrency rules still hold. A forced journey from a
// world that is not its `from` chains through the worlds between (ground, sky, space for `climb-further`).
// `input`: `{ director, values, events, level, afford: { drift, vjfx }, wallMs, jump(index, cover, kind) }`:
// the director's state and the step's events (the VJ pushes its own `vj-*` events into them), the
// Motion level (1 / 0.5 / 0), what the budget affords (`drift`: 1 / 0.5 / 0; `vjfx`: whether the heavy
// frame moments may run; `wfx` is the worlds' own effects, which never gate a world change) and the director's world change without the fade (`cover` 'warp', 'drift' or 'journey'; `kind` the world kind to
// show when the debug word forces one). `input.cover` (0.44.0 1.5 hook) is true while a drawable cover is in hand:
// the cover lens is offered (a `vj-cover-lens` event `{ effect, bars }`) only then. `input.slowStart` (0.46.0 5.2 hook,
// `{ on, word }`, vj/slowstart.js) scales only the VJ's own cadence: the moments' gap, the swap chance, the cover offers.
//
// What it spends, and when (the numbers are `TUNING`'s, vj/surprise.js):
//   a drop       a world change (one pick among the warps, the drift, and the two worlds' journey when they have one) when a
//                token allows, to the freshest of the next 4 worlds, kinds weighted by the music (worlds/index.js
//                `kindWeights`; the freshness of a kind counts most), a swing of 2 categories (3 to
//                5 on a big drop: energy 0.7 and over, or louder than the track's earlier drops) and
//                maybe a hit; a lift is a small drop (a swing of 2). When the drop changes the world, its swing
//                waits for the new world (the change rebuilds the objects, the lens and the light) and is
//                picked and shown at the switch
//   a section    maybe a hit
//   a groove     one swap at a time on a downbeat, the chance scaled by the music's density (a break:
//                less)
//   a groove     a world change (the same one pick) once the scene clock says it is due (vj/scenes.js: a world stays 12 to 24 bars and
//                changes on a phrase boundary); a scene change spends no token
//   a downbeat   once the next crazy moment is due (a seeded wait, about a minute on average, `momentGap`): a moment
//   a track       `titleChance` of the tracks (one draw from the seed) get one `vj-title`, on the first
//                 downbeat in a break or groove 30 s in; never at Still
//   a new track  while its fade is out, a jump to the freshest of the track's first 4 worlds
//   a downbeat   the world the next change goes to is chosen and announced: `vj-prepare { kind, seed }` (`kind` null: let it go),
//                a journey announces its world at its start, a cut (warp or drift) waits until its world was announced a bar before
// A hit lasts its `HIT_SPEC` length in beats (tsl/hits.js; a plug to the next downbeat), the `inverse` and `blackout`
// moments a bar. A moment, a hit and a
// warp are one each at a time; no moment runs during a drift or a journey,
// a warp never overlaps a moment or a journey; a moment starts `TUNING.momentGapS` or more after the last one
// ended, and after a moment it waits (`TUNING.momentWaitS` at most) for a warp, hit, journey or drift. A step gap ends
// every effect and performs a world change owed (a journey changes the world in its middle): `sdt` over 1 s, or the input's `gapS` over 1 s (the
// scene sets it only when the page was away, never for a slow frame). Nothing is spent while the music is silent, paused or
// muted; at Still nothing but swaps and parts.

import { CATEGORIES } from './categories.js';
import { createGrammar } from './grammar.js';
import { createMemory } from './memory.js';
import { kindFitsWorld } from '../layers/objects-plan.js'; // 0.43.0 R.2b-fix hook
import { COVER_EFFECTS, COVER_GAP_S } from '../layers/cover-effects.js'; // 0.44.0 1.5 hook
import { createCentreCue } from '../layers/centre.js'; // 0.44.0 3.1 hook
import {
  HEAVY, HITS, JERKY, MOMENTS, RARE, WARPS, createV, neutral,
} from './state.js';
import {
  FLASH, FREEZE, HIT_SPEC, flashLength,
} from '../tsl/hits.js';
import { createSurprise, TUNING } from './surprise.js';
import { TUNING as CADENCE } from './cadence.js';
import { createScenes } from './scenes.js'; // 0.46.0 2.6 hook

import { hashStr, mulberry } from '../rng.js';
import { createMood, MOODS } from '../layers/sky.js';
import { MODULES, journeyBetween, kindWeights } from '../worlds/index.js';
import { JOURNEYS, createJourney } from './journey.js';
import { ARCHETYPES, LANDS, createTerrain, wetLine } from '../layers/land.js'; // 0.43.0 2.2a hook (wetLine)
import { FLORA } from '../layers/flora-kinds.js';
import { createStart } from './slowstart.js'; // 0.46.0 5.2 hook
import { WATER, waterIndexOf } from '../layers/water-kinds.js'; // 0.43.0 2.4 hook

/** The director's pending-drop warning, seconds (director.js `SECTION.PENDING_S`: a case holds the two equal). */
export const PENDING_S = 3.5; // 0.44.0 5.1 hook

export { TUNING };

const KINDS_CACHE = new Map();
const KINDS_CACHE_MAX = 64;

/** The kinds of the world a seed makes, from the pure pickers (the terrain's first world, the mood a
 * sky starts in, the river's water): names, so the memory can tell what was shown. Only what the world
 * seed decides: the sky is the mood it starts in (2 of the moods), and the palette is left out, being
 * the track's pair (from its cover or text). The water is layers/water-kinds.js's pick. */
export function kindsOf(seed) {
  const cached = KINDS_CACHE.get(seed);
  if (cached) return cached;
  const e = createTerrain(seed).entry(0);
  const out = {
    land: LANDS[e.land].name,
    archetype: ARCHETYPES[e.arch].name,
    sky: MOODS[createMood({ seed }).index].name,
    flora: FLORA[e.flora].name,
    water: WATER[waterIndexOf(seed)].name, // 0.43.0 2.4 hook
  };
  if (KINDS_CACHE.size >= KINDS_CACHE_MAX) KINDS_CACHE.clear();
  KINDS_CACHE.set(seed, out);
  return out;
}

/** The categories a swap changes. */
const SWAP_CATS = ['shot', 'lens', 'object', 'river', 'light'];
/** A warp's length in seconds, and where in it the world changes (a fraction); a drift changes `DRIFT_SWITCH_S`
 * after its keyframe. */
const WARP_S = {
  streaks: [0.7, 1.1], portal: [1.8, 2.6], fold: [1.2, 1.8], flash: [0.6, 1],
};
const WARP_SWITCH = {
  streaks: 0.5, portal: 0.5, fold: 0.5, flash: 0.3,
};
const DRIFT_SWITCH_S = 0.1;
/** The dip's way into black, seconds (a range): slower than the flash's white. */
export const DIP_IN_S = [0.6, 0.9]; // 0.46.0 2.6 hook
/** The streaks' pull lets go over about a bar after the switch (the bar, seconds, at most this long). */
const STREAKS_OUT_MAX_S = 3.5;
/** A shatter's least length: the cracks' beat, the shards' fall and the last fade. */
const SHATTER_MIN_S = 3.4;
/** The warps with a frame stage of their own: the `vjfx` rung sheds them (a flash or a drift is left). */
export const FRAME_WARPS = Object.freeze(['streaks', 'portal', 'fold']);
/** The journeys with a frame stage of their own, which the `vjfx` rung sheds as it does the frame warps. */
export const FRAME_JOURNEYS = Object.freeze(['dissolve']);
/** A crazy moment's length (seconds, ending on a downbeat) and a drift's (bars). */
const MOMENT_S = [2, 8];
/** The longest a crazy moment or a transition's way to its switch lasts at Full, seconds (a moment's 8 s; a journey's half is 4):
 * what Calm's stretch adds to it comes off the scene's most, so a change held up by one still starts by the scene's most. */
const SWITCH_S = MOMENT_S[1]; // 0.46.0 2.6 hook
/** A rewind's longest length, seconds, after Calm's stretch. */
const REWIND_MAX_S = 4;
const DRIFT_BARS = [1, 4];
/** The bars a forced word waits after its effect ended. */
const FORCE_WAIT_BARS = 2;
/** The track's first worlds a new track chooses among, and the next worlds a warp does. */
const FIRST_WORLDS = 4;
const NEXT_WORLDS = 4;
/** Where in a journey the world changes (a fraction of it). */
const JOURNEY_SWITCH = 0.5;
/** A step longer than this ends every effect. */
const GAP_S = 1;
/** The loudness under which the music counts as silence, and the kick that makes an accent. */
const SILENT_LOUD = 0.08;
const ACCENT_KICK = 0.6;
/** Moments never picked: name one here to pull it (`'blackout'` is the fog of war). */
const PULLED = Object.freeze([]);
const CALM = 0.5;
/** Calm stretches a duration by this. */
const CALM_STRETCH = 1.5;

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

function clearSlot(s) {
  s.kind = null;
  s.age = 0;
  s.dur = 0;
  s.k = 0;
}

export function createVj({
  seed = 0, force = null, memory = createMemory(), world = null,
} = {}) {
  const V = createV();
  const grammar = createGrammar({ seed });
  const surprise = createSurprise({ seed });
  const own = { seed, force, memory };
  let rng = mulberry(hashStr(`vj:${seed}`));
  let wall = 0;
  let clock = 0;
  const start = createStart(); // 0.46.0 5.2 hook (the slow-start pace: `start.k`, 1 unless `input.slowStart` is on)
  let bar = null;
  let barNow = 0;
  let partPrev = null;
  let expectSeed = null;
  let trackFadePrev = false;
  let owed = null;
  // the world the next cut or journey goes to, chosen on a downbeat and prepared then: a cut waits a bar for it
  let releaseDue = false;
  const ahead = {
    on: false, index: 0, kind: '', seed: 0, world: -1, part: '', bar: 0,
  };
  // a forced journey's hops still to run (filled at its pick, emptied in place)
  const chain = [];
  let owedCover = 'warp';
  let owedKind = null;
  // the swing a drop owes the world it changes to: its count of categories and whether it is big (0: none)
  const swing = { count: 0, big: false };
  const run = createJourney();
  // the journey runner's input, rewritten in place each step
  const runIn = { from: null, to: null, t: 0 };
  // the inputs of the budget and the grammar, rewritten in place each step
  const surpriseIn = { values: null, groove: null, level: 1 };
  const grammarIn = { director: null, values: null, events: null };
  let nextSwapBar = 0;
  // 0.44.0 5.1 hook: the one hit roll of a drop is made when its pending drop is a bar from landing (`dropHitOwed`: the
  // roll passed and the drop picks its hit; `dropHitAt`: the clock of the roll, a roll older than the pending warning
  // (+ 1 s) is not the drop's)
  let preDropSeen = false;
  let dropHitOwed = false;
  let dropHitAt = -99;
  // 0.44.0 1.5 hook: the cover lens's offers (a stream of their own, so no other pick moves) and the time of the last one
  let coverRng = mulberry(hashStr(`vj-cover:${seed}`)); // 0.44.0 1.5 hook
  let coverAt = 30 - COVER_GAP_S; // 0.44.0 1.5 hook
  const centreCue = createCentreCue(); // 0.44.0 3.1 hook
  const centreOwed = { name: null, at: 0 }; // 0.44.0 3.1 hook
  let sceneDropAt = -99; // 0.46.0 2.6 hook (when a world change started on a section's start the director had pending)
  let centreHit = false; // 0.46.0 2.6 hook (the hit on show is the centre swap's own white flash: a world change does not wait for it)
  let centreRng = mulberry(hashStr(`vj-centre:${seed}`)); // 0.44.0 3.1 hook (the swap's flash draws here, so no other pick moves)
  let momentDue = -1;
  let glitchRng = mulberry(hashStr(`vj-glitch:${seed}`)); // the tear's offers: a stream of its own
  let momentRng = mulberry(hashStr(`vj-moment:${seed}`));
  const scenes = createScenes({ seed }); // 0.46.0 2.6 hook
  const sceneIn = { active: true, section: null, pending: null, leadBars: 0 }; // 0.46.0 2.6 hook
  const track = {
    maxDrop: -1, drops: 0, titled: false, startedAt: 0, seed, wants: null,
  };
  const picks = {};
  const lastSwap = {};
  const forced = {
    moment: 0, hit: 0, warp: 0, journey: 0, title: false,
  };
  const bind = () => {
    V.fresh = (cat, ranked) => own.memory.pick(cat, ranked, wall);
    V.seen = (cat, item) => own.memory.see(cat, item, wall);
  };
  bind();

  const barS = (d) => 240 / Math.max(d.bpm || 120, 30);

  /** `list` in this pick's seeded order (a new order each pick of the category). */
  function rank(cat, list) {
    const n = (picks[cat] = (picks[cat] ?? 0) + 1);
    const r = mulberry(hashStr(`vj:${own.seed}:${cat}:${n}`));
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** The item of `list` to show: in the seeded order, kept by `accept`. A rare special that the memory
   * allows (one roll a pick) is the pick; otherwise the others, by the memory's. Null when nothing is left. */
  function choose(cat, list, accept) {
    const roll = rng();
    const rares = RARE[cat];
    const ranked = rank(cat, list);
    let item = null;
    if (rares) {
      item = ranked.find((x) => rares.includes(x) && (!accept || accept(x)) && own.memory.rareOk(cat, x, wall, roll)) ?? null;
    }
    if (item === null) {
      const ok = ranked.filter((x) => !rares?.includes(x) && (!accept || accept(x)));
      if (!ok.length) return null;
      item = own.memory.pick(cat, ok, wall);
    }
    own.memory.see(cat, item, wall);
    return item;
  }

  /** Whether the level and the budget allow a moment, hit or warp of this kind. */
  const allowed = (item, input, heavy, at = null) => {
    if (PULLED.includes(item)) return false;
    if (input.level < 1 && JERKY.includes(item)) return false;
    if (item === 'tear' && glitchRng() >= CADENCE.tearChance) return false; // a glitch hit comes rarely
    // 0.44.0 5.1 hook: where a hit may be picked (`HIT_SPEC[kind].when`: any, drop, pre-drop; `at`: drop, section, pre)
    if (at !== null) {
      const when = HIT_SPEC[item]?.when ?? 'any';
      if (at === 'pool') return when === 'any' || when === 'drop' || when === 'pre-drop';
      if (at === 'pre' ? when !== 'pre-drop' : when === 'pre-drop' || (when === 'drop' && at !== 'drop')) return false;
    }
    if (heavy && !input.afford.vjfx && HEAVY.includes(item)) return false;
    return !(item === 'drift' && !(input.afford.drift > 0));
  };

  const lk = (input) => (input.level < 1 ? CALM : 1);
  const stretch = (input) => (input.level < 1 ? CALM_STRETCH : 1);

  function startDrift(dur, input) {
    const f = V.drift;
    f.on = true;
    f.age = 0;
    f.dur = dur;
    f.k = lk(input);
    f.resolve = rng() < TUNING.dropSnap ? 'snap' : 'ease';
    f.capture = true;
  }

  function endDrift() {
    const f = V.drift;
    f.on = false;
    f.age = 0;
    f.dur = 0;
    f.k = 0;
    f.capture = false;
  }

  function startMoment(kind, d, input) {
    const m = V.moment;
    const bs = barS(d);
    m.kind = kind;
    m.age = 0;
    m.k = lk(input);
    m.seed = Math.floor(rng() * 1e6);
    if (kind === 'drift') {
      m.dur = Math.round(lerp(DRIFT_BARS[0], DRIFT_BARS[1], rng())) * bs * stretch(input);
      startDrift(m.dur, input);
    } else if (kind in HIT_SPEC) {
      // the hit stage's own moments (`inverse`, `blackout`): their spec's length, in whole bars
      m.dur = Math.max(1, Math.round((HIT_SPEC[kind].beats / 4) * stretch(input))) * bs;
    } else {
      const top = kind === 'rewind' ? REWIND_MAX_S : MOMENT_S[1] * stretch(input);
      const bars = Math.round((lerp(MOMENT_S[0], MOMENT_S[1], rng()) * stretch(input)) / bs);
      const least = kind === 'shatter' ? Math.ceil(SHATTER_MIN_S / bs) : 1;
      m.dur = Math.min(Math.max(least, Math.floor(top / bs)), Math.max(least, bars)) * bs;
    }
    input.events.push({ type: 'vj-moment', kind });
  }

  /** A crazy moment ends where it stands (a breakdown begins): the next waits its gap. */
  function endMoment() { // 0.46.0 2.6 hook
    if (V.moment.kind === 'drift') endDrift();
    clearSlot(V.moment);
    momentDue = clock + momentGap(surprise.density);
  }

  function startHit(kind, d, input, dur = 0, draw = rng) { // 0.44.0 3.1 hook (draw: the stream the seed comes from)
    const h = V.hit;
    const bs = barS(d);
    centreHit = false; // 0.46.0 2.6 hook
    h.kind = kind;
    h.age = 0;
    h.k = lk(input);
    h.seed = Math.floor(draw() * 1e6); // 0.44.0 3.1 hook
    h.hold = kind === 'camflash' && input.afford.vjfx === true && input.level >= 1; // 0.44.0 5.4 hook (the camera flash holds its frame only where the budget affords it)
    if (dur > 0) {
      h.dur = dur;
    } else if (kind === 'plug') {
      const toNext = ((Math.floor(d.beat / 4) + 1) * 4 - d.beat) * (60 / Math.max(d.bpm || 120, 30));
      h.dur = toNext < 0.4 ? toNext + bs : toNext;
    } else {
      // the kind's spec length in beats (a freeze burst: at least the span its pattern fits)
      const own = HIT_SPEC[kind].beats * (60 / Math.max(d.bpm || 120, 30)) * stretch(input);
      h.dur = kind === 'freeze' ? Math.max(FREEZE.spanMinS, own) : own;
    }
    input.events.push({ type: 'vj-hit', kind });
  }

  /** The kind the debug word `world:<kind>` shows for every seed, or null. */
  const forcedWorld = typeof world === 'string' && Object.hasOwn(MODULES, world) ? world : null;
  /** World `w` of the director's set: its kind and seed (a director without kinds has only the ground; a forced
   * world is that kind for every seed). */
  const worldAt = (d, w) => {
    if (forcedWorld !== null) return { kind: forcedWorld, seed: d.worldSeed ? d.worldSeed(w) : d.worldAt(w).seed };
    return d.worldAt ? d.worldAt(w) : { kind: 'ground', seed: d.worldSeed(w) };
  };
  /** The kind of the world on show. */
  const kindHere = (d) => forcedWorld ?? d.worldKind ?? 'ground';

  /** The world among `count` from index `from` that suits the music and was shown least. A candidate's plain score
   * is the weight of its kind for the part and the energy (worlds/index.js `kindWeights`), a little more for each
   * of its other kinds (land, sky...) not shown lately. The abstract kinds are ranked among themselves with
   * their freshness (`TUNING.kindFresh` for a kind not shown lately; the ground is always shown, so it has none
   * and the freshness never tips a choice between the ground and an abstract world), then the best abstract
   * world's plain score is set against the best ground's times `TUNING.groundLean`. */
  function freshestWorld(d, from, count, part = V.part ?? 'build') {
    const weights = kindWeights(part, d.groove?.energy ?? 0.3);
    const best = { abstract: null, ground: null };
    for (let i = 0; i < count; i++) {
      const at = worldAt(d, from + i);
      const kinds = kindsOf(at.seed);
      let fresh = 0;
      let total = 0;
      for (const cat of Object.keys(kinds)) {
        total++;
        if (own.memory.fresh(`world:${cat}`, kinds[cat], wall)) fresh++;
      }
      const plain = (weights[at.kind] ?? 1) * (1 + (TUNING.othersFresh * fresh) / total);
      const ground = at.kind === 'ground';
      const rank = ground || !own.memory.fresh('world:kind', at.kind, wall) ? plain : plain * TUNING.kindFresh;
      const mine = ground ? 'ground' : 'abstract';
      if (best[mine] === null || rank > best[mine].rank) best[mine] = { index: from + i, plain, rank };
    }
    if (best.abstract === null) return best.ground?.index ?? from;
    if (best.ground === null) return best.abstract.index;
    return best.abstract.plain > best.ground.plain * TUNING.groundLean ? best.abstract.index : best.ground.index;
  }

  function seeWorld(seedNow, kind = 'ground') {
    const kinds = kindsOf(seedNow);
    for (const cat of Object.keys(kinds)) own.memory.see(`world:${cat}`, kinds[cat], wall);
    own.memory.see('world:kind', kind, wall);
  }

  /** Let go of the world prepared ahead (`release`: the host frees what it built for it). */
  function clearAhead(input, release) {
    if (!ahead.on) return;
    ahead.on = false;
    if (release) input.events.push({ type: 'vj-prepare', kind: null, seed: 0 });
  }

  /** Ask the host to prepare world `index` of the director's set (shown as `kind`: the debug word's, else its own). */
  function prepareWorld(d, index, kind, input) {
    const at = worldAt(d, index);
    input.events.push({ type: 'vj-prepare', kind: kind ?? at.kind, seed: at.seed });
  }

  /** On a downbeat: choose the world the next cut or journey goes to (the freshest of the next worlds for the part the
   * music is heading to: a build heads for its drop) and have the host prepare it; a pick that stands stays and keeps
   * its bar, a new one starts over. */
  function planAhead(d, input) {
    if (owed !== null || own.force?.journey) return; // a change (or a forced journey's announce) owns the world the host holds
    if (d.fadeDir !== 0 || d.fade < 1) {
      clearAhead(input, true);
      return;
    }
    const part = V.part === 'build' ? 'drop' : V.part;
    // the pick of a visit stands until the music turns to a drop or leaves one (a new pick lets go of the world held, and a world
    // pair that flip-flops would build and free one each time)
    if (ahead.on && ahead.world === d.world && (ahead.part === part || (part !== 'drop' && ahead.part !== 'drop'))) return;
    const index = freshestWorld(d, d.world + 1, NEXT_WORLDS, part);
    if (!(ahead.on && ahead.world === d.world && ahead.index === index)) {
      ahead.on = true;
      ahead.index = index;
      ahead.world = d.world;
      ahead.bar = barNow;
      ahead.kind = '';
      prepareWorld(d, index, null, input);
    }
    ahead.part = part;
  }

  /** Whether the world prepared ahead was prepared a bar ago or more, for the director's world on show. */
  const aheadReady = (d) => ahead.on && ahead.world === d.world && barNow > ahead.bar;

  function startWarp(kind, d, input, index) {
    const w = V.warp;
    const bs = barS(d);
    w.kind = kind;
    w.age = 0;
    w.k = lk(input);
    w.switched = false;
    w.seed = Math.floor(rng() * 1e6);
    if (kind === 'drift') {
      w.dur = Math.round(lerp(DRIFT_BARS[0], DRIFT_BARS[1], rng())) * bs * stretch(input);
      w.switchAt = DRIFT_SWITCH_S;
      startDrift(w.dur, input);
    } else if (kind === 'dip') { // 0.46.0 2.6 hook
      // the picture fades through black: a slower way in than the flash's, the same hold and fade out; black is no flash, so
      // at Calm it is just as deep and only slower
      w.switchAt = lerp(DIP_IN_S[0], DIP_IN_S[1], rng()) * stretch(input);
      w.dur = flashLength(w.switchAt);
      startHit('black', d, input, w.dur);
      V.hit.k = 1;
    } else {
      w.dur = lerp(WARP_S[kind][0], WARP_S[kind][1], rng()) * stretch(input);
      w.switchAt = w.dur * WARP_SWITCH[kind];
      if (kind === 'streaks') {
        // fast in, slow out: the rise takes the warp's own length, the pull eases back over about a bar
        w.switchAt = w.dur;
        w.dur += Math.min(bs, STREAKS_OUT_MAX_S) * stretch(input);
      } else if (kind === 'flash') {
        // white from just before the switch until just after it, then a quick fade
        w.switchAt = lerp(FLASH.inS[0], FLASH.inS[1], rng()) * stretch(input);
        w.dur = flashLength(w.switchAt);
        startHit('white', d, input, w.dur);
      }
    }
    owed = index;
    owedCover = kind === 'drift' ? 'drift' : 'warp';
    owedKind = null;
    input.events.push({ type: 'vj-warp', kind });
  }

  const idle = () => !V.journey.kind;

  /** A journey from `from` to `to` (world kinds; the move is `journeyBetween`'s) ending in world `index`, shown as
   * `kind` when the debug word forces one: the world changes in its middle. */
  function startJourney(index, from, to, kind, input, d) {
    const j = V.journey;
    const move = journeyBetween(from, to);
    j.kind = move.kind;
    j.from = from;
    j.to = to;
    j.age = 0;
    j.k = 0;
    j.dur = JOURNEYS[move.kind].dur * stretch(input);
    j.switched = false;
    j.reverse = move.reverse;
    run.reset();
    prepareWorld(d, index, kind, input);
    if (ahead.on && ahead.index !== index) ahead.on = false; // the host holds this world's now
    owed = index;
    owedCover = 'journey';
    owedKind = kind;
    input.events.push({ type: 'vj-journey', kind: move.kind, from, to });
  }

  function clearJourney() {
    const j = V.journey;
    j.kind = null;
    j.from = null;
    j.to = null;
    j.age = 0;
    j.dur = 0;
    j.k = 0;
    j.switched = false;
    j.reverse = false;
    run.reset();
  }

  /** The world change a warp owes, now (at its peak, or at once when the effect ends early), then the swing the
   * drop owes it (the change rebuilds the objects, the lens and the light: a swap shown before it is lost). */
  function performOwed(d, input) {
    if (owed === null) return;
    const index = owed;
    const kind = owedKind;
    owed = null;
    if (V.journey.kind) V.journey.switched = true;
    else V.warp.switched = true;
    if (d.fadeDir === 0) {
      scenes.changed(); // 0.46.0 2.6 hook
      const at = worldAt(d, index);
      expectSeed = at.seed;
      input.jump(index, owedCover, kind);
      ahead.on = false; // the world the host held ahead is the one on show now (or was let go at the jump)
      seeWorld(expectSeed, kind ?? at.kind);
      shownKind = forcedWorld ?? kind ?? at.kind; // 0.43.0 R.2b-fix hook: the swing's object swap suits the new world
    }
    swingNow(input);
  }

  /** The swing a drop owes: `swing.count` categories in the seeded order (a big drop's may take a rare item). */
  function swingNow(input) {
    const count = swing.count;
    if (count === 0) return;
    swing.count = 0;
    const order = rank('swing', SWAP_CATS);
    for (let i = 0; i < count; i++) swap(order[i], input, swing.big);
  }

  function endAll() {
    chain.length = 0;
    clearSlot(V.moment);
    momentDue = -1;
    clearSlot(V.hit);
    clearSlot(V.warp);
    V.warp.switchAt = 0;
    V.warp.switched = false;
    endDrift();
    clearJourney();
    V.hold = false;
  }

  function resetTrack(seedNow, kind) {
    rng = mulberry(hashStr(`vj:${seedNow}`));
    track.maxDrop = -1;
    track.drops = 0;
    dropHitOwed = false; // a new track holds no roll of the track before
    dropHitAt = -99;
    track.titled = false;
    scenes.reset(seedNow); // 0.46.0 2.6 hook (a new track's first world stays its own scene)
    sceneDropAt = -99; // 0.46.0 2.6 hook
    track.startedAt = clock;
    track.seed = seedNow;
    track.wants = null;
    for (const k of Object.keys(picks)) delete picks[k];
    nextSwapBar = 0;
    coverRng = mulberry(hashStr(`vj-cover:${seedNow}`)); // 0.44.0 1.5 hook
    centreRng = mulberry(hashStr(`vj-centre:${seedNow}`)); // 0.44.0 3.1 hook
    glitchRng = mulberry(hashStr(`vj-glitch:${seedNow}`));
    coverAt = Math.max(coverAt, clock + 30 - COVER_GAP_S); // 0.44.0 1.5 hook (the gap runs on across tracks)
    owed = null;
    swing.count = 0;
    if (ahead.on) releaseDue = true; // the host is told at the next step
    ahead.on = false;
    endAll();
    seeWorld(seedNow, kind);
  }

  /** The seed the director shows: a jump's own is the same track, any other is a new one. */
  function syncSeed(next, kind = 'ground') {
    if (next === own.seed) return;
    own.seed = next;
    if (next === expectSeed) {
      expectSeed = null;
      return;
    }
    resetTrack(next, kind);
  }

  /** The world on show, for the objects a swap may take. */
  let shownKind = 'ground'; // 0.43.0 R.2b-fix hook

  /** The swap of a category: a rare item (`RARE[cat]`) is accepted only on a big drop (`big`). */
  function swap(cat, input, big = false) {
    const item = choose(cat, CATEGORIES[cat], (x) => (big || !RARE[cat]?.includes(x)) && (cat !== 'object' || kindFitsWorld(x, shownKind))); // 0.43.0 R.2b-fix hook
    if (item === null) return;
    input.events.push({ type: 'vj-swap', cat, item });
    lastSwap[cat] = barNow;
  }

  /** The cover lens, offered to the lens layer (layers/cover-lens.js) as a lens swap: only with a cover in hand (`input.cover`),
   * at Full, outside a build, with nothing else big on, at most once every `COVER_GAP_S`, the effect the freshest of the
   * three, held two to four bars. Draws come from a stream of its own. */
  // 0.44.0 1.5 hook: offerCover, the whole function
  function offerCover(input, part, density) {
    if (input.cover !== true || input.level < 1 || clock - coverAt < COVER_GAP_S) return;
    if (part === 'build' || part === 'newtrack') return;
    if (V.moment.kind || V.warp.kind || V.journey.kind || V.drift.on) return;
    if (coverRng() >= (0.15 + 0.2 * density) * start.k) return; // 0.46.0 5.2 hook
    const ranked = rank('cover-lens', COVER_EFFECTS);
    const effect = own.memory.pick('cover-lens', ranked, wall);
    own.memory.see('cover-lens', effect, wall);
    coverAt = clock;
    input.events.push({ type: 'vj-cover-lens', effect, bars: 2 + Math.floor(coverRng() * 3) });
  }

  /** The centre piece's swap and warm-up (layers/centre.js `createCentreCue`): the kind the next section shows is announced
   * a bar ahead (`vj-centre-warm`), and a swap goes out (`vj-centre`) on a downbeat under a white flash, at its peak;
   * under a warp, a journey or another hit it goes out at once, and with no motion (silent, Still, a gap) or under forced
   * words at once with no flash. The flash spends no token. `input.centre` (the debug word's kind) silences the cue. */
  // 0.44.0 3.1 hook: centreStep, the whole function
  function centreStep(d, input, down, motion) {
    if (centreOwed.name !== null && (V.hit.kind !== 'white' || V.hit.age >= centreOwed.at)) {
      input.events.push({ type: 'vj-centre', name: centreOwed.name });
      centreOwed.name = null;
    }
    const c = centreCue.step(d.seed, d.sections ?? 0, shownKind, down, input.centre ?? null);
    if (c.warm !== undefined) input.events.push({ type: 'vj-centre-warm', name: c.warm });
    if (c.swap === undefined) return;
    if (!motion || own.force || V.hit.kind || V.warp.kind || V.journey.kind) {
      input.events.push({ type: 'vj-centre', name: c.swap });
      return;
    }
    startHit('white', d, input, 0, centreRng);
    centreHit = true; // 0.46.0 2.6 hook
    centreOwed.name = c.swap;
    centreOwed.at = 0.08 * V.hit.dur;
  }

  /** The least recently swapped category (the seeded order breaks ties). */
  function leastRecent() {
    const order = rank('swapcat', SWAP_CATS);
    let best = order[0];
    for (const cat of order) if ((lastSwap[cat] ?? -99) < (lastSwap[best] ?? -99)) best = cat;
    return best;
  }

  function maybeHit(d, input, at = 'section') {
    if (V.hit.kind || own.force?.hit || !surprise.can(TUNING.cost.hit, 'hit')) return;
    const kind = choose('hit', HITS, (item) => allowed(item, input, false, at));
    if (!kind) return;
    surprise.spend('hit', TUNING.cost.hit);
    startHit(kind, d, input);
  }

  /** The drop's one hit roll, made a bar before a pending drop lands. When it passes, the freshest kind a drop may show is
   * looked at (nothing is seen yet): a pre-drop kind starts now and is the drop's hit; otherwise the drop owes a hit, picked
   * fresh-first at the drop with no roll of its own. */
  function rollDropHit(d, input) {
    dropHitOwed = false;
    dropHitAt = clock;
    if (rng() >= TUNING.dropHit || V.hit.kind || own.force?.hit || !surprise.can(TUNING.cost.hit, 'hit')) return;
    const pool = rank('hit', HITS).filter((x) => !RARE.hit.includes(x) && allowed(x, input, false, 'pool'));
    if (!pool.length) return;
    const first = own.memory.pick('hit', pool, wall);
    if (HIT_SPEC[first]?.when === 'pre-drop') {
      own.memory.see('hit', first, wall);
      surprise.spend('hit', TUNING.cost.hit);
      startHit(first, d, input);
    } else {
      dropHitOwed = true;
    }
  }

  /** The drop's hit: the one its pre point owes, or (a drop with no pending phase before it) a roll of its own. */
  function dropHitNow(d, input) {
    const rolled = clock - dropHitAt <= PENDING_S + 1;
    const owed = dropHitOwed;
    dropHitOwed = false;
    dropHitAt = -99;
    if (rolled) {
      if (owed) maybeHit(d, input, 'drop');
      return;
    }
    if (rng() < TUNING.dropHit) maybeHit(d, input, 'drop');
  }

  /** `wins`: the change is on a drop's start or after a breakdown, or at the scene's last bar: a crazy moment running ends there. */
  function maybeWarp(d, input, wins = false) { // 0.46.0 2.6 hook: a scene change: it spends no token
    if (own.force?.warp || own.force?.journey || V.warp.kind || V.journey.kind || (V.moment.kind && (!wins || own.force?.moment))
      || d.fadeDir !== 0 || d.fade < 1) return false;
    // 0.46.0 2.6 hook: a world change waits for the world prepared a bar ago: nothing is built or compiled on the switch frame
    if (!aheadReady(d)) return false;
    const index = ahead.index;
    // a flight that has come far starts its depth over in the black of a world change; a drop is released by light
    if (input.far && (!V.hit.kind || centreHit) && !own.force?.hit && V.part !== 'drop' && d.pending !== 'drop') {
      surprise.spend('warp', 0);
      if (V.moment.kind) endMoment();
      startWarp('dip', d, input, index);
      return true;
    }
    const from = kindHere(d);
    const to = worldAt(d, index).kind;
    // 0.43.0 2.2a hook: a dive needs water under the ground's line (the ground's seed: here, else the next world's)
    const way = journeyBetween(from, to, wetLine(from === 'ground' ? d.seed : worldAt(d, index).seed)); // 0.43.0 2.2a hook
    // when the two worlds have a journey it is one candidate beside the warps, in the same pick: it takes its turn (its kind
    // names it both ways, so the memory holds a journey and its way back as one). Calm reaches the flip's world by a covered
    // change (a full turn of the picture is not a calm move) and the `vjfx` rung sheds the journeys with a frame stage
    const journey = way && !(input.level < 1 && way.kind === 'flip') // 0.43.0 2.6 hook
      && (input.afford.vjfx || !FRAME_JOURNEYS.includes(way.kind)) ? way.kind : null;
    const hitFree = !V.hit.kind || centreHit; // 0.46.0 2.6 hook
    const kind = choose('warp', journey ? [...WARPS, journey] : WARPS, (item) => item === journey || (allowed(item, input, false) && (input.afford.vjfx || !FRAME_WARPS.includes(item)) && ((item !== 'flash' && item !== 'dip') || (hitFree && !own.force?.hit)) && (item !== 'dip' || (V.part !== 'drop' && d.pending !== 'drop')))); // 0.46.0 2.6 hook (a drop is released by light, not by black)
    if (!kind) return false;
    surprise.spend('warp', 0); // 0.46.0 2.6 hook: a world change is the "something between" two crazy moments, and costs no token
    if (V.moment.kind) endMoment();
    if (kind === journey) startJourney(index, from, to, null, input, d);
    else startWarp(kind, d, input, index);
    return true;
  }

  function dropEntry(d, input, lift, motion) {
    const energy = d.groove.energy;
    if (!lift) track.drops++;
    const big = !lift && (energy >= 0.7 || (track.drops > 1 && energy > track.maxDrop));
    if (!lift) track.maxDrop = Math.max(track.maxDrop, energy);
    // 0.46.0 2.6 hook: a drop met while pending had its world change on the downbeat (sceneChange), not 3.5 s late; that change is this drop's.
    // A scene that was not yet past its least then, and is now, takes the drop here
    const taken = motion && !lift && clock - sceneDropAt <= PENDING_S + 1;
    const world = motion && !lift && (taken ? owed !== null : scenes.ready() && maybeWarp(d, input, true));
    swing.count = big ? 3 + Math.floor(rng() * 3) : 2;
    swing.big = big;
    // the world it changes to shows the swing: it waits for the switch (performOwed)
    if (!world) swingNow(input);
    if (motion && !world && !taken) dropHitNow(d, input); // 0.46.0 2.6 hook (a change taken on the downbeat brought its own hit)
    else dropHitOwed = false;
  }

  /** The kind a journey leads into `kind` from (the ground has none). */
  const parentOf = (kind) => MODULES[kind]?.journey?.from ?? null;
  const lineage = (kind) => {
    const up = [kind];
    for (let k = parentOf(kind); k !== null; k = parentOf(k)) up.push(k);
    return up;
  };

  /** The hops from the world `here` to the world `to`: up the journeys' chain to the world they share (the ground
   * at the farthest), then down it. Each hop is a pair `{ from, to }` of kinds that have a journey between them. */
  function routeTo(here, to) {
    const up = lineage(here);
    const down = lineage(to);
    const meet = up.find((k) => down.includes(k));
    const hops = [];
    for (let i = 0; up[i] !== meet; i++) hops.push({ from: up[i], to: up[i + 1] });
    for (let i = down.indexOf(meet); i > 0; i--) hops.push({ from: down[i], to: down[i - 1] });
    return hops;
  }

  /** The forced journey: the world that owns it is the next world's kind, whatever the set holds; from the world
   * that owns it the journey runs the other way, from any other world it chains through the worlds between
   * (ground, sky, space for `climb-further`), one journey after the other. */
  function forceJourney(kind, d, input) {
    const owner = Object.values(MODULES).find((m) => m.journey?.kind === kind);
    if (!owner) return;
    const here = kindHere(d);
    const hops = here === owner.name ? [{ from: owner.name, to: owner.journey.from }] : routeTo(here, owner.name);
    if (!hops.length) return;
    // the world it leads into is announced a bar before the journey starts, as a cut's is
    const first = hops[0].to;
    const index = d.world + 1;
    const announced = ahead.on && ahead.world === d.world && ahead.index === index && ahead.kind === first;
    if (!announced) {
      ahead.on = true;
      ahead.index = index;
      ahead.kind = first;
      ahead.world = d.world;
      ahead.bar = barNow;
      ahead.part = '';
      prepareWorld(d, index, first, input);
      return;
    }
    if (barNow <= ahead.bar) return;
    chain.length = 0;
    for (let i = 1; i < hops.length; i++) chain.push(hops[i]);
    startJourney(index, hops[0].from, hops[0].to, hops[0].to, input, d);
  }

  /** Whether a VJ word forces a part, a moment, a hit, a warp or a journey (the slow-start pace gives way to it). */
  function forcedWords() { // 0.46.0 5.2 hook
    const f = own.force;
    return Boolean(f && (f.part || f.moment || f.hit || f.warp || f.journey));
  }

  function forcedStep(d, input) {
    const f = own.force;
    const calmHeld = (kind) => input.level < 1 && JERKY.includes(kind);
    const free = () => !V.moment.kind && !V.warp.kind && !V.journey.kind && !V.drift.on;
    if (f.moment && free() && barNow >= forced.moment && !calmHeld(f.moment)) startMoment(f.moment, d, input);
    if (f.hit && !V.hit.kind && barNow >= forced.hit && !calmHeld(f.hit)) startHit(f.hit, d, input);
    if (f.warp && free() && !V.hit.kind && barNow >= forced.warp && d.fadeDir === 0
      && !(f.warp === 'drift' && !(input.afford.drift > 0))) {
      if (aheadReady(d)) startWarp(f.warp, d, input, ahead.index);
    }
    if (f.journey && free() && barNow >= forced.journey && d.fadeDir === 0) forceJourney(f.journey, d, input);
    if (f.title && !forced.title) {
      forced.title = true;
      input.events.push({ type: 'vj-title' });
    }
  }

  function ageEffects(sdt, d, input, down) {
    if (V.moment.kind) {
      V.moment.age += sdt;
      // a moment ends on a downbeat step (a bpm change moves the beat off its length: a bar later at most)
      const bs = barS(d);
      // (a rewind never runs past REWIND_MAX_S, whatever the tempo does)
      const late = V.moment.kind === 'rewind' ? Math.min(V.moment.dur + bs, REWIND_MAX_S) : V.moment.dur + bs;
      if ((V.moment.age >= V.moment.dur - 0.25 * bs && down) || V.moment.age >= late) {
        if (V.moment.kind === 'drift') endDrift();
        clearSlot(V.moment);
        momentDue = clock + momentGap(surprise.density);
        forced.moment = barNow + FORCE_WAIT_BARS;
      }
    }
    if (V.hit.kind) {
      V.hit.age += sdt;
      if (V.hit.age >= V.hit.dur) {
        clearSlot(V.hit);
        forced.hit = barNow + FORCE_WAIT_BARS;
      }
    }
    // a change waiting for its world to compile holds the effect that covers it (its cover stays at its peak)
    const held = input.holdBuild === true; // 0.44.0 1.4 hook
    if (V.warp.kind && !held) {
      V.warp.age += sdt;
      if (!V.warp.switched && V.warp.age >= V.warp.switchAt) performOwed(d, input);
      // a drift that snaps ends in the moments' downbeat window; one that eases ends at its length
      const snaps = V.warp.kind === 'drift' && V.drift.resolve === 'snap';
      const bs = barS(d);
      if (snaps ? (V.warp.age >= V.warp.dur - 0.25 * bs && down) || V.warp.age >= V.warp.dur + bs
        : V.warp.age >= V.warp.dur) {
        performOwed(d, input);
        if (V.warp.kind === 'drift') endDrift();
        clearSlot(V.warp);
        V.warp.switchAt = 0;
        V.warp.switched = false;
        forced.warp = barNow + FORCE_WAIT_BARS;
      }
    }
    if (V.journey.kind && !held) {
      const j = V.journey;
      runIn.from = j.from;
      runIn.to = j.to;
      runIn.t = clock;
      const r = run.step(sdt / stretch(input), runIn);
      j.age += sdt;
      j.k = r.k;
      if (!j.switched && r.k >= JOURNEY_SWITCH) performOwed(d, input);
      if (r.done) {
        performOwed(d, input);
        clearJourney();
        forced.journey = barNow + FORCE_WAIT_BARS;
        const next = chain.shift();
        if (next && d.fadeDir === 0) startJourney(d.world + 1, next.from, next.to, next.to, input, d);
        else chain.length = 0;
      }
    }
    if (V.drift.on) {
      V.drift.capture = V.drift.age === 0;
      V.drift.age += sdt;
    }
  }

  /** Whether this track gets a title: one draw from its seed, `TUNING.titleChance` of the tracks. */
  function wantsTitle() {
    track.wants ??= mulberry(hashStr(`vj-title:${track.seed}`))() < TUNING.titleChance;
    return track.wants;
  }

  /** Seconds from the end of a crazy moment to the next: `TUNING.momentGapS` and a seeded exponential extra of mean
   * `TUNING.momentMeanS`, shorter the denser the music (the mean over 0.5 + density), so about one a minute at
   * a normal density, fewer in a calm track, more in a loud one. */
  function momentGap(density) {
    return (TUNING.momentGapS - (Math.log(1 - momentRng() * 0.999) * TUNING.momentMeanS) / (0.5 + density)) / start.k; // 0.46.0 5.2 hook
  }

  /** The world change the scene clock says is due (vj/scenes.js), tried on a downbeat and on the step a scene bar starts. */
  function sceneChange(d, input, part) { // 0.46.0 2.6 hook
    const phrase = d.pending === 'drop' || scenes.entry;
    const due = scenes.due(part);
    const wins = phrase || scenes.last(part);
    if (due && part !== 'newtrack' && !own.force?.moment && (!V.moment.kind || wins) && (!V.hit.kind || centreHit) && !V.drift.on) {
      swing.count = 0;
      if (maybeWarp(d, input, wins) && phrase) sceneDropAt = clock;
    }
  }

  /** What a downbeat may bring: a swap, a crazy moment, the track's title (a track's first eligible
   * downbeat, when its draw says so). The swap's draw is made on every downbeat. */
  function downbeat(d, input, g, part, motion) {
    const density = surprise.density;
    const bs = barS(d);
    const swapRoll = rng();
    if ((part === 'groove' || (part === 'break' && g.partAge > 7.5 * bs)) && barNow >= nextSwapBar) {
      const scale = part === 'break' ? TUNING.breakSwapScale : 1;
      if (swapRoll < (TUNING.swapBase + TUNING.swapGain * density) * scale * start.k) { // 0.46.0 5.2 hook
        nextSwapBar = barNow + TUNING.swapGapBars[0]
          + Math.floor(rng() * (TUNING.swapGapBars[1] - TUNING.swapGapBars[0] + 1));
        swap(leastRecent(), input);
      }
    }
    if (!motion) return;
    // 0.44.0 5.1 hook: a bar before a drop the director has pending, a hit that builds into it may be picked (once a pending drop)
    if (d.pending === 'drop') {
      if (!preDropSeen && d.pendingFor >= PENDING_S - bs) {
        preDropSeen = true;
        rollDropHit(d, input);
      }
    } else {
      preDropSeen = false;
    }
    offerCover(input, part, density); // 0.44.0 1.5 hook
    if (momentDue < 0) momentDue = clock + momentGap(density);
    sceneChange(d, input, part); // 0.46.0 2.6 hook
    // never two crazy moments in a row: after a moment the next waits (`momentWaitS` at most) for a warp, a hit,
    // a journey or a drift to come between
    if (clock >= momentDue && (!surprise.lastWasMoment || clock >= momentDue + TUNING.momentWaitS)
      && part !== 'break' && !own.force?.moment && !V.moment.kind && !V.warp.kind && idle()
      && !V.drift.on && surprise.can(TUNING.cost.moment, 'moment')) {
      const kind = choose('moment', MOMENTS, (item) => allowed(item, input, true));
      if (kind) {
        surprise.spend('moment', TUNING.cost.moment);
        startMoment(kind, d, input);
        momentDue = 1e18;
      }
    }
    if (!track.titled && (part === 'break' || part === 'groove') && clock - track.startedAt > 30 && wantsTitle()) {
      track.titled = true;
      input.events.push({ type: 'vj-title' });
    }
  }

  return {
    V,
    get seed() { return own.seed; },
    get force() { return own.force; },
    get memory() { return own.memory; },
    get tokens() { return surprise.tokens; },
    get scenes() { return scenes; }, // 0.46.0 2.6 hook
    get start() { return start; }, // 0.46.0 5.2 hook (the slow-start pace and session, for checks)
    step(sdt, input) {
      const level = input?.level ?? 1;
      V.level = level;
      const d = input?.director;
      if (!d) return;
      const { events } = input;
      wall = input.wallMs ?? wall;
      clock += sdt;
      for (let i = 0; i < events.length; i++) {
        if (events[i].type === 'reseed' && !events[i].jump) {
          own.seed = NaN;
          expectSeed = null;
        }
      }
      shownKind = kindHere(d); // 0.43.0 R.2b-fix hook
      syncSeed(d.seed, shownKind);
      if (releaseDue) {
        releaseDue = false;
        input.events.push({ type: 'vj-prepare', kind: null, seed: 0 });
      }
      barNow = Math.floor(d.beat / 4);
      const down = bar !== null && barNow !== bar;
      bar = barNow;
      const gapped = sdt > GAP_S || (input.gapS ?? 0) > GAP_S;
      if (gapped || level === 0) {
        performOwed(d, input);
        endAll();
        forced.moment = barNow + FORCE_WAIT_BARS;
        forced.hit = forced.moment;
        forced.warp = forced.moment;
        forced.journey = forced.moment;
      }

      const quiet = d.still === true || (input.values?.loud ?? 0) < SILENT_LOUD;
      const motion = !quiet && level > 0 && !gapped;
      // 0.46.0 5.2 hook: the slow-start pace, read once a step (`input.slowStart` `{ on, word }`; absent = 1)
      start.step(sdt, motion, input.slowStart, level, forcedWords(), input.gapS ?? 0);
      sceneIn.active = motion; // 0.46.0 2.6 hook (no bar of a scene counts while quiet, paused, muted, gapped or at Still)
      sceneIn.section = d.section;
      sceneIn.pending = d.pending ?? null;
      sceneIn.leadBars = level < 1 ? ((CALM_STRETCH - 1) * SWITCH_S) / barS(d) : 0;
      scenes.step(sdt, events, d.beat, sceneIn);
      surpriseIn.values = input.values;
      surpriseIn.groove = d.groove;
      surpriseIn.level = level;
      surprise.step(sdt, surpriseIn);
      grammarIn.director = d;
      grammarIn.values = input.values;
      grammarIn.events = events;
      const g = grammar.step(sdt, grammarIn);
      const part = own.force?.part ?? g.part;
      V.part = part;
      V.tension = g.tension;
      V.partAge = g.partAge;
      const drainTo = part === 'build' ? 0.25 * g.tension : 0;
      V.drain += (drainTo - V.drain) * (1 - Math.exp(-sdt * 1.5));
      if (part !== partPrev) {
        partPrev = part;
        events.push({ type: 'vj-part', part });
        if (part === 'break' && V.moment.kind && !own.force?.moment) endMoment(); // 0.46.0 2.6 hook (a breakdown strips to the scene)
        if (part === 'drop' && !own.force?.part && !quiet) dropEntry(d, input, g.lift, motion);
      }

      // a new track's fade: the black takes the freshest of its first worlds
      if (d.trackFade && !trackFadePrev) input.jump(freshestWorld(d, 0, FIRST_WORLDS, 'newtrack'), 'fade');
      trackFadePrev = d.trackFade === true;

      const count = events.length;
      if (motion) {
        let accent = 0;
        for (let i = 0; i < count; i++) {
          const e = events[i];
          if (e.type === 'section' && e.section !== 'drop'
            && rng() < TUNING.sectionHit * (0.4 + 0.6 * surprise.density)) maybeHit(d, input);
          if (accent === 0 && (part === 'build' || part === 'drop')) {
            if (e.type === 'peak') accent = clamp(d.peak || 1);
            else if (e.type === 'kick' && e.amp >= ACCENT_KICK) accent = e.amp;
          }
        }
        if (accent > 0) events.push({ type: 'vj-accent', amp: accent });
      }

      if (down) {
        if (level > 0 && !gapped && (motion || own.force)) planAhead(d, input);
        if (!quiet) downbeat(d, input, g, part, motion);
        if (own.force && level > 0 && !gapped) forcedStep(d, input);
      } else if (scenes.barStarted && motion && d.beat % 4 < 0.5) {
        // 0.46.0 2.6 hook: the scene bar's beat event came after the bar line (`scenes.js` `barOf`, one grid with this `down`); one
        // that came before it is met by the downbeat a step later
        sceneChange(d, input, part);
      }
      ageEffects(sdt, d, input, down);
      centreStep(d, input, down, motion); // 0.44.0 3.1 hook
      V.tokens = surprise.tokens;
    },
    reseed(next, kind = 'ground') {
      syncSeed(next, forcedWorld ?? kind);
    },
    reset() {
      neutral(V);
      bind();
      endAll();
      owedKind = null;
      swing.count = 0;
      surprise.reset();
      momentRng = mulberry(hashStr(`vj-moment:${own.seed}`));
      glitchRng = mulberry(hashStr(`vj-glitch:${own.seed}`));
      momentDue = -1;
      scenes.reset(own.seed); // 0.46.0 2.6 hook
      owed = null;
      bar = null;
      partPrev = null;
      centreCue.reset(); // 0.44.0 3.1 hook
      centreOwed.name = null; // 0.44.0 3.1 hook
    },
  };
}
