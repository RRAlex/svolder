/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What a cable (vj/patch.js) does to a layer: the layer is handed the frame it always reads, with the music in it put
// in place by its cable. A cabled layer's kick, snare and hat hits are its cable's hits, its bass, mids and highs its
// cable's level over a rest that breathes with the loudness, and nothing else of the beat reaches it. The song's shape
// (sections, bars, the VJ's events) is everyone's. Pure, and nothing is allocated in a step.
//
//   CABLED              the layers (layers.js names) by the target whose cable they take
//   VIEW                the numbers
//   createViews()
//     mark(patch, events)      puts this step's hits of the cables into the step's `events`, as `patch` events (a
//                              skipped draw's events reach the next one, the hits with them)
//     frameFor(name, frame)    the frame of the target `name`: `frame` itself with no live patch (`frame.patch`) or no
//                              cable, else one reused object with `base` (the frame as it came) and `cabled` true
//     levelsFor(name, frame)   the numbers its shaders read (`frame.u`'s, or the cable's), once a draw
//     cameraFor(state)         `{ events, director }` for the rig
//     toneFor(frame)           `{ kick, energy }` for the picture's bloom, or null with no cable to the colours
//     rest                     0 to 1, to be set: how far the song's own loop has what the targets `PLAYED` move (tsl/pattern.js): their cables rest by that much
//     colourOf(frame)          how much of its grey the picture loses now, 0 to `VIEW.colour`

import { hostOfWorld } from '../proto/places.js';
import { clamp } from '../num.js';

/** The layers a cable moves. Others read the music as it is. */
export const CABLED = Object.freeze({
  land: 'ground', melt: 'ground', river: 'water', beacons: 'lights', hero: 'hero', particles: 'hero', liquid: 'blobs',
  city: 'windows', atmosphere: 'weather', veil: 'glass',
});

/** The targets whose layers pulse on each beat: with a cable they pulse on its hits. The others count bars by the beats. */
const BY_BEAT = Object.freeze(['water', 'windows', 'weather']);
const BY_BEAT_WORLDS = Object.freeze(['underwater', 'grid', 'data']);

export const VIEW = Object.freeze({
  /** A cabled level at rest (times the energy) and what the cable adds, for the bands and for the loudness. */
  rest: 0.28,
  span: 0.9,
  loudRest: 0.35,
  loudSpan: 0.65,
  /** The sky answers through its brightness alone, a quarter of the loudness: it takes more of it. */
  skyGain: 2.4,
  /** A peak of the music reaches a cabled layer only this close (beats) after one of its cable's hits. */
  peakBeats: 0.25,
  /** The size of a hit of the loud cable where a layer can show more than its usual most (the camera, the ground's band). */
  loudHit: 1.8,
  /** A hit of this size counts as a whole one for the weather, whose lightning strikes only on hard ones. */
  thunder: 0.45,
  /** How far the loudest colour hit lifts the saturation. */
  colour: 0.5,
  /** The lean of the trees at a whole hit. */
  bend: 1,
  /** How fast the trees follow their cable, going over and coming back, per second: wood, not a switch. */
  sway: Object.freeze([14, 5]),
});

const PLAYED = Object.freeze(['ground', 'world', 'sky', 'hero']);

