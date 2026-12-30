// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for Void Garden's chords and key (themes/voidgarden/vj/harmony.js). The test music is
// synthesized sound read into band frames the way the daemon reads it (an 8192-sample Hann window at
// 48 kHz, 30 frames a second, 240 bands of 1/24 octave from 20 Hz, a byte over -72..0 dBFS): triads
// with overtones over a bass and drums, and what must name no chord (drums, noise, speech-like, one
// note). Run: node voidgarden-harmony.mjs
import assert from 'node:assert/strict';
import { BANDS } from '../../../bins/svolderd/web/core/viz-model.js';
import { createHarmony } from '../../../bins/svolderd/web/themes/voidgarden/vj/harmony.js';
import { cases, n } from './tally.mjs';

const RATE = 48000;
const N = 8192;
const HOP = RATE / 30;

// ---- the daemon's band analysis ----

const HANN = Float64Array.from({ length: N }, (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N));
const READINGS = Array.from({ length: BANDS }, (_, i) => {
  const lo = 20 * 2 ** (i / 24);
  const hi = 20 * 2 ** ((i + 1) / 24);
  const w = RATE / N;
  const start = Math.ceil(lo / w);
  const end = Math.ceil(hi / w);
  if (start < end) return { start, end };
  const c = Math.sqrt(lo * hi) / w;
  return { k: Math.floor(c), t: c % 1 };
});
const COS = Float64Array.from({ length: N / 2 }, (_, k) => Math.cos((-2 * Math.PI * k) / N));
const SIN = Float64Array.from({ length: N / 2 }, (_, k) => Math.sin((-2 * Math.PI * k) / N));
const REV = Uint16Array.from({ length: N }, (_, i) => {
  let r = 0;
  for (let b = 0; b < 13; b++) r |= ((i >> b) & 1) << (12 - b);
  return r;
});
const re = new Float64Array(N);
const im = new Float64Array(N);
function bandsOf(pcm, end) {
  for (let n = 0; n < N; n++) {
    const at = end - N + n;
    re[REV[n]] = (at >= 0 ? pcm[at] : 0) * HANN[n];
    im[n] = 0;
  }
  for (let size = 2; size <= N; size *= 2) {
    const half = size / 2;
    const step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0; j < half; j++) {
        const a = i + j;
        const b = a + half;
        const tr = re[b] * COS[j * step] - im[b] * SIN[j * step];
        const ti = re[b] * SIN[j * step] + im[b] * COS[j * step];
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
  const norm = (4 / N) ** 2 / 1.5;
  const power = (k) => (re[k] * re[k] + im[k] * im[k]) * norm;
  return Uint8Array.from(READINGS, (r) => {
    let p = 0;
    if (r.start === undefined) p = power(r.k) * (1 - r.t) + power(r.k + 1) * r.t;
    else for (let k = r.start; k < r.end; k++) p += power(k);
    if (!(p > 0)) return 0;
    return Math.max(0, Math.min(255, Math.round(((10 * Math.log10(p) + 72) / 72) * 255)));
  });
}

/** The sound as the frames the page would get. */
function framesOf(pcm) {
  const out = [];
  for (let end = HOP; end <= pcm.length; end += HOP) {
    const left = bandsOf(pcm, end);
    out.push({ t: (end / RATE) * 1000, left, right: left });
  }
  return out;
}

// ---- the test music ----

let seed = 1;
const rand = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const noise = () => rand() * 2 - 1;
const hz = (midi, cents = 0) => 440 * 2 ** ((midi - 69 + cents / 100) / 12);

/** A note of `len` seconds at `at`: harmonics falling as 1/h (`odd`: the odd ones alone). */
function note(pcm, at, len, f, amp, { partials = 8, odd = false } = {}) {
  const from = Math.round(at * RATE);
  const to = Math.min(pcm.length, Math.round((at + len) * RATE));
  for (let h = 1; h <= partials && f * h < 12000; h += odd ? 2 : 1) {
    const phase = rand() * 2 * Math.PI;
    for (let i = from; i < to; i++) {
      const t = (i - from) / RATE;
      const env = Math.min(1, t / 0.01, (to - i) / RATE / 0.02);
      pcm[i] += (amp / h) * env * Math.sin(2 * Math.PI * f * h * t + phase);
    }
  }
}

/** Kick on every beat, snare on two and four, hats on the off-beats. */
function drums(pcm, bpm, gain = 1) {
  const beat = 60 / bpm;
  for (let b = 0; (b * beat) * RATE < pcm.length; b++) {
    const from = Math.round(b * beat * RATE);
    let phase = 0;
    for (let i = 0; i < 0.14 * RATE && from + i < pcm.length; i++) {
      const t = i / RATE;
      phase += (2 * Math.PI * (48 + 80 * Math.exp(-t * 30))) / RATE;
      pcm[from + i] += 0.45 * gain * Math.exp(-t * 22) * Math.sin(phase);
    }
    if (b % 2 === 1) {
      for (let i = 0; i < 0.16 * RATE && from + i < pcm.length; i++) {
        const t = i / RATE;
        pcm[from + i] += gain * Math.exp(-t * 25) * (0.18 * noise() + 0.12 * Math.sin(2 * Math.PI * 190 * t));
      }
    }
    const off = Math.round((b + 0.5) * beat * RATE);
    let prev = 0;
    for (let i = 0; i < 0.05 * RATE && off + i < pcm.length; i++) {
      const x = noise();
      pcm[off + i] += 0.09 * gain * Math.exp(-i / RATE * 70) * (x - prev);
      prev = x;
    }
  }
}

function addNoise(pcm, underDb) {
  let sum = 0;
  for (const v of pcm) sum += v * v;
  const amp = Math.sqrt(sum / pcm.length) * 10 ** (-underDb / 20) * Math.sqrt(3);
  for (let i = 0; i < pcm.length; i++) pcm[i] += amp * noise();
}

const CHORD = (c) => `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][c % 12]}${c >= 12 ? 'm' : ''}`;

/** A triad (0-23) as close notes from C3 up, over its root in the bass. */
function playChord(pcm, at, len, c, cents) {
  const root = c % 12;
  note(pcm, at, len, hz(36 + root, cents), 0.16, { partials: 6 });
  for (const step of [0, c < 12 ? 4 : 3, 7]) {
    note(pcm, at, len, hz(48 + ((root + step) % 12) + ((root + step) % 12 < 5 ? 12 : 0), cents), 0.09);
  }
}

/** `chords` one after the other, `beats` beats each. */
function song(chords, { bpm, beats = 4, cents = 0, noiseDb = null, drum = 1 }) {
  const len = (beats * 60) / bpm;
  const pcm = new Float32Array(Math.round(chords.length * len * RATE));
  chords.forEach((c, i) => playChord(pcm, i * len, len, c, cents));
  if (drum) drums(pcm, bpm, drum);
  if (noiseDb !== null) addNoise(pcm, noiseDb);
  return { frames: framesOf(pcm), len, bpm };
}

/** Run the frames at `rate` steps a second; returns what was reported. */
function run(frames, { bpm = 120, rate = 30, h = createHarmony(), silent = false } = {}) {
  const changes = [];
  const keys = [];
  let next = 0;
  let named = 0;
  let steps = 0;
  let last;
  const end = frames.length / 30;
  for (let i = 1; i / rate <= end + 1e-9; i++) {
    const t = i / rate;
    let frame = null;
    while (next < frames.length && frames[next].t / 1000 <= t + 1e-9) frame = frames[next++];
    const beat = (t * bpm) / 60;
    const o = h.step(1 / rate, frame, { beat, silent });
    if (o.changed) changes.push({ t, beat, chord: o.chord + (o.minor ? 12 : 0) });
    if (o.keyChanged) keys.push({ t, key: o.key + (o.keyMinor ? 12 : 0) });
    if (o.chord !== null) named++;
    steps++;
    last = o;
  }
  return { changes, keys, named: named / steps, last, h };
}

/** Reported changes against the true ones: found (the right chord within a bar), missed, invented. */
function judge(chords, len, changes) {
  const truth = [];
  for (let i = 1; i < chords.length; i++) if (chords[i] !== chords[i - 1]) truth.push({ t: i * len, chord: chords[i] });
  const used = new Set();
  let found = 0;
  let late = 0;
  for (const want of truth) {
    const hit = changes.findIndex((c, i) => !used.has(i) && c.chord === want.chord
      && c.t > want.t - 0.1 && c.t < want.t + Math.min(len + 0.4, 2.5));
    if (hit >= 0) {
      used.add(hit);
      found++;
      late += changes[hit].t - want.t;
    }
  }
  return { truth: truth.length, found, missed: truth.length - found, invented: changes.length - used.size, late: found ? late / found : 0 };
}

/** `n` triads, each different from the one before. */
function randomChords(n, from) {
  seed = from;
  const out = [];
  while (out.length < n) {
    const c = Math.floor(rand() * 24);
    if (c !== out.at(-1)) out.push(c);
  }
  return out;
}

const { ok } = cases(process.argv[2]);

ok('chord changes over drums are found at 90, 120 and 174 bpm, in tune and 30 cents off, clean and noisy', () => {
  const sum = { truth: 0, found: 0, invented: 0 };
  for (const bpm of [90, 120, 174]) {
    for (const cents of [0, 30]) {
      for (const noiseDb of [null, 12]) {
        const chords = randomChords(20, bpm + cents + (noiseDb ?? 0));
        const m = song(chords, { bpm, cents, noiseDb });
        const j = judge(chords, m.len, run(m.frames, { bpm }).changes);
        console.log(`   ${bpm} bpm, ${cents} cents, ${noiseDb === null ? 'clean' : 'noise -12 dB'}: `
          + `${j.found}/${j.truth} found, ${j.missed} missed, ${j.invented} invented, ${j.late.toFixed(2)} s late`);
        sum.truth += j.truth;
        sum.found += j.found;
        sum.invented += j.invented;
      }
    }
  }
  console.log(`   all: ${sum.found}/${sum.truth} found, ${sum.invented} invented`);
  assert.ok(sum.found / sum.truth >= 0.75, 'most changes are found');
  assert.ok(sum.invented / sum.truth <= 0.05, 'few are invented');
});

ok('two beats a chord at 90 and 120 bpm', () => {
  for (const bpm of [90, 120]) {
    const chords = randomChords(24, bpm);
    const m = song(chords, { bpm, beats: 2 });
    const j = judge(chords, m.len, run(m.frames, { bpm }).changes);
    console.log(`   ${bpm} bpm: ${j.found}/${j.truth} found, ${j.invented} invented`);
    assert.ok(j.found >= 0.85 * j.truth, 'short chords are still found');
    assert.ok(j.invented <= 2);
  }
});

/** What must name no chord. */
function negative(name, seconds, fill) {
  seed = 77;
  const pcm = new Float32Array(seconds * RATE);
  fill(pcm);
  const r = run(framesOf(pcm));
  console.log(`   ${name}: a chord ${(100 * r.named).toFixed(0)} % of the time, ${r.changes.length} changes, ${r.keys.length} key changes, key ${r.last.key}`);
  return r;
}

ok('drums, noise, speech-like sound and single notes report no change', () => {
  const all = [
    negative('drums alone', 30, (p) => drums(p, 120)),
    negative('white noise', 20, (p) => { for (let i = 0; i < p.length; i++) p[i] = 0.2 * noise(); }),
    negative('speech-like', 30, (p) => {
      // a voice's pitch glides, its formants move from syllable to syllable
      let phase = 0;
      for (let i = 0; i < p.length; i++) {
        const t = i / RATE;
        const f0 = 120 * 2 ** (0.35 * Math.sin(2 * Math.PI * 0.7 * t) + 0.15 * Math.sin(2 * Math.PI * 2.3 * t));
        phase += (2 * Math.PI * f0) / RATE;
        const f1 = 500 + 250 * Math.sin(2 * Math.PI * 3.1 * t);
        const on = Math.sin(2 * Math.PI * 2 * t) > -0.4 ? 1 : 0;
        let v = 0;
        for (let h = 1; h < 16; h++) v += Math.sin(h * phase) / (h * (1 + ((h * f0 - f1) / 200) ** 2));
        p[i] = 0.25 * on * v;
      }
    }),
    negative('one bass note (saw)', 20, (p) => note(p, 0, 20, hz(36), 0.4, { partials: 20 })),
    negative('one low note (saw)', 20, (p) => note(p, 0, 20, hz(33), 0.4, { partials: 30 })),
    negative('one middle note (saw)', 20, (p) => note(p, 0, 20, hz(52), 0.3, { partials: 20 })),
    negative('one bass note (square) and drums', 30, (p) => {
      // the odd overtones alone reach the notes of a minor chord
      note(p, 0, 30, hz(38), 0.3, { partials: 21, odd: true });
      drums(p, 120);
    }),
    negative('walking bass and drums', 30, (p) => {
      for (let i = 0; i < 60; i++) note(p, i * 0.5, 0.5, hz(36 + [0, 2, 4, 5, 7, 9, 10, 7][i % 8]), 0.3, { partials: 10 });
      drums(p, 120);
    }),
  ];
  for (const r of all) {
    assert.equal(r.changes.length, 0, 'no change from what has no chords');
    assert.equal(r.keys.length, 0);
    assert.ok(r.named < 0.05, 'and names no chord');
  }
});

const C = 0; const F = 5; const G = 7; const Am = 21; const Dm = 14; const Em = 16;
const IN_C = [C, F, G, C, Am, Dm, G, C];
const IN_EB = IN_C.map((c) => (c >= 12 ? 12 : 0) + ((c + 3) % 12));
const times = (list, n) => Array.from({ length: n }, () => list).flat();

ok('the key is named; a bridge of eight bars is no key change; a lasting change is one', () => {
  const stay = song([...times(IN_C, 4), ...times(IN_EB, 1), ...times(IN_C, 3)], { bpm: 120 });
  const a = run(stay.frames);
  assert.equal(a.last.key, 0);
  assert.equal(a.last.keyMinor, false);
  assert.ok(a.last.keySure > 0.3);
  assert.deepEqual(a.keys, [], 'the bridge changes nothing');
  const long = song([...times(IN_C, 4), ...times(IN_EB, 2).slice(0, 14), ...times(IN_C, 3)], { bpm: 120 });
  assert.deepEqual(run(long.frames).keys, [], 'nor one of fourteen bars');
  const moved = song([...times(IN_C, 4), ...times(IN_EB, 6)], { bpm: 120 });
  const b = run(moved.frames);
  assert.deepEqual(b.keys.map((k) => k.key), [3]);
  console.log(`   the new key is reported ${(b.keys[0].t - 64).toFixed(0)} s after it starts`);
  assert.equal(Em, 16);
});

const PART = song([C, F, G, Am, Dm, C, Am, F, G, C], { bpm: 120 });

ok('the same frames give the same chords at 30, 60 and 144 steps a second, on the beat', () => {
  const [a, b, c] = [30, 60, 144].map((rate) => run(PART.frames, { rate }));
  assert.ok(a.changes.length >= 6);
  for (const other of [b, c]) {
    assert.deepEqual(other.changes.map((x) => x.chord), a.changes.map((x) => x.chord));
    other.changes.forEach((x, i) => assert.ok(Math.abs(x.t - a.changes[i].t) <= 1 / 30 + 1e-6, `change ${i}`));
  }
  // a change is reported on a beat, or else within the half beat after one
  for (const x of a.changes) assert.ok(x.beat % 1 < 0.55, `beat ${x.beat.toFixed(2)}`);
});

ok('silence reports nothing and ends the song; the fast chroma is one reused array', () => {
  const h = createHarmony();
  const chroma = h.chroma;
  const quiet = run(PART.frames, { h, silent: true });
  assert.equal(quiet.changes.length, 0);
  assert.equal(quiet.named, 0);
  assert.ok(chroma.every((v) => v === 0));
  const on = run(PART.frames, { h });
  assert.equal(h.chroma, chroma);
  assert.equal(Math.max(...chroma), 1);
  const first = on.last;
  assert.equal(h.step(1 / 30, null, { beat: null }), first, 'one reused object');
  // no frames any more: stale, then forgotten
  for (let i = 0; i < 30; i++) h.step(1 / 30, null, { beat: i });
  assert.ok(chroma.every((v) => v === 0));
  assert.equal(first.sure, 0);
  assert.equal(first.changed, false);
  for (let i = 0; i < 200; i++) h.step(1 / 30, null, {});
  assert.equal(first.chord, null);
  assert.equal(first.key, null);
});

console.log(`voidgarden-harmony: ${n} cases`);
