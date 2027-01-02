/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What a song puts on top of the scene as it goes on, in plain node: where its parts begin and which come back (themes/voidgarden/proto/arc-parts.js), what comes with
// them, when all play as one and how much is there where a page is opened (proto/arc-plan.js), the melody's line (proto/arc-tune.js), the debug words (proto/index.js),
// the player's place in the frame (scene-wire.js), and the layer that draws it all in every open place and room (layers/arc.js).
//   node voidgarden-arc.mjs [name]      (`name`: only the cases whose name holds it)
import assert from 'node:assert/strict';
import { SOUNDS } from './fixtures/part-sounds.mjs';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { PARTS, createParts } = await import(`${VG}proto/arc-parts.js`);
const { ARC, GUEST, NAMES, VOICES, WAYSIDE, createArc } = await import(`${VG}proto/arc-plan.js`);
const { TUNE, createTune } = await import(`${VG}proto/arc-tune.js`);
const { arcAsked, isProtoWord } = await import(`${VG}proto/index.js`);
const { MEASURES, moodFor } = await import(`${VG}proto/mood.js`);
const { BANDS, bandCentreHz } = await import(new URL('../../../bins/svolderd/web/core/viz-model.js', import.meta.url).href);
const { songPlace } = await import(`${VG}scene-wire.js`);

const { ok } = cases(process.argv[2]);
const mood = (more = {}) => moodFor({}, { ...Object.fromEntries(MEASURES.map((name) => [name, 0.5])), sure: 1, key: 1, ...more }, 1);
const FPS = 60;
const BPS = 2;

/** A made-up song through the detector and the plan: `form` is `[[kind, beats], ...]`; `each(state)` after every frame; with `fills` every second bar ends on a louder beat, with `jump: [beat, seconds]` its player jumps on. */
function play(form, { heard = mood(), seed = 5, length = null, from = 0, drops = [], each = null, level = 1, silent = 0, fills = false, jump = null } = {}) {
  const parts = createParts();
  const arc = createArc();
  const bands = { left: new Float32Array(BANDS), right: new Float32Array(BANDS) };
  const score = { songs: 1, pos: 0, bps: BPS, slip: 0, beat: 1, quiet: false, level, heard, fell: { no: 0, on: false, beat: 0 } };
  const began = [];
  const added = [];
  const total = form.reduce((sum, [, beats]) => sum + beats, 0);
  let start = 0;
  let fellAt = -1;
  for (const [kind, beats] of form) {
    const a = SOUNDS[kind];
    for (let f = 0; f < (beats / BPS) * FPS; f++) {
      const t = start / BPS + f / FPS;
      const pos = start + (f / FPS) * BPS;
      const beat = Math.floor(pos + 1e-9);
      const first = f === 0 || Math.floor(pos - BPS / FPS + 1e-9) !== beat;
      for (let i = 0; i < BANDS; i++) {
        const hz = bandCentreHz(i);
        const base = hz < 160 ? a.bass : hz < 1600 ? a.mid * 0.5 : a.top;
        const pitch = ((Math.round(12 * Math.log2(hz / 440) + 9) % 12) + 12) % 12;
        bands.left[i] = bands.right[i] = base + (hz > 160 && hz < 1600 && a.notes.includes(pitch) ? a.mid * 0.5 : 0) + 0.02 * Math.sin(i * 3.1 + beat * 1.7);
      }
      const fill = fills && beat % 8 === 7;
      if (fill) for (let i = 0; i < BANDS; i++) { bands.left[i] *= 1.3; bands.right[i] *= 1.3; }
      const events = [];
      if (first && a.kick) events.push({ type: 'kick' });
      if (first && a.snare && beat % 2 === 1) events.push({ type: 'snare' });
      if (first && a.hat) for (let k = 0; k < a.hat; k++) events.push({ type: 'hat' });
      score.pos = pos;
      if (drops.includes(beat) && score.fell.no !== drops.indexOf(beat) + 1) { score.fell = { no: drops.indexOf(beat) + 1, on: true, beat: 0 }; fellAt = beat; }
      if (score.fell.on && pos - fellAt > 64) score.fell.on = false;
      if (score.fell.on) score.fell.beat = pos - fellAt;
      score.quiet = pos < silent;
      const p = parts.step({ bands, loud: a.loud + (fill ? 0.08 : 0), events: score.quiet ? [] : events, score });
      if (p.began) began.push({ pos: p.at, late: pos - p.at, kind, no: p.no, key: p.key, back: p.back, rise: { ...p.rise } });
      if (p.known) began.at(-1).key = p.key, began.at(-1).back = true;
      const at = length === null ? null : from + t + (jump && pos >= jump[0] ? jump[1] : 0);
      const o = arc.step({ parts: p, score, seed, at, length });
      if (o.added) added.push({ pos, voice: o.added.voice, step: o.added.step });
      each?.({ pos, kind, parts: p, arc: o, beats: total });
    }
    start += beats;
  }
  return { began, added, arc, parts };
}
const SONG = [['intro', 32], ['verse', 32], ['chorus', 32], ['verse', 32], ['chorus', 32], ['bridge', 32], ['chorus', 32]];
const starts = (form) => { let at = 0; return form.map(([, beats]) => { at += beats; return at; }).slice(0, -1); };

ok('a part is known within a bar or two of its first beat', () => {
  const { began } = play(SONG);
  const late = [];
  for (const at of starts(SONG)) {
    const hit = began.find((b) => Math.abs(b.pos - at) <= 1);
    assert.ok(hit, `no part at beat ${at}: ${JSON.stringify(began.map((b) => b.pos))}`);
    late.push(hit.late);
  }
  assert.ok(late.every((b) => b <= 8.1), `late by ${late}`);
  assert.equal(began.length, starts(SONG).length + 1, `parts at ${began.map((b) => b.pos)}`);
});

ok('a part heard before is known again', () => {
  const { began } = play(SONG);
  const keyAt = (at) => began.find((b) => Math.abs(b.pos - at) <= 1).key;
  const [verse, chorus, verse2, chorus2, bridge, chorus3] = starts(SONG).map(keyAt);
  assert.equal(verse2, verse);
  assert.equal(chorus2, chorus);
  assert.equal(chorus3, chorus);
  assert.equal(new Set([verse, chorus, bridge]).size, 3);
});

ok('an even song is one part', () => {
  for (const fills of [false, true]) {
    const { began } = play([['chorus', 160]], { fills });
    assert.equal(began.length, 1, `${began.map((b) => b.pos)}`);
  }
});

ok('a drop is a part on its first beat', () => {
  const { began } = play([['verse', 40], ['chorus', 40]], { drops: [40] });
  const hit = began.find((b) => b.pos === 40);
  assert.ok(hit && hit.late < 0.1, JSON.stringify(began));
});

ok('the first part adds nothing: the song begins as it is', () => {
  const { added } = play([['intro', 24]]);
  assert.equal(added.length, 0);
});

ok('a drop in the first seconds brings the first thing on its beat, and only that', () => {
  for (const beat of [4, 9, 14]) {
    for (const length of [null, 240]) {
      const { added, arc } = play([['intro', beat], ['chorus', 30]], { drops: [beat], length });
      const here = added.filter((a) => a.pos < beat + 12);
      assert.deepEqual(here.map((a) => a.pos), [beat], `a drop at ${beat} of ${length}: ${JSON.stringify(added)}`);
      assert.ok(arc.things.length >= 1);
    }
  }
  const { added } = play([['verse', 40], ['chorus', 40]], { drops: [40, 60] });
  assert.deepEqual([40, 60].map((at) => added.filter((a) => a.pos >= at && a.pos < at + 12).length), [1, 1], 'a drop brings more than one');
});

/** What is on top to stay: all but the one that comes and goes (voidgarden-stones.mjs has that). */
const staying = (o) => o.things.filter((x) => x.voice !== GUEST.voice);

ok('each new part adds one, and it stays', () => {
  const { added, arc } = play(SONG);
  assert.ok(added.length >= 3, `${added.length}`);
  const seen = [];
  play(SONG, { each: ({ arc: o }) => { const now = staying(o).map((x) => x.voice); assert.ok(seen.every((v) => now.includes(v)), 'something went away'); seen.splice(0, seen.length, ...now); } });
  assert.equal(new Set(arc.things.map((x) => x.voice)).size, arc.things.length, 'two things play the same voice');
});

ok('what comes plays what the part brought', () => {
  const { added } = play([['bridge', 32], ['chorus', 32]]);
  const [first] = added;
  // (the chorus brings the kick, the hats and the bass over the bridge)
  assert.ok(['waves', 'sparks', 'bows'].includes(first.voice), first.voice);
});

// ------------------------------------------------------------------ what stands at both sides of the way comes and leaves
/** When it stood in a made-up song, places in beats: `visits` `[{ from, to, by, went, alone }]` (`to` null: it is there
 * at the end), `share` of the time. */
function stood(form, how = {}) {
  const visits = [];
  let [was, all, there] = [false, 0, 0];
  play(form, { ...how, each: ({ pos, parts, arc: o }) => {
    const x = o.things.find((y) => y.voice === WAYSIDE.voice);
    const on = Boolean(x) && (x.left ?? null) === null;
    all++;
    if (on || (x && pos - x.left < WAYSIDE.go)) there++;
    const by = parts.began ? 'part' : 'other';
    if (on && !was) visits.push({ from: pos, to: null, by, key: parts.key, own: x.key, alone: o.kept === 1 });
    if (on) visits.at(-1).alone ||= o.kept === 1;
    if (!on && was) Object.assign(visits.at(-1), { to: pos, went: parts.began ? 'part' : 'bar' });
    was = on;
  } });
  return { visits, share: there / all };
}
/** Songs that call it early and late: a fast, loud, dark mood and others. */
const LONG = [...SONG, ['solo', 32], ['chorus', 32], ['bridge', 32], ['chorus', 48]];
const CALLS = [
  mood({ tempo: 1, loud: 1, minor: 1 }), mood({ tempo: 0.8, loud: 0.8, minor: 0.6, tune: 0.7 }),
  mood({ bass: 0.8, tempo: 0.7, loud: 0.8 }), mood(),
];
const visitOf = ({ from, to, by, went, alone }) => (
  `${from.toFixed(1)}-${to?.toFixed(1) ?? 'end'} (${by}, ${went ?? ''}${alone ? ', alone' : ''})`);
