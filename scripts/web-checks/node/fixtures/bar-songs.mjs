/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Songs as bar sequences for the song memory's harness (voidgarden-song.mjs): sections of bars, each with its chords,
// its sound (level, brightness, drums, a tune), played as the frames the analysis stream sends. A frame's bands are the
// power of the notes' partials spread as the daemon's window of 8192 samples spreads them (a low note covers several
// bands), of drums whose rise the same window blurs, and of noise. Not a test.
//
//   SOUNDS               the sounds a section can have, by name
//   playSong(song, { rate, onStep, director, song: memory })   the song through the real features and director, then the
//                        memory; returns `{ said, sections, seconds, memory, steps }`: `said` the returns
//                        (`{ t, bar, section, times, strength, downbeat }`, `bar` in the song's own bars), `sections` the changes
//                        of the number (`{ t, bar, section }`)
//   A song is `{ bpm, seed, vary, lead, parts }`: `parts` a list of `{ name, bars, chords, sound, lift, bpm, fade, quiet,
//   beatless, misread, pause, mute, lost, change }`: `chords` one a bar, in turn, `[root, minor]` (0 is C) or null, `sound` a name or
//   an object, `lift` semitones, `bpm` a tempo of its own (or `[from, to]`), `misread` what the tempo is said to be times
//   the real one; `vary` 0 to 1 how much a repeat differs from the first time (another tune, other fills, the level);
//   `lead` beats before the first bar
import { BANDS, bandCentreHz } from '../../../../bins/svolderd/web/core/viz-model.js';
import { createDirector } from '../../../../bins/svolderd/web/themes/voidgarden/director.js';
import { Features } from '../../../../bins/svolderd/web/themes/voidgarden/features.js';
import { hashStr, mulberry } from '../../../../bins/svolderd/web/themes/voidgarden/rng.js';
import { createSong } from '../../../../bins/svolderd/web/themes/voidgarden/vj/song.js';

const FRAME_RATE = 30;
const HZ = Float64Array.from({ length: BANDS }, (_, i) => bandCentreHz(i));

/** `level` dB of the notes, `slope` how fast their partials fall (bigger is darker), `tune` dB of the voice over them,
 * the drums' dB (null: none) and the hats' eighths, `cut` Hz over which a filter takes the sound away. */
export const SOUNDS = Object.freeze({
  verse: { level: -30, slope: 1.5, tune: -30, kick: -20, snare: -30, hat: null, bass: -26 },
  chorus: { level: -22, slope: 0.9, tune: -22, kick: -16, snare: -22, hat: -34, bass: -20 },
  bridge: { level: -28, slope: 1.2, tune: -26, kick: null, snare: null, hat: -40, bass: -30 },
  band: { level: -26, slope: 1.2, tune: -26, kick: -18, snare: -26, hat: -38, bass: -22 },
  drop: { level: -24, slope: 0.7, tune: null, kick: -12, snare: -20, hat: -30, bass: -14 },
  pads: { level: -26, slope: 1.6, tune: null, kick: null, snare: null, hat: null, bass: -34 },
  drums: { level: null, slope: 1, tune: null, kick: -14, snare: -20, hat: -32, bass: null },
});

const power = (db) => 10 ** (db / 10);
const NOTE = (n) => 440 * 2 ** ((n - 9) / 12);

/** Adds the partials of the note `n` (0 is the C at 262 Hz) at `db`, falling by `slope`. */
function addNote(into, n, db, slope) {
  const f0 = NOTE(n);
  for (let h = 1; h <= 10; h++) {
    const f = f0 * h;
    if (f > 16000) break;
    const p = power(db) / h ** (2 * slope);
    for (let i = 0; i < BANDS; i++) {
      const wide = Math.max(6, HZ[i] * 0.0145);
      const d = (HZ[i] - f) / wide;
      if (d > -4 && d < 4) into[i] += p * Math.exp(-d * d);
    }
  }
}

const chordCache = new Map();
/** The bands' power of a chord in a sound. */
function chordOf([root, minor], sound) {
  const key = `${root}:${minor}:${sound.level}:${sound.slope}:${sound.bass}`;
  let got = chordCache.get(key);
  if (!got) {
    got = new Float64Array(BANDS);
    const r = ((root % 12) + 12) % 12;
    if (sound.level !== null) for (const n of [0, minor ? 3 : 4, 7, 12]) addNote(got, r + n - 12, sound.level, sound.slope);
    if (sound.bass !== null) addNote(got, r - 36, sound.bass, sound.slope + 0.4);
    chordCache.set(key, got);
  }
  return got;
}
const noteCache = new Map();
function noteOf(n, db, slope) {
  const key = `${n}:${db}:${slope}`;
  let got = noteCache.get(key);
  if (!got) {
    got = new Float64Array(BANDS);
    addNote(got, n, db, slope);
    noteCache.set(key, got);
  }
  return got;
}

