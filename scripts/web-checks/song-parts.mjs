/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What Void Garden hears of the fake host's test songs, against what was written: the frames `write_the_songs_frames`
// (bins/svolderd/src/host/song/tests.rs) wrote, through the page's own feed (features, director, live VJ, rhythm, song
// memory). It prints and judges nothing; `make song-parts` runs both. Of the beat it prints every link of the chain by itself:
// the analyser's tempo and phase in the frames, the beats the director counts, and where its count puts the bar lines.
//
//   node song-parts.mjs <song>.jsonl... [--trace]
import { readFileSync } from 'node:fs';
import { createFeed } from '../../bins/svolderd/web/themes/voidgarden/scene-wire.js';

const args = process.argv.slice(2);
const trace = args.includes('--trace');
const files = args.filter((a) => !a.startsWith('--'));
const RATE = 60;
/** A written frame as the stream sends it: the bands in base64. */
const wire = (line) => {
  const frame = JSON.parse(line);
  for (const side of ['l', 'r']) frame[side] = Buffer.from(frame[side]).toString('base64');
  return JSON.stringify(frame);
};
/** `v` as the nearest way round `n`. */
const wrap = (v, n) => v - n * Math.round(v / n);
const f1 = (v) => (v === null || v === undefined || Number.isNaN(v) ? '-' : v.toFixed(1));

