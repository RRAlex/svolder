/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The forms of the drawn places in plain node: the pair a visit shows (themes/voidgarden/proto/forms.js), when it goes over from the one to
// the other (proto/score.js `visit`, over made-up songs with the real director, VJ and rhythm), and what a land and a kind are handed of it.
//   node voidgarden-forms3.mjs [word ...]      (the cases whose names hold one of the words; all with none)
import assert from 'node:assert/strict';
import { part, playRhythm, songNamed, songOf } from './fixtures/rhythm-songs.mjs';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { TURN, fitOf, formAsked, isFormWord, pairOf, wordsOf } = await import(`${VG}proto/forms.js`);
const { MEASURES, MOOD, createMood, isMoodWord, moodFor } = await import(`${VG}proto/mood.js`);
const { music, nothing, seedsOf } = await import('./fixtures/forms-of.mjs');
const { createScore } = await import(`${VG}proto/score.js`);
const { DROP } = await import(`${VG}vj/drop-room.js`);

const { okLater: ok } = cases(process.argv.slice(2));
const seeds = (count) => seedsOf(count, 100);

/** A made-up place of four forms, each for another music. */
const FOUR_FORMS = {
  nave: { by: { loud: 1, dense: 1 } }, ruin: { by: { loud: 0, dense: 0, minor: 1 } }, arena: { by: { tempo: 1, bright: 1 } }, sunk: { by: { bass: 1, tempo: 0 } },
};

await ok('with_nothing_heard_the_seed_draws_the_two', () => {
  const place = { name: 'try', forms: FOUR_FORMS };
  const words = Object.keys(FOUR_FORMS);
  const first = {};
  const both = new Set();
  const count = 4000;
  for (const seed of seeds(count)) {
    const { names: [a, b], no } = pairOf(place, seed, nothing(seed));
    assert.notEqual(a, b, 'the two differ');
    assert.deepEqual(no, [words.indexOf(a), words.indexOf(b)]);
    assert.deepEqual(pairOf(place, seed, nothing(seed)).names, [a, b], 'the same seed has the same pair');
    first[a] = (first[a] ?? 0) + 1;
    both.add(`${a} ${b}`);
  }
  for (const word of words) assert.ok(first[word] / count > 0.12 && first[word] / count < 0.4, `${word} begins ${((first[word] / count) * 100).toFixed(0)} % of the visits`);
  assert.ok(both.size >= 10, `${both.size} pairs`);
});

await ok('the_music_draws_them_and_the_seed_parts_what_fits_alike', () => {
  const place = { name: 'try', forms: FOUR_FORMS };
  const begins = (more) => seeds(200).reduce((out, seed) => { const { names } = pairOf(place, seed, music(more, seed)); out[names[0]] = (out[names[0]] ?? 0) + 1; out.second = { ...out.second, [names[1]]: (out.second?.[names[1]] ?? 0) + 1 }; return out; }, {});
  assert.equal(begins({ loud: 0.95, dense: 0.9 }).nave, 200, 'full and loud');
  assert.equal(begins({ loud: 0.1, dense: 0.05, minor: 0.95, bass: 0.1 }).ruin, 200, 'quiet, bare and minor');
  assert.equal(begins({ tempo: 0.95, bright: 0.9 }).arena, 200, 'fast and bright');
  assert.equal(begins({ tempo: 0.05, bass: 0.9 }).sunk, 200, 'slow and deep');
  assert.ok(begins({ loud: 0.95, dense: 0.9, minor: 0.9 }).second.ruin === 200, 'a full song turns to the bare form');
  const same = begins({ loud: 0.9, dense: 0.9, bass: 0.9, tempo: 0.1 });
  assert.ok(same.nave > 40 && same.sunk > 40 && same.nave + same.sunk === 200, `two that fit alike are the seed's (${same.nave}, ${same.sunk})`);
  assert.equal(fitOf({ bass: 1, tempo: 0 }, { bass: 1, tempo: 0 }), 1);
  assert.equal(fitOf({ bass: 1, tempo: 0 }, { bass: 0, tempo: 1 }), 0);
});

await ok('a_place_says_what_a_form_may_become', () => {
  const forms = { hall: { by: { loud: 1 }, to: ['night', 'ruin'] }, ruin: { by: { loud: 0 }, to: ['hall'] }, tower: { by: { tempo: 1 }, to: ['night'] } };
  const place = { name: 'try', forms };
  assert.deepEqual(wordsOf(forms), ['hall', 'ruin', 'tower', 'night']);
  const seen = new Set();
  for (const seed of seeds(600)) {
    const { names: [a, b], no } = pairOf(place, seed, nothing(seed));
    assert.ok(forms[a].to.includes(b), `${a} becomes ${b}`);
    assert.deepEqual(no.map((i) => wordsOf(forms)[i]), [a, b]);
    seen.add(`${a} ${b}`);
  }
  assert.equal(seen.size, 4);
  assert.equal(pairOf({ name: 'cave' }, 3, nothing(3)), null, 'a place that names none has none');
});

await ok('the_address_may_ask_for_a_form', async () => {
  const { debugOf } = await import(`${VG}debug.js`);
  const place = { name: 'try', forms: FOUR_FORMS };
  const asked = (word) => formAsked(`?vg-debug=land:arches,${word}`);
  assert.deepEqual(asked('form:ruin'), { names: ['ruin', null], at: null });
  assert.deepEqual(asked('form:ruin-nave@0.5'), { names: ['ruin', 'nave'], at: 0.5 });
  assert.equal(asked('part:drop'), null);
  for (const seed of seeds(60)) {
    const heard = nothing(seed);
    const [a, b] = pairOf(place, seed, heard, asked('form:ruin')).names;
    assert.ok(a === 'ruin' && b !== 'ruin');
    assert.deepEqual(pairOf(place, seed, heard, asked('form:ruin-nave')).names, ['ruin', 'nave']);
    assert.deepEqual(pairOf(place, seed, heard, asked('form:cellar')).names, pairOf(place, seed, heard, null).names, 'a word of another place asks nothing here');
  }
  for (const word of ['form:ruin', 'form:hall-tower', 'form:hall@1', 'form:hall-tower@0.25']) { assert.ok(isFormWord(word)); assert.deepEqual(debugOf(`?vg-debug=${word}`).unknown, []); }
  for (const word of ['mood:bass@0.9', 'mood:minor@1']) { assert.ok(isMoodWord(word)); assert.deepEqual(debugOf(`?vg-debug=${word}`).unknown, []); }
  for (const word of ['form:', 'form:a-b-c', 'form:hall@2', 'mood:bass', 'mood:tall@0.5']) assert.deepEqual(debugOf(`?vg-debug=${word}`).unknown, [word]);
});

