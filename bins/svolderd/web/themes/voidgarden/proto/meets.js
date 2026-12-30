/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// When the page's own things come to a drawn land (./mix-stand.js has where they stand and what they play there), and when they go. The song decides: what its
// drums, its voices and its key are like in the last bars, the part it is in, and which voice stands out of what is usual now. The seed parts two that suit
// it as well as each other. One is there at a time, and it is the big thing of the scene: the weather of the visit (./guests.js) goes back for it, a city sends
// it away altogether, and it goes back itself while a light that leads or a big show has the picture. A visit in black and white (./guests.js too) has none.
//
// One comes when the music calls it, at the visit's start, at a change of part, when another voice takes the lead or with a new phrase; on a drop within a beat, else over
// two bars; the land is seen alone first. It stays eight bars at the least and goes when its music has gone, or gives its turn to another that is called after sixteen. A song has a kind of its own (light, a
// city, fire): what came first comes sooner in its other scenes, and the next song is slow to take it up. No land has the same one in two visits running.
//
//   MEET                the numbers
//   VOICES, createVoices()   the parts of the sound, low to high, and which stands out: `{ lead, step(beats, bins) }`, `lead` one of `VOICES` or null
//   CALLS               what can come: `{ place, thing, kind, by, voice, parts, in }`: the land, its thing in ./mix.js, the kind a song keeps, the measures of ./mood.js,
//                       as places among real songs, it suits, the voice that calls it, what each part adds, and the builds of the land it needs
//   answerTo(name, song, lead)   how well the song answers a call
//   reasonOf(name, song, lead)   the same in words
//   createMeets(ctx)    the page's: `begin(place, seed, forms, guest, still)` that visit is on show now, `step(dt, song, { bins, busy })` a frame of it, `level(name)` how
//                       much of one is there, 0 to 1, `name` the one on show or null, `air` how much of the weather it leaves, `said` why the last one came

import { hashStr, mulberry } from '../rng.js';
import { fitOf } from './forms.js';
import { asksFor, letIn } from './mix.js';
import { amongSongs } from './mood.js';
import { clamp } from '../num.js';

export const MEET = Object.freeze({
  /** One comes when the song answers its call this well, and goes when it falls under `gone`. */
  least: 0.74,
  gone: 0.52,
  /** Another takes its place when it is called so much louder. */
  over: 0.06,
  /** The bars a land is seen alone first, where no drop falls. */
  first: 2,
  /** The bars it stays at the least and before another may have its turn; the bars it comes and goes over, and the beats on a drop. */
  keep: 8,
  most: 16,
  slow: 2,
  hit: 1,
  /** What the voice that calls it adds, the song's own kind, what the last song's loses, and the most the seed adds. */
  voice: 0.1,
  own: 0.05,
  worn: 0.08,
  lot: 0.04,
  /** What is left of it while something else has the picture, and over how many bars it goes back. */
  aside: 0.3,
  /** The weather while it is there. */
  air: 0.3,
});

export const VOICES = Object.freeze(['low', 'middle', 'high']);
const SPAN = Object.freeze([[0, 10], [10, 32], [32, 64]]);
/** The beats a voice is held against, the beats it is evened out over, how far it must stand out of what is usual to lead, how much more another needs to take the
 * lead from it, and for how many beats it keeps it. */
const EAR = Object.freeze({ usual: 32, even: 2, out: 1.04, over: 0.12, stays: 4 });

const { abs, exp, floor, max } = Math;

export function createVoices() {
  const now = [0, 0, 0];
  const usual = [0, 0, 0];
  const self = { lead: null };
  let since = 0;
  self.reset = () => { now.fill(0); usual.fill(0); self.lead = null; since = 0; };
  self.step = (beats, bins) => {
    if (!bins || !(beats > 0)) return self;
    let best = 0;
    const stands = VOICES.map((_, i) => {
      const [from, to] = SPAN[i];
      let sum = 0;
      for (let k = from; k < to; k++) sum += bins[k];
      const v = sum / (to - from);
      now[i] += (v - now[i]) * (1 - exp(-beats / EAR.even));
      usual[i] += (v - usual[i]) * (1 - exp(-beats / EAR.usual));
      const out = now[i] > 0.04 ? now[i] / max(usual[i], 0.04) : 0;
      return out + (VOICES[i] === self.lead ? EAR.over : 0);
    });
    for (let i = 1; i < 3; i++) if (stands[i] > stands[best]) best = i;
    since += beats;
    const next = stands[best] > EAR.out ? VOICES[best] : null;
    if (next !== self.lead && (since >= EAR.stays || self.lead === null)) { self.lead = next; since = 0; }
    return self;
  };
  return self;
}