for (const file of files) {
  const [head, ...lines] = readFileSync(file, 'utf8').trim().split('\n');
  const song = JSON.parse(head);
  const frames = lines.map((line) => JSON.parse(line));
  const times = frames.map((frame) => frame.t);
  const barS = 240 / song.bpm;
  const feed = createFeed({});
  feed.capture({ capture: 'running', sink: 'fake' });
  const page = { host: { track: { headline: song.title, artist: 'The Fakes' } } };
  const heard = [];
  const struck = []; // the beat events, each with the song's own beat it came at
  const log = [];
  const count = {};
  const note = (bar, text) => log.push({ bar, text });
  let was = {};
  let next = 0;
  const end = times.at(-1);
  feed.hello(0, 0);
  for (let i = 1; i <= (end / 1000) * RATE; i++) {
    const now = (i * 1000) / RATE;
    while (next < lines.length && times[next] <= now) feed.push(wire(lines[next++]), now);
    const s = feed.step(1 / RATE, now, { page });
    const d = s.director;
    const bar = now / 1000 / barS;
    const is = {
      section: d.section, pending: d.pending, part: s.vj.part, passage: s.rhythm.on ? s.rhythm.kind : null, bpm: d.bpm,
    };
    for (const key of ['section', 'part', 'passage', 'bpm']) if (is[key] !== was[key] && is[key] !== null) note(bar, `${key} ${is[key]}`);
    if (is.pending !== was.pending && is.pending) note(bar, `hears ${is.pending}`);
    if (s.song.returned) note(bar, `back: stretch ${s.song.section}, time ${s.song.times}`);
    for (const e of s.events) {
      if (e.type === 'beat') struck.push({ at: bar * 4, beat: e.beat });
      const part = song.parts.findIndex((p) => bar >= p.bar && bar < p.bar + p.bars);
      const c = count[part] ??= {};
      c[e.type] = (c[e.type] ?? 0) + 1;
    }
    was = is;
    heard.push({
      bar, ...is, loud: s.features.loud, raw: s.raw.loud, flux: s.features.flux, tension: s.vj.tension, frame: feed.model?.frame?.bpm ?? null, off: wrap(d.beat - bar * 4, 4), sure: d.one.sure, width: s.features.width, cent: s.features.cent,
    });
  }
  const from = (bar, bars, test) => heard.find((h) => h.bar >= bar && h.bar < bar + bars && test(h));
  const mean = (list, key) => list.reduce((a, h) => a + h[key], 0) / Math.max(1, list.length);
  console.log(`\n${song.title}: ${song.bpm} BPM, ${song.parts.at(-1).bar + song.parts.at(-1).bars} bars, ${(end / 1000).toFixed(1)} s`);
  console.log('written            level  loud  width bright | the page hears it');
  song.parts.forEach((p, i) => {
    const own = heard.filter((h) => h.bar >= p.bar && h.bar < p.bar + p.bars);
    const list = (key) => own.reduce((a, h) => { if (a.at(-1)?.[0] !== h[key]) a.push([h[key], h.bar]); return a; }, []).map(([v, b]) => `${v}@${(b - p.bar).toFixed(1)}`).join(' ');
    const c = count[i] ?? {};
    const db = 20 * Math.log10(mean(own, 'raw') / 3.2);
    console.log(`${String(p.bar).padStart(3)} ${p.what.padEnd(6)} ${String(p.bars).padStart(2)} bars ${db.toFixed(1).padStart(6)} ${own.at(-1).loud.toFixed(2).padStart(5)} ${mean(own, 'width').toFixed(2).padStart(6)} ${mean(own, 'cent').toFixed(2).padStart(6)} | ${list('part')} | a bar: ${['kick', 'snare', 'hat', 'peak'].map((k) => `${k} ${f1((c[k] ?? 0) / p.bars)}`).join(' ')} | tension ${Math.max(...own.map((h) => h.tension)).toFixed(2)}`);
  });
  for (const p of song.parts) {
    if (p.what === 'drop') {
      const first = heard.find((h) => h.bar >= p.bar - 2 && h.bar < p.bar + p.bars && (h.pending === 'drop' || h.section === 'drop'));
      console.log(`drop at ${p.bar}: heard ${f1(first && first.bar - p.bar)} bars after, its section ${f1(from(p.bar, p.bars, (h) => h.section === 'drop')?.bar - p.bar)}, a passage ${f1(from(p.bar, p.bars, (h) => h.passage === 'drop')?.bar - p.bar)}`);
    } else if (p.what === 'build' || p.what === 'break') {
      const want = (h) => h.section === p.what || (p.what === 'break' && h.section === 'intro');
      console.log(`${p.what} at ${p.bar}: its section ${f1(from(p.bar, p.bars, want)?.bar - p.bar)} bars after${from(p.bar - 0.05, 0.05, want) ? ' (it was on already)' : ''}`);
    }
  }
  // the bar lines: where the page's own one is at each written one
  const lines4 = [];
  for (let b = 4; b < song.parts.at(-1).bar; b++) {
    const h = heard.find((x) => x.bar >= b);
    lines4.push({ b, off: h.off, sure: h.sure });
  }
  const right = lines4.filter((l) => Math.abs(l.off) < 0.25);
  console.log(`bar lines: ${right.length} of ${lines4.length} within a quarter of a beat; wrong: ${lines4.filter((l) => Math.abs(l.off) >= 0.25).map((l) => `${l.b}(${l.off.toFixed(1)})`).join(' ') || 'none'}`);
  // the links: the frames, the count, the bar lines after the first sixteen bars
  const share = (list, test) => `${((100 * list.filter(test).length) / Math.max(1, list.length)).toFixed(0)} %`;
  const beatMs = 60000 / song.bpm;
  const timed = frames.filter((f) => f.bpm !== null);
  const late = timed.map((f) => wrap(f.phase / 256 - f.t / beatMs, 1) * beatMs).sort((a, b) => a - b);
  console.log(`the analyser: a tempo in ${share(frames, (f) => f.bpm !== null)} of the frames, within 1 BPM in ${share(timed, (f) => Math.abs(f.bpm - song.bpm) <= 1)} of them, its half or double in ${share(timed, (f) => Math.abs(f.bpm / song.bpm - 1) > 0.3)}; the phase ${late[late.length >> 1]?.toFixed(0)} ms off in the middle, over an eighth of a beat off in ${share(late, (ms) => Math.abs(ms) > beatMs / 8)}`);
  let missed = 0;
  let extra = 0;
  for (let i = 1; i < struck.length; i++) {
    const went = Math.round(struck[i].at - struck[i - 1].at);
    if (went > 1) missed += went - 1; else if (went < 1) extra++;
  }
  const counted = struck.map((e) => wrap(e.beat - e.at, 4)).map(Math.round);
  console.log(`the count: ${struck.length} beats, ${missed} missed, ${extra} too many; moved against the music ${counted.filter((v, i) => i > 0 && v !== counted[i - 1]).length} times`);
  const after = lines4.filter((l) => l.b >= 16);
  let run = 0;
  let longest = 0;
  for (const l of after) { run = Math.abs(l.off) > 0.5 ? run + 1 : 0; longest = Math.max(longest, run); }
  const ones = struck.filter((e) => e.at >= 64 && Math.abs(wrap(e.at, 4)) < 0.5);
  console.log(`the one, after 16 bars: ${share(after, (l) => Math.abs(l.off) <= 0.125)} of the bar lines within an eighth of a beat, at most ${longest} bars in a row on another beat; ${share(ones, (e) => e.beat % 4 === 0)} of the beat events on a bar line numbered as one; sure ${(after.reduce((a, l) => a + l.sure, 0) / Math.max(1, after.length)).toFixed(2)}, over half sure and wrong at ${after.filter((l) => l.sure > 0.5 && Math.abs(l.off) > 0.5).length} bars`);
  if (trace) {
    console.log(log.map((l) => `  ${l.bar.toFixed(1).padStart(6)} ${l.text}`).join('\n'));
    let k = 0;
    for (const h of heard) if (h.bar >= k) { k++; console.log(`   bar ${h.bar.toFixed(0)} raw ${h.raw.toFixed(2)} loud ${h.loud.toFixed(2)} flux ${h.flux.toFixed(2)} ${h.section}/${h.pending} ${h.part} t${h.tension.toFixed(2)} bpm ${h.bpm} off ${h.off.toFixed(2)}`); }
  }
}
