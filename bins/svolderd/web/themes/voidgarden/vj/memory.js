/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The fresh-first memory: what the page showed in the last hour (rare specials: two hours), kept so a
// pick prefers an item not shown lately, and kept across a reload in `store` (a `localStorage`-like
// object, or null for none). The one module that reads a wall clock: `nowMs` is the wall clock's ms,
// handed in by the wire. Pure otherwise: no DOM; a refused, full or corrupt store is ignored.
//
//   createMemory({ store })   `at(cat, item)` -> when the item was last shown, ms, or undefined; `pick(cat, ranked, nowMs, fit)` -> the item to show (the first of `ranked` not
//                             shown in the hour, else the least recently shown, the ranking breaking
//                             ties; with `fit`, a function of the item, the one that suits the music, by-ear.js
//                             `chosen`), `see(cat, item, nowMs)`, `fresh(cat, item, nowMs)` -> whether the
//                             item was not shown in the hour, `rareOk(cat, item, nowMs, roll)` ->
//                             whether a rare special may show (`roll` a number in [0, 1)): an item of
//                             `RARE` shows when it is `TUNING.rareAfterMs` after the last rare special
//                             (with none yet: after the memory's first use) and `roll <
//                             TUNING.rareChance`, and was not shown in `TUNING.rareKeepMs`; other
//                             items always. `load()`, `save()` (prunes by the latest time it was
//                             given), `size()` (entries)
//
//   recaller(memory, now)     `(cat, ranked, key, ahead, fit) => item`: the item of `ranked` the memory saw longest ago (the first
//                             one never shown), or with `fit` as `pick` says, seen now. A visit made `ahead` picks and holds it under its `key`; the live
//                             visit of that key takes what was held, any other picks anew
//
// Stored as JSON `{ v: 1, cats: { <cat>: { <item>: ms } }, rare: ms }` under `KEY`; entries older than
// the hour (rares: two hours) are dropped on a pick and a save.

import { RARE } from './state.js';
import { TUNING } from './surprise.js';
import { chosen, createTurns } from '../by-ear.js';

export const KEY = 'vg-memory-v1';

const isRare = (cat, item) => RARE[cat]?.includes(item) ?? false;

export function recaller(memory, now) {
  const held = new Map();
  return (cat, ranked, key, ahead = false, fit = null) => {
    const kept = held.get(cat);
    const item = kept?.key === key ? kept.item : memory.pick(cat, ranked, now(), fit);
    if (ahead) {
      held.set(cat, { key, item });
      return item;
    }
    held.delete(cat);
    memory.see(cat, item, now());
    return item;
  };
}

export function createMemory({ store = null } = {}) {
  /** category -> Map(item -> last shown, ms) */
  const cats = new Map();
  const turns = createTurns();
  let lastRare = null;
  let clock = 0;
  let started = null;

  const keep = (cat, item) => (isRare(cat, item) ? TUNING.rareKeepMs : TUNING.keepMs);
  const prune = (nowMs) => {
    for (const [cat, items] of cats) {
      for (const [item, at] of items) {
        if (nowMs - at > keep(cat, item)) items.delete(item);
        else if (at > nowMs) items.set(item, nowMs);
      }
      if (!items.size) cats.delete(cat);
    }
    if (lastRare !== null && nowMs - lastRare > TUNING.rareKeepMs) lastRare = null;
    else if (lastRare !== null && lastRare > nowMs) lastRare = nowMs;
  };
  const seenAt = (cat, item) => cats.get(cat)?.get(item);
  const isFresh = (cat, item, nowMs) => {
    const at = seenAt(cat, item);
    return at === undefined || nowMs - at > TUNING.keepMs;
  };
  return {
    store,
    at: seenAt,
    pick(cat, ranked, nowMs, fit = null) {
      if (!ranked.length) return undefined;
      clock = Math.max(clock, nowMs);
      started ??= nowMs;
      prune(nowMs);
      if (fit) return chosen(ranked, fit, (item) => turns.since(cat, item));
      let best = ranked[0];
      let bestAt = Infinity;
      for (const item of ranked) {
        const at = seenAt(cat, item);
        if (at === undefined) return item;
        if (at < bestAt) {
          bestAt = at;
          best = item;
        }
      }
      return best;
    },
    see(cat, item, nowMs) {
      clock = Math.max(clock, nowMs);
      started ??= nowMs;
      let items = cats.get(cat);
      if (!items) cats.set(cat, (items = new Map()));
      items.set(item, nowMs);
      turns.see(cat, item);
      if (isRare(cat, item)) lastRare = nowMs;
    },
    fresh: isFresh,
    rareOk(cat, item, nowMs, roll) {
      if (!isRare(cat, item)) return true;
      started ??= nowMs;
      // a time saved while the clock was ahead counts as now
      prune(nowMs);
      const at = seenAt(cat, item);
      if (at !== undefined && nowMs - at <= TUNING.rareKeepMs) return false;
      if (nowMs - (lastRare ?? started) < TUNING.rareAfterMs) return false;
      return roll < TUNING.rareChance;
    },
    load() {
      if (!store) return;
      try {
        const raw = store.getItem(KEY);
        if (!raw) return;
        const doc = JSON.parse(raw);
        if (!doc || doc.v !== 1 || typeof doc.cats !== 'object' || doc.cats === null) return;
        cats.clear();
        turns.clear();
        lastRare = Number.isFinite(doc.rare) ? doc.rare : null;
        for (const cat of Object.keys(doc.cats)) {
          const src = doc.cats[cat];
          if (typeof src !== 'object' || src === null) continue;
          const items = new Map();
          for (const item of Object.keys(src)) if (Number.isFinite(src[item])) items.set(item, src[item]);
          if (items.size) cats.set(cat, items);
          for (const [item] of [...items].sort((a, b) => a[1] - b[1])) turns.see(cat, item);
        }
      } catch {
        cats.clear();
        turns.clear();
        lastRare = null;
      }
    },
    save() {
      // a page closed before its first picture has shown nothing and heard no time: what is kept stands
      if (!store || !clock) return;
      try {
        prune(clock);
        const out = { v: 1, cats: {}, rare: lastRare };
        for (const [cat, items] of cats) out.cats[cat] = Object.fromEntries(items);
        store.setItem(KEY, JSON.stringify(out));
      } catch {
        // a refused or full store: the memory lives on in this page only
      }
    },
    size() {
      let n = 0;
      for (const items of cats.values()) n += items.size;
      return n;
    },
  };
}
