/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A song heard before, in plain node: what the browser keeps of it (themes/voidgarden/vj/songs.js), when that is believed and what then comes on the first beat of a
// part (proto/arc-known.js), how much is on top where its player jumps to (proto/arc-plan.js), and a drop that falls where it fell the last time (proto/score.js).
//   node voidgarden-parts.mjs [name]      (`name`: only the cases whose name holds it)
import assert from 'node:assert/strict';
import { SOUNDS } from './fixtures/part-sounds.mjs';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { SONGS, createSongs } = await import(`${VG}vj/songs.js`);
const { KEY: MEMORY } = await import(`${VG}vj/memory.js`);
const { createKnown } = await import(`${VG}proto/arc-known.js`);
const { createParts } = await import(`${VG}proto/arc-parts.js`);
const { createArc } = await import(`${VG}proto/arc-plan.js`);
const { createScore } = await import(`${VG}proto/score.js`);
const { MEASURES, moodFor } = await import(`${VG}proto/mood.js`);
const { songPlace } = await import(`${VG}scene-wire.js`);
const { BANDS, bandCentreHz } = await import(new URL('../../../bins/svolderd/web/core/viz-model.js', import.meta.url).href);

const { ok } = cases(process.argv[2]);
const mood = moodFor({}, { ...Object.fromEntries(MEASURES.map((name) => [name, 0.5])), sure: 1, key: 1 }, 1);
const FPS = 60;
const HZ = Float64Array.from({ length: BANDS }, (_, i) => bandCentreHz(i));
const PITCH = HZ.map((hz) => ((Math.round(12 * Math.log2(hz / 440) + 9) % 12) + 12) % 12);
const dice = (a, b) => { const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return x - Math.floor(x); };

/** A made-up song: `form` is `[[kind, beats], ...]`; no two bars of it are played alike (`seed`), as in a real one. */
function song(form, { seed = 1, bps = 2, speed = 1 } = {}) {
  const starts = [];
  let beats = 0;
  for (const [, n] of form) { starts.push(beats); beats += n; }
  const rate = bps * speed;
  return { form, starts, beats, seed, bps: rate, length: beats / rate, at: (i) => starts[i] / rate };
}
const FORM = [['intro', 32], ['verse', 48], ['chorus', 32], ['verse', 48], ['chorus', 32], ['bridge', 32], ['solo', 32], ['chorus', 48]];
const OTHER = [['verse', 24], ['bridge', 40], ['verse', 40], ['solo', 48], ['intro', 24], ['solo', 40], ['chorus', 56], ['verse', 32]];
const [SONG, WRONG] = [song(FORM), song(OTHER, { seed: 9 })];

/** A browser's storage; `most` the characters it takes. */
function storage(most = Infinity) {
  const map = new Map();
  const held = () => { let n = 0; for (const [k, v] of map) n += k.length + v.length; return n; };
  return {
    map, held,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem(k, v) { const was = map.get(k); map.delete(k); if (held() + k.length + v.length > most) { if (was !== undefined) map.set(k, was); throw new Error('QuotaExceededError'); } map.set(k, String(v)); },
    removeItem: (k) => map.delete(k),
  };
}
/** The browser's page: its songs and what follows them, over a storage. */
const page = (store) => { const songs = createSongs({ store }); songs.load(); return { songs, known: createKnown({ songs }) }; };

let wall = 1e6;
let songNo = 0;
/** One play of a made-up song: from the second `from` to `to` of it, by a player that says its place `off` seconds late (`tells` false: not at all; `ticks`: in whole seconds, told anew so often, seconds; `length` null: a stream).
 * `lead` is what the page's count of the beats stands at when the song begins; `moves` are `[second, to second]`, `rests` `[second, seconds]`, `away` `[from, to]` in which the page is hidden. Tells what began, `{ x, late, back, key, no }` with `x` the second of the song it began on, and what came on top. */
