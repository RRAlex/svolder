/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What lies over the picture around a drop, for voidgarden-drop.mjs: a made-up song through the real director, live VJ, rhythm, song seam
// (proto/score.js), lenses, accents and cover lens, stepped in the page's order, and every pass written down with its beats after the
// drop. Deterministic, no page and no GPU. Not a test.
//
//   DENSE, HOUSE, FLAT    songs: a drop every 16 bars, one with two drops, one without any
//   playShow(song, { known, seed, level, each, press, seams, force })   `known` false: the VJ hears the song but makes no room for its drop. Returns
//                         `{ drops, passes, changes, turns, words, beats }`:
//     `drops`     `[{ no, at, pos, to }]`, the drops a drawn place plays (its acts': proto/act-row.js), in beats of the show; `to` the beat it was over
//     `passes`    `[{ name, of, from, to, drop, b, z }]`: the pass `name` (`lens:mosaic`, `hit:white`), `of` its kind (`lens`, `hit`, `moment`,
//                 `warp`, `journey`, `accent`, `cover`), on show from the beat `from` to the beat `to`, begun `b` and gone `z` beats after the
//                 drop number `drop` of the list (null: before the first)
//     `changes`   `[{ from, at, drop, b, z, by }]`: the changes of scene: begun `b` and made `z` beats after the drop, `by` which move
//     `words`     the VJ's own events as text, one a line, for two runs to be compared
import { part, playRhythm, songNamed, songOf } from './rhythm-songs.mjs';

