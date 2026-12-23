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
 * last rare, then `rareChance` a pick, `rareKeepMs` how long one is remembered, `keepMs` the others.
 * Worlds (the conductor's choice of the next world): `kindFresh` how much more an abstract world's kind counts,
 * among the abstract kinds, when it was not shown lately; `othersFresh` how much of its score the world's other
 * categories (land, sky, flora...) may add when they were not; `groundLean` how much the ground leans against the
 * best abstract world (1: the weights alone; over it more ground: about a quarter of the time over a song, with `GROUND_SHARE` in worlds/index.js).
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
  momentGapS: 33, // 0.46.0 2.6 hook: was 20; a world change every 16-32 bars is now "something between" two moments, so the gap holds the moments at the base's 52 an hour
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
  kindFresh: 1.6,
  othersFresh: 0.15,
  groundLean: 1.08,
};

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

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
