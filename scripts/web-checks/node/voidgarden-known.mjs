/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// When a song's character is known (themes/voidgarden/proto/score.js, proto/mood.js), so that the music and not the seed picks: made-up songs through the page's own
// feed and song seam. A song without a kick is known as fast as one with it while the beat finder has a tempo, one without any beat somewhat later; silence, a paused
// player, the gap between two songs and a stream that stalls count nothing, and each song begins from nothing. A song with a kick has the numbers its kicks alone give.
//
// Usage: node scripts/web-checks/node/voidgarden-known.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { cases } from './tally.mjs';
import { part, songNamed, songOf } from './fixtures/rhythm-songs.mjs';

globalThis.location ??= { search: '' };
const load = (path) => import(`../../../bins/svolderd/web/themes/voidgarden/${path}`);
const { createFeed } = await load('scene-wire.js');
const { createMemory } = await load('vj/memory.js');
const { createScore } = await load('proto/score.js');
const { MEASURES, MOOD, createMood } = await load('proto/mood.js');
const { heardOf } = await load('by-ear.js');
const { ok } = cases(process.argv[2]);

const RATE = 60;
const FRAME_RATE = 30;
const FOUR = 'x...x...x...x...';
const BACK = '....x.......x...';
const OFFS = '..x...x...x...x.';
const LOW = [[9, 0, 4], [5, 9, 0]];
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

/** Pieces one after the other: `{ song, title, tempo, bpm, status, seconds, stall }`, a piece without a `song` silent, one with `stall` without frames, `tempo` whether the
 * beat finder has one (or a function of its second), `bpm` another one than the song's. `each({ t, dt, score, got, piece })` after every step; returns when each piece became known, in its own seconds (null: never). */
function play(pieces, each = null) {
  const feed = createFeed({ memory: createMemory() });
  const score = createScore();
  feed.capture({ capture: 'running', sink: 'fake' });
  feed.hello(0, 0);
  const known = [];
  let n = 0;
  let next = 0;
  let from = 0;
  let step = 0;
  for (const piece of pieces) {
    const { song = null, title = 'a song', tempo = true, status = 'playing', stall = false } = piece;
    const seconds = piece.seconds ?? song.seconds;
    let at = null;
    for (; step / RATE < from + seconds; step++) {
      const now = (step * 1000) / RATE;
      for (; (next * 1000) / FRAME_RATE <= now; next++) {
        if (stall) continue;
        const t = (next * 1000) / FRAME_RATE;
        const has = typeof tempo === 'function' ? tempo(t / 1000 - from) : tempo;
        const f = song ? song.frameAt(t / 1000 - from) : { left: new Uint8Array(240), right: new Uint8Array(240), levels: [0, 0, 0, 0], beat: false, bpm: null, phase: 0 };
        feed.push(JSON.stringify({ t, l: b64(f.left), r: b64(f.right), lv: [...f.levels], beat: f.beat, bpm: has ? piece.bpm ?? f.bpm : null, phase: has ? f.phase : 0 }), now);
      }
      const got = feed.step(1 / RATE, now, { page: { host: { track: { headline: title, artist: 'x', status } } }, wallMs: now, level: 1, score: n > 0 ? score : null });
      score.step({
        dt: 1 / RATE, u: { time: now / 1000, loud: got.features.loud, light: 1 }, director: got.director, vj: got.vj, rhythm: got.rhythm, events: got.events, cues: got.cues,
        live: { raw: got.raw, harmony: got.harmony },
      });
      n++;
      const t = now / 1000 - from;
      if (at === null && score.heard.sure >= MOOD.known && t > 0.6) at = t;
      each?.({ t, dt: 1 / RATE, score, got, piece });
    }
    known.push(at);
    from += seconds;
  }
  return known;
}

