/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The slow-start option's pace: one number k in [FLOOR, 1] that scales how often the live VJ does something
// of its own (the crazy moments, the groove swaps, the cover offers), never what the music asks for. Off, at
// Still and under a forced VJ word k is exactly 1. On, a start begins at FLOOR, rises to 1 over WARM_S of
// live music and stays there. Pure: the caller hands in every number (no clock is read here, no hour).
// `createStart` keeps the session: seconds of live music, and a new start after NEW_START_S without any.
// The curve is never written by an override (Still, a forced word, a debug word), which only change the output.

export const START = Object.freeze({
  floor: 0.55,
  warmS: 1200,
  newStartS: 2700,
});

/** The words that pin the pace with the option on: `slowstart:warm|full` (and `off`, which gives 1). */
export const WORDS = Object.freeze({ warm: START.floor, full: 1 });

const smooth = (x) => {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};

/** The curve alone: `sessionS` seconds of live music. */
function curve(sessionS) {
  return START.floor + (1 - START.floor) * smooth(sessionS / START.warmS);
}

/** The output of an override, or -1 for none: `forced` word, Still, `word`. */
function overridden(level, forced, word) {
  if (forced || level <= 0 || word === 'off') return 1;
  return word !== null && Object.hasOwn(WORDS, word) ? WORDS[word] : -1;
}

/**
 * The pace now: `on` the option, `sessionS` seconds of live music so far, `level` the Motion level (1, 0.5, 0),
 * `forced` whether a VJ word forces something, `word` the debug word (`warm`, `full`, `off` or null).
 * 1 when off, at Still, forced, or `word` is `off`.
 */
export function paceOf({ on = false, sessionS = 0, level = 1, forced = false, word = null } = {}) {
  if (!on) return 1;
  const o = overridden(level, forced, word);
  return o >= 0 ? o : curve(sessionS);
}

/** A start's state: `step(sdt, live, input, level, forced, gapS)` once a step, then `k` is the pace to use. */
export function createStart() {
  const own = { sessionS: 0, idleS: 0, k: 1, on: false };
  return {
    get k() { return own.k; },
    get sessionS() { return own.sessionS; },
    /** `live`: live music this step; `input`: `{ on, word }` or undefined; `gapS`: a stretch the page was away. */
    step(sdt, live, input, level, forced, gapS = 0) {
      if (input?.on !== true) {
        own.sessionS = 0;
        own.idleS = 0;
        own.k = 1;
        own.on = false;
        return;
      }
      if (!own.on) {
        own.on = true;
        own.sessionS = 0;
        own.idleS = 0;
      }
      if (live) {
        own.sessionS += sdt;
        own.idleS = 0;
      } else {
        own.idleS += Math.max(sdt, gapS);
        if (own.idleS >= START.newStartS) {
          own.sessionS = 0;
          own.idleS = 0;
        }
      }
      const o = overridden(level, forced, input.word ?? null);
      own.k = o >= 0 ? o : curve(own.sessionS);
    },
  };
}
