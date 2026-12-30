// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// The rhythm's passages (themes/voidgarden/vj/rhythm.js) on six made-up songs played through the real features, director and
// live VJ: how much of a song they take, their rests, one lead at a time, never more than three changes a second, on the music's
// own downbeat wherever the listening began, and each entry against the beat. RHYTHM_TABLE=1 prints the numbers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ENTRIES, FIGURES, LEADS, RHYTHM, STRENGTHS, createRhythm, draw, entryOf, leadOf,
} from '../../../bins/svolderd/web/themes/voidgarden/vj/rhythm.js';
import { ONE, createDownbeat } from '../../../bins/svolderd/web/themes/voidgarden/vj/downbeat.js';
import { PLAY_SHAPES, PLAY_STYLES, createLensPlay, lookOf } from '../../../bins/svolderd/web/themes/voidgarden/layers/lens-rhythm.js';
import { SHAPES, STYLES } from '../../../bins/svolderd/web/themes/voidgarden/layers/lens.js';
import { FORM_SHAPES, createForm, startForm } from '../../../bins/svolderd/web/themes/voidgarden/layers/lens-forms.js';
import { PLAY_OBJECTS, castOf, createObjectPlay } from '../../../bins/svolderd/web/themes/voidgarden/layers/objects-rhythm.js';
import { createArt } from '../../../bins/svolderd/web/themes/voidgarden/layers/objects/art.js';
import { createLightshow } from '../../../bins/svolderd/web/themes/voidgarden/layers/objects/lightshow.js';
import { createObjectPlan } from '../../../bins/svolderd/web/themes/voidgarden/layers/objects-plan.js';
import { createBands, codeOf, playAt, playing } from '../../../bins/svolderd/web/themes/voidgarden/layers/bands.js';
import { madeIn } from './fixtures/alloc-scan.mjs';
import { SONGS, part, playRhythm, songNamed, songOf } from './fixtures/rhythm-songs.mjs';
import { cases, n } from './tally.mjs';

const V = fileURLToPath(new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url));
const TABLE = process.env.RHYTHM_TABLE === '1';
const { ok } = cases(process.argv[2]);
const EVENT_EPS = 1e-3;

/** One run: its passages, with the music's own bar each opened at, the changes and each entry's error. */
function runOf(name, options = {}) {
  const song = typeof name === 'string' ? songNamed(name) : name;
  const beatS = 60 / song.bpm;
  const passages = [];
  const errors = [];
  let inPassage = 0;
  let steps = 0;
  let both = 0;
  let together = 0;
  let peak = null;
  let offset = 0;
  let over = 0;
  let overlap = 0;
  let rushing = 0;
  const hushAfter = [];
  let cur = null;
  const settle = () => { if (peak && peak.amp > 1.05) errors.push((peak.t - (peak.at - offset) * beatS) * 1000); peak = null; };
  playRhythm(song, {
    ...options,
    each: (step) => {
      const { t, rhythm } = step;
      const o = rhythm.out;
      steps++;
      const songBeat = t / beatS;
      const rush = step.V.rushLeft > 0;
      if (rush) rushing++;
      overlap = rush && o.voices.some((v) => v.amp > 0) ? overlap + step.dt : 0;
      over = Math.max(over, overlap);
      if (o.on && (!cur || cur.no !== o.no)) {
        offset = Math.round(o.pos - songBeat);
        const cues = rhythm.cues().map((c) => ({ ...c, at: c.at - offset, off: c.off - offset }));
        cur = {
          no: o.no, kind: o.kind, lead: o.lead, answer: o.answer, figure: o.figure, power: o.power, bars: o.bars, cues, from: rhythm.state.start - offset, to: 0, heard: songBeat, rush, played: 0,
        };
        passages.push(cur);
      }
      if (o.on) {
        inPassage++;
        cur.to = rhythm.state.end - offset;
        cur.played = (cur.to - cur.from) / 4;
        cur.air = rhythm.state.airEnd - offset;
        const seen = o.voices.filter((v) => v.lead !== null && v.amp > 0.5).length;
        // (one hands over to the other: the longest time the two are both there)
        together = seen > 1 ? together + step.dt : 0;
        both = Math.max(both, together);
        const v = o.voices[0];
        if (v.n >= 0) {
          if (!peak || peak.n !== v.n || peak.no !== o.no) { settle(); peak = { n: v.n, no: o.no, amp: 0, at: v.at, t }; }
          if (v.amp > peak.amp) { peak.amp = v.amp; peak.t = t; }
        }
      } else settle();
      hushAfter.push([songBeat, o.hush, o.on]);
      options.each?.(step);
    },
  });
  settle();
  return {
    song, passages, errors, share: inPassage / steps, both, steps, hushAfter, over, rushes: rushing / steps,
  };
}
/** The moments (song beats) at which something appears, goes or becomes another, one per moment. */
function changesOf(p) {
  const at = new Set();
  for (const c of p.cues) { if (c.at < p.to - 1e-3) at.add(Math.round(c.at * 1000)); at.add(Math.round(Math.min(c.off, p.to) * 1000)); }
  return [...at].sort((a, b) => a - b).map((x) => x / 1000);
}

