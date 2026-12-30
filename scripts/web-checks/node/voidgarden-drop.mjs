/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The room a drop gives its scene (themes/voidgarden/vj/drop-room.js), in plain node: made-up songs through the real director, live VJ, rhythm,
// song seam, lenses, accents and cover lens (fixtures/drop-show.mjs), every pass over the picture named with its beats after the drop. Nothing
// lies over the first four beats; then the passes come back one at a time, on a beat, those that leave the scene readable before the ones that
// hide it; the scene stays sixteen beats and changes on a phrase; a song without a drop looks as it does without the room, and a dense one keeps
// its share of the passes.
//   node voidgarden-drop.mjs [part of a case's name]     `--list <song>` prints a song's passes instead: dense, house, dnb, rock, flat
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allocations, helperBody } from './fixtures/alloc-scan.mjs';
import { DENSE, FLAT, HOUSE, part, playShow, songNamed, songOf } from './fixtures/drop-show.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const optional = (path) => import(new URL(path, VG).href).catch((e) => { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; return {}; });
const { DROP, PASSES, createDropRoom } = await optional('vj/drop-room.js');
const { HITS, MOMENTS } = await optional('vj/state.js');
const { createScore } = await optional('proto/score.js');
const { TURN } = await optional('proto/forms.js');
const { createBands } = await optional('layers/bands.js');

const args = process.argv.slice(2);
const only = args[0]?.startsWith('--') ? null : args[0];
let n = 0;
let red = 0;
const ok = (name, fn) => {
  if (only && !name.includes(only)) return;
  try { fn(); n++; console.log('ok', name); } catch (e) { red++; console.log(`RED ${name}\n    ${String(e.message).split('\n').slice(0, 14).join('\n    ')}`); }
};

const f = (x) => (x === null || x === undefined ? '-' : x.toFixed(2));
const say = (song, p) => `${song.name} drop ${p.drop + 1}: ${p.name} from beat ${f(p.b + 1)} to ${f(p.z + 1)}`;
const SONGS = { dense: DENSE, house: HOUSE, dnb: songNamed('dnb'), rock: songNamed('rock'), flat: FLAT };

if (args[0] === '--list') {
  const song = SONGS[args[1] ?? 'dense'];
  const show = playShow(song, { seed: Number(args[2] ?? 12.34) });
  for (const p of show.passes) if (p.drop !== null) console.log(say(song, p));
  for (const c of show.changes) console.log(`${song.name}: change of scene by the ${c.by}, ${c.drop === null ? 'before a drop' : `drop ${c.drop + 1}, begun on beat ${f(c.b + 1)}, made on beat ${f(c.z + 1)}`}`);
  process.exit(0);
}

const SEEDS = [12.34, 3.7, 44.1, 71.9];
/** Every show of the songs with drops: `[song, show]`. */
const shows = [DENSE, HOUSE, SONGS.dnb].flatMap((song) => SEEDS.map((seed) => [song, playShow(song, { seed })]));
const calm = [DENSE, HOUSE].map((song) => [song, playShow(song, { seed: 9.1, level: 0.5 })]);
/** What a pass is: a lens, a burst or a cover comes in crowds (`late`), a change's own cover belongs to it (`change`). */
const HIDES = new Set(['white', 'black', 'plug', 'negative', 'strobe', 'strobe-run', 'camflash', 'rewind', 'planet', 'shatter', 'screens', 'inverse', 'blackout', 'wire']);
const what = (p) => (p.of === 'warp' || p.of === 'journey' ? 'change' : p.of !== 'hit' && p.of !== 'moment' ? 'late' : HIDES.has(p.name.split(':')[1]) ? 'hides' : 'readable');
/** A beat is heard some milliseconds to either side of its line. */
const NEAR = 0.2;
/** The changes that come with a drop: a fall through the endless zoom throws its new scene out (vj/zoom.js), and a flight that was on its way
 * out of a passage is thrown open (vj/way-out.js). */
const thrown = (p) => p.name === 'warp:zoom' || (p.name === 'journey:approach' && p.b < 0);

/** The passes over the picture between the beats `a` and `b` after the drops of a show (0 is the hit), those before it too. */
function over(show, a, b) {
  const list = [];
  show.drops.forEach((d, i) => {
    const end = Math.min(d.pos + b, d.to ?? Infinity);
    for (const p of show.passes) {
      const from = Math.max(p.from, d.pos + a);
      const to = Math.min(p.to, end);
      if (to - from > NEAR) list.push({ ...p, drop: i, b: p.from - d.pos, z: p.to - d.pos });
    }
  });
  return list;
}

