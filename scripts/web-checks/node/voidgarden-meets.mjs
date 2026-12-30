/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// When the page's own things come to a drawn land and when they go (themes/voidgarden/proto/meets.js), in plain node on songs made of numbers.
//   node voidgarden-meets.mjs [word ...]          (the cases whose names hold one of the words; all with none)
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
globalThis.location ??= { search: '' };
const { CALLS, MEET, VOICES, answerTo, createMeets, createVoices, reasonOf } = await import(`${VG}proto/meets.js`);
const { MEETS, WAITS } = await import(`${VG}proto/mix.js`);
const { MEASURES, SHARES, SPREAD, amongSongs } = await import(`${VG}proto/mood.js`);
const { mulberry } = await import(`${VG}rng.js`);

const { okLater: ok } = cases(process.argv.slice(2));

/** The measures of a song that stands at the shares `ranks` among real songs, in the middle in all it does not name. */
const moodAt = (ranks) => Object.assign(Object.fromEntries(MEASURES.map((name) => {
  const at = ranks[name] ?? 0.5;
  let i = 1;
  while (i < SHARES.length - 1 && at > SHARES[i]) i++;
  const [a, b] = [SPREAD[name][i - 1], SPREAD[name][i]];
  return [name, a + ((b - a) * (at - SHARES[i - 1])) / (SHARES[i] - SHARES[i - 1])];
})), { sure: 1, key: 1 });
const HITS = [{ at: -99, age: 99, amp: 0, n: -1, lead: 0 }];
const NAMES = Object.keys(CALLS).filter((name) => !WAITS.includes(CALLS[name].thing)); // (what waits for its word comes to nobody)
const LANDS = [...new Set(NAMES.map((name) => CALLS[name].place))];
const formsOf = (name) => (CALLS[name].in ? [CALLS[name].in[0], CALLS[name].in[0]] : ['one', 'other']);
const binsOf = (voice) => Float32Array.from({ length: 64 }, (_, i) => (voice === null ? 0.4 : (voice === 'low' ? i < 10 : voice === 'middle' ? i >= 10 && i < 32 : i >= 32) ? 0.8 : 0.15));

/** A song played to `meets` at 30 steps a second: `at(bar)` gives what it is like there, `{ mood, part, voice, busy, quiet, held, drop, form, songs }`; `each(bar, meets, song)`. */
function player(meets) {
  const song = { part: 'groove', now: 0, pos: 0, bps: 2, bar: 0, build: 0, breath: 0, rest: 0, beat: 1, level: 1, quiet: false, held: false, drop: { no: 0, on: false, pos: -99 }, form: 0, mood: moodAt({}), songs: 0, kicks: HITS, snares: HITS };
  return (bars, at, each = () => {}) => {
    const from = song.pos;
    const steps = Math.round((bars * 4 * 30) / song.bps);
    for (let i = 0; i < steps; i++) {
      song.pos = from + ((i + 1) * song.bps) / 30;
      song.now += 1 / 30;
      const bar = (song.pos - from) / 4;
      song.bar = Math.floor(song.pos / 4) % 8;
      const { mood = song.mood, part = 'groove', voice = null, busy = false, quiet = false, held = false, form = 0, songs = song.songs } = at(bar) ?? {};
      if (part === 'drop' && song.part !== 'drop') song.drop = { no: song.drop.no + 1, on: true, pos: song.pos };
      if (part !== 'drop') song.drop.on = false;
      Object.assign(song, { mood, part, quiet, held, form, songs });
      meets.step(1 / 30, song, { bins: binsOf(voice), busy });
      each(bar, meets, song);
    }
    return song;
  };
}
const likes = (name) => moodAt(CALLS[name].by);
/** The music a call is least like. */
const not = (name) => moodAt(Object.fromEntries(Object.entries(CALLS[name].by).map(([key, v]) => [key, v > 0.5 ? 0 : 1])));
const partOf = (name) => Object.entries(CALLS[name].parts).sort((a, b) => b[1] - a[1])[0][0];

await ok('every_thing_a_land_holds_has_a_call_and_every_call_a_land_that_holds_it', () => {
  for (const name of NAMES) assert.ok(MEETS[CALLS[name].thing].includes(CALLS[name].place), name);
  for (const thing of ['beacons', 'city', 'fire'].filter((name) => !WAITS.includes(name))) for (const place of MEETS[thing]) assert.ok(NAMES.some((name) => CALLS[name].thing === thing && CALLS[name].place === place), `${thing} in ${place}`);
});