// as on the page, where the camera's rushes hold the passages back, and in a scene whose flight has none
const runs = {};
const still = {};
for (const strength of Object.keys(STRENGTHS)) {
  for (const name of SONGS) {
    runs[`${name}/${strength}`] = runOf(name, { strength });
    if (strength === 'middle') still[`${name}/${strength}`] = runOf(name, { strength, rushes: false });
  }
}
const all = [...Object.entries(runs), ...Object.entries(still)];

if (TABLE) {
  for (const [key, r] of all) {
    const { song } = r;
    const err = r.errors.length ? `${(r.errors.reduce((a, b) => a + Math.abs(b), 0) / r.errors.length).toFixed(1)} ms mean, ${Math.max(...r.errors.map(Math.abs)).toFixed(1)} most` : '-';
    console.log(`${key}${r.rushes > 0 ? `, the camera rushes ${(100 * r.rushes).toFixed(0)} %` : ''}: ${(100 * r.share).toFixed(1)} % of the time, ${r.passages.length} passages, entries off by ${err}`);
    for (const p of r.passages) console.log(`   bar ${(p.from / 4).toFixed(2)} [${song.partAt((p.from + 0.01) * 60 / song.bpm).name}] ${p.kind} x${p.bars} ${p.lead}${p.answer ? `+${p.answer}` : ''} ${p.figure} power ${p.power.toFixed(2)}, heard at ${(p.heard / 4).toFixed(2)}, ${(changesOf(p).length / ((p.to - p.from) / song.bpm)).toFixed(0)} a minute, clean until ${(p.air / 4).toFixed(2)}`);
    const parts = song.parts.map((q) => {
      let k = 0;
      for (const p of r.passages) for (const c of changesOf(p)) if (c / 4 >= q.from && c / 4 < q.to) k++;
      return `${q.name} ${(k / ((q.bars * 4) / song.bpm)).toFixed(0)}`;
    });
    console.log(`   changes a minute: ${parts.join(', ')}`);
  }
}

ok('passages_take_at_most_a_third_of_a_song', () => {
  for (const [key, r] of all) assert.ok(r.share <= RHYTHM.share + 0.005, `${key}: ${r.share}`);
  for (const name of ['house', 'dnb', 'rock', 'hiphop']) {
    assert.ok(still[`${name}/middle`].share > 0.08, `${name}, no rushes: ${still[`${name}/middle`].share}`);
    assert.ok(runs[`${name}/middle`].passages.length > 0, name);
  }
  // a drop longer than a rush has room for both; a short chorus is the rush's alone
  for (const name of ['house', 'dnb']) assert.ok(runs[`${name}/middle`].share > 0.08, `${name}: ${runs[`${name}/middle`].share}`);
});

ok('quiet_songs_are_nearly_untouched', () => {
  for (const s of Object.keys(STRENGTHS)) {
    assert.equal(runs[`ambient/${s}`].passages.length, 0, `ambient/${s}`);
    assert.ok(runs[`ballad/${s}`].share < 0.05, `ballad/${s}: ${runs[`ballad/${s}`].share}`);
  }
});

ok('a_rush_and_a_passage_are_never_there_together', () => {
  let cut = 0;
  for (const [key, r] of Object.entries(runs)) {
    const beatS = 60 / r.song.bpm;
    // a rush opens on a downbeat: what plays has gone a beat later
    assert.ok(r.over <= beatS + RHYTHM.outS + 0.04, `${key}: both for ${r.over.toFixed(2)} s`);
    for (const p of r.passages) {
      assert.ok(!p.rush, `${key}: a passage opens at bar ${p.from / 4} in a rush`);
      if (p.played >= p.bars) continue;
      cut++;
      assert.equal(p.kind, 'groove', `${key}: the ${p.kind}'s passage at bar ${p.from / 4} is cut after ${p.played} bars`);
    }
  }
  assert.ok(cut > 0, 'a rush opened over one');
  assert.ok(runs['house/middle'].rushes > 0.2, 'the camera rushes');
  assert.equal(still['house/middle'].rushes, 0);
});

ok('never_in_an_intro_or_a_break', () => {
  for (const [key, r] of all) {
    for (const p of r.passages) {
      const q = r.song.partAt((p.from + 0.01) * (60 / r.song.bpm));
      // (one that opened on the very bar the music fell away has left a beat later)
      if (p.to - p.from <= 1 + EVENT_EPS) continue;
      assert.ok(!['intro', 'break', 'pad', 'bridge', 'outro'].includes(q.name) && !(p.kind === 'drop' && q.name === 'verse'), `${key}: a ${p.kind} passage opens in the ${q.name} at bar ${p.from / 4}`);
    }
  }
});