const within = (lo, hi) => Float64Array.from(HZ, (f) => (f >= lo && f <= hi ? 1 : Math.exp(-(Math.log2(f < lo ? lo / f : f / hi) ** 2) * 6)));
const KICK = within(45, 95);
const SNARE = within(180, 6000);
const HAT = within(6500, 15000);
/** A hit's level `age` seconds after it sounds: the window blurs its rise over about 80 ms. */
const envelope = (age, fall) => (age < 0 ? 0 : (1 - Math.exp(-age / 0.03)) * Math.exp(-age / fall));

/** The noise floor's power, one of 64 draws within 4 dB of -64 dB. */
const NOISE = Float64Array.from({ length: 64 }, (_, i) => power(-68 + (i / 63) * 8));

const byteOf = (p) => (p <= 6.31e-8 ? 0 : Math.min(255, Math.round(((10 * Math.log10(p) + 72) / 72) * 255)));

/** The song's parts laid out in seconds: `{ part, from, to, beatOf(t) }`. */
function layOut(song) {
  const out = [];
  let t = 0;
  let bar = 0;
  const lead = (song.lead ?? 0) * (60 / song.bpm);
  for (const [i, part] of song.parts.entries()) {
    const [b0, b1] = Array.isArray(part.bpm) ? part.bpm : [part.bpm ?? song.bpm, part.bpm ?? song.bpm];
    const beats = part.bars * 4;
    const seconds = (beats * 60) / ((b0 + b1) / 2);
    const k = (b1 - b0) / 60 / seconds;
    // (beats after x seconds of a tempo that goes evenly from b0 to b1)
    const beatOf = (x) => (b0 / 60) * x + (k * x * x) / 2;
    out.push({ i, part, from: lead + t, to: lead + t + seconds, bar, beatOf, bpmOf: (x) => b0 + k * 60 * x });
    t += seconds;
    bar += part.bars;
  }
  return out;
}

