// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the fog of war (themes/voidgarden/layers/fogwar.js, the blackout moment's reveals, and its seat in the hit
// stage): a kick event opens a spot within one frame that blooms then fades, hats open small short ones, the bass widens the open
// spots, a drop lifts the fog for a bar of the tempo, no event means no new spot (the open ones fade out), Still and a paused
// or muted step open none, and one seed gives one set of places. Run: node voidgarden-fogwar.mjs
import assert from 'node:assert/strict';

const THEME = '../../../bins/svolderd/web/themes/voidgarden';
const load = (path) => import(`${THEME}/${path}`);
const {
  FOG, LOOK, SPOTS, createFog, placeOf, hatPlaceOf, lookOf, rasterize,
} = await load('layers/fogwar.js');
const { createHitStage } = await load('tsl/hits.js');
const state = await load('vj/state.js');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const DT = 1 / 60;
const KICK = { type: 'kick', amp: 0.9 };
const HAT = { type: 'hat', amp: 0.8 };
const DROP = { type: 'section', section: 'drop', flash: true };
// one step of a moment (seed 7, age running), at 120 bpm unless told
const input = (o = {}) => ({ on: true, level: 1, still: false, events: [], bpm: 120, bass: 0, age: 1, seed: 7, ...o });
const spots = (fog) => {
  const rows = [];
  for (let i = 0; i < SPOTS; i++) if (fog.out[4 * i + 3] > 0) rows.push({ x: fog.out[4 * i], y: fog.out[4 * i + 1], r: fog.out[4 * i + 2], a: fog.out[4 * i + 3] });
  return rows;
};
const run = (fog, seconds, o = {}) => {
  let age = o.age ?? 1;
  for (let t = 0; t < seconds; t += DT) { fog.step(DT, input({ ...o, age })); age += DT; }
  return age;
};

await ok('a_kick_opens_a_spot_that_blooms_then_fades', async () => {
  const fog = createFog();
  fog.step(DT, input({ events: [KICK] }));
  const first = spots(fog);
  assert.equal(first.length, 1, 'a spot within the frame of the kick');
  assert.ok(first[0].a > 0 && first[0].r > 0);
  let peakR = first[0].r;
  let peakAt = 0;
  let lastA = first[0].a;
  let t = DT;
  let sawFade = false;
  for (; t < 3; t += DT) {
    fog.step(DT, input());
    const s = spots(fog);
    if (!s.length) break;
    if (s[0].r > peakR) { peakR = s[0].r; peakAt = t; }
    if (s[0].a < lastA - 1e-6 && t > 0.2) sawFade = true;
    lastA = s[0].a;
  }
  assert.ok(peakR > first[0].r * 1.4, `it grows (${first[0].r} to ${peakR})`);
  assert.ok(peakAt > 0.1, 'the bloom takes a moment');
  assert.ok(sawFade, 'then it fades');
  assert.ok(t > 1.3 && t < 2.7, `and lives its 3 to 4 beats (${t} s at 120 bpm)`);
  assert.equal(spots(fog).length, 0);
});

await ok('hats_sparkle_bright_and_short_and_the_bass_widens', async () => {
  const fog = createFog();
  fog.step(DT, input({ events: [HAT, KICK] }));
  const slotOf = (hat) => { for (let i = 0; i < SPOTS; i++) if (fog.out[4 * i + 3] > 0 && fog.hat[i] === (hat ? 1 : 0)) return i; return -1; };
  const hat0 = slotOf(true);
  assert.ok(hat0 >= 0 && slotOf(false) >= 0, 'a sparkle and a kick spot');
  assert.ok(fog.out[4 * hat0 + 2] > 0.1 && fog.out[4 * hat0 + 2] < 0.16, `a glint about 3 times the old 0.04 (${fog.out[4 * hat0 + 2]})`);
  let t = DT;
  for (; t < 2 && slotOf(true) >= 0; t += DT) {
    fog.step(DT, input());
    if (Math.abs(t - 0.2) < DT / 2) assert.ok(fog.out[4 * slotOf(false) + 2] > fog.out[4 * slotOf(true) + 2], 'a kick spot is wider than a sparkle');
  }
  assert.ok(t > FOG.hatLife - 0.05 && t < FOG.hatLife + 0.1, `the sparkle is short (${t} s)`);
  // the bass: the same kick, bass up or not
  const a = createFog();
  const b = createFog();
  a.step(DT, input({ events: [KICK] }));
  b.step(DT, input({ events: [KICK] }));
  for (let i = 0; i < 12; i++) { a.step(DT, input({ bass: 0 })); b.step(DT, input({ bass: 1 })); }
  assert.ok(spots(b)[0].r > spots(a)[0].r * (1 + FOG.bassWiden * 0.6), `bass widens (${spots(a)[0].r} vs ${spots(b)[0].r})`);
});