const tell = ({ visits, share }) => `${(share * 100).toFixed(0)} %: ${visits.map(visitOf).join(' ')}`;

ok('the columns stand for a part, 64 beats at the most, and are away for 48 before they come again', () => {
  let [all, times] = [0, 0];
  for (const heard of CALLS) for (const seed of [5, 11]) for (const drops of [[], [64], [64, 192]]) {
    const got = stood(LONG, { heard, seed, drops, length: 184 });
    assert.ok(got.visits.length >= 1, 'they never come');
    all += got.share;
    times++;
    got.visits.forEach((v, i) => {
      if (v.to !== null && !v.alone) assert.ok(v.to - v.from >= 15.9 && v.to - v.from <= 64.1, tell(got));
      if (i) assert.ok(v.from - got.visits[i - 1].to >= 48, tell(got));
    });
  }
  assert.ok(all / times > 0.18 && all / times < 0.42, `there ${((all / times) * 100).toFixed(0)} % of the time`);
});

ok('the columns come again with the part that brought them and with a drop, and a drop keeps them', () => {
  // (a stream: the parts that come back bring nothing new)
  const three = [['bridge', 32], ['chorus', 32], ['verse', 32]];
  const round = [...three, ...three, ...three];
  const heard = mood({ tempo: 1, loud: 1, minor: 1 });
  const own = stood(round, { heard });
  const back = own.visits.filter((v) => v.key === own.visits[0].key);
  assert.ok(back.length >= 2, `their part comes three times: ${tell(own)}`);
  const even = [...three, ['chorus', 200]];
  const [none, dropped] = [stood(even, { heard }), stood(even, { heard, drops: [240] })];
  const near = (got, at) => got.visits.find((v) => Math.abs(v.from - at) < 0.1);
  assert.ok(!near(none, 240) && near(dropped, 240), `a drop at 240: ${tell(none)} | ${tell(dropped)}`);
  // (the next part begins at 96: with a drop on it they stay on)
  const [{ from, to }] = none.visits;
  const kept = stood(even, { heard, drops: [96] });
  assert.ok(from < 96 && to < 100 && near(kept, from).to > to + 16, `a drop at 96: ${tell(none)} | ${tell(kept)}`);
});

ok('the columns keep their place while they are away: the others come and change as they would', () => {
  const lists = [];
  const each = ({ arc: o }) => {
    const list = staying(o).map((x) => x.voice);
    if (list.length !== lists.at(-1)?.length) lists.push(list);
  };
  play(LONG, { heard: CALLS[0], length: 184, each });
  assert.ok(lists.length >= ARC.full && lists.at(-1).length === ARC.full && lists.at(-1).includes(WAYSIDE.voice));
  for (let i = 1; i < lists.length; i++) {
    assert.deepEqual(lists[i].slice(0, lists[i - 1].length), lists[i - 1], 'the order changed');
  }
});

ok('a page opened inside a song does not show the columns at once', () => {
  for (const heard of CALLS) for (const from of [60, 100, 140]) {
    let seen = null;
    const there = (x, pos) => x.voice === WAYSIDE.voice && ((x.left ?? null) === null || pos - x.left < WAYSIDE.go);
    const each = ({ pos, arc: o }) => { if (o.kept > 1 && staying(o).some((x) => there(x, pos))) seen ??= pos; };
    play([['chorus', 40]], { heard, length: 224, from, each });
    assert.ok(seen === null || seen > 12, `opened at ${from} s they are there at beat ${seen}`);
  }
});

ok('a part that comes back adds nothing while the song is on pace', () => {
  const { began, added } = play(SONG, { length: 300 });
  const backs = began.filter((b) => b.back).map((b) => b.pos);
  assert.ok(backs.length >= 2);
  for (const at of backs) assert.ok(!added.some((a) => Math.abs(a.pos - at) < 9), `added at ${at}`);
});

ok('when the picture is full, the next part changes one of them', () => {
  const long = [];
  for (let i = 0; i < 9; i++) long.push([['intro', 'verse', 'chorus', 'bridge'][i % 4], 32]);
  const { arc, added } = play(long, { length: 100 });
  assert.equal(staying(arc).length, ARC.full);
  assert.ok(added.some((a) => a.step > 0), 'nothing took its next form');
});

ok('by the share of the song where all are to be there, they are', () => {
  let late = null;
  play([...SONG, ...SONG], { length: 224, each: ({ pos, arc: o }) => { if (late === null && o.kept >= ARC.full) late = pos / 2 / 224; } });
  assert.ok(late !== null && late <= ARC.by + 0.12, `all there at ${late}`);
});

ok('a short song adds faster than a long one', () => {
  const when = (length) => { let at = null; play([...SONG, ...SONG], { length, each: ({ pos, arc: o }) => { if (at === null && o.kept >= 3) at = pos; } }); return at; };
  assert.ok(when(112) < when(400), `${when(112)} against ${when(400)}`);
});

ok('a page opened in the middle of a song begins with what that place would have', () => {
  let first = null;
  play([['chorus', 40]], { length: 224, from: 140, each: ({ arc: o }) => { first ??= o.kept || null; } });
  assert.ok(first >= 4, `${first}`);
  let none = null;
  play([['chorus', 40]], { length: 224, from: 0, each: ({ arc: o }) => { none ??= o.kept || null; } });
  assert.ok(none === null || none <= 1);
});

ok('a song whose player jumps on has what the new place would have, and one that jumps back loses nothing', () => {
  const at = { 39: 0, 41: 0, 90: 0 };
  play([['chorus', 100]], { length: 224, jump: [40, 120], each: ({ pos, arc: o }) => { if (at[Math.floor(pos)] !== undefined) at[Math.floor(pos)] = o.kept; } });
  assert.ok(at[39] <= 2 && at[41] >= 4, JSON.stringify(at));
  const back = { 39: 0, 41: 0 };
  play([['chorus', 100]], { length: 224, from: 140, jump: [40, -130], each: ({ pos, arc: o }) => { if (back[Math.floor(pos)] !== undefined) back[Math.floor(pos)] = o.kept; } });
  assert.ok(back[39] >= 4 && back[41] >= back[39], JSON.stringify(back));
});

ok('a song with a long quiet beginning is not one opened in its middle', () => {
  const { added, arc } = play([['intro', 64], ['chorus', 24]], { length: 200, silent: 60 });
  assert.equal(added.length, arc.kept, 'something came unseen');
});

ok('a song of the same few parts over and over still builds', () => {
  const round = [['verse', 32], ['chorus', 32]];
  const { added } = play([...round, ...round, ...round, ...round, ...round, ...round, ...round], { length: 2000 });
  const at = [0, ...added.map((a) => a.pos)];
  assert.ok(added.length >= 2 && at.slice(1).every((p, i) => p - at[i] <= 220), `${at}`);
});

ok('a stream goes by its parts alone', () => {
  const { began, added } = play(SONG, { length: null });
  assert.ok(added.length >= 3 && added.length <= starts(SONG).length);
  const backs = began.filter((b) => b.back).map((b) => b.pos);
  const more = added.filter((a) => backs.some((at) => a.pos - at >= 0 && a.pos - at < 9));
  assert.ok(more.length <= 1, `${more.length} came with parts heard before`);
});

ok('at a drop all play as one, twice as long at the biggest yet, then they answer each other', () => {
  const told = [];
  play([['verse', 40], ['chorus', 48], ['bridge', 40], ['verse', 48]], { drops: [40, 128], each: ({ pos, arc: o }) => told.push([pos, o.unison, o.answer]) });
  const span = (at, i) => (told.filter((x) => x[0] >= at && x[0] < at + 30 && x[i]).length / FPS) * BPS;
  const [biggest, smaller] = [span(40, 1), span(128, 1)];
  assert.ok(Math.abs(biggest - 8) < 0.1, `${biggest} beats at the biggest`);
  assert.ok(Math.abs(smaller - 4) < 0.1, `${smaller} beats at a smaller one`);
  assert.ok(span(40, 2) >= 8 && span(128, 2) >= 8, 'nothing answers after it');
  assert.ok(told.every((x) => !(x[1] && x[2])));
});

ok('a song that goes on without a new part still builds, faster the further it is behind', () => {
  const { added } = play([['chorus', 320]], { length: 160 });
  assert.ok(added.length >= 3, `${added.length} in an even song`);
  const { added: none } = play([['chorus', 320]], { length: 1600 });
  assert.ok(none.length <= 1, `${none.length} at the beginning of a long one`);
});

ok('nothing is there without a song, and another song begins anew', () => {
  const arc = createArc();
  const parts = createParts();
  const score = { songs: 1, pos: 10, bps: 2, slip: 0, beat: 1, quiet: false, level: 1, heard: mood(), fell: { no: 0, on: false } };
  const p = parts.step({ bands: null, events: [], score });
  arc.step({ parts: p, score });
  arc.things.push({ voice: 'waves', step: 0, came: 0, key: 1, front: true });
  score.songs = 2;
  arc.step({ parts: parts.step({ bands: null, events: [], score }), score });
  assert.equal(arc.things.length, 0);
});