ok('a_passage_does_not_play_on_when_the_music_falls_away', () => {
  for (const [key, r] of all) {
    for (const p of r.passages) {
      for (const q of r.song.parts) {
        if (!['break', 'bridge', 'outro'].includes(q.name) || q.from * 4 <= p.from) continue;
        const late = p.cues.filter((c) => c.at >= q.from * 4 + 3 && c.at < p.to - EVENT_EPS).length;
        assert.equal(late, 0, `${key}: ${late} cues of the passage at bar ${p.from / 4} into the ${q.name}`);
      }
    }
  }
});

ok('a_passage_opens_on_a_downbeat_and_is_4_or_8_bars', () => {
  for (const [key, r] of all) {
    for (const p of r.passages) {
      assert.ok(Math.abs(p.from / 4 - Math.round(p.from / 4)) < EVENT_EPS, `${key}: opens at bar ${p.from / 4}`);
      assert.ok(p.bars === 8 || p.bars === 4 || (p.kind === 'build' && p.bars === 2), `${key}: ${p.bars} bars`);
    }
  }
});

ok('one_leads_and_the_next_is_another', () => {
  for (const [key, r] of all) {
    r.passages.forEach((p, i) => {
      assert.ok(LEADS.includes(p.lead), key);
      if (i > 0) assert.notEqual(p.lead, r.passages[i - 1].lead, `${key}: passage ${i}`);
      assert.notEqual(p.lead, p.answer, key);
    });
    assert.ok(r.both <= RHYTHM.inS[1] + RHYTHM.outS, `${key}: two at once for ${r.both.toFixed(3)} s`);
  }
});

ok('two_answer_only_in_the_strongest_and_in_a_few', () => {
  for (const [key, r] of all) {
    const strength = key.split('/')[1];
    const answered = r.passages.filter((p) => p.answer !== null);
    assert.ok(answered.length <= STRENGTHS[strength].pairs, key);
    for (const p of answered) assert.ok(p.power >= STRENGTHS[strength].answers, `${key}: power ${p.power}`);
    if (strength === 'gentle') assert.equal(answered.length, 0, key);
    const first = r.passages.find((p) => p.kind === 'drop');
    if (strength === 'middle' && first) assert.equal(first.answer, null, `${key}: the first drop holds back`);
  }
  for (const r of [runs, still]) assert.ok(r['house/middle'].passages.some((p) => p.answer !== null), 'the biggest drop has its answer');
  // lively is told from middle by more answers, and never by a faster figure than middle has
  for (const name of ['house', 'dnb']) {
    const pairs = (strength) => runs[`${name}/${strength}`].passages.filter((p) => p.answer !== null);
    assert.ok(pairs('lively').length > pairs('middle').length, `${name}: lively has more answers than middle`);
    assert.ok(pairs('lively').some((p) => p.power === 1), `${name}: lively's biggest drop has its answer`);
    assert.ok(new Set(pairs('lively').map((p) => p.figure)).size === 2, `${name}: a drop's answer and a groove's trade`);
  }
});

ok('never_more_than_three_changes_a_second', () => {
  for (const [key, r] of all) {
    const beatS = 60 / r.song.bpm;
    for (const p of r.passages) {
      const c = changesOf(p);
      for (let i = 1; i < c.length; i++) assert.ok((c[i] - c[i - 1]) * beatS >= RHYTHM.gapS - EVENT_EPS, `${key}: ${p.figure}, ${((c[i] - c[i - 1]) * beatS).toFixed(3)} s apart`);
    }
  }
});

ok('a_clean_picture_after_each', () => {
  for (const [key, r] of all) {
    const { air } = STRENGTHS[key.split('/')[1]];
    r.passages.forEach((p, i) => {
      const next = r.passages[i + 1];
      const led = next && p.kind === 'build' && next.kind === 'drop' && next.from - p.to < 0.5;
      if (led || (next && next.kind === 'drop' && next.from < p.air)) return;
      for (const [beat, hush, on] of r.hushAfter) {
        if (beat > p.to + 0.3 && beat < p.to + 4 * Math.min(air, 1) - 0.1) assert.ok(hush && !on, `${key}: passage ${i} at beat ${beat}`);
      }
      if (next) assert.ok(next.from - p.to >= 4 * air - 0.01, `${key}: ${(next.from - p.to) / 4} bars of rest`);
    });
  }
});