await ok('a_drop_lifts_the_fog_for_a_bar_of_the_tempo', async () => {
  for (const bpm of [80, 120, 174]) {
    const bar = 240 / bpm;
    const fog = createFog();
    fog.step(DT, input({ bpm, age: 2 }));
    assert.equal(fog.state.lift, 0);
    fog.step(DT, input({ bpm, age: 2, events: [DROP] }));
    let up = 0;
    let t = 0;
    let end = 0;
    for (; t < bar + 2; t += DT) {
      fog.step(DT, input({ bpm, age: 2 + t }));
      if (fog.state.lift > 0.99) up = t;
      if (fog.state.lift > 0) end = t;
    }
    assert.ok(up > 0.1 && up < bar - 0.3, `${bpm}: full at ${up}`);
    assert.ok(Math.abs(end - bar) < 0.1, `${bpm}: lifted for a bar (${end} of ${bar})`);
    assert.equal(fog.state.lift, 0, 'and the fog is back');
  }
  const early = createFog();
  early.step(DT, input({ age: 0.1, events: [DROP] }));
  early.step(DT, input({ age: 0.12 }));
  assert.equal(early.state.lift, 0, 'a drop on the moment\'s first beat does not lift the fog it began with');
  const calm = createFog();
  calm.step(DT, input({ level: 0.5, events: [DROP] }));
  calm.step(DT, input({ level: 0.5, age: 1.1 }));
  assert.ok(calm.state.lift > 0, 'Calm lifts too');
});

await ok('no_events_no_new_spot_and_the_open_ones_fade', async () => {
  const fog = createFog();
  let age = 1;
  // a loud passage: a kick every beat and hats between
  for (let i = 0; i < 16; i++) {
    fog.step(DT, input({ events: [KICK, HAT], bass: 1, age }));
    age += DT;
    age = run(fog, 0.5 - DT, { bass: 1, age });
  }
  assert.ok(fog.state.open >= 1);
  const kicks = fog.state.kicks;
  const hats = fog.state.hats;
  // silence: the events stop, the bass is still up for a while
  age = run(fog, 2.5, { bass: 1, age });
  assert.equal(fog.state.kicks, kicks, 'no new kick spot');
  assert.equal(fog.state.hats, hats, 'no new hat sparkle');
  assert.equal(fog.state.open, 0, 'every open spot faded out');
  // a paused or muted step: its events open nothing (the director gives none, and a late one is ignored)
  const held = createFog();
  held.step(DT, input({ events: [KICK, HAT], still: true }));
  assert.equal(held.state.open, 0, 'paused or muted: nothing opens');
});

await ok('still_and_the_moment_over_give_no_spots', async () => {
  const still = createFog();
  still.step(DT, input({ level: 0, events: [KICK, HAT, DROP], bass: 1 }));
  assert.equal(still.state.open, 0);
  assert.equal(still.state.lift, 0);
  const calm = createFog();
  calm.step(DT, input({ level: 0.5, events: [KICK, HAT] }));
  assert.equal(spots(calm).length, 1, 'Calm: the kick, not the hat');
  assert.ok(spots(calm)[0].r < spots((() => { const f = createFog(); f.step(DT, input({ events: [KICK] })); return f; })())[0].r, 'and smaller');
  const gone = createFog();
  gone.step(DT, input({ events: [KICK] }));
  gone.step(DT, input({ on: false }));
  assert.equal(gone.state.open, 0, 'the moment ends: no spot stays');
  assert.ok(gone.out.every((v) => v === 0));
});

