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
const { ARC, GUEST, NAMES, VOICES, createArc } = await import(`${VG}proto/arc-plan.js`);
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
      const got = drawn(world, NAMES.map((v) => [v, step])).draw();
      assert.ok(got.threads > 6 && got.threads < THREADS, `${world}-${step}: ${got.threads} threads`);
      assert.ok(got.pieces > 60 && got.pieces < PIECES && got.great >= 2 && got.great < GREAT, `${world}-${step}: ${got.pieces} pieces, ${got.great} great ones`);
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

ok('the stones are seen wherever the centre piece is, and none lies over it', () => {
  for (const world of ['ground', 'grid', 'space', 'library']) {
    for (const [name, x, y, z, size] of [['ahead', 0, 10, -150, 4], ['far off to the side', 90, 10, -140, 4], ['behind', 0, 10, -90, 4], ['far away', 0, 12, -260, 4], ['none', 0, 0, 0, 0]]) {
      for (const step of [0, 1, 2]) {
        const { ctx, draw } = drawn(world, [['moons', step]]);
        ctx.hero = { ...ctx.hero, at: { x: x + (ctx.terrain.flightX?.(z) ?? 0), y, z, size: ctx.terrain.tube ? size / 2 : size } }; // (it is smaller in a room)
        const got = draw();
        const stones = got.big.filter((p, i) => p.kind !== KIND.shell && !(p.kind === KIND.ring && i % 3)); // (a gyroscope is three rings)
        const most = step === 1 ? 5 : 3;
        // (where there is ground or a wall in the way, those that would cross the middle are gone)
        assert.ok(stones.length <= most && stones.length >= (world === 'space' ? most : Math.floor(most / 2)), `${world}-${step}, ${name}: ${stones.length} stones`);
        assert.equal(got.big.length - stones.length, stones[0].kind === KIND.drop || stones[0].kind === KIND.ring ? stones.length * 2 : 0, `${world}-${step}, ${name}: the halves`);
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
