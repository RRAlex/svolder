/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// When the light that stands in a place, drawn or open (themes/voidgarden/proto/lights-live.js), comes in a page that plays music: whole songs through the page's own feed,
// camera and song seam (fixtures/light-songs.mjs).
//   node voidgarden-lights-live.mjs [songs <folder> [from] [step]]    (`songs`: what happens in the songs written down there, `NNN.jsonl`, by their numbers)
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { framesFrom, framesOf, playLights } from './fixtures/light-songs.mjs';
import { part, songNamed, songOf } from './fixtures/rhythm-songs.mjs';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { LIGHTS, createPick } = await import(`${VG}proto/lights-pick.js`);
const { createGait } = await import(`${VG}flight-gait.js`);
const { createStand } = await import(`${VG}proto/lights-live.js`);
const { PASSES, createDropRoom } = await import(`${VG}vj/drop-room.js`);
const { createV } = await import(`${VG}vj/state.js`);
const { COME, shownOf } = await import(`${VG}proto/lights-forms.js`);

/** The numbers of the songs in a folder, one line a light and one a drop. */
if (process.argv[2] === 'songs') {
  const [, , , folder, from = 0, step = 1] = process.argv;
  const files = readdirSync(folder).filter((f) => f.endsWith('.jsonl')).sort();
  const total = {};
  for (let k = Number(from); k < files.length; k += Number(step)) {
    const id = files[k].slice(0, -6);
    const out = playLights(framesFrom(readFileSync(`${folder}/${files[k]}`, 'utf8').trim().split('\n').filter((l) => l.includes('"phase"'))), { title: `song ${id}` });
    const s = (v) => v.toFixed(0);
    console.log(`song ${id}: ${s(out.seconds)} s, ${out.drops.length} drops, ${out.lights.length} lights`);
    for (const d of out.drops) { const why = d.light ? 'a light' : d.beats < LIGHTS.after + LIGHTS.short ? 'a short drop' : d.why; total[why] = (total[why] ?? 0) + 1; console.log(`   drop ${d.no} at ${s(d.at)} s, ${s(d.beats)} beats, ${d.place ?? d.kind}: ${why}`); }
    for (const l of out.lights) console.log(`   LIGHT ${l.rank} in a ${l.part} at ${s(l.at)} s for ${(l.to - l.at).toFixed(1)} s (${s(l.ran)} beats): ${l.idea} ${l.light} in ${l.place ?? l.kind} ${l.form ?? ''}, ${l.move}; went: ${l.ended}; beside it: ${[...l.beside].join(', ') || 'nothing'}`);
  }
  console.log(Object.entries(total).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', '));
  process.exit(0);
}

const { ok } = cases(process.argv[2]);

const FOUR = 'x...x...x...x...';
const BACK = '....x.......x...';
const OFFS = '..x...x...x...x.';
const ROLL = 'x.x.x.x.x.x.x.x.';
const hit = { kick: 'x..x..x.x..x..x.', snare: '....x..x....x..x', hat: ROLL };
const quiet = (bars) => part('break', bars, 0.05, { hat: OFFS, deep: 5 });
const build = (bars) => part('build', bars, 0.08, { to: 0.16, snare: ROLL, hat: ROLL });
const drop = (bars, amp = 0.5) => part('drop', bars, amp, { ...hit, deep: 26 });
/** A song with three long drops, one with drops that follow each other soon, one without any. */
const LONG = framesOf(songOf({ bpm: 140, parts: [part('verse', 12, 0.3, hit), quiet(4), build(8), drop(16), quiet(8), build(4), drop(16), quiet(8), build(4), drop(16), quiet(4)] }, 'long'));
const SOON = framesOf(songOf({ bpm: 144, parts: [part('verse', 12, 0.3, hit), quiet(4), build(8), drop(5), build(2), drop(12), quiet(4), build(4), drop(12)] }, 'soon'));
const FLAT = framesOf(songOf({ bpm: 122, parts: [part('intro', 8, 0.08, { kick: FOUR }), part('verse', 40, 0.15, hit), part('verse', 40, 0.17, hit)] }, 'flat'));
const HOUSE = framesOf(songNamed('house'));
const FLAT_AT = 3;
/** One place for every scene of a song, or the open worlds as they come. */
const LOOKS = ['library', null, 'cave', 'arches', null, 'instrument', 'machine'];
/** The whole of many songs, one after the other on one page: every state is seen by `each`. */
const run = (count, each = null) => {
  const stands = createPick();
  const all = [];
  for (let i = 0; i < count; i++) {
    const frames = [LONG, HOUSE, SOON, FLAT][i % 4];
    all.push(playLights(frames, { title: `made up ${i}`, look: LOOKS[i % LOOKS.length], places: [], stands, each: each && ((state) => each(state, i)) }));
  }
  return all;
};

