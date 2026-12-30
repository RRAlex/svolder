/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The patch bay: which sound moves which part of the scene. On one side the sounds (`SOURCES`), on the other what can
// move (`TARGETS`); each scene draws its own cables between them and keeps them for its life, one of them the loud one.
// A stretch of the song that comes back (vj/song.js) brings its cables and its colours back, a little stronger. Chord
// and key changes (vj/harmony.js) turn the colours among the track's own. Pure: no DOM, no clock, seeded hashes only,
// nothing allocated in a step; the same song gives the same cables at any step rate.
//
//   PATCH                 the numbers
//   SOURCES, TARGETS      the two sides, by name
//   WEATHERS              the atmospheres that answer the music (the `weather` target shows only with one of them)
//   LOOKS                 the turns of the three bright colours, `[a, b, accent]` as indices of (light, second, accent)
//   shownIn(kind, facts)  the targets a scene of world `kind` shows; `facts`: `{ off, wet, city, blobs, weather, drawn }` (`drawn`: a drawn place)
//   voiceOf(left, right)  how loud the middle of the stereo image is in the voice's range, from the two sides' bands
//   patchWord(word)       `{ off }`, `{ recable }` or `{ source, target }` of a `patch:` debug word, or null
//   createPatch({ seed, force })
//     plug({ seed, song, shown, scene, lead })   draws the cables of a scene (`song`: song.js's result; a section that is
//                         back gets its own, once each time it comes back), `scene` the number its colours are led by;
//                         `lead` leads them whatever the section kept
//     back({ seed, song })   the section on show has just come back: the running scene takes its colours and its strength at
//                         once, its cables only while the scene is young (`PATCH.young`), else the next scene does
//     step(dt, { values, voice, events, harmony, song, part, tension, level, bpm, quiet })   `quiet`: silent, paused, muted
//     get(target)         0 to 1: how far the target is moved now (0 for one with no cable)
//     hit(target)         the size of the hit that reached the target in this step, 0 for none
//     count(target)       the hits so far; `since(target)` the beats since the last one
//     cabled(target), sourceOf(target), loud, words(), signature; `live` is the feed's to set
//     leadOf(song, scene) the scene whose colours lead when a scene starts now: the section's when it is just back, else `scene`
//     colour              `{ turn, scene, rate }`: the look (`LOOKS`), the scene that leads the colours, and how fast
//                         they move now (per second; 0: the scene's own ease)
//     reset()             a new track: the sections, the key and the counts are forgotten, the last scenes are not

import { hashStr, mulberry } from '../rng.js';
import { clamp, near as nearTo } from '../num.js';

/** Every number is a proposal. Lengths in beats follow the tempo. */
export const PATCH = Object.freeze({
  /** The share of a scene's cables one source may have. */
  share: 1 / 3,
  /** The share of its cables a scene may have in common with any of the last `memory` scenes. */
  alike: 0.5,
  memory: 4,
  /** How near a sound and a thing must stand on the low-to-high line to lean to each other, and the weight every pair has. */
  near: 0.25,
  stray: 0.16,
  /** The weight left to a hit that is not heard (under `heardHits` in the last 16 to 32 beats): for the loud cable, which
   * would show nothing, and for the others, which may wait for the drop. */
  unheard: 0.04,
  waiting: 0.3,
  heardHits: 4,
  /** The strength of the loud cable and the range of the others; a returning section's strength multiplies them, up to `most`. */
  loud: 0.8,
  others: Object.freeze([0.35, 0.6]),
  most: 1.25,
  /** A section that is back changes the cables of the running scene only while that is younger than this (beats): later a
   * viewer has learned them. */
  young: 32,
  /** The least of a soft hit, as a share of a hard one. */
  soft: 0.6,
  /** A level's own range is learned over this long (s) and is never read as narrower than `span`. */
  rangeS: 8,
  span: 0.15,
  attack: 18,
  release: 6,
  /** The tension lets go over this many beats after its drop. */
  letGo: 8,
  /** A level that drives hits: one hit when it rises past `rise[1]`, the next only after it was under `rise[0]`. */
  rise: Object.freeze([0.4, 0.62]),
  gapBeats: 0.5,
  /** Calm: the strength, and how much longer everything takes to fall. */
  calm: 0.7,
  calmSlow: 1.5,
  /** A colour turn takes about this many beats (Calm: `calmTurn`). */
  turn: 1,
  calmTurn: 4,
  /** The colours turn with the harmony's slow movement: at most once in `apart` beats (two bars), and only for a chord that
   * stays `stay[0]` beats, now or the last time it was held; when none has for twice that long, half a bar (`stay[1]`) will do. */
  apart: 8,
  stay: Object.freeze([3, 1.75]),
  /** They turn only while a chord was heard for this share of about the last `chordBeats`: one voice alone names a few. */
  chords: 0.5,
  chordBeats: 16,
  /** The sections of a track that are remembered. */
  sections: 64,
});