await ok('the_same_seed_gives_the_same_places', async () => {
  const take = (seed) => {
    const fog = createFog();
    const got = [];
    for (let i = 0; i < 8; i++) {
      fog.step(DT, input({ seed, events: [KICK, HAT] }));
      got.push(...Array.from(fog.out));
      run(fog, 0.1, { seed });
    }
    return got.join(',');
  };
  assert.equal(take(11), take(11), 'the same seed, the same places');
  assert.notEqual(take(11), take(12), 'another seed, other places');
  const o = [0, 0];
  const margin = FOG.margin;
  const seen = new Set();
  for (let seed = 0; seed < 20; seed++) {
    for (let i = 0; i < 12; i++) {
      for (const f of [placeOf, hatPlaceOf]) {
        f(seed, i, o);
        assert.ok(o[0] >= margin[0] - 1e-9 && o[0] <= 1 - margin[0] + 1e-9, `x ${o[0]}`);
        assert.ok(o[1] >= margin[1] - 1e-9 && o[1] <= 1 - margin[1] + 1e-9, `y ${o[1]}`);
      }
      placeOf(seed, i, o);
      seen.add(`${Math.round(o[0] * 6)},${Math.round(o[1] * 6)}`);
    }
  }
  assert.ok(seen.size > 20, `the places spread over the frame (${seen.size} cells)`);
  // up and down: y is DOWN (0 the top); across 12 kicks the spots reach both halves
  let top = 0;
  let bottom = 0;
  for (let i = 0; i < 12; i++) { placeOf(3, i, o); if (o[1] < 0.5) top++; else bottom++; }
  assert.ok(top > 2 && bottom > 2, `both halves (${top}/${bottom})`);
});

await ok('the_stage_feeds_the_fog_from_the_frames_events', async () => {
  const stage = createHitStage({ S: { uniform: (value) => ({ value }) } });
  const V = state.createV();
  V.moment.kind = 'blackout';
  V.moment.age = 1;
  V.moment.dur = 2;
  V.moment.k = 1;
  V.moment.seed = 5;
  stage.update(V, { dt: DT, events: [{ type: 'kick', amp: 1 }], director: { bpm: 120, still: false }, u: { bass: 0.5 } }, null);
  assert.equal(stage.fog.state.open, 1, 'a kick event of the frame');
  stage.update(V, { dt: DT, events: [], director: { bpm: 120 } }, null);
  assert.equal(stage.fog.state.kicks, 1, 'a frame with no events adds none');
  V.level = 0;
  stage.update(V, { dt: DT, events: [{ type: 'kick' }], director: { bpm: 120 } }, null);
  assert.equal(stage.strengths.blackout.value, 0, 'Still and reduced motion see the plain scene');
  assert.equal(stage.fog.state.open, 0, 'and open nothing');
  V.level = 1;
  V.moment.kind = null;
  stage.update(V, { dt: DT, events: [{ type: 'kick' }], director: { bpm: 120 } }, null);
  assert.equal(stage.fog.state.open, 0, 'the moment over: the fog is empty');
  assert.equal(stage.strengths.blackout.value, 0);
});