ok('groove_passages_keep_their_distance', () => {
  for (const [key, r] of all) {
    const { every, after } = STRENGTHS[key.split('/')[1]];
    r.passages.forEach((p, i) => {
      const was = r.passages[i - 1];
      if (i > 0 && was.kind !== 'build') assert.ok((p.from - was.from) / 4 >= RHYTHM.apart - 0.01, `${key}: ${(p.from - was.from) / 4} bars apart`);
      if (p.kind !== 'groove' || i === 0) return;
      assert.ok((p.from - was.from) / 4 >= after - 0.01, `${key}: ${(p.from - was.from) / 4}`);
      const groove = r.passages.slice(0, i).findLast((q) => q.kind === 'groove');
      if (groove) assert.ok((p.from - groove.from) / 4 >= every - 0.01, `${key}: ${(p.from - groove.from) / 4} bars from groove to groove`);
    });
  }
});

ok('the_last_beat_of_a_build_is_empty', () => {
  let builds = 0;
  for (const r of Object.values(still)) {
    for (const p of r.passages) {
      if (p.kind !== 'build') continue;
      builds++;
      assert.ok(Math.max(...p.cues.map((c) => c.off)) <= p.to - 1 + EVENT_EPS);
      const gaps = p.cues.slice(1).map((c, i) => c.at - p.cues[i].at);
      for (let i = 1; i < gaps.length; i++) assert.ok(gaps[i] <= gaps[i - 1] + EVENT_EPS, `steps get no longer: ${gaps}`);
    }
  }
  assert.ok(builds > 0, 'a build has a passage');
});

ok('a_figure_repeats_and_turns_in_the_fourth_bar', () => {
  for (const [key, r] of all) {
    for (const p of r.passages) {
      if (p.kind === 'build') continue;
      const bar = (b) => p.cues.filter((c) => c.at - p.from >= b * 4 - EVENT_EPS && c.at - p.from < b * 4 + 4 - EVENT_EPS).map((c) => `${c.voice}:${(c.at - p.from - b * 4).toFixed(1)}:${c.look}`).join(' ');
      assert.equal(bar(0).replace(/:\d$/gm, ''), bar(p.figure === 'four' ? 1 : 2).replace(/:\d$/gm, ''), `${key}: ${p.figure}`);
      assert.notEqual(bar(3), bar(2), `${key}: ${p.figure}`);
      if (p.figure === 'four') for (let b = 2; b < 4; b++) assert.ok(p.cues.filter((c) => Math.floor((c.at - p.from) / 4) === b).length <= 2, key);
    }
  }
});

ok('an_entry_peaks_on_the_beat', () => {
  for (const [key, r] of all) {
    if (!r.errors.length) continue;
    const mean = r.errors.reduce((a, b) => a + Math.abs(b), 0) / r.errors.length;
    assert.ok(mean < 12, `${key}: ${mean} ms`);
    assert.ok(Math.max(...r.errors.map(Math.abs)) < 25, `${key}: ${Math.max(...r.errors.map(Math.abs))} ms`);
  }
});

ok('it_finds_the_musics_own_downbeat', () => {
  // the count begins on another beat of the bar: the passages still open on the music's one
  for (const name of ['house', 'dnb', 'rock', 'hiphop']) {
    for (let k = 1; k < 4; k++) {
      const song = songNamed(name);
      const r = runOf(name, { from: (k * 60) / song.bpm, rushes: false });
      assert.ok(r.passages.length > 0, name);
      for (const p of r.passages) assert.ok(Math.abs(p.from / 4 - Math.round(p.from / 4)) < EVENT_EPS, `${name}, ${k} beats late: a ${p.kind} passage at bar ${p.from / 4}`);
    }
  }
  // drums alone have no chord: what their noise makes of the notes moves nothing
  const F = 'x...x...x...x...';
  const drums = { kick: F, snare: '....x.......x...', hat: '..x...x...x...x.', deep: 26 };
  for (const rushes of [true, false]) {
    let moved = 0;
    let was = 0;
    playRhythm(songOf({ bpm: 124, parts: [part('groove', 96, 0.2, drums)] }), { rushes, strength: 'lively', each: ({ director }) => { if (Math.abs(director.beat - was) > 1) moved++; was = director.beat; } });
    assert.equal(moved, 0, `drums alone: the count moved ${moved} times`);
  }
  // a chord a bar says where it is when nothing else does
  const chords = [[0, 4, 7], [9, 0, 4], [5, 9, 0], [7, 11, 2]];
  for (let k = 1; k < 4; k++) {
    let off = null;
    playRhythm(songOf({ bpm: 124, parts: [part('groove', 32, 0.2, { kick: F, snare: F, chords })] }), { from: (k * 60) / 124, each: ({ t, director }) => { off = director.beat - (t * 124) / 60; } });
    assert.ok(Math.abs(off / 4 - Math.round(off / 4)) < 0.1 / 4, `chords, ${k} beats late: the count is ${off} beats off the music's`);
  }
  // whoever acts on a bar line reads the one count: the beat events' numbers, the beat position and the bar phase, with rushes or
  // none, and with no passage at all (the first notes and drums say where it is)
  for (let k = 0; k < 4; k++) {
    let bars = 0;
    playRhythm(songOf({ bpm: 124, parts: [part('groove', 32, 0.2, { kick: F, snare: F, chords })] }), {
      from: (k * 60) / 124,
      each: ({ t, director, events }) => {
        const beat = (t * 124) / 60;
        if (beat < 64) return;
        for (const e of events) {
          if (e.type !== 'beat') continue;
          assert.equal((e.beat - Math.round(beat)) % 4, 0, `${k} beats late: beat ${e.beat} at the music's ${beat.toFixed(2)}`);
          if (e.beat % 4 === 0) bars++;
        }
        const off = director.one.bar - (beat / 4) % 1;
        assert.ok(Math.abs(off - Math.round(off)) < 0.125 / 4, `${k} beats late: the bar's phase is ${(off * 4).toFixed(2)} beats off at ${beat.toFixed(2)}`);
        assert.ok(director.one.sure > ONE.move, `${k} beats late: sure ${director.one.sure}`);
      },
    });
    assert.ok(bars >= 15, `${bars} bar lines`);
  }
  const one = createDownbeat();
  assert.equal(one.one, 0);
  one.shift(3);
  assert.equal(one.one, 3);
});

