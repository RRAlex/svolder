/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the browser keeps of the songs it has heard, so that a second play lands on the first beat (../proto/arc-known.js says what is heard and when it is believed).
// Only numbers: a song is found again by a short hash of its title, its artist and its length, and neither name is written anywhere. Nothing leaves the browser.
// Pure but for `store` (a `localStorage`-like object, or null for none): a refused, full or corrupt one is ignored, and the songs then live in this page alone.
//
//   createSongs({ store })   `get({ title, artist, length })` -> the record or null; `put(track, record)` keeps it as the newest (of a song another page wrote meanwhile the one
//                            that covers more stays), `load(beside)` drops everything where the key `beside` is gone from the storage (its owner cleared it), `clear()`, `size()`
//   covered(record)          the seconds of the song it knows
//
// A record: `{ len, cover: [[from, to]], parts: [{ at, key, back, sizes, beat, count, guest, rise, voices }], drops: [{ at, sizes, beat }], line }`, places in seconds, `beat` the seconds of a beat
// there, `back` whether it was heard as one that comes back, `sizes` how big the change is after two, four and eight beats, `count` the things on top by then that stay, `guest` whether the one that comes and goes was there (null in a record older than it), `line` a Uint8Array of how loud each tenth of a second is, 0 to 14
// (15: not heard). Stored as JSON in whole numbers under `PREFIX` and the hash, the order of the last plays under `ORDER`.

import { hashStr } from '../rng.js';

export const ORDER = 'vg-songs-v1';
export const PREFIX = 'vg-song-';
export const SONGS = Object.freeze({
  /** The songs kept; past them, and in a full storage, the one not heard for longest goes. */
  most: 200,
  /** A song longer than this (seconds) is not kept: a mix, an audiobook. */
  longest: 1200,
  /** The parts and the drops of one song. */
  parts: 64,
});
export const VOICE_NAMES = Object.freeze(['kick', 'snare', 'hats', 'bass', 'tune', 'loud']);
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const keyOf = ({ title, artist, length }, by = 0) => PREFIX + hashStr(`${title}\n${artist ?? ''}\n${Math.round(length) + by}`).toString(36);
export const covered = (rec) => rec.cover.reduce((sum, [a, b]) => sum + b - a, 0);
const c = (v) => Math.round(v * 100);

/** Three tenths of a second in two letters. */
function packLine(line) {
  let text = '';
  for (let i = 0; i < line.length; i += 3) { const v = (line[i] << 8) | ((line[i + 1] ?? 15) << 4) | (line[i + 2] ?? 15); text += LETTERS[v >> 6] + LETTERS[v & 63]; }
  return text;
}
function openLine(text, n) {
  const line = new Uint8Array(n).fill(15);
  for (let i = 0; i * 2 + 1 < text.length; i++) {
    const [a, b] = [LETTERS.indexOf(text[i * 2]), LETTERS.indexOf(text[i * 2 + 1])];
    if (a < 0 || b < 0) return null;
    const v = (a << 6) | b;
    for (let k = 0; k < 3; k++) if (i * 3 + k < n) line[i * 3 + k] = (v >> (8 - 4 * k)) & 15;
  }
  return line;
}

