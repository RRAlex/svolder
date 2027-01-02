/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A song heard before: where its parts begin is known, so what comes with one comes on its first beat, and a drop is played on the drop itself. A part is heard only once it has
// begun (./arc-parts.js), so at a first play this is that ear and nothing else, and the page writes down what it heard (../vj/songs.js).
//
// A title can lie, so what is remembered leads only while the music agrees with it:
//   ear    nothing is remembered: what is heard counts
//   seek   there is a record: how loud the last seconds were is held against it around the place the player tells, which is late and rough, until one place fits and no other
//   near   the place is found: the first remembered change has to be heard where it is remembered, by the beat that is heard, and as big. What is heard still counts
//   led    the record leads. Each change it told has to be heard too, and the song has to go on sounding like it
//   again  the player jumped: as `seek`, but the song has proved itself, so one place that fits is enough
//   off    one miss: what is heard counts for the rest of the song, and is what is remembered from then on
// Where the record does not reach (a song half heard) what is heard counts, and is added to it.
//
//   createKnown({ songs })   `step({ bands, loud, events, score, song, place, track, had, guest })`, once a frame: as createParts().step, which it calls, and returns the same kind of object;
//                            `place` the player's `{ at, length, on, even, now }`, `track` its `{ headline, artist }`, `had` how many things are on top to stay, `guest` whether the guest is,
//                            or null while the ball of mirrors has its place: then it is not written down
//     `drop`    in how many beats a remembered drop falls, while it is less than a bar away, or null (./score.js `tellDrop`)
//     `count`   how many things were on top at this place the last time, or null; `guest` whether the guest of ./arc-plan.js was there as the part that plays began, or null where that was not written down
//     `save()`  writes down what was heard so far; `tell()` what is believed, for the checks

import { BANDS } from '../../../core/viz-model.js';
import { SONGS, VOICE_NAMES, covered } from '../vj/songs.js';
import { createParts } from './arc-parts.js';
import { clamp } from '../num.js';

export const KNOWN = Object.freeze({
  /** How loud the song is is kept for each tenth of a second, in fifteen steps. */
  slot: 0.1,
  steps: 15,
  /** How far off the player's place may be, seconds; more is a jump. */
  reach: 1.5,
  /** The slots after which a place may be found, those the comparison looks back over, how far the best place has to be ahead of any other, how alike the two have to be there, and
   * what a place loses for each second it is off. */
  least: 20,
  fade: 200,
  ahead: 6,
  alike: 0.6,
  off: 2,
  /** The song no longer sounds like the record when it is less alike than this for so many slots; as many in which it is that much more alike elsewhere, and it is there. */
  unlike: 0.5,
  better: 0.1,
  /** It goes at another speed when the place it was found at has moved by so many slots. */
  drift: 2,
  unlikeFor: 30,
  /** A line flatter than this says nothing. */
  flat: 0.0016,
  /** A change is the remembered one when its size is within these shares of it, and a miss after eight beats under the last one; one smaller than `clear` (after two, four and eight
   * beats) says nothing. */
  as: Object.freeze([0.7, 1.4]),
  miss: 0.5,
  clear: Object.freeze([0.35, 0.4, 0.35]),
  /** The beat is the remembered one, or counted at half or twice its speed, when its length is by this share. */
  tempo: 0.011,
  /** Looking back, a part begins where the change is biggest, so many beats around where it was told, if it is bigger there by this share; a drop as many before and few after. */
  around: 8,
  bigger: 1.25,
  dropAfter: 3,
  /** The beats a drop has to have been played to be remembered. */
  dropLeast: 9.5,
  /** In the first seconds what the player says is followed when it is off by more than the second number: a new track's place is told anew a moment after it. */
  soon: Object.freeze([2, 0.2]),
  /** A place before this, seconds, is the song's beginning. */
  starts: 3,
  /** The seconds after a jump in which nothing is told while the place is sought. */
  hush: 8,
  /** The least that is written down, seconds; and how much of what is known another hearing has to cover to replace it. */
  worth: 20,
  half: 0.5,
});

const LAGS = Math.round(KNOWN.reach / KNOWN.slot);
const N = LAGS * 2 + 1;
const HELD = 64;
const AFTER = Object.freeze([2, 4, 8]);
/** The beats it takes to look back at a part. */
const BACK = KNOWN.around + 9;