/** A song played to a score whose visit begins at the bar `at`: each frame's `{ bar, form, turns }`. */
function visit(song, at, { level = 1, goes = true, turn = null, each = null, ...options } = {}) {
  const Q = createScore();
  const rows = [];
  const beatS = 60 / song.bpm;
  let begun = false;
  let last = 0;
  playRhythm(song, {
    level, ...options,
    each({ t, dt, V, rhythm, events, values, raw, director, harmony }) {
      const bar = t / beatS / 4;
      if (!begun && bar >= at) { begun = true; Q.visit(goes, 5); }
      const frame = { dt, u: { time: t, loud: values.loud, light: level }, director, vj: V, rhythm: rhythm.out, events, cues: {}, live: { raw, harmony } };
      turn?.(frame, bar);
      Q.step(frame);
      const { phrase, phraseSure } = frame.director.one;
      const row = { phrase: phrase === 0 && last !== 0 && phraseSure >= TURN.sure, t, bar, form: Q.form, far: Q.far, mood: { ...Q.mood }, turns: events.some((e) => e.type === 'section'), sure: director.one.sure, begun, held: Q.held, act: Q.fell.beat < DROP.form && Q.drop.on };
      last = phrase;
      rows.push(row);
      each?.({ Q, frame, row, rows, beatS });
    },
  });
  return rows;
}
const from = (rows) => rows.find((r) => r.form > 0);
const whole = (rows) => rows.find((r) => r.form >= 1);

await ok('a_change_of_section_takes_the_visit_over_and_it_is_whole_on_the_one', () => {
  let went = 0;
  for (const [name, bars] of [['house', [0, 20, 40, 50, 75, 90]], ['dnb', [0, 52, 72, 100]], ['rock', [0, 18, 38]]]) {
    const song = songNamed(name);
    for (const at of bars) {
      const rows = visit(song, at);
      const due = rows.find((r) => (r.turns && r.bar >= at + TURN.after - 0.1) || (r.phrase && r.bar >= at + TURN.late - 0.1));
      // (a drop's first beats are its act's: a change due there begins after them)
      const begins = due && rows.find((r) => r.bar >= due.bar && !r.act);
      const a = from(rows);
      if (!due || !a) { assert.ok(!a && !due, `${name} from bar ${at}: no change of section nor phrase, no other form`); continue; }
      assert.ok(Math.abs(a.bar - begins.bar) < 0.05, `${name} from bar ${at}: it begins with the section or the phrase (${a.bar.toFixed(2)}, ${begins.bar.toFixed(2)})`);
      for (let i = 1; i < rows.length; i++) assert.ok(rows[i].form >= rows[i - 1].form && rows[i].form - rows[i - 1].form < 0.02, `${name}: it only goes on, and evenly (${rows[i - 1].form} to ${rows[i].form})`);
      const b = whole(rows);
      if (!b) { assert.ok(rows.at(-1).bar < a.bar + TURN.over + 0.6, 'only the song\'s end cuts it short'); continue; }
      went++;
      assert.ok(Math.abs(b.bar - Math.round(b.bar)) < 0.02, `${name} from bar ${at}: whole on a bar's one (${b.bar.toFixed(3)})`);
      assert.ok(Math.abs(b.bar - a.bar - TURN.over) < 0.6, `and in ${TURN.over} bars, to the nearest one (${(b.bar - a.bar).toFixed(2)})`);
      const half = rows.find((r) => r.form >= 0.5);
      assert.ok(Math.abs(half.bar - (a.bar + b.bar) / 2) < 0.1, 'evenly');
    }
  }
  assert.ok(went >= 7, `${went} visits went over`);
});

await ok('no_section_no_change_and_a_place_of_one_form_never', () => {
  const flat = songOf({ bpm: 120, parts: [part('verse', 40, 0.15, { kick: 'x...x...x...x...', snare: '....x.......x...' })] }, 'flat');
  assert.ok(visit(flat, 4, { turn: (frame) => { frame.events = frame.events.filter((e) => e.type !== 'section'); } }).every((r) => r.form === 0));
  assert.ok(visit(songNamed('house'), 20, { goes: false }).every((r) => r.form === 0));
});