function play(what, { page: { known }, title = 'Blue Lantern', artist = 'The Quiet Hours', from = 0, to = what.length, off = 0, tells = true, ticks = 0, length = what.length, moves = [], rests = [], away = [], lead = 8, each = null } = {}) {
  const arc = createArc();
  const bands = { left: new Float32Array(BANDS), right: new Float32Array(BANDS) };
  const score = { songs: ++songNo, pos: 0, bps: what.bps, slip: 0, beat: 1, quiet: false, level: 1, heard: mood, fell: { no: 0, on: false, beat: 0 } };
  const track = { headline: title, artist, status: 'playing' };
  const began = [];
  const added = [];
  const drops = [];
  const [goes, stops] = [[...moves], [...rests]];
  let still = 0;
  let last = null;
  let read = null;
  let x = from;
  for (; x < to; ) {
    wall += 1 / FPS;
    if (stops.length && x >= stops[0][0]) still = stops.shift()[1];
    if (still > 0) still -= 1 / FPS; else x += 1 / FPS;
    if (goes.length && x >= goes[0][0]) x = goes.shift()[1];
    if (x >= to) break;
    if (away.some(([a, b]) => x >= a && x < b)) continue;
    const on = still <= 0;
    const beatAt = x * what.bps;
    const beat = Math.floor(beatAt + 1e-9);
    const pos = beatAt + lead;
    score.slip = last === null ? 0 : Math.round(pos - last - (on ? what.bps / FPS : 0));
    const first = last === null || Math.floor(last - lead + 1e-9) !== beat;
    last = pos;
    score.pos = pos;
    score.quiet = !on;
    let i = what.starts.findLastIndex((s) => s <= beat);
    if (i < 0) i = 0;
    const a = SOUNDS[what.form[i][0]];
    const swing = (0.86 + 0.28 * dice(what.seed, Math.floor(beatAt * 2 + 1e-9))) * (1.12 - 0.24 * (beatAt - beat));
    for (let b = 0; b < BANDS; b++) {
      const base = HZ[b] < 160 ? a.bass : HZ[b] < 1600 ? a.mid * 0.5 : a.top;
      bands.left[b] = bands.right[b] = on ? Math.min(1, swing * (base + (HZ[b] > 160 && HZ[b] < 1600 && a.notes.includes(PITCH[b]) ? a.mid * 0.5 : 0))) : 0;
    }
    const events = [];
    if (first && on) { if (a.kick) events.push({ type: 'kick' }); if (a.snare && beat % 2 === 1) events.push({ type: 'snare' }); for (let k = 0; k < a.hat; k++) events.push({ type: 'hat' }); }
    if (ticks && (!read || wall - read.wall >= ticks || Math.abs(x - read.x - (wall - read.wall)) > 1)) read = { x, wall };
    const place = tells ? { at: ticks ? Math.floor(read.x) + (on ? wall - read.wall : 0) : Math.max(0, x - off), length, on, now: wall } : null;
    const p = known.step({ bands, loud: on ? a.loud * swing : 0, events, score, place, track, had: arc.kept, guest: arc.visit });
    if (p.began) began.push({ x: x - (pos - p.at) / what.bps, late: pos - p.at, back: p.back, key: p.key, no: p.no, at: x });
    if (known.drop !== null && drops.at(-1) !== Math.round(beatAt + known.drop)) drops.push(Math.round(beatAt + known.drop));
    const o = arc.step({ parts: p, score, seed: 5, at: place?.at ?? null, length: place?.length ?? null, count: known.count, guest: known.guest });
    if (o.added) added.push({ x, voice: o.added.voice, step: o.added.step });
    each?.({ x, pos, parts: p, arc: o, known, score, beat: beatAt });
  }
  known.save();
  return { began, added, arc, drops, known };
}
/** The changes of `what` after its beginning, told where in it they were found: `[{ x, hit }]`. */
const found = (what, began, from = 0) => what.form.map((_, i) => what.at(i)).filter((x) => x > from + 0.1).map((x) => ({ x, hit: began.find((b) => Math.abs(b.x - x) < 0.6) ?? null }));
const show = (began) => began.map((b) => `${b.x.toFixed(1)}+${b.late.toFixed(1)}${b.back ? '=' : ''}`).join(' ');
/** What a page with no memory hears of the same play. */
const plain = (what, more = {}) => play(what, { ...more, page: page(null), title: 'Unheard' });
const alike = (a, b) => assert.deepEqual(a.map((x) => [x.x.toFixed(1), x.late.toFixed(1), x.back]), b.map((x) => [x.x.toFixed(1), x.late.toFixed(1), x.back]));