ok('a count that slips moves nothing', () => {
  const arc = createArc();
  const score = { songs: 1, pos: 50, bps: 2, slip: 0, beat: 1, quiet: false, level: 1, heard: mood(), fell: { no: 0, on: false } };
  const base = { no: 1, key: 1, began: false, back: false, rise: { kick: 1 }, voices: { loud: 0.5 } };
  arc.step({ parts: base, score });
  arc.step({ parts: { ...base, no: 2, key: 2, began: true }, score });
  assert.equal(arc.things.length, 1);
  const before = score.pos - arc.things[0].came;
  Object.assign(score, { pos: 49, slip: -1 });
  arc.step({ parts: { ...base, no: 2, key: 2 }, score });
  assert.equal(score.pos - arc.things[0].came, before);
});

ok('the music decides the order: another mood another one, other parts another one, another seed nearly never', () => {
  const orderOf = (form, heard, seed) => play(form, { heard, seed }).added.map((a) => a.voice).join();
  const moods = [mood({ bass: 1, dense: 1 }), mood({ tune: 1, hum: 1 }), mood({ bright: 1, dense: 1, bass: 0 }), mood({ tempo: 1, loud: 1, minor: 1 }), mood({ hum: 1, bass: 1, minor: 0 })];
  const byMood = new Set(moods.map((heard) => orderOf([...SONG, ['solo', 32]], heard, 5)));
  assert.ok(byMood.size >= 3, [...byMood].join(' | '));
  const other = [['chorus', 32], ['bridge', 32], ['verse', 32], ['intro', 32], ['chorus', 32]];
  assert.notEqual(orderOf(other, moods[0], 5), orderOf(SONG, moods[0], 5));
  const bySeed = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => orderOf(SONG, moods[0], seed)));
  assert.ok(bySeed.size <= 3, `the seed alone makes ${bySeed.size} orders of 8`);
});

ok('every voice is somebody\'s, and each has a mood that calls it', () => {
  assert.deepEqual([...NAMES].sort(), Object.keys(VOICES).sort());
  assert.ok(NAMES.length > ARC.full, 'when full there must be one left out');
  for (const name of NAMES) assert.ok(Object.keys(VOICES[name].by).some((k) => MEASURES.includes(k)), name);
});

ok('the line of the melody follows its notes and forgets the song before', () => {
  const tune = createTune();
  const bands = { left: new Float32Array(BANDS), right: new Float32Array(BANDS) };
  const score = { songs: 1, pos: 0, quiet: false };
  const note = (hz) => { for (let i = 0; i < BANDS; i++) { const o = Math.abs(Math.log2(bandCentreHz(i) / hz)); bands.left[i] = bands.right[i] = o < 0.06 ? 0.9 : 0.12; } };
  const at = (hz) => { note(hz); for (let f = 0; f < 60; f++) { score.pos += 2 / 60; tune.step(bands, score, 1 / 60); } return { ...tune.at(0.2, 0.2) }; };
  const low = at(300);
  const high = at(1800);
  assert.ok(high.y > low.y + 0.3, `${low.y} then ${high.y}`);
  assert.ok(high.k > 0.5);
  const old = { ...tune.at(2.3, 0.2) };
  assert.ok(old.y < high.y - 0.2, 'the line has no past');
  score.songs = 2;
  tune.step(null, score, 1 / 60);
  assert.ok(tune.at(1, 0).k < 0.05, 'another song still shows the last one');
});

ok('the line of the melody goes as fast at 30, 60 and 144 pictures a second when the song falls silent', () => {
  const loud = { left: new Float32Array(BANDS).fill(0.12), right: new Float32Array(BANDS).fill(0.12) };
  for (let i = 0; i < BANDS; i++) if (Math.abs(Math.log2(bandCentreHz(i) / 700)) < 0.06) loud.left[i] = loud.right[i] = 0.9;
  const left = [30, 60, 144].map((rate) => {
    const tune = createTune();
    const score = { songs: 1, pos: 0, quiet: false };
    // (a picture is an entry of the line)
    const run = (bands, pictures, dt) => { for (let f = 0; f < pictures; f++) { score.pos += 1 / TUNE.each; tune.step(bands, score, dt); } return tune.at(0, 0).k; };
    const from = run(loud, rate, 1 / rate);
    run(null, rate / 6, 1 / rate);
    const to = run(null, 1, 0);
    assert.equal(run(null, 8, 0), to, 'a picture without time leaves it');
    return to / from;
  });
  for (const k of left) assert.ok(Math.abs(k - Math.exp(-5 / 6)) < 0.01, `after a sixth of a second ${left.map((x) => x.toFixed(3))}`);
});

ok('the words of the address', () => {
  assert.equal(arcAsked('?vg-debug=world:sky'), null);
  assert.deepEqual([arcAsked('?vg-debug=arc:off').off, arcAsked('?vg-debug=arc:on').on], [true, true]);
  for (const name of NAMES) assert.equal(arcAsked(`?vg-debug=world:sky,arc:${name}`).voice, name);
  assert.equal(arcAsked('?vg-debug=arc:rows-2').step, 2);
  assert.equal(arcAsked('?vg-debug=arc:all').all, true);
  assert.ok(isProtoWord('arc:on') && isProtoWord('arc:tune-1') && !isProtoWord('arc:none'));
});

ok('the place in the song is the one its player tells', () => {
  const host = { now_ms: 1000, track: { length_us: 200e6, progress: { position_us: 50e6, rate_milli: 1000, read_at_ms: 1000 } } };
  const { at, length } = songPlace(host, 1000);
  assert.ok(Math.abs(at - 50) < 0.5 && length === 200, `${at} of ${length}`);
  assert.equal(songPlace({ ...host, track: { ...host.track, length_us: null } }, 1000).length, null);
  assert.equal(songPlace({ now_ms: 1000, track: { headline: 'x' } }, 1000), null);
  assert.equal(songPlace(null, 1000), null);
});

// ------------------------------------------------------------------ the layer that draws it, on a stand-in for the graphics card
const { createLayers } = await import(`${VG}layers.js`);
const { GREAT, PIECES, POINTS, THREADS } = await import(`${VG}layers/arc.js`);
const { BUILDS, buildsOf } = await import(`${VG}proto/arc-build.js`);
const { KIND } = await import(`${VG}proto/arc-pieces.js`);
const T = await import(`${VG}vendor/three.webgpu.js`);
const S = await import(`${VG}vendor/three.tsl.js`);
const PLACES = ['ground', 'sky', 'space', 'underwater', 'tunnel', 'mirror', 'grid', 'data', 'library', 'instrument', 'cave', 'machine', 'sea2'];

/** The layer in the place `world` with `on` on top: `draw(more)` steps it with a song that plays and returns what it put there. */
function drawn(world, on) {
  const gpu = bareGpu(T, S, 'webgpu', { caps: { neighbours: true, maxParticles: 160000 } });
  const layers = createLayers(gpu, { seed: 5, world });
  const { ctx } = layers;
  const layer = layers.list.find((l) => l.name === 'arc');
  const hit = (age) => ({ age, amp: 1, n: 4 });
  const score = { songs: 7, pos: 100.2, bps: 2, slip: 0, beat: 1, quiet: false, level: 1, heard: mood(), fell: { no: 0, on: false, beat: 0 }, kicks: [hit(0.1)], snares: [hit(0.1)], hats: [hit(0.05)], tune: createTune() };
  ctx.score = score;
  const bands = { left: new Float32Array(BANDS).fill(0.5), right: new Float32Array(BANDS).fill(0.5) };
  const cam = { x: 0, y: 9, z: -120 };
  ctx.camera.position.set(0, 9, -120);
  ctx.camera.updateMatrixWorld();
  const mesh = (name) => layer.object.children.find((m) => m.name === name);
  return {
    ctx, score, layer,
    draw({ bass = null, ...more } = {}) {
      Object.assign(score, more);
      for (let f = 0; f < 40; f++) {
        score.pos += 1 / 30;
        if (bass !== null) for (const side of [bands.left, bands.right]) side.fill(bass * (0.2 + 0.8 * (f / 40)), 0, 40);
        ctx.score = score;
        score.tune.step(bands, score, 1 / 60); // (as the score does)
        if (ctx.arc && f === 1) ctx.arc.things.splice(0, 9, ...on.map(([voice, step]) => ({ voice, step, came: 0, key: 1, front: true })));
        layer.update({ dt: 1 / 60, u: { time: 3 + f / 60 }, cam, live: { bands, raw: { loud: 0.6 } }, events: [], track: null, place: null });
      }
      const threads = mesh('arc-threads');
      const { pieces, great } = layer.solid?.() ?? {};
      const got = { threads: threads?.count ?? 0, pieces: pieces ? pieces[0].count + pieces[1].count : 0, great: great?.count ?? 0, at: [], big: [], light: 0, points: [], on: ctx.air?.uniforms.arcOn.value ?? 0 };
      for (const some of pieces ?? []) for (let b = 0; b < some.count; b++) { const p = some.at(b); got.at.push(p); got.light += p.light * p.glow; }
      for (let b = 0; b < got.great; b++) got.big.push(great.at(b));
      for (const some of [...(pieces ?? []), great]) assert.equal(some?.mesh.count, some?.count);
      const [place, light] = layer.tables?.() ?? [];
      for (let r = 0; r < got.threads; r++) for (let p = 0; p <= threads.geometry.attributes.aRow.array[r * 4]; p++) { const o = (r * POINTS + p) * 4; got.points.push([...place.slice(o, o + 4)]); got.light += (light[o] + light[o + 1] + light[o + 2]) * light[o + 3]; assert.ok(light[o] >= 0 && light[o + 1] >= 0 && light[o + 2] >= 0, 'light below none'); }
      return got;
    },
  };
}