/** Where in a line the last seconds fit best, around a place. */
function createFit() {
  const sums = new Float64Array(N * 6);
  const alike = new Float64Array(N);
  const score = new Float64Array(N);
  const out = { n: 0, lag: 0, alike: 0, ahead: 0, here: 1, told: false };
  const keep = Math.exp(-1 / KNOWN.fade);
  return {
    out,
    reset() { sums.fill(0); Object.assign(out, { n: 0, lag: 0, alike: 0, ahead: 0, here: 1, told: false }); },
    /** The slot `i` is `x` loud; `line` the record's, `mid` the lag (slots) that is looked around, `now` the lag believed. */
    hear(i, x, line, mid, now) {
      let best = 0;
      out.n++;
      for (let l = 0; l < N; l++) {
        const s = l * 6;
        const v = line[i + mid + l - LAGS];
        if (!(v < KNOWN.steps)) { score[l] = -1; alike[l] = 0; continue; }
        const y = v / KNOWN.steps;
        for (let k = 0; k < 6; k++) sums[s + k] *= keep;
        sums[s] += 1; sums[s + 1] += x; sums[s + 2] += y; sums[s + 3] += x * x; sums[s + 4] += y * y; sums[s + 5] += x * y;
        const n = sums[s];
        const va = sums[s + 3] / n - (sums[s + 1] / n) ** 2;
        const vb = sums[s + 4] / n - (sums[s + 2] / n) ** 2;
        const r = va > KNOWN.flat / 8 && vb > KNOWN.flat / 8 ? (sums[s + 5] / n - (sums[s + 1] * sums[s + 2]) / n / n) / Math.sqrt(va * vb) : 0;
        alike[l] = r;
        score[l] = r > 0 ? -0.15 * n * Math.log(1 - Math.min(r, 0.999) ** 2) - KNOWN.off * Math.max(0, Math.abs(l - LAGS) * KNOWN.slot - 0.3) : 0;
        if (score[l] > score[best]) best = l;
      }
      let next = 0;
      for (let l = 0; l < N; l++) if (Math.abs(l - best) > 2 && score[l] > next) next = score[l];
      const [a, b, c] = [score[Math.max(0, best - 1)], score[best], score[Math.min(N - 1, best + 1)]];
      const bend = a + c - 2 * b;
      out.lag = mid + best - LAGS + (bend < 0 ? clamp((0.5 * (a - c)) / bend, -0.5, 0.5) : 0);
      out.alike = alike[best];
      out.ahead = best === 0 || best === N - 1 ? 0 : b - next; // (at the end of what is looked at it may be farther still)
      const at = clamp(Math.round(now) - mid + LAGS, 1, N - 2);
      const s = at * 6;
      const n = sums[s];
      out.told = n > KNOWN.least * 2 && sums[s + 4] / n - (sums[s + 2] / n) ** 2 > KNOWN.flat;
      out.here = Math.max(alike[at - 1], alike[at], alike[at + 1]);
    },
  };
}