ok('the_phrases_begin_where_the_music_does', () => {
  // the page's count runs before the song does
  for (const before of [2.3, 5.9, 8]) {
    const r = runOf('house', { before, rushes: false });
    const builds = r.passages.filter((p) => p.kind === 'build');
    assert.ok(builds.length > 0, `${before} s of silence: a build is heard`);
    for (const p of builds) assert.ok([52, 54, 108, 110].includes(p.from / 4), `${before} s of silence: a build's passage at bar ${p.from / 4}`);
  }
});

ok('the_same_passages_at_any_step_rate', () => {
  const key = (r) => r.passages.map((p) => `${p.from.toFixed(2)} ${p.kind} ${p.lead} ${p.answer} ${p.figure} ${p.bars}`).join('\n');
  const at60 = key(runs['rock/middle']);
  for (const rate of [30, 144]) assert.equal(key(runOf('rock', { rate })), at60, `${rate} steps a second`);
});

ok('calm_is_gentle_and_flat_and_still_has_none', () => {
  let most = 0;
  let kinds = '';
  playRhythm(songNamed('house'), {
    level: 0.5, strength: 'lively', rushes: false, each: ({ rhythm }) => { const o = rhythm.out; if (!o.on) return; most = Math.max(most, o.voices[0].amp); kinds += o.kind === 'drop' ? '' : o.kind; assert.equal(o.lead, 'objects'); assert.equal(o.answer, null); },
  });
  assert.ok(most > 0.99 && most <= 1 + 1e-6, `no overshoot: ${most}`);
  assert.equal(kinds, '', 'drops only');
  // (a scene that hides its objects has none at Calm, where only they play)
  playRhythm(songNamed('house'), { level: 0.5, objects: false, each: ({ rhythm }) => assert.ok(!rhythm.out.on && !rhythm.out.hush) });
  playRhythm(songNamed('rock'), { level: 0, each: ({ rhythm }) => assert.ok(!rhythm.out.on && !rhythm.out.hush) });
});

ok('something_else_can_hold_a_passage_back', () => {
  assert.equal(runOf('rock', { hold: () => true }).passages.length, 0);
  // held over the first drop's first eight bars: its passage follows the hold, and one that runs gives way and has its turn after it
  const { bpm } = songNamed('house');
  const at = (bar) => (bar * 240) / bpm;
  const after = runOf('house', { rushes: false, hold: (t) => t > at(50) && t < at(64) });
  assert.ok(after.passages.every((p) => p.from >= 64 * 4 || p.from < 50 * 4), 'none while it holds');
  assert.ok(after.passages.some((p) => p.kind === 'drop' && p.from <= 66 * 4), 'the drop has its passage after it');
  const on = runOf('house', { rushes: false, hold: (t) => t > at(58) && t < at(70) });
  const drops = on.passages.filter((p) => p.kind === 'drop').map((p) => [p.from / 4, p.to / 4]);
  assert.deepEqual(drops[0], [56, 58.25], 'a running one leaves on the next beat');
  assert.ok(drops[1][0] >= 70 && drops[1][0] <= 72, `and is back after it: ${drops}`);
  let was = 0;
  playRhythm(songNamed('house'), {
    each: ({ rhythm: { out } }) => {
      if (!out.on) assert.equal(out.left, 0);
      if (out.on && out.bar > 0 && was > 0) assert.ok(out.left <= was + 1e-6, 'the bars left count down');
      was = out.left;
    },
  });
  const low = runOf('house', { power: 0.3, rushes: false });
  assert.ok(low.passages.length > 0);
  for (const p of low.passages) {
    assert.ok(p.power <= 0.3 && p.answer === null, 'no stronger than it may be');
    assert.ok(['one', 'oneThree', 'back', 'build'].includes(p.figure), p.figure);
  }
});