/** The frames of a song: `next()` gives them in turn, 30 a second. */
export function framesOf(song) {
  const spans = layOut(song);
  const seconds = spans.at(-1).to;
  let draw = hashStr(`noise:${song.seed ?? 1}`);
  const vary = song.vary ?? 0.3;
  const drawn = (text) => mulberry(hashStr(`${song.seed ?? 1}:${text}`))();
  const level = spans.map((s) => (drawn(`level:${s.i}`) - 0.5) * 4 * vary);
  const p = new Float64Array(BANDS);
  let lastBeat = null;
  let sinceBeat = null;
  let lowS = 9;
  let heardS = 0;

  const spanAt = (t) => {
    let i = 0;
    while (i < spans.length - 1 && t >= spans[i].to) i++;
    return spans[i];
  };

  function addSpan(span, t, gain) {
    const { part } = span;
    const x = t - span.from;
    const beat = span.beatOf(x);
    const bar = Math.floor(beat / 4);
    const sound = typeof part.sound === 'string' ? SOUNDS[part.sound] : part.sound;
    const beatS = 60 / span.bpmOf(x);
    const g = gain * power(level[span.i]);
    const chord = part.chords?.length ? part.chords[bar % part.chords.length] : null;
    const up = part.lift ?? 0;
    if (chord) {
      const c = chordOf([chord[0] + up, chord[1]], sound);
      const pulse = 0.7 + 0.3 * Math.exp(-(beat % 1) * 3);
      for (let i = 0; i < BANDS; i++) p[i] += c[i] * g * pulse;
      if (sound.tune !== null) {
        // the tune: a note each half beat, of the chord or a step beside it; a repeat keeps most of it
        const half = Math.floor(beat * 2);
        const where = `${part.name}:${half % (part.bars * 8)}`;
        const same = drawn(`keep:${span.i}:${half}`) >= vary;
        const roll = drawn(same ? `tune:${where}` : `tune:${span.i}:${half}`);
        if (roll < 0.8) {
          const steps = [0, chord[1] ? 3 : 4, 7, 12, 2, 9];
          const n = noteOf((((chord[0] + up) % 12) + 12) % 12 + steps[Math.floor(roll * 7.49)], sound.tune, 1.1);
          const e = Math.exp(-((beat * 2) % 1) * 0.8);
          for (let i = 0; i < BANDS; i++) p[i] += n[i] * g * e;
        }
      }
    }
    const b = Math.floor(beat);
    const phase = (beat - b) * beatS;
    if (sound.kick !== null && !(part.beatless)) {
      const e = power(sound.kick) * g * envelope(phase, 0.09);
      for (let i = 0; i < BANDS; i++) p[i] += KICK[i] * e;
    }
    if (sound.snare !== null) {
      // the snare on 2 and 4, a fill in some bars
      const fill = drawn(`fill:${span.i}:${bar}`) < 0.12 * vary;
      const on = b % 2 === 1 || (fill && b % 4 >= 2);
      if (on) {
        const e = power(sound.snare) * 0.02 * g * envelope(phase, 0.1);
        for (let i = 0; i < BANDS; i++) p[i] += SNARE[i] * e;
      }
    }
    if (sound.hat !== null) {
      const e2 = beat * 2;
      const open = drawn(`hat:${part.name}:${Math.floor(e2) % 8}`) < 0.85;
      if (open) {
        const e = power(sound.hat) * g * envelope((e2 % 1) * (beatS / 2), 0.05);
        for (let i = 0; i < BANDS; i++) p[i] += HAT[i] * e;
      }
    }
    // a filter that opens or shuts over the part
    const cut = part.cut ? part.cut[0] * (part.cut[1] / part.cut[0]) ** (x / (span.to - span.from)) : sound.cut;
    if (cut) for (let i = 0; i < BANDS; i++) if (HZ[i] > cut) p[i] *= (cut / HZ[i]) ** 4;
  }

  let n = 0;
  return {
    seconds,
    spans,
    spanAt,
    /** The song's own bar at `t`, a fraction. */
    barAt(t) {
      const s = spanAt(t);
      return s.bar + s.beatOf(t - s.from) / 4;
    },
    next() {
      const t = n++ / FRAME_RATE;
      if (t >= seconds) return null;
      const span = spanAt(t);
      const { part } = span;
      p.fill(0);
      if (t >= span.from && !part.quiet) {
        // a part that fades in over its first bars, the one before it going on under it
        const into = part.fade ? Math.min(1, (t - span.from) / ((part.fade * 240) / span.bpmOf(0))) : 1;
        addSpan(span, t, into);
        if (into < 1 && span.i > 0) {
          const old = spans[span.i - 1];
          addSpan({ ...old, beatOf: (x) => span.beatOf(x - (span.from - old.from)) + old.part.bars * 4 }, t, 1 - into);
        }
      }
      let total = 0;
      let low = 0;
      const left = new Uint8Array(BANDS);
      const right = new Uint8Array(BANDS);
      for (let i = 0; i < BANDS; i++) {
        total += p[i];
        if (HZ[i] < 150) low += p[i];
        draw = (Math.imul(draw, 1664525) + 1013904223) | 0;
        left[i] = part.quiet ? 0 : byteOf(p[i] + NOISE[draw >>> 26]);
        right[i] = Math.max(0, left[i] - 2);
      }
      const rms = byteOf(Math.min(0.5, total * 0.6));
      // the beat, as the daemon finds it: from the low end's rises, a tempo after 3 s of them, none after a second without
      const beat = t < span.from ? 0 : span.beatOf(t - span.from);
      const kicks = !part.quiet && !part.beatless && t >= span.from
        && (typeof part.sound === 'string' ? SOUNDS[part.sound] : part.sound).kick !== null;
      const bass = low > 1e-6 && !part.quiet && !part.beatless;
      lowS = bass ? 0 : lowS + 1 / FRAME_RATE;
      const read = part.misread ?? 1;
      const at = Math.floor(beat * read + 1e-6) + span.i * 1e6;
      const flag = kicks && at !== lastBeat;
      if (flag) {
        lastBeat = at;
        sinceBeat = 0;
      } else if (sinceBeat !== null) sinceBeat++;
      heardS = kicks ? heardS + 1 / FRAME_RATE : heardS;
      if (lowS >= 1) {
        heardS = 0;
        sinceBeat = null;
      }
      const bpm = heardS > 3 ? Math.round(span.bpmOf(t - span.from) * read) : null;
      const period = bpm ? (FRAME_RATE * 60) / bpm : 1;
      return {
        t: t * 1000 + 1e6,
        left,
        right,
        levels: Uint8Array.from([rms, rms, Math.min(254, rms + 30), Math.min(254, rms + 30)]),
        beat: flag,
        bpm,
        phase: bpm && sinceBeat !== null ? Math.floor(((sinceBeat / period) % 1) * 255) : 0,
      };
    },
  };
}