await ok('a_measure_is_judged_by_where_it_stands_among_real_songs', () => {
  const mid = amongSongs(moodAt({}));
  for (const name of MEASURES) {
    assert.ok(Math.abs(mid[name] - 0.5) < 1e-6, name);
    for (const at of [0, 0.2, 0.6, 1]) assert.ok(Math.abs(amongSongs(moodAt({ [name]: at }))[name] - at) < 1e-6, `${name} ${at}`);
  }
  // what the seed made up has nothing to do with songs
  const made = { ...moodAt({}), bass: 0.5, sure: 0 };
  assert.equal(amongSongs(made).bass, 0.5);
});

await ok('its_music_brings_each_one_and_music_that_is_not_like_it_does_not', () => {
  for (const name of NAMES) {
    const run = (mood, part, voice) => {
      const seen = new Set();
      for (let seed = 1; seed <= 12; seed++) {
        const meets = createMeets({});
        meets.begin(CALLS[name].place, seed, formsOf(name), null);
        player(meets)(8, () => ({ mood, part, voice }), (bar, m) => { if (m.name) seen.add(m.name); });
      }
      return seen;
    };
    assert.deepEqual([...run(likes(name), partOf(name), CALLS[name].voice)], [name], `${name}: its own music`);
    assert.ok(!run(not(name), 'groove', null).has(name), `${name}: the other music`);
  }
});

await ok('strings_of_light_stand_in_the_arches_in_tuneful_songs_and_searchlights_in_hard_ones', () => {
  const first = (ranks, voice) => { const meets = createMeets({}); meets.begin('arches', 3, ['nave', 'ruin'], null); player(meets)(6, () => ({ mood: moodAt(ranks), voice })); return meets.name; };
  assert.equal(first({ tune: 0.95, dense: 0.15, loud: 0.4 }, 'high'), 'strings');
  assert.equal(first({ loud: 0.95, dense: 0.9, tune: 0.2 }, 'low'), 'lamps');
});

await ok('a_land_is_seen_alone_first_and_what_comes_comes_over_two_bars_but_within_a_beat_on_a_drop', () => {
  for (const name of NAMES) {
    const meets = createMeets({});
    meets.begin(CALLS[name].place, 5, formsOf(name), null);
    const levels = [];
    const play = player(meets);
    play(8, () => ({ mood: likes(name), voice: CALLS[name].voice }), (bar, m) => levels.push([bar, m.level(name)]));
    const at = (bar) => levels.findLast(([b]) => b <= bar)[1];
    assert.equal(at(MEET.first - 0.1), 0, `${name}: the land alone`);
    const from = levels.find(([, v]) => v > 0)[0];
    assert.ok(at(from + 1) > 0.35 && at(from + 1) < 0.65 && at(from + 2.1) === 1, `${name}: over two bars`);
    for (let i = 1; i < levels.length; i++) assert.ok(Math.abs(levels[i][1] - levels[i - 1][1]) <= 0.05, `${name}: never at once`);
  }
  const meets = createMeets({});
  meets.begin('pipes', 5, null, null);
  let whole = null;
  player(meets)(4, (bar) => ({ mood: likes('town'), voice: 'low', part: bar < 1 ? 'build' : 'drop' }), (bar, m) => { if (whole === null && m.level('town') === 1) whole = bar; });
  assert.ok(whole > 1 && whole < 1.5, `on the drop: whole at bar ${whole}`);
});

await ok('one_is_there_at_a_time_and_it_stays_eight_bars_at_the_least', () => {
  for (const place of LANDS) {
    for (let seed = 1; seed <= 20; seed++) {
      const random = mulberry(seed);
      const meets = createMeets({});
      const here = NAMES.filter((name) => CALLS[name].place === place);
      meets.begin(place, seed, formsOf(here[0]), null);
      const kinds = Array.from({ length: 12 }, () => { const like = here[Math.floor(random() * here.length)]; return { mood: likes(like), voice: VOICES[Math.floor(random() * 3)], part: ['groove', 'break', 'build'][Math.floor(random() * 3)] }; });
      let since = 0;
      let was = null;
      player(meets)(48, (bar) => kinds[Math.min(11, Math.floor(bar / 4))], (bar, m) => {
        if (m.name !== was) { assert.ok(was === null || bar - since > 7.7, `${place} ${seed}: ${was} for ${(bar - since).toFixed(1)} bars`); since = bar; was = m.name; }
        assert.ok(here.reduce((a, name) => a + m.level(name), 0) < 1.05, `${place}: two at once`);
      });
    }
  }
});