const call = (of) => Object.freeze({ in: null, ...of, by: Object.freeze(of.by), parts: Object.freeze(of.parts) });
export const CALLS = Object.freeze({
  organ: call({ place: 'pipes', thing: 'beacons', kind: 'light', by: { tune: 0.95, minor: 0.8 }, voice: 'high', parts: { break: 0.06, build: 0.04 } }),
  town: call({ place: 'pipes', thing: 'city', kind: 'city', by: { bass: 1, loud: 0.9 }, voice: 'low', parts: { drop: 0.1, break: -0.2 } }),
  strings: call({ place: 'arches', thing: 'beacons', kind: 'light', by: { tune: 0.9, dense: 0.1 }, voice: 'high', parts: { break: 0.06 } }),
  lamps: call({ place: 'arches', thing: 'beacons', kind: 'light', by: { loud: 0.9, dense: 0.9 }, voice: 'low', parts: { drop: 0.1, build: 0.05, break: -0.2 } }),
  shafts: call({ place: 'stairs', thing: 'beacons', kind: 'light', by: { bright: 0.8, dense: 0.6 }, voice: 'high', parts: { drop: 0.06 }, in: Object.freeze(['broken']) }),
  rows: call({ place: 'grooves', thing: 'city', kind: 'city', by: { bass: 0.8, loud: 0.8, dense: 0.6 }, voice: 'low', parts: { drop: 0.1, groove: 0.08, break: -0.2 }, in: Object.freeze(['hills']) }),
  fire: call({ place: 'grooves', thing: 'fire', kind: 'fire', by: { loud: 0.9, tune: 0.9 }, voice: 'middle', parts: { build: 0.08, drop: 0.06 }, in: Object.freeze(['hills', 'canyon']) }),
});

export const answerTo = (name, song, lead = null, mood = amongSongs(song.mood)) => fitOf(CALLS[name].by, mood) + (CALLS[name].parts[song.part] ?? 0) + (lead !== null && lead === CALLS[name].voice ? MEET.voice : 0);

const WORDS = Object.freeze({
  bass: ['little bass', 'much bass'], bright: ['a dull sound', 'a bright sound'], dense: ['few drums', 'dense drums'], loud: ['soft', 'loud'], tempo: ['slow', 'fast'],
  minor: ['major', 'minor'], tune: ['little tune', 'a clear tune'], hum: ['short bass', 'long bass notes'],
});
const PARTS = Object.freeze({ quiet: 'no beat', groove: 'the groove', build: 'a build', drop: 'a drop', break: 'a break' });
export function reasonOf(name, song, lead = null) {
  const { by, voice, parts } = CALLS[name];
  const mood = amongSongs(song.mood);
  const said = Object.keys(by).filter((key) => abs(mood[key] - by[key]) < 0.3).map((key) => WORDS[key][by[key] > 0.5 ? 1 : 0]);
  if (lead === voice) said.push(`the ${voice} voice stands out`);
  if (parts[song.part] > 0) said.push(PARTS[song.part]);
  return said.join(', ') || PARTS[song.part];
}

