/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The surprise budget: a bucket that refills with the music's density, spent by a crazy moment (1) and a hit (0.5). A world
// change comes from the scene clock (vj/scenes.js) and spends no token, but it is the "something between" two crazy moments
// (`lastWasMoment`). The warps' own bucket is kept for the harnesses that read it. Pure: no DOM, no clock; `sdt` is the
// step's seconds.
//
//   TUNING                     every number a look run may change, in one table (the conductor and the
//                              memory read it live; `make voidgarden-vj-sim` prints it)
//   densityOf(values, groove)  how dense the music is now, 0 to 1 (energy, flux, the kick's weight)
//   createSurprise({ seed })   `tokens` (now), `density` (smoothed), `step(sdt, { values, groove, level })`
//                              (refills), `can(cost, kind)` -> whether `cost` may be spent now (a
//                              `'warp'` from the warps' bucket, the others from the first), `spend(kind, cost)` (a world
//                              change spends a warp of 0: it only ends the run of crazy moments),
//                              `warpTokens`, `lastWasMoment` (the last surprise was a crazy moment), `reset()`

import { clamp } from '../num.js';

/** The tuning table. Tokens: the bucket's `cap` and `start`, the refill a minute `refillBase + refillGain
 * x density`, the cost of a `moment`, a `warp` and a `hit` (a warp is paid from its own bucket, `warp`: `cap`, `start`
 * and the refill a minute `refillBase + refillGain x density`); `momentGapS` the least between the end of one crazy
 * moment and the next, and `momentMeanS` the mean of the seeded extra wait after it (over 0.5 + density: about a
 * moment a minute at a normal density, fewer in a calm track); `momentWaitS` how long a due moment waits for a
 * warp, hit, journey or drift to come between it and the last moment (never two crazy moments in a row, bounded so
 * the rate holds). Nothing draws on the warps' own bucket now (`TUNING.warp` feeds only vj.mjs's harness). Chances: `swapBase + swapGain x density` a downbeat in a groove, `breakSwapScale`
 * of it in a break, `swapGapBars` the least bars between two swaps, `dropHit` and `sectionHit` the
 * chance of a hit at a drop and at another section change, `dropSnap` the chance a drift ends by a
 * snap, `titleChance` a track's chance of a title (one draw from its seed). Rare specials: `rareAfterMs` since the
 * last rare, then `rareChance` a pick, `rareKeepMs` how long one is remembered, `keepMs` the others. `backPerPart`: how often
 * a track a part of its song that comes back may bring back the scene it was first heard in (0: never, a part brings back its
 * colours and cables and the scene is a new one; at 1 about one world change in six of a song with a verse and a chorus goes
 * back to a scene seen two before).
 * A look run edits this object (tests do too). */
export const TUNING = {
  cap: 3,
  start: 2,
  refillBase: 0.5,
  refillGain: 2.5,
  cost: { moment: 1, warp: 1, hit: 0.5 },
  warp: {
    cap: 2, start: 1.5, refillBase: 0.1, refillGain: 0.5,
  },
  momentGapS: 33, // a world change every 16-32 bars is "something between" two moments, so the gap holds the moments at the base's 52 an hour
  momentMeanS: 12,
  momentWaitS: 25,
  swapBase: 0.04,
  swapGain: 0.12,
  breakSwapScale: 0.35,
  swapGapBars: [4, 8],
  dropHit: 0.5,
  sectionHit: 0.3,
  dropSnap: 0.6,
  titleChance: 0.3,
  rareAfterMs: 5 * 60 * 1000,
  rareChance: 0.5,
  rareKeepMs: 2 * 60 * 60 * 1000,
  keepMs: 60 * 60 * 1000,
  backPerPart: 0,
  // the drop's sequence (planDrop): over `bars` bars; a big drop (energy `bigEnergy` and over, or `louderBy` over the
  // track's earlier drops) gets an event a bar, a small one 2 or 3; `hugeEnergy` opens with a moment as well as a hit
  drop: {
    bars: 8, bigEnergy: 0.75, louderBy: 0.03, hugeEnergy: 0.9,
  },
  // the groove's extra accents (hits): from `from` density, full at `from + span`; one every `gapBars[0]` bars when barely
  // hot down to every `gapBars[1]` at the hottest (a bar either way, seeded); a hot groove's swaps come `swapGain` more
  hot: {
    from: 0.55, span: 0.3, loud: 0.3, gapBars: [18, 8], swapGain: 1,
  },
  // the last bars of a build (its tension from `holdTension`) bring nothing; a breakdown has one accent every
  // `everyBars`, at bar `atBar` of each
  holdTension: 0.7,
  breakAccent: { everyBars: 64, atBar: 4 },
};