await ok('it_goes_when_its_music_has_gone', () => {
  for (const name of NAMES) {
    const meets = createMeets({});
    meets.begin(CALLS[name].place, 5, formsOf(name), null);
    const play = player(meets);
    play(12, () => ({ mood: likes(name), voice: CALLS[name].voice }));
    assert.equal(meets.level(name), 1, name);
    play(8, () => ({ mood: not(name), part: 'break' }));
    assert.equal(meets.level(name), 0, `${name}: the break has none of it`);
  }
});

await ok('it_goes_with_the_build_of_the_land_it_stands_on', () => {
  const meets = createMeets({});
  meets.begin('stairs', 5, ['broken', 'well'], null);
  const play = player(meets);
  play(8, () => ({ mood: likes('shafts'), voice: 'high', part: 'drop' }));
  assert.equal(meets.level('shafts'), 1);
  play(4, () => ({ mood: likes('shafts'), voice: 'high', part: 'drop', form: 1 }));
  assert.equal(meets.level('shafts'), 0);
});

await ok('it_gives_way_to_what_leads_the_picture_and_comes_back', () => {
  const meets = createMeets({});
  meets.begin('pipes', 5, null, null);
  const play = player(meets);
  const its = { mood: likes('organ'), voice: 'high' };
  play(8, () => its);
  assert.equal(meets.level('organ'), 1);
  play(3, () => ({ ...its, busy: true }));
  assert.ok(Math.abs(meets.level('organ') - MEET.aside) < 1e-6);
  play(3, () => its);
  assert.equal(meets.level('organ'), 1);
});

await ok('the_weather_goes_back_for_it_and_a_city_sends_it_away', () => {
  for (const name of NAMES) {
    const meets = createMeets({});
    meets.begin(CALLS[name].place, 5, formsOf(name), 'snow');
    assert.equal(meets.air, 1);
    player(meets)(10, () => ({ mood: likes(name), voice: CALLS[name].voice }));
    assert.ok(Math.abs(meets.air - (CALLS[name].kind === 'city' ? 0 : MEET.air)) < 1e-6, `${name}: ${meets.air}`);
  }
});

await ok('a_visit_in_black_and_white_and_a_still_have_none', () => {
  for (const [guest, still] of [['noir', false], [null, true]]) {
    const meets = createMeets({});
    meets.begin('grooves', 5, ['hills', 'canyon'], guest, still);
    player(meets)(12, () => ({ mood: likes('rows'), voice: 'low', part: 'drop' }), (bar, m) => assert.equal(m.name, null));
    assert.equal(meets.air, 1);
  }
});

await ok('nothing_moves_while_the_time_is_held_and_nothing_is_chosen_in_a_pause', () => {
  const meets = createMeets({});
  meets.begin('pipes', 5, null, null);
  const play = player(meets);
  play(6, () => ({ mood: likes('organ'), voice: 'high' }));
  const was = [meets.name, meets.level('organ'), meets.air];
  play(12, () => ({ mood: not('organ'), held: true }));
  assert.deepEqual([meets.name, meets.level('organ'), meets.air], was);
  play(12, () => ({ mood: not('organ'), quiet: true }));
  assert.equal(meets.name, 'organ');
});

await ok('no_land_has_the_same_one_in_two_visits_running', () => {
  for (const place of LANDS) {
    const meets = createMeets({});
    const play = player(meets);
    const here = NAMES.filter((name) => CALLS[name].place === place);
    let was = new Set();
    const got = {};
    const count = 60;
    for (let i = 0; i < count; i++) {
      meets.begin(place, i + 1, formsOf(here[0]), null);
      const had = new Set();
      play(12, () => ({ mood: likes(here[0]), voice: CALLS[here[0]].voice }), (bar, m) => { if (m.name) had.add(m.name); });
      for (const name of had) { assert.ok(!was.has(name), `${place}: ${name} twice running`); got[name] = (got[name] ?? 0) + 1; }
      was = had;
    }
    for (const [name, c] of Object.entries(got)) assert.ok(c <= count / 2, `${place}: ${name} in ${c} of ${count}`);
  }
});