/** A steady song in which the section changes at the bars given alone, and the director is sure of the one (four even beats do not tell it). */
const steady = songOf({ bpm: 124, parts: [part('verse', 48, 0.15, { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' })] }, 'steady');
const changeAt = (...bars) => {
  const left = [...bars];
  return (frame, bar) => {
    frame.events = frame.events.filter((e) => e.type !== 'section');
    frame.director = { ...frame.director, one: { ...frame.director.one, sure: 0.8 } };
    if (left.length && bar >= left[0]) { left.shift(); frame.events.push({ type: 'section', section: 'build' }); }
  };
};

await ok('a_new_place_has_its_eight_bars_first', () => {
  const rows = visit(steady, 10, { turn: changeAt(14, 17.5, 21.3, 30) });
  assert.ok(Math.abs(from(rows).bar - 21.3) < 0.02, `it begins with the first change of section after ${TURN.after} bars (${from(rows).bar.toFixed(2)})`);
  assert.ok(Math.abs(whole(rows).bar - 25) < 0.02, `whole on bar ${whole(rows).bar.toFixed(3)}`);
});

await ok('after_twelve_bars_a_phrase_the_music_is_sure_of_will_do', () => {
  const none = changeAt();
  // the director's word of the phrase: its first bar is `first`, and how sure it is
  const told = (first, phraseSure) => (frame, bar) => {
    none(frame, bar);
    frame.director.one = { ...frame.director.one, phrase: (((Math.floor(bar + 1e-6) - first) % 8) + 8) % 8, phraseSure };
  };
  const rows = visit(steady, 6, { turn: told(1, 0.8) }); // phrases begin on 9, 17, 25: the bar 18 is the first it may go at
  assert.ok(Math.abs(from(rows).bar - 25) < 0.05 && Math.abs(whole(rows).bar - 29) < 0.05, `it goes at ${from(rows).bar.toFixed(2)}, whole at ${whole(rows).bar.toFixed(2)}`);
  assert.ok(rows.at(-1).far < TURN.least + 0.12, `as far as the music changes: ${rows.at(-1).far.toFixed(2)}`);
  assert.ok(Math.abs(from(visit(steady, 5, { turn: told(1, 0.8) })).bar - 17) < 0.05, `${TURN.late} bars are enough`);
  assert.ok(visit(steady, 6, { turn: told(1, 0.2) }).every((r) => r.form === 0), 'never on a guess');
  assert.ok(visit(steady, 6, { goes: false, turn: told(1, 0.8) }).every((r) => r.form === 0));
  // a section that changes first is what takes it
  const change = changeAt(20);
  const both = visit(steady, 6, { turn: (frame, bar) => { const phrase = told(1, 0.8); change(frame, bar); const { events } = frame; phrase(frame, bar); frame.events = events; } });
  assert.ok(Math.abs(from(both).bar - 20) < 0.05);
});

await ok('with_no_one_to_be_heard_it_takes_its_bars', () => {
  const turn = changeAt(21.3);
  const rows = visit(steady, 10, { turn: (frame, bar) => { turn(frame, bar); frame.director = { ...frame.director, one: { ...frame.director.one, sure: 0.1 } }; } });
  assert.ok(Math.abs(whole(rows).bar - 25.3) < 0.03, `begun at 21.3 it is whole at ${whole(rows).bar.toFixed(2)}`);
  // and as many when the count is put right by two beats on the way
  const again = changeAt(21.3);
  const moved = visit(steady, 10, {
    turn: (frame, bar) => {
      again(frame, bar);
      frame.director = { ...frame.director, one: { ...frame.director.one, sure: 0.1 } };
      if (bar < 23) frame.rhythm = { ...frame.rhythm, song: { ...frame.rhythm.song, one: frame.rhythm.song.one - 2 } };
    },
  });
  assert.ok(Math.abs(whole(moved).bar - 25.3) < 0.03, `the count put right, it is whole at ${whole(moved).bar.toFixed(2)}`);
});

await ok('a_count_that_is_put_right_takes_the_end_along', () => {
  const turn = changeAt(20);
  const rows = visit(steady, 10, {
    // (the one is found a beat later than was thought, half way)
    turn: (frame, bar) => {
      turn(frame, bar);
      const { rhythm } = frame;
      if (bar < 22 && rhythm?.song) frame.rhythm = { ...rhythm, song: { ...rhythm.song, one: rhythm.song.one - 1 } };
    },
  });
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].form >= rows[i - 1].form && rows[i].form - rows[i - 1].form < 0.02);
  assert.ok(Math.abs(whole(rows).bar - 24) < 0.02, `whole on the one it knows by then (${whole(rows).bar.toFixed(3)})`);
});

await ok('calm_takes_twice_the_time_and_still_and_a_pause_none', () => {
  const calm = visit(steady, 10, { level: 0.5, turn: changeAt(20) });
  assert.ok(Math.abs(whole(calm).bar - 28) < 0.02, `calm: whole at ${whole(calm).bar.toFixed(2)}`);
  assert.ok(visit(steady, 10, { level: 0, turn: changeAt(20, 30) }).every((r) => r.form === 0), 'nothing goes over at Still');
  const turn = changeAt(20);
  const paused = visit(steady, 10, { turn: (frame, bar) => { turn(frame, bar); if (bar > 22 && bar < 26) frame.cues = { pause: true }; } });
  const during = paused.filter((r) => r.bar > 22.05 && r.bar < 25.95).map((r) => r.form);
  assert.ok(Math.max(...during) - Math.min(...during) < 1e-6 && during[0] > 0.4, 'it waits while the music is paused');
  assert.ok(Math.abs(whole(paused).bar - 28) < 0.02, `and goes on after it (${whole(paused).bar.toFixed(2)})`);
});

await ok('held_time_holds_it_and_time_that_runs_back_takes_it_back', () => {
  let held = 0;
  let back = 0;
  const run = visit(steady, 10, {
    turn: changeAt(20),
    each({ Q, frame, row, rows, beatS }) {
      if (rows.length % 97 !== 0 || row.bar < 20.2 || row.bar > 26) return;
      const still = { ...frame, dt: 0, events: [] };
      Q.step(still);
      const here = Q.form;
      Q.step({ ...still, director: { ...frame.director } });
      assert.ok(Q.held && Q.form === here && Math.abs(here - row.form) < 0.01, 'bullet time holds it');
      held++;
      for (const bars of [0.5, 1.5, 3]) {
        const then = rows.findLast((r) => r.t <= row.t - bars * 4 * beatS);
        Q.step({ ...still, u: { ...frame.u, time: then.t } });
        assert.ok(Math.abs(Q.form - then.form) < 0.01, `${bars} bars back it is as it was (${Q.form.toFixed(3)}, ${then.form.toFixed(3)})`);
        if (then.form < here - 0.05) back++;
      }
      Q.step({ ...still, dt: frame.dt });
    },
  });
  assert.ok(held > 3 && back > 6 && whole(run), `${held} times held, ${back} times taken back`);
});

await ok('a_new_visit_begins_in_its_first_form', () => {
  let next = false;
  visit(steady, 6, {
    turn: changeAt(16, 28),
    each({ Q, frame, row }) {
      if (next || row.bar < 21) return;
      next = true;
      assert.equal(Q.form, 1);
      Q.visit(true, 6);
      assert.equal(Q.form, 0);
      Q.step({ ...frame, events: [] });
      assert.equal(Q.form, 0);
      // time that runs back past its beginning does not find the last visit's
      Q.step({ ...frame, dt: 0, events: [], u: { ...frame.u, time: row.t - 2 } });
      assert.equal(Q.form, 0);
    },
  });
  assert.ok(next);
});

/** What a song is heard as over its last bars before `bar`. */
const heardAt = (rows, bar) => rows.findLast((r) => r.bar < bar).mood;
const BEAT = { kick: 'x...x...x...x...', snare: '....x.......x...' };

await ok('the_measures_are_the_song_s_and_not_the_seed_s_once_it_is_known', () => {
  const songs = {
    full: songOf({ bpm: 126, parts: [part('a', 40, 0.22, { ...BEAT, hat: 'x.x.x.x.x.x.x.x.', deep: 26 })] }, 'full'),
    bare: songOf({ bpm: 80, parts: [part('a', 40, 0.06, { kick: 'x.......x.......', deep: 24 })] }, 'bare'),
  };
  const at = Object.fromEntries(Object.entries(songs).map(([name, song]) => [name, [visit(song, 0), visit(song, 0)]]));
  for (const [name, [a, b]] of Object.entries(at)) {
    assert.deepEqual(a.map((r) => r.mood), b.map((r) => r.mood), `${name}: the same song is heard the same`);
    for (const r of a) for (const key of MEASURES) assert.ok(r.mood[key] >= 0 && r.mood[key] <= 1, `${name} ${key} ${r.mood[key]}`);
    for (let i = 60; i < a.length; i++) for (const key of ['bass', 'loud', 'dense', 'bright', 'hum']) assert.ok(Math.abs(a[i].mood[key] - a[i - 1].mood[key]) < 0.05, `${name}: ${key} goes slowly (${a[i - 1].mood[key]} to ${a[i].mood[key]})`);
    assert.deepEqual(MEASURES.map((key) => a[30].mood[key]), MEASURES.map((key) => nothing(5)[key]), `${name}: while it knows no song the seed's stand in`);
  }
  const full = heardAt(at.full[0], 30);
  const bare = heardAt(at.bare[0], 30);
  assert.ok(full.loud > bare.loud + 0.2 && full.dense > bare.dense + 0.3 && full.tempo > bare.tempo + 0.3 && full.sure === 1, `${JSON.stringify(full)} ${JSON.stringify(bare)}`);
  const place = { name: 'try', forms: FOUR_FORMS };
  const which = (mood) => seeds(60).map((seed) => pairOf(place, seed, moodFor({}, mood, seed)).names[0]);
  assert.ok(which(full).every((name) => name === 'nave') && !which(bare).includes('nave'), 'two songs of different character bring different forms');
});

await ok('major_and_minor_are_told_apart_and_half_way_while_unknown', () => {
  const chords = (list) => songOf({ bpm: 110, parts: [part('a', 40, 0.15, { ...BEAT, chords: list })] }, 'chords');
  const major = heardAt(visit(chords([[0, 4, 7], [5, 9, 0], [7, 11, 2], [0, 4, 7]]), 0), 38);
  const minor = heardAt(visit(chords([[9, 0, 4], [2, 5, 9], [4, 8, 11], [9, 0, 4]]), 0), 38);
  const none = heardAt(visit(songOf({ bpm: 110, parts: [part('a', 40, 0.15, BEAT)] }, 'none'), 0), 38);
  assert.ok(major.minor < 0.35 && minor.minor > 0.65, `${major.minor.toFixed(2)} ${minor.minor.toFixed(2)}`);
  assert.equal(none.minor, 0.5);
  assert.ok(major.tune > none.tune + 0.2, `and the chords are heard (${major.tune.toFixed(2)}, ${none.tune.toFixed(2)})`);
});

await ok('one_song_s_parts_are_told_apart_by_its_own_range', () => {
  const rows = visit(songNamed('rock'), 0);
  const [verse, chorus, bridge] = [19.5, 27.5, 59.5].map((bar) => heardAt(rows, bar));
  assert.ok(chorus.loud > verse.loud + 0.2 && verse.loud > bridge.loud + 0.1, `${verse.loud.toFixed(2)} ${chorus.loud.toFixed(2)} ${bridge.loud.toFixed(2)}`);
  assert.ok(bridge.dense < 0.35 && chorus.dense > 0.6);
  // a song that is never loud has its loud part all the same
  const heard = createMood();
  const play = (loud, bars) => { for (let i = 0; i < bars * 8; i++) heard.step(0.5, { raw: { bass: 0.3, cent: 0.3, loud }, hits: 1, bpm: 120, harmony: null, beaten: true, on: true }); return heard.now.loud; };
  const soft = play(0.2, 32);
  assert.ok(play(0.4, 8) - soft > 1.25 * (0.2 / (MOOD.range.loud[1] - MOOD.range.loud[0])), `${soft.toFixed(2)} ${heard.now.loud.toFixed(2)}`);
});

await ok('at_still_the_seed_s_stand_and_without_a_beat_until_the_song_is_known', () => {
  const seedS = MEASURES.map((key) => nothing(5)[key]);
  for (const r of visit(songNamed('house'), 0, { level: 0 })) assert.deepEqual(MEASURES.map((key) => r.mood[key]), seedS);
  // (what is known of it, and when: voidgarden-known.mjs)
  const pad = visit(songNamed('ambient'), 0);
  for (const r of pad.filter(({ bar }) => bar < 4)) assert.deepEqual(MEASURES.map((key) => r.mood[key]), seedS);
  for (const r of pad.filter(({ bar }) => bar > 16)) assert.ok(r.mood.sure >= MOOD.known && r.mood.loud < 0.3 && r.mood.dense < 0.3, `a quiet pad is heard as one: ${JSON.stringify(r.mood)}`);
  // a pause leaves what is known of the song as it is
  const rows = visit(steady, 0, { turn: (frame, bar) => { if (bar > 20 && bar < 24) { frame.cues = { pause: true }; frame.live = { raw: { bass: 0, loud: 0.02, cent: 0.9 } }; } } });
  const during = rows.filter((r) => r.bar > 20.05 && r.bar < 23.95);
  assert.deepEqual(during[0].mood, during.at(-1).mood);
});

await ok('how_big_the_change_is_says_how_far_it_goes', () => {
  const to = (more) => songOf({ bpm: 124, parts: [part('a', 24, 0.12, { ...BEAT, hat: '..x...x...x...x.' }), part('b', 24, 0.12, { ...BEAT, hat: '..x...x...x...x.', ...more })] }, 'two');
  const far = (song) => { const rows = visit(song, 8, { turn: changeAt(25) }); return { rows, end: rows.at(-1).far }; };
  const same = far(to({}));
  const louder = far(to({ amp: 0.2, to: 0.2 }));
  const bare = far(to({ kick: '................', snare: '................', hat: '................', amp: 0.04, to: 0.04 }));
  assert.ok(same.end < TURN.least + 0.12, `nothing much changes: ${same.end.toFixed(2)}`);
  assert.ok(louder.end > same.end + 0.08 && bare.end > louder.end + 0.1 && bare.end <= 1, `${same.end.toFixed(2)} ${louder.end.toFixed(2)} ${bare.end.toFixed(2)}`);
  for (const { rows } of [same, louder, bare]) {
    assert.ok(rows.every((r) => r.far >= TURN.least && (r.bar < 25 ? r.far === TURN.least : true)));
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i].far >= rows[i - 1].far && rows[i].far - rows[i - 1].far < 0.35 && (rows[i].form === 0 || rows[i].far * rows[i].form - rows[i - 1].far * rows[i - 1].form < 0.03), 'what goes by it goes evenly');
    const after = rows.filter((r) => r.bar > 25 + TURN.heard + 0.1).map((r) => r.far);
    assert.equal(Math.min(...after), Math.max(...after), 'once it is heard it stands');
  }
});

await ok('a_new_track_is_a_new_song_and_the_log_keeps_the_measures', () => {
  let forgot = false;
  let back = 0;
  visit(steady, 0, {
    each({ Q, frame, row, rows }) {
      if (row.bar > 20 && row.bar < 21 && rows.length % 7 === 0) {
        Q.step({ ...frame, dt: 0, events: [], u: { ...frame.u, time: row.t - 3 } });
        const then = rows.findLast((r) => r.t <= row.t - 3);
        for (const key of MEASURES) assert.ok(Math.abs(Q.mood[key] - then.mood[key]) < 0.02, key);
        back++;
      }
      if (row.bar < 30 || forgot) return;
      assert.equal(Q.mood.sure, 1);
      Q.step({ ...frame, events: [], director: { ...frame.director, trackFade: true } });
      assert.ok(Q.heard.sure < 0.05, 'the next track is not known');
      assert.deepEqual(MEASURES.map((key) => Q.mood[key]), MEASURES.map((key) => nothing(5)[key]));
      forgot = true;
    },
  });
  assert.ok(forgot && back > 3);
});

/** A drawn place made up here, in the world modules the page uses: what it is handed. */
async function handed() {
  const { sceneOf } = await import('./fixtures/land-scene.mjs');
  const { createProtoWorld } = await import(`${VG}proto/world.js`);
  const { createKindWorld } = await import(`${VG}proto/kind-world.js`);
  const scene = await sceneOf('waves', 8);
  const { ctx } = scene;
  scene.fly(0.1);
  const told = {};
  const forms = FOUR_FORMS;
  const land = (more) => createProtoWorld({ name: 'try', plan: (seed, line, random, two, mood) => { told.plan = two; told.mood = mood; return {}; }, height: () => 0, build: (kit, P) => { told.P = P; told.U = kit.U; return { objects: [], update: (frame, s, pulse, song) => { told.form = s.form; told.far = s.far; told.song = song.form; } }; }, ...more });
  const kind = (more) => createKindWorld({ name: 'try', room: { a: 5, b: 4, below: 0, holdX: 2 }, path: { wave1: 1, len1: 400, wave2: 1, len2: 100 }, build: (kit, seed, random, two, mood) => { told.plan = two; told.mood = mood; told.U = kit.U; return { objects: [], update: (s, k) => { told.form = s.form; told.far = s.far; told.song = k.song.form; }, solid: () => false }; }, ...more }, 'tunnel');
  return { scene, ctx, told, forms, makers: { land, kind } };
}

await ok('a_land_and_a_kind_are_handed_the_two_and_the_way', async () => {
  const { scene, ctx, told, forms, makers } = await handed();
  const step = (world, more = {}) => world.update(ctx, { ...scene.frame, dt: 1 / 30, ...more });
  for (const [what, make] of Object.entries(makers)) {
    const world = make({ forms });
    const pairs = new Set();
    for (const seed of seeds(24)) {
      // (by the music and by what the place's last visit in the song began in)
      const before = ctx.score.before('try', seed);
      world.build(ctx, seed);
      const { names, no } = pairOf({ name: 'try', forms }, seed, nothing(seed), null, before);
      assert.deepEqual(told.plan, names, `${what}: the two are known when it is built`);
      if (what === 'land') assert.ok(told.P.forms.join() === names.join() && told.P.formNo.join() === no.join(), 'and in the plan');
      assert.deepEqual(told.U.forms.value.toArray(), no, `${what}: their numbers are in the uniform`);
      assert.deepEqual(told.mood, nothing(seed), `${what}: and the measures it is made by`);
      Object.assign(ctx.score, { form: 0.4, far: 0.8 });
      step(world);
      assert.ok(told.form === 0.4 && told.U.form.value === 0.4 && told.song === 0.4, `${what}: how far it has gone over`);
      assert.ok(told.far === 0.8 && told.U.far.value === 0.8, `${what}: and how big the change is`);
      pairs.add(names.join());
      world.dispose(ctx);
    }
    assert.ok(pairs.size > 4);
    // built again it is at its beginning, and the score counts from there
    world.build(ctx, 5);
    assert.ok(ctx.score.form === 0 && told.U.form.value === 0);
    world.dispose(ctx);
    // a twin made ahead is at its beginning too, whatever the visit on show has come to, and leaves the score alone
    ctx.score.form = 0.7;
    const stage = Object.create(ctx, { live: { value: true }, scene: { value: new scene.T.Scene() } });
    world.build(stage, 6);
    world.update(stage, { ...scene.frame, dt: 0 });
    assert.ok(told.U.form.value === 0 && ctx.score.form === 0.7, `${what}: a twin is at its beginning`);
    world.dispose(stage);
    // the twin is made by the music of its moment, and the visit keeps to it whatever is played when it begins
    ctx.score.heard = music({ loud: 0.95, dense: 0.9 });
    world.build(stage, 7);
    assert.equal(told.plan[0], 'nave');
    const { plan } = told;
    world.handOver(stage);
    ctx.score.heard = music({ tempo: 0, bass: 1 });
    told.plan = null;
    world.build(ctx, 7);
    assert.ok(told.plan === null && told.U.forms.value.x === 0, `${what}: the twin's own build is shown (${plan})`);
    world.dispose(ctx);
    ctx.score.heard = createMood().now;
    // a place of one form is told of none
    const plain = make({});
    plain.build(ctx, 5);
    assert.ok(told.plan === null && told.U.forms.value.x === 0 && told.U.forms.value.y === 0);
    if (what === 'land') assert.ok(told.P.forms === null && told.P.formNo === null);
    step(plain);
    assert.equal(told.form, 0);
    plain.dispose(ctx);
  }
});

// ---- the library ----
const { DOOR, FORMS, ROOM: HALL, SHAFT, middleAt, sizesOf } = await import(`${VG}proto/library-forms.js`);
const LIBRARY = { name: 'library', forms: FORMS };

await ok('library_the_music_brings_each_form', () => {
  const begins = (more) => seeds(120).map((seed) => pairOf(LIBRARY, seed, music(more, seed)).names);
  for (const [word, more, next] of [
    ['hall', { loud: 0.9, dense: 0.9, bass: 0.6, bright: 0.5 }, 'ruin'], ['flooded', { bass: 0.95, hum: 0.8, tempo: 0.15, loud: 0.5, dense: 0.4 }, 'hall'],
    ['ruin', { dense: 0.1, loud: 0.2, minor: 0.85, bass: 0.2 }, 'hall'], ['tower', { tempo: 0.95, bright: 0.85, bass: 0.3 }, null],
  ]) {
    const pairs = begins(more);
    assert.ok(pairs.every(([a]) => a === word), `${word}: ${[...new Set(pairs.map(([a]) => a))]}`);
    if (next) assert.ok(pairs.filter(([, b]) => b === next).length > 60, `${word} mostly becomes ${next}: ${pairs.filter(([, b]) => b === next).length}`);
  }
  // with nothing heard the seed has them all, and every pair
  const count = 3000;
  const drawn = seeds(count).map((seed) => pairOf(LIBRARY, seed, nothing(seed)).names);
  for (const word of Object.keys(FORMS)) { const part1 = drawn.filter(([a]) => a === word).length / count; assert.ok(part1 > 0.12 && part1 < 0.42, `${word} begins ${(part1 * 100).toFixed(0)} %`); }
  assert.equal(new Set(drawn.map(String)).size, 12);
  // two songs of different character, each the same whenever it is played
  const song = (name) => { const rows = visit(songNamed(name), 0); return heardAt(rows, 30); };
  const which = (name) => { const heard = song(name); return seeds(40).map((seed) => pairOf(LIBRARY, seed, moodFor({}, heard, seed)).names.join()); };
  const [house, ballad] = [which('house'), which('ballad')];
  assert.deepEqual(which('house'), house);
  assert.ok(ballad.every((pair) => pair.startsWith('ruin')) && !house.some((pair) => pair.startsWith('ruin')), `${[...new Set(house)]}; ${[...new Set(ballad)]}`);
});

await ok('library_its_sizes_are_the_song_s', () => {
  const [low, high] = [0, 1].map((v) => sizesOf(music({ bass: v, bright: v, dense: v, tune: v })));
  for (const key of ['back', 'rows', 'r', 'm', 'tall']) assert.ok(high[key] > low[key], key);
  assert.ok(!low.tight && high.tight);
  for (const seed of seeds(300)) {
    const size = sizesOf(nothing(seed));
    assert.ok(size.back >= 14 && size.rows >= 8 && size.rows <= 11 && size.r >= 15 && Number.isInteger(size.rows) && Number.isInteger(size.m));
    // the well leaves the flight its way: from the lip of the gallery to the middle, less the way the middle winds
    assert.ok(size.r - HALL.deep - SHAFT.gallery - SHAFT.off > 8.5 && DOOR < size.back);
  }
  const [x, y] = middleAt(40);
  assert.ok(Math.abs(Math.hypot(x, y) - SHAFT.off) < 1e-9);
});

await ok('library_the_flight_is_clear_and_the_pages_at_home_in_every_form_and_between_them', async () => {
  const { sceneOf } = await import('./fixtures/kind-scene.mjs');
  const { TUBE_SHOTS } = await import(`${VG}motion.js`);
  const scene = await sceneOf('library', 3);
  const { default: library } = await import(`${VG}proto/kind-library.js`);
  await (await import(`${VG}proto/places.js`)).loadPlaces();
  const { build } = library;
  const asked = {};
  library.build = (kit, seed, random, names, mood) => {
    const made = build.call(library, kit, seed, random, asked.names, mood);
    const { update } = made;
    made.update = (s, k) => { s.form = asked.form; s.far = 1; update.call(made, s, k); };
    return made;
  };
  const words = Object.keys(FORMS);
  let n1 = 0;
  let near = Infinity;
  for (const a of words) {
    for (const b of words) {
      if (a === b) continue;
      asked.names = [a, b];
      asked.form = 0;
      for (const seed of [n1 * 7 + 1, n1 * 7 + 40, n1 * 7 + 80]) {
        scene.force = { shot: TUBE_SHOTS[n1 % TUBE_SHOTS.length] };
        n1++;
        scene.build(seed, 'library');
        const { s, made } = scene.worlds.module.probe();
        const { numbers: Nn } = made;
        let front = -Infinity;
        let step = 0;
        const atHome = (t) => {
          const p = made.pages.a;
          for (let i = 0; i < made.pages.count; i++) {
            const [x, y, z, size] = [p[i * 4], p[i * 4 + 1], p[i * 4 + 2] + s.ref, p[i * 4 + 3]];
            assert.ok(Number.isFinite(x + y + z + size));
            if (size < 0.1) continue;
            if (Nn.wet.value.y > 0.35) assert.ok(y > Nn.wet.value.x, `${a} to ${b}: no page under the water (${y.toFixed(2)}, ${Nn.wet.value.x.toFixed(2)})`);
            const [mx, my] = middleAt(z);
            if (b === 'tower' && t > 8.4 && z < s.ref) assert.ok(Math.hypot(x - mx, y - my) < Nn.r.value - HALL.deep, `no page in the tower's books (${Math.hypot(x - mx, y - my).toFixed(1)})`);
          }
        };
        scene.fly(9, {
          dt: 1 / 20,
          each: (rig, t) => {
            asked.form = Math.min(1, Math.max(0, (t - 0.8) / 6.4));
            const at = [s.x - s.path(s.z) - s.axisX, s.y - s.axisY, s.z];
            assert.ok(!made.solid(...at), `${a} to ${b}, seed ${seed}, ${scene.force.shot}, form ${s.form.toFixed(2)}: the camera is clear (${at.map((v) => v.toFixed(1))}, front ${(Nn.front.value - s.z).toFixed(1)})`);
            // what stands is drawn: the first form until the change is whole, the second from its first step on; a set of shapes no form needs rests
            const sets = { tower: false, hall: false };
            for (const mesh of made.objects) {
              if (mesh.name === 'kind-library-books' && mesh.count > 0) sets[mesh.geometry.attributes.part.array[0] >= 10 ? 'tower' : 'hall'] = true;
            }
            const needed = [...(s.form < 1 ? [a] : []), ...(s.form > 0 ? [b] : [])].map((word) => (word === 'tower' ? 'tower' : 'hall'));
            for (const set of ['tower', 'hall']) assert.equal(sets[set], needed.includes(set), `${a} to ${b}, form ${s.form.toFixed(2)}: the books of the ${set}'s set`);
            assert.equal(made.objects.some((mesh) => mesh.name === 'kind-library-floor' && mesh.count > 0), needed.includes('hall'), `${a} to ${b}, form ${s.form.toFixed(2)}: the floor`);
            // it comes on, and is by the flight as the change is whole
            const f = Nn.front.value;
            if (s.form > 0 && s.form < 1) { assert.ok(f - s.ref > front, 'the second form comes nearer all the time'); front = f - s.ref; near = Math.min(near, Math.abs(f - s.z)); }
            if (step++ % 4 === 0) atHome(t);
          },
        });
        // in silence they hang and sink: down on to the water, down the well
        if (b === 'tower' || b === 'flooded') scene.fly(5, { dt: 1 / 20, silent: true, each: (rig, t) => { if (step++ % 4 === 0) atHome(t); } });
        assert.equal(s.form, 1);
        assert.ok(made.room.a === (b === 'tower' ? 9 : 11), `${b} has its room: ${made.room.a}`);
      }
    }
  }
  assert.ok(near < 9, `the front passes the flight (${near.toFixed(1)})`);
  library.build = build;
});

// ---- the guests ----
const { CALLS, GUEST, GUESTS, answerTo, createGuests, guestFor, isGuestWord, levelFor } = await import(`${VG}proto/guests.js`);
const { SHARES, SPREAD } = await import(`${VG}proto/mood.js`);
/** The measures of a song that stands at these shares among real songs, in the middle in all it does not name. */
const among = (more, seed = 1) => music(Object.fromEntries(MEASURES.map((name) => {
  const at = more[name] ?? 0.5;
  const i = Math.max(1, SHARES.findIndex((share) => at <= share));
  const [from, to] = [SPREAD[name][i - 1], SPREAD[name][i]];
  return [name, from + ((to - from) * (at - SHARES[i - 1])) / (SHARES[i] - SHARES[i - 1])];
})), seed);
const PLACES = Object.entries(GUESTS).map(([place, takes]) => [place, Object.keys(takes), takes]);

await ok('guests_the_music_brings_each_one_and_none_where_nothing_calls', () => {
  for (const [place, names, takes] of PLACES) {
    for (const name of names) {
      const forms = takes[name].in ? [takes[name].in, 'hall'] : null;
      const its = (seed) => among(CALLS[name].by, seed);
      const got = seeds(100).map((seed) => guestFor(place, seed, its(seed), { names: forms }));
      assert.ok(got.filter((g) => g === name).length === 100, `${place}: its music brings ${name} (${[...new Set(got)]})`);
      assert.equal(levelFor(name, its(1)), 1, `${name} is all there`);
      if (forms) assert.ok(seeds(40).every((seed) => guestFor(place, seed, its(seed), { names: ['hall', 'tower'] }) !== name), `${name} comes in one form alone`);
    }
    // music that is neither the one nor the other calls none
    assert.ok(seeds(60).every((seed) => guestFor(place, seed, among({}, seed)) === null), `${place}: music in the middle of everything calls none`);
  }
  assert.equal(new Set(PLACES.flatMap(([, names]) => names)).size, Object.keys(CALLS).length, 'each guest has a place');
  // what a listener would say of each: much of it (1) or little (-1)
  const said = {
    storm: { bass: 1, loud: 1 }, snow: { loud: -1, bright: 1 }, ash: { minor: 1, bright: -1 }, sandstorm: { loud: 1, hum: 1 }, lanterns: { tune: 1, loud: -1 }, birds: { tune: 1, bright: 1, loud: 1 }, noir: { minor: 1, bright: -1 },
  };
  assert.deepEqual(Object.keys(CALLS).sort(), Object.keys(said).sort());
  for (const [name, words] of Object.entries(said)) for (const [word, way] of Object.entries(words)) assert.ok((CALLS[name].by[word] - 0.5) * way > 0.1, `${name}: ${way > 0 ? 'much' : 'little'} ${word}`);
});

await ok('guests_two_songs_of_another_character_have_other_ones_and_a_song_the_same_again', () => {
  const inBar = (name, bar) => { const heard = heardAt(visit(songNamed(name), 0), bar); return PLACES.map(([place]) => seeds(12).map((seed) => guestFor(place, seed, moodFor({}, heard, seed), { names: ['ruin', 'hall'] }))); };
  const drop = inBar('house', 88);
  const verse = inBar('ballad', 40);
  assert.deepEqual(inBar('house', 88), drop, 'the same song, the same guests');
  PLACES.forEach(([place], i) => {
    const [loud, soft] = [new Set(drop[i]), new Set(verse[i])];
    assert.ok([...loud].every((g) => !soft.has(g) || g === null), `${place}: ${[...loud]} in the full song, ${[...soft]} in the bare one`);
  });
  assert.ok(drop.flat().includes('sandstorm') && !drop.flat().includes('snow'));
  assert.ok(verse.flat().includes('snow') && !verse.flat().includes('storm') && !verse.flat().includes('sandstorm'));
});

await ok('guests_one_visit_in_four_has_none_and_none_comes_twice_running', () => {
  for (const [place, names] of PLACES) {
    const guests = createGuests({ score: null });
    const got = {};
    let was = null;
    const count = 1200;
    for (const seed of seeds(count)) {
      const forms = seed % 2 < 1 ? ['ruin', 'hall'] : ['hall', 'ruin'];
      const ahead = guests.of(place, seed, forms);
      const now = guests.begin(place, seed, forms);
      assert.equal(now, ahead, 'what was made ahead is what is shown');
      assert.ok(now === null || now !== was, `${place}: ${now} twice running`);
      assert.equal(guests.level, 0, 'it is not there when the visit begins');
      was = now;
      got[now] = (got[now] ?? 0) + 1;
    }
    const none = got.null / count;
    assert.ok(names.length < 3 || (none > 0.1 && none < 0.4), `${place}: ${(none * 100).toFixed(0)} % have none`);
    for (const name of names) assert.ok(got[name] / count > 0.08, `${place}: ${name} in ${((got[name] / count) * 100).toFixed(0)} %`);
  }
  // from place to place: nor the one that has just been elsewhere
  const guests = createGuests({ score: null });
  let was = null;
  let none = 0;
  const count = 3000;
  seeds(count).forEach((seed, i) => {
    const now = guests.begin(PLACES[(i * 5 + Math.floor(seed)) % PLACES.length][0], seed, ['ruin', 'hall']);
    assert.ok(now === null || now !== was, `${now} in two places running`);
    if (now === null) none++;
    was = now;
  });
  assert.ok(none / count > 0.18 && none / count < 0.34, `${((none / count) * 100).toFixed(0)} % of the visits have none`);
  // nor the weather of the world shown before, which has to be gone before it may come again
  const atmo = { name: 'snow' };
  const after = createGuests({ score: null, atmo });
  for (const seed of seeds(300)) {
    const now = after.begin('garden', seed, ['ruin', 'hall']);
    assert.ok(now === null || now !== atmo.name, `${now}, the weather just seen`);
    atmo.name = ['snow', 'ash', 'storm', null][Math.floor(seed) % 4];
  }
});

await ok('guests_the_choice_stands_whatever_is_played_when_the_visit_begins_and_a_still_goes_by_its_seed', () => {
  const ctx = { score: { heard: among({ bass: 0.95, loud: 0.9, hum: 0.2 }) } };
  const guests = createGuests(ctx);
  assert.equal(guests.of('clouds', 5), 'storm');
  ctx.score.heard = among({ loud: 0.1, bright: 0.95 });
  assert.equal(guests.of('clouds', 5), 'storm');
  assert.equal(guests.begin('clouds', 5), 'storm');
  assert.equal(guests.of('clouds', 6), 'snow', 'the next one goes by the music of its own moment');
  // a still knows no song: the seed's guest, all there, and the page's visits stay as they were
  for (const seed of seeds(40)) {
    assert.equal(guests.begin('clouds', seed, null, true), guestFor('clouds', seed, nothing(seed)));
    assert.equal(guests.level, 1);
  }
  assert.equal(guests.begin('clouds', 6), 'snow');
  assert.equal(guests.begin(null, 7), null, 'a world that is no drawn place has none');
});

await ok('guests_one_comes_and_goes_with_the_music_that_calls_it', () => {
  const played = (name, at, place, wants) => {
    let guests = null;
    const rows = visit(songNamed(name), at, {
      each({ Q, frame, row }) {
        if (row.bar < at) return;
        if (guests === null) { guests = createGuests({ score: Q }); let seed = 1; while (guests.begin(place, seed) !== wants) { assert.ok(seed < 60, `${wants} comes`); seed++; } }
        guests.step(frame.dt, Q);
        row.guest = guests.level;
      },
    });
    return (bar) => rows.findLast((r) => r.bar <= bar).guest;
  };
  // the sandstorm has the full parts of the song, and leaves the break
  const storm = played('house', 72, 'waves', 'sandstorm');
  assert.ok(storm(72.1) < 0.1 && storm(73.5) > 0.2 && storm(73.5) < 0.6 && storm(77) === 1, `it comes over four bars: ${[72.1, 73.5, 77].map(storm)}`);
  assert.ok(storm(86) === 1 && storm(108) === 0 && storm(130) === 1, `gone in the break and back after it: ${[86, 108, 130].map(storm)}`);
  // the snow has the break, and leaves when the song comes in
  const snow = played('house', 44, 'whirl', 'snow');
  assert.ok(snow(54) === 1 && snow(72) === 0 && snow(110) === 1, `${[54, 72, 110].map(snow)}`);
  // a build calls the storm louder
  const near = among({ bass: 0.5, loud: 0.4 });
  assert.ok(levelFor('storm', near, 1) > levelFor('storm', near, 0) && levelFor('snow', near, 1) === levelFor('snow', near, 0));
});

await ok('guests_nothing_comes_or_goes_while_nothing_may_answer', () => {
  const song = { bps: 2, build: 0, quiet: false, held: false, mood: among({ bass: 1, loud: 0.9 }) };
  const guests = createGuests({ score: { heard: song.mood } });
  guests.begin('clouds', 5);
  guests.step(1, song);
  const { level } = guests;
  assert.ok(level > 0 && level < 1);
  guests.step(1, { ...song, quiet: true });
  guests.step(1, { ...song, held: true });
  guests.step(0, song);
  assert.equal(guests.level, level);
  for (let i = 0; i < 20; i++) guests.step(1, song);
  assert.equal(guests.level, 1);
});

await ok('guests_the_address_may_ask_for_one', async () => {
  const { debugOf } = await import(`${VG}debug.js`);
  for (const word of [...Object.keys(CALLS).map((name) => `guest:${name}`), 'guest:none']) { assert.ok(isGuestWord(word)); assert.deepEqual(debugOf(`?vg-debug=${word}`).unknown, []); }
  for (const word of ['guest:', 'guest:hail', 'guest:constructor']) assert.deepEqual(debugOf(`?vg-debug=${word}`).unknown, [word]);
  const guests = createGuests({ score: { heard: among({ loud: 0.1, bright: 0.95 }), bps: 2 } });
  guests.force('storm');
  assert.equal(guests.begin('grooves', 3), 'storm');
  for (let i = 0; i < 20; i++) guests.step(1, { bps: 2, build: 0, mood: among({ loud: 0.1, bright: 0.95 }) });
  assert.equal(guests.level, 1, 'whatever is played');
  guests.force('none');
  assert.equal(guests.begin('clouds', 3), null);
  assert.ok(answerTo('snow', among({ loud: 0.1, bright: 0.9 })) > GUEST.least);
});

await ok('guests_a_visit_made_ahead_has_the_one_it_would_have_had_built_cold', async () => {
  globalThis.location ??= { search: '' };
  const { bareGpu } = await import('./fixtures/bare-gpu.mjs');
  const T = await import(`${VG}vendor/three.webgpu.js`);
  const S = await import(`${VG}vendor/three.tsl.js`);
  const { createLayers } = await import(`${VG}layers.js`);
  await (await import(`${VG}proto/places.js`)).loadPlaces();
  const [ahead, cold] = [0, 1].map(() => createLayers(bareGpu(T, S, 'webgpu'), { seed: 1 }));
  const frame = (t) => ({
    t, dt: 1 / 30, cam: { x: 0, y: 7, z: -9, lookX: 0, lookY: 6, lookZ: -40, fov: 55, roll: 0, aspect: 1.6, dist: 1 }, u: { light: 1, loud: 0.5, bass: 0.5 }, events: [], section: 'build', cues: {},
    looping: true, live: { silent: false }, palette: null, director: { beat: t * 2, bpm: 120, section: 'build', groove: { energy: 0.6 } }, budget: { wfx: true, vjfx: true, water: 1, rings: 1 },
  });
  const seen = {};
  const count = 24;
  for (let i = 0; i < count * 2; i++) {
    const place = i % 2 ? 'library' : 'garden';
    const seed = 300 + i;
    // (the ground's own visit makes the layers' hooks, as the page's first scene does)
    if (i === 0) for (const layers of [ahead, cold]) { layers.build(1, 'ground'); layers.update(frame(0)); }
    ahead.prepare(place, seed);
    for (const layers of [ahead, cold]) layers.build(seed, place);
    const [a, b] = [ahead, cold].map((layers) => layers.ctx.guests.name);
    assert.equal(a, b, `${place} ${seed}: ${a} made ahead, ${b} built cold`);
    assert.equal(ahead.ctx.atmo.name, a, 'and it is the one on show');
    seen[place] = { ...seen[place], [a]: (seen[place]?.[a] ?? 0) + 1 };
    for (const layers of [ahead, cold]) layers.update(frame(i + 1));
  }
  assert.ok(seen.garden.storm > 0 && seen.library.snow + seen.library.lanterns > 0, `the ones that ask for a form came: ${JSON.stringify(seen)}`);
  for (const layers of [ahead, cold]) layers.dispose();
});

assert.ok(n > 0, 'no such case');
console.log(`voidgarden-forms3.mjs: ${n} ok`);
