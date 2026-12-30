/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the flight out of the tunnel (themes/voidgarden/vj/way-out.js, tsl/way-out.js, and what the conductor, the camera, the
// cover and the tunnel's end make of it): it keeps to bars and beats, the worlds change places in full view and not under a black, the
// opening only ever grows and is the whole picture on the bar line, a drop throws it open, the camera is outside from the first frame on.
// Run: node voidgarden-way-out.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const { okLater: ok } = cases(process.argv[2]);
const {
  MANNERS, OUT, lengthOf, mannerOf, nearOf, openOf, goneAt, radiusOf, startOut, stepOut, stride,
} = await import(`${WEB}vj/way-out.js`);
const { coverOf, createJourneyCam } = await import(`${WEB}vj/journey.js`);
const { createV } = await import(`${WEB}vj/state.js`);
const { createFeed } = await import(`${WEB}scene-wire.js`);
const { TUNING } = await import(`${WEB}vj/conductor.js`);
const { hostOfWorld } = await import(`${WEB}proto/places.js`);
const { heardOf, songOf } = await import('./fixtures/vj-songs.mjs');

/** A flight from the change on at `bpm`, sixty steps a second, the beats heard `off` seconds from their line: what `see` gets of each step. */
function flight({ bpm = 124, off = () => 0, soft = false, fell = null, seconds = 4 }, see) {
  const J = { out: -1 };
  startOut(J);
  const beat = 60 / bpm;
  let heard = 1;
  for (let i = 1; i < seconds * 60; i++) {
    const t = i / 60;
    const now = t >= heard * beat + off(heard);
    if (now) heard++;
    stepOut(J, 1 / 60, { bpm, beat: now, soft, fell: fell !== null && t >= fell });
    see(J.out, t, now, J);
  }
}

await ok('the_flight_out_takes_whole_bars_with_the_change_on_a_bar_line', async () => {
  for (let bpm = 60; bpm <= 190; bpm++) {
    const bars = lengthOf(bpm) / (240 / bpm);
    assert.ok(Math.abs(bars / 2 - Math.round(bars / 2)) < 1e-9 && bars >= 2, `${bpm}: ${bars} bars, half of them before the change`);
    assert.ok(lengthOf(bpm) > 4.9 && lengthOf(bpm) < 11.5, `${bpm}: ${lengthOf(bpm).toFixed(1)} s`);
    assert.ok(lengthOf(bpm, 1.5) >= lengthOf(bpm), 'Calm takes no less');
  }
  assert.equal(lengthOf(120), 8);
  for (let bpm = 60; bpm <= 190; bpm++) assert.ok(lengthOf(bpm, 1, OUT.least) >= OUT.least && lengthOf(bpm, 1, OUT.least) < 13.5, `the way in at ${bpm}: ${lengthOf(bpm, 1, OUT.least).toFixed(1)} s`);
});

await ok('the_end_comes_nearer_all_the_way_and_each_beat_throws_it', async () => {
  let was = 1.01;
  for (let i = 0; i <= 400; i++) { const now = nearOf(i / 800, 8); assert.ok(now < was, `at ${i}`); was = now; }
  assert.ok(Math.abs(nearOf(0.5, 8) - OUT.near) < 1e-9 && nearOf(0, 8) === 1);
  for (let b = 0; b < 8; b++) assert.ok(stride((b + 0.2) / 8, 8) - stride(b / 8, 8) > 1.5 * (stride((b + 0.99) / 8, 8) - stride((b + 0.79) / 8, 8)), `beat ${b}`);
});

await ok('the_opening_only_grows_and_is_the_whole_picture_on_the_next_bar_line', async () => {
  const reach = 0.77;
  for (const [name, off] of [['on the line', () => 0], ['early', (k) => (k % 2 ? -0.05 : -0.02)], ['late', () => 0.03]]) {
    for (const from of [0.12, 0.3, 0.5]) {
      let was = 0;
      let filled = null;
      flight({ off }, (out, t) => {
        const r = radiusOf(out, from, reach);
        assert.ok(r >= was - 1e-9, `${name}, from ${from}: it goes back at ${t.toFixed(2)} s`);
        was = r;
        if (t < (3.8 * 60) / 124) assert.ok(r < reach * 0.9, `${name}, from ${from}: the wall is still there at ${t.toFixed(2)} s`);
        if (filled === null && r > reach * 1.25) filled = (t * 124) / 60;
      });
      assert.ok(filled > 3.85 && filled < 4.5, `${name}, from ${from}: outside after ${filled?.toFixed(2)} beats`);
      assert.ok(was > reach * 2.5, 'and nothing of the wall is left');
    }
  }
});

await ok('a_drop_throws_it_open_at_once_and_calm_opens_it_evenly', async () => {
  let filled = null;
  let most = 0;
  let was = 0.15;
  let caught = 0;
  let over = null;
  flight({ fell: 0.8 }, (out, t, _, J) => {
    if (J.burst) caught ||= was;
    const now = radiusOf(out, 0.15, 0.77, false, caught);
    if (caught) most = Math.max(most, now / was);
    if (filled === null && now > 0.77 * 1.1) filled = t;
    if (over === null && goneAt(out, false, J.burst)) over = t;
    was = now;
  });
  assert.ok(filled > 0.88 && filled < 1.15, `the drop at 0.8 s, outside at ${filled?.toFixed(2)}`);
  assert.ok(most > 1.08 && most < 1.4, `the wall is seen to burst: ${most.toFixed(2)} times larger from a picture to the next at most`);
  assert.ok(over > 1.2 && over < 1.35 && was > 0.77 * 2.5, `over at ${over?.toFixed(2)}`);
  flight({ fell: 0.8, soft: true }, (out, t, _, J) => assert.ok(!J.burst && Math.abs(out - t * (124 / 60)) < 0.6, 'not at Calm'));
  most = 0;
  was = 0.3;
  flight({ soft: true, seconds: 5 }, (out) => { const r = radiusOf(out, 0.3, 0.77, true); assert.ok(r >= was - 1e-9); most = Math.max(most, r / was); was = r; });
  assert.ok(most < 1.045, `no step of it is a throw (${most.toFixed(3)})`);
  assert.deepEqual(openOf(-1), { grow: 0, last: 0 }, 'before the change there is none');
});

await ok('while_the_world_outside_is_waited_for_it_keeps_its_place_in_the_beat', async () => {
  const J = { out: -1 };
  startOut(J);
  for (let i = 1; i <= 75; i++) stepOut(J, 1 / 60, { bpm: 120, beat: i % 30 === 0, held: true });
  assert.ok(Math.abs(J.out - 0.5) < 0.02, `after two beats and a half ${J.out.toFixed(2)}`);
  for (let i = 76; i <= 90; i++) stepOut(J, 1 / 60, { bpm: 120, beat: i % 30 === 0 });
  assert.ok(Math.abs(J.out - 1) < 0.02, 'the next beat heard is its first');
});

await ok('no_black_covers_the_way_out_once_its_pass_stands_ready_and_a_short_one_does_without_it', async () => {
  const out = {};
  for (let i = 0; i <= 1000; i++) assert.equal(coverOf({ kind: 'approach', reverse: true, k: i / 1000, clear: true }, out).strength, 0);
  let dark = 0;
  for (let i = 0; i <= 1000; i++) if (coverOf({ kind: 'approach', reverse: true, k: i / 1000, clear: false }, out).strength > 0.5) dark++;
  assert.equal(coverOf({ kind: 'approach', reverse: true, k: 0.5, clear: false }, out).strength, 1, 'the change is under it');
  assert.ok((dark / 1000) * 8 < 0.8, `without the pass the picture is dark for ${((dark / 1000) * 8).toFixed(2)} s of the eight`);
  // the way in: the dark of the bore stays until the tunnel is there, and is gone with it
  for (const k of [0.49, 0.5, 0.56, 0.7]) assert.equal(coverOf({ kind: 'approach', reverse: false, k, clear: true, open: false }, out).strength, 1, `dark at ${k}`);
  assert.equal(coverOf({ kind: 'approach', reverse: false, k: 0.5, clear: true, open: true }, out).strength, 0);
  assert.equal(coverOf({ kind: 'approach', reverse: false, k: 0.3, clear: true, open: false }, out).strength, 0, 'and the hillside is seen first');
});

await ok('the_camera_is_outside_from_the_first_frame_on', async () => {
  const cam = createJourneyCam();
  const J = { ...createV().journey, kind: 'approach', reverse: true, dur: 8, k: 0 };
  const inside = (z) => ({ x: 0, y: 40, z, lookX: 0, lookY: 40, lookZ: z - 34, fov: 55, roll: 0, v: 12 });
  const outside = (z) => ({ x: 25, y: 9, z, lookX: 25, lookY: 8, lookZ: z - 34, fov: 55, roll: 0, v: 12 });
  const seam = { height: () => 0 };
  let last = null;
  for (let i = 0; i <= 240; i++) {
    J.k = i / 240;
    const past = J.k >= 0.5;
    const at = { ...cam.pose((past ? outside : inside)(-300 - i * 0.4), J, i / 30, past ? 2 : 1, seam) };
    if (past) assert.ok(Math.abs(at.x - 25) < 1e-6 && Math.abs(at.y - 9) < 2.5, `at ${J.k.toFixed(2)} it stands at ${at.x.toFixed(1)}, ${at.y.toFixed(1)}`);
    if (last && i !== 120) assert.ok(Math.hypot(at.x - last.x, at.y - last.y, at.z - last.z) < 2, `a jump at ${J.k.toFixed(2)}`);
    last = at;
  }
});

/** A song with the tunnel flown in and out of as often as may be: `see(V, state, events)` after each step of the conductor; `more` its input besides. */
function leaves(more, see, { level = 1, fps = 60 } = {}) {
  const was = { ...TUNING };
  Object.assign(TUNING, { momentMeanS: 1e6 });
  const feed = createFeed({ force: { journey: 'approach' } });
  feed.director.state.seed = 5.1;
  const { V } = feed.vj;
  const afford = { objects: 1, lens: 1, warps: 1, drift: 1, vjfx: true };
  for (const step of songOf('edm', { seed: 3, bars: 64 }).steps(fps)) {
    const events = feed.director.step(step.dt, heardOf(step));
    feed.vj.step(step.dt, {
      director: feed.director.state, values: step.values, events, level, afford, wallMs: step.t * 1000, holdBuild: false, wayOut: true, outside: true, ...more(V, step.t),
      jump: (i, c, w) => { see.jump?.(V, feed.director.state, step.t); feed.director.jump(i, c, events, w); },
    });
    if (see.step?.(V, feed.director.state, step.t, events) === false) break;
  }
  Object.assign(TUNING, was);
}

await ok('the_worlds_change_places_on_a_bar_line_and_the_journey_ends_when_the_wall_has_gone', async () => {
  const at = [];
  const into = [];
  const ends = [];
  let last = null;
  leaves(() => ({}), {
    jump: (V, d) => { (V.journey.reverse ? at : into).push(d.beat); },
    step: (V) => {
      const now = V.journey.kind === 'approach' ? { ...V.journey } : null;
      if (last && !now) ends.push(last);
      if (now) assert.ok(now.k <= 0.44 || now.clear, 'the pass was ready: nothing covers it');
      last = now;
    },
  });
  assert.ok(at.length >= 2 && into.length >= 2, `${at.length} flights out, ${into.length} in`);
  for (const beat of [...at, ...into]) assert.ok(Math.abs(beat - 4 * Math.round(beat / 4)) < 0.12, `the change at beat ${beat.toFixed(2)}`);
  for (const end of ends) assert.ok(end.out >= OUT.beats + OUT.last - 0.1 && end.k > 0.95, `it ended ${end.out.toFixed(2)} beats after the change, at ${end.k.toFixed(2)}`);
});

await ok('without_its_pass_the_change_comes_under_the_short_cover_and_no_opening_is_counted', async () => {
  const at = [];
  leaves(() => ({ wayOut: false, outside: false }), {
    jump: (V) => { if (V.journey.reverse) at.push(coverOf(V.journey, {}).strength); },
    step: (V) => { assert.equal(V.journey.out, -1); },
  });
  assert.ok(at.length >= 2 && at.every((s) => s === 1), `the cover at the change: ${at.join(' ')}`);
});

await ok('a_drop_on_the_way_out_throws_the_tunnel_open', async () => {
  // the drop is told by the song's score: it falls once, a little into the flight
  let fell = null;
  let changed = null;
  let gone = null;
  const score = { run: 1, fell: { on: false, no: 0, beat: -1 } };
  leaves((V, t) => {
    if (fell === null && V.journey.reverse && V.journey.k > 0.2) { fell = t; score.fell = { on: true, no: 1, beat: 0 }; } else if (fell !== null) score.fell.beat = (t - fell) * 2;
    return { score };
  }, {
    jump: (V, _, t) => { if (V.journey.reverse && fell !== null) changed ??= t; },
    step: (V, _, t) => { if (fell !== null && V.journey.burst && V.journey.out >= OUT.beats + OUT.burst - 0.05 && gone === null) gone = t; return gone === null; },
  });
  assert.ok(changed !== null && changed - fell < 0.05, `the change ${(changed - fell).toFixed(2)} s after the drop`);
  assert.ok(gone - fell < 0.6, `outside ${(gone - fell).toFixed(2)} s after it`);
});

await ok('the_music_picks_how_the_wall_goes_and_no_two_flights_after_each_other_are_alike', async () => {
  const even = { bass: 0.75, high: 0.9, mid: 0.8, loud: 0.6, width: 0.2, flux: 0.3, kick: 0.12, snare: 0.12, hat: 0.04, energy: 0.88 };
  const heard = {
    slabs: { bass: 0.95, kick: 0.2 }, splinters: { snare: 0.24, flux: 0.6, loud: 0.8 }, sand: { high: 1, hat: 0.12 },
    shutter: { energy: 0.7, loud: 0.4 }, star: { width: 0.4, mid: 0.95 }, plates: { width: 0.05, energy: 1, loud: 0.8, flux: 0.1, snare: 0.06, kick: 0.09, hat: 0 },
  };
  assert.deepEqual(Object.keys(heard).sort(), Object.keys(MANNERS).sort());
  for (const [name, more] of Object.entries(heard)) {
    const one = mannerOf({ ...even, ...more });
    assert.equal(one.name, name, `${JSON.stringify(more)} asks for ${name}`);
    assert.deepEqual(mannerOf({ ...even, ...more }), one, 'the same music, the same wall');
    assert.notEqual(mannerOf({ ...even, ...more }, [name]).name, name, `${name} twice`);
  }
  // a song that never changes still leaves in three manners before one comes again
  const last = [];
  const names = [];
  for (let i = 0; i < 12; i++) { names.push(mannerOf(even, last).name); last.push(names[i]); if (last.length > 2) last.shift(); }
  for (let i = 2; i < 12; i++) assert.equal(new Set(names.slice(i - 2, i + 1)).size, 3, names.join(' '));
  assert.ok(mannerOf({ ...even, energy: 1 }).seconds < mannerOf({ ...even, energy: 0.76 }).seconds, 'more energy flies faster');
});

/** Every change of worlds out of a passage into the open in the song of `seed`, nothing forced: `{ from, to, flight, beat, manner, burst, by, part, left, took, line }` each, `beat`
 * the director's at the change, `by` what brings it, begun in the `part` with so many bars `left` to the scene's line, and how many bars it `took` to
 * the change; `line` whether a line the clock did not count to has come (a drop's first beat, the first after a breakdown). `far` the camera has come far, `level` 0.5 Calm; `run` the song's own loop has
 * the picture for so many bars at a time, 16 apart (`led`: the change began while it had). */
const heardOnce = new Map();
function exits(seed, { far = false, level = 1, run = 0, held = false } = {}) {
  const key = [seed, far, level, run, held].join();
  if (heardOnce.has(key)) return heardOnce.get(key);
  const song = songOf(seed % 3 ? 'edm' : 'flat', { seed, bars: 160 });
  const feed = createFeed({});
  feed.director.state.seed = seed * 1.7;
  const { V, scenes } = feed.vj;
  const out = [];
  let here = null;
  let under = false;
  let begun = null;
  let left = 0;
  const score = run > 0 ? { leads: false, run: 0, fell: { on: false, no: 0, beat: -1 } } : null;
  for (const step of song.steps(30)) {
    const events = feed.director.step(step.dt, heardOf(step));
    const bar = Math.floor(feed.director.state.beat / 4);
    // (it comes on a phrase line, and tells so a bar ahead)
    if (score) score.leads = V.part !== 'break' && (bar + 1) % (run + 16) <= run && bar > 8;
    feed.vj.step(step.dt, {
      score, staged: held && score?.leads === true, director: feed.director.state, values: step.values, events, level, far, afford: { objects: 1, lens: 1, warps: 1, drift: 1, vjfx: true }, wallMs: step.t * 1000, holdBuild: false,
      wayOut: true, outside: true, jump: (i, c, w) => feed.director.jump(i, c, events, w),
    });
    const { worldKind: kind, seed: at, beat, pending } = feed.director.state;
    const by = V.journey.kind ?? V.warp.kind;
    if (by && !under) begun = { by, led: score?.leads === true, part: V.part, left, bar: Math.round(beat / 4), line: scenes.entry || pending === 'drop' || scenes.gridBar < 0 };
    under = Boolean(by);
    // (the bars left as the bar before told them: on a line the clock tells those to the next one)
    if (beat % 4 > 1 && beat % 4 < 3) left = Math.ceil(V.sceneLeft - 1e-6) - 1;
    if (here && here.at !== at && hostOfWorld(here.kind) === 'tunnel' && hostOfWorld(kind) !== 'tunnel') {
      out.push({
        ...begun, from: here.kind, to: kind, flight: V.journey.kind === 'approach' && V.journey.reverse, beat, manner: V.journey.manner?.name ?? null, burst: V.journey.burst, took: Math.round(beat / 4) - begun?.bar,
      });
    }
    here = { kind, at };
  }
  heardOnce.set(key, out);
  return out;
}

await ok('the_flight_is_the_usual_way_out_and_brings_the_change_on_a_bar_line', async () => {
  const all = [];
  let pairs = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const own = exits(seed);
    all.push(...own);
    const flown = own.filter((e) => e.flight);
    for (let i = 1; i < flown.length; i++) { pairs++; assert.notEqual(flown[i].manner, flown[i - 1].manner, 'two alike after each other'); }
  }
  const flown = all.filter((e) => e.flight);
  assert.ok(all.length >= 12 && pairs > 0, `${all.length} ways out, ${pairs} after another`);
  assert.ok(flown.length / all.length > 0.7, `${flown.length} of ${all.length} by the flight`);
  for (const e of flown) assert.ok(e.burst || Math.abs(e.beat - 4 * Math.round(e.beat / 4)) < 0.2, `the change at beat ${e.beat.toFixed(2)}`);
});