ok('the_lens_plays_places_in_one_style', () => {
  for (const s of PLAY_STYLES) assert.ok(STYLES.includes(s), s);
  for (const s of PLAY_SHAPES) assert.ok(SHAPES.includes(s), s);
  const seen = new Set();
  for (let no = 0; no < 40; no++) {
    const [a, b, c] = lookOf(77, no);
    assert.ok(a.style === b.style && b.style === c.style, 'one style, so one colour, a passage');
    assert.equal(a.shape, b.shape);
    assert.notEqual(a.shape, c.shape);
    assert.ok(Math.abs(a.cx - b.cx) > 0.3, 'two places');
    seen.add(a.style);
  }
  assert.equal(seen.size, PLAY_STYLES.length, 'every style before one is back');
  // what a passage draws is said while the one before it runs or rests
  const lens = createLensPlay({ STYLES, SHAPES, FORM_SHAPES, startForm });
  const mk = () => ({ on: false, amt: 0, style: 0, shape: 0, r: 0, cx: 0, cy: 0, rot: 0, form: createForm() });
  for (let no = 0; no < 12; no++) {
    lens.ready({ hash: 5, no: no - 1, nextNo: no, nextLead: 'lens', nextAnswer: null, on: false }, 1, 3);
    const plans = lens.plans.map((p) => [...p]);
    lens.ready({ hash: 5, no, nextNo: no + 1, nextLead: 'bands', nextAnswer: null, on: true }, 1, 3);
    for (const look of [0, 1, 2]) {
      const st = mk();
      const twin = mk();
      lens.play(st, twin, { n: look + 1, amp: 1, look, entry: entryOf(5, no, look === 2), out: false }, 1 / 60, 3);
      assert.ok(st.on);
      assert.ok(plans.some((p) => p[0] === st.style && p[1] === (twin.on ? twin.style : -1)), `passage ${no} look ${look}: ${st.style} ${twin.on} of ${JSON.stringify(plans)}`);
    }
  }
});

ok('on_an_upright_phone_the_places_are_one_above_the_other', () => {
  const lens = createLensPlay({ STYLES, SHAPES, FORM_SHAPES, startForm });
  const mk = () => ({ on: false, amt: 0, style: 0, shape: 0, r: 0, cx: 0, cy: 0, rot: 0, form: createForm() });
  const aspect = 0.46;
  for (let no = 0; no < 12; no++) {
    lens.ready({ hash: 5, no, nextNo: no + 1, nextLead: 'lens', nextAnswer: null, on: true }, 1, 3);
    const at = [0, 1, 2].map((look) => { const st = mk(); lens.play(st, mk(), { n: look + 1, amp: 1, look, entry: 0, out: false }, 1 / 60, 3, aspect); return st; });
    for (const st of at) {
      for (const k of ['r', 'cx', 'cy', 'rot']) assert.ok(Number.isFinite(st[k]), `${k} of passage ${no}`);
      assert.ok(st.r <= 0.7 * aspect, `${st.r.toFixed(2)} heights in a picture ${aspect} wide`);
    }
    assert.ok(Math.abs(at[0].cy - at[1].cy) > 0.35, `passage ${no}: ${at[0].cy.toFixed(2)} and ${at[1].cy.toFixed(2)}`);
  }
});

ok('the_objects_play_places_with_one_thing', () => {
  const play = createObjectPlay({});
  const rhythm = {
    on: true, hush: true, hash: 9, no: 2, voices: [{ lead: 'objects', n: 0, amp: 1.1, look: 0, stay: 1 }, { lead: null, n: -1 }],
  };
  const v = rhythm.voices[0];
  const cues = [0, 1, 0, 1, 2].map((look, i) => { v.n = i; v.look = look; const c = play.step(rhythm, null); return { ...c }; });
  assert.equal(cues[0].kind, cues[1].kind);
  assert.equal(cues[0].side, -cues[1].side);
  assert.deepEqual(cues[0], cues[2], 'the same place again');
  assert.notEqual(cues[0].kind, cues[4].kind);
  assert.equal(play.gone, cues[0].kind);
  assert.equal(play.step(rhythm, null), null, 'one cue once');
  rhythm.on = false;
  play.step(rhythm, null);
  assert.equal(play.gone, cues[4].kind);
  assert.ok(!play.owns(cues[4].kind));
  // who leads every third passage: all its kinds have their turn
  for (let h = 1; h < 30; h++) assert.equal(new Set([0, 3, 6, 9, 12, 15].map((no) => castOf(h, no)[0])).size, PLAY_OBJECTS.length, `song ${h}`);
  const [a, b] = castOf(9, 3);
  assert.ok(PLAY_OBJECTS.includes(a) && PLAY_OBJECTS.includes(b) && a !== b);
});