/** What the kicks alone make of the frames `each` is given: the song's measures as a song with a kick has them, counted from its eighth kick. */
function byKicks() {
  const mood = createMood();
  const s = { kicks: 0, songs: null, last: null };
  return {
    mood,
    step({ score, got }) {
      if (s.songs !== score.songs) { mood.forget(); Object.assign(s, { kicks: 0, songs: score.songs }); }
      const dt = s.last === null ? 0 : Math.min(Math.max(got.director.time - s.last, 0), 0.25);
      s.last = got.director.time;
      if (!score.quiet) for (const e of got.events) if (e.type === 'kick') s.kicks++;
      const hits = got.events.filter((e) => ['kick', 'snare', 'hat'].includes(e.type)).length;
      mood.step(dt * score.bps, { raw: got.raw, hits, bpm: got.director.bpm || 120, harmony: got.harmony, beaten: s.kicks >= 8, on: !score.quiet && got.raw.loud > 0.01 });
    },
  };
}
const song = (bpm, amp, more = {}, bars = 40) => songOf({ bpm, parts: [part('a', bars, amp, more)] }, 'made');
const beatsOf = (seconds, bpm) => (seconds * bpm) / 60;
const kicked = (bpm) => play([{ song: song(bpm, 0.14, { kick: FOUR, snare: BACK, hat: OFFS }) }])[0];

ok('a_song_with_a_kick_has_the_numbers_its_kicks_give', () => {
  const songs = {
    house: songNamed('house'), four: song(120, 0.15, { kick: FOUR }), dub: song(140, 0.12, { kick: 'x.........x.....', snare: '........x.......', chords: LOW, deep: 18 }), bare: song(80, 0.08, { kick: 'x...............', deep: 24 }),
    'one in two bars': song(150, 0.12, { kick: 'x...............', hat: OFFS }),
  };
  for (const [name, made] of Object.entries(songs)) {
    const alone = byKicks();
    let steps = 0;
    play([{ song: made }], (now) => {
      alone.step(now);
      for (const [what, a, b] of [['heard', now.score.heard, alone.mood.now], ['lately', now.score.lately, alone.mood.lately]]) for (const key of ['sure', 'key', ...MEASURES]) assert.equal(a[key], b[key], `${name}, ${now.t.toFixed(2)} s: ${what} ${key}`);
      steps++;
    });
    assert.ok(alone.mood.now.sure === 1 && steps > 1000, `${name} is known`);
  }
});

ok('a_quiet_opening_only_makes_a_song_with_a_kick_known_sooner', () => {
  const opening = (bars) => songOf({ bpm: 124, parts: [part('intro', bars, 0.06, { hat: OFFS, deep: 6 }), part('verse', 24, 0.14, { kick: FOUR, snare: BACK, hat: OFFS })] }, 'opening');
  for (const [name, made] of Object.entries({ rock: songNamed('rock'), hiphop: songNamed('hiphop'), 'four bars': opening(4), 'eight bars': opening(8) })) {
    const alone = byKicks();
    let sooner = 0;
    play([{ song: made }], (now) => {
      alone.step(now);
      for (const key of ['key', ...MEASURES]) assert.equal(now.score.heard[key], alone.mood.now[key], `${name}, ${now.t.toFixed(2)} s: ${key}`);
      assert.ok(now.score.heard.sure >= alone.mood.now.sure);
      if (now.score.heard.sure > alone.mood.now.sure) sooner = Math.max(sooner, now.score.heard.sure - alone.mood.now.sure);
    });
    assert.ok(sooner > 0.1 && alone.mood.now.sure === 1, `${name}: ${sooner}`);
  }
});