/** The sounds. `at`: low and heavy (0) to high and small (1); `w`: how often it is drawn; `loud`: how often for the loud
 * cable (0: never, it moves too seldom or too slowly to be seen within a few bars). */
const source = (kind, at, w, loud, words) => Object.freeze({
  kind, at, w, loud, words,
});
export const SOURCES = Object.freeze({
  kick: source('pulse', 0.05, 1, 1, 'kick'),
  bass: source('level', 0.12, 1, 0.9, 'bass'),
  tension: source('level', 0.25, 0.35, 0, 'tension'),
  peaks: source('pulse', 0.3, 0.35, 0, 'peaks'),
  chord: source('pulse', 0.4, 0.45, 0, 'chord change'),
  left: source('level', 0.45, 0.35, 0.25, 'left side'),
  voice: source('level', 0.5, 0.8, 0.6, 'voice'),
  snare: source('pulse', 0.55, 1, 1, 'snare'),
  right: source('level', 0.6, 0.35, 0.25, 'right side'),
  bright: source('level', 0.85, 0.5, 0, 'brightness'),
  hats: source('pulse', 0.95, 1, 0.6, 'hats'),
});

/** What moves. `at` and `loud` as the sounds'; `beats`: how long a hit takes to fall. The melting ground takes the
 * ground's cable, the swarm round the centre piece the centre piece's. */
const target = (at, loud, beats, words) => Object.freeze({
  at, loud, beats, words,
});
export const TARGETS = Object.freeze({
  ground: target(0.1, 1, 1.2, 'lights the ground'),
  trees: target(0.35, 1, 1.5, 'bends the trees'),
  plants: target(0.7, 0.4, 1, 'lights the plants'),
  water: target(0.3, 0.8, 1, 'ripples the water'),
  sky: target(0.45, 0, 2, 'brightens the sky'),
  weather: target(0.6, 0, 1, 'stirs the weather'),
  lights: target(0.55, 1, 0.8, 'drives the lights'),
  windows: target(0.9, 0.9, 0.8, 'runs over the windows'),
  hero: target(0.25, 0, 1, 'pushes the centre piece'),
  blobs: target(0.2, 0, 1, 'squeezes the blobs'),
  world: target(0.2, 1, 1, 'moves the world'),
  colours: target(0.5, 0.4, 1.5, 'deepens the colours'),
  camera: target(0.05, 0.7, 0.8, 'punches the camera'),
  glass: target(0.8, 0, 0.8, 'shakes the lenses'),
});

export const SOURCE_NAMES = Object.freeze(Object.keys(SOURCES));
export const TARGET_NAMES = Object.freeze(Object.keys(TARGETS));
const LEVELS = SOURCE_NAMES.filter((s) => SOURCES[s].kind === 'level');
/** The events that are hits of a source. */
const HIT_OF = Object.freeze({
  kick: 'kick', snare: 'snare', hat: 'hats', peak: 'peaks',
});

export const WEATHERS = Object.freeze(['storm', 'neonrain', 'blacklight']);