export function playSong(song, {
  rate = 30, onStep = null, memory = createSong(), director = createDirector(), chromaOf = null,
} = {}) {
  const frames = framesOf(song);
  const features = new Features();
  const dt = 1 / rate;
  const said = [];
  const sections = [];
  let next = frames.next();
  let steps = 0;
  let now = null;
  const input = { frame: null, chroma: null, director: null, events: null };
  for (let i = 1; next; i++) {
    const t = i * dt;
    let frame = null;
    while (next && (next.t - 1e6) / 1000 <= t + 1e-9) {
      frame = next;
      next = frames.next();
    }
    const at = Math.min(t, frames.seconds - 1e-6);
    const span = frames.spanAt(at);
    const { part } = span;
    if (part.change && span !== now) director.track(part.change, 'someone');
    now = span;
    const lost = Boolean(part.lost);
    if (lost) frame = null;
    if (frame) features.observe(frame);
    features.step(dt, { gate: part.pause ? 0 : 1, mute: Boolean(part.mute) });
    const events = director.step(dt, {
      frame, raw: features.raw, values: features.values, now: t * 1000, offsetMs: 1e6, mute: Boolean(part.mute), pause: Boolean(part.pause),
    });
    input.frame = frame;
    input.chroma = frame && chromaOf ? chromaOf(frame, dt) : null;
    input.director = director.state;
    input.events = events;
    const got = memory.step(dt, input);
    const bar = frames.barAt(at);
    if (sections.at(-1)?.section !== got.section) sections.push({ t, bar, section: got.section });
    if (got.returned) {
      said.push({
        t, bar, section: got.section, times: got.times, strength: got.strength,
        downbeat: Math.round(director.state.beat) % 4 === 0,
      });
    }
    onStep?.({ t, bar, part, span, events, director, frame }, got);
    steps++;
  }
  return { said, sections, seconds: frames.seconds, memory, steps, spans: frames.spans };
}

// ---- songs of a kind, drawn from a seed --------------------------------------------------------------------------

/** The kinds: what each is, and whether a return is to be found in it. */
export const KINDS = Object.freeze({
  aaba: 'A A B A, eight bars each, the same band all through or a softer bridge',
  pop: 'verse and chorus with other chords, a bridge, the last chorus a tone or so higher',
  same: 'verse and chorus over the same four chords, only the sound differs',
  edm: 'pads, a drop, a break without a beat, the drop again',
  loop: 'one four-bar loop',
  sweep: 'one loop, a filter shutting and opening over it',
  layers: 'one loop, the hats and the tune coming and going every eight bars',
  blues: 'twelve bars, round and round',
  through: 'eight new bars after eight new bars, nothing comes back',
  drums: 'drums alone',
  mix: 'tracks run into each other with no track change, each with its two parts in turn, the tempo creeping up',
});

const SCALE = [[0, false], [2, true], [4, true], [5, false], [7, false], [9, true]];

