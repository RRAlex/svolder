/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The live VJ: picks the crazy moments, the full-page hits, the warps, the motion image drift, the
// swaps of content and the big swings from the song grammar (vj/grammar.js), the surprise budget
// (vj/surprise.js) and the memory (vj/memory.js), and writes them into `V` (vj/state.js). Stepped by the
// feed right after the director. Pure: no DOM, no timers, no randomness but the seeded kind; the wall
// clock arrives as `wallMs` and goes to the memory only.
//
//   createVj({ seed, force, memory, world, search })   `V`, `step(sdt, input)`, `reseed(seed)`, `reset()`; `world` the
//                                       kind the debug word `world:<kind>` shows for every seed (null: the set's); `search` how much of
//                                       the search for the next world a bar does (Infinity: all of it on the downbeat, for the checks)
//   kindsOf(seed)                       the world kinds a seed makes (scene-pick.js)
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
// show when the debug word forces one). `input.cover` is true while a drawable cover is in hand:
// the cover lens is offered (a `vj-cover-lens` event `{ effect, bars }`) only then. `input.wayOut` says that the pass of the flight into the
// tunnel or out of it stands ready, `input.outside` that the world it leads to is compiled too. `input.busy` and `input.zoomReady` are
// the endless zoom's: another big effect runs in this visit, the zoom's pass is compiled (absent: neither holds it up). `input.slowStart` (
// `{ on, word }`, vj/slowstart.js) scales only the VJ's own cadence: the moments' gap, the swap chance, the cover offers.
// `input.rhythm` (vj/rhythm.js's `out` of the step before, or null): while the overlays play a passage, and in the
// clean bars after it, the VJ rests as in a breakdown, and a drop's sequence keeps only its opening hit and its middle one.
//
// `input.score` (proto/score.js, the song as the drawn places play it, or none) tells when a drop falls: `V.room` (vj/drop-room.js) then
// keeps the picture clear for the scene's own move. What lies over it goes on the drop's first beat, the drop's sequence begins on its
// fifth with one thing at a time, and a change of scene that is due waits for a phrase from its seventeenth on.
//
// `input.song` (vj/song.js's result, or none) tells when a part of the song is back. Every world is picked as `S` and
// `N` pick theirs (scene-pick.js); only where `TUNING.backPerPart` allows it (0: never) does the next world change bring
// back the scene the part was first heard in (a `vj-back` event), and never the kind of the scene on show.
//
// What it spends, and when (the numbers are `TUNING`'s, vj/surprise.js):
//   a drop       a world change (one pick among the warps, the drift, and the two worlds' journey when they have one) when a
//                token allows, to the world picked ahead (scene-pick.js: another kind of scene, land, sky and colours than
//                the ones shown, kinds weighted by the music, worlds/index.js `kindWeights`), a swing of 2 categories (3 to
//                5 on a big drop: energy 0.7 and over, or louder than the track's earlier drops) and
//                maybe a hit; a lift is a small drop (a swing of 2). When the drop changes the world, its swing
//                waits for the new world (the change rebuilds the objects, the lens and the light) and is
//                picked and shown at the switch
//   a section    maybe a hit
//   a groove     one swap at a time on a downbeat, the chance scaled by the music's density (a break:
//                less)
//   a groove     a world change (the same one pick) once the scene clock says it is due (vj/scenes.js: a world stays 12 to 24 bars, 8
//                or more before a drop, and changes on a phrase boundary); a scene change spends no token
//   a downbeat   once the next crazy moment is due (a seeded wait, about a minute on average, `momentGap`): a moment
//   a track       `titleChance` of the tracks (one draw from the seed) get one `vj-title`, on the first
//                 downbeat in a break or groove 30 s in; never at Still
//   a new track  while its fade is out, a jump to a world of its set picked the same way
//   a downbeat   the world the next change goes to is asked for (once a visit; again only when a build begins with
//                time to make another): the search runs on over the steps of the bar, a counted share of it in each (`SEARCH`), and is
//                over by the next downbeat. Then it is announced: `vj-prepare { kind, seed }` (`kind` null: let it go),
//                a journey announces its world at its start, a cut (warp or drift) waits until its world was announced a bar before
// A hit lasts its `HIT_SPEC` length in beats (tsl/hits.js; a plug that is picked begins on the bar's last beat and ends on the downbeat), the `inverse` and `blackout`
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
import { kindFitsWorld } from '../layers/objects-plan.js';
import { COVER_EFFECTS, COVER_GAP_S } from '../layers/cover-effects.js';
import { createCentreCue } from '../layers/centre.js';
import { createLean, heardOf as places } from '../by-ear.js';
import {
  HEAVY, HITS, JERKY, MOMENTS, RARE, WARPS, createV, neutral,
} from './state.js';
import { WINDOWS } from '../tsl/windows.js';
import { INK, beatOf, createInkTurn, inkFits } from '../layers/ink-plan.js';
import {
  FLASH, FREEZE, HIT_SPEC, flashLength, plugLead,
} from '../tsl/hits.js';
import {
  createSurprise, hotOf, planDrop, TUNING,
} from './surprise.js';
import { TUNING as CADENCE } from './cadence.js';
import { createScenes, SCENE } from './scenes.js';
import { PICK, kindsOf, landOf, pickScene, searchScene } from '../scene-pick.js';
import {
  PLAIN, ZOOM, beginZoom, leaveZoom, restZoom, stepZoom, throwNow, throwSoon, zoomSuits,
} from './zoom.js';

import { clamp, lerp } from '../num.js';
import { hashStr, mulberry, shuffle } from '../rng.js';
import { hostOfWorld } from '../proto/places.js';
import { createTurns } from './turns.js';
import { createOneColour } from './one-colour.js';
import { MODULES, journeyBetween, kindWeights } from '../worlds/index.js';
import { COVERS, JOURNEYS, createJourney } from './journey.js';
import { OUT, goneAt, lengthOf, mannerOf, startOut, stepOut } from './way-out.js';
import { wetLine } from '../layers/land.js';
import { createStart } from './slowstart.js';
import { DROP, PASSES, createDropRoom, within } from './drop-room.js';

/** The director's pending-drop warning, seconds (director.js `SECTION.PENDING_S`: a case holds the two equal). */
export const PENDING_S = 3.5;

export { TUNING, kindsOf };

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
export const DIP_IN_S = [0.6, 0.9];
/** The streaks' pull lets go over about a bar after the switch (the bar, seconds, at most this long). */
const STREAKS_OUT_MAX_S = 3.5;
/** A shatter's least length: the cracks' beat, the shards' fall and the last fade. */
const SHATTER_MIN_S = 3.4;
/** The warps with a frame stage of their own: the `vjfx` rung sheds them (a flash or a drift is left). */
export const FRAME_WARPS = Object.freeze(['streaks', 'portal', 'fold', 'windows', 'zoom', 'ink']);
/** The warps a world change picks among: all but the endless zoom, which begins in the build before it, and the ink, which has a draw
 * of its own (layers/ink-plan.js `INK.share`). */
const CHANGE_WARPS = Object.freeze(WARPS.filter((w) => w !== 'zoom' && w !== 'ink'));
/** The journeys with a frame stage of their own, which the `vjfx` rung sheds as it does the frame warps. */
export const FRAME_JOURNEYS = Object.freeze(['dissolve']);
/** A crazy moment's length (seconds, ending on a downbeat) and a drift's (bars). */
const MOMENT_S = [2, 8];
/** The longest a crazy moment or a transition's way to its switch lasts at Full, seconds (a moment's 8 s; a journey's half is 4):
 * what Calm's stretch adds to it comes off the scene's most, so a change held up by one still starts by the scene's most. */
const SWITCH_S = MOMENT_S[1];
/** A rewind's longest length, seconds, after Calm's stretch. */
const REWIND_MAX_S = 4;
const DRIFT_BARS = [1, 4];
/** The bars a forced word waits after its effect ended. */
const FORCE_WAIT_BARS = 2;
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
/** The hits a drop opens on, the moments its sequence leaves out, and what it ends on. */
const DROP_OPENERS = Object.freeze(['blinders', 'crash', 'white', 'ring-burst', 'camflash', 'strobe']);
/** What it opens on when the drop had room first: light and slats that leave the scene readable, and the camera's punch. */
const DROP_RETURNS = Object.freeze(['sweep', 'ring-burst', 'blinders', 'tear', 'crash']);
const DROP_NO_MOMENTS = Object.freeze(['blackout', 'inverse']); // (the dark, and a bar of the negative: a drop shows its own colours)
/** The most an inverting hit of a drop or an accent lasts, beats: a longer flip of a dark scene is a white screen. */
const FLIP_BEATS = 0.5;
const DROP_ENDS = Object.freeze(['rise', 'bullet', 'sweep']);
/** The soft hits a breakdown's one accent may be. */
const BREAK_ACCENTS = Object.freeze(['sweep', 'ring-burst', 'negative']);
/** Calm stretches a duration by this. */
const CALM_STRETCH = 1.5;

const NONE_LEFT_OUT = Object.freeze([]);

/** How much of the search for the next world is done over a bar (scene-pick.js counts it, in heights of a land read): the longest there is is over before the bar is,
 * whatever the tempo and however many steps the bar has, so a world asked for on a bar line is there on the next. At 128 beats a minute and 60 steps a second a step
 * does 133 of it. And the longest step it is counted for, seconds. */
export const SEARCH = Object.freeze({ perBar: 15000, stepS: 0.1 });

function clearSlot(s) {
  s.kind = null;
  s.age = 0;
  s.dur = 0;
  s.k = 0;
}