const whole = (p) => Object.values(p).every(Number.isFinite) && p.hx > 0 && p.hy > 0 && p.hz > 0;
ok('every thing in every form is drawn whole in every place', () => {
  for (const world of PLACES) {
    for (const step of [0, 1, 2]) {
      const all = drawn(world, NAMES.map((v) => [v, step]));
      const got = all.draw();
      const ball = all.ctx.arc.ring === 'mirror'; // (alone, and drawn apart from the pieces)
      const { count, uniforms: { r, come, at } } = all.layer.solid().ball;
      assert.equal(count, ball ? 1 : 0, `${world}-${step}: ${count} balls of mirrors`);
      if (ball) assert.ok(come.value === 1 && r.value > 0 && [at.value.x, at.value.y, at.value.z, r.value].every(Number.isFinite), `${world}-${step}: the ball is not drawn whole`);
      assert.ok(got.threads > 6 && got.threads < THREADS, `${world}-${step}: ${got.threads} threads`);
      assert.ok(got.pieces > 40 && got.pieces < PIECES && (ball ? got.great === 0 : got.great >= 2 && got.great < GREAT), `${world}-${step}: ${got.pieces} pieces, ${got.great} great ones`);
      assert.ok(got.points.flat().every(Number.isFinite) && [...got.at, ...got.big].every(whole), `${world}-${step}: a place or a size that is no number`);
    }
  }
});

ok('every place has three builds of each thing, no two alike', () => {
  for (const [place, builds] of Object.entries(BUILDS)) for (const [name, list] of Object.entries(builds)) assert.ok(new Set(list).size === list.length && (name === 'moons' ? list.length >= 3 : list.length === 3), `${place}: ${name}`);
  assert.equal(buildsOf('no such place', true), BUILDS.tunnel);
  assert.equal(buildsOf('no such place', false), BUILDS.ground);
});

ok('a new form of an arch is made of something else', () => {
  for (const world of ['ground', 'library']) {
    const kinds = [0, 1, 2].map((step) => { const got = drawn(world, [['bows', step]]).draw(); return `${[...new Set(got.at.map((p) => p.kind))].sort().join('+')} ${got.threads}`; });
    assert.equal(new Set(kinds).size, 3, `${world}: ${kinds.join(', ')}`);
  }
});

ok('the arches stand one behind the other, and leave the flight a way through', () => {
  for (const world of PLACES) {
    for (const step of [0, 1, 2]) {
      const { ctx, draw } = drawn(world, [['bows', step]]);
      const got = draw();
      const cam = { x: 0, y: 9, z: -120 };
      const all = [...got.at.map((p) => [p.x, p.y, p.z]), ...got.points.map(([x, y, z]) => [x, y, z])];
      const deep = Math.max(...all.map((p) => p[2])) - Math.min(...all.map((p) => p[2]));
      assert.ok(deep > 60, `${world}-${step}: ${deep.toFixed(0)} deep`);
      for (const p of all) if (Math.abs(p[2] - cam.z) < 3) assert.ok(Math.hypot(p[0] - cam.x, p[1] - cam.y) > 2.5, `${world}-${step}: ${p.map((v) => v.toFixed(1))} is in the way of ${ctx.world.kind}`);
    }
  }
});

ok('the bass goes through an arch: up from its feet, and on to the next one later', () => {
  const { draw, layer } = drawn('ground', [['bows', 0]]);
  // (whichever of the three is laid of blocks)
  const laid = [0, 1, 2].map((step) => drawn('ground', [['bows', step]])).find((d) => d.draw().pieces > 60);
  assert.ok(laid && draw && layer);
  const glow = (got) => got.at.filter((p) => p.kind === KIND.stone);
  const quiet = glow(laid.draw({ bass: 0 }));
  const loud = glow(laid.draw({ bass: 0.9 }));
  const sum = (list) => list.reduce((a, p) => a + p.glow, 0) / list.length;
  assert.ok(sum(loud) > sum(quiet) * 2, `${sum(quiet)} then ${sum(loud)}`);
});

ok('in a room everything solid stands inside its walls', () => {
  for (const world of ['tunnel', 'library', 'cave', 'instrument', 'machine']) {
    for (const step of [0, 1, 2]) {
      const { ctx, draw } = drawn(world, [['rows', step], ['sparks', 0]]);
      const got = draw();
      const { tube } = ctx.terrain;
      assert.ok(tube, `${world} has no walls`);
      for (const p of got.at) { const off = Math.abs(p.x - ctx.terrain.flightX(p.z) - (ctx.world.place ? 0 : ctx.terrain.axis?.axisX ?? 0)); assert.ok(off < tube.a * 1.02, `${world}-${step}: ${off.toFixed(1)} of ${tube.a}`); }
    }
  }
});

/** Every piece of the picture as it lies in the tables: its place, its halves, how far up and down it reaches. */
function lying(layer) {
  const out = [];
  for (const some of layer.solid().pieces) {
    const { array } = some.mesh.geometry.attributes.pA.data;
    for (let i = 0; i < some.count; i++) {
      const [x, y, z, own, qx, qy, qz, qw, hx, hy, hz] = array.subarray(i * 32, i * 32 + 11);
      const up = [2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qw * qx)].map(Math.abs);
      const high = up[0] * hx + up[1] * hy + up[2] * hz;
      out.push({ x, y, z, own, hx, hy, hz, top: y + high, low: y - high });
    }
  }
  return out;
}
/** How high the ground or a room's floor is under a piece, as the layer has it. */
function floorAt({ terrain: t, world }, { x, z }) {
  if (!t.tube) return Math.max(t.height(x, z), 0);
  const line = (t.flightX ?? t.riverX)(z);
  if (world.place) return t.height(line, z) + t.tube.b * 0.68;
  return t.axis.axisY - t.tube.b * 0.94 * Math.sqrt(Math.max(1 - ((x - line - t.axis.axisX) / t.tube.a) ** 2, 0.1));
}
/** A frame of a layer made by `drawn`, `dt` seconds on, with nothing heard; what then lies there. */
function next({ ctx, score, layer }, dt) {
  score.pos += dt * score.bps;
  ctx.score = score;
  const cam = { x: 0, y: 9, z: -120 };
  layer.update({ dt, u: { time: 4 + score.pos / score.bps }, cam, live: null, events: [], track: null, place: null });
  return lying(layer);
}

ok('the columns go back into the ground, or grow small where nothing hides them, within four to six beats', () => {
  for (const world of PLACES) for (const step of [0, 1, 2]) {
    const st = drawn(world, [['rows', step]]);
    st.draw();
    const { ctx, score } = st;
    const [rows] = ctx.arc.things;
    const all = next(st, 1 / 60);
    const hidden = world !== 'space' && world !== 'sky';
    const reach = (p) => (hidden ? p.top - floorAt(ctx, p) : Math.max(p.hx, p.hy, p.hz));
    const shown = (list) => list.reduce((most, p) => Math.max(most, reach(p)), 0);
    const full = shown(all);
    assert.ok(full > (hidden ? 3 : 0.8), `${world}-${step}: they reach ${full.toFixed(1)} m`);
    const left = rows.left = score.pos;
    let [had, last] = [full, null];
    for (let f = 0; f < 60 * 3; f++) {
      const list = next(st, 1 / 60);
      const now = shown(list);
      if (!list.length) { last ??= score.pos - left; continue; }
      assert.equal(last, null, `${world}-${step}: they are there again`);
      const when = `${world}-${step}: ${(score.pos - left).toFixed(2)} beats after they left`;
      const most = hidden ? 0.6 : 0.3;
      assert.ok(Math.abs(now - had) < most, `${when} they go from ${had.toFixed(2)} to ${now.toFixed(2)} m`);
      had = now;
    }
    assert.ok(last >= 3.9 && last <= 6.1, `${world}-${step}: gone after ${last?.toFixed(1)} beats`);
    assert.ok(had < (hidden ? 0.5 : 0.2), `${world}-${step}: they are gone while ${had.toFixed(2)} m are still seen`);
    // they come again out of nothing
    Object.assign(rows, { left: null, came: score.pos });
    assert.ok(shown(next(st, 1 / 60)) < full * 0.2, `${world}-${step}: they are suddenly there`);
    for (let f = 0; f < 90; f++) next(st, 1 / 60);
    const again = shown(next(st, 0));
    assert.ok(Math.abs(again - full) < full * 0.12, `${world}-${step}: they do not come back as they were`);
  }
});

ok('nothing else lies or shines otherwise while the columns are away', () => {
  const table = (some) => [...some.mesh.geometry.attributes.pA.data.array.subarray(0, some.count * 32)];
  const tables = ({ layer }) => [
    ...layer.solid().pieces.map(table), [...layer.tables()[0].slice(0, layer.probe().threads * 48 * 4)],
  ];
  for (const world of ['ground', 'space', 'library']) for (const step of [0, 1]) {
    const st = drawn(world, [['bows', step], ['tune', step], ['rows', step]]);
    st.draw();
    const rows = st.ctx.arc.things[2];
    next(st, 0);
    const there = tables(st);
    rows.left = -99;
    next(st, 0);
    const away = tables(st);
    const where = `${world}-${step}`;
    assert.ok(away[0].length + away[1].length < there[0].length + there[1].length, `${where}: they are still there`);
    away.forEach((list, i) => {
      assert.deepEqual(there[i].slice(0, list.length), list, `${where}: something else changed`);
    });
  }
});