ok('at the second play every part after the first change comes on its first beat', () => {
  const p = page(storage());
  const one = play(SONG, { page: p });
  for (const { x, hit } of found(SONG, one.began)) assert.ok(hit && hit.late > 1.5, `first play, ${x}: ${show(one.began)}`);
  const two = play(SONG, { page: p });
  const all = found(SONG, two.began);
  assert.equal(two.began.length, all.length + 1, show(two.began));
  assert.ok(all.every(({ hit }) => hit), show(two.began));
  assert.ok(all.slice(1).every(({ hit }) => hit.late < 0.1), show(two.began));
  assert.ok(all[0].hit.late <= 2.1, `the change that proves it comes ${all[0].hit.late} beats late`);
});

ok('the third play and the fourth are as good as the second, and in another page', () => {
  const store = storage();
  for (let i = 0; i < 4; i++) {
    const { began } = play(SONG, { page: page(store), lead: 8 + i });
    if (i) assert.ok(found(SONG, began).slice(1).every(({ hit }) => hit?.late < 0.1), `play ${i + 1}: ${show(began)}`);
  }
});

ok('a song played again at once is built as it was, and sooner', () => {
  const p = page(storage());
  const when = (r) => r.added.filter((a) => !a.step).map((a) => a.x);
  const one = when(play(SONG, { page: p }));
  for (let i = 0; i < 2; i++) {
    const again = when(play(SONG, { page: p }));
    assert.equal(again.length, one.length);
    assert.ok(again.every((x, k) => x < one[k] + 0.05), `${again} against ${one}`);
  }
});

ok('a part heard before is told as one, also when it is remembered', () => {
  const p = page(storage());
  play(SONG, { page: p });
  const { began } = play(SONG, { page: p });
  const at = (i) => began.find((b) => Math.abs(b.x - SONG.at(i)) < 0.6);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((i) => at(i).back), [false, false, true, true, false, false, true], show(began));
  assert.equal(at(3).key, at(1).key);
  assert.equal(at(7).key, at(2).key);
});

ok('what comes with a remembered part is what it brings', () => {
  const p = page(storage());
  play(SONG, { page: p });
  const rises = [];
  play(SONG, { page: p, each: ({ parts, x }) => { if (parts.began) rises.push([x, { ...parts.rise }]); } });
  const chorus = rises.find(([x]) => Math.abs(x - SONG.at(2)) < 0.2);
  assert.ok(chorus && chorus[1].hats > 0.5 && chorus[1].bass > 0.2, JSON.stringify(rises.map(([x, r]) => [x.toFixed(1), r])));
});

ok('another song under the same title is heard as at a first play', () => {
  const p = page(storage());
  play(SONG, { page: p });
  const { began } = play(WRONG, { page: p, length: SONG.length });
  alike(began, plain(WRONG, { length: SONG.length }).began);
});

ok('a player that stands still under another music believes nothing', () => {
  const p = page(storage());
  play(SONG, { page: p });
  const x = play(WRONG, { page: p, length: SONG.length, to: 90, each: ({ known }) => assert.notEqual(known.tell().state, 'led') });
  assert.ok(x.began.length);
});

ok('a version two in a hundred faster is heard as at a first play, by its own length and by the other one', () => {
  const quick = song(FORM, { speed: 1.02 });
  for (const length of [quick.length, SONG.length]) {
    const p = page(storage());
    play(SONG, { page: p });
    const { began } = play(quick, { page: p, length });
    alike(began, plain(quick, { length }).began);
  }
});

