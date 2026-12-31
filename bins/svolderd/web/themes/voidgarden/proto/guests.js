/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The guests of the drawn places: a weather of the page's own (layers/atmosphere.js), paper lanterns or a flock of birds, that a visit to a place may take in. The
// music chooses: the guest whose call the song answers best as the place is made, and none where nothing answers well (about one visit
// in four). It is not there when the visit begins: it comes over some bars while the song still calls it, goes when the song turns away, and
// comes back with it. No place has the same guest twice running, nor do two places one after the other, nor is it the weather of the world shown before. With nothing heard the measures are the seed's own (./mood.js), so it decides.
//
//   GUEST               the numbers
//   CALLS               the guests and what in the music calls each: `by` in the measures of ./mood.js, as places among real songs; `build` when a build calls it louder still, `sooner` how far
//                       it goes before another that suits the song as well
//   GUESTS              which place takes which, each looked at there; `in` the one form a place takes it in (./forms.js), when it is only one, `out` one it does not go with
//   answerTo(name, mood)   how well the music answers a guest's call, 0 to 1
//   guestFor(place, seed, mood, { names, not })   the guest of the visit `seed` to `place`, or null: `names` the visit's two forms, `not` those that have
//                       just been
//   levelFor(name, mood, build)   how much of it the music wants now, 0 to 1
//   createGuests(ctx)   the page's: `of(place, seed, names, still)` the guest of a visit, the same however often it is asked; `begin(place, seed, names, still)`
//                       that visit is on show now; `step(dt, song)` a frame of it; `name`, `level` the one on show; `force(word)` as the address's
//   isGuestWord(word)   whether `word` is the debug word that brings one to every drawn place: `guest:snow`, `guest:none`

import { hashStr, mulberry } from '../rng.js';
import { TURN, fitOf } from './forms.js';
import { amongSongs, moodOf } from './mood.js';
import { MEETS, asksFor, letIn } from './mix.js';
import { clamp, smooth } from '../num.js';
import { askedWords } from '../address.js';

export const GUEST = Object.freeze({
  /** A guest is asked in when the song answers its call this well. */
  least: 0.63,
  /** On show, it is all there when the song answers this much better than `gone`, and gone at `gone`. */
  gone: 0.5,
  all: 0.61,
  /** What a full build adds to a call that a build makes louder. */
  build: 0.25,
  /** It comes and goes over so many bars. */
  over: 4,
  /** The visits whose guest is kept, so a visit made ahead and shown later has one and the same. */
  kept: 48,
});

const call = (by, more) => Object.freeze({ by: Object.freeze(by), ...more });
export const CALLS = Object.freeze({
  storm: call({ bass: 1, loud: 0.8 }, { build: true }),
  snow: call({ loud: 0.1, bright: 0.9 }),
  ash: call({ minor: 1, bright: 0, loud: 0.3 }),
  sandstorm: call({ loud: 1, hum: 0.9 }),
  lanterns: call({ tune: 1, loud: 0.2 }),
  birds: call({ tune: 1, bright: 1, loud: 0.7 }, { sooner: 0.08 }),
  noir: call({ minor: 1, bright: 0.1, loud: 0.8 }, { sooner: 0.08 }),
});

const takes = (...names) => Object.freeze(Object.fromEntries(names.map((name) => [name, Object.freeze({})])));
const OURS = Object.freeze({
  arches: takes('storm', 'snow', 'sandstorm', 'lanterns', 'birds'),
  clouds: takes('storm', 'snow', 'ash', 'lanterns'),
  garden: Object.freeze({ ...takes('snow', 'ash', 'lanterns'), storm: Object.freeze({ out: 'winter' }) }),
  grooves: takes('snow', 'ash', 'sandstorm'),
  pipes: takes('storm', 'snow', 'ash', 'lanterns', 'birds'),
  stairs: takes('storm', 'snow', 'sandstorm', 'lanterns'),
  waves: takes('storm', 'ash', 'sandstorm', 'lanterns', 'birds'),
  whirl: takes('storm', 'snow', 'lanterns'),
  library: Object.freeze({ snow: Object.freeze({ in: 'ruin' }), lanterns: Object.freeze({ in: 'ruin' }) }),
});
export const GUESTS = Object.freeze(Object.fromEntries([...new Set([...Object.keys(OURS), ...MEETS.noir])].map((place) => [
  place, Object.freeze({ ...OURS[place], ...(letIn('noir', place) ? takes('noir') : {}) }),
]).filter(([, them]) => Object.keys(them).length)));

const WORD = /^guest:([a-z]+)$/;
export const isGuestWord = (word) => { const m = WORD.exec(word); return Boolean(m) && (m[1] === 'none' || Object.hasOwn(CALLS, m[1])); };
const askedIn = (search) => askedWords(search).find(isGuestWord)?.slice(6) ?? null;

export const answerTo = (name, mood) => fitOf(CALLS[name].by, amongSongs(mood));

export function guestFor(place, seed, mood, { names = null, not = [] } = {}) {
  const random = mulberry(hashStr(`guest:${place}:${seed}`));
  let best = null;
  let most = GUEST.least;
  for (const [name, { in: form = null, out = null }] of Object.entries(GUESTS[place] ?? {})) {
    const lot = random() * TURN.alike;
    if (not.includes(name) || (form && !names?.includes(form)) || (out && names?.includes(out))) continue;
    const fit = answerTo(name, mood);
    const asks = fit + lot + (CALLS[name].sooner ?? 0);
    if (fit < GUEST.least || asks <= most) continue;
    best = name;
    most = asks;
  }
  return best;
}

export const levelFor = (name, mood, build = 0) => smooth((answerTo(name, mood) + (CALLS[name].build ? GUEST.build * build : 0) - GUEST.gone) / (GUEST.all - GUEST.gone));

export function createGuests(ctx) {
  let asked = askedIn(globalThis.location?.search);
  const kept = new Map();
  const last = new Map();
  let shown = null;
  let held = false;
  const holds = (place) => asksFor('noir') && Boolean(GUESTS[place]?.noir); // (the address keeps black and white there)
  const self = { name: null, level: 0 };
  self.of = (place, seed, names = null, still = false) => {
    if (!place) return null;
    if (asked !== null) return asked === 'none' ? null : asked;
    if (holds(place)) return 'noir';
    if (still) return guestFor(place, seed, moodOf(null, seed), { names });
    const key = `${place}:${seed}`;
    if (!kept.has(key)) {
      kept.set(key, guestFor(place, seed, moodOf(ctx.score, seed), { names, not: [last.get(place) ?? null, self.name, ctx.atmo?.name ?? null] }));
      if (kept.size > GUEST.kept) kept.delete(kept.keys().next().value);
    }
    return kept.get(key);
  };
  self.begin = (place, seed, names = null, still = false) => {
    const key = place ? `${place}:${seed}` : null;
    self.name = self.of(place, seed, names, still);
    self.level = still ? 1 : 0;
    held = holds(place);
    if (place && !still) last.set(place, self.name);
    // (when it comes round again it is a visit of its own, and may bring another)
    if (shown !== null && shown !== key && !still) kept.delete(shown);
    if (!still) shown = key;
    return self.name;
  };
  self.step = (dt, song) => {
    if (self.name === null || !song || song.quiet || song.held) return;
    const want = asked !== null || held ? 1 : levelFor(self.name, song.mood, song.build);
    const most = (dt * song.bps) / (GUEST.over * 4);
    self.level += clamp(want - self.level, -most, most);
  };
  self.force = (word) => { asked = word; };
  return self;
}