ok('the stones are seen wherever the centre piece is, and none lies over it', () => {
  for (const world of ['ground', 'grid', 'space', 'library']) {
    for (const [name, x, y, z, size] of [['ahead', 0, 10, -150, 4], ['far off to the side', 90, 10, -140, 4], ['behind', 0, 10, -90, 4], ['far away', 0, 12, -260, 4], ['none', 0, 0, 0, 0]]) {
      for (const step of [0, 1, 2]) {
        const { ctx, draw, layer } = drawn(world, [['moons', step]]);
        ctx.hero = { ...ctx.hero, at: { x: x + (ctx.terrain.flightX?.(z) ?? 0), y, z, size: ctx.terrain.tube ? size / 2 : size } }; // (it is smaller in a room)
        const got = draw();
        const ball = ctx.arc.ring === 'mirror' ? layer.solid().ball.uniforms : null; // (one, drawn apart from the pieces)
        const stones = ball ? [{ x: ball.at.value.x, y: ball.at.value.y, z: ball.at.value.z, hx: ball.r.value, kind: KIND.mirror }]
          : got.big.filter((p, i) => p.kind !== KIND.shell && !(p.kind === KIND.ring && i % 3)); // (a gyroscope is three rings)
        const most = step === 1 ? 5 : 3;
        // (where there is ground or a wall in the way, those that would cross the middle are gone)
        if (ball) assert.deepEqual([layer.solid().ball.count, got.great], [1, 0], `${world}-${step}, ${name}: the ball of mirrors and other great ones`);
        else assert.ok(stones.length <= most && stones.length >= (world === 'space' ? most : Math.floor(most / 2)), `${world}-${step}, ${name}: ${stones.length} stones`);
        assert.equal(Math.max(got.big.length - stones.length, 0), stones[0].kind === KIND.drop || stones[0].kind === KIND.ring ? stones.length * 2 : 0, `${world}-${step}, ${name}: the halves`);
        const v = new T.Vector3();
        const tan = Math.tan((ctx.camera.fov * Math.PI) / 360);
        const centre = v.set(ctx.hero.at.x, y, z).distanceTo(ctx.camera.position);
        let whole = 0;
        for (const p of stones) {
          v.set(p.x, p.y, p.z);
          const far = v.distanceTo(ctx.camera.position);
          whole = Math.max(whole, (p.hx * (p.kind === KIND.drop ? 2 : 1)) / far / tan);
          assert.ok(name !== 'ahead' || far - p.hx > centre, `${world}-${step}: a stone ${far.toFixed(0)} m off is before the centre piece`);
          v.project(ctx.camera);
          assert.ok(v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05, `${world}-${step}, ${name}: a stone at ${v.x.toFixed(2)} ${v.y.toFixed(2)}`);
        }
        assert.ok(whole > 0.045, `${world}-${step}, ${name}: ${(whole * 100).toFixed(1)} % of the picture's height`);
      }
    }
  }
});

ok('calmer Motion shines less, Still puts nothing on top, and where the composite throws no light the things are drawn in the air', () => {
  const all = NAMES.map((v) => [v, 0]);
  const full = drawn('ground', all).draw();
  assert.equal(full.on, 1);
  assert.ok(drawn('ground', all).draw({ level: 0.5 }).light < full.light * 0.8);
  const still = drawn('ground', all).draw({ level: 0 });
  assert.deepEqual([still.threads, still.pieces, still.great, still.on], [0, 0, 0, 0]);
  const stand = drawn('ground', [['waves', 0], ['sparks', 0]]);
  assert.equal(stand.draw().threads, 0, 'on the ground both are light thrown on it');
  stand.ctx.air = null;
  const bare = stand.draw();
  assert.ok(bare.threads + bare.pieces > 10);
});

// ------------------------------------------------------------------ the columns by the way: groups with gaps
const { createBuild } = await import(`${VG}proto/arc-build.js`);
const { PIECE } = await import(`${VG}proto/arc-pieces.js`);
/** The even builds of the columns on a way that is straight and level: draws them for an eye at `cam` and returns the
 * columns, each with its number, its side, whether it answers the hit, and its pieces. */
function wayside({ room = false, joined = false, name = 'stack-stone', seed = 5 } = {}) {
  const got = [];
  const bows = [];
  const line = (n, _, at) => {
    const w = new Float64Array(8);
    for (let i = 0; i <= n; i++) { at(i / n, w); bows.push([...w]); }
  };
  const put = (p) => { got.push({ ...p }); };
  const build = createBuild({ put, thread: line, lamp() {}, foot() {}, PIECE, KIND });
  build.reset(seed);
  const gap = room ? 8 : 11;
  const same = { airy: false, floats: false, free: 1, bold: 1, x: () => 0 };
  const lie = room
    ? { ...same, room, a: 11, b: 6.2, wide: 11, high: 6.2, y: () => 9, ground: () => 4, base: () => 9 }
    : { ...same, room, a: 0, b: 0, y: () => 9, ground: () => 0, base: () => 0 };
  const colours = [{ r: 1, g: 0, b: 0 }, { r: 0, g: 1, b: 0 }, { r: 0, g: 0, b: 1 }];
  const how = { sides: 6, lie, come: 1, t: 3, colours, both: 0, joined, calm: 1, crystals: false, wild: null };
  const look = ({ x = 0, y = 9, z, fov = 60 }) => ({ x, y, z, lookX: x, lookY: y, lookZ: z - 20, fov });
  const columns = (cam, { n: no = 0, since = 9, k = 1, gone = 0, pic, dt } = {}) => {
    got.length = bows.length = 0;
    build.rows({ ...how, build: name, cam: look(cam), gone, hit: { n: no, since, k }, pic, dt });
    const list = [];
    for (const p of got) {
      // (a column begins with its foot, the darkest piece of it; what lies round it is not of it)
      if (p.dark === 0.2) list.push({ no: Math.round(p.z / gap), side: Math.sign(p.x), mine: p.r > p.g, all: [] });
      if (p.dark !== 0.45) list.at(-1).all.push(p);
    }
    return list;
  };
  return { gap, columns, build, how, look, got, bows };
}
/** Which places of `many` along the way have a column, for each side. */
function taken(how, many) {
  const { gap, columns } = wayside(how);
  const sides = { [-1]: new Set(), 1: new Set() };
  for (let at = 0; at < many; at += 3) {
    for (const { no, side } of columns({ z: -at * gap })) if (-no - at >= 2 && -no - at < 6) sides[side].add(-no - 2);
  }
  const list = (side) => Array.from({ length: many }, (_, i) => (sides[side].has(i) ? 1 : 0));
  return { left: list(-1), right: list(1) };
}
const part = (list) => list.reduce((a, b) => a + b, 0) / list.length;
/** The lengths of what is `what` without a break. */
const runs = (list, what) => list.join('').split(what ? '0' : '1').map((run) => run.length).filter(Boolean);

ok('the columns stand in groups of one to three with gaps between them, and each side has its own pattern', () => {
  for (const room of [false, true]) for (const seed of [1, 5, 77, 400]) {
    const { left, right } = taken({ room, seed }, 480);
    const where = `${room ? 'a room' : 'open'}, ${seed}`;
    const share = (part(left) + part(right)) / 2;
    assert.ok(share > 0.3 && share < 0.45, `${where}: ${(share * 100).toFixed(0)} % of the places`);
    for (const list of [left, right]) {
      assert.ok(Math.max(...runs(list, 1)) <= 3, `${where}: ${Math.max(...runs(list, 1))} in a row`);
      assert.deepEqual([...new Set(runs(list, 1))].sort(), [1, 2, 3], `${where}: groups of one, two and three`);
      assert.ok(new Set(runs(list, 0)).size >= 4, `${where}: the gaps are ${[...new Set(runs(list, 0))]}`);
    }
    const some = left.map((v, i) => v | right[i]);
    const two = left.map((v, i) => v & right[i]);
    assert.ok(Math.max(...runs(some, 0)) <= 5, `${where}: ${Math.max(...runs(some, 0))} places without one`);
    assert.ok(part(two) > 0.03 && part(two) < 0.2, `${where}: on both sides at ${(part(two) * 100).toFixed(0)} %`);
    // no rhythm that comes again: the way is not like itself some places on
    const both = left.map((v, i) => v + 2 * right[i]);
    for (let on = 1; on < 60; on++) {
      const like = part(both.slice(on).map((v, i) => Number(v === both[i])));
      assert.ok(like < 0.75, `${where}: ${(like * 100).toFixed(0)} % of it comes again ${on} places on`);
    }
  }
});

ok('with a bow of light over each pair the columns stand in whole pairs, in groups with gaps', () => {
  for (const room of [false, true]) for (const seed of [1, 5, 77]) {
    const { left, right } = taken({ room, seed, joined: true }, 240);
    assert.deepEqual(left, right, 'a column without the other one');
    assert.ok(part(left) > 0.3 && part(left) < 0.5, `${(part(left) * 100).toFixed(0)} % of the places`);
    const [most, gap] = [1, 0].map((what) => Math.max(...runs(left, what)));
    assert.ok(most <= 3 && gap <= 5, `${most} in a row, ${gap} places without one`);
  }
});

ok('a column stands in its place from far ahead until it is passed', () => {
  for (const room of [false, true]) for (const joined of [false, true]) {
    const { gap, columns } = wayside({ room, joined });
    const known = new Map();
    for (let z = 0; z > -40 * gap; z -= gap * 0.37) {
      for (const { no, side, all } of columns({ z })) {
        const [{ x, z: at }] = all;
        const key = `${no} ${side}`;
        const had = known.get(key) ?? known.set(key, { x, at, times: 0 }).get(key);
        had.times++;
        const off = Math.hypot(had.x - x, had.at - at);
        assert.ok(off < 0.02, `${key} went from ${had.x} ${had.at} to ${x} ${at}`);
      }
    }
    const often = [...known.values()].filter((v) => v.times > 12).length;
    assert.ok(often > 15, `${often} columns were there all the way to the eye`);
  }
});