const seen = { led: 0, on: 0, other: [], hidden: [], moved: [], early: [], jumps: [], changed: [], rushed: new Set(), rolled: [] };
let was = { up: 0, seed: null, form: 0, leads: false, plays: false, song: -1 };
let hides = 0;
const songs = run(42, ({ up, V, got, score, stands, room, on, t, cam, rig }, i) => {
  if (was.song !== i) was = { up: 0, seed: null, form: 0, leads: false, plays: false, song: i };
  const tag = `song ${i} at ${t.toFixed(2)}`;
  const scene = got.director.seed !== was.seed;
  if (stands.holds && !stands.leads && V.rushLeft > 2) seen.rushed.add(`${i} ${score.fell.no}`);
  if (stands.plays) {
    seen.on++;
    if (score.fell.on && score.fell.beat < LIGHTS.after - 0.25 && on?.said.ended === null) seen.early.push(`${tag}: beat ${score.fell.beat.toFixed(2)}`);
    if (was.plays && !scene && score.form !== was.form) seen.moved.push(tag);
    // what hides the scene or changes it, and the light is not on its way out
    hides = on?.said.ended === null && (V.warp.kind || V.journey.kind || PASSES[V.moment.kind] === 'hides' || PASSES[V.hit.kind] === 'hides') ? hides + 1 : 0;
    if (hides > 1) seen.hidden.push(`${tag}: ${V.warp.kind || V.journey.kind || V.moment.kind || V.hit.kind}`);
  } else hides = 0;
  if (stands.leads) {
    seen.led++;
    if (Math.abs(cam.roll - rig.slow().roll) > 0.7) seen.rolled.push(tag);
    if (rig.slow().began) seen.rolled.push(`${tag}: a slow roll begins`);
    if (V.moment.kind || V.hit.kind || V.warp.kind || V.journey.kind || V.drift.on || V.rushLeft > 0 || V.turn || got.rhythm.on) seen.other.push(tag);
    if (was.leads && scene) seen.changed.push(tag);
    // (one that is cut short has given it back)
    if (on?.said.ended === null && room.lent !== 'lights') seen.other.push(`${tag}: not its own`);
  }
  // half a beat is the shortest a thing goes in, but on the drop's own hit it goes dark, and a cut takes the picture with it
  if (!scene && Math.abs(up - was.up) > 0.36 && !(up < was.up && score.fell.on && score.fell.beat < 0.3)) seen.jumps.push(`${tag}: ${was.up.toFixed(2)} to ${up.toFixed(2)}`);
  Object.assign(was, { up, seed: got.director.seed, form: score.form, leads: stands.leads, plays: stands.plays });
});
const lights = songs.flatMap((song, i) => song.lights.map((l) => ({ ...l, song: i })));
const led = lights.filter((l) => l.rank === 'leads');
const drops = songs.flatMap((song, i) => song.drops.map((d) => ({ ...d, song: i })));
if (process.argv.includes('why')) drops.forEach((d) => console.log(d.song, d.place ?? d.kind, d.no, d.at.toFixed(0), d.beats.toFixed(0), d.light ? 'LIGHT' : JSON.stringify(Object.fromEntries(Object.entries(d.whys).map(([a, v]) => [a, Number(v.toFixed(1))])))));
const say = (l) => `song ${l.song} at ${l.at.toFixed(1)}: ${l.idea} ${l.light} in ${l.place ?? l.kind} ${l.form}, ${l.rank} in a ${l.part}, ${l.ran.toFixed(1)} beats, ${l.ended}`;