ok('every_object_of_a_passage_is_seen_near_and_alone', () => {
  const plan = createObjectPlan();
  const groups = [createArt(), createLightshow()];
  const world = { riverX: () => 0, ground: () => 0, half: () => 14, lift: null };
  for (const kind of PLAY_OBJECTS) {
    // a passage of this kind: the first whose cast it leads
    let no = 0;
    while (no < 40 && castOf(3, no)[0] !== kind) no++;
    assert.ok(no < LEADS.length * PLAY_OBJECTS.length, `${kind} has its turn before one is back`);
    plan.reset(5);
    const voice = { lead: 'objects', n: 0, amp: 1, look: 0, stay: 1 };
    const rhythm = { on: true, hush: true, hash: 3, no, voices: [voice, { lead: null, n: -1 }] };
    const step = (t, z) => {
      const frame = { t, dt: 1 / 60, cam: { x: 0, y: 12, z }, world, worldKind: 'ground', light: 1, rhythm, director: { beat: 1.5 }, u: { light: 1, bass: 0.3 }, live: null, events: [] };
      const drawn = plan.step(frame);
      for (const g of groups) g.update(frame, plan.draw);
      return drawn;
    };
    let out = null;
    for (let i = 0; i < 20; i++) out = step(40 + i / 60, -i);
    assert.ok(out.lights.n > 0, `${kind}: nothing is drawn`);
    const m = plan.anchorOf(kind);
    assert.ok(-19 - m.z > 30 && -19 - m.z < 260, `${kind}: ${-19 - m.z} units ahead`);
    // half grown it is smaller about its foot, and gone it is gone
    const reach = () => { let far = 0; for (let i = 0; i < out.lights.n; i++) far = Math.max(far, Math.abs(out.lights.pos[i * 4] - m.x)); return far; };
    const whole = reach();
    let top = 0;
    for (let i = 0; i < out.lights.n; i++) top = Math.max(top, out.lights.pos[i * 4 + 1] - m.foot);
    assert.ok(Math.max(top, whole) > 9, `${kind}: ${top.toFixed(1)} high, ${whole.toFixed(1)} to its side: too small to be the rhythm`);
    voice.amp = 0.4;
    out = step(41, -20);
    assert.ok(reach() < whole * 0.75 || whole < 0.5, `${kind}: ${reach()} of ${whole}`);
    voice.amp = 0;
    out = step(41.1, -20);
    assert.equal(out.lights.n, 0, `${kind}: gone`);
  }
});

ok('an_object_stands_in_the_picture_wherever_the_camera_looks', () => {
  const plan = createObjectPlan();
  // a ridge across the way, 34 high
  const world = { riverX: () => 0, ground: (x, z) => 34 * Math.exp(-(((z + 130) / 14) ** 2)), half: () => 14, lift: null };
  for (const [what, view] of Object.entries({
    'straight on': { lookX: 0, lookY: 10, lookZ: -134, aspect: 1.78 },
    'to the side': { lookX: 34, lookY: 8, lookZ: -120, aspect: 1.78 },
    'from high up': { y: 60, lookX: 0, lookY: 30, lookZ: -134, aspect: 1.78 },
    upright: { lookX: 0, lookY: 10, lookZ: -134, aspect: 0.46 },
  })) {
    const cam = { x: 0, y: 12, z: -100, fov: 55, ...view };
    for (const look of [0, 1, 2]) {
      plan.reset(5);
      const rhythm = { on: true, hush: true, hash: 3, no: 4, voices: [{ lead: 'objects', n: look, amp: 1, look, stay: 1 }, { lead: null, n: -1 }] };
      plan.step({ t: 40, dt: 1 / 60, cam, world, worldKind: 'ground', light: 1, rhythm, director: { beat: 1.5 }, u: { light: 1, bass: 0.3 }, live: null, events: [] });
      const m = plan.anchorOf(castOf(3, 4)[look === 2 ? 1 : 0]);
      const f = [cam.lookX - cam.x, cam.lookZ - cam.z];
      const flat = Math.hypot(...f);
      const ahead = ((m.x - cam.x) * f[0] + (m.z - cam.z) * f[1]) / flat;
      const aside = ((m.x - cam.x) * -f[1] + (m.z - cam.z) * f[0]) / flat;
      const high = Math.tan((55 * Math.PI) / 360);
      assert.ok(Math.abs(aside) <= 0.6 * ahead * high * cam.aspect, `${what}, look ${look}: ${aside.toFixed(0)} to the side, ${ahead.toFixed(0)} ahead`);
      const up = ((m.y - cam.y) / ahead - (cam.lookY - cam.y) / flat) / high;
      assert.ok(up >= -0.81 && up <= 0.2, `${what}, look ${look}: its foot at ${up.toFixed(2)} of the half picture`);
    }
  }
});