ok('one group of ribs is not like the next: each has its own height, bends as far and leans as far as no other', () => {
  const { gap, columns } = wayside({ name: 'rib-stone' });
  const groups = [];
  const seen = new Map();
  for (let at = 0; at < 480; at += 3) {
    for (const c of columns({ z: -at * gap })) if (-c.no - at >= 4 && -c.no - at < 7) seen.set(`${c.side} ${c.no}`, c);
  }
  for (const side of [-1, 1]) {
    let last = NaN;
    for (const { no, all } of [...seen.values()].filter((c) => c.side === side).sort((a, b) => b.no - a.no)) {
      const [foot, tip] = [all[0], all.at(-1)];
      const one = { high: tip.y - foot.y, bend: Math.abs(foot.x - tip.x), lean: tip.z - foot.z };
      if (last - no === 1) groups.at(-1).push(one); else groups.push([one]);
      last = no;
    }
  }
  const mean = (name) => groups.map((list) => list.reduce((a, b) => a + b[name], 0) / list.length);
  const [high, bend, lean] = ['high', 'bend', 'lean'].map(mean);
  const range = (list) => Math.max(...list) / Math.min(...list);
  const [tallest, widest] = [range(high), range(bend)];
  assert.ok(groups.length > 80, `${groups.length} groups`);
  assert.ok(tallest > 1.6 && widest > 3, `${tallest.toFixed(2)}, ${widest.toFixed(2)}`);
  const [back, on] = [Math.min(...lean), Math.max(...lean)];
  assert.ok(back < -2 && on > 2, `they lean ${back.toFixed(1)} to ${on.toFixed(1)} m`);
  const near = (list, i) => Math.abs(list[i + 1] / list[i] - 1) < 0.1;
  const leans = (i) => Math.abs(lean[i + 1] - lean[i]) < 0.7;
  const like = groups.slice(1).filter((_, i) => near(bend, i) && near(high, i) && leans(i));
  assert.ok(like.length < groups.length * 0.05, `${like.length} groups are like the one before`);
  for (const list of groups) {
    const leans = list.map((o) => o.lean);
    const alike = range(list.map((o) => o.high)) < 1.35 && Math.max(...leans) - Math.min(...leans) < 2.5;
    assert.ok(alike, 'ribs of one group that do not belong together');
  }
});

ok('every snare is answered by a column in the picture, and not by all of them', () => {
  for (const room of [false, true]) for (const joined of [false, true]) for (const seed of [3, 5, 61]) {
    const { gap, columns } = wayside({ room, joined, seed });
    const tan = Math.tan(Math.PI / 6);
    let [hits, some] = [0, 0];
    for (let at = 0; at < 200; at += 1.7) {
      const cam = { x: 0, y: room ? 7 : 9, z: -at * gap };
      const inView = columns(cam, { n: hits, since: 0 }).filter(({ all }) => all.some((p) => {
        const deep = cam.z - p.z;
        return deep > 1 && Math.abs(p.x) < deep * tan * 1.78 && Math.abs(p.y - cam.y) < deep * tan;
      }));
      const where = `${room ? 'a room' : 'open'}${joined ? ', pairs' : ''}, ${seed}`;
      assert.ok(inView.some((c) => c.mine), `${where}: nothing answers hit ${hits}`);
      if (inView.some((c) => !c.mine)) some++;
      hits++;
    }
    assert.ok(some > hits * 0.4, `at ${some} of ${hits} hits others wait for their turn`);
  }
});

// ------------------------------------------------------------------ the eye goes clear through all of it
/** How far the eye is from a piece's body, metres. */
function gapTo(p, x, y, z) {
  const [dx, dy, dz] = [x - p.x, y - p.y, z - p.z];
  const { qx, qy, qz, qw } = p;
  const [ux, uy, uz] = [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qw * qz), 2 * (qx * qz - qw * qy)];
  const [vx, vy, vz] = [2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx)];
  const [wx, wy, wz] = [2 * (qx * qz + qw * qy), 2 * (qy * qz - qw * qx), 1 - 2 * (qx * qx + qy * qy)];
  const out = (v, half) => Math.max(Math.abs(v) - half, 0);
  const across = out(dx * ux + dy * uy + dz * uz, p.hx);
  return Math.hypot(across, out(dx * vx + dy * vy + dz * vz, p.hy), out(dx * wx + dy * wy + dz * wz, p.hz));
}
/** Flights beside and over the way, as the shots have them: how far beside it, how high. */
const BESIDE = [
  [-15, 3], [-13, 6], [-11, 2.5], [-8, 7], [-4, 11], [0, 9], [3, 14], [7, 4], [10, 9], [12, 3], [14, 7], [16, 5],
];
const INDOORS = [[-5, 7], [-2, 9], [0, 11], [3, 6], [5, 10]];
/** And those that weave from side to side: what made way for them comes back as they slide off, and they come again. */
const WEAVES = [[0, 4, 13], [2, 8, 15]];
const INDOOR_WEAVES = [[0, 7, 6]];
/** The nearest that a flight, `wide` from side to side, brings the eye to a piece of what `shown(cam, more)` draws, now
 * or within three metres. */
function passed(shown, [x, y, wide = 1.5], length, speed) {
  let least = Infinity;
  for (let [z, pic] = [0, 0]; z > -length; z -= speed, pic++) {
    const cam = { x: x + Math.sin(z * 0.03) * wide, y, z };
    for (const p of shown(cam, { pic, dt: 1 / 60 })) {
      if (Math.abs(p.z - z) > 14) continue;
      for (const on of [0, 1.5, 3]) least = Math.min(least, gapTo(p, cam.x, y, z - on));
    }
  }
  return least;
}

ok('the eye never comes near a column, and none stands right before it', () => {
  const names = ['rib-stone', 'stack-stone', 'fork-metal', 'stack-metal', 'cluster-stone'];
  for (const room of [false, true]) for (const joined of [false, true]) for (const name of names) {
    const where = `${name}${joined ? ', pairs' : ''}, ${room ? 'a room' : 'open'}`;
    const { gap, build, how, look, got } = wayside({ room, joined, name });
    let f = 0;
    const shown = (cam, more) => {
      got.length = 0;
      f++;
      const hit = { n: Math.floor(f / 20), since: (f % 20) / 10, k: 1.3 };
      build.rows({ ...how, build: name, cam: look(cam), hit, ...more });
      return got;
    };
    for (const flight of room ? [...INDOORS, ...INDOOR_WEAVES] : [...BESIDE, ...WEAVES]) {
      const least = passed(shown, flight, 40 * gap, 0.8);
      assert.ok(least > 1.2, `${where}: ${flight} passes at ${least.toFixed(2)} m`);
    }
  }
});

ok('what makes room for the eye goes little by little, and stands whole where the eye passes it far enough', () => {
  for (const name of ['rib-stone', 'stack-stone', 'rib-metal']) {
    const { gap, columns } = wayside({ name });
    const top = ({ all }) => Math.max(...all.map((p) => p.y + (p.hy > p.hx ? p.hy : 0)));
    for (const [x, y] of BESIDE) {
      const had = new Map();
      for (let z = 0; z > -30 * gap; z -= 0.5) {
        const now = new Map(columns({ x, y, z }).map((c) => [`${c.no} ${c.side}`, c]));
        for (const [key, { h, at }] of had) {
          const c = now.get(key);
          const next = c ? Math.max(top(c), 0) : 0;
          const ahead = z - at;
          // (it comes out of the ground far off, and is gone behind the eye)
          if (ahead > 45 || (!c && ahead < -4)) continue;
          const how = `from ${h.toFixed(1)} to ${next.toFixed(1)} m`;
          assert.ok(Math.abs(next - h) < 1, `${name}, ${x} ${y}: column ${key} goes ${how} at once`);
        }
        had.clear();
        for (const [key, c] of now) had.set(key, { h: Math.max(top(c), 0), at: c.all[0].z });
      }
    }
    // (one that flies high over them moves none)
    const [far, near] = [40, 20].map((z) => new Map(columns({ z, y: 40 }).map((c) => [`${c.no} ${c.side}`, top(c)])));
    const both = [...far.keys()].filter((key) => near.has(key));
    assert.ok(both.length > 2, `${both.length} columns are in both pictures`);
    for (const key of both) {
      const [was, now] = [far.get(key), near.get(key)];
      assert.ok(now > was - 0.1, `${name}: ${key} is ${now} m high, and was ${was}`);
    }
  }
});