/** The first is the track's colours as they are; each turn gives the same three colours other places. */
export const LOOKS = Object.freeze([
  Object.freeze([0, 1, 2]), Object.freeze([2, 0, 1]), Object.freeze([1, 2, 0]),
  Object.freeze([0, 2, 1]), Object.freeze([2, 1, 0]), Object.freeze([1, 0, 2]),
]);

/** The look of a chord by its root's distance from the key's in fifths (0: home): the common chords of a major key (one,
 * two, three, four, five, six) and of a minor one each have a look of their own. */
const LOOK_OF_FIFTHS = Object.freeze([0, 1, 3, 5, 4, 2, 3, 1, 3, 5, 4, 2]);

const HIDES = Object.freeze({
  ground: 'land', trees: 'flora', plants: 'flora', water: 'river', sky: 'sky', lights: 'beacons', hero: 'hero',
});

export function shownIn(kind, {
  off = [], wet = true, city = false, blobs = false, weather = false, drawn = false,
} = {}) {
  return TARGET_NAMES.filter((t) => {
    if (HIDES[t] && off.includes(HIDES[t])) return false;
    if (t === 'water') return wet;
    if (t === 'windows') return city;
    if (t === 'blobs') return blobs;
    if (t === 'weather') return weather;
    // in the tunnel and the grid the ground is the world's own walls and lines, and the mirror is the ground seen twice
    if (t === 'ground' && (kind === 'tunnel' || kind === 'grid')) return false;
    // (a drawn place plays the song itself, part by part: a cable would move next to nothing there)
    if (t === 'world') return !drawn && kind !== 'ground' && kind !== 'mirror';
    return true;
  });
}

/** The bands of 300 Hz to 3.4 kHz (24 an octave from 20 Hz). */
const VOICE_BANDS = Object.freeze([94, 177]);

export function voiceOf(left, right) {
  let sum = 0;
  for (let i = VOICE_BANDS[0]; i <= VOICE_BANDS[1]; i++) {
    const l = left[i];
    const r = right[i];
    sum += Math.max(0, Math.min(l, r) - 2 * Math.abs(l - r));
  }
  return clamp(sum / (VOICE_BANDS[1] - VOICE_BANDS[0] + 1));
}

export function patchWord(word) {
  if (word === 'patch:off') return { off: true };
  if (word === 'patch:recable') return { recable: true };
  const m = /^patch:(\w+)>(\w+)$/.exec(word ?? '');
  if (!m || !Object.hasOwn(SOURCES, m[1]) || !Object.hasOwn(TARGETS, m[2])) return null;
  return { source: m[1], target: m[2] };
}