/** The parts of a song of `kind` from `seed`; `vary` as `playSong`'s. */
export function drawSong(kind, seed, vary = 0.3) {
  const rand = mulberry(hashStr(`${kind}:${seed}`));
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const key = Math.floor(rand() * 12);
  const line = (bars, notIn = []) => {
    for (;;) {
      const out = Array.from({ length: bars }, () => pick(SCALE));
      const steps = out.filter((c, i) => c !== out[(i + 1) % bars]).length;
      const same = notIn.some((o) => out.filter((c, i) => c[0] === (o[i % o.length][0] - key + 24) % 12).length * 2 > bars);
      if ((bars === 1 || steps >= bars * 0.6) && !same) return out.map(([r, m]) => [(r + key) % 12, m]);
    }
  };
  const bpm = Math.round(84 + rand() * 90);
  const song = { kind, seed, vary, bpm, lead: Math.floor(rand() * 8) / 2, parts: [] };
  const add = (name, bars, chords, sound, more = {}) => song.parts.push({ name, bars, chords, sound, ...more });
  if (kind === 'aaba') {
    const a = line(8);
    const b = line(8, [a]);
    const soft = rand() < 0.5 ? 'bridge' : 'band';
    for (let i = 0; i < 2; i++) for (const n of 'aaba') add(n, 8, n === 'a' ? a : b, n === 'a' ? 'band' : soft);
  } else if (kind === 'pop') {
    const v = line(4);
    const c = line(4, [v]);
    const b = line(8, [v, c]);
    const long = pick([8, 16]);
    for (let i = 0; i < 2; i++) {
      add('v', 16, v, 'verse');
      add('c', long, c, 'chorus');
    }
    add('b', 8, b, 'bridge');
    add('c', long, c, 'chorus', { lift: pick([1, 2, 3]) });
  } else if (kind === 'same') {
    const v = line(4);
    for (let i = 0; i < 3; i++) {
      add('v', 16, v, 'verse');
      add('c', pick([8, 16]), v, 'chorus');
    }
  } else if (kind === 'edm') {
    const d = line(4);
    const p = line(8, [d]);
    add('p', 16, p, 'pads', { beatless: true });
    add('d', 16, d, 'drop');
    add('p', 16, p, 'pads', { beatless: true });
    add('d', 16, d, 'drop');
  } else if (kind === 'loop') {
    add('l', 96, line(pick([1, 2, 4, 4, 8])), pick(['band', 'drop', 'chorus']));
  } else if (kind === 'sweep') {
    const l = line(4);
    add('l', 24, l, 'drop');
    add('l', 24, l, 'drop', { cut: [16000, 350] });
    add('l', 24, l, 'drop', { cut: [350, 16000] });
    add('l', 24, l, 'drop');
  } else if (kind === 'layers') {
    const l = line(4);
    for (let i = 0; i < 12; i++) {
      add('l', 8, l, { ...SOUNDS.band, hat: rand() < 0.5 ? null : -38, tune: rand() < 0.5 ? null : -28 });
    }
  } else if (kind === 'blues') {
    add('l', 96, [0, 0, 0, 0, 5, 5, 0, 0, 7, 5, 0, 0].map((r) => [(r + key) % 12, false]), 'band');
  } else if (kind === 'through') {
    const old = [];
    for (let i = 0; i < 10; i++) {
      const l = line(8, old);
      old.push(l);
      add(`n${i}`, 8, l, pick(['band', 'band', 'verse', 'chorus', 'bridge']));
    }
  } else if (kind === 'drums') {
    add('l', 64, [], 'drums');
  } else if (kind === 'mix') {
    song.bpm = Math.round(120 + rand() * 8);
    let bpmNow = song.bpm;
    for (let i = 0; i < 4; i++) {
      const key2 = Math.floor(rand() * 12);
      const a = line(4).map(([r, m]) => [(r + key2) % 12, m]);
      const b = line(4, [a]).map(([r, m]) => [(r + key2) % 12, m]);
      const bright = 0.6 + rand() * 0.8;
      const sound = (base) => ({ ...SOUNDS[base], slope: SOUNDS[base].slope * bright, hat: pick([-28, -34, -40]) });
      const one = sound('drop');
      const two = sound('band');
      for (const [j, n] of [...'abab'].entries()) {
        const to = bpmNow + 0.5;
        add(`${i}${n}`, 16, n === 'a' ? a : b, n === 'a' ? one : two, { bpm: [bpmNow, to], fade: j === 0 && i > 0 ? 8 : 0 });
        bpmNow = to;
      }
    }
  } else throw new Error(`no kind ${kind}`);
  return song;
}

/** Whether something else was heard for six bars or more before the part `i` came back. */
export function comesBack(parts, i) {
  let beats = 0;
  for (let j = i - 1; j >= 0; j--) {
    if (parts[j].name === parts[i].name) return beats >= 24;
    beats += parts[j].bars * 4;
  }
  return false;
}

/** The returns said in a played song against the ones that are there: `{ due, hit, late, missed, wrong, delays }`: `hit` within six
 * bars (and the bar the director's own bar line may be off), `late` after that, `wrong` said where none is or with another section's number. */
export function judge(song, played) {
  const { parts } = song;
  const from = parts.map((_, i) => parts.slice(0, i).reduce((sum, q) => sum + q.bars, 0));
  const numberAt = (bar) => {
    let got = null;
    for (const c of played.sections) if (c.bar <= bar) got = c.section;
    return got;
  };
  const out = { due: 0, hit: 0, late: 0, missed: 0, wrong: 0, delays: [] };
  const used = new Set();
  parts.forEach((part, i) => {
    if (!comesBack(parts, i)) return;
    out.due++;
    const known = parts.flatMap((q, j) => (j < i && q.name === part.name ? [numberAt(from[j] + q.bars - 0.3)] : []));
    const e = played.said.find((x) => !used.has(x) && x.bar >= from[i] && x.bar < from[i] + part.bars && known.includes(x.section));
    if (!e) {
      out.missed++;
      return;
    }
    used.add(e);
    out.delays.push(e.bar - from[i]);
    if (e.bar - from[i] < 7) out.hit++;
    else out.late++;
  });
  out.wrong = played.said.filter((e) => !used.has(e)).length;
  return out;
}