ok('a song that goes on otherwise is left at its first miss, and what was heard then is what is remembered', () => {
  const store = storage();
  play(SONG, { page: page(store) });
  const live = song([...FORM.slice(0, 4), ['bridge', 24], ['chorus', 40], ['verse', 32], ['solo', 48]], { seed: 1 });
  const heard = play(live, { page: page(store), length: SONG.length });
  const wrong = heard.began.filter((b) => !live.form.some((_, i) => Math.abs(live.at(i) - b.x) < 0.6));
  assert.ok(wrong.length <= 1, `one miss is all there may be: ${show(heard.began)}`);
  assert.ok(found(live, heard.began).slice(-2).every(({ hit }) => hit), show(heard.began));
  const again = play(live, { page: page(store), length: SONG.length });
  assert.ok(found(live, again.began).slice(1).every(({ hit }) => hit?.late < 0.1), show(again.began));
});

ok('a player whose place is late or early by up to a second changes nothing', () => {
  for (const off of [-0.9, -0.4, 0.25, 0.7, 1]) {
    const p = page(storage());
    play(SONG, { page: p });
    const { began } = play(SONG, { page: p, off });
    assert.ok(found(SONG, began).slice(1).every(({ hit }) => hit?.late < 0.1), `${off} s: ${show(began)}`);
  }
});

ok('a player that tells whole seconds, and tells them again and again, changes nothing', () => {
  for (const ticks of [0.7, 1.13, 1.9]) {
    const p = page(storage());
    play(SONG, { page: p, ticks });
    const { began, known } = play(SONG, { page: p, ticks });
    assert.equal(known.tell().state, 'led', `${ticks} s: ${show(began)}`);
    assert.ok(found(SONG, began).slice(1).every(({ hit }) => hit?.late < 0.1), `${ticks} s: ${show(began)}`);
  }
});

ok('after a jump the count is right at once, and what comes next is on its first beat', () => {
  const p = page(storage());
  const one = play(SONG, { page: p });
  const there = (x) => one.added.filter((a) => a.x < x && !a.step).length;
  const [from, to] = [SONG.at(2) + 4, SONG.at(5) + 5.3];
  let count = null;
  const two = play(SONG, { page: p, moves: [[from, to]], each: ({ x, arc }) => { if (x >= to && x < to + 0.1) count = arc.kept; } });
  assert.equal(count, there(to), 'the count after the jump');
  assert.ok(!two.began.some((b) => b.at > to && b.at < SONG.at(6) - 0.1), `the jump is no part: ${show(two.began)}`);
  assert.ok(found(SONG, two.began, to).every(({ hit }) => hit?.late < 0.1), show(two.began));
});

ok('a page opened in the middle has the count of that place at once, and is on the beat after the first change it hears', () => {
  const p = page(storage());
  const one = play(SONG, { page: p });
  const from = SONG.at(3) + 6.4;
  let count = null;
  const { began } = play(SONG, { page: p, from, each: ({ parts, arc }) => { if (parts.no && count === null) count = arc.kept; } });
  assert.equal(count, one.added.filter((a) => a.x < from && !a.step).length);
  assert.ok(found(SONG, began, from).slice(1).every(({ hit }) => hit?.late < 0.1), show(began));
});

ok('the guest of a song heard before comes with the same parts, and is there at once on a page opened while it was', () => {
  const p = page(storage());
  const visits = (more = {}) => { const list = []; let on = false; play(SONG, { page: p, ...more, each: ({ x, arc }) => { if (arc.visit !== on) { on = arc.visit; if (on) list.push([x, Infinity]); else list.at(-1)[1] = x; } } }); return list; };
  const one = visits();
  const two = visits();
  assert.ok(one.length >= 1, 'it never comes');
  assert.equal(two.length, one.length);
  // (a part is known sooner now, two bars at the most)
  one.forEach(([a, b], i) => assert.ok(a - two[i][0] >= -0.1 && a - two[i][0] < 4.2 && (b === two[i][1] || Math.abs(b - two[i][1]) < 4.2), `first ${one}, then ${two}`));
  const [a, b] = two[0];
  const from = a + 6;
  assert.ok(from < b - 4);
  const [first] = visits({ from });
  assert.ok(first[0] < from + 8, `opened at ${from.toFixed(1)}, it comes at ${first[0].toFixed(1)}`);
  const out = SONG.at(1) + 3;
  assert.ok(two.every(([c, d]) => out < c || out > d));
  assert.ok((visits({ from: out })[0]?.[0] ?? Infinity) > out + 8, 'it is there where it was not');
});