/** What lies over the first four beats of a show's drops, said in words; a fall through the zoom has thrown its scene out by the third. */
const first = (song, show) => over(show, 0, 4 - 2 * NEAR).filter((p) => !(thrown(p) && p.z < 4)).map((p) => say(song, p));

ok('the_songs_have_their_drops', () => {
  const count = (song) => shows.filter(([s]) => s === song).map(([, show]) => show.drops.length);
  assert.ok(count(DENSE).every((k) => k === 9), `the dense song: ${count(DENSE)}`);
  assert.ok(count(HOUSE).every((k) => k === 2), `house: ${count(HOUSE)}`);
  assert.ok(count(SONGS.dnb).every((k) => k >= 2), `drum and bass: ${count(SONGS.dnb)}`);
});

ok('nothing_lies_over_the_first_four_beats', () => {
  const list = [...shows, ...calm].flatMap(([song, show]) => first(song, show));
  assert.deepEqual(list, [], `${list.length} passes`);
});

ok('they_come_back_one_at_a_time_on_a_beat_the_readable_ones_first', () => {
  const list = [];
  let back = 0;
  for (const [song, show] of [...shows, ...calm]) {
    const early = over(show, 4 - NEAR, 16 - NEAR).filter((p) => !thrown(p));
    for (const p of early) {
      back++;
      if (what(p) === 'late' || what(p) === 'change') list.push(`${say(song, p)}: before beat 17`);
      if (what(p) === 'hides' && p.b < 8 - NEAR) list.push(`${say(song, p)}: it hides the scene before beat 9`);
      if (Math.abs(p.b - Math.round(p.b)) > NEAR) list.push(`${say(song, p)}: off the beat`);
      if (early.some((q) => q !== p && q.drop === p.drop && q.from <= p.from && Math.min(q.to, p.to) - p.from > NEAR)) list.push(`${say(song, p)}: beside another`);
    }
    show.drops.forEach((d, i) => { const k = early.filter((p) => p.drop === i && what(p) === 'hides').length; if (k > 1) list.push(`${song.name} drop ${i + 1}: ${k} that hide the scene before beat 17`); });
  }
  assert.deepEqual(list, [], `${list.length} of ${back}`);
  const drops = shows.reduce((sum, [, show]) => sum + show.drops.length, 0);
  assert.ok(back >= drops * 1.2, `they do come back: ${back} passes between beat 5 and 17 of ${drops} drops`);
});

ok('the_scene_stays_sixteen_beats_and_changes_on_a_phrase', () => {
  const list = [];
  let made = 0;
  let falls = 0;
  for (const [song, show] of [...shows, ...calm]) {
    for (const c of show.changes) {
      const d = c.drop === null ? null : show.drops[c.on];
      if (!d || (d.to !== null && c.from > d.to - NEAR)) continue; // (the drop is over)
      if (c.by === 'zoom' || (c.by === 'approach' && c.from < d.pos)) { falls++; if (c.z > 0.2) list.push(`${say(song, { ...c, name: c.by })}: a fall or a flight changes it on the hit`); continue; }
      made++;
      const words = `${song.name} drop ${c.on + 1}: the ${c.by} begins on beat ${f(c.from - d.pos + 1)} and changes the scene on beat ${f(c.z + 1)}`;
      if (c.from - d.pos < 16 - NEAR) list.push(`${words}: before beat 17`);
      // (the flight out of a passage may begin before the phrase its change stands on)
      else if ((c.from - d.pos + NEAR) % 16 >= 4 && !(c.by === 'approach' && (c.z + NEAR) % 16 < 4)) list.push(`${words}: on no phrase`);
      // (a flash on that beat would be what flies on of the old scene; the two that change it under a flash are one themselves)
      for (const p of show.passes) if (p.of === 'hit' && !['key', 'flash', 'dip'].includes(c.by) && Math.abs(p.from - c.from) < 0.1) list.push(`${words}: with a ${p.name} on that beat`);
    }
  }
  assert.deepEqual(list, []);
  assert.ok(made >= 15, `${made} changes of scene in a drop, and ${falls} by a fall through the zoom`);
});