const pack = (rec) => JSON.stringify({
  v: 1, len: c(rec.len), cover: rec.cover.map(([a, b]) => [c(a), c(b)]),
  parts: rec.parts.slice(0, SONGS.parts).map((p) => [c(p.at), p.key, (p.back ? 1 : 0) + ((p.guest ?? null) === null ? 0 : p.guest ? 6 : 4), ...p.sizes.map(c), Math.round(p.beat * 1e4), p.count, ...VOICE_NAMES.map((k) => c(p.rise[k])), ...VOICE_NAMES.map((k) => c(p.voices[k]))]),
  drops: rec.drops.slice(0, SONGS.parts).map((d) => [c(d.at), ...d.sizes.map(c), Math.round(d.beat * 1e4)]),
  line: packLine(rec.line),
});
const numbers = (list, n) => Array.isArray(list) && list.length === n && list.every(Number.isFinite);
const inOrder = (list) => list.every((x, i) => !i || x.at >= list[i - 1].at);
const voices = (list) => Object.fromEntries(VOICE_NAMES.map((k, i) => [k, list[i] / 100]));
/** The record that `text` holds, or null for anything else. */
function open(text) {
  try {
    const doc = JSON.parse(text);
    if (doc?.v !== 1 || !(doc.len > 0 && doc.len <= c(SONGS.longest) + 100)) return null;
    if (![doc.cover, doc.parts, doc.drops].every(Array.isArray) || typeof doc.line !== 'string') return null;
    if (!doc.cover.length || !doc.cover.every((x) => numbers(x, 2)) || !doc.parts.every((x) => numbers(x, 20)) || !doc.drops.every((x) => numbers(x, 5))) return null;
    const line = openLine(doc.line, Math.ceil(doc.len / 10));
    const parts = doc.parts.map((p) => ({ at: p[0] / 100, key: p[1], back: (p[2] & 1) === 1, guest: p[2] & 4 ? (p[2] & 2) === 2 : null, sizes: [p[3] / 100, p[4] / 100, p[5] / 100], beat: p[6] / 1e4, count: p[7], rise: voices(p.slice(8, 14)), voices: voices(p.slice(14)) }));
    const drops = doc.drops.map((d) => ({ at: d[0] / 100, sizes: [d[1] / 100, d[2] / 100, d[3] / 100], beat: d[4] / 1e4 }));
    return line && inOrder(parts) && inOrder(drops) ? { len: doc.len / 100, cover: doc.cover.map(([a, b]) => [a / 100, b / 100]), parts, drops, line } : null;
  } catch {
    return null;
  }
}

export function createSongs({ store = null } = {}) {
  /** Key -> the text of a record, the one heard last at the end: what the storage refused, and what this page read or wrote last of the rest. */
  const own = new Map();
  const quiet = (does, or = null) => { try { return does(); } catch { return or; } };
  const read = (key) => quiet(() => store?.getItem(key) ?? null);
  const drop = (key) => quiet(() => store?.removeItem(key));
  /** The songs in the storage, the one heard longest ago first; one that the order does not name counts as older. */
  function order() {
    const list = quiet(() => JSON.parse(read(ORDER) ?? '[]'), []);
    const named = Array.isArray(list) ? list.filter((k) => typeof k === 'string' && k.startsWith(PREFIX)) : [];
    const there = quiet(() => Array.from({ length: store?.length ?? 0 }, (_, i) => store.key(i)).filter((k) => k?.startsWith(PREFIX)), []);
    return [...there.filter((k) => !named.includes(k)), ...named];
  }
  /** Writes the song as the newest; the oldest make room for it where the storage is full. */
  function write(key, text) {
    if (!store) return false;
    const list = order().filter((k) => k !== key);
    while (list.length >= SONGS.most) drop(list.shift());
    for (;;) {
      if (quiet(() => { store.setItem(key, text); store.setItem(ORDER, JSON.stringify([...list, key])); return true; }, false)) return true;
      if (!list.length) { drop(key); return false; }
      drop(list.shift());
    }
  }
  function find(track) {
    for (const by of [0, -1, 1]) {
      const key = keyOf(track, by);
      const text = read(key) ?? own.get(key);
      const rec = text ? open(text) : null;
      if (rec) return { key, text, rec };
    }
    return null;
  }
  return {
    get(track) {
      const hit = find(track);
      if (hit) own.set(hit.key, hit.text);
      return hit?.rec ?? null;
    },
    put(track, rec) {
      if (!(rec.len > 0 && rec.len <= SONGS.longest)) return false;
      const there = find(track);
      const key = there?.key ?? keyOf(track);
      let text = pack(rec);
      if (there && there.text !== own.get(key) && covered(there.rec) > covered(rec)) text = there.text;
      own.delete(key);
      own.set(key, text);
      if (own.size > SONGS.most) own.delete(own.keys().next().value);
      return write(key, text);
    },
    load(beside = null) {
      if (store && beside !== null && quiet(() => store.getItem(beside) === null, false)) this.clear();
    },
    clear() {
      for (const key of order()) drop(key);
      drop(ORDER);
      own.clear();
    },
    size: () => order().length,
  };
}
