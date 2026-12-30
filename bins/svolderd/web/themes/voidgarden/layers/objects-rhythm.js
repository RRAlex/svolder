/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The objects in a rhythm passage (vj/rhythm.js): things in the world that stand up on a hit and are gone on another, nearer
// than the music's own objects ever start. A passage has one of them that takes two places in turn, one on each side of the
// flight, and its turn brings another in the middle: the places are the rhythm, so the thing itself stays as it is. Pure: which, where and how large are functions of the song's seed, the passage's number and the voice's
// strength; nothing is allocated in a step. layers/objects-plan.js places and writes them.
//
//   PLAY_OBJECTS            the kinds a passage may take: made of the plan's own lights (nothing of theirs is ever compiled), with a
//                           shape that is whole at once and is found at once in a full picture (no thin or small ones)
//   castOf(h, no, fits)     the passage's two kinds
//   createObjectPlay(parts) `{ step(rhythm, worldKind), hush, leads, gone, owns(kind), size, popOf(kind), visOf(kind), reset() }`: `step` gives
//                           the cue that begins in this step (`{ kind, side, across, near, stay, k }`, `k` its drawing's seed) or null; `gone` the kind
//                           whose cue is over; `popOf` how large it is drawn (1 its size) and `visOf` how bright

import { LEADS, draw } from '../vj/rhythm.js';
import { strideOf } from '../num.js';

export const PLAY_OBJECTS = Object.freeze(['polyhedra', 'gyroscope', 'speakers', 'monolith', 'ledwall', 'searchlights']);
/** Each kind's size here against its usual one: each is about 25 units large, a third of the picture's height at that distance. */
const NEAR_SIZE = Object.freeze({
  polyhedra: 0.87, gyroscope: 1.25, speakers: 0.92, monolith: 0.85, ledwall: 1.35, searchlights: 0.6,
});

/** The passage's two kinds, the one that plays and its turn's: from an order of the song's own, so that none plays again until all
 * did; the turn's is one that plays three of its turns later. A thing leads every third passage. */
export function castOf(h, no, fits = () => true) {
  const len = PLAY_OBJECTS.length;
  const step = strideOf(len, draw(h, 1, 50));
  const first = Math.floor(draw(h, 2, 50) * len);
  const own = Math.floor(no / LEADS.length);
  const out = [];
  for (const from of [own, own + 3]) {
    let kind = null;
    for (let i = 0; i < len && kind === null; i++) {
      const next = PLAY_OBJECTS[(first + (from + i) * step) % len];
      if (fits(next) && next !== out[0]) kind = next;
    }
    out.push(kind ?? out[0] ?? PLAY_OBJECTS[0]);
  }
  return out;
}

export function createObjectPlay({ ready = PLAY_OBJECTS, fits = () => true } = {}) {
  const own = { no: -1, hash: 0, cast: null, world: null, n: -1, kind: null, amp: 0 };
  const cue = {
    kind: null, side: 1, across: 0.3, near: 60, stay: 1, k: 1,
  };
  const play = {
    hush: false,
    leads: false,
    gone: null,
    owns: (kind) => own.kind === kind,
    /** How much larger the piece is drawn where it stands (layers/objects-plan.js `placeCue`). */
    size: 1,
    popOf: (kind) => (own.kind === kind ? Math.max(0.01, own.amp) * NEAR_SIZE[kind] * play.size : 1),
    visOf: (kind) => (own.kind === kind ? Math.min(1, own.amp * 1.6) : 0),
    reset() {
      own.no = -1; own.n = -1; own.kind = null; own.amp = 0;
      play.hush = false;
      play.leads = false;
      play.gone = null;
    },
    step(rhythm, worldKind) {
      play.gone = null;
      play.hush = rhythm?.hush === true;
      let voice = null;
      if (rhythm?.on) for (const v of rhythm.voices) if (v.lead === 'objects') voice = v;
      play.leads = play.hush && voice !== null;
      if (voice === null || voice.n < 0) {
        if (own.kind !== null) play.gone = own.kind;
        own.kind = null;
        own.n = -1;
        return null;
      }
      if (own.no !== rhythm.no || own.hash !== rhythm.hash) {
        own.no = rhythm.no;
        own.hash = rhythm.hash;
        own.cast = castOf(rhythm.hash, rhythm.no, (k) => ready.includes(k) && fits(k, worldKind));
        own.n = -1;
      }
      own.amp = voice.amp;
      if (voice.n === own.n) return null;
      own.n = voice.n;
      const kind = own.cast[voice.look === 2 ? 1 : 0];
      if (own.kind !== null && own.kind !== kind) play.gone = own.kind;
      own.kind = kind;
      const flip = draw(own.hash, own.no, 70) < 0.5 ? -1 : 1;
      cue.kind = kind;
      cue.side = voice.look === 0 ? -flip : flip;
      cue.across = voice.look === 2 ? 0.02 : 0.3 + 0.1 * draw(own.hash, own.no, 71 + voice.look);
      cue.near = voice.look === 2 ? 62 : 54;
      cue.stay = voice.stay;
      cue.k = Math.floor(draw(own.hash, own.no, 74) * 1e6) + 1;
      return cue;
    },
  };
  return play;
}