ok('a light comes on a bar\'s one: in a drop after its clear beats, in a groove on the second bar of a phrase', () => {
  const off = (v, of) => { const m = ((v % of) + of) % of; return Math.min(m, of - m); };
  for (const part of ['drop', 'build', 'groove']) assert.ok(lights.filter((l) => l.part === part).length >= 6, `${lights.filter((l) => l.part === part).length} in a ${part}`);
  for (const l of lights) assert.ok(off(l.from, LIGHTS.bar) < 0.3 && (l.part !== 'drop' || l.from >= LIGHTS.after - 0.25) && (l.part !== 'groove' || l.bar % 4 === 1), `${say(l)} from ${l.from.toFixed(2)} bar ${l.bar}`);
  assert.deepEqual(seen.early, []);
});

ok('every song with a beat has it, most drops do, and at most every second drop is led', () => {
  songs.forEach((song, i) => {
    assert.ok(song.lights.length >= (i % 4 === FLAT_AT ? 2 : 3), `song ${i}: ${song.lights.length}`);
    const by = song.lights.filter((l) => l.rank === 'leads').map((l) => l.drop);
    by.forEach((no, k) => { if (k) assert.ok(no - by[k - 1] >= LIGHTS.leads, `song ${i}: ${by}`); });
  });
  const long = drops.filter((d) => d.beats >= LIGHTS.after + LIGHTS.short + 4);
  const lit = long.filter((d) => d.light).length;
  assert.ok(lit >= long.length * 0.8, `${lit} of ${long.length} drops`);
  assert.ok(led.length >= 8, `${led.length} led`);
});

ok('nothing else leads while one leads, and the scene and its form stay', () => {
  const gone = led.filter((l) => seen.rushed.has(`${l.song} ${l.drop}`)).length;
  console.log('   ', gone, 'of', seen.rushed.size, 'rushes that carried into a drop kept free ended for its light');
  assert.ok(gone >= 3);
  assert.deepEqual(seen.rolled.slice(0, 5), [], 'the camera does not turn over, and no slow roll begins');
  assert.ok(seen.led > 1000, String(seen.led));
  assert.deepEqual(seen.other.slice(0, 5), []);
  assert.deepEqual(seen.changed, []);
  assert.deepEqual(seen.moved, []);
});

ok('one that goes with the rest gives way to what hides the scene', () => {
  assert.ok(seen.on > seen.led * 2);
  assert.deepEqual(seen.hidden.slice(0, 5), []);
  const gave = lights.filter((l) => l.rank === 'with' && /pass|change|show/.test(l.ended ?? '')).length;
  assert.ok(gave >= 3, `${gave} gave way`);
});

ok('it comes and goes without a jump, and what is played out goes within its own beats', () => {
  assert.deepEqual(seen.jumps, []);
  const played = lights.filter((l) => l.ended === 'done');
  assert.ok(played.length >= 5, `${played.length} played out`);
  for (const l of played) assert.ok(Math.abs(l.ran - LIGHTS.beats - 1) < 0.3 || Math.abs(l.ran - LIGHTS.least - 1) < 0.3, say(l));
  for (const beats of [LIGHTS.least, LIGHTS.beats, Infinity]) {
    for (const far of [0, 0.5, 1]) {
      for (const piece of [0, 1]) {
        const at = (b, cut = 0) => shownOf({ b, beats, cut }, far, piece, COME.over);
        assert.ok(at(0) < 0.01 && (beats === Infinity || at(beats) < 0.01), `${far} ${piece}: ${at(0)} ${at(beats)}`);
        assert.ok(Math.abs(at(4) - 1) < 0.01 && at(8, 1) < 0.01);
        for (let b = 0; b < Math.min(beats, 40); b += 0.01) assert.ok(at(b) < 1.12 && at(b) >= 0 && Math.abs(at(b + 0.01) - at(b)) < 0.05, `${far} ${piece} at ${b}`);
      }
    }
  }
});