export function createVj({
  seed = 0, force = null, memory = createMemory(), world = null, search = SEARCH.perBar,
} = {}) {
  const V = createV();
  const room = createDropRoom();
  V.room = room;
  const grammar = createGrammar({ seed });
  const surprise = createSurprise({ seed });
  const own = { seed, force, memory };
  let rng = mulberry(hashStr(`vj:${seed}`));
  let wall = 0;
  let clock = 0;
  const start = createStart(); // the slow-start pace: `start.k`, 1 unless `input.slowStart` is on
  let bar = null;
  let barNow = 0;
  let partPrev = null;
  let expectSeed = null;
  let trackFadePrev = false;
  let owed = null;
  let thrown = false; // a drop fell while the flight was on its way into the tunnel or out of it
  let rest = 0; // what was left of the flight's move when its worlds changed places
  // the world the next cut or journey goes to, chosen on a downbeat and prepared then: a cut waits a bar for it
  let releaseDue = false;
  const ahead = {
    on: false, index: 0, kind: '', seed: 0, world: -1, part: '', bar: 0, back: null,
  };
  // the look ahead that is under way (`lookAhead`, a generator), or null, and the world on show it is for
  let looking = null;
  let lookingFrom = -1;
  // the scenes shown, newest first (`{ kind, seed }`, the one on show first): what the next pick stays away from
  const shown = [];
  // the song's parts of this track: the scene each was first heard in, and how often it brought it back
  const homes = new Map();
  // the part that is back and waits for a world change (its number), or null
  let backDue = null;
  // the furthest world of the track's set shown: a pick goes on from there, also after a scene was brought back
  let furthest = 0;
  // a forced journey's hops still to run (filled at its pick, emptied in place)
  const chain = [];
  let owedCover = 'warp';
  let owedKind = null;
  // the swing a drop owes the world it changes to: its count of categories and whether it is big (0: none)
  const swing = { count: 0, big: false };
  const run = createJourney();
  // the journey runner's input, rewritten in place each step
  const runIn = { from: null, to: null, t: 0 };
  const outIn = { bpm: 120, beat: false, soft: false, fell: false, held: false }; // what the flight out is told each step
  // the inputs of the budget and the grammar, rewritten in place each step
  const surpriseIn = { values: null, groove: null, level: 1 };
  const grammarIn = { director: null, values: null, events: null };
  let nextSwapBar = 0;
  // the drop's sequence running (null: none): its plan, the bar it began on, the next step, the kinds it showed
  let seq = null;
  let dropRng = mulberry(hashStr(`vj-drop:${seed}`));
  let accentAt = -1;
  let lastAccent = '';
  let calmFrom = -1;
  // the drop (the room's number of it) that the picture was cleared for, and the one whose sequence has begun
  let clearedFor = 0;
  let playedFor = 0;
  let hitDue = false; // a drop at Calm has its one hit on a bar line after its first beats
  let centreLate = null; // the centre piece a section wants in a drop's first beats: it comes after them
  // the one hit roll of a drop is made when its pending drop is a bar from landing (`dropHitOwed`: the
  // roll passed and the drop picks its hit; `dropHitAt`: the clock of the roll, a roll older than the pending warning
  // (+ 1 s) is not the drop's)
  let preDropSeen = false;
  let dropHitOwed = false;
  let dropHitAt = -99;
  // the cover lens's offers (a stream of their own, so no other pick moves) and the time of the last one
  let coverRng = mulberry(hashStr(`vj-cover:${seed}`));
  let coverAt = 30 - COVER_GAP_S;
  // the pulled plug that is owed: picked on a downbeat, it begins on the last beat of that bar; the beat it ends with, its seed, and whether a drop's sequence asked for it
  const plug = { owed: false, to: 0, seed: 0, seq: false };
  const centreCue = createCentreCue();
  const centreOwed = { name: null, at: 0 };
  let sceneDropAt = -99; // when a world change started on a section's start the director had pending
  let stagedWas = false;
  let centreHit = false; // the hit on show is the centre swap's own white flash, a drop's or an accent: a world change does not wait for it
  let centreRng = mulberry(hashStr(`vj-centre:${seed}`)); // the swap's flash draws here, so no other pick moves
  let momentDue = -1;
  let glitchRng = mulberry(hashStr(`vj-glitch:${seed}`)); // the tear's offers: a stream of its own
  let momentRng = mulberry(hashStr(`vj-moment:${seed}`));
  const scenes = createScenes({ seed });
  // the endless zoom (vj/zoom.js): its own stream, whether this build falls, the world it falls to, the bar it
  // began on and how long the music has been silent in it
  let zoomRng = mulberry(hashStr(`vj-zoom:${seed}`));
  const fall = {
    wants: false, index: -1, bar: 0, quietS: 0, drop: false,
  };
  const zoomIn = {
    bpm: 120, beat: 0, tension: 0, kick: 0, hush: false,
  };
  restZoom(V.zoom);
  const sceneIn = { active: true, section: null, pending: null, leadBars: 0 };
  const track = {
    maxDrop: -1, drops: 0, titled: false, startedAt: 0, seed, wants: null,
  };
  const picks = {};
  const lastSwap = {};
  const forced = {
    moment: 0, hit: 0, warp: 0, journey: 0, title: false,
  };
  const lean = createLean();
  const one = createOneColour();
  const oneIn = {
    part: null, bpm: 0, playing: false, calm: false,
  };
  let score = null; // the song as it is heard (`input.score`)
  const bind = () => {
    V.fresh = (cat, ranked, fit = null) => own.memory.pick(cat, ranked, wall, fit);
    V.heard = () => places(score, own.seed);
    V.leans = () => lean.side;
    V.seen = (cat, item) => own.memory.see(cat, item, wall);
  };
  bind();

  const barS = (d) => 240 / Math.max(d.bpm || 120, 30);
  const spb = (d) => barS(d) / 4;

  /** `list` in this pick's seeded order (a new order each pick of the category). */
  function rank(cat, list) {
    const n = (picks[cat] = (picks[cat] ?? 0) + 1);
    return shuffle(list.slice(), mulberry(hashStr(`vj:${own.seed}:${cat}:${n}`)));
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
    if (PULLED.includes(item) || !room.may(item)) return false;
    if (V.turn && (item === 'roll' || item === 'crash')) return false; // the camera is busy
    if (input.level < 1 && JERKY.includes(item)) return false;
    if (item === 'tear' && glitchRng() >= CADENCE.tearChance) return false; // a glitch hit comes rarely
    // where a hit may be picked (`HIT_SPEC[kind].when`: any, drop, pre-drop; `at`: drop, section, pre)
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
    room.took(kind);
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
  function endMoment() {
    if (V.moment.kind === 'drift') endDrift();
    clearSlot(V.moment);
    momentDue = clock + momentGap(surprise.density);
  }

  /** Whether the pattern has the picture (../tsl/pattern.js): no light falls beside its steps. */
  const bare = (input) => input.score?.leads === true;
  /** Whether the visit is another's for now: the cover's landscape is up, or the pattern has the picture. */
  const held = (input) => input.staged === true || bare(input);

  function startHit(kind, d, input, dur = 0, draw = rng) { // draw: the stream the seed comes from
    const h = V.hit;
    room.took(kind);
    if (kind === 'plug') {
      const to = (Math.floor(d.beat / 4) + 1) * 4;
      Object.assign(plug, { owed: true, to: (to - d.beat) * spb(d) > plugLead(spb(d)) ? to : to + 4, seed: Math.floor(draw() * 1e6), seq: false });
      return;
    }
    centreHit = false;
    h.kind = kind;
    h.age = 0;
    h.k = lk(input);
    h.seed = Math.floor(draw() * 1e6);
    h.hold = kind === 'camflash' && input.afford.vjfx === true && input.level >= 1; // the camera flash holds its frame only where the budget affords it
    if (dur > 0) {
      h.dur = dur;
    } else {
      // the kind's spec length in beats (a freeze burst: at least the span its pattern fits)
      const own = HIT_SPEC[kind].beats * (60 / Math.max(d.bpm || 120, 30)) * stretch(input);
      h.dur = kind === 'freeze' ? Math.max(FREEZE.spanMinS, own) : own;
    }
    input.events.push({ type: 'vj-hit', kind });
  }

  /** Begins the plug that is owed as far before the downbeat as it is long (tsl/hits.js `plugLead`), so that the picture is back with it. It is let go where
   * something else has the picture by then, where nothing `moves` and where the beat count jumped. */
  function pullPlug(d, input, moves) {
    const left = (plug.to - d.beat) * spb(d);
    if (moves && left > plugLead(spb(d)) && plug.to - d.beat <= 8) return;
    plug.owed = false;
    if (!moves || !(left > 0 && left <= plugLead(spb(d))) || bare(input) || V.hit.kind || V.warp.kind || V.journey.kind || V.zoom.stage !== null || (room.alone && V.moment.kind)) return;
    Object.assign(V.hit, { kind: 'plug', age: 0, dur: left, k: lk(input), seed: plug.seed, hold: false });
    centreHit = true; // (it yields to a world change)
    input.events.push({ type: 'vj-hit', kind: 'plug', ...(plug.seq ? { seq: true } : {}) });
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

  /** What is asked of scene-pick.js for the world of the director's set to show after index `from`: another kind, land, sky and
   * colours than the ones shown, the kinds weighted by the music for `part`, none of the kinds `without`. The same `text`,
   * memory and music give the same world. */
  function nextWorld(d, from, part, text, without = NONE_LEFT_OUT) {
    return {
      worldAt: (i) => worldAt(d, i),
      from,
      shown: shown.length ? shown : [{ kind: kindHere(d), seed: d.seed }],
      memory: own.memory,
      section: part,
      text: `live:${text}`,
      weigh: kindWeights(part, d.groove?.energy ?? 0.3),
      fixed: forcedWorld,
      without,
      places: d.places ?? NONE_LEFT_OUT,
      unready: d.unready ?? NONE_LEFT_OUT,
    };
  }

  function seeWorld(seedNow, kind = 'ground') {
    const kinds = { ...kindsOf(seedNow), land: landOf({ kind, seed: seedNow }) };
    for (const cat of Object.keys(kinds)) own.memory.see(`world:${cat}`, kinds[cat], wall);
    own.memory.see('world:kind', kind, wall);
    if (shown[0]?.seed !== seedNow) {
      shown.unshift({ kind, seed: seedNow });
      shown.length = Math.min(shown.length, PICK.landsApart);
    }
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

  /** Has the host prepare the world `index` ahead, unless it has: the song's part that brings it back is `back`, or null; it was asked for in the bar `asked`. */
  function readyAhead(d, index, back, input, asked) {
    if (ahead.on && ahead.world === d.world && ahead.index === index) return;
    ahead.on = true;
    ahead.index = index;
    ahead.world = d.world;
    ahead.bar = asked;
    ahead.kind = '';
    ahead.back = back;
    prepareWorld(d, index, back && forcedWorld === null ? back.kind : null, input);
  }

  /** The song's parts, each step: the scene a part was first heard in, and a part that is back with another
   * scene on show (it brings its own back at the next world change, `planAhead`). */
  function songStep(d, song) {
    const part = song?.section ?? null;
    if (part === null || d.fadeDir !== 0 || d.fade < 1 || owed !== null) return;
    const home = homes.get(part);
    if (!home) {
      if (song.times === 1) homes.set(part, { index: d.world, seed: d.seed, kind: shownKind, backs: 0 });
    } else if (song.returned && home.backs < TUNING.backPerPart && home.seed !== d.seed) {
      backDue = part;
    }
    if (backDue !== null && part !== backDue) backDue = null;
  }

  /** The home of the part that is back, while its index still makes its scene (a new set of worlds does not) and the scene
   * on show is of another kind. */
  function backHome(d) {
    const home = backDue === null ? null : homes.get(backDue);
    return home && hostOfWorld(home.kind) !== hostOfWorld(kindHere(d)) && worldAt(d, home.index).seed === home.seed ? home : null;
  }

  /** On a downbeat: choose the world the next cut or journey goes to and have the host prepare it. The pick of a
   * visit stands, so the world made ahead is the one shown and a drop finds it ready; it is made again only when a
   * build begins (its kinds then lean to the drop) or a part of the song is back, and never under a drop that is
   * about to land. A generator, as the search is (`lookAhead`): `at.input` is the step's it goes on in. */
  function* planAhead(d, at) {
    if (V.zoom.stage !== null || (V.zoom.coming && ahead.on && ahead.world === d.world)) return; // a fall keeps its world
    if (owed !== null || own.force?.journey) return; // a change (or a forced journey's announce) owns the world the host holds
    if (d.fadeDir !== 0 || d.fade < 1) {
      clearAhead(at.input, true);
      return;
    }
    const part = V.part === 'build' ? 'drop' : V.part;
    const back = backHome(d);
    if (ahead.on && ahead.world === d.world) {
      const turns = V.part === 'build' && ahead.part !== 'drop';
      // (a part that is over takes its scene's pick with it)
      const over = ahead.back !== null && back !== ahead.back;
      if (d.pending === 'drop' || !(turns || over || (back !== null && ahead.back !== back))) return;
    }
    furthest = Math.max(furthest, d.world);
    const index = back ? back.index : yield* searchScene(nextWorld(d, furthest, part, `${own.seed}:${d.world}`));
    readyAhead(d, index, back, at.input, at.bar);
    ahead.part = part;
    ahead.back = back;
  }

  /** Whether the world prepared ahead was prepared a bar ago or more, for the director's world on show. */
  const aheadReady = (d) => ahead.on && ahead.world === d.world && barNow > ahead.bar;
  /** The same for a change that is about to go there: a look ahead that may put another world in its place is ended first. */
  function goesAhead(d, input) {
    if (looking !== null && aheadReady(d)) lookOn(input, Infinity);
    return aheadReady(d);
  }

  /** What a downbeat decides about the next change: its world, the fall through the zoom, the ink. The search for a world takes too long for one step, so this is a
   * generator that rests between small parts of it (`lookOn`), and what is decided is what it would be if it were all done on the downbeat. */
  function* lookAhead(d, at) {
    const falls = at.motion && zoomMay(d, at.input);
    if (at.plans) yield* planAhead(d, at);
    if (at.motion) yield* zoomAhead(d, at, falls);
    planInk(d, at.input, at.motion);
  }
  /** The look's own: the step's input it goes on in, and the bar, the motion and whether a world may be planned as they were on its downbeat. */
  const lookAt = { input: null, bar: 0, motion: false, plans: false };
  function lookFrom(d, input, motion, plans) {
    lookAt.bar = barNow;
    lookAt.motion = motion;
    lookAt.plans = plans;
    lookingFrom = d.world;
    looking = lookAhead(d, lookAt);
    lookAt.input = input;
  }
  /** Goes on with the look ahead for `work` of its search. */
  function lookOn(input, work) {
    lookAt.input = input;
    for (let left = work; looking !== null && left > 0;) {
      const { done, value } = looking.next();
      if (done) looking = null;
      else left -= value;
    }
  }
  /** Whether what a look ahead was for is over: another scene, or a change of its own. */
  const lookedPast = (d) => d.world !== lookingFrom || d.fadeDir !== 0 || d.fade < 1 || owed !== null || V.zoom.stage !== null;

  const shows = createTurns(); // one big show a scene

  // the ink (layers/ink-plan.js). `input.ink` is its layer's `{ ready, busy, lost }`; without layers it counts as ready
  const inkTurn = createInkTurn({ seed });
  const inkForced = () => own.force?.warp === 'ink';
  /** On a downbeat, after `planAhead`: whether the scene on show is to be left through ink (`V.ink`: its layer then makes it ready). */
  function planInk(d, input, motion) {
    const drawn = inkTurn.want(d.world);
    if (inkForced()) {
      V.ink = ahead.on; // a forced word skips what the budget affords
      return;
    }
    V.ink = drawn && motion && shows.free.ink && !V.zoom.coming && V.zoom.stage === null && !own.force?.warp && !own.force?.journey && input.level >= 1 && input.afford.vjfx && scenes.bars >= INK.readyBars
      && ahead.on && ahead.world === d.world && inkFits(worldAt(d, ahead.index).kind, worldAt(d, ahead.index).seed);
  }
  /** Whether the ink may start now: planned, made ready, and no other big effect in the scene. */
  const inkOn = (input) => V.ink && (inkForced() || input.afford.vjfx) && (!input.ink || (input.ink.ready && !input.ink.lost && (inkForced() || !input.ink.busy)));
  /** An ink that has not opened is about to be cleared: the turn it holds goes back. */
  function putOffInk() {
    if (V.warp.kind !== 'ink' || V.warp.switched) return;
    inkTurn.back();
    shows.back('ink');
  }
  /** The music stopped or the picture changed its shape before the hearts opened: the ink is let go of, the world stays. */
  function dropInk(input) {
    putOffInk();
    owed = null;
    clearSlot(V.warp);
    V.warp.switchAt = 0;
    V.warp.switched = false;
    forced.warp = barNow + FORCE_WAIT_BARS;
    swingNow(input);
  }

  // the flight out of a passage (vj/way-out.js) is the usual way to leave it. What the music has been like for the last
  // seconds says how the wall goes; the last two manners do not come again at once
  const heard = { bass: 0.7, high: 0.8, mid: 0.7, loud: 0.5, width: 0.15, flux: 0.2, kick: 0.1, snare: 0.1, hat: 0.02, energy: 0.8 };
  const heardOf = Object.keys(heard);
  const manners = [];
  function hearAll(dt, d, values) {
    const { groove = {} } = d;
    const k = 1 - Math.exp(-dt / 5);
    for (const key of heardOf) {
      const now = key in groove ? groove[key] : values?.[key];
      if (Number.isFinite(now)) heard[key] += (now - heard[key]) * k;
    }
  }
  /** Whether a change goes through black now: a flight that has come far starts its depth over in it; a drop is released by light. */
  const homeward = (d, input) => input.far && (!V.hit.kind || centreHit) && !own.force?.hit && V.part !== 'drop' && d.pending !== 'drop';
  /** Whether the music asks for another way out than the flight: a drop that is falling now is released by light, a quiet breakdown is left softly. */
  const otherWay = (d, input) => d.pending === 'drop' || (V.part === 'break' && (input.values?.loud ?? 0) < OUT.hush);
  /** The bars a flight out of the passage on show, into the world made ahead, takes to the change if it begins now; null where the change comes another way. */
  function flightOut(d, input) {
    if (!ahead.on || ahead.world !== d.world || !input.afford.vjfx || own.force?.hit || inkOn(input) || otherWay(d, input) || homeward(d, input)) return null;
    const to = (forcedWorld === null ? ahead.back?.kind : null) ?? worldAt(d, ahead.index).kind;
    const way = journeyBetween(kindHere(d), to);
    if (way?.kind !== 'approach' || !way.reverse || !inTime(way.kind, d, input)) return null;
    return Math.round((lengthOf(d.bpm, stretch(input), 0, mannerOf(heard, manners).seconds) * JOURNEY_SWITCH) / barS(d));
  }

  /** Whether the journey under way is the one into the tunnel or out of it (vj/way-out.js). */
  const breaking = () => V.journey.kind === 'approach';

  /** A drop has fallen: what lies over the picture is gone on its first beat. A change of scene under way that has not changed it yet is put
   * off (the scene clock still owes it), one that has goes on with no cover. The fall through the zoom has its own way out (`zoomStep`), and
   * the flight into the tunnel or out of it is thrown open. */
  function makeRoom(input) {
    const f = own.force;
    seq = null;
    if (!f?.hit) plug.owed = false;
    accentAt = -1;
    if (V.moment.kind && !f?.moment) endMoment();
    if (V.hit.kind && !f?.hit && PASSES[V.hit.kind] !== 'light') clearSlot(V.hit);
    if (breaking() && V.journey.clear && (V.journey.switched || (input.outside === true && V.journey.k >= OUT.open))) {
      thrown = true; // (the tunnel flies open on the drop: `ageEffects`)
      return;
    }
    if (f?.warp || f?.journey) return;
    if (V.warp.kind === 'zoom') {
      if (V.zoom.stage !== 'fall' && V.zoom.stage !== 'throw') endZoom();
      return;
    }
    if (!V.warp.kind && !V.journey.kind) return;
    owed = null;
    if (V.drift.on) endDrift();
    putOffInk();
    clearSlot(V.warp);
    V.warp.switchAt = 0;
    V.warp.switched = false;
    clearJourney();
    chain.length = 0;
    swingNow(input);
  }

  /** `short`: a drop has landed already (or the scene is at its last bar), so the ink opens sooner. */
  function startWarp(kind, d, input, index, short = false) {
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
    } else if (kind === 'windows') {
      // timed in beats (tsl/windows.js): the world changes at once, the windows come in one a beat and the dive follows
      const beat = Math.min(WINDOWS.beatS[1], Math.max(WINDOWS.beatS[0], bs / 4)) * stretch(input);
      w.dur = WINDOWS.beats * beat;
      w.switchAt = WINDOWS.switchAt * beat;
    } else if (kind === 'ink') {
      inkTurn.took();
      const beat = beatOf(bs, stretch(input));
      w.switchAt = (short ? INK.lead.short : INK.lead.long) * beat;
      w.dur = w.switchAt + INK.out * beat;
    } else if (kind === 'dip') {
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
    if (kind === 'ink') shows.took('ink'); // its turn is held from here: no other big show starts in the beats before it opens
    input.events.push({ type: 'vj-warp', kind });
  }

  // the endless zoom, from here to `idle`
  const zoomForced = () => own.force?.warp === 'zoom';

  /** Whether a build may fall in this visit now: Full, the budget, no track fade, no other big effect on (`input.busy`), the
   * build under way, the scene seen for some bars and not near its most. A debug word asks for the first ones only. */
  function zoomMay(d, input) {
    if (input.level < 1 || d.fadeDir !== 0 || d.fade < 1) return false;
    if (zoomForced()) return true;
    return fall.wants && shows.free.zoom && V.part === 'build' && d.pending !== 'drop' && input.afford.vjfx && input.busy !== true && !forcedWords()
      && V.tension >= ZOOM.prepareAt && scenes.bars >= ZOOM.firstBar && scenes.bars <= ZOOM.lastStart;
  }

  /** What of a world (`{ kind, seed }`) makes a pair with another. */
  const sideOf = (at) => ({ kind: at.kind, colours: kindsOf(at.seed).colours });

  /** On a downbeat: the fall this build draws. First its world is chosen (another kind, other colours: `zoomSuits`) and prepared,
   * and the pass made (`V.zoom.coming`); it begins a bar later or more, once both are ready and nothing else plays. A generator (`lookAhead`);
   * `may` is `zoomMay` on the downbeat. */
  function* zoomAhead(d, at, may) {
    if (V.zoom.stage !== null) return;
    if (V.zoom.coming && (ahead.world !== d.world || ahead.index !== fall.index || !ahead.on)) V.zoom.coming = false;
    if (!may) {
      V.zoom.coming = false;
      return;
    }
    if (!V.zoom.coming) {
      // the visit's own pick stands when the fall may end in it; else another is made, its kinds none of the plain ones
      const here = sideOf({ kind: kindHere(d), seed: d.seed });
      const suits = (i) => zoomSuits(here, sideOf(worldAt(d, i)));
      let index = ahead.on && ahead.world === d.world && ahead.back === null ? ahead.index : -1;
      if (index < 0 || !suits(index)) {
        furthest = Math.max(furthest, d.world);
        index = yield* searchScene(nextWorld(d, furthest, 'drop', `${own.seed}:${d.world}:zoom`, PLAIN));
      }
      if (!suits(index) && !zoomForced()) {
        fall.wants = false;
        return;
      }
      readyAhead(d, index, null, at.input, at.bar);
      ahead.part = 'drop';
      fall.index = index;
      const next = worldAt(d, index);
      V.zoom.nextSeed = next.seed;
      V.zoom.nextKind = next.kind;
      V.zoom.coming = true;
      return;
    }
    const clear = !V.moment.kind && (!V.hit.kind || centreHit) && !V.warp.kind && !V.journey.kind && !V.drift.on && !V.turn
      && clock - coverAt > 4.5 * barS(d); // (a cover lens is held four bars at most)
    if (!clear || !aheadReady(d) || at.input.zoomReady === false || barNow < forced.warp || !(zoomForced() || V.tension >= ZOOM.startAt)) return;
    const w = V.warp;
    w.kind = 'zoom';
    w.age = 0;
    w.dur = 0;
    w.k = 1;
    w.switchAt = 0;
    w.switched = false;
    w.seed = Math.floor(zoomRng() * 1e6);
    fall.wants = false;
    fall.bar = barNow;
    fall.quietS = 0;
    fall.drop = false;
    beginZoom(V.zoom, { seed: w.seed, side: -V.rolling }); // (a view that rolls slowly goes on the same way)
    shows.took('zoom');
    own.memory.see('warp', 'zoom', wall);
    at.input.events.push({ type: 'vj-warp', kind: 'zoom' });
  }

  /** The world of a fall changes, now: a deep copy shows it. A scene younger than its least stays, and is what comes out. False
   * when the world prepared for it is no longer the one held. */
  function zoomChange(stage, d, input, beats) {
    if (!ahead.on || ahead.world !== d.world || ahead.index !== fall.index) return false;
    const old = zoomForced() || scenes.ready(stage === 'throw');
    leaveZoom(V.zoom, stage, old, beats);
    if (d.pending === 'drop' || fall.drop) sceneDropAt = clock;
    if (!old) {
      swingNow(input);
      return true;
    }
    surprise.spend('warp', 0);
    owed = ahead.index;
    owedCover = 'warp';
    owedKind = null;
    performOwed(d, input);
    return true;
  }

  function endZoom() {
    restZoom(V.zoom);
    clearSlot(V.warp);
    V.warp.switchAt = 0;
    V.warp.switched = false;
  }

  /** A step of the fall and of its way out: the drop throws the new scene, a build that ended without one (or the scene's last
   * bars) lets it down on a phrase bar, and what is no build any more (a breakdown, silence longer than a breath, a pause, Calm, the
   * track's fade) closes the glass with the world as it is. */
  function zoomStep(sdt, d, input, down, held) {
    const Z = V.zoom;
    const quiet = d.still === true || (input.values?.loud ?? 0) < SILENT_LOUD;
    if (Z.stage === 'fall') {
      fall.quietS = quiet ? fall.quietS + sdt : 0;
      const alone = zoomForced();
      let ok = true;
      // the drop is heard some beats late: the throw takes what is left of the bar, so the new scene stands on the next bar line
      const fell = room.on && room.beat < DROP.clear;
      if (fell || d.pending === 'drop' || (V.part === 'drop' && !alone) || (alone && barNow - fall.bar >= ZOOM.forcedBars)) fall.drop = true;
      const beats = fell ? throwSoon(room.beat) : fall.drop && !room.coming ? throwNow(d.beat) : 0;
      if (input.level < 1 || d.fadeDir !== 0 || fall.quietS > ZOOM.hushS || (V.part === 'break' && !alone && !fall.drop)) ok = false;
      else if (fall.drop) ok = beats === 0 || zoomChange('throw', d, input, beats);
      else if (down && !alone && (scenes.bars >= ZOOM.lastBar || (V.part !== 'build' && scenes.boundary))) ok = zoomChange('land', d, input);
      if (!ok && fell) {
        endZoom(); // (the drop finds no world ready: the scene itself is there on its beat)
        forced.warp = barNow + FORCE_WAIT_BARS;
        return;
      }
      if (!ok) leaveZoom(Z, 'close');
    }
    if (held) return; // (the new scene is still compiling: the picture stands)
    V.warp.age += sdt;
    zoomIn.bpm = d.bpm;
    zoomIn.beat = d.beat;
    zoomIn.tension = V.part === 'build' ? V.tension : 0;
    zoomIn.kick = d.groove?.kick ?? 0;
    zoomIn.hush = quiet;
    if (stepZoom(Z, sdt, zoomIn)) {
      endZoom();
      forced.warp = barNow + FORCE_WAIT_BARS;
    }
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
    j.switched = false;
    j.reverse = move.reverse;
    j.out = -1;
    j.clear = false;
    j.nextSeed = worldAt(d, index).seed;
    j.nextKind = kind ?? worldAt(d, index).kind;
    thrown = false;
    j.open = false;
    j.manner = breaking() ? mannerOf(heard, manners) : null;
    if (j.manner && manners.push(j.manner.name) > 2) manners.shift();
    j.dur = breaking() ? lengthOf(d.bpm, stretch(input), j.reverse ? 0 : OUT.least, j.reverse ? j.manner.seconds : OUT.seconds) : JOURNEYS[move.kind].dur * stretch(input);
    j.build = V.part === 'build';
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
    j.out = -1;
    j.clear = false;
    j.open = false;
    j.manner = null;
    j.build = false;
    thrown = false;
    run.reset();
  }

  /** A part's scene is shown again. */
  function broughtBack(home, input) {
    home.backs++;
    backDue = null;
    input.events.push({ type: 'vj-back', seed: home.seed });
  }

  /** The world change a warp owes, now (at its peak, or at once when the effect ends early), then the swing the
   * drop owes it (the change rebuilds the objects, the lens and the light: a swap shown before it is lost). */
  function performOwed(d, input) {
    if (owed === null) return;
    const index = owed;
    const back = ahead.back !== null && ahead.back.index === index ? ahead.back : null;
    const kind = back && forcedWorld === null ? back.kind : owedKind;
    owed = null;
    if (V.journey.kind) V.journey.switched = true;
    else V.warp.switched = true;
    if (d.fadeDir === 0) {
      centreLate = null;
      scenes.changed();
      shows.scene(!V.journey.kind && (V.warp.kind === 'zoom' || V.warp.kind === 'ink') ? V.warp.kind : null);
      const at = worldAt(d, index);
      expectSeed = at.seed;
      input.jump(index, owedCover, kind);
      ahead.on = false; // the world the host held ahead is the one on show now (or was let go at the jump)
      if (back) broughtBack(back, input);
      ahead.back = null;
      seeWorld(expectSeed, kind ?? at.kind);
      shownKind = forcedWorld ?? kind ?? at.kind; // the swing's object swap suits the new world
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
    restZoom(V.zoom);
    clearSlot(V.moment);
    momentDue = -1;
    clearSlot(V.hit);
    plug.owed = false;
    putOffInk();
    clearSlot(V.warp);
    V.warp.switchAt = 0;
    V.warp.switched = false;
    endDrift();
    clearJourney();
    V.hold = false;
    seq = null;
    accentAt = -1;
    calmFrom = -1;
  }

  function resetTrack(seedNow, kind) {
    shows.scene();
    rng = mulberry(hashStr(`vj:${seedNow}`));
    track.maxDrop = -1;
    track.drops = 0;
    dropHitOwed = false; // a new track holds no roll of the track before
    dropHitAt = -99;
    centreLate = null;
    track.titled = false;
    scenes.reset(seedNow); // a new track's first world stays its own scene
    inkTurn.reset(seedNow);
    sceneDropAt = -99;
    track.startedAt = clock;
    track.seed = seedNow;
    track.wants = null;
    for (const k of Object.keys(picks)) delete picks[k];
    homes.clear();
    backDue = null;
    furthest = 0;
    ahead.back = null;
    nextSwapBar = 0;
    dropRng = mulberry(hashStr(`vj-drop:${seedNow}`));
    lastAccent = '';
    coverRng = mulberry(hashStr(`vj-cover:${seedNow}`));
    centreRng = mulberry(hashStr(`vj-centre:${seedNow}`));
    glitchRng = mulberry(hashStr(`vj-glitch:${seedNow}`));
    zoomRng = mulberry(hashStr(`vj-zoom:${seedNow}`));
    fall.wants = false;
    coverAt = Math.max(coverAt, clock + 30 - COVER_GAP_S); // the gap runs on across tracks
    owed = null;
    swing.count = 0;
    if (ahead.on) releaseDue = true; // the host is told at the next step
    ahead.on = false;
    looking = null;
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
  let shownKind = 'ground';

  /** The swap of a category: a rare item (`RARE[cat]`) is accepted only on a big drop (`big`). */
  function swap(asked, input, big = false) {
    const cat = asked === 'lens' && (V.gait === 'rush' || V.turn) ? 'object' : asked; // a rush keeps its lens: what is new stands on the way; V.turn
    const item = choose(cat, CATEGORIES[cat], (x) => (big || !RARE[cat]?.includes(x)) && (cat !== 'object' || kindFitsWorld(x, hostOfWorld(shownKind))));
    if (item === null) return;
    input.events.push({ type: 'vj-swap', cat, item });
    lastSwap[cat] = barNow;
  }

  /** The cover lens, offered to the lens layer (layers/cover-lens.js) as a lens swap: only with a cover in hand (`input.cover`),
   * at Full, outside a build, with nothing else big on, at most once every `COVER_GAP_S`, the effect the freshest of the
   * three, held two to four bars. Draws come from a stream of its own. */
  // offerCover, the whole function
  function offerCover(input, part, density) {
    if (input.cover !== true || input.level < 1 || held(input) || clock - coverAt < COVER_GAP_S) return;
    if (part === 'build' || part === 'newtrack') return;
    if (V.moment.kind || V.warp.kind || V.journey.kind || V.drift.on || V.gait === 'rush' || V.turn) return;
    if (coverRng() >= (0.15 + 0.2 * density) * start.k) return;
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
  // centreStep, the whole function
  function centreStep(d, input, down, motion) {
    if (centreOwed.name !== null && (V.hit.kind !== 'white' || V.hit.age >= centreOwed.at)) {
      input.events.push({ type: 'vj-centre', name: centreOwed.name });
      centreOwed.name = null;
    }
    const c = centreCue.step(d.seed, d.sections ?? 0, shownKind, down, input.centre ?? null, V.heard);
    if (c.warm !== undefined) input.events.push({ type: 'vj-centre-warm', name: c.warm });
    let to = c.swap ?? null;
    if (to !== null && room.alone) { // (a drop's first beats are the scene's as it is)
      centreLate = to;
      return;
    }
    if (to === null && down && !room.alone) to = centreLate;
    if (to === null) return;
    centreLate = null;
    if (!motion || own.force || bare(input) || V.hit.kind || V.warp.kind || V.journey.kind || hushed(input) || seq) {
      input.events.push({ type: 'vj-centre', name: to });
      return;
    }
    startHit('white', d, input, 0, centreRng);
    centreHit = true;
    centreOwed.name = to;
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
    if (bare(input) || V.hit.kind || own.force?.hit || V.zoom.stage !== null || !surprise.can(TUNING.cost.hit, 'hit')) return;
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
    if (rng() >= TUNING.dropHit || bare(input) || V.hit.kind || own.force?.hit || !surprise.can(TUNING.cost.hit, 'hit')) return;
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

  /** Whether a journey begun now changes the world by the scene's most, which Calm (its journeys are slower) promises. */
  function inTime(kind, d, input) {
    const way = (JOURNEYS[kind].dur * JOURNEY_SWITCH * stretch(input)) / barS(d);
    return input.level >= 1 || scenes.bars + 1 + way <= SCENE.maxBars; // (+ 1: the bar the last change fell in)
  }

  /** `wins`: the change is on a drop's start or after a breakdown, or at the scene's last bar: a crazy moment running ends there. `flies`: by the flight out
   * (`flightOut`), which begins some bars before the line; a change that begins on its line never takes that one, whose change would be bars late. */
  function maybeWarp(d, input, wins = false, flies = false) { // a scene change: it spends no token
    if (input.staged || (bare(input) && !flies)) return false; // the cover's landscape is up: the visit is its; the pattern goes on through a flight out, which has one bar to begin on
    if (own.force?.warp || own.force?.journey || V.warp.kind || V.journey.kind || (V.moment.kind && (!wins || own.force?.moment))
      || d.fadeDir !== 0 || d.fade < 1) return false;
    // a world change waits for the world prepared a bar ago: nothing is built or compiled on the switch frame
    if (!goesAhead(d, input)) return false;
    const index = ahead.index;
    if (homeward(d, input)) {
      surprise.spend('warp', 0);
      if (V.moment.kind) endMoment();
      startWarp('dip', d, input, index);
      return true;
    }
    const from = kindHere(d);
    const to = (forcedWorld === null ? ahead.back?.kind : null) ?? worldAt(d, index).kind;
    // a dive needs water under the ground's line (the ground's seed: here, else the next world's)
    const way = journeyBetween(from, to, wetLine(from === 'ground' ? d.seed : worldAt(d, index).seed));
    // when the two worlds have a journey it is one candidate beside the warps, in the same pick: it takes its turn (its kind
    // names it both ways, so the memory holds a journey and its way back as one). Calm reaches the flip's world by a covered
    // change (a full turn of the picture is not a calm move) and the `vjfx` rung sheds the journeys with a frame stage
    const journey = way && !(input.level < 1 && way.kind === 'flip')
      && (input.afford.vjfx || !FRAME_JOURNEYS.includes(way.kind)) && inTime(way.kind, d, input) ? way.kind : null;
    const hitFree = !V.hit.kind || centreHit;
    const leaves = journey === 'approach' && way.reverse;
    const usual = flies && leaves;
    if (usual) own.memory.see('warp', journey, wall);
    const kind = inkOn(input) ? 'ink' : usual ? journey : choose('warp', journey && !leaves ? [...CHANGE_WARPS, journey] : CHANGE_WARPS, (item) => item === journey || (allowed(item, input, false) && (input.afford.vjfx || !FRAME_WARPS.includes(item)) && ((item !== 'flash' && item !== 'dip') || (hitFree && !own.force?.hit)) && (item !== 'dip' || (V.part !== 'drop' && d.pending !== 'drop')) // a drop is released by light, not by black
      && !(item === 'flash' && seq !== null))); // (the sequence is the drop's light: a flash warp's held white would stack on it)
    if (!kind) return false;
    surprise.spend('warp', 0); // a world change is the "something between" two crazy moments, and costs no token
    if (V.moment.kind) endMoment();
    if (kind === journey) startJourney(index, from, to, ahead.back ? to : null, input, d);
    else startWarp(kind, d, input, index, wins);
    return true;
  }

  /** Whether the level plays the drop's sequence, the hot groove's accents and the rests (Calm and Still keep
   * the plain ways, and a debug word's forced effect is left alone). */
  const lively = (input) => input.level >= 1 && !forcedWords();

  /** Whether a section change brings no flash at Full: what plays is quiet (the director's section is some bars
   * behind it). */
  const hushed = (input) => lively(input) && (input.values?.loud ?? 0) < TUNING.hot.loud;

  /** Start the drop's sequence, its bar 0 the bar `from`. */
  function startDrop(d, input, from, lift) {
    const loud = Math.max(d.groove.energy, clamp((input.values?.loud ?? 0) * 1.6));
    const louder = track.maxDrop >= 0 && loud > track.maxDrop + TUNING.drop.louderBy;
    const big = !lift && (loud >= TUNING.drop.bigEnergy || louder);
    const huge = big && (louder || loud >= TUNING.drop.hugeEnergy);
    seq = {
      plan: planDrop(dropRng, { big, huge, pace: start.k }), big, from, next: 0, last: '', used: new Set(),
    };
  }

  /** Whether the effect in a slot has all but run out (the next downbeat ends it). */
  const nearlyDone = (slot, d) => slot.age >= slot.dur - 0.3 * barS(d);

  /** A hit of the sequence or an accent: the freshest of `list` that is allowed, not the one before and, while
   * any is left, not one of `used`. False when the slot is taken (by a warp's white or black, or a running hit). */
  function extraHit(d, input, list, last, used, at = 'section') {
    if (bare(input)) return false;
    if (V.hit.kind && !centreHit && !nearlyDone(V.hit, d)) return false;
    if (room.alone && V.moment.kind && !nearlyDone(V.moment, d)) return false;
    if (V.warp.kind === 'flash' || V.warp.kind === 'dip') return false;
    const ok = (x) => x !== last && allowed(x, input, false, at);
    const kind = choose('hit', list, (x) => ok(x) && !used?.has(x)) ?? choose('hit', list, ok);
    if (!kind) return false;
    clearSlot(V.hit);
    surprise.spend('hit', 0);
    startHit(kind, d, input);
    if (kind === 'negative') V.hit.dur = Math.min(V.hit.dur, (FLIP_BEATS * 60) / Math.max(d.bpm || 120, 30));
    centreHit = true; // (it yields to a world change, as the centre's flash does)
    return kind;
  }

  /** A moment of the sequence or an accent, one bar long (a shatter the bars it needs). False under a warp, a
   * journey, a drift or a moment still running. */
  function extraMoment(d, input, list, last, used) {
    if (V.warp.kind || V.journey.kind || held(input) || V.turn) return false; // staged; V.turn: the camera turns over, nothing beside it
    if (room.alone && V.hit.kind && !nearlyDone(V.hit, d)) return false;
    if (V.moment.kind) {
      // (a drift runs out by itself: nothing begins on it)
      if (V.moment.kind === 'drift' || !nearlyDone(V.moment, d)) return false;
      clearSlot(V.moment);
      momentDue = clock + momentGap(surprise.density);
    }
    if (V.drift.on) return false;
    const ok = (x) => x !== last && !DROP_NO_MOMENTS.includes(x) && allowed(x, input, true);
    const kind = choose('moment', list, (x) => ok(x) && !used?.has(x)) ?? choose('moment', list, ok);
    if (!kind) return false;
    surprise.spend('moment', 0);
    startMoment(kind, d, input);
    const bs = barS(d);
    V.moment.dur = (kind === 'shatter' ? Math.ceil(SHATTER_MIN_S / bs) : 1) * bs;
    if (kind === 'drift') V.drift.dur = V.moment.dur;
    momentDue = 1e18;
    return kind;
  }

  /** The sequence's next turn for a hit goes to a moment. */
  function seqMoment() {
    const later = seq.plan.find((x, i) => i >= seq.next && x.what === 'hit');
    if (later) later.what = 'moment';
  }

  /** The first turn for a hit after a drop's first bars brings a moment as well. */
  function seqBoth() {
    const from = (DROP.alone - DROP.clear) / 4;
    const later = seq.plan.find((x) => x.bar >= from && x.what === 'hit');
    if (later) later.what = 'both';
    else seqMoment();
  }

  /** The downbeat's step of the drop's sequence. */
  function dropStep(d, input) {
    // a drop that never landed (its pending passed with no section) or a breakdown ends it
    if (!room.on && d.section !== 'drop' && d.pending !== 'drop' && (!seq.lift || d.section === 'break')) {
      seq = null;
      return;
    }
    // (a change of scene that begins on this very beat has it for itself: what flies on of the old scene is the scene, not a flash)
    if (room.on && ((V.warp.kind && V.warp.age === 0) || (V.journey.kind && V.journey.age === 0))) return;
    const at = barNow - seq.from;
    const s = seq.plan[seq.next];
    if (s && at >= s.bar) {
      seq.next++;
      const did = (kind) => {
        if (!kind) return false;
        seq.last = kind;
        seq.used.add(kind);
        if (plug.owed && kind === 'plug') plug.seq = true; // (it is told when it begins)
        else input.events[input.events.length - 1].seq = true;
        return true;
      };
      // the kinds a drop's own bars may show (a pre-drop one only while its section is still coming)
      const where = V.part === 'drop' || room.on ? 'drop' : d.pending === 'drop' ? 'pool' : 'section';
      // while the overlays play a passage they are the drop's events: the sequence keeps its opening hit and its middle one, and
      // leaves its moments, its swaps and the rest out
      const plays = input.rhythm?.on === true;
      const one = (list) => did(extraHit(d, input, list, seq.last, seq.used, where));
      const hit = (list = HITS) => one(list) || (list !== HITS && one(HITS));
      // (a drop heard before its section event is still in the breakdown: hits only until then)
      const moment = (list = MOMENTS) => (V.part !== 'break' || room.on) && did(extraMoment(d, input, list, seq.last, seq.used));
      if (plays && s.what !== 'open' && s.what !== 'both') {
        if (s.cut) hit();
      } else if (s.what === 'open' || s.what === 'both') {
        hit(room.alone ? DROP_RETURNS : DROP_OPENERS);
        if (s.what === 'both' && room.alone) seqBoth(); // (one thing at a time: the two come together later)
        else if (s.what === 'both' && !plays) moment(MOMENTS.filter((x) => HEAVY.includes(x)));
      } else if (s.what === 'moment') {
        if (!moment()) {
          // the two turns change places: a hit now, and the next hit's bar goes to a moment
          hit();
          seqMoment();
        }
      } else if (s.what === 'hit') {
        if (!hit()) moment();
      } else {
        const way = rank('drop-end', DROP_ENDS)[0];
        if (!(way !== 'sweep' && moment([way]))) hit(['sweep', 'ring-burst', 'white']);
      }
      if (s.swap && owed === null && !plays) {
        const before = input.events.length;
        swap(rank('drop-swap', ['lens', 'object', 'light'])[0], input, seq.big && d.groove.energy >= TUNING.drop.bigEnergy);
        if (input.events.length > before) input.events[before].seq = true;
      }
      if (s.cut) input.events.push({ type: 'vj-cut' });
    }
    if (seq.next >= seq.plan.length && at >= TUNING.drop.bars - 1) seq = null;
  }

  /** The hot groove's accent: a hit every few bars, fewer bars the hotter it is (the crazy moments keep their own
   * clock: never two in a row outside a drop's sequence). */
  function grooveAccent(d, input) {
    // (the density is smoothed, so it outlasts the music by some bars: what plays now has to be loud too)
    const hot = (input.values?.loud ?? 0) >= TUNING.hot.loud ? hotOf(surprise.density) : 0;
    if (hot <= 0) {
      accentAt = -1;
      return;
    }
    const gap = () => barNow + Math.max(2, Math.round((lerp(TUNING.hot.gapBars[0], TUNING.hot.gapBars[1], hot) + lerp(-1, 1, rng())) / start.k));
    if (accentAt < 0 || accentAt - barNow > TUNING.hot.gapBars[0] * 2) accentAt = gap();
    if (barNow < accentAt) return;
    const kind = extraHit(d, input, HITS, lastAccent);
    if (!kind) return;
    lastAccent = kind;
    accentAt = gap();
  }

  /** A breakdown's one accent in `everyBars`: a soft hit or a lens swap. */
  function breakAccent(d, input) {
    if (calmFrom < 0) calmFrom = barNow;
    const { everyBars, atBar } = TUNING.breakAccent;
    if ((barNow - calmFrom) % everyBars !== atBar) return;
    // every other one is a lens swap
    const lensTurn = Math.floor((barNow - calmFrom) / everyBars) % 2 === 1;
    if (lensTurn || !extraHit(d, input, BREAK_ACCENTS, '')) {
      swap('lens', input);
      nextSwapBar = barNow + TUNING.swapGapBars[0];
    }
  }

  function dropEntry(d, input, lift, motion) {
    // a drop the director never had pending (a lift) starts its sequence on the next downbeat
    // (and one the room was made for has its own: `downbeat`)
    if (motion && !seq && !room.on && lively(input)) {
      startDrop(d, input, barNow + 1, lift);
      seq.lift = lift;
    }
    const energy = d.groove.energy;
    if (!lift) track.drops++;
    const big = !lift && (energy >= 0.7 || (track.drops > 1 && energy > track.maxDrop));
    if (!lift) track.maxDrop = Math.max(track.maxDrop, energy);
    // a drop met while pending had its world change on the downbeat (sceneChange), not 3.5 s late; that change is this drop's.
    // A drop that came with no pending phase changes a scene past its least here
    const taken = motion && !lift && clock - sceneDropAt <= PENDING_S + 1;
    const world = V.zoom.stage === 'fall' || (motion && !lift && (taken ? owed !== null : !room.on && scenes.ready() && !input.keep && maybeWarp(d, input, true))); // a fall is about to throw its world 10.6 hook (keep)
    swing.count = big ? 3 + Math.floor(rng() * 3) : 2;
    swing.big = big;
    // the world it changes to shows the swing: it waits for the switch (performOwed)
    if (!world) swingNow(input);
    hitDue = motion && !world && !taken && !seq && room.on;
    if (motion && !world && !taken && !seq && !room.on) dropHitNow(d, input); // a change taken on the downbeat brought its own hit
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
    const here = hostOfWorld(kindHere(d));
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
      ahead.back = null;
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
  function forcedWords() {
    const f = own.force;
    return Boolean(f && (f.part || f.moment || f.hit || f.warp || f.journey));
  }

  function forcedStep(d, input) {
    const f = own.force;
    const calmHeld = (kind) => input.level < 1 && JERKY.includes(kind);
    const free = () => !V.moment.kind && !V.warp.kind && !V.journey.kind && !V.drift.on;
    if (f.moment && free() && barNow >= forced.moment && !calmHeld(f.moment)) startMoment(f.moment, d, input);
    if (f.hit && !V.hit.kind && !plug.owed && barNow >= forced.hit && !calmHeld(f.hit)) startHit(f.hit, d, input);
    if (f.warp && f.warp !== 'zoom' && free() && !V.hit.kind && barNow >= forced.warp && d.fadeDir === 0
      && !(f.warp === 'drift' && !(input.afford.drift > 0))) {
      if (goesAhead(d, input) && (f.warp !== 'ink' || inkOn(input))) startWarp(f.warp, d, input, ahead.index);
    }
    if (f.journey && free() && barNow >= forced.journey && d.fadeDir === 0) forceJourney(f.journey, d, input);
    if (f.title && !forced.title) {
      forced.title = true;
      input.events.push({ type: 'vj-title' });
    }
  }

  /** Whether a beat was heard in this step. */
  function onBeat(input) {
    for (let i = 0; i < input.events.length; i++) if (input.events[i].type === 'beat') return true;
    return false;
  }

  /** Whether some of the tunnel's wall is still in sight round the world outside. */
  const stillLeaving = (input) => V.journey.out >= 0 && !goneAt(V.journey.out, input.level < 1, V.journey.burst);

  function endHit() {
    clearSlot(V.hit);
    forced.hit = barNow + FORCE_WAIT_BARS;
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
      if (V.hit.age >= V.hit.dur) endHit();
    }
    // a change waiting for its world to compile holds the effect that covers it (its cover stays at its peak)
    const held = input.holdBuild === true;
    if (V.warp.kind === 'ink' && !V.warp.switched && (d.still === true || input.ink?.lost === true)) dropInk(input);
    if (V.warp.kind === 'zoom') zoomStep(sdt, d, input, down, held);
    else if (V.warp.kind && !held) {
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
    if (V.journey.kind && V.journey.out >= 0) {
      if (!held) V.journey.open = true;
      outIn.bpm = d.bpm || 120;
      outIn.beat = onBeat(input);
      outIn.soft = input.level < 1;
      outIn.fell = thrown;
      outIn.held = held;
      stepOut(V.journey, sdt, outIn);
    }
    // (the wall is still flying past when the camera's move is over: the journey ends when it has gone)
    if (V.journey.kind && !held && !(V.journey.k >= 1 && stillLeaving(input))) {
      const j = V.journey;
      runIn.from = j.from;
      runIn.to = j.to;
      runIn.t = clock;
      const out = breaking();
      // a flight begun in a build creeps on toward its end until the drop throws it open, or a bar line after its wait, or the scene has stood its most
      const wait = OUT.wait;
      const waits = j.reverse && j.clear && j.build && !thrown && !j.switched && j.k >= wait.from && j.k < JOURNEY_SWITCH;
      // (thrown open by a drop, its move is over with the wall: the drop's first beats are the scene's)
      const quick = thrown && j.switched ? (sdt * d.bpm * JOURNEYS.approach.dur * rest) / (60 * (DROP.clear - 1)) : 0;
      const r = j.k >= 1 ? j : run.step(quick > 0 ? quick : waits ? (sdt * JOURNEYS.approach.dur * (wait.to - wait.from)) / (wait.bars * barS(d)) : out ? (sdt * JOURNEYS.approach.dur) / j.dur : sdt / stretch(input), runIn);
      const done = j.k >= 1 || r.done;
      j.age += sdt;
      j.k = r.k;
      if (out && !j.switched && r.k < COVERS.approach.back[0]) j.clear = input.wayOut === true;
      // on a bar line, where nothing has to hide the change
      const past = r.k - JOURNEY_SWITCH;
      const early = !waits ? JOURNEY_SWITCH - OUT.early : V.part === 'build' && scenes.most(V.part) > 0 ? wait.to : wait.from;
      const due = out && j.clear ? thrown || (down && r.k >= early) || (past >= OUT.beat && onBeat(input)) || past >= OUT.late : past >= 0;
      if (!j.switched && due) {
        rest = 1 - r.k;
        performOwed(d, input);
        if (out && j.clear) {
          startOut(j);
          j.open = input.outside === true;
        }
      }
      if (done && !stillLeaving(input)) {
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
    return (TUNING.momentGapS - (Math.log(1 - momentRng() * 0.999) * TUNING.momentMeanS) / (0.5 + density)) / start.k;
  }

  /** The world change the scene clock says is due (vj/scenes.js), tried on a downbeat and on the step a scene bar starts. */
  function sceneChange(d, input, part) {
    if (V.zoom.stage !== null) return; // the fall is this scene's change
    const phrase = d.pending === 'drop' || scenes.entry;
    // the long ink starts a bar early, so its hearts open on the phrase's line
    const early = inkOn(input) && !homeward(d, input) && d.pending !== 'drop' && (part === 'groove' || part === 'drop') && scenes.left(part) === 1;
    // the flight out of a passage starts early, so the worlds change places on the phrase's line; and in a build that a drop will end, which throws it open
    // (on the line itself the bars left are those to the next one)
    const owes = scenes.due(part);
    const ending = (part === 'groove' || part === 'drop') && !(owes && room.phrase) && V.sceneLeft > 0 && V.sceneLeft <= 8;
    const rising = part === 'build' && V.tension >= OUT.build && scenes.ready(true);
    const bars = ending || rising ? flightOut(d, input) : null;
    // (a drop has its scene to itself for its first phrase: no flight begins in it, and later ones end on its phrases)
    const flies = bars !== null && (!room.on || (ending && within(room.beat, DROP.stays))) && (rising || Math.ceil(V.sceneLeft - 1e-6) === bars);
    const due = owes || early || flies;
    const wins = phrase || room.on || scenes.last(part);
    if (!(room.phrase || flies) || room.coming) return; // (what is due stays due)
    if (input.keep && !scenes.last(part)) return; // a drop the scene plays itself
    if (due && part !== 'newtrack' && !own.force?.moment && (!V.moment.kind || wins) && (!V.hit.kind || centreHit) && (!V.drift.on || (room.on && V.moment.kind === 'drift'))) {
      swing.count = 0;
      if (maybeWarp(d, input, wins, flies) && phrase) sceneDropAt = clock;
    }
  }

  /** What a downbeat may bring: a swap, a crazy moment, the track's title (a track's first eligible
   * downbeat, when its draw says so). The swap's draw is made on every downbeat. */
  function downbeat(d, input, g, part, motion) {
    const density = surprise.density;
    const bs = barS(d);
    const swapRoll = rng();
    const full = lively(input);
    const hot = full ? hotOf(density) : 0;
    // at Full a breakdown rests (its one accent is its own) and so does a build's last stretch and a running sequence
    // and while the overlays play a passage, and the clean bars after it
    const passage = input.rhythm?.hush === true || input.rhythm?.on === true;
    const falling = V.zoom.stage !== null; // nothing else plays in the fall; a drop's sequence starts after its throw
    const rests = falling || room.alone || full && (part === 'break' || (part === 'build' && V.tension >= TUNING.holdTension) || seq !== null || passage);
    if (part !== 'break') calmFrom = -1;
    if (!rests && (part === 'groove' || (part === 'break' && g.partAge > 7.5 * bs)) && barNow >= nextSwapBar) {
      const scale = part === 'break' ? TUNING.breakSwapScale : 1;
      if (swapRoll < (TUNING.swapBase + TUNING.swapGain * density) * scale * (1 + TUNING.hot.swapGain * hot) * start.k) {
        nextSwapBar = barNow + TUNING.swapGapBars[0]
          + Math.floor(rng() * (TUNING.swapGapBars[1] - TUNING.swapGapBars[0] + 1));
        swap(leastRecent(), input);
      }
    }
    if (!motion) return;
    // a bar before a drop the director has pending, a hit that builds into it may be picked (once a pending drop)
    if (d.pending === 'drop' && !(full && seq)) {
      if (!preDropSeen && d.pendingFor >= PENDING_S - bs) {
        preDropSeen = true;
        rollDropHit(d, input);
      }
    } else {
      preDropSeen = false;
    }
    if (!rests || (part === 'break' && !room.alone)) offerCover(input, part, density);
    if (momentDue < 0) momentDue = clock + momentGap(density);
    // the drop begins where the director first hears it, a few seconds before its section event
    // (a drop the room was made for: on its fifth beat)
    if (hitDue && !room.clear) {
      hitDue = false;
      if (!full) dropHitNow(d, input);
    }
    if (full && !seq && (room.on ? playedFor !== room.no && !room.clear : d.pending === 'drop' && d.section !== 'drop' && part !== 'newtrack' && !room.coming)) {
      startDrop(d, input, barNow, false);
      playedFor = room.on ? room.no : playedFor;
    }
    sceneChange(d, input, part);
    if (falling) accentAt = -1;
    else if (full) {
      if (seq) {
        dropStep(d, input);
        if (!seq) accentAt = -1;
      } else if (room.alone) accentAt = -1;
      else if (part === 'break') breakAccent(d, input);
      else if (part === 'groove' && !passage) grooveAccent(d, input);
    } else {
      seq = null;
    }
    // never two crazy moments in a row: after a moment the next waits (`momentWaitS` at most) for a warp, a hit,
    // a journey or a drift to come between
    if (!rests && !input.keep && !held(input) && seq === null && clock >= momentDue && (!surprise.lastWasMoment || clock >= momentDue + TUNING.momentWaitS)
      && part !== 'break' && !own.force?.moment && !V.moment.kind && !V.warp.kind && idle()
      && !V.drift.on && surprise.can(TUNING.cost.moment, 'moment')) {
      const kind = choose('moment', MOMENTS, (item) => allowed(item, input, true));
      if (kind) {
        surprise.spend('moment', TUNING.cost.moment);
        startMoment(kind, d, input);
        momentDue = 1e18;
      }
    }
    if (!track.titled && !V.turn && !room.alone && (part === 'break' || part === 'groove') && clock - track.startedAt > 30 && wantsTitle()) {
      track.titled = true;
      input.events.push({ type: 'vj-title' });
    }
  }

  return {
    V,
    /** Whose turn it is among the big shows (./turns.js). */
    shows,
    get seed() { return own.seed; },
    get force() { return own.force; },
    get memory() { return own.memory; },
    get tokens() { return surprise.tokens; },
    get scenes() { return scenes; },
    get start() { return start; }, // the slow-start pace and session, for checks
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
      if (input.staged === true && !stagedWas) scenes.changed(); // the cover's landscape is a scene of its own: the land has its bars again after it
      stagedWas = input.staged === true;
      shownKind = kindHere(d);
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

      if (down && V.hit.kind === 'plug') endHit(); // (the picture is back before the downbeat decides anything)

      score = input.score ?? null;
      lean.step(sdt, input.values?.l ?? 0, input.values?.r ?? 0);
      room.hear(score);
      room.expect(d.pending === 'drop' && d.section !== 'drop', ((d.pendingFor ?? 0) * (d.bpm || 120)) / 60);
      if (room.on && room.no !== clearedFor) {
        clearedFor = room.no;
        makeRoom(input);
      }

      const quiet = d.still === true || (input.values?.loud ?? 0) < SILENT_LOUD;
      const motion = !quiet && level > 0 && !gapped;
      // the slow-start pace, read once a step (`input.slowStart` `{ on, word }`; absent = 1)
      start.step(sdt, motion, input.slowStart, level, forcedWords(), input.gapS ?? 0);
      sceneIn.active = motion; // no bar of a scene counts while quiet, paused, muted, gapped or at Still
      sceneIn.section = d.section;
      sceneIn.pending = d.pending ?? null;
      sceneIn.leadBars = level < 1 ? ((CALM_STRETCH - 1) * SWITCH_S) / barS(d) : 0;
      scenes.step(sdt, events, d.beat, sceneIn);
      surpriseIn.values = input.values;
      surpriseIn.groove = d.groove;
      surpriseIn.level = level;
      surprise.step(sdt, surpriseIn);
      if (!quiet) hearAll(sdt, d, input.values);
      songStep(d, input.song);
      grammarIn.director = d;
      grammarIn.values = input.values;
      grammarIn.events = events;
      const g = grammar.step(sdt, grammarIn);
      const part = own.force?.part ?? g.part;
      V.part = part;
      V.partHeld = Boolean(own.force?.part);
      V.sceneOwed = scenes.left(part) === 0;
      V.sceneLeft = Math.max(scenes.left(part), room.left); // the liquid ground sets before the change
      V.sceneGrid = scenes.gridBar;
      V.sceneMost = scenes.most(part);
      V.tension = g.tension;
      V.partAge = g.partAge;
      const drainTo = part === 'build' ? 0.25 * g.tension : 0;
      V.drain += (drainTo - V.drain) * (1 - Math.exp(-sdt * (room.clear ? 12 : 1.5))); // (the colour is back on the drop's hit)
      if (level === 0) one.value = 0; // (Motion Still knows no song)
      oneIn.part = room.on && !own.force?.part ? 'drop' : part; // (the colours are back on the drop's hit)
      oneIn.bpm = d.bpm;
      oneIn.playing = motion;
      oneIn.calm = level < 1;
      V.one = one.step(gapped ? Math.max(sdt, input.gapS ?? 0) : sdt, oneIn); // (the time away counts: every colour on return)
      if (part !== partPrev) {
        partPrev = part;
        events.push({ type: 'vj-part', part });
        fall.wants = part === 'build' && zoomRng() < ZOOM.share;
        if (part === 'break' && V.moment.kind && !own.force?.moment) endMoment(); // a breakdown strips to the scene
        if (part === 'drop' && !own.force?.part && !quiet) dropEntry(d, input, g.lift, motion);
      }

      // a new track's fade: the black takes a world of its set not seen lately (one the director picked itself stands), made ahead
      // from now on (the host holds the black while it compiles), in the place of the one made for the scene that is leaving
      if (d.trackFade && !trackFadePrev) {
        const index = d.away ? d.opened : pickScene(nextWorld(d, -1, 'newtrack', `track:${d.worldSeed(0)}`));
        if (!d.away) input.jump(index, 'fade');
        ahead.on = false;
        looking = null;
        prepareWorld(d, index, forcedWorld, input);
      }
      trackFadePrev = d.trackFade === true;

      const count = events.length;
      if (motion) {
        let accent = 0;
        for (let i = 0; i < count; i++) {
          const e = events[i];
          if (e.type === 'section' && e.section !== 'drop' && !room.alone && !(lively(input) && (seq || e.section === 'break' || hushed(input)))
            && rng() < TUNING.sectionHit * (0.4 + 0.6 * surprise.density)) maybeHit(d, input);
          if (accent === 0 && (part === 'build' || part === 'drop')) {
            if (e.type === 'peak') accent = clamp(d.peak || 1);
            else if (e.type === 'kick' && e.amp >= ACCENT_KICK) accent = e.amp;
          }
        }
        if (accent > 0) events.push({ type: 'vj-accent', amp: accent });
      }

      if (input.show) shows.took(input.show); // one a layer plays: the lights, the fold, the cover's landscape
      const work = (search * Math.min(sdt, SEARCH.stepS)) / barS(d);
      if (looking !== null && lookedPast(d)) looking = null;
      if (looking !== null) lookOn(input, down ? Infinity : work); // (what is asked for on a bar line is there on the next)
      if (down) {
        lookFrom(d, input, motion, level > 0 && !gapped && (motion || Boolean(own.force)));
        lookOn(input, work);
        if (!quiet) downbeat(d, input, g, part, motion);
        if (own.force && level > 0 && !gapped) forcedStep(d, input);
      } else if (scenes.barStarted && motion && d.beat % 4 < 0.5) {
        // the scene bar's beat event came after the bar line (`scenes.js` `barOf`, one grid with this `down`); one
        // that came before it is met by the downbeat a step later
        sceneChange(d, input, part);
      }
      ageEffects(sdt, d, input, down);
      if (plug.owed) pullPlug(d, input, motion || (Boolean(own.force) && level > 0));
      centreStep(d, input, down, motion);
      V.tokens = surprise.tokens;
      V.playing = seq !== null;
    },
    reseed(next, kind = 'ground', wallMs = wall) { // the page's first scene is kept with its time
      wall = wallMs;
      syncSeed(next, forcedWorld ?? kind);
    },
    reset() {
      neutral(V);
      one.reset();
      room.reset();
      looking = null;
      clearedFor = 0;
      playedFor = 0;
      hitDue = false;
      centreLate = null;
      bind();
      endAll();
      owedKind = null;
      swing.count = 0;
      surprise.reset();
      momentRng = mulberry(hashStr(`vj-moment:${own.seed}`));
      glitchRng = mulberry(hashStr(`vj-glitch:${own.seed}`));
      momentDue = -1;
      scenes.reset(own.seed);
      owed = null;
      bar = null;
      partPrev = null;
      centreCue.reset();
      lean.forget();
      centreOwed.name = null;
      shown.length = 0;
      homes.clear();
      backDue = null;
      furthest = 0;
      ahead.back = null;
    },
  };
}