const VG = new URL('../../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { ACTS } = await import(`${VG}proto/act-row.js`);
const { createScore } = await import(`${VG}proto/score.js`);
const { createLens } = await import(`${VG}layers/lens.js`);
const { createAccents } = await import(`${VG}layers/post.js`);
const { createCoverLens } = await import(`${VG}layers/cover-lens.js`);
const { createCadence } = await import(`${VG}vj/cadence.js`);
const { PLACES } = await import(`${VG}proto/places.js`);

const FOUR = 'x...x...x...x...';
const BACK = '....x.......x...';
const OFFS = '..x...x...x...x.';
const ROLL = 'x.x.x.x.x.x.x.x.';
const hit = { kick: FOUR, snare: BACK, hat: OFFS };
const round = () => [
  part('drop', 9, 0.27, { ...hit, deep: 26 }), part('break', 3, 0.05, { hat: OFFS, deep: 5 }), part('build', 4, 0.08, { to: 0.16, snare: ROLL, hat: ROLL }),
];

export const DENSE = songOf({
  bpm: 128,
  parts: [part('verse', 12, 0.12, hit), part('break', 4, 0.05, { hat: OFFS, deep: 5 }), part('build', 8, 0.08, { to: 0.16, snare: ROLL, hat: ROLL }), ...Array.from({ length: 9 }, round).flat()],
}, 'dense');
export const HOUSE = songNamed('house');
export const FLAT = songOf({ bpm: 122, parts: [part('intro', 8, 0.08, { kick: FOUR }), part('verse', 40, 0.15, hit), part('verse', 40, 0.17, hit)] }, 'flat');
export { part, songNamed, songOf };

/** The hits and moments of the camera and the edge's light: they lie over nothing. */
const BESIDE = new Set(['crash', 'roll', 'rise', 'flare', 'barcode', 'ca']);
const SEEN = 0.05;

export function playShow(song, { known = true, seed = 12.34, level = 1, each = null, press = null, seams = {}, force = null, ...options } = {}) {
  const score = createScore();
  const lens = createLens();
  const accents = createAccents({ cadence: createCadence() });
  const cover = createCoverLens();
  lens.reset(seed);
  accents.reset(seed);
  const out = { drops: [], passes: [], changes: [], turns: [], words: [], beats: 0 };
  const open = new Map();
  const now = new Set();
  const lensIn = { rung: 3, detail: 1 };
  let taken = 0;
  let change = null;
  let pos = 0;
  let last = null;
  let playing = null;
  let ready = false;
  const beatS = 60 / song.bpm;
  const seamsNow = () => ({ cover: true, wayOut: true, outside: true, score: ready ? score : null, ...(typeof seams === 'function' ? seams() : seams) });
  playRhythm(song, {
    seed, level, force, ...options, seams: seamsNow,
    begin(feed) {
      feed.director.state.places = Object.keys(PLACES);
      const { room } = feed.vj.V;
      if (!known) room.hear = () => room;
    },
    each({ t, dt, events, director, V, rhythm, values, raw, harmony, feed }) {
      press?.({ t, feed, since: playing ? pos - playing.pos : null });
      const frame = { dt, u: { time: t, loud: values.loud, light: level }, director, vj: V, rhythm: rhythm.out, events, cues: {}, live: { raw, harmony } };
      score.step(frame);
      ready = true;
      if (known) V.room?.hear(score);
      // the beats of the show go on whatever the count does; a drop is where the acts see it
      const from = last ?? 0;
      pos += dt / beatS;
      last = pos;
      const { drop } = score;
      if (drop.on && drop.no !== taken && (drop.sure || score.build > ACTS.built)) {
        taken = drop.no;
        playing = { no: drop.no, pos: pos - (score.pos - drop.pos), at: t, to: null };
        out.drops.push(playing);
      }
      if (playing && playing.to === null && !(drop.on && drop.no === taken)) playing.to = pos;
      const since = () => (playing ? { drop: out.drops.length - 1, b: pos - playing.pos } : { drop: null, b: null });

      // the picture's layers, as layers/post.js steps them
      const calm = level < 1;
      const section = director.section;
      if (!rhythm.out.hush) accents.onEvents(events, { section, bpm: director.bpm, t, calm, mute: false, room: V.room ?? null });
      accents.step(dt, V.room ?? null);
      lens.step(dt, {
        ...lensIn, section, bpm: director.bpm, energy: director.groove.energy, flat: values.flat ?? 0.2, flux: values.flux ?? 0, calm,
        entered: events.some((e) => e.type === 'section'), bar: events.some((e) => e.type === 'beat' && (e.beat ?? 0) % 4 === 0),
        kick: director.groove.kick, vj: V, events, rhythm: rhythm.out,
      });
      cover.step(dt, { events, lens: lens.state, live: true, calm, room: V.room ?? null });

      now.clear();
      if (V.hit.kind && !BESIDE.has(V.hit.kind)) now.add(`hit:${V.hit.kind}`);
      if (V.moment.kind && !BESIDE.has(V.moment.kind)) now.add(`moment:${V.moment.kind}`);
      if (V.warp.kind) now.add(`warp:${V.warp.kind}`);
      if (V.journey.kind) now.add(`journey:${V.journey.kind}`);
      for (const st of [lens.state, ...lens.slots]) if (st.amt > SEEN && st.name) now.add(`lens:${st.name}`);
      const levels = accents.levels();
      for (const name of Object.keys(levels)) if (!BESIDE.has(name) && levels[name] > SEEN) now.add(`accent:${name}`);
      if (cover.state.amt > SEEN) now.add('cover:lens');
      for (const name of now) if (!open.has(name)) open.set(name, { name, of: name.split(':')[0], from, to: null, ...since(), z: null });
      for (const [name, p] of open) {
        if (now.has(name)) continue;
        open.delete(name);
        end(p);
      }
      for (const e of events) {
        if (e.type === 'vj-warp' || e.type === 'vj-journey') change = { from, at: null, ...since(), z: null, by: e.kind };
        else if (e.type === 'reseed') { out.changes.push({ from, by: e.jump ? '?' : 'key', ...since(), ...(e.jump ? change : {}), at: pos, z: since().b, on: since().drop }); change = null; }
        if (e.type.startsWith('vj-') && e.type !== 'vj-accent') out.words.push(`${t.toFixed(2)} ${e.type} ${e.kind ?? e.part ?? e.item ?? e.name ?? e.effect ?? ''}`);
      }
      out.words.push(...[...now].map((name) => `${t.toFixed(2)} ${name}`));
      each?.({ t, dt, pos, b: since().b, playing: playing?.to === null ? playing : null, now, V, score, events, director, rhythm, lens, accents, cover, feed });
    },
  });
  function end(p) { p.to = pos; p.z = p.drop === null ? null : pos - out.drops[p.drop].pos; out.passes.push(p); }
  for (const p of open.values()) end(p);
  out.passes.sort((a, b) => a.from - b.from);
  out.beats = pos;
  return out;
}