ok('a_beat_without_a_kick_is_known_as_fast_as_one_with_it', () => {
  for (const [name, bpm, more] of [['snare and hats', 120, { snare: BACK, hat: OFFS }], ['snare and hats', 90, { snare: BACK, hat: OFFS }], ['no drums', 70, { chords: LOW }], ['no drums', 120, { chords: LOW }], ['no drums', 170, {}]]) {
    let last = 0;
    const [at] = play([{ song: song(bpm, 0.08, { deep: 8, ...more }) }], ({ score }) => { assert.ok(score.heard.sure >= last); last = score.heard.sure; });
    assert.ok(at !== null, `${name} at ${bpm}: never known`);
    const late = beatsOf(at - kicked(bpm), bpm);
    console.log(`   ${name} at ${bpm}: known after ${at.toFixed(1)} s, ${late.toFixed(1)} beats after a song with a kick`);
    assert.ok(Math.abs(late) <= 4, `${name} at ${bpm}: ${late} beats later`);
    assert.equal(last, 1);
  }
});

ok('music_without_any_beat_is_known_somewhat_later', () => {
  const with_ = kicked(120);
  for (const [name, more] of [['a pad', { deep: 4 }], ['chords', { chords: LOW, deep: 4 }]]) {
    let picks = null;
    const [at] = play([{ song: song(70, 0.05, more, 24), tempo: false }], ({ t, score }) => { if (heardOf(score, 3) !== null) picks ??= t; });
    assert.ok(at !== null, `${name}: never known`);
    console.log(`   ${name} without a tempo: known after ${at.toFixed(1)} s, a song with a kick at 120 after ${with_.toFixed(1)}`);
    assert.ok(at > with_ && at < 2.2 * with_, `${name}: ${at}`);
    assert.ok(Math.abs(picks - at) < 0.1, 'and what picks by ear hears it');
  }
});

ok('a_song_without_a_kick_is_measured_in_its_own_range_too', () => {
  const made = songOf({ bpm: 120, parts: [part('a', 24, 0.05, { chords: LOW, deep: 6 }), part('b', 16, 0.12, { chords: LOW, deep: 6 })] }, 'two parts');
  const plain = byKicks();
  let [own, all] = [0, 0];
  play([{ song: made }], (now) => { plain.step(now); own = now.score.heard.loud; all = plain.mood.now.loud; });
  console.log(`   its loud part: ${all.toFixed(2)} among all music, ${own.toFixed(2)} with its own range`);
  assert.ok(own > all + 0.1);
});

ok('silence_a_pause_a_gap_and_a_stalled_stream_count_nothing', () => {
  assert.deepEqual(play([{ seconds: 90 }], ({ score }) => assert.equal(score.heard.sure, 0)), [null]);
  assert.deepEqual(play([{ seconds: 60, status: 'paused' }], ({ score }) => assert.equal(score.heard.sure, 0)), [null]);
  const pad = () => song(70, 0.05, { deep: 4 }, 8);
    // (sound that begins after silence is heard as a kick: a few beats go by before it counts again)
  for (const tempo of [true, false]) {
    // the player pauses half way, or the sound stops: what was known stays, nothing is added, and it goes on from there
    for (const gap of [{ status: 'paused' }, {}, { stall: true }]) {
      let before = 0;
      let after = null;
      const seen = [];
      play([{ song: pad(), seconds: 16, tempo }, { seconds: 40, ...gap }, { song: pad(), seconds: 16, tempo }], ({ t, score, piece }) => {
        if (piece.song && seen.length === 0) before = score.heard.sure;
        if (!piece.song) { seen.push(score.heard.sure); after = null; }
        if (piece.song && seen.length > 0 && t > 14) after ??= score.heard.sure;
      });
      const added = seen.at(-1) - before;
      assert.ok(before > 0.1 && before < 1, `${before}`);
      assert.ok(added >= 0 && added < 0.05, `${JSON.stringify(gap)}, tempo ${tempo}: ${added} added by nothing`);
      assert.ok(after > seen.at(-1), `${JSON.stringify(gap)}: it goes on`);
    }
  }
});