/** The share of a show the passes take: of `any`, all of them laid end to end (`sum`) and each kind of them. */
function shareOf(list) {
  const out = { any: 0, sum: 0 };
  let beats = 0;
  for (const show of list) {
    beats += show.beats;
    let to = 0;
    for (const p of show.passes) {
      out[p.of] = (out[p.of] ?? 0) + p.to - p.from;
      out.sum += p.to - p.from;
      out.any += Math.max(0, p.to - Math.max(to, p.from));
      to = Math.max(to, p.to);
    }
  }
  for (const k of Object.keys(out)) out[k] /= beats;
  return out;
}

ok('a_song_without_drops_looks_as_it_does_without_the_room', () => {
  for (const seed of SEEDS) {
    const show = playShow(FLAT, { seed });
    assert.equal(show.drops.length, 0);
    assert.deepEqual(show.words, playShow(FLAT, { seed, known: false }).words, `seed ${seed}`);
  }
});

ok('a_dense_song_keeps_its_share_of_the_passes', () => {
  const seeds = [...SEEDS, 5.55, 88.8, 23.9, 61.2];
  const now = shareOf(seeds.map((seed) => playShow(DENSE, { seed })));
  const was = shareOf(seeds.map((seed) => playShow(DENSE, { seed, known: false })));
  for (const k of Object.keys(was)) console.log(`   ${k.padEnd(8)} ${(100 * was[k]).toFixed(1)} % of the song without the room, ${(100 * now[k]).toFixed(1)} % with it (${was[k] > 0 ? Math.round((100 * now[k]) / was[k]) : '-'} %)`);
  // (all of them together, and each but the lenses: those never come one at a time, so a quarter of this song has no room for them)
  // (a change of scene is a warp or a journey, whichever the music picks)
  for (const list of [now, was]) list.change = (list.warp ?? 0) + (list.journey ?? 0);
  for (const k of ['any', 'sum', 'hit', 'moment', 'accent', 'change']) assert.ok(now[k] > 0.8 * was[k] && now[k] < 1.2 * was[k], `${k}: ${now[k].toFixed(3)} for ${was[k].toFixed(3)}`);
  assert.ok(now.lens > 0.7 * was.lens, `the lenses: ${now.lens.toFixed(3)} for ${was.lens.toFixed(3)}`);
});