/** The time constant of the density's smoothing, seconds. */
const DENSITY_S = 6;

/** How dense the music is, 0 (a pad) to 1 (everything on every beat): the groove's energy, the flux and
 * how hard the hits land. */
export function densityOf(values, groove) {
  const energy = clamp(((groove?.energy ?? 0.3) - 0.1) / 0.9);
  const flux = clamp((values?.flux ?? 0) * 1.5);
  const hits = clamp(((groove?.kick ?? 0) + (groove?.snare ?? 0) + (groove?.hat ?? 0)) / 1.5);
  return clamp(0.6 * energy + 0.25 * flux + 0.15 * hits);
}

/** How hot the groove is, 0 (nothing extra) to 1, from the smoothed density. */
export function hotOf(density) {
  return clamp((density - TUNING.hot.from) / TUNING.hot.span);
}

/**
 * The drop's sequence: `[{ bar, what, swap, cut }]` by rising bar, `what` 'open' (a heavy hit), 'both' (a heavy
 * hit and a moment), 'hit', 'moment' or 'end' (something that lets go); `swap` a swap of content beside it, `cut`
 * a camera cut (the camera keeps its own 4 bars between two). `big` / `huge` follow the drop's loudness, `pace`
 * the slow start's (1: the music's). `r` a seeded stream.
 */
export function planDrop(r, { big = false, huge = false, pace = 1 } = {}) {
  const step = (bar, what, more = {}) => ({
    bar, what, swap: false, cut: false, ...more,
  });
  const last = TUNING.drop.bars - 1;
  const count = Math.max(2, Math.round((big ? TUNING.drop.bars : 2 + Math.floor(r() * 2)) * pace));
  const open = step(0, huge && pace >= 1 ? 'both' : 'open', { cut: true });
  const end = step(count === 2 ? 3 + Math.floor(r() * 2) : last - (big ? 0 : 1 + Math.floor(r() * 2)), 'end');
  const out = [open];
  const free = end.bar - 1;
  const mid = Math.min(count - 2, free);
  // the middle events' bars: spread over the bars between the open and the end
  for (let i = 0; i < mid; i++) out.push(step(1 + Math.floor(((i + (mid < free ? r() : 0)) * free) / mid), 'hit'));
  // moments and hits take turns, the first of either by the seed; now and then one turn is skipped
  let moment = r() < 0.5;
  for (let i = 1; i < out.length; i++) {
    out[i].what = moment ? 'moment' : 'hit';
    moment = r() < 0.2 ? moment : !moment;
  }
  if (big) {
    const half = TUNING.drop.bars / 2;
    for (const s of out) if (s.bar === half) s.cut = true;
    for (let i = 0; i < 2 && out.length > 1; i++) out[1 + Math.floor(r() * (out.length - 1))].swap = true;
  } else {
    end.swap = true;
  }
  out.push(end);
  return out;
}

export function createSurprise({ seed = 0 } = {}) {
  const state = {
    seed, tokens: TUNING.start, warpTokens: TUNING.warp.start, density: 0.3, lastWasMoment: false,
  };
  return {
    get tokens() { return state.tokens; },
    get warpTokens() { return state.warpTokens; },
    get density() { return state.density; },
    get lastWasMoment() { return state.lastWasMoment; },
    step(sdt, { values, groove, level = 1 } = {}) {
      state.density += (densityOf(values, groove) - state.density) * (1 - Math.exp(-sdt / DENSITY_S));
      if (level > 0) {
        state.tokens = Math.min(TUNING.cap, state.tokens + ((TUNING.refillBase + TUNING.refillGain * state.density) / 60) * sdt);
        const w = TUNING.warp;
        state.warpTokens = Math.min(w.cap, state.warpTokens + ((w.refillBase + w.refillGain * state.density) / 60) * sdt);
      }
    },
    can(cost, kind = 'hit') {
      return (kind === 'warp' ? state.warpTokens : state.tokens) >= cost;
    },
    spend(kind, cost) {
      if (kind === 'warp') state.warpTokens = Math.max(0, state.warpTokens - cost);
      else state.tokens = Math.max(0, state.tokens - cost);
      state.lastWasMoment = kind === 'moment';
    },
    reset() {
      state.tokens = TUNING.start;
      state.warpTokens = TUNING.warp.start;
      state.lastWasMoment = false;
    },
  };
}