export function createPatch({ seed = 0, force = null } = {}) {
  // what each source gives now: the hit of this step, the level (0 to 1), its learned range, whether it may hit again
  const now = {};
  for (const s of SOURCE_NAMES) {
    now[s] = {
      hit: 0, level: 0, lo: 0, hi: 0, fresh: true, armed: true, gap: 99, seen: 0, before: 0,
    };
  }
  // each target's cable: its source (null: none), its strength, what a hit left of itself, the hits
  const cables = {};
  for (const t of TARGET_NAMES) {
    cables[t] = {
      source: null, amp: 0, loud: false, env: 0, value: 0, hit: 0, count: 0, since: 99,
    };
  }
  const colour = { turn: 0, scene: 0, rate: 0 };
  // the look: its step for the chord and for the key, the first chord heard, the beats since it last turned, the chord it
  // stands for (0 to 23) and how much of the last beats had a chord
  const key = {
    step: 0, base: 0, home: null, beats: PATCH.apart, shown: -1, heard: 0,
  };
  // the chord that sounds and how long it has, and how long each stayed the last time
  const chord = { now: -1, beats: 0 };
  const stayed = new Float64Array(24);
  // the last scenes' cables (`target>source` lists, newest last) and the sections': section -> { cables, scene }
  const last = [];
  const sections = new Map();
  let shown = [];
  let loud = null;
  let section = null;
  // the return a scene has taken: the section, how often it had been heard then, and whether its cables came with it
  const spent = { section: null, times: 0, cables: false };
  // how long the scene on show runs, in beats
  let age = 0;
  let plugs = 0;
  let beats = 0;

  /** How much a source's weight counts: all of it for a level, a hit that is heard, or before the music has told. A chord
   * change has to have been heard once, and so have the peaks: many tracks have neither. */
  const heard = (s, less) => {
    if (SOURCES[s].kind === 'level') return 1;
    const hits = now[s].seen + now[s].before;
    if (s === 'chord') return hits > 0 ? 1 : 0;
    if (beats < 16) return 1;
    return s === 'peaks' ? Math.min(hits, 1) : hits >= PATCH.heardHits ? 1 : less;
  };

  const lean = (s, t) => {
    const d = (SOURCES[s].at - TARGETS[t].at) / PATCH.near;
    return PATCH.stray + Math.exp(-d * d);
  };

  /** One of `names` by `weight(name)`, from the unit number `u`; null when nothing has a weight. */
  function pick(names, weight, u) {
    let total = 0;
    for (const n of names) total += weight(n);
    if (!(total > 0)) return null;
    let at = u * total;
    for (const n of names) {
      at -= weight(n);
      if (at < 0) return n;
    }
    return names.findLast((n) => weight(n) > 0);
  }

  /** A set of cables for `list`: `[[target, source, strength]]`, the loud one first. `kept` is a remembered set whose
   * cables are taken where the scene shows their target; `n` numbers the tries of one scene. */
  function draw(list, from, n, kept) {
    const r = mulberry(hashStr(`patch:${from}:${n}`));
    const cap = Math.max(1, Math.floor(list.length * PATCH.share + 1e-9));
    const used = {};
    const out = [];
    const lay = (t, s, amp) => {
      used[s] = (used[s] ?? 0) + 1;
      out.push([t, s, amp]);
    };
    const was = kept ? kept.cables.filter(([t]) => list.includes(t)) : [];
    const first = kept?.cables[0] ?? null;
    const avoid = kept ? [] : last.map((l) => l[0]);
    const u = [r(), r()];
    const lead = first && list.includes(first[0]) ? first[0] : pick(list, (t) => TARGETS[t].loud, u[0]) ?? list[0];
    lay(lead, first ? first[1] : pick(SOURCE_NAMES,
      (s) => (avoid.includes(`${lead}>${s}`) ? 0 : SOURCES[s].loud * lean(s, lead) * heard(s, PATCH.unheard)), u[1]), PATCH.loud);
    // the others in a seeded order, so no target is always the one left with what the share allows
    const rest = list.filter((t) => t !== lead).map((t) => [r(), t]).sort((a, b) => a[0] - b[0]);
    for (const [t, s, amp] of was) if (t !== lead && (used[s] ?? 0) < cap) lay(t, s, amp);
    for (const [, t] of rest) {
      const a = r();
      const b = r();
      if (out.some((c) => c[0] === t)) continue;
      const side = (s) => ((s === 'left' && used.right) || (s === 'right' && used.left) ? 3 : 1);
      // the loud sound moves at most one thing more, so its link reads
      const room = (s) => (used[s] ?? 0) < (s === out[0][1] ? Math.min(cap, 2) : cap);
      const s = pick(SOURCE_NAMES, (x) => (room(x) ? SOURCES[x].w * lean(x, t) * heard(x, PATCH.waiting) * side(x) : 0), a);
      lay(t, s, PATCH.others[0] + (PATCH.others[1] - PATCH.others[0]) * b);
    }
    return out;
  }

  const textOf = (set) => set.map(([t, s]) => `${t}>${s}`);

  /** Whether `set` has too much in common with one of `scenes`. */
  function stale(set, scenes = last) {
    const text = textOf(set);
    return scenes.some((l) => text.filter((c) => l.includes(c)).length > PATCH.alike * Math.min(l.length, text.length));
  }

  /** Keep `value` as the section's, the oldest forgotten past the most. */
  function remember(name, value) {
    sections.delete(name);
    sections.set(name, value);
    if (sections.size > PATCH.sections) sections.delete(sections.keys().next().value);
  }

  /** The cables and colours on show, as a section keeps them (`own`: they were drawn while it was heard). */
  const present = (own) => ({
    own,
    step: key.step,
    cables: shown.map((t) => [t, cables[t].source, cables[t].base])
      .sort((a, b) => (b[0] === loud) - (a[0] === loud) || b[2] - a[2]),
    scene: colour.scene,
  });

  const has = (song) => song !== null && song !== undefined && song.section !== null && song.section !== undefined;
  const again = (song) => has(song) && song.times > 1;
  const taken = (song) => spent.section === song.section && spent.times === song.times;
  /** What the section `song` tells of kept, when it is back and no scene has taken its colours yet; null else. */
  const backOf = (song) => (again(song) && !taken(song) ? sections.get(song.section) ?? null : null);
  /** The same for its cables. */
  const cablesOf = (song) => (again(song) && !(taken(song) && spent.cables) ? sections.get(song.section) ?? null : null);
  const strengthOf = (song) => (again(song) ? clamp(song.strength ?? 1, 1, PATCH.most) : 1);

  /** The colours the section kept take hold, and its step of the chords' turn. */
  function recolour(back, song, cabled) {
    spent.section = song.section;
    spent.times = song.times;
    spent.cables = cabled;
    colour.scene = back.scene;
    key.step = back.step;
    key.beats = 0;
    colour.turn = (key.base + key.step) % LOOKS.length;
  }

  function plug({
    seed: from = seed, song = null, shown: list = shown, scene = colour.scene, lead = null, running = false,
  } = {}) {
    if (list.length === 0) return;
    const back = backOf(song);
    let kept = cablesOf(song);
    let set = draw(list, from, 0, kept);
    if (kept && !running && stale(set, last.slice(-1))) {
      // the scene before had them: this one is no copy of it
      spent.cables = true;
      kept = null;
      set = draw(list, from, 0, null);
    }
    for (let n = 1; !kept && n < 24 && stale(set); n++) set = draw(list, from, n, null);
    if (force?.cables) {
      for (const f of force.cables) {
        if (!list.includes(f.target)) continue;
        set = [[f.target, f.source, PATCH.loud], ...set.filter(([t]) => t !== f.target)
          .map(([t, s, amp]) => [t, s, Math.min(amp, PATCH.others[1])])];
      }
    }
    const strength = strengthOf(song);
    for (const t of TARGET_NAMES) cables[t].source = null;
    shown = list.slice();
    loud = set[0][0];
    for (const [t, s, amp] of set) {
      const c = cables[t];
      c.source = s;
      c.base = amp;
      c.amp = Math.min(1, amp * strength);
      c.loud = t === loud;
      c.env = 0;
      c.hit = 0;
      c.since = 99;
    }
    plugs++;
    age = 0;
    if (kept) spent.cables = true;
    if (back) recolour(back, song, true);
    colour.scene = lead ?? (back ? back.scene : scene);
    const text = textOf(set);
    if (last.at(-1)?.join() !== text.join()) last.push(text);
    if (last.length > PATCH.memory) last.shift();
    if (!kept && has(song) && !sections.get(song.section)?.own) remember(song.section, present(true));
  }

  function comeBack({ seed: from = seed, song }) {
    const kept = backOf(song);
    if (!kept || loud === null) return;
    if (age < PATCH.young || force?.recable) {
      const was = age;
      plug({ seed: from, song, running: true });
      age = was;
      return;
    }
    const strength = strengthOf(song);
    for (let i = 0; i < shown.length; i++) cables[shown[i]].amp = Math.min(1, cables[shown[i]].base * strength);
    recolour(kept, song, false);
  }

  /** The level `x` of source `s` on its own learned range, eased. */
  function level(s, x, dt) {
    const n = now[s];
    if (n.fresh) {
      n.fresh = false;
      n.lo = x;
      n.hi = x;
    }
    const slow = 1 - Math.exp(-dt / PATCH.rangeS);
    const quick = nearTo(dt, PATCH.attack);
    n.hi += (x - n.hi) * (x > n.hi ? quick : slow);
    n.lo += (x - n.lo) * (x < n.lo ? quick : slow);
    const span = Math.max(n.hi - n.lo, PATCH.span);
    ease(n, clamp((x - n.lo) / span), dt, PATCH.release);
  }

  function ease(n, to, dt, release) {
    n.level += (to - n.level) * (1 - Math.exp(-dt * (to > n.level ? PATCH.attack : release)));
  }

  /** The colours' turn for a chord (`harmony`), as steps from the key's home look. */
  function lookOf(harmony) {
    // before the key is known the first chord heard stands for it
    if (key.home === null) key.home = harmony.chord;
    const home = harmony.key ?? key.home;
    return LOOK_OF_FIFTHS[(((harmony.chord - home) * 7) % 12 + 12) % 12];
  }

  function turnColours(harmony, beatsGone, calm) {
    key.beats += beatsGone;
    if (harmony.keyChanged) {
      key.base = (key.base + 1 + ((harmony.key ?? 0) % (LOOKS.length - 1))) % LOOKS.length;
      key.beats = 0;
    }
    const on = harmony.chord !== null;
    key.heard += ((on ? 1 : 0) - key.heard) * (1 - Math.exp(-beatsGone / PATCH.chordBeats));
    if (on) {
      const c = harmony.chord + (harmony.minor ? 12 : 0);
      if (c !== chord.now) {
        if (chord.now >= 0) stayed[chord.now] = chord.beats;
        chord.now = c;
        chord.beats = 0;
      }
      chord.beats += beatsGone;
      const need = PATCH.stay[key.beats < 2 * PATCH.apart ? 0 : 1];
      if (key.shown < 0) {
        // the first chord is where the colours start from
        key.shown = c;
        key.step = lookOf(harmony);
      } else if (c !== key.shown && key.beats >= PATCH.apart && key.heard >= PATCH.chords && Math.max(chord.beats, stayed[c]) >= need) {
        const to = lookOf(harmony);
        key.step = to === key.step ? (to + 1) % LOOKS.length : to;
        key.shown = c;
        key.beats = 0;
      }
    }
    colour.turn = (key.base + key.step) % LOOKS.length;
    const long = calm ? PATCH.calmTurn : PATCH.turn;
    // three time constants in the turn's length, held on for as long again so it ends whole
    return key.beats < 2 * long ? 3 / long : 0;
  }

  function step(dt, {
    values, voice = null, events = null, harmony = null, song = null, part = null, tension = 0, level: motion = 1,
    bpm = 120, quiet = false,
  }) {
    const perS = bpm > 30 ? bpm / 60 : 2;
    const live = motion > 0 && !quiet;
    age += dt * perS;
    const calm = motion < 1;
    for (let i = 0; i < SOURCE_NAMES.length; i++) {
      now[SOURCE_NAMES[i]].hit = 0;
      now[SOURCE_NAMES[i]].gap += dt * perS;
    }
    if (live) {
      // every 16 beats the counts of what was heard move on, by the time: music without a beat sends no beats
      const was = Math.floor(beats / 16);
      beats += dt * perS;
      if (Math.floor(beats / 16) > was) {
        for (let j = 0; j < SOURCE_NAMES.length; j++) {
          now[SOURCE_NAMES[j]].before = now[SOURCE_NAMES[j]].seen;
          now[SOURCE_NAMES[j]].seen = 0;
        }
      }
    }
    if (events && live) {
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (HIT_OF[e.type] !== undefined && e.explore !== true) {
          const n = now[HIT_OF[e.type]];
          n.hit = Math.max(n.hit, clamp(e.amp ?? 1));
          n.seen++;
        }
      }
    }
    if (harmony?.changed && live) {
      now.chord.hit = 1;
      now.chord.seen++;
    }
    for (let i = 0; i < LEVELS.length; i++) {
      const s = LEVELS[i];
      const n = now[s];
      if (!live) {
        ease(n, 0, dt, PATCH.release);
        n.armed = true;
      } else if (s === 'tension') {
        ease(n, part === 'build' ? clamp(tension) : 0, dt, perS / PATCH.letGo * 3);
      } else {
        let x = values.cent;
        if (s === 'bass') x = values.bass;
        else if (s === 'voice') x = voice ?? values.mid * (1 - 0.7 * values.width);
        else if (s === 'left') x = clamp(values.l + 1.5 * (values.l - values.r));
        else if (s === 'right') x = clamp(values.r + 1.5 * (values.r - values.l));
        level(s, x, dt);
      }
      if (n.level < PATCH.rise[0]) n.armed = true;
      else if (live && n.armed && n.level > PATCH.rise[1] && n.gap >= PATCH.gapBeats) {
        n.armed = false;
        n.gap = 0;
        n.hit = n.level;
      }
    }
    // the section on show: a new one keeps the cables it was first heard with
    if (has(song) && song.section !== section) {
      section = song.section;
      if (loud !== null && !sections.has(section)) remember(section, present(false));
    }
    const soften = calm ? PATCH.calm : 1;
    const slow = calm ? PATCH.calmSlow : 1;
    for (let i = 0; i < TARGET_NAMES.length; i++) {
      const c = cables[TARGET_NAMES[i]];
      c.hit = 0;
      if (c.source === null) {
        c.value = 0;
        continue;
      }
      const n = now[c.source];
      c.since += dt * perS;
      // a hit falls to a twentieth over the target's beats
      c.env *= Math.exp((-3 * dt * perS) / (TARGETS[TARGET_NAMES[i]].beats * slow));
      if (n.hit > 0) {
        c.hit = c.amp * soften * (PATCH.soft + (1 - PATCH.soft) * n.hit);
        c.env = Math.max(c.env, c.hit);
        c.count++;
        c.since = 0;
      }
      if (motion <= 0) c.env = 0;
      c.value = motion <= 0 ? 0 : SOURCES[c.source].kind === 'pulse' ? c.env : c.amp * soften * n.level;
    }
    colour.rate = harmony && live ? turnColours(harmony, dt * perS, calm) * perS : 0;
  }

  return {
    colour,
    plug,
    back: comeBack,
    step,
    get(name) { return cables[name].value; },
    hit(name) { return cables[name].hit; },
    count(name) { return cables[name].count; },
    since(name) { return cables[name].since; },
    cabled(name) { return cables[name].source !== null; },
    sourceOf(name) { return cables[name].source; },
    /** The target of the loud cable, or null before the first plug. */
    get loud() { return loud; },
    get plugs() { return plugs; },
    /** Whether the cables move the scene now (the feed sets it: not in Still, not before the first plug). */
    live: false,
    /** The scene whose colours lead: the section's own when `song` tells of one that is just back, else `scene`. */
    leadOf(song, scene) { return backOf(song)?.scene ?? scene; },
    get shown() { return shown; },
    get signature() { return shown.map((t) => `${t}>${cables[t].source}`).join(' '); },
    /** The cables in words, the loud one first. */
    words() {
      return present(false).cables.map(([t, s]) => `${SOURCES[s].words} ${TARGETS[t].words}`);
    },
    reset() {
      sections.clear();
      section = null;
      spent.section = null;
      beats = 0;
      key.step = 0;
      key.base = 0;
      key.home = null;
      key.beats = PATCH.apart;
      key.shown = -1;
      key.heard = 0;
      chord.now = -1;
      chord.beats = 0;
      stayed.fill(0);
      colour.turn = 0;
      colour.rate = 0;
      for (const s of SOURCE_NAMES) {
        now[s].seen = 0;
        now[s].before = 0;
        now[s].fresh = true;
      }
    },
  };
}