const HIT = { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' };
const ROLL = { snare: 'x.x.x.x.x.x.x.x.', hat: 'x.x.x.x.x.x.x.x.' };
const lead = [part('verse', 12, 0.12, HIT), part('break', 8, 0.05, { hat: HIT.hat, deep: 5 }), part('build', 8, 0.08, { to: 0.16, ...ROLL })];

ok('a_second_drop_inside_begins_the_count_again', () => {
  // five bars after the hit the song holds its breath for a bar, and drops again: the first drop's phrase is over, and its change of scene is on
  const twice = songOf({ bpm: 128, parts: [...lead, part('drop', 5, 0.27, { ...HIT, deep: 26 }), part('gap', 1, 0.0005, {}), part('drop', 12, 0.3, { ...HIT, deep: 26 }), part('verse', 8, 0.12, HIT)] }, 'twice');
  let two = 0;
  for (const seed of SEEDS) {
    const show = playShow(twice, { seed });
    if (show.drops.length < 2) continue;
    two++;
    const [a, b] = show.drops;
    assert.ok(b.pos - a.pos < 26, `the second comes ${f(b.pos - a.pos)} beats after the first`);
    assert.deepEqual(first(twice, show), []);
    for (const c of show.changes) assert.ok(c.from < b.pos - 1 || c.from >= b.pos + 16 - NEAR, `a change of scene on beat ${f(c.from - b.pos + 1)} of the second`);
  }
  assert.ok(two >= 3, `${two} of ${SEEDS.length} shows heard both`);
});

ok('a_break_or_a_stop_ends_it', () => {
  for (const [name, after] of [['break', part('break', 12, 0.04, { hat: HIT.hat, deep: 5 })], ['stop', part('stop', 6, 0.0005, {})]]) {
    const song = songOf({ bpm: 128, parts: [...lead, part('drop', 2, 0.27, { ...HIT, deep: 26 }), after, part('verse', 8, 0.12, HIT)] }, name);
    let from = null;
    let to = null;
    playShow(song, { each({ pos, V }) { if (V.room.on) from ??= pos; else if (from !== null) to ??= pos; } });
    // (what the director calls a drop's silence is a breath for some bars: after nine beats it is none)
    assert.ok(from !== null && to - from < 2 * 4 + 12, `a ${name}: the room is there for ${f(to - from)} beats of a drop of 8`);
  }
});

ok('S_N_and_E_work_at_once', () => {
  for (const key of ['seed', 'scene', 'effect']) {
    let pressed = null;
    let came = null;
    const show = playShow(HOUSE, {
      press({ feed, since }) { if (pressed === null && since !== null && since > 1.2) { pressed = since; feed.director.explore(key); } },
      each({ b, events, accents, pos }) {
        if (pressed === null || came !== null) return;
        if (key === 'effect' ? events.some((e) => e.explore) : events.some((e) => e.type === 'reseed')) came = { b, pos, fires: accents.state.fires };
      },
    });
    assert.ok(came && came.b - pressed < 3, `${key}: asked for on beat ${f(pressed + 1)}, there on beat ${f((came?.b ?? NaN) + 1)}`);
    if (key !== 'effect') assert.ok(show.changes.some((c) => c.by === 'key'), key);
  }
});

ok('a_word_of_the_address_is_not_asked_to_wait', () => {
  let seen = 0;
  // (`hit:white` and `moment:wire`, held by the address, go on through a drop)
  playShow(HOUSE, { force: { hit: 'white', moment: 'wire' }, each({ playing, b, V }) { if (playing && b < 4 && (V.hit.kind || V.moment.kind)) seen++; } });
  assert.ok(seen > 10, `${seen} frames`);
});

ok('a_place_goes_over_to_its_other_form_after_the_first_eight_beats', () => {
  const run = (sections, dropAt) => {
    // a made-up count: a beat every half second, a break and a loud kick on the drop, the sections where they are asked for
    const Q = createScore();
    Q.visit(true, 1);
    const out = { from: null, to: null, drop: null, still: [] };
    let was = 0;
    for (let i = 0; i < 60 * 120; i++) {
      const t = i / 60;
      const beat = t * 2;
      const on = Math.floor(beat) !== Math.floor((i - 1) / 30);
      const events = on ? [{ type: 'kick', amp: 1 }] : [];
      if (sections.some((at) => beat >= at && beat - 1 / 30 < at)) events.push({ type: 'section', section: beat < dropAt ? 'groove' : 'drop' });
      const drop = beat >= dropAt - 0.5 && beat < dropAt + 40;
      Q.step({ dt: 1 / 60, u: { time: t, loud: drop ? 0.6 : 0.4 }, director: { time: t, beat, bpm: 120, section: beat >= dropAt + 6 && drop ? 'drop' : 'groove', pending: drop && beat < dropAt + 6 ? 'drop' : null, one: { sure: 1, phrase: null } }, vj: { part: 'groove', level: 1 }, rhythm: null, events, cues: {}, live: { raw: { loud: drop ? 0.6 : 0.4 } } });
      if (Q.drop.on && out.drop === null) out.drop = Q.drop.pos;
      if (Q.form > was) { out.from ??= Q.pos; if (out.drop !== null) out.still.push(Q.pos - out.drop); }
      if (Q.form >= 1) out.to ??= Q.pos;
      was = Q.form;
    }
    return out;
  };
  // the section event of the drop, some beats after its hit, would begin it
  const late = run([50 + 6], 50);
  assert.ok(late.drop !== null && late.from !== null, 'both happen');
  assert.ok(late.from - late.drop >= 8 - NEAR, `it begins on beat ${f(late.from - late.drop + 1)} of the drop`);
  assert.ok(late.to !== null && late.to - late.from <= TURN.over * 4 + 4.5, `and is over ${f(late.to - late.from)} beats later`);
  // one that is on its way when a drop falls stands still for them
  const half = run([48], 54);
  assert.ok(half.from < half.drop && half.still.every((b) => b >= 8 - NEAR || b < 0.1), `it moves on beat ${f(Math.min(...half.still.filter((b) => b > 0.1)) + 1)}`);
  assert.ok(half.to !== null, 'and gets there');
  // with no drop it is as it was
  const plain = run([50], 9999);
  assert.ok(Math.abs(plain.from - 50) < 1.1, `at the section: ${f(plain.from)}`);
});

ok('the_bands_stay_at_the_edge_in_the_first_four_beats', () => {
  // (as layers/post.js fills them: the rhythm's cue, else the hat's strips)
  const DEEP = 0.401; // screen heights from the edge it lies on: the widest a strip gets
  let seen = 0;
  let inside = 0;
  for (const song of [DENSE, HOUSE]) for (const seed of SEEDS) {
    const bands = createBands();
    let first = null; // the strips begun in those beats: they stay at the edge to their end
    playShow(song, { seed, each({ dt, b, V, events, rhythm, accents }) {
      bands.onEvents(events);
      bands.step(dt);
      const hat = rhythm.out.hush ? null : accents.running('barcode');
      const { accent } = bands.fill(hat, null, null, rhythm.out, Boolean(V.room?.clear || V.room?.coming));
      const plays = hat || (rhythm.out.on && rhythm.out.voices.some((v) => v.lead === 'bands' && v.n >= 0 && v.amp > 0));
      if (hat && V.room.clear) first = hat.seed;
      if (!plays) return;
      for (const o of [0, 4]) {
        const [ax, ay, hx, hy] = accent.slice(o, o + 4);
        if (hx <= 0 || hy <= 0) continue;
        const at = ((ax === 0 || ax === 1) && 2 * hx <= DEEP) || ((ay === 0 || ay === 1) && 2 * hy <= DEEP);
        if (V.room.clear || (hat && hat.seed === first)) { seen++; assert.ok(at, `${song.name}, beat ${f(b + 1)}: a band at ${f(ax)}, ${f(ay)}, ${f(2 * hx)} by ${f(2 * hy)} heights`); } else if (!at) inside++;
      }
    } });
  }
  assert.ok(seen > 100, `bands in the first beats: ${seen} frames`);
  assert.ok(inside > 1000, `and inside the picture at other times: ${inside} frames`);
});

ok('every_hit_and_moment_has_its_kind', () => {
  for (const name of [...HITS, ...MOMENTS]) assert.ok(['light', 'readable', 'hides'].includes(PASSES[name]), name);
  for (const name of HIDES) assert.equal(PASSES[name], 'hides', name);
  assert.deepEqual(Object.values(DROP).every((v) => v >= 0), true);
});

ok('the_room_says_what_may_begin', () => {
  const room = createDropRoom();
  assert.ok(room.may('white') && room.may('sweep') && room.phrase && !room.known, 'with no seam all may');
  const score = { run: 1, fell: { no: 0, on: false, beat: 99 } };
  const at = (beat, more = {}) => { Object.assign(score.fell, { no: 1, on: true, beat }, more); return room.hear(score); };
  room.hear(score);
  room.expect(true, 0.5);
  assert.ok(room.coming && !room.may('sweep') && room.may('crash'), 'nothing begins just before it');
  room.expect(true, 3);
  assert.ok(room.may('sweep'), 'one that never comes is not waited for');
  at(0);
  assert.ok(room.on && room.no === 1 && room.clear && room.alone && !room.phrase && room.left === 4);
  assert.ok(!room.may('sweep') && !room.may('white') && room.may('crash') && room.may('flare'));
  at(4);
  assert.ok(room.may('sweep') && !room.may('white') && room.alone && !room.clear);
  at(8);
  assert.ok(room.may('white'));
  room.took('white');
  assert.ok(!room.may('strobe') && room.may('drift'), 'one that hides the scene, no second');
  at(16);
  assert.ok(room.may('strobe') && !room.alone && room.phrase && room.left === 0);
  at(20);
  assert.ok(!room.phrase && room.left === 3);
  at(32);
  assert.ok(room.phrase);
  at(1, { no: 2 });
  assert.ok(room.no === 2 && room.clear && room.may('white') === false);
  at(9, { no: 2 });
  assert.ok(room.may('white'), 'the count of a second drop is its own');
  at(9, { no: 2, on: false });
  assert.ok(!room.on && room.no === 2 && room.phrase && room.may('white'), 'a break, or one the acts do not play');
  score.run = 2;
  assert.ok(at(0, { no: 2 }).no === 3 && room.clear, 'the seam began anew: another drop');
});

ok('it_allocates_nothing_a_step', () => {
  const text = readFileSync(new URL('vj/drop-room.js', VG), 'utf8');
  assert.deepEqual(allocations(helperBody(text, 'tell')), []);
});

console.log(`${n} ok${red ? `, ${red} red` : ''}`);
if (red) process.exitCode = 1;