ok('the stones of an arch beside the eye make way, a few of them and little by little, and the arch stands', () => {
  const builds = [...new Set(Object.values(BUILDS).flatMap((b) => b.arches))];
  for (const room of [false, true]) for (const name of builds) for (const shape of [0, 1, 2]) {
    const { build, how, look, got, bows } = wayside({ room });
    const shown = (cam, more) => {
      got.length = bows.length = 0;
      build.arches({ ...how, build: name, shape, cam: look(cam), bass: () => 0.6, swing: 0, ...more });
      // (a thread is as thick as it says, and nothing where it says so)
      const bead = ([x, y, z, r]) => ({ x, y, z, qx: 0, qy: 0, qz: 0, qw: 1, hx: r, hy: r, hz: r });
      const beads = bows.filter((w) => w[3] > 0.02).map(bead);
      return [...got, ...beads];
    };
    const where = `${name}-${shape}, ${room ? 'a room' : 'open'}`;
    const full = shown({ x: 0, y: room ? 9 : 12, z: 0 }).length;
    for (const weave of room ? INDOOR_WEAVES : WEAVES) {
      const least = passed(shown, weave, 200, 0.8);
      assert.ok(least > 1.2, `${where}: ${weave} passes at ${least.toFixed(2)} m`);
    }
    for (const [x, y] of room ? INDOORS : BESIDE) {
      const least = passed(shown, [x, y], 200, 0.8);
      assert.ok(least > 1.2, `${where}: ${x} ${y} passes at ${least.toFixed(2)} m`);
      let had = new Map();
      for (let z = 0; z > -150; z -= 0.5) {
        const all = shown({ x, y, z });
        assert.ok(all.length > full * 0.55, `${where}, ${x} ${y}: ${all.length} pieces of ${full}`);
        const now = new Map(got.map((p) => [`${p.own} ${Math.round(p.z / 8)}`, p]));
        for (const [key, p] of had) {
          const next = now.get(key);
          if (!next || Math.abs(next.z - z) > 30) continue;
          const jump = Math.hypot(next.x - p.x, next.y - p.y);
          assert.ok(jump < 0.6, `${where}, ${x} ${y}: a stone jumps ${jump.toFixed(1)} m`);
        }
        had = new Map(got.map((p) => [`${p.own} ${Math.round(p.z / 8)}`, { x: p.x, y: p.y }]));
      }
    }
  }
});

// ------------------------------------------------------------------ the way back of what made room
/** An eye that comes along the way at a thing, as far beside it as the thing is, and slides off to the middle of the
 * way `SLIDE.at` metres before it, within `SLIDE.in` seconds; there it waits. `at(t)` is where it is, `t` seconds after
 * it set off. */
const SLIDE = { at: 7, in: 0.2, speed: 20, from: 36 };
const slideBy = (x, z, y) => {
  const comes = (SLIDE.from - SLIDE.at) / SLIDE.speed;
  const at = (t) => ({
    x: x * (1 - Math.min(Math.max((t - comes) / SLIDE.in, 0), 1)), y,
    z: z + Math.max(SLIDE.from - t * SLIDE.speed, SLIDE.at),
  });
  return { comes, at };
};
const near = (a, b, most, what) => assert.ok(Math.abs(a - b) < most, `${what}: ${a.toFixed(3)} and ${b.toFixed(3)}`);
/** What `share(cam, more)` tells of a thing, 0 to 1, from picture to picture: `{ t, v }` from when the eye slides off.
 * (A twentieth of it is as good as nothing: what is smaller than that is not drawn.) */
function slid({ comes, at }, share, fps) {
  const list = [];
  for (let pic = 0; pic / fps < comes + 2; pic++) {
    const v = Math.max(share(at(pic / fps), { pic, dt: 1 / fps }), 0.05);
    if (pic / fps >= comes - 0.5 / fps) list.push({ t: pic / fps - comes, v });
  }
  return list;
}
/** That a thing had made way and comes back as slowly as it should: the same at 30, 60 and 144 pictures a second. */
function comesBack(where, flight, shareOf) {
  const rates = [30, 60, 144].map((fps) => slid(flight, shareOf(), fps));
  for (const list of rates) {
    const step = list[1].t - list[0].t;
    assert.ok(list[0].v < 0.4, `${where}: ${list[0].v.toFixed(2)} of it stands right before the eye`);
    const grows = list.slice(1).map((o, i) => (o.v - list[i].v) / step);
    const most = Math.max(...grows);
    assert.ok(most < 4.5, `${where}: it grows by ${(most / 60).toFixed(3)} of itself in a sixtieth of a second`);
    const within = (from, to) => Math.max(...grows.filter((_, i) => list[i].t >= from && list[i].t < to));
    assert.ok(within(0, 0.06) < most * 0.72, `${where}: it sets off at once`);
    assert.ok(within(1.4, 2) < most * 0.1, `${where}: it does not come to rest`);
    const back = Math.min(...grows.filter((_, i) => list[i].t > 0.05)); // (it still makes way as the eye sets off)
    assert.ok(back > -0.05, `${where}: it goes back again, by ${(-back).toFixed(3)} of itself a second`);
    assert.ok(list.at(-1).v > 0.985, `${where}: ${list.at(-1).v.toFixed(3)} of it is there after two seconds`);
  }
  /** When `v` of it is there. */
  const when = (list, v) => {
    const i = list.findIndex((o) => o.v >= v);
    const [a, b] = [list[i - 1], list[i]];
    return a.t + ((v - a.v) / (b.v - a.v)) * (b.t - a.t);
  };
  const half = rates.map((list) => when(list, 0.5 + list[0].v / 2));
  const most = rates.map((list) => when(list, 0.95 + list[0].v * 0.05));
  for (const i of [0, 2]) {
    near(half[i], half[1], 0.03, `${where}: half of it is back`);
    near(most[i], most[1], 0.05, `${where}: nearly all of it is back`);
  }
  const told = `${where}: half of it is back after ${half[1].toFixed(2)} s, nearly all after ${most[1].toFixed(2)}`;
  assert.ok(half[1] > 0.2 && half[1] < 0.6 && most[1] > 0.7 && most[1] < 1.4, told);
}
/** A column of `st`, one that is there whole for an eye high over it. */
const columnOf = (st) => st.columns({ z: 0, y: 30 }).find((c) => c.all[0].z < -20);
/** How high it reaches. */
const topOf = ({ qx, qy, qz, qw, hx, hy, hz, y }) => {
  const up = [2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qw * qx)].map(Math.abs);
  return y + up[0] * hx + up[1] * hy + up[2] * hz;
};
const heightOf = ({ all }) => Math.max(...all.map(topOf));

ok('a column that made way comes back in about a second, soft at both ends, as the eye slides off to the side', () => {
  for (const room of [false, true]) for (const name of ['rib-stone', 'stack-stone', 'stack-metal']) {
    const one = columnOf(wayside({ room, name }));
    const [{ x, z }] = one.all;
    const full = heightOf(one) - (room ? 4 : 0);
    const shareOf = () => {
      const { columns } = wayside({ room, name });
      return (cam, more) => {
        const c = columns(cam, more).find((o) => o.no === one.no && o.side === one.side);
        return c ? Math.max(heightOf(c) - (room ? 4 : 0), 0) / full : 0;
      };
    };
    comesBack(`${name}, ${room ? 'a room' : 'open'}`, slideBy(x, z, room ? 7 : 4), shareOf);
  }
});

/** The arches of `st` of the build `name` for an eye at `cam`: their stones by their own numbers. */
function stonesOf({ build, how, look, got }, name, cam, more = {}) {
  got.length = 0;
  build.arches({ ...how, build: name, shape: 0, cam: look(cam), bass: () => 0.6, swing: 0, ...more });
  return new Map(got.map((p) => [`${p.own} ${Math.round(p.z / 8)}`, { ...p }]));
}
/** One of them at the side of the second arch, about as high as a flight is. */
const stoneBeside = (st, name) => (
  [...stonesOf(st, name, { x: 0, y: 40, z: 0 })].find(([, p]) => p.z < -30 && p.y > 4 && p.y < 11));

ok('a stone of an arch that made way comes back in the same manner', () => {
  for (const room of [false, true]) for (const name of ['stone', 'metal', 'crystal']) {
    const [key, { x, y, z, hx, hy }] = stoneBeside(wayside({ room }), name);
    const size = (p) => (name === 'crystal' ? p.hy / hy : p.hx / hx);
    const shareOf = () => {
      const st = wayside({ room });
      return (cam, more) => { const p = stonesOf(st, name, cam, more).get(key); return p ? size(p) : 0; };
    };
    comesBack(`${name}, ${room ? 'a room' : 'open'}`, slideBy(x, z, y), shareOf);
  }
});

ok('where the time runs back nothing that made way stands there again, however far the eye goes back with it', () => {
  // (a rewind takes the camera back along its way while no time passes: 1 metre a picture or, on a slow page, 4 and more)
  for (const step of [1, 4, 14]) for (const room of [false, true]) for (const name of ['rib-stone', 'stack-metal', 'arch-stone', 'arch-crystal']) {
    const where = `${name}, ${room ? 'a room' : 'open'}, ${step} m a picture`;
    const arch = name.startsWith('arch-') ? name.slice(5) : null;
    const made = () => wayside(arch ? { room } : { room, name });
    const [key, stone] = arch ? stoneBeside(made(), arch) : [];
    const one = arch ? null : columnOf(made());
    const { x, z } = arch ? stone : one.all[0];
    const y = arch ? stone.y : room ? 7 : 4;
    const low = room ? 4 : 0;
    /** How much of it `st` shows: of a stone its size, of a column its height. */
    const share = (st, cam, more) => {
      if (arch) return (stonesOf(st, arch, cam, more).get(key)?.hy ?? 0) / stone.hy;
      const c = st.columns(cam, more).find((o) => o.no === one.no && o.side === one.side);
      return c ? Math.max(heightOf(c) - low, 0) / (heightOf(one) - low) : 0;
    };
    const { comes, at } = slideBy(x, z, y);
    const st = made();
    let pic = 0;
    for (; pic / 60 <= comes; pic++) share(st, at(pic / 60), { pic, dt: 1 / 60 });
    const beside = (off) => ({ x, y, z: z + off });
    const had = share(st, beside(SLIDE.at), { pic: pic++, dt: 0 });
    assert.ok(had < 0.4, `${where}: ${had.toFixed(2)} of it stands right before the eye`);
    let off = SLIDE.at;
    for (; off < 48; off += step) {
      const v = share(st, beside(off), { pic: pic++, dt: 0 });
      assert.ok(v < had + 0.02, `${where}: ${v.toFixed(2)} of it stands there ${off} m off, ${had.toFixed(2)} did`);
    }
    // and when the time goes on it comes back, as always
    for (let i = 0; i < 150; i++) share(st, beside(off), { pic: pic++, dt: 1 / 60 });
    const [now, whole] = [share(st, beside(off), { pic, dt: 1 / 60 }), share(made(), beside(off))];
    assert.ok(now > whole * 0.98, `${where}: ${now.toFixed(2)} of ${whole.toFixed(2)} is there after that`);
  }
});