export function createViews() {
  const views = {};
  const hits = {};
  const rests = (name) => (PLAYED.includes(name) ? api.rest : 0);
  const viewOf = (name) => {
    views[name] ??= {
      frame: {}, u: {}, events: [], director: {}, groove: {}, hits: [0, 0, 0],
      kick: { type: 'kick', amp: 0, gain: 1 }, snare: { type: 'snare', amp: 0, gain: 1 }, hat: { type: 'hat', amp: 0, gain: 1 },
      beat: { type: 'beat', beat: 0, bpm: 120 },
    };
    return views[name];
  };
  const camera = { events: null, director: null };
  const tone = { kick: 0, energy: 0 };
  let lean = 0;
  const has = (frame, name) => frame.patch?.live === true && frame.patch.cabled(name);
  /** The target whose cable moves `name` in this world: where the ground is the world's own walls, the world's. */
  const cableOf = (frame, name) => (name === 'ground' && !has(frame, 'ground') ? 'world' : name);

  /** The step's events as the target hears them. */
  function eventsInto(v, name, frame, byBeat) {
    const patch = frame.patch;
    const events = frame.events;
    const out = v.events;
    out.length = 0;
    const near = patch.sourceOf(name) === 'peaks' || patch.since(name) <= VIEW.peakBeats;
    for (let i = 0; events && i < events.length; i++) {
      const e = events[i];
      if (e.type === 'kick' || e.type === 'snare' || e.type === 'hat') continue;
      if (e.type === 'beat' && byBeat) continue;
      if (e.type === 'peak' && !near && e.explore !== true) continue;
      if (e.type === 'patch') {
        if (e.target !== name || rests(name) > 0) continue;
        const gain = patch.loud === name ? VIEW.loudHit : 1;
        const amp = name === 'weather' ? Math.min(1, e.amp / VIEW.thunder) : e.amp;
        v.kick.amp = amp;
        v.snare.amp = amp;
        v.hat.amp = amp;
        v.kick.gain = gain;
        v.snare.gain = gain;
        v.hat.gain = gain;
        out.push(v.kick, v.snare, v.hat);
        if (byBeat) {
          v.beat.beat = patch.count(name);
          v.beat.bpm = frame.director?.bpm ?? 120;
          out.push(v.beat);
        }
      }
      out.push(e);
    }
    return out;
  }

  /** The director's state with the groove the cable gives. */
  function directorInto(v, name, frame) {
    const patch = frame.patch;
    const director = frame.director;
    if (!director) return director;
    const d = Object.assign(v.director, director);
    d.groove = Object.assign(v.groove, director.groove);
    const now = patch.get(name) * (1 - rests(name));
    d.groove.kick = now;
    d.groove.snare = now;
    d.groove.hat = now;
    d.groove.down = 0;
    d.groove.gain = patch.loud === name ? VIEW.loudHit : 1;
    v.hits.fill(patch.count(name));
    d.hits = v.hits;
    return d;
  }

  function levelsInto(out, name, frame) {
    const patch = frame.patch;
    const u = frame.u;
    Object.assign(out, u);
    const now = patch.get(name) * (1 - rests(name));
    const from = patch.sourceOf(name);
    // the rest follows the loudness, slowly, and is gone in silence
    const energy = (frame.director?.groove?.energy ?? 0.3) * clamp((u.loud ?? 0) / 0.08);
    const band = Math.min(1.1, VIEW.rest * energy + VIEW.span * now);
    out.bass = band;
    out.mid = band;
    out.high = band;
    out.loud = VIEW.loudRest * energy + VIEW.loudSpan * now * (name === 'sky' ? VIEW.skyGain : 1);
    out.flux = 0.4 * now;
    out.peak = from === 'peaks' ? u.peak : 0;
    out.cent = from === 'bright' ? 0.2 + 0.6 * now : 0.45;
    out.l = from === 'right' ? VIEW.rest * energy : band;
    out.r = from === 'left' ? VIEW.rest * energy : band;
    out.bend = 0;
    return out;
  }

  const api = {
    rest: 0,
    mark(patch, events) {
      for (let i = 0; i < patch.shown.length; i++) {
        const name = patch.shown[i];
        const amp = patch.hit(name);
        if (!(amp > 0)) continue;
        hits[name] ??= { type: 'patch', target: name, amp: 0 };
        hits[name].amp = amp;
        events.push(hits[name]);
      }
    },
    frameFor(asked, frame) {
      const name = cableOf(frame, asked);
      if (!has(frame, name)) return frame;
      const v = viewOf(name);
      const out = Object.assign(v.frame, frame);
      out.base = frame;
      out.cabled = true;
      out.events = eventsInto(v, name, frame,
        BY_BEAT.includes(name) || (name === 'world' && BY_BEAT_WORLDS.includes(hostOfWorld(frame.director?.worldKind))));
      out.director = directorInto(v, name, frame);
      out.u = levelsInto(v.u, name, frame);
      return out;
    },
    levelsFor(asked, frame) {
      const name = cableOf(frame, asked);
      if (!has(frame, name)) return frame.u;
      const out = levelsInto(viewOf(name).u, name, frame);
      if (name === 'trees') {
        const to = VIEW.bend * frame.patch.get('trees');
        lean += (to - lean) * (1 - Math.exp(-(frame.dt ?? 0) * VIEW.sway[to > lean ? 0 : 1]));
        out.bend = lean;
      }
      return out;
    },
    cameraFor(state) {
      camera.events = state.events;
      camera.director = state.director;
      if (!has(state, 'camera')) return camera;
      const v = viewOf('camera');
      // the camera's cuts and breaths are the song's: its cable moves the punch and the bob
      camera.events = eventsInto(v, 'camera', state, false);
      for (let i = 0; i < state.events.length; i++) {
        if (state.events[i].type === 'peak' && !camera.events.includes(state.events[i])) camera.events.push(state.events[i]);
      }
      camera.director = directorInto(v, 'camera', state);
      camera.director.groove.down = state.director.groove.down;
      return camera;
    },
    toneFor(frame) {
      if (!has(frame, 'colours')) return null;
      tone.kick = frame.patch.get('colours');
      tone.energy = frame.director?.groove?.energy ?? 0.3;
      return tone;
    },
    colourOf(frame) {
      return has(frame, 'colours') ? VIEW.colour * frame.patch.get('colours') : 0;
    },
  };
  return api;
}