ok('a pause changes nothing', () => {
  const p = page(storage());
  play(SONG, { page: p });
  const { began } = play(SONG, { page: p, rests: [[SONG.at(2) + 5, 12], [SONG.at(5) + 3, 1.2]] });
  assert.ok(found(SONG, began).slice(1).every(({ hit }) => hit?.late < 0.1), show(began));
  assert.equal(began.length, SONG.form.length, show(began));
});

ok('a page that was hidden for a while goes on where the song is', () => {
  const p = page(storage());
  play(SONG, { page: p });
  for (const away of [[[SONG.at(2) - 2, SONG.at(2) + 6]], [[SONG.at(4) + 2, SONG.at(4) + 5]], [[SONG.at(3) - 1.2, SONG.at(3) + 0.4]]]) {
    const { began, known } = play(SONG, { page: p, away });
    assert.notEqual(known.tell().state, 'off', show(began));
    assert.ok(found(SONG, began).filter(({ x }) => x > away[0][1] + 6).every(({ hit }) => hit?.late < 0.1), show(began));
  }
});

ok('what was never proved is not added to what is known', () => {
  const store = storage();
  const slow = song([['intro', 32], ['verse', 96], ['chorus', 48]]);
  play(slow, { page: page(store), to: 40 });
  const kept = new Map(store.map);
  // (its place is found, and it is left before a change could be heard)
  const { known } = play(slow, { page: page(store), from: 17, to: 63 });
  assert.equal(known.tell().state, 'near');
  assert.deepEqual([...store.map], [...kept]);
});

ok('a stream with no length, and a player that does not tell its place, are neither kept nor remembered', () => {
  for (const how of [{ length: null }, { tells: false }]) {
    const store = storage();
    const p = page(store);
    const one = play(SONG, { page: p, ...how });
    alike(play(SONG, { page: p, ...how }).began, one.began);
    assert.equal(store.map.size, 0, [...store.map.keys()].join(' '));
  }
});

ok('no title and no artist is in the storage, only numbers', () => {
  const store = storage();
  play(SONG, { page: page(store) });
  assert.ok(store.map.size > 0);
  const all = [...store.map].flat().join('\n').toLowerCase();
  for (const word of ['blue', 'lantern', 'quiet', 'hours']) assert.ok(!all.includes(word), word);
  for (const [key] of store.map) assert.ok(/^vg-song(s-v1|-[0-9a-z]{1,8})$/.test(key), key);
});

ok('a song half heard is added to, and a short listen takes nothing away', () => {
  const store = storage();
  play(SONG, { page: page(store), to: SONG.at(4) + 4 });
  const two = play(SONG, { page: page(store) });
  const half = found(SONG, two.began).slice(1).filter(({ x }) => x < SONG.at(4) - 9);
  assert.ok(half.length && half.every(({ hit }) => hit?.late < 0.1), show(two.began));
  assert.ok(found(SONG, two.began).slice(-2).every(({ hit }) => hit?.late > 1), `not heard before: ${show(two.began)}`);
  play(SONG, { page: page(store), to: 25 });
  play(WRONG, { page: page(store), to: 25, length: SONG.length });
  play(SONG, { page: page(store), from: SONG.at(6) + 4 });
  const last = play(SONG, { page: page(store) });
  assert.ok(found(SONG, last.began).slice(1).every(({ hit }) => hit?.late < 0.1), show(last.began));
  assert.deepEqual(found(SONG, last.began).map(({ hit }) => hit.back), [false, false, true, true, false, false, true]);
});

