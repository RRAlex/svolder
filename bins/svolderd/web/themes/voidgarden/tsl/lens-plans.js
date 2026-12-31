/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lens composites: the post chain's lean composite plus the lenses in force, built for their
// styles (each slot's style a constant of the material, no chain of branches), one pipeline per set of
// styles. A big graph costs even where its branches are skipped, so while lenses are the only effect in
// force a pipeline of this kind draws instead of the full composite. Built on WebGPU only (on WebGL2
// a lens keeps the full composite: measured on SwiftShader, settled, -36 to -79 % frames against lean rest).
//
//   LENS_ON                          the strength over which a lens is drawn (the shader's own test)
//   planOfLevels(levels, out)        the styles of the lenses a frame draws, per slot (-1: none), from the
//                                    levels `levelsOf` made: the plan the draw will want
//   lensPlanDraw(parts)              `(plan, toned, reads, vuv)`: the lenses of a plan written into a composite
//   createLensPlans(parts)           the cache of pipelines: `keyNow()`, `choose(forced, rest)`, `prepare(styles)`,
//                                    `ready(styles)`, `setHook(hook)`, `warm(hook)`, `release()`, `size`, `dispose()`
//
// The cache is least recently used; an entry still compiling, or drawn in the last frame, is never
// evicted (a full cache then draws the full composite for a set it cannot hold).

import { lensPlanKey } from '../layers/lens.js';

/** A lens of a strength at or under this is not drawn. */
export const LENS_ON = 0.002;

/**
 * The plan of the lenses a frame draws: `out[slot]` the style's number, or -1 for a slot whose drawn strength is
 * not over `LENS_ON` (none in Calm, while muted or paused, at the budget's grit step, or with the lens switched
 * off: the strengths there are 0). `levels` is `levelsOf`'s.
 */
export function planOfLevels(levels, out) {
  out[0] = levels.strengths.lens > LENS_ON ? levels.lens.style : -1;
  for (let i = 1; i < out.length; i++) {
    const o = levels.lenses?.[i - 1];
    out[i] = o && o.amt > LENS_ON ? o.style : -1;
  }
  return out;
}

/** The lenses of a plan, in slot order, then the barcode accent's strips, written into a composite: `parts` are `S`, `lens` (tsl/lens.js), `st`, `lensU`. */
export function lensPlanDraw({
  S, lens, st, lensU,
}) {
  const { If } = S;
  return (plan, toned, reads, vuv) => {
    plan.forEach((style, slot) => {
      if (style < 0) return;
      const amount = slot === 0 ? st.lens : lensU.slots.amt.element(slot);
      If(amount.greaterThan(LENS_ON), () => {
        lens.apply(toned, amount, reads, vuv, slot, style);
      });
    });
    // the barcode accent plays beside a lens (the full composite's order: the lenses, then the strips)
    If(st.barcode.greaterThan(LENS_ON), () => {
      lens.strips(toned, st.barcode, vuv);
    });
  };
}

/**
 * The cache. `parts`: `slots` (the lenses at once), `amt(i)` and `style(i)` (slot i's strength and style number as
 * the draw reads them), `build(styles, hook)` (a made pipeline `{ pipe, dispose() }` for a plan, carrying the world's
 * post hook when there is one), `compile(entry, done)` (starts compiling it as the draw renders it, calls `done` when
 * it can draw; `entry.disposed` turns true if the entry is freed meanwhile), `on()` (whether lens composites are built
 * at all), `max` (entries kept).
 *
 * The entries belong to the world hook in force (`setHook`); `warm(hook)` builds the drawn plan for the hook a world
 * change is about to bring, and `setHook` takes that set when its hook arrives, else starts empty.
 */