await ok('a_flight_out_brings_the_change_on_the_scenes_line_or_the_line_brings_another', async () => {
  let flights = 0;
  let others = 0;
  const wrong = [];
  for (const [name, more, seeds] of [
    ['Full', {}, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 16, 17, 18]],
    ['far into a long mix', { far: true }, [1, 2, 5, 7]],
    ['Calm', { level: 0.5 }, [1, 7, 8, 12]],
  ]) {
    for (const seed of seeds) {
      for (const e of exits(seed, more)) {
        const at = `${name}, song ${seed}: ${e.by} begun in the ${e.part} ${e.left} bars before the line, the change ${e.took} bars later`;
        // (one begun in a build waits for the drop that throws it open: how long that is nobody knows)
        if (e.flight && e.part === 'build') continue;
        if (e.flight) {
          flights++;
          if (!(e.left > 0 && e.took === e.left)) wrong.push(at);
        } else {
          others++;
          if (!e.line && e.left > (e.by === 'ink' ? 1 : 0)) wrong.push(at);
        }
      }
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(flights >= 8 && others >= 6, `${flights} flights, ${others} others`);
});

await ok('the_songs_own_loop_holds_every_change_but_the_flight_out', async () => {
  let led = 0;
  const wrong = [];
  for (const run of [16, 24, 32]) {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const e of exits(seed, { run })) {
        const at = `runs of ${run}, song ${seed}: ${e.by} begun in the ${e.part} ${e.left} bars before the line, the change ${e.took} bars later`;
        if (e.led && !e.flight) wrong.push(`${at}, while the loop has the picture`);
        if (!e.flight || e.part === 'build') continue;
        if (e.led) led++;
        if (e.took !== e.left) wrong.push(at);
      }
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(led >= 6, `${led} flights begun while it had the picture`);
});

console.log(`${n} cases`);