export function createKnown({ songs = null } = {}) {
  const ear = createParts();
  const fit = createFit();
  const when = new Float64Array(HELD);
  const s = { songs: null, title: null, artist: null, length: null, track: null };
  const out = { no: 0, key: 0, began: false, back: false, known: false, at: 0, rise: { ...ear.out.rise }, voices: { ...ear.out.voices } };
  const api = { step, save, tell, out, drop: null, count: null, guest: null };

  /** When, by the page's clock, the player last came to another place. */
  let came = -Infinity;

  /** Another song, or none that can be known (`track` null). */
  function begin(track) {
    const rec = track ? songs.get(track) : null;
    Object.assign(s, {
      track, rec, state: rec ? 'seek' : 'ear', proved: false, base: 0, now: null, on: false, lag: 0, mid: 0, found: 0, even: 0, at: 0, seg: null, segs: [], parts: [], drops: [], wait: [], checks: [], next: 0, fall: 0,
      fell: null, dropNo: 0, unlike: 0, sinceJump: Infinity, last: -1e9, sum: 0, frames: 0, slot: null,
    });
    api.drop = null;
    api.count = null;
    api.guest = null;
  }
  begin(null);

  function follow(place, track) {
    const known = songs && place && place.even !== false && place.length >= 30 && place.length <= SONGS.longest && track?.headline ? place.length : null;
    const title = known === null ? null : track.headline;
    const artist = known === null ? null : track.artist ?? '';
    if (title === s.title && artist === s.artist && known === s.length) return;
    save(true);
    Object.assign(s, { title, artist, length: known });
    begin(known === null ? null : { title, artist, length: known });
  }

  /** What is heard from here on hangs together. */
  function cut() {
    settleAll();
    s.seg = { from: s.at, to: s.at, first: ear.beats(), beats: 0, slot: Math.floor(s.at / KNOWN.slot), line: [], lag: null, beat: 0.5 };
    s.segs.push(s.seg);
    s.checks.length = 0;
    s.slot = null;
    s.unlike = 0;
    s.mid = Math.round(s.lag);
    fit.reset();
  }
  /** `anew`: it is the same beginning, told better. */
  function jump(place, anew = false) {
    if (!anew) came = place.now;
    const { state } = s;
    const led = state === 'led' || state === 'again';
    api.drop = null; // (none is near until the place is found again)
    if (s.seg && save(true)) {
      // (what was heard until now is remembered too, wherever it goes on)
      const { lag } = s;
      begin(s.track);
      Object.assign(s, { now: place.now, on: true });
      if (led && s.rec) Object.assign(s, { state: 'again', proved: true, lag });
    } else if (led) s.state = 'again'; else if (state === 'near') s.state = 'seek';
    s.sinceJump = 0;
    s.base = place.at - place.now;
    s.at = place.at;
    cut();
    aim();
  }
  /** The place in the record. */
  const there = () => s.at + s.lag * KNOWN.slot;
  /** What comes next in the record: also what began a moment ago, while this was not known. */
  function aim() {
    if (!s.rec) return;
    const at = Math.max(s.seg.from + s.lag * KNOWN.slot + 0.02, there() - 9 * s.seg.beat);
    s.next = s.rec.parts.findIndex((p) => p.at > at);
    if (s.next < 0) s.next = s.rec.parts.length;
    s.fall = s.rec.drops.findIndex((d) => d.at > at);
    if (s.fall < 0) s.fall = s.rec.drops.length;
  }
  const inside = (at) => s.rec.cover.some(([a, b]) => at >= a && at <= b);

  /** The song's clock: the page's own, set by what the player says. */
  function count(place, quiet) {
    const gap = s.now === null ? 0 : place.now - s.now;
    s.now = place.now;
    if (!place.on) { s.on = false; return false; }
    if (!s.seg) { jump(place); s.on = true; return true; }
    const at = place.now + s.base;
    const away = place.at - at;
    if (!s.on) {
      s.on = true;
      // (after a pause it goes on where it stood)
      if (Math.abs(place.at - s.at) < KNOWN.reach / 2) { s.base = place.at - place.now; s.at = place.at; } else jump(place);
    } else if (Math.abs(away) > KNOWN.reach) jump(place);
    else if (Math.abs(away) > KNOWN.soon[1] && place.now - came < KNOWN.soon[0]) jump(place, true);
    else {
      s.at = at;
      if (gap > 1) cut();
    }
    s.seg.to = s.at;
    s.sinceJump += gap;
    return !quiet;
  }

  function miss() {
    s.state = 'off';
    s.covered = covered(s.rec);
    s.rec = null;
    s.checks.length = 0;
    api.drop = null;
  }

  /** One tenth of a second was `x` loud. */
  function slot(i, x) {
    const { seg } = s;
    while (seg.line.length < i - seg.slot) seg.line.push(15);
    seg.line[i - seg.slot] = clamp(Math.round(x * KNOWN.steps), 0, KNOWN.steps - 1);
    if (!s.rec) return;
    fit.hear(i, x, s.rec.line, s.mid, s.lag);
    const { n, lag, alike, ahead, told, here } = fit.out;
    const found = n >= KNOWN.least && alike > KNOWN.alike && ahead > KNOWN.ahead;
    if (s.state === 'seek' || s.state === 'again') {
      if (!found) return;
      s.lag = lag;
      s.found = lag;
      seg.lag = lag;
      s.state = s.state === 'again' ? 'led' : 'near';
      aim();
      return;
    }
    const by = lag - s.lag;
    if (found && Math.abs(by) <= 2) { s.lag += by * 0.1; seg.lag = s.lag; }
    if (Math.abs(s.lag - s.found) > KNOWN.drift) { miss(); return; }
    const other = found && Math.abs(by) > 2.5 && alike > here + KNOWN.better;
    s.unlike = other || (told && here < KNOWN.unlike) ? s.unlike + 1 : 0;
    if (s.unlike < KNOWN.unlikeFor) return;
    s.unlike = 0;
    if (other) { s.lag = lag; s.found = lag; seg.lag = lag; s.state = 'near'; s.checks.length = 0; aim(); } else if (s.state === 'led') miss(); else { s.state = 'seek'; fit.reset(); }
  }

  /** How big the change at the beat `k` is after `n` beats, a beat more or less. */
  const change = (k, n) => Math.max(ear.change(k - 1, n, 8, s.seg.first), ear.change(k, n, 8, s.seg.first), ear.change(k + 1, n, 8, s.seg.first));
  const sizeOf = (k) => AFTER.map((n) => ear.change(k, n, 8, s.seg.first));

  /** Looking back at what was told at the beat `w.k`: the beat it began on, and what it brought. */
  function settle(w) {
    const { seg } = s;
    const first = seg.first + (seg.from < KNOWN.starts ? 2 : 8);
    let best = w.k;
    let most = ear.change(w.k, 8, 8, seg.first) * (w.drop ? 1 : KNOWN.bigger);
    for (let k = Math.max(first, w.k - KNOWN.around - (w.drop ? 1 : 0)); k <= Math.min(ear.beats() - 4, w.k + (w.drop ? KNOWN.dropAfter : KNOWN.around)); k++) {
      const v = ear.change(k, 8, 8, seg.first);
      if (v > most) { most = v; best = k; }
    }
    if (best < first) return;
    const at = when[best % HELD];
    const mark = { at, sizes: sizeOf(best), beat: seg.beat, seg };
    if (w.drop) { if (w.beats >= KNOWN.dropLeast && !s.drops.some((d) => d.seg === seg && Math.abs(d.at - at) < 6 * seg.beat)) s.drops.push(mark); return; }
    if (s.parts.some((p) => p.seg === seg && Math.abs(p.at - at) < 6 * seg.beat)) return;
    const now = ear.voicesOver(best, best + 8, {});
    const was = ear.voicesOver(Math.max(seg.first, best - 8), best, {});
    s.parts.push(Object.assign(mark, { key: w.key, back: w.back, count: w.count ?? 0, guest: w.guest, voices: now, rise: Object.fromEntries(VOICE_NAMES.map((v) => [v, clamp(now[v] - was[v], -1, 1)])) }));
  }

  /** What waits for its next beats is judged by those there are. */
  function settleAll() {
    while (s.wait.length) { const w = s.wait.shift(); if (ear.beats() >= w.k + 4) settle(w); }
  }

  /** How many times as long as the beat remembered at `q` the one that is heard is: 0.5, 1 or 2, or 0 where it is another beat. */
  const beatsOf = (q, bps) => [1, 0.5, 2].find((r) => Math.abs(bps * q.beat * r - 1) < KNOWN.tempo) ?? 0;
  /** How big the change at `q` was `n` beats after it, by the beat that is heard; 0 where that is not known. */
  function sizeAt(q, n, bps) {
    const i = AFTER.indexOf(n * beatsOf(q, bps));
    return i >= 0 && q.sizes[i] >= KNOWN.clear[i] ? q.sizes[i] : 0;
  }

  function tellPart(q, at) {
    Object.assign(out, { no: out.no + 1, key: q.key, began: true, back: q.back, at });
    Object.assign(out.rise, q.rise);
    Object.assign(out.voices, q.voices);
    s.last = at;
  }

  /** The first change that is remembered, heard where it is. */
  function prove(score) {
    const beat = Math.floor(score.pos);
    for (const q of s.rec.parts) {
      const x = score.pos + (q.at - there()) * score.bps;
      if (x > beat) break;
      const at = Math.round(x);
      const n = beat - at;
      const k = ear.beats() - n;
      if (!AFTER.includes(n) || k - s.seg.first < 8 || k < s.even) continue;
      const size = sizeAt(q, n, score.bps);
      if (!size) continue;
      const now = change(k, n);
      if (now > size * KNOWN.as[0] && now < size * KNOWN.as[1]) {
        s.state = 'led';
        s.proved = true;
        aim();
        if (Math.abs(s.last - at) > 8) tellPart(q, at);
        return;
      }
      if (n === 8 && now < size * KNOWN.miss) { miss(); return; }
    }
  }

  /** What is heard at each beat's end. */
  function onBeat(score) {
    const n = ear.beats();
    const { seg } = s;
    if (Math.abs(score.bps * seg.beat - 1) > KNOWN.tempo) s.even = n; // (the beats before this one were counted otherwise)
    seg.beat = 1 / score.bps;
    when[n % HELD] = s.at - (score.pos - Math.floor(score.pos)) / score.bps;
    while (s.wait.length && n >= s.wait[0].k + BACK) settle(s.wait.shift());
    if (s.state === 'near') prove(score);
    while (s.state === 'led' && s.checks.length && n >= s.checks[0].k + 8) {
      const { k, q } = s.checks.shift();
      if (k >= s.even && k - seg.first >= 8 && sizeAt(q, 8, score.bps) && change(k, 8) < q.sizes[2] * KNOWN.miss) miss();
    }
  }

  /** What was heard is written down by its beat. */
  function note(p, score, had, guest) {
    const n = ear.beats();
    const beat = Math.floor(score.pos);
    for (const w of s.wait) if (!w.drop && w.count === null) { w.count = had; w.guest = guest; }
    if (p.began) {
      if (p.no > 1) s.wait.push({ k: n - (beat - p.at), key: p.key, back: p.back, count: null, guest: null });
      else if (s.seg.from < KNOWN.starts) s.parts.push({ at: Math.max(0, s.at - (score.pos - p.at) / score.bps), sizes: [0, 0, 0], beat: 1 / score.bps, seg: s.seg, key: p.key, back: false, count: 0, guest: false, voices: { ...p.voices }, rise: { ...p.rise } });
    }
    if (p.known) { const w = s.wait.findLast((x) => !x.drop) ?? s.parts.at(-1); if (w) w.key = p.key; }
    const f = score.fell;
    if (f.on && f.no !== s.dropNo) { s.dropNo = f.no; s.fell = { k: n - (beat - Math.round(score.pos - f.beat)), drop: true, beats: 0 }; if (s.fell.k > s.seg.first) s.wait.push(s.fell); }
    if (f.on && s.fell) s.fell.beats = f.beat;
  }

  /** What the record tells of this moment. */
  function lead(score) {
    const { pos, bps } = score;
    const at = there();
    const beatOf = (q) => Math.round(pos + (q.at - at) * bps);
    const { parts, drops } = s.rec;
    const back = ear.beats() - Math.floor(pos);
    for (; s.next < parts.length; s.next++) {
      const q = parts[s.next];
      const beat = beatOf(q);
      if (pos < beat - 1e-6) break;
      if (pos - beat > 8.5) continue; // (it began while the page was away)
      if (Math.abs(s.last - beat) > 8) tellPart(q, beat);
      s.checks.push({ k: back + beat, q });
    }
    api.drop = null;
    for (; s.fall < drops.length; s.fall++) {
      const beat = beatOf(drops[s.fall]);
      if (pos < beat + 0.5) { if (beat - pos < 4) api.drop = (drops[s.fall].at - at) * bps; break; }
      s.checks.push({ k: back + beat, q: drops[s.fall] });
      s.checks.sort((a, b) => a.k - b.k);
    }
  }

  function step(frame) {
    const { score, place = null, track = null, bands = null, had = 0, guest = false } = frame;
    follow(place, track);
    const was = ear.beats();
    const p = ear.step(frame);
    if (s.songs !== score.songs) { s.songs = score.songs; out.no = 0; s.last = -1e9; if (s.track && s.seg) { cut(); s.dropNo = 0; } }
    if (score.slip) s.last += score.slip;
    out.began = false;
    out.known = false;
    Object.assign(out.voices, p.voices);
    let hears = true;
    if (s.track && count(place, score.quiet)) {
      if (bands?.left) {
        const i = Math.floor(s.at / KNOWN.slot);
        if (i !== s.slot) { if (s.frames && s.slot !== null && s.slot >= s.seg.slot) slot(s.slot, s.sum / s.frames); s.slot = i; s.sum = 0; s.frames = 0; }
        let v = 0;
        for (let b = 0; b < BANDS; b++) v += Math.max(bands.left[b], bands.right[b]);
        s.sum += v / BANDS;
        s.frames++;
      }
      if (ear.beats() !== was) onBeat(score);
      note(p, score, had, guest);
      if (s.state === 'led') lead(score);
      if (s.rec) {
        const known = inside(there());
        // (just after a jump the change that is heard is the jump's)
        hears = p.no === 1 || !(known && (s.state === 'led' || (s.state === 'again' && s.sinceJump < KNOWN.hush)));
        const q = known ? s.rec.parts.findLast((x) => x.at <= there()) : null;
        api.count = known ? q?.count ?? 0 : null;
        // (a part that is told by its beat may be a moment ahead of its place)
        api.guest = (known && s.state === 'led' ? s.rec.parts[s.next - 1] : q)?.guest ?? null;
      } else { api.count = null; api.guest = null; }
    }
    if (hears && p.began && !out.began && Math.abs(s.last - p.at) > (s.state === 'led' ? 8 : 0)) {
      Object.assign(out, { no: out.no + 1, key: p.key, began: true, back: p.back, at: p.at });
      Object.assign(out.rise, p.rise);
      s.last = p.at;
    }
    if (hears && p.known && !out.began) { out.key = p.key; out.back = true; out.known = true; }
    // (until the song has proved itself the record says only what was there where the page was opened)
    if (out.no > 1 && s.state !== 'led' && s.state !== 'again') api.guest = null;
    return out;
  }

  /** The record of what is known now: what was remembered and what was heard besides, or what was heard alone; null where there is nothing new. */
  function sum() {
    const { track, rec } = s;
    const len = track.length;
    const heard = s.segs.map((g) => {
      const start = g.from < KNOWN.starts ? 0 : g.from + 8 * g.beat;
      const end = g.to > len - 12 ? len : g.to - BACK * g.beat;
      return { g, start, end };
    }).filter((x) => x.end - x.start > 4);
    const seconds = heard.reduce((n, x) => n + x.end - x.start, 0);
    if (seconds < KNOWN.worth) return null;
    const adds = rec && s.proved;
    if (rec && !adds && seconds < Math.max(60, covered(rec) * KNOWN.half)) return null;
    if (!rec && s.state === 'off' && seconds < s.covered * KNOWN.half) return null;
    const next = { len, cover: [], parts: [], drops: [], line: new Uint8Array(Math.ceil(len / KNOWN.slot)).fill(15) };
    if (adds) { next.cover.push(...rec.cover); next.parts.push(...rec.parts); next.drops.push(...rec.drops); next.line.set(rec.line.subarray(0, next.line.length)); }
    const names = new Map(); // (which of the ear's parts is which of the record's)
    const lagOf = (g) => (adds ? g.lag : 0);
    const moved = (x) => x.at + lagOf(x.seg) * KNOWN.slot;
    const mine = (list) => list.filter((x) => lagOf(x.seg) !== null).sort((a, b) => moved(a) - moved(b));
    const parts = mine(s.parts);
    for (const p of parts) { const q = next.parts.find((x) => Math.abs(x.at - moved(p)) < 1.5 * p.beat); if (q && !names.has(p.key)) names.set(p.key, q.key); }
    let newest = next.parts.reduce((n, p) => Math.max(n, p.key), 0);
    const add = (list, x, more) => {
      const at = moved(x);
      if (at < 0 || at > len || (adds && rec.cover.some(([a, b]) => at >= a && at <= b)) || list.some((y) => Math.abs(y.at - at) < 6 * x.beat)) return;
      list.push({ at, sizes: x.sizes, beat: x.beat, ...more?.() });
    };
    for (const p of parts) add(next.parts, p, () => { if (!names.has(p.key)) names.set(p.key, ++newest); return { key: names.get(p.key), back: p.back, count: p.count, guest: p.guest, rise: p.rise, voices: p.voices }; });
    for (const d of mine(s.drops)) add(next.drops, d);
    next.parts.sort((a, b) => a.at - b.at);
    next.drops.sort((a, b) => a.at - b.at);
    for (const { g, start, end } of heard) {
      const lag = lagOf(g);
      if (lag === null) continue;
      next.cover.push([Math.max(0, start + lag * KNOWN.slot), Math.min(len, end + lag * KNOWN.slot)]);
      const from = g.slot + Math.round(lag);
      g.line.forEach((v, i) => { if (next.line[from + i] === 15) next.line[from + i] = v; });
    }
    next.cover.sort((a, b) => a[0] - b[0]);
    next.cover = next.cover.reduce((list, [a, b]) => { const l = list.at(-1); if (l && a <= l[1] + 0.5) l[1] = Math.max(l[1], b); else list.push([a, b]); return list; }, []);
    return next;
  }
  /** `ends`: what is heard next hangs together with none of it. Whether there was anything to write. */
  function save(ends = false) {
    if (!s.track) return false;
    if (ends) settleAll();
    const next = sum();
    if (next) songs.put(s.track, next);
    return next !== null;
  }
  function tell() {
    const { alike, ahead, here } = fit.out;
    return { state: s.state, lag: s.lag * KNOWN.slot, at: s.at, alike, ahead, here, parts: s.rec?.parts.length ?? 0 };
  }
  return api;
}