ok('a_passage_is_silent_while_something_larger_has_the_picture', () => {
  let warps = 0;
  let since = 0;
  for (const name of ['house', 'dnb', 'rock']) {
    playRhythm(songNamed(name), {
      each: ({ dt, V: v, rhythm: { out } }) => {
        const taken = Boolean(v.warp.kind || v.journey.kind || v.drift.on || v.moment.kind);
        since = taken ? since + dt : 0;
        if (!out.on || since < 0.12) return;
        warps++;
        assert.equal(out.voices[0].amp, 0, `${name}: the ${out.lead} over a ${v.warp.kind ?? v.journey.kind ?? v.moment.kind ?? 'drift'}`);
        assert.equal(out.voices[1].amp, 0);
      },
    });
  }
  assert.ok(warps > 0, 'one ran under a passage');
});

ok('who_is_not_shown_does_not_lead', () => {
  const r = runOf('house', { objects: false, rushes: false });
  assert.ok(r.passages.length > 3);
  r.passages.forEach((p, i) => {
    assert.ok(p.lead !== 'objects' && p.answer !== 'objects');
    if (i > 0) assert.notEqual(p.lead, r.passages[i - 1].lead);
  });
});

ok('the_bands_play_places_in_one_pattern', () => {
  const bands = createBands();
  const rhythm = { on: true, hush: true, hash: 9, no: 1, voices: [{ lead: 'bands', n: 0, amp: 1, look: 0 }, { lead: null, n: -1 }] };
  assert.equal(codeOf(rhythm), draw(9, 1, 64));
  assert.equal(playing({ ...rhythm, on: false }), null);
  const at = (look, amp = 1) => { rhythm.voices[0].look = look; rhythm.voices[0].amp = amp; return Array.from(bands.fill(null, null, null, rhythm).accent); };
  const [a, b, c] = [at(0), at(1), at(2)];
  assert.ok(a[2] > 0 && a[6] < 0 && b[2] > 0 && b[6] < 0, 'one place on each cue');
  assert.notEqual(a[0], b[0], 'on two sides');
  assert.ok(c[2] > 0 && c[6] > 0, 'both in the turn');
  assert.ok(at(0, 0).every((x, i) => i % 4 !== 2 || x < 0), 'gone is gone');
  const small = playAt(new Float32Array(8), 9, 1, 0, 0.2);
  assert.ok(small[2] * small[3] < a[2] * a[3] * 0.5, 'it grows');
  // in a passage they wear the scene's own colour, the accent outside one stays black and white
  at(0);
  assert.equal(bands.out.ink, 1);
  assert.equal(bands.fill(null, null, null, { ...rhythm, on: false }).ink, 0);
  assert.equal(bands.fill({ age: 0.1, dur: 0.6, seed: 0.3 }, null, null, null).ink, 0);
});

ok('nothing_is_made_in_a_step', () => {
  assert.deepEqual(madeIn(readFileSync(`${V}vj/rhythm.js`, 'utf8'), ['draw', 'step', 'play', 'choose', 'grooveRushes', 'onBar', 'rising', 'write', 'ends', 'close', 'yieldNow', 'cue', 'open', 'powerOf', 'dropAt', 'figureOf', 'kicksOf', 'clearVoices']), []);
  assert.deepEqual(madeIn(readFileSync(`${V}vj/downbeat.js`, 'utf8'), ['close']), []);
  assert.deepEqual(madeIn(readFileSync(`${V}layers/bands.js`, 'utf8'), ['playAt']), []);
});

ok('the_numbers_fit_together', () => {
  assert.equal(ENTRIES.length, 5);
  assert.ok(RHYTHM.inS[1] <= 0.125 && RHYTHM.outS < RHYTHM.inS[1]);
  for (const [name, f] of Object.entries(FIGURES)) assert.ok(f.bar.length <= 4 && f.turn.length <= 3 && f.turn.length > 0, name);
  for (let h = 1; h < 40; h++) for (let no = 0; no < 9; no++) { assert.notEqual(leadOf(h, no), leadOf(h, no + 1)); assert.notEqual(entryOf(h, no), entryOf(h, no, true)); }
  const r = createRhythm({ strength: 'nonsense' });
  assert.equal(r.strength, 'middle');
  r.strength = 'gentle';
  assert.equal(r.strength, 'gentle');
});

console.log(`voidgarden-rhythm.mjs: ${n} ok`);