ok('a new visit, a cut to another place and a picture left out show what makes way as the eye has it then', () => {
  for (const name of ['rib-stone', 'stack-metal', 'arch-stone', 'arch-crystal']) {
    const arch = name.startsWith('arch-') ? name.slice(5) : null;
    const { x, y = 4, z } = arch ? stoneBeside(wayside(), arch)[1] : { ...columnOf(wayside({ name })).all[0], y: 4 };
    const shown = (st, cam, more) => (
      arch ? [...stonesOf(st, arch, cam, more).values()] : st.columns(cam, more).flatMap((c) => c.all));
    const made = () => wayside(arch ? {} : { name });
    const fresh = (cam) => shown(made(), cam);
    const { comes, at } = slideBy(x, z, y);
    const dt = 1 / 60;
    const end = Math.round((comes + SLIDE.in) / dt);
    const cam = at(end * dt);
    /** One that has just slid off: what made way is hardly back yet. */
    const begun = () => {
      const st = made();
      for (let pic = 0; pic <= end; pic++) st.had = shown(st, at(pic * dt), { pic, dt });
      return st;
    };
    const next = { pic: end + 1, dt };
    assert.notDeepEqual(shown(begun(), cam, next), fresh(cam), `${name}: nothing had made way`);
    // (where no time passes nothing comes back, and then it goes on)
    const st = begun();
    assert.deepEqual(shown(st, cam, { pic: end + 1, dt: 0 }), st.had, `${name}: it comes back while the time stands`);
    const on = shown(st, cam, { pic: end + 2, dt });
    assert.deepEqual(on, shown(begun(), cam, next), `${name}: it does not go on after that`);
    const again = begun();
    again.build.reset(5);
    assert.deepEqual(shown(again, cam, next), fresh(cam), `${name}: a new visit begins with what the last one left`);
    const there = { ...cam, z: cam.z + 9 };
    assert.deepEqual(shown(begun(), there, next), fresh(there), `${name}: the eye is cut to another place`);
    const anew = shown(begun(), cam, { ...next, pic: end + 2 });
    assert.deepEqual(anew, fresh(cam), `${name}: it was not in the picture before`);
  }
});

ok('the layer counts the pictures for what makes way, also those with nothing on top', () => {
  const st = drawn('ground', [['rows', 0]]);
  st.draw();
  const { ctx, score, layer } = st;
  const at = (x, y, z, dt = 1 / 60) => {
    score.pos += dt * score.bps;
    ctx.score = score;
    ctx.camera.position.set(x, y, z);
    ctx.camera.updateMatrixWorld();
    const u = { time: 4 + score.pos / score.bps };
    layer.update({ dt, u, cam: { x, y, z }, live: null, events: [], track: null, place: null });
    return lying(layer);
  };
  const up = (p) => p.top - floorAt(ctx, p);
  /** How much of the highest thing near `(x, z)` is over the ground. */
  const over = (list, x, z) => Math.max(0, ...list.filter((p) => Math.hypot(p.x - x, p.z - z) < 4).map(up));
  const line = (z) => ctx.terrain.flightX(z);
  const z0 = -120;
  const tall = (p) => z0 - p.z > 30 && z0 - p.z < 60 && up(p) > 4 && Math.abs(p.x - line(p.z)) < 16;
  const column = at(line(z0), 60, z0).filter(tall).sort((a, b) => b.top - a.top)[0];
  assert.ok(column, 'no column stands there');
  const { x, z } = column;
  const beside = x - line(z);
  const eye = (share, off) => [line(z + off) + beside * share, floorAt(ctx, { x, z }) + 4, z + off];
  const full = over(at(line(z0), 60, z0), x, z);
  /** It makes way, then the eye slides off: how much of it is there a tenth of a second later. */
  const slides = () => {
    for (let off = 36; off > 7; off -= 1 / 3) at(...eye(1, off));
    assert.ok(over(at(...eye(1, 7)), x, z) < full * 0.5, 'it does not make way');
    let now = 0;
    for (let i = 1; i <= 12; i++) now = over(at(...eye(1 - i / 12, 7)), x, z);
    return now;
  };
  const soon = slides();
  assert.ok(soon < full * 0.6, `${soon.toFixed(1)} of ${full.toFixed(1)} m are back at once`);
  for (let i = 0; i < 120; i++) at(...eye(0, 7));
  const later = over(at(...eye(0, 7)), x, z);
  assert.ok(later > full * 0.95, `${later.toFixed(1)} of ${full.toFixed(1)} m are back after two seconds`);
  // (after a picture without it, as at Motion Still, nothing is kept)
  slides();
  score.level = 0;
  assert.equal(at(...eye(0, 7)).length, 0);
  score.level = 1;
  const clean = over(at(...eye(0, 7)), x, z);
  assert.ok(clean > full * 0.95, `${clean.toFixed(1)} of ${full.toFixed(1)} m are there after a picture without it`);
});

// ------------------------------------------------------------------ which form comes: the music's choice, as with the builds
/** Two songs of different character, each with something left open, and one that is plain about it. */
const HEAVY = { bass: 0.8, hum: 0.75, loud: 0.75, tempo: 0.6, bright: 0.3, dense: 0.4, minor: 0.4, tune: 0.6 };
const LIGHT = { bright: 0.8, dense: 0.75, tempo: 0.65, loud: 0.9, bass: 0.3, hum: 0.6, minor: 0.6, tune: 0.75 };
const PLAIN = { bass: 1, loud: 1, tempo: 1, dense: 1, bright: 0, hum: 0, tune: 0, minor: 0.5 };
/** The forms that come over many visits of one song, `formOf(seed, heard)` telling one visit's. */
const comes = (formOf, song) => [...new Set(Array.from({ length: 24 }, (_, seed) => formOf(seed + 1, mood(song))))].sort();
function byTheMusic(what, formOf, all, plain) {
  const [heavy, light, clear] = [HEAVY, LIGHT, PLAIN].map((song) => comes(formOf, song));
  assert.notDeepEqual(heavy, light, `${what}: two songs of different character both get ${heavy}`);
  assert.ok(heavy.length >= 2, `${what}: one song gets only ${heavy}`);
  assert.deepEqual([...new Set([...heavy, ...light])].sort(), all, `${what}: out of reach (${heavy} and ${light})`);
  assert.deepEqual(clear, [plain], `${what}: a song that is plain about it gets ${clear}`);
}
/** A visit `seed` of the song `heard`: what `[voice, step]` puts there. */
function visit(world, voice, step = 0) {
  const d = drawn(world, [[voice, step]]);
  return (seed, heard) => {
    d.layer.build(seed, false);
    const got = d.draw({ heard });
    return { got, ctx: d.ctx };
  };
}
// (which build stands there is the music's too: the one looked for is among the three forms of the voice)
const amongBuilds = (world, voice, read) => {
  const all = [0, 1, 2].map((step) => visit(world, voice, step));
  return (seed, heard) => {
    for (const one of all) { const found = read(one(seed, heard)); if (found !== null) return found; }
    throw new Error(`no ${voice} to tell by, seed ${seed}`);
  };
};

ok('the arch\'s shape is the music\'s', () => {
  // told by the clasps of a tube of gas: drawn in at the feet, pointed at the crown, or round
  byTheMusic('shape', amongBuilds('ground', 'bows', ({ got, ctx }) => {
    const clasps = got.at.filter((p) => p.kind === KIND.metal && p.sides === 8).slice(9, 18); // (the second arch: nothing of it is pushed out of the way)
    if (clasps.length < 9) return null;
    const u = clasps.map((p) => p.x - ctx.terrain.flightX(p.z));
    if (Math.abs(u[1]) > Math.abs(u[0]) + 0.5) return 'horseshoe';
    return (clasps[4].y - clasps[3].y) / Math.abs(u[4] - u[3]) > 0.36 ? 'pointed' : 'round';
  }), ['horseshoe', 'pointed', 'round'], 'horseshoe');
});

ok('the drums\' sides are the music\'s', () => {
  byTheMusic('sides', amongBuilds('ground', 'rows', ({ got }) => got.at.find((p) => p.kind === KIND.stone && Math.abs(p.bevel - 0.17) < 1e-4)?.sides ?? null), [4, 6, 8], 4);
});

ok('the first wave\'s form is the music\'s', () => {
  const one = visit('ground', 'waves');
  byTheMusic('wave', (seed, heard) => one(seed, heard).ctx.air.uniforms.arcFrom.value.w, [0, 1, 2], 1);
});

ok('the first tune\'s form is the music\'s', () => {
  // an arc far round in the sky (0), or a line that runs along the way (1)
  const one = visit('ground', 'tune');
  byTheMusic('tune', (seed, heard) => { const { got, ctx } = one(seed, heard); return got.points.some(([x, , z]) => Math.abs(x - ctx.terrain.flightX(z)) > 30) ? 0 : 1; }, [0, 1], 1);
});

console.log(`voidgarden-arc: ${n} cases`);