await ok('a_song_keeps_its_own_kind_and_the_next_one_is_slow_to_take_it_up', () => {
  // music that answers two calls of the pipes alike; the song began with a light, or with a city
  const both = { mood: moodAt({ ...CALLS.organ.by, ...CALLS.town.by }), voice: 'middle' };
  const after = (began, songs) => {
    const count = { organ: 0, town: 0 };
    for (let seed = 1; seed <= 40; seed++) {
      const meets = createMeets({});
      const play = player(meets);
      const open = began === 'light' ? 'strings' : 'rows';
      if (began !== null) {
        meets.begin(CALLS[open].place, 9, formsOf(open), null);
        play(6, () => ({ mood: likes(open), voice: 'middle' }));
        assert.equal(meets.name, open);
      }
      meets.begin('pipes', seed, null, null);
      play(6, () => ({ ...both, songs }));
      if (meets.name) count[meets.name]++;
    }
    return count;
  };
  const [light, city] = [after('light', 0), after('city', 0)];
  assert.ok(light.organ > city.organ + 10 && city.town > light.town + 10, `${JSON.stringify(light)} ${JSON.stringify(city)}`);
  const next = after('light', 1);
  const fresh = after(null, 0);
  assert.ok(next.organ < fresh.organ - 5, `the next song: ${JSON.stringify(next)}, one with none before it: ${JSON.stringify(fresh)}`);
});

await ok('the_voice_that_stands_out_of_what_is_usual_leads_and_not_the_one_that_is_always_loud', () => {
  const ear = createVoices();
  const play = (beats, bins) => { for (let i = 0; i < beats * 15; i++) ear.step(1 / 15, bins); return ear.lead; };
  play(64, binsOf('low'));
  const high = binsOf('low').map((v, i) => (i >= 32 ? 0.6 : v));
  assert.equal(play(8, high), 'high', 'the highs come in over a loud bass');
  ear.step(1 / 15, binsOf('low').map((v, i) => (i < 10 ? 1 : v)));
  assert.equal(ear.lead, 'high', 'one hit does not take it over');
  assert.equal(createVoices().step(1, new Float32Array(64)).lead, null, 'nothing sounds, nothing leads');
});

await ok('what_called_it_is_said_in_words', () => {
  for (const name of NAMES) {
    const song = { mood: likes(name), part: partOf(name) };
    const said = reasonOf(name, song, CALLS[name].voice);
    assert.ok(said.split(', ').length >= 3, said);
    assert.ok(answerTo(name, song, CALLS[name].voice) > answerTo(name, song, null), name);
  }
});

await ok('the_address_keeps_them_out_or_holds_them_there', async () => {
  // (the word is read once a page: each needs a process of its own)
  const { execFileSync } = await import('node:child_process');
  const run = (word) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
    globalThis.location = { search: '?vg-debug=${word}' };
    const { createMeets, CALLS } = await import('${VG}proto/meets.js');
    const { letIn, MEETS } = await import('${VG}proto/mix.js');
    const { createGuests } = await import('${VG}proto/guests.js');
    const out = { there: {}, noir: null, lets: Object.keys(MEETS).filter((name) => letIn(name, MEETS[name][0])) };
    for (const place of ['pipes', 'arches', 'grooves', 'stairs']) { const meets = createMeets({}); meets.begin(place, 3, ['hills', 'broken'], null); out.there[place] = Object.keys(CALLS).filter((name) => meets.level(name) === 1); }
    const guests = createGuests({ score: null });
    out.noir = Array.from({ length: 40 }, (_, seed) => guests.begin('machine', seed)).filter((name) => name === 'noir').length;
    console.log(JSON.stringify(out));`], { encoding: 'utf8' }));
  const none = { pipes: [], arches: [], grooves: [], stairs: [] };
  const plain = run('tier:webgl2');
  assert.deepEqual([plain.there, plain.lets], [none, Object.keys(MEETS).filter((name) => !WAITS.includes(name))], 'no word: all may come, the song says when');
  assert.ok(plain.noir > 4 && plain.noir < 30, `black and white in ${plain.noir} of 40`);
  assert.deepEqual(run('mix:off'), { there: none, noir: 0, lets: [] });
  assert.deepEqual(run('mix:city'), { there: { ...none, pipes: ['town'], grooves: ['rows'] }, noir: 0, lets: ['city'] });
  assert.deepEqual(run('mix:fire').there, { ...none, grooves: ['fire'] });
  assert.deepEqual(run('mix:beacons').there, { ...none, pipes: ['organ'], arches: ['strings'], stairs: ['shafts'] });
  assert.deepEqual(run('mix:beacons+lamps').there.arches, ['lamps']);
  assert.equal(run('mix:noir').noir, 40);
  assert.deepEqual(run('mix:on').there, none);
});

assert.ok(n > 0, 'no such case');
console.log(`voidgarden-meets.mjs: ${n} ok`);