ok('no form twice running where the place has another, no look again among the last ones of the open worlds', () => {
  const looks = lights.map((l) => `${l.place ?? l.kind} ${l.form} ${l.idea} ${l.light} ${l.move}`);
  const kinds = { list: 0, twice: [] };
  lights.forEach((l, i) => {
    if (l.place) return;
    kinds.list++;
    const before = lights[i - 1];
    if (before && !before.place && before.kind === l.kind && before.idea === l.idea && before.light === l.light) kinds.twice.push(say(l));
    assert.ok(!looks.slice(Math.max(0, i - LIGHTS.looks), i).includes(looks[i]), say(l));
  });
  assert.ok(kinds.list >= 20, String(kinds.list));
  assert.deepEqual(kinds.twice, []);
});

ok('the chooser is asked once a beat and says why not', () => {
  const stands = createPick();
  const { ask, plan } = stands;
  const at = [];
  let visit = 0;
  stands.plan = (q) => { visit++; return plan(q); };
  stands.ask = (q) => { at.push(`${visit} ${q.place} ${q.drop} ${q.part} ${q.into}`); return ask(q); };
  const some = playLights(LONG, { title: 'made up 0', look: 'library', stands });
  // (another part of the song, another form and another visit are other questions, also within a beat)
  at.forEach((b, i) => { if (i) assert.notEqual(b, at[i - 1]); });
  assert.ok(at.length > 0);
  for (const d of some.drops) assert.ok(d.light || d.why, `drop ${d.no}`);
});

// one song whose first long light is met by what cuts it short
let FIRST = 0;
const again = (more) => playLights(more.frames ?? LONG, { title: `made up ${FIRST}`, look: 'library', ...more });
let base = again({});
const longLed = () => base.lights.find((l) => l.rank === 'leads' && l.ran > 15 && l.at > 40);
while (!longLed() && FIRST < 20) { FIRST++; base = again({}); }
const L = longLed();
const beatS = 60 / 140;
/** After the second `t` nothing of the light is left once `within` beats have gone, and nobody still holds the drop for it. */
const gone = (more, t, within, how) => {
  let left = null;
  let held = null;
  let free = false; // (once it is let go, another light may ask for the drop of the next song)
  const out = again({ ...more, each({ t: now, up, stands, room, on }) {
    const holds = stands.leads || stands.holds || room.lent;
    if (now > t && !holds) free = true;
    if (now > t + within * beatS && now < t + 6) { if (up > 0.001 && !(on && on.at > t + 0.5)) left ??= now; if (holds && !free) held ??= now; }
  } });
  assert.equal(left, null, `there ${(left - t).toFixed(2)} s after`);
  assert.equal(held, null, `held ${(held - t).toFixed(2)} s after`);
  const l = out.lights.find((x) => Math.abs(x.at - L.at) < 0.2);
  assert.ok(l, 'it had begun');
  if (how) assert.match(l.ended, how);
  return out;
};
const MID = L.at + 9 * beatS;
const cutTo = (frames, at, to) => [...frames.filter(([ms]) => ms < at * 1000), ...frames.filter(([ms]) => ms >= to * 1000).map(([ms, text]) => { const f = JSON.parse(text); const t = ms - (to - at) * 1000; return [t, JSON.stringify({ ...f, t })]; })];