await ok('the_openings_texture_has_the_spot_where_the_spot_is_y_down', async () => {
  const W = 160;
  const H = 90;
  const out = new Float32Array(SPOTS * 4);
  const hat = new Uint8Array(SPOTS);
  out.set([0.25, 0.2, 0.1, 1]); // a spot in the upper left (y down: 0.2 is near the top)
  const packed = new Uint8Array(4 * W * H);
  rasterize(out, hat, packed, W, H, 16 / 9);
  const chan = (c) => (x, y) => packed[4 * (y * W + x) + c];
  const red = chan(0);
  const green = chan(1);
  const blue = chan(2);
  assert.equal(red(Math.floor(0.25 * W), Math.floor(0.2 * H)), 255, 'open at its centre');
  assert.equal(red(Math.floor(0.25 * W), Math.floor(0.8 * H)), 0, 'not at the mirrored place (down)');
  assert.equal(red(Math.floor(0.75 * W), Math.floor(0.2 * H)), 0, 'nor on the other side');
  assert.equal(blue(Math.floor(0.25 * W), Math.floor(0.2 * H)), 0, 'a kick spot has no glint');
  // soft edge and a halo outside it, round on the screen (10 % of the height each way, in the width's aspect)
  const cy = Math.floor(0.2 * H);
  const along = (d) => Math.floor(0.25 * W + (d / (16 / 9)) * W); // d screen heights to the right of the centre
  const rim = red(along(0.075), cy);
  assert.ok(rim > 0 && rim < 255, `a soft edge (${rim})`);
  const outside = along(0.13);
  assert.ok(green(outside, cy) > 0 && red(outside, cy) === 0, 'a halo just outside the opening');
  assert.equal(red(3, 3), 0, 'nothing else is open: no windows of the beacons');
  // a hat sparkle has the glint at its middle, a core inside the opening
  hat[0] = 1;
  rasterize(out, hat, packed, W, H, 16 / 9);
  assert.ok(blue(Math.floor(0.25 * W), cy) > 200, 'the sparkle glints at its middle');
  assert.ok(blue(along(0.06), cy) === 0, 'and not out at its rim');
});

await ok('the_look_varies_by_moment_seed_within_its_ranges_and_breathes', async () => {
  const seen = { dim: new Set(), tint: new Set(), halo: new Set(), blur: new Set(), beats: new Set() };
  const o = {};
  for (let seed = 1; seed <= 40; seed++) {
    lookOf(seed, o);
    for (const key of Object.keys(seen)) {
      assert.ok(o[key] >= LOOK[key][0] && o[key] <= LOOK[key][1], `${key} ${o[key]} within ${LOOK[key]}`);
      seen[key].add(o[key].toFixed(2));
    }
  }
  for (const key of Object.keys(seen)) assert.ok(seen[key].size > 8, `${key} varies per appearance (${seen[key].size} values)`);
  lookOf(5, o);
  const again = lookOf(5, {});
  assert.deepEqual(o, again, 'the same seed, the same look');
  // while it shows the dim breathes
  const fog = createFog();
  const dims = [];
  let age = 1;
  for (let i = 0; i < 600; i++, age += DT) { fog.step(DT, input({ age, seed: 5 })); dims.push(fog.state.dim); }
  assert.ok(Math.max(...dims) - Math.min(...dims) > 0.4 * o.dim * LOOK.breathe, 'the dim moves');
  assert.ok(Math.min(...dims) > LOOK.dim[0] * (1 - LOOK.breathe) - 1e-9 && Math.max(...dims) < LOOK.dim[1] * (1 + LOOK.breathe) + 1e-9);
});

await ok('a_loud_loop_keeps_five_or_more_spots_open', async () => {
  // a kick every beat and 16th hats at 120 bpm: the spots overlap (the old fog held under 3)
  const fog = createFog();
  let age = 1;
  let sum = 0;
  let frames = 0;
  for (let i = 0; i < 60 * 16; i++, age += DT) {
    const events = [];
    if (i % 30 === 0) events.push(KICK);
    if (i % 8 === 0) events.push(HAT);
    fog.step(DT, input({ age, events, bass: 0.6 }));
    if (i > 60 * 4) { sum += fog.state.open; frames++; }
  }
  assert.ok(sum / frames >= 5, `${(sum / frames).toFixed(1)} spots open on average`);
});

console.log(`${n} ok`);