export function createLensPlans({
  slots, amt, style, build, compile, on, max = 12,
}) {
  const newSet = (hook) => ({ hook, entries: new Map(), last: null }); // `last`: the key used most recently
  let cur = newSet(null);
  let ahead = null;
  const plan = new Int8Array(slots);
  let frame = 0;
  let saw = false; // a lens was drawn in the last choice

  /** The key of the lenses drawn now (0: none); the plan is left in `plan`. */
  const keyNow = () => {
    for (let i = 0; i < slots; i++) plan[i] = amt(i) > LENS_ON ? style(i) : -1;
    return lensPlanKey(plan);
  };

  /** Free an entry's pipeline: at once, or when its compile settles if one is in flight (a disposed material under a compile leaks). */
  const free = (entry) => {
    entry.disposed = true;
    if (entry.ready) entry.made.dispose();
    else entry.onSettle = () => entry.made.dispose();
  };
  const freeSet = (set) => {
    for (const entry of set.entries.values()) free(entry);
    set.entries.clear();
  };

  /** Drop the least recently used entry that is ready and was not drawn last frame; false if none. */
  const evict = (set) => {
    for (const [key, entry] of set.entries) {
      if (entry.ready && entry.drawn < frame - 1) {
        free(entry);
        set.entries.delete(key);
        if (set.last === key) set.last = null;
        return true;
      }
    }
    return false;
  };

  /** The entry for a plan in a set (made and set compiling on the first ask, the most recently used after it), or null when the set is full of entries in use. */
  const entryFor = (styles, set = cur) => {
    const key = lensPlanKey(styles);
    let entry = set.entries.get(key);
    if (entry) {
      if (set.last !== key) { // the most recently used goes last (once a frame, not at each ask)
        set.entries.delete(key);
        set.entries.set(key, entry);
        set.last = key;
      }
      return entry;
    }
    if (set.entries.size >= max && !evict(set)) return null;
    const made = build(Array.from(styles), set.hook);
    entry = { made, pipe: made.pipe, ready: false, drawn: -Infinity, disposed: false, onSettle: null };
    set.entries.set(key, entry);
    set.last = key;
    compile(entry, () => {
      entry.ready = true;
      const later = entry.onSettle;
      entry.onSettle = null;
      later?.();
    });
    return entry;
  };

  const release = () => {
    if (!ahead) return;
    freeSet(ahead);
    ahead = null;
  };

  return {
    keyNow,
    /**
     * What the render draws: a lens composite (its entry), 'lean' (the last lens ended and nothing else is in force:
     * the lean composite shows the same picture; with no lens before, the rest latch decides), or null (the full
     * composite). `forced` is the variant the checks force (null: none), `rest` whether no effect but the lenses has
     * a strength but the barcode accent (a lens composite draws that too), `strips` whether the accent is in force (the
     * lean composite has none). A forced 'lens' draws its entry before it is compiled.
     */
    choose(forced, rest, strips = false) {
      frame++;
      if (forced !== null && forced !== 'lens') return null;
      const key = keyNow();
      const was = saw;
      // a lens drawn, or the lean composite that followed it while nothing else is in force: lean holds (the latch would draw the full composite for its whole window)
      saw = key !== 0 || (was && rest && !strips);
      if (forced === null && rest && key === 0) return was && !strips ? 'lean' : null;
      if (key === 0 || (forced === null && !rest) || !on()) return null;
      const entry = entryFor(plan);
      if (!entry || !(entry.ready || forced === 'lens')) return null;
      entry.drawn = frame;
      return entry;
    },
    /** Build and start compiling the composite for `styles` (a style per slot, -1: none). */
    prepare(styles) {
      if (on()) entryFor(styles);
    },
    ready(styles) {
      return cur.entries.get(lensPlanKey(styles))?.ready === true;
    },
    /** The world's hook changed to `hook` (null: none): the set made ahead for it, else an empty one. */
    setHook(hook) {
      if (hook === cur.hook) return;
      freeSet(cur);
      if (ahead && ahead.hook === hook) {
        cur = ahead;
        ahead = null;
      } else {
        release();
        cur = newSet(hook);
      }
    },
    /** Free the set made ahead and not taken. */
    release,
    /** Build, for the hook a world change will bring, the plan drawn now (what a lens in the next world needs). */
    warm(hook) {
      release();
      if (hook === cur.hook || !on() || keyNow() === 0) return;
      ahead = newSet(hook);
      entryFor(plan, ahead);
    },
    get size() { return cur.entries.size; },
    dispose() {
      freeSet(cur);
      release();
    },
  };
}