/** A stand on a drop of its own, `play(beats, more)` steps it; `more` is written over the song's numbers. */
function alone(fell = {}, able = { bars: ['row'], frames: [], panels: [] }) {
  const drawn = { rests: 0, play: null };
  const lights = { objects: [], light: null, show: { turn() {} }, update(ctx, frame, s, play) { drawn.play = { ...play }; }, rest() { drawn.play = null; drawn.rests++; }, warm() {}, dispose() {} };
  const pick = createPick();
  const stand = createStand({ pick, place: 'library', seed: 1, sets: [{ form: 'hall', able, lights, after() {} }] });
  const score = { run: 1, songs: 1, pos: 0, slip: 0, bps: 2, bar: 0, beat: 1, part: 'drop', build: 0, level: 1, quiet: false, stays: false, kicks: [], snares: [], hats: [], strength: () => 1, drop: { sure: true, no: 1, on: true }, stay(on) { score.stays = on; }, mood: { loud: 1, dense: 1, tempo: 1, bass: 1, bright: 1, tune: 0, hum: 0, minor: 0 }, fell: { no: 1, on: true, beat: 0, ...fell } };
  const vj = { ...createV(), room: createDropRoom(), sceneMost: 20 };
  const ctx = { score, stands: pick, live: false };
  return {
    drawn, pick, stand, score, room: vj.room, vj,
    play(beats, more = {}) {
      for (let i = 0; i < Math.round(beats * 30); i++) {
        score.pos += 1 / 30;
        score.fell.beat += 1 / 30;
        score.bar = Math.floor(score.pos / 4 + 0.05) % 8;
        score.build = score.part === 'build' ? Math.min(1, score.build + 1 / 480) : 0;
        const { fell, ...rest } = more;
        Object.assign(score.fell, fell);
        Object.assign(score, rest);
        vj.room.hear(score);
        stand.update(ctx, { dt: 1 / 60, vj, cues: {}, director: { beat: score.pos, worldSeed: () => 3 } }, { form: 0 });
        if (more.fell?.beat !== undefined) delete more.fell.beat;
      }
      return drawn.play;
    },
  };
}

const { sceneOf } = await import('./fixtures/land-scene.mjs');
const { createProtoWorld } = await import(`${VG}proto/world.js`);
const { createKindWorld } = await import(`${VG}proto/kind-world.js`);
const place = await sceneOf('waves', 8);
place.fly(0.1);

ok('a place that goes lets go of the drop its light holds: a room as well as a land', () => {
  const bare = { objects: [], update() {} };
  const makers = {
    land: (stage) => createProtoWorld({ name: 'try', plan: () => ({}), height: () => 0, build: () => bare }, () => stage),
    room: (stage) => createKindWorld({ name: 'try', room: { a: 5, b: 4, below: 0, holdX: 2 }, path: { wave1: 1, len1: 400, wave2: 1, len2: 100 }, build: () => ({ ...bare, solid: () => false }) }, 'tunnel', { createRoom: () => stage, EXTRA: 0 }),
  };
  for (const [what, make] of Object.entries(makers)) {
    const a = alone();
    a.play(1);
    assert.ok(a.pick.holds, `${what}: the light has the drop`);
    const world = make(a.stand);
    world.build(place.ctx, 1);
    world.dispose(place.ctx);
    assert.ok(!a.pick.holds && !a.pick.leads && a.room.lent === null, `${what}: gone, and the drop is free`);
  }
});

ok('from the hit on the drop is kept free for it, and it has the drop until it goes', () => {
  const a = alone();
  a.play(1);
  assert.ok(a.pick.holds && !a.pick.leads && a.room.lent === 'lights' && a.score.stays);
  assert.equal(a.drawn.play, null, 'not in the clear beats');
  a.play(5);
  assert.ok(a.pick.leads && a.drawn.play.b > 1);
  assert.ok(!a.room.may('sweep') && !a.room.may('crash') && a.room.clear && !a.room.phrase);
  a.play(11);
  assert.ok(a.pick.leads && a.room.beat > 16.5 && !a.room.phrase, 'the scene stays past its phrase');
  a.play(18);
  assert.ok(a.pick.leads);
  a.play(2.5);
  assert.ok(!a.pick.leads && !a.pick.holds && a.room.lent === null && !a.score.stays && a.drawn.play === null);
  assert.ok(a.room.may('sweep'));
  a.play(9.5);
  assert.ok(a.pick.plays && !a.pick.leads && a.stand.said.rank === 'with' && a.room.lent === null && a.score.stays, 'the long drop has one more, beside the rest');
});