ok('every_song_begins_from_nothing', () => {
  const fast = song(170, 0.2, { kick: FOUR, snare: BACK, hat: OFFS }, 24);
  const pad = song(70, 0.05, { chords: LOW, deep: 4 }, 14);
  const alone = [];
  play([{ song: pad, title: 'pad', tempo: false }], ({ t, score }) => { if (score.heard.sure >= MOOD.known) alone.push([t, score.heard.tempo]); });
  // (the beat finder may hold the tempo of the song before for a few seconds)
  for (const [gap, gone] of [[[], 0], [[], 5], [[{ seconds: 1.5, title: 'pad' }], 0]]) {
    const after = [];
    let least = 1;
    const known = play([{ song: fast, title: 'fast' }, ...gap, { song: pad, title: 'pad', bpm: 170, tempo: (t) => t < gone }], ({ t, score, piece }) => {
      if (piece.song !== pad) return;
      if (t < 8) least = Math.min(least, score.heard.sure);
      if (t > 1 && score.heard.sure >= MOOD.known) after.push([t, score.heard.tempo]);
    });
    assert.equal(least, 0, 'nothing is known of it at first');
    const sooner = alone[0][0] - known.at(-1);
    assert.ok(sooner > -1.5 && sooner < 1.5 + 2 * gone, `known after ${known.at(-1)} s, alone after ${alone[0][0]}`);
    // (no tempo was heard in it: it is as slow or fast as when nothing was played before it)
    assert.ok(Math.abs(after[0][1] - alone[0][1]) < 0.02, `tempo ${after[0][1]}, alone ${alone[0][1]}`);
  }
});

ok('a_song_without_a_kick_keeps_its_own_tempo_whatever_comes_and_goes', () => {
  // the page was opened in the song, and the beat finder loses the tempo it had: it is still the song's
  const slow = song(80, 0.06, { chords: LOW, deep: 4, hat: OFFS }, 40);
  const seen = [];
  play([{ song: slow, tempo: (t) => t < 40 }], ({ t, score }) => { if (t > 38) seen.push(score.heard.tempo); });
  assert.ok(Math.max(...seen) - Math.min(...seen) < 0.05, `80 a minute all along (${Math.min(...seen)} to ${Math.max(...seen)})`);
  // a bass note taken for a kick now and then, no tempo told, after a fast song: the fast song's tempo stays that song's
  const fast = song(170, 0.2, { kick: FOUR, snare: BACK, hat: OFFS }, 24);
  const bars = { chords: [[12, 16, 19]] };
  const piano = songOf({ bpm: 70, parts: Array.from({ length: 3 }, (_, i) => [part(`a${i}`, 7, 0.05, bars), part(`b${i}`, 1, 0.05, { ...bars, kick: 'x...............' })]).flat() }, 'made');
  const heard = [];
  let kicks = 0;
  play([{ song: fast, title: 'fast' }, { song: piano, title: 'piano', bpm: 170, tempo: false }], ({ t, score, got, piece }) => {
    if (piece.song !== piano) return;
    kicks += got.events.filter((e) => e.type === 'kick').length;
    if (t > 34) heard.push(score.heard.tempo);
  });
  assert.ok(kicks > 1 && kicks < 8, `${kicks} strays`);
  assert.ok(Math.max(...heard) - Math.min(...heard) < 0.05, `one tempo all along (${Math.min(...heard)} to ${Math.max(...heard)})`);
});

ok('a_song_without_a_kick_after_another_one_begins_from_nothing_too', () => {
  const a = song(120, 0.06, { snare: BACK, hat: OFFS }, 20);
  const b = song(120, 0.06, { snare: BACK, hat: OFFS }, 20);
  let least = 1;
  const [first, second] = play([{ song: a, title: 'one' }, { song: b, title: 'two' }], ({ t, score, piece }) => { if (piece.song === b && t < 8) least = Math.min(least, score.heard.sure); });
  assert.equal(least, 0, 'nothing is known of it at first');
  assert.ok(Math.abs(first - second) < 1.5, `known after ${second} s, the first after ${first}`);
});

const { n } = await import('./tally.mjs');
console.log(`voidgarden-known.mjs: ${n} ok`);