ok('a storage that is full, blocked or broken costs the memory alone', () => {
  const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); }, removeItem() { throw new Error('SecurityError'); } };
  for (const store of [storage(0), blocked, null]) {
    const p = page(store);
    play(SONG, { page: p });
    // (the page itself still knows it)
    if (store) assert.ok(found(SONG, play(SONG, { page: p }).began).slice(1).every(({ hit }) => hit?.late < 0.1));
    alike(play(SONG, { page: page(store) }).began, plain(SONG).began);
  }
  const store = storage();
  play(SONG, { page: page(store) });
  const kept = new Map(store.map);
  for (const bad of ['', '{', 'null', '[]', '{"v":1}', '{"v":1,"len":"x","parts":7}', '{"v":9}', '"x"', '{"v":1,"len":136,"parts":[[null,1]],"line":"***","cover":[1]}']) {
    for (const [k, v] of kept) store.map.set(k, k.startsWith('vg-song-') ? bad : v);
    alike(play(SONG, { page: page(store), to: 100 }).began, plain(SONG, { to: 100 }).began);
    for (const [k, v] of kept) store.map.set(k, k.startsWith('vg-song-') ? v : bad);
    play(SONG, { page: page(store), to: 60 });
  }
  play(SONG, { page: page(store) });
  assert.ok(found(SONG, play(SONG, { page: page(store) }).began).slice(1).every(({ hit }) => hit?.late < 0.1), 'and it is written anew');
});

ok('a full storage gives up the songs not heard for longest', () => {
  const small = storage();
  play(SONG, { page: page(small) });
  const store = storage(small.held() * 3.4);
  for (const title of ['One', 'Two', 'Three', 'Four', 'Five']) play(SONG, { page: page(store), title });
  const knows = (title) => { const first = play(SONG, { page: page({ ...store, setItem() {}, removeItem() {} }), title, to: 60 }).known.tell(); return first.state === 'led'; };
  assert.ok(knows('Five') && knows('Four'), 'the last two');
  assert.ok(!knows('One') && !knows('Two'), 'the first two');
});

ok('there is an end to how many songs are kept', () => {
  const store = storage();
  const songs = createSongs({ store });
  const track = (i) => ({ title: `T${i}`, artist: 'A', length: 200 });
  for (let i = 0; i < SONGS.most + 5; i++) songs.put(track(i), { len: 200, cover: [[0, 200]], parts: [], drops: [], line: new Uint8Array(2000) });
  assert.equal(songs.size(), SONGS.most);
  assert.equal([...store.map.keys()].filter((k) => k.startsWith('vg-song-')).length, SONGS.most);
  assert.equal(createSongs({ store }).get(track(0)), null);
  assert.ok(createSongs({ store }).get(track(SONGS.most + 4)));
});

ok('two pages at once keep both songs, and of one song the one that heard more', () => {
  const store = storage();
  const [a, b] = [page(store), page(store)];
  play(SONG, { page: a, title: 'One' });
  play(WRONG, { page: b, title: 'Two' });
  for (const [what, title] of [[SONG, 'One'], [WRONG, 'Two']]) assert.ok(found(what, play(what, { page: page(store), title }).began).slice(1).every(({ hit }) => hit?.late < 0.1), title);
  const [c, d] = [page(store), page(store)];
  const end = [];
  play(SONG, { page: c, title: 'Both', each: ({ x }) => { if (x > 60 && !end.length) end.push(1); } });
  play(SONG, { page: d, title: 'Both', to: 40 });
  assert.ok(found(SONG, play(SONG, { page: page(store), title: 'Both' }).began).slice(1).every(({ hit }) => hit?.late < 0.1));
});

ok('who clears the memory of the shows clears the songs too', () => {
  const store = storage();
  store.setItem(MEMORY, '{}');
  play(SONG, { page: page(store) });
  assert.ok(createSongs({ store }).size() > 0);
  store.removeItem(MEMORY);
  const songs = createSongs({ store });
  songs.load(MEMORY);
  assert.equal(store.map.size, 0, [...store.map.keys()].join(' '));
});