ok('a visit asked to stay does not go over to its other form, and does once it may', () => {
  const most = (stays) => { let form = 0; playLights(LONG, { title: 'made up 1', look: 'clouds', each({ score }) { if (stays) score.stay(true); form = Math.max(form, score.form); } }); return form; };
  assert.equal(most(true), 0);
  assert.equal(most(false), 1);
});

ok('what leads already keeps the lead: a light goes beside a turn, a run or a passage, and not beside what hides the scene', () => {
  for (const [what, set, beside] of [
    ['a figure', (v) => { v.turn = 'helix'; }, true], ['the drop\'s own run', (v) => { v.playing = true; }, true], ['a rush', (v) => { v.rushLeft = 9; }, true],
    ['a change', (v) => { v.warp.kind = 'fold'; }, false], ['a hit', (v) => { v.hit.kind = 'sweep'; }, false], ['a moment', (v) => { v.moment.kind = 'spin'; }, false],
  ]) {
    const a = alone();
    set(a.vj);
    a.play(7);
    assert.ok(!a.pick.leads && !a.pick.holds && a.room.lent === null, `${what}: ${a.stand.said.why}`);
    assert.equal(a.pick.plays, beside, `${what}: ${a.stand.said.why}`);
    if (!beside) assert.ok(a.stand.said.why, what);
  }
});

ok('one that goes with the rest is gone half a beat after something hides the scene', () => {
  const a = alone();
  a.vj.turn = 'helix';
  a.play(9);
  assert.ok(a.pick.plays && !a.pick.leads);
  a.vj.hit.kind = 'crash';
  a.play(0.7);
  assert.ok(a.pick.plays && a.drawn.play !== null, 'a pass of light goes over it');
  a.vj.hit.kind = 'white';
  a.play(0.7);
  assert.ok(!a.pick.plays && a.drawn.play === null && a.stand.said.ended === 'a pass over the picture', String(a.stand.said.ended));
});

ok('a build has one that is dark on the drop\'s hit, a groove one that ends with its phrase', () => {
  const a = alone({ on: false, no: 0 });
  Object.assign(a.score, { part: 'build', build: 0.2 });
  a.play(24);
  assert.ok(a.pick.plays && a.stand.said.part === 'build' && a.drawn.play.build > 0.2 && a.room.lent === null, String(a.stand.said.why));
  a.play(0.2, { part: 'drop', fell: { on: true, no: 1, beat: 0 } });
  assert.ok(!a.pick.plays && a.drawn.play === null && a.stand.said.ended === 'the drop', String(a.stand.said.ended));
  const b = alone({ on: false, no: 0 });
  Object.assign(b.score, { part: 'groove' });
  b.play(3.5);
  assert.ok(!b.pick.plays);
  b.play(2);
  assert.ok(b.pick.plays && b.stand.said.part === 'groove');
  b.play(LIGHTS.least);
  assert.ok(!b.pick.plays && b.stand.said.ended === 'done', String(b.stand.said.ended));
  b.play(20);
  assert.ok(b.pick.plays, 'and again after its rest');
  b.play(1.2, { part: 'break' });
  assert.ok(!b.pick.plays && b.stand.said.ended === 'a break', String(b.stand.said.ended));
});

ok('a rush that carried into the drop ends with its clear beats; one that does not is let be', () => {
  const a = alone();
  a.vj.rushLeft = 9;
  a.play(2);
  assert.ok(a.pick.holds && !a.pick.leads);
  a.play(4);
  assert.ok(!a.pick.leads && !a.pick.holds && a.stand.said.rank === 'with', String(a.stand.said.why));
  const gait = createGait();
  const bar = { downbeat: true, beat: 1, heat: 1, drop: false, tension: 0, section: false, barS: 2, busy: false, ends: false, seed: 1, audible: true, restart: false };
  const go = (n, more) => { for (let i = 0; i < n; i++) gait.step(1 / 60, { ...bar, downbeat: false, ...more }); return gait.gait; };
  go(1, { downbeat: true });
  go(10, { drop: true });
  assert.equal(go(1, { drop: true, downbeat: true }), 'rush');
  assert.equal(go(30, { drop: true, ends: true, busy: true }), 'rush', 'not in the middle of a bar');
  assert.equal(go(1, { drop: true, ends: true, busy: true, downbeat: true }), 'cruise');
  for (let i = 0; i < 6; i++) assert.equal(go(1, { drop: true, ends: true, busy: true, downbeat: true }), 'cruise');
});