export function createMeets(ctx) {
  const names = Object.keys(CALLS);
  const levels = Object.fromEntries(names.map((name) => [name, 0]));
  const last = new Map(); // by the land: what its last visit had
  const voices = createVoices();
  const s = { place: null, seed: 0, forms: null, alone: false, had: new Set(), here: 0, bars: 0, beat: null, part: null, lead: null, drop: 0, song: null, lots: {}, way: 1, fast: false, due: false };
  const own = { now: null, last: null };
  const self = { name: null, air: 1, said: null };
  const formNow = (song) => s.forms?.[song.form > 0.5 ? 1 : 0] ?? null;
  const fits = (name, song) => {
    const c = CALLS[name];
    return c.place === s.place && letIn(c.thing, c.place) && (!c.in || c.in.includes(formNow(song)));
  };
  const loudness = (name, song) => {
    const { kind } = CALLS[name];
    return answerTo(name, song, voices.lead) + s.lots[name] + (kind === own.now ? MEET.own : 0) - (kind === own.last && own.now !== kind ? MEET.worn : 0);
  };

  self.level = (name) => levels[name] ?? 0;
  self.begin = (place, seed, forms = null, guest = null, still = false) => {
    if (s.place && s.had.size) last.set(s.place, s.had);
    else if (s.place) last.delete(s.place);
    const random = mulberry(hashStr(`meet:${place}:${seed}`));
    Object.assign(s, { place, seed, forms, alone: guest === 'noir' || still, had: new Set(), here: 0, bars: 0, beat: null, part: null, lead: null, way: 1, fast: false, due: true });
    for (const name of names) { levels[name] = 0; s.lots[name] = random() * MEET.lot; }
    self.name = null;
    self.said = null;
    self.air = 1;
    // (what the address asks for is there from the first frame)
    for (const name of names) if (CALLS[name].place === place && asksFor(CALLS[name].thing, name)) { levels[name] = 1; self.name = name; s.alone = true; }
  };

  /** The one the song calls the loudest now, among those that may come. */
  function best(song) {
    let [found, most] = [null, MEET.least];
    for (const name of names) {
      if (!fits(name, song) || name === self.name || s.had.has(name) || last.get(s.place)?.has(name)) continue;
      const v = loudness(name, song);
      if (v > most) { most = v; found = name; }
    }
    return [found, most];
  }
  function takes(name, song) {
    self.name = name;
    s.bars = 0;
    if (name === null) return;
    s.had.add(name);
    s.fast = song.part === 'drop' && song.pos - song.drop.pos < 4;
    own.now ??= CALLS[name].kind;
    self.said = reasonOf(name, song, voices.lead);
  }

  self.step = (dt, song, { bins = null, busy = false } = {}) => {
    if (!song || !(dt > 0) || song.held) return;
    if (song.songs !== s.song) { if (s.song !== null) { own.last = own.now; own.now = null; } s.song = song.songs; voices.reset(); }
    const beats = dt * song.bps;
    if (!song.quiet) voices.step(beats, bins);
    if (!s.place || s.alone || song.quiet) return;
    s.bars += beats / 4;
    s.here += beats / 4;
    const beat = floor(song.pos + 1e-3);
    if (beat !== s.beat) {
      const one = beat % 4 === 0;
      const turned = s.part !== null && song.part !== s.part;
      const fell = song.drop.no !== s.drop;
      const voice = voices.lead !== s.lead;
      const may = fell || (s.here >= MEET.first && (s.due || turned || (one && (voice || song.bar % 4 === 0))));
      s.beat = beat;
      if (one || turned) s.lead = voices.lead;
      s.part = song.part;
      s.drop = song.drop.no;
      if (may) s.due = false;
      if (self.name !== null && !fits(self.name, song)) takes(null, song);
      if (may) {
        const here = self.name === null ? 0 : loudness(self.name, song);
        const [next, most] = best(song);
        if (self.name === null) { if (next) takes(next, song); } else if (s.bars >= MEET.keep || fell) {
          if (next && (most > here + MEET.over || s.bars >= MEET.most)) takes(next, song);
          else if (here < MEET.gone) takes(null, song);
        }
      }
    }
    const pace = beats / (s.fast ? MEET.hit : MEET.slow * 4);
    s.way = clamp(s.way + (busy ? -1 : 1) * (beats / 4), MEET.aside, 1);
    for (const name of names) {
      const want = name === self.name ? s.way : 0;
      // (what goes, goes at its own pace; the next one comes as it does)
      levels[name] += clamp(want - levels[name], name === self.name && s.way < 1 ? -beats / 4 : -beats / (MEET.slow * 4), pace);
    }
    const there = self.name === null ? 0 : levels[self.name];
    self.air = 1 - there * (1 - (CALLS[self.name]?.kind === 'city' ? 0 : MEET.air));
  };
  return self;
}