ok('a drop heard before is told before it falls, and falls on its own beat', () => {
  const score = createScore();
  const frame = (t, more = {}) => ({ dt: 1 / 60, director: { time: t, bpm: 120, beat: t * 2, beatIn: 0.5 - (t % 0.5), section: 'groove', pending: null }, vj: { part: 'groove', tension: 0, level: 1 }, rhythm: null, events: Math.floor(t * 2) !== Math.floor((t - 1 / 60) * 2) ? [{ type: 'kick', amp: 1 }] : [], live: { raw: { loud: 0.5 } }, u: { time: t, light: 1, loud: 0.5 }, cues: null, ...more });
  let fell = null;
  let told = false;
  for (let i = 1; i < 60 * 30; i++) {
    score.step(frame(i / 60));
    if (score.pos > 30 && !told) { told = true; score.tellDrop(32.2 - score.pos); }
    if (fell === null && score.fell.on) fell = score.pos - score.fell.beat;
    if (score.pos > 60) break;
  }
  assert.equal(fell, 32);
  assert.ok(!score.fell.on, 'one that nothing else calls a drop is over soon');
  const other = createScore();
  for (let i = 1; i < 60 * 30; i++) other.step(frame(i / 60));
  assert.equal(other.fell.no, 0);
});

ok("a song's drop is remembered where the music leapt, not where it was told", () => {
  const p = page(storage());
  const at = SONG.starts[2];
  const fall = ({ score, beat }) => { const f = score.fell; if (beat >= at + 5 && beat < at + 40) { if (!f.on) { f.no = 1; f.on = true; } f.beat = beat - at - 5; } else f.on = false; };
  play(SONG, { page: p, each: fall });
  const { drops } = play(SONG, { page: p, each: fall });
  assert.deepEqual(drops, [at]);
});

ok('a jump just before a remembered drop leaves no drop that is near', () => {
  const p = page(storage());
  const at = SONG.starts[2];
  const fall = ({ score, beat }) => { const f = score.fell; if (beat >= at + 5 && beat < at + 40) { if (!f.on) { f.no = 1; f.on = true; } f.beat = beat - at - 5; } else f.on = false; };
  play(SONG, { page: p, each: fall });
  // (the drop is remembered at the part's beginning; half a bar before it the player goes on far off. It jumped there a
  // moment ago as well, so that too little was heard since to be written down again)
  const [from, to] = [(at - 2) / SONG.bps, SONG.at(5) + 5.3];
  let [near, left] = [null, null];
  play(SONG, { page: p, moves: [[SONG.at(1) + 8, from - 9], [from, to]], to: to + 1, each: ({ x, known }) => { if (x < from - 0.1) near = known.drop ?? near; if (x >= to && x < to + 0.5 && known.drop !== null) left = known.drop; } });
  assert.ok(near !== null, 'no drop was near before the jump');
  assert.equal(left, null, `a drop in ${left} beats, far from where it was`);
});

ok('a page with no memory hears and builds as ever', () => {
  const ear = createParts();
  const heard = [];
  const { began } = play(SONG, { page: page(null), tells: false, each: () => {} });
  const p = { known: { step: (f) => ear.step(f), save() {}, tell: () => ({}), drop: null, count: null } };
  heard.push(...play(SONG, { page: p, tells: false }).began);
  alike(began, heard);
});

ok("the player's place says whether it goes on, and nothing at another speed", () => {
  const host = (more = {}) => ({ now_ms: 5000, track: { headline: 'x', status: 'playing', length_us: 200e6, progress: { position_us: 10e6, rate_milli: 1000, read_at_ms: 5000 }, ...more } });
  const a = songPlace(host(), 1000);
  assert.equal(a.at, 10);
  assert.equal(a.length, 200);
  assert.equal(a.on, true);
  assert.equal(a.now, 1);
  assert.equal(songPlace(host({ status: 'paused' }), 1000).on, false);
  // (by the daemon's clock where the page knows it: the track may have been on the page for a while before the scene saw it)
  assert.equal(songPlace(host(), 1000, 6200).at, 11.2);
  assert.equal(songPlace(host({ progress: { position_us: 10e6, rate_milli: 1500, read_at_ms: 5000 } }), 1000).even, false);
});

console.log(`voidgarden-parts: ${n} cases`);