ok('a drop that is not known to be one is not led', () => {
  const a = alone();
  a.score.drop.sure = false;
  a.play(6);
  assert.ok(a.pick.plays && !a.pick.leads && !a.pick.holds && a.room.lent === null);
});

ok('a second drop takes it back in half a beat, and has its own clear beats', () => {
  const a = alone();
  a.play(12);
  assert.ok(a.pick.leads);
  a.play(0.7, { fell: { no: 2, beat: 0 } });
  assert.equal(a.drawn.play, null);
  assert.equal(a.stand.said.ended, 'another drop');
  assert.ok(!a.pick.leads && a.room.beat < 1 && a.room.clear);
});

ok('a break takes it back, and a scene that goes', () => {
  const a = alone();
  a.play(12);
  a.play(0.7, { fell: { on: false } });
  assert.ok(a.drawn.play === null && !a.pick.leads && !a.score.stays);
  const b = alone();
  b.play(12);
  b.stand.dispose();
  assert.ok(!b.pick.leads && !b.pick.holds && b.room.lent === null && !b.score.stays);
});

ok('a pause and Still take it back', () => {
  gone({ page: (t) => (t > MID ? { sinks: null, host: { track: { headline: `made up ${FIRST}`, artist: 'x', status: 'paused' }, status: 'paused' } } : {}), frames: LONG.map(([ms, text]) => (ms < MID * 1000 ? [ms, text] : [ms, JSON.stringify({ ...JSON.parse(text), l: Buffer.alloc(240).toString('base64'), r: Buffer.alloc(240).toString('base64'), lv: [0, 0, 0, 0], beat: false })])) }, MID, 9, /pause|over/);
});

ok('a seek takes it back, to another part or to the same one again', () => {
  for (const to of [2, L.at + 45, MID - 10, MID + 5]) {
    // the player says where it is every few seconds, and at once where it was sent
    const page = (t) => {
      const read = t >= MID ? MID + Math.floor((t - MID) / 5) * 5 : Math.floor(t / 5) * 5;
      return { host: { track: { headline: `made up ${FIRST}`, artist: 'x', status: 'playing', progress: { position_us: (read >= MID ? read - MID + to : read) * 1e6, rate_milli: 1000, read_at_ms: read * 1000 } } } };
    };
    gone({ frames: cutTo(LONG, MID, to), page }, MID, 0.75, /seek/);
  }
});

ok('a count of the bar that is put right leaves it, a leap of a bar and more takes it back', () => {
  const a = alone();
  a.play(12);
  const { b } = a.drawn.play;
  a.play(1 / 30, { slip: 3 });
  a.play(1, { slip: 0 });
  assert.ok(a.pick.leads && Math.abs(a.drawn.play.b - b - 1) < 0.1);
  a.play(1 / 30, { slip: -6 });
  a.play(0.7, { slip: 0 });
  assert.ok(a.drawn.play === null && a.stand.said.ended === 'a seek');
});

ok('the next song takes it back', () => {
  gone({ title: (t) => (t > MID ? 'the next one' : `made up ${FIRST}`) }, MID, 0.75, /another song|scene/);
});

ok('a scene changed by hand takes it with it', () => {
  for (const key of ['seed', 'scene']) {
    let done = false;
    gone({ press({ t, feed }) { if (!done && t > MID) { done = true; feed.director.explore(key); } } }, MID, 4, /scene|song/);
    assert.ok(done);
  }
});

console.log(`voidgarden-lights-live.mjs: ${n} ok (${lights.length} lights in ${songs.filter((s) => s.lights.length).length} of ${songs.length} songs)`);
