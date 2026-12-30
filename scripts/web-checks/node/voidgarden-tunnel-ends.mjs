/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the end of the tunnel and the bodies on its walls (themes/voidgarden/tsl/tunnel-ends.js, tsl/tunnel-bodies.js,
// worlds/fill/tunnel-end.js, tunnel-bodies.js, tunnel-music.js): every wall has an end and a make of its own, the end goes over to the next
// wall's on a beat, no sky stands in the vanishing point, the bodies keep out of the camera's room, what the music does to them.
// Run: node voidgarden-tunnel-ends.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tubeWords } from './fixtures/stand-ins.mjs';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const { createWorldRuntime, createModules } = await import(`${WEB}worlds/index.js`);
const { createFillKit } = await import(`${WEB}worlds/fill-kit.js`);
const { CELL } = await import(`${WEB}worlds/fill.js`);
const { BOOKS, SURFACE_ORDER, wallOf } = await import(`${WEB}tsl/tunnel.js`);
const { TUBE } = await import(`${WEB}worlds/tunnel.js`);
const { END_AT, SHUTTER, endMaterial } = await import(`${WEB}tsl/tunnel-ends.js`);
const { FORM, PUMP, SKINS, roomAt, voiceOf } = await import(`${WEB}tsl/tunnel-bodies.js`);
const { AIR, WIPE, createTunnelEnd, surfaceThere } = await import(`${WEB}worlds/fill/tunnel-end.js`);
const { FORMS, PIECES, RAIL, REACH, layout } = await import(`${WEB}worlds/fill/tunnel-bodies.js`);
const { NOTCH, createTunnelMusic } = await import(`${WEB}worlds/fill/tunnel-music.js`);
const { ROW } = await import(`${WEB}worlds/tunnel-row.js`);
const read = (f) => readFileSync(new URL(WEB + f, import.meta.url), 'utf8');

const { ok } = cases(process.argv[2]);
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const beat = [{ type: 'beat' }];

const { uniforms, own } = tubeWords(T, S);
function rig(search) {
  globalThis.location = { search };
  const ctx = {
    T, S, u: uniforms(), atlas: new T.Texture(), audio: { spectrum: () => S.float(0.3) }, terrain: { height: () => 0, riverX: () => 0 },
    land: { applyWorld() {}, warmWorld() { return []; }, releaseWorld() {} }, chain: { applyWorld() {}, warmWorld: () => Promise.resolve(), releaseWorld() {} },
    scene: new T.Scene(), camera: new T.PerspectiveCamera(), gpu: { compile: () => new Promise(() => {}) }, lib: { own: () => own },
  };
  ctx.fill = createFillKit(ctx);
  const rt = createWorldRuntime(ctx, { ...createModules() });
  rt.select('tunnel');
  rt.build(7);
  delete globalThis.location;
  return { ctx, rt };
}
const frame = (z, { dt = 1 / 60, events = [], vj = null, level = 1, bins = null } = {}) => ({
  t: 3, dt, cam: { x: 0, y: 4, z }, budget: { wfx: true }, wfx: true, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, u: { time: 3, loud: 0.5, light: level, bass: 0.5, mid: 0.4, high: 0.3 },
  director: { groove: { energy: 0.8 }, sections: 0 }, events, cues: {}, motion: level === 1 ? 'full' : 'still', vj, bins,
});
const roundOf = (ctx) => ctx.fill.live.root.children.find((c) => c.name === 'tunnel-end');

ok('every_wall_has_an_end_a_light_and_a_make_of_its_own', () => {
  const { ctx } = rig('?vg-debug=world:tunnel,tunnel:hex');
  const m = endMaterial(ctx, voiceOf(ctx), { place: S.vec3(0), q: S.varying(S.vec2(0), 'q'), band: () => S.float(0) });
  assert.deepEqual([...m.userData.ends].sort(), SURFACE_ORDER.filter((k) => k !== 'books').sort(), 'an end for each wall, the bookshelves have theirs');
  assert.ok(m.colorNode && !m.transparent, 'it is solid: what is behind it is not drawn');
  for (const name of SURFACE_ORDER) assert.ok(AIR[name] > 0 && SKINS[name], name);
  const looks = SURFACE_ORDER.map((name) => JSON.stringify(SKINS[name]));
  assert.equal(new Set(looks).size, looks.length, 'no two walls have the same bodies');
});

ok('the_honeycombs_end_is_there_between_two_beats_and_a_beat_still_opens_it', () => {
  // (the wall is at 1.2 and 0.8 in the measure it is drawn in: a fifth of that is open at rest, near all of it on a beat)
  const { open, light, heart, rim } = SHUTTER;
  assert.ok(open[0] >= 0.2 && open[0] + open[1] > 0.7 && open[0] + open[1] < 0.8, `open ${open[0]} at rest, ${open[0] + open[1]} on a beat`);
  assert.ok(light[0] >= 0.9 && rim[0] >= 0.5 && heart[0] >= 0.5, 'and lit');
  for (const [rest, more] of [open, light, heart, rim]) assert.ok(more > rest, 'the beat is the larger part of it');
});

ok('the_end_stands_where_the_wall_is_shown_and_not_among_the_bookshelves', () => {
  for (const name of SURFACE_ORDER) {
    const { ctx, rt } = rig(`?vg-debug=world:tunnel,tube:land,tunnel:${name}`);
    rt.update(frame(-300));
    rt.update(frame(-301));
    const mesh = roundOf(ctx);
    assert.ok(mesh, 'the round is there');
    assert.equal(mesh.count, name === 'books' ? 0 : 1, name);
    const V = voiceOf(ctx);
    assert.equal(V.kinds.value.x, SURFACE_ORDER.indexOf(name));
    const W = wallOf(ctx, TUBE);
    assert.equal(W.haze.value.w, 1, 'the far walls fade into its light');
    assert.ok(W.haze.value.length() > 1);
  }
  assert.ok(END_AT < 330 && END_AT > 120, 'before the wall has faded, and far enough for a tunnel');
});

ok('the_wall_that_counts_is_the_one_at_the_end_and_not_the_one_at_the_camera', () => {
  const surface = { a: 2, b: 5, edge: 400 };
  assert.equal(surfaceThere(surface, -390), 2);
  assert.equal(surfaceThere(surface, -410), 5);
  assert.equal(surfaceThere(null, -410), -1);
});

ok('on_a_flight_the_end_is_the_next_wall_s_before_the_camera_comes_to_that_wall', () => {
  const { ctx, rt } = rig('?vg-debug=world:tunnel,tube:land');
  const V = voiceOf(ctx);
  let changes = 0;
  let there = 0; // how long another wall than the camera's has been at the end, seconds
  let ahead = 999;
  for (let i = 0; i < 1500; i++) {
    const z = -20 - i * 1.5;
    rt.update(frame(z, { dt: 1 / 30, events: i % 15 === 0 ? beat : [] }));
    const { a, b, edge } = ctx.fill.surface;
    const other = a !== b && Math.abs(z) > edge - END_AT && Math.abs(z) < edge;
    there = other ? there + 1 / 30 : 0;
    // a beat to wait for and the time it takes to come in, once more if another was on its way
    if (there > 0.5 + (2 * WIPE.done) / WIPE.speed) {
      assert.equal(V.kinds.value.x, b, `at ${z}, the next wall ${(edge + z).toFixed(0)} ahead for ${there.toFixed(1)} s`);
      if (there < 0.5 + (2 * WIPE.done) / WIPE.speed + 1 / 29) { changes++; ahead = Math.min(ahead, edge + z); }
    }
  }
  assert.ok(changes >= 2 && ahead > 30, `${changes} changes seen, the nearest ${ahead.toFixed(0)} ahead`);
});

ok('the_next_end_comes_in_on_a_beat_from_the_middle_or_after_a_moment_without_one', () => {
  const e = createTunnelEnd();
  e.step(0.02, { want: 1 });
  assert.deepEqual([e.kind, e.wipe], [1, 0], 'the first is there at once');
  for (let i = 0; i < 20; i++) e.step(0.02, { want: 4 });
  assert.deepEqual([e.kind, e.next, e.wipe], [1, 4, 0], 'it waits for the beat');
  e.step(0.02, { want: 4, events: beat });
  assert.ok(e.wipe > 0);
  let last = 0;
  for (let i = 0; i < 200 && e.next >= 0; i++) { last = e.wipe; e.step(0.02, { want: 4 }); assert.ok(e.next < 0 || e.wipe > last, 'outward all the way'); }
  assert.deepEqual([e.kind, e.next, e.wipe], [4, -1, 0]);
  let t = 0;
  while (e.wipe === 0 && t < 5) { e.step(0.02, { want: 6 }); t += 0.02; }
  assert.ok(t > WIPE.wait - 0.05 && t < WIPE.wait + 0.1, `without a beat after ${t.toFixed(2)} s`);
  const back = createTunnelEnd();
  back.step(0.02, { want: 1 });
  back.step(0.02, { want: 4 });
  back.step(0.02, { want: 1, events: beat });
  assert.deepEqual([back.kind, back.next, back.wipe], [1, -1, 0], 'a wall that did not come after all changes nothing');
  back.step(0, { want: 7 });
  assert.equal(back.kind, 7, 'a still shows the end of its own wall');
});

ok('the_end_comes_nearer_and_the_air_takes_the_light_out_there_when_the_flight_leaves_the_way_it_came', () => {
  // (what is seen in the opening: voidgarden-outside.mjs)
  const { ctx, rt } = rig('?vg-debug=world:tunnel,tube:land,tunnel:hex');
  const day = new T.Color(0.05, 0.9, 0.1);
  ctx.shading = { ...(ctx.shading ?? {}), coming: { env: { horC: { value: day } } } };
  const { away } = voiceOf(ctx);
  const go = (journey, z = -300) => { rt.update(frame(z, { vj: { journey } })); return away.value; };
  go(null);
  assert.equal(go(null), END_AT);
  assert.equal(go({ kind: 'approach', reverse: false, k: 0.3 }), END_AT, 'not on the way in');
  const hue = () => { const [r, g, b] = wallOf(ctx, TUBE).haze.value.toArray(); return g / Math.max(r + g + b, 1e-6); };
  const plain = hue();
  const far = [0.05, 0.2, 0.35, 0.5].map((k) => go({ kind: 'approach', reverse: true, dur: 8, k }));
  for (let i = 1; i < far.length; i++) assert.ok(far[i] < far[i - 1], far.join(' '));
  assert.ok(far.at(-1) < END_AT * 0.5 && far.at(-1) > 40, `${far.at(-1)} units ahead at the change`);
  assert.ok(hue() > plain + 0.2, `the haze takes the daylight's colour: ${plain.toFixed(2)}, then ${hue().toFixed(2)}`);
  assert.equal(go(null), END_AT);
  // the bookshelves have an end of their own: this one never stands there
  const shelves = rig('?vg-debug=world:tunnel,tube:land,tunnel:books');
  shelves.ctx.shading = ctx.shading;
  const stands = (journey) => { shelves.rt.update(frame(-300, { vj: { journey } })); return roundOf(shelves.ctx).count; };
  stands(null);
  assert.deepEqual([stands(null), stands({ kind: 'approach', reverse: true, dur: 8, k: 0.2 }), stands(null)], [0, 0, 0]);
});

ok('leaving_the_tunnel_takes_the_light_out_of_the_air', () => {
  const { ctx, rt } = rig('?vg-debug=world:tunnel,tube:land,tunnel:ice');
  rt.update(frame(-300));
  rt.update(frame(-301));
  const W = wallOf(ctx, TUBE);
  assert.equal(W.haze.value.w, 1);
  ctx.fill.live.lives?.forEach((l) => l.dispose?.(ctx));
  if (!ctx.fill.live.lives) { rt.select('ground'); rt.build(7); }
  assert.deepEqual(W.haze.value.toArray(), [0, 0, 0, 0]);
});

// ---- the bodies

/** The segments of a piece as laid out. */
const segments = (name) => {
  const list = [];
  PIECES[name](list);
  return list;
};

ok('every_piece_is_one_geometry_of_closed_segments_in_forms_its_material_draws', () => {
  assert.deepEqual([...Object.keys(PIECES), 'rail'], Object.keys(FORMS));
  const seen = new Set();
  for (const name of Object.keys(PIECES)) {
    const list = segments(name);
    const g = layout(T, PIECES[name]);
    const count = g.attributes.position.count;
    assert.ok(count > 5000 && count < 26000, `${name}: ${count} corners`);
    for (const k of ['uv', 'seat', 'way', 'own']) assert.equal(g.attributes[k].count, count, `${name} ${k}`);
    assert.ok(Object.keys(g.attributes).length + 1 <= 8, 'with the instances\' own no more buffers than WebGPU has');
    for (let i = 0; i < g.index.count; i++) assert.ok(g.index.getX(i) < count);
    for (const s of list) {
      assert.ok(FORMS[name].includes(s.form), `${name} draws ${s.form}`);
      assert.equal(s.way[3], FORM[s.form]);
      assert.deepEqual([s.rows[0][1], s.rows.at(-1)[1]], [0, 0], 'closed at both ends');
      assert.ok(s.rows.filter(([, r]) => r > 0.5 && r < 1).length >= 2, 'its edges are broken');
    }
    assert.ok(list.some((s) => s.part > 0) || name === 'fan', `${name} has a light of its own`);
    seen.add(`${count}`);
    g.dispose();
  }
  assert.equal(seen.size, 5, 'five different pieces');
});

ok('only_the_bodies_that_can_be_seen_are_worked_out_and_each_is_there_before_it_shows', () => {
  const { ctx, rt } = rig('?vg-debug=world:tunnel,tube:land,tunnel:vents');
  const known = new Set();
  let most = 0;
  let pieces = 0;
  for (let z = -300; z > -4300; z -= 8) {
    rt.update({ ...frame(z), u: { ...frame(z).u, loud: 1 } });
    let corners = 0;
    for (const m of ctx.fill.live.meshes) {
      if (!m) continue;
      corners += m.count * m.geometry.attributes.position.count;
      for (let i = 0; i < m.count; i++) {
        const at = m.instanceMatrix.array[i * 16 + 14];
        const ahead = z - at;
        assert.ok(ahead > -(32 + CELL) && ahead < END_AT + 40 + CELL, `a piece ${ahead.toFixed(0)} units ahead`);
        if (known.has(at)) continue;
        known.add(at);
        pieces++;
        // (behind the round, its own reach along the flight with it)
        if (z < -300) assert.ok(ahead > END_AT + 24, `a piece comes up ${ahead.toFixed(0)} units ahead, in sight`);
      }
    }
    most = Math.max(most, corners);
  }
  assert.ok(pieces > 40, `${pieces} pieces on the flight`);
  assert.ok(most > 10000 && most < 56000, `${most} corners at the fullest`);
});

ok('the_pieces_are_rows_that_the_hits_run_through', () => {
  // the light tubes across the roof lie one behind the other, a kick's in every cell of the row, a snare's between them
  const tubes = segments('catwalk').filter((s) => s.part === 1);
  const [kicks, snares] = [0, 1].map((k) => tubes.filter((s) => s.group % 2 === k).map((s) => s.seat[2]));
  assert.deepEqual(kicks, kicks.map((_, i) => kicks[0] + i * ROW.unit));
  assert.deepEqual(snares, snares.map((_, i) => kicks[0] + (i + 0.5) * ROW.unit));
  assert.ok(tubes.every((s) => s.seat[2] === s.seat[3] && s.seat[0] === -s.seat[1]), 'straight across');
  // the loudspeaker's rings go outward by their number, each a cell later
  const rings = segments('branch').filter((s) => s.form === 'rim' && s.part === 0);
  const wide = [...new Set(rings.map((s) => s.group))].map((g) => rings.find((s) => s.group === g).way[0]);
  assert.ok(wide.length === 4 && wide.every((r, i) => !i || r > wide[i - 1] + 1.4), `${wide}`);
  const text = read('tsl/tunnel-bodies.js');
  assert.equal((text.match(/hitAt\(/g) ?? []).length, 7, 'every form asks the row for its cell');
  assert.doesNotMatch(text, /beatOf/);
});

ok('no_body_stands_in_the_camera_s_room', () => {
  for (const name of ['chamber', 'gate', 'fan']) {
    for (const s of segments(name)) {
      const thick = Math.max(...Object.values(SKINS).map((k) => k.size[2])) * 1.28;
      // how high it is over the wall at its highest, before the room at its place: the arcs come out by their band, the blades grow with it
      const rest = s.form === 'spike' ? s.seat[1] + s.way[0] * 0.8 * 1.25 : s.seat[1] + 0.55 + (s.way[2] * thick) / 2;
      const loud = s.form === 'spike' ? s.seat[1] + s.way[0] * 1.2 * 1.25 : rest + (s.seat[3] === 0 ? 1.7 : 0);
      for (let phi = -Math.PI; phi <= Math.PI; phi += 0.05) {
        assert.ok(rest * roomAt(phi) <= REACH.rest && loud * roomAt(phi) <= REACH.loud, `${name}: ${rest.toFixed(1)} and ${loud.toFixed(1)}`);
      }
      assert.ok(loud * roomAt(0) <= REACH.floor, `${name} on the floor ${(loud * roomAt(0)).toFixed(2)}`);
    }
  }
  // the light tubes pass over the highest the camera flies, half the tube's height over its middle, wherever it is across
  for (const s of segments('catwalk')) {
    const at = (phi) => [TUBE.a * Math.sin(phi), -TUBE.b * Math.cos(phi)];
    const [a, b] = [at(s.seat[0]), at(s.seat[1])];
    for (let x = -15; x <= 15; x += 1) {
      const y = a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]) - 0.35 - s.way[2];
      const roam = TUBE.b * 0.5 * Math.sqrt(1 - Math.min(1, (x / 15.1) ** 2));
      assert.ok(y > roam + 0.5, `a tube at ${x} is ${y.toFixed(1)} up, the camera ${roam.toFixed(1)}`);
    }
  }
  // a loudspeaker on the side wall, thrown out as far as it goes
  for (const s of segments('branch')) assert.ok(TUBE.a * Math.sin(Math.abs(s.seat[0])) - (s.seat[1] + PUMP + s.way[2] * 1.7) > 15 + 4);
  // the lamps along the wall lie close to it
  const lamps = [];
  RAIL(lamps);
  for (const s of lamps) assert.ok(s.seat[1] + s.way[2] / 2 < 1.6 && s.form === 'rail');
});

// ---- what they hear

const run = (m, seconds, ask = {}) => { for (let i = 0; i < Math.round(seconds * 60); i++) m.step(1 / 60, ask); return m; };

ok('a_beat_turns_the_rings_by_one_step_a_little_past_it_and_they_settle', () => {
  const m = createTunnelMusic();
  run(m, 0.5);
  m.step(1 / 60, { events: beat });
  let most = 0;
  for (let i = 0; i < 60; i++) { m.step(1 / 60, {}); most = Math.max(most, m.notch); }
  assert.ok(most > 1.03 && most < 1.35, `past it by ${(most - 1).toFixed(2)}`);
  assert.ok(near(m.notch, 1, 0.01) && m.turn === 1);
  assert.ok(NOTCH.brake ** 2 < 4 * NOTCH.pull, 'the spring swings');
  m.step(1 / 60, { events: beat });
  assert.ok(m.ages[0] < 0.02 && m.ages[1] > 0.9 && m.glow === 1);
});

ok('a_snare_and_a_kick_strike_the_light_tubes_and_they_swing_out', () => {
  const m = createTunnelMusic();
  m.step(1 / 60, { events: [{ type: 'snare', amp: 1 }] });
  assert.deepEqual([m.pluck, m.snare], [1, 1]);
  run(m, 4);
  assert.ok(m.pluck < 0.01);
  m.step(1 / 60, { events: [{ type: 'kick', amp: 1 }] });
  assert.ok(m.pluck > 0.5 && m.pluck < 1 && m.kick === 1);
});

ok('motion_at_still_holds_it_all_and_a_pause_takes_only_the_events', () => {
  const m = createTunnelMusic();
  run(m, 1, { loud: 0.5, bass: 0.5, events: null });
  const was = JSON.stringify(m);
  run(m, 1, { loud: 1, bass: 1, events: beat, level: 0 });
  assert.equal(JSON.stringify(m), was);
  const wheel = m.wheel;
  run(m, 1, { loud: 1, bass: 1, events: beat, live: false });
  assert.deepEqual([m.turn, m.wheel], [0, wheel]);
});

ok('the_bodies_take_the_make_of_the_wall_they_stand_on_and_of_the_next', () => {
  const { ctx, rt } = rig('?vg-debug=world:tunnel,tube:land,tunnel:geode');
  rt.update(frame(-300, { events: beat, bins: new Array(64).fill(0.8) }));
  rt.update(frame(-301));
  const V = voiceOf(ctx);
  assert.deepEqual(V.skins.a.form.value.toArray(), [...SKINS.geode.form]);
  assert.deepEqual(V.skins.b.look.value.toArray(), [...SKINS.geode.look]);
  assert.ok(Math.max(...V.table.image.data) > 0, 'the spectrum reaches them');
  assert.equal(V.run.value.w, 1, 'and the beat');
  assert.equal(BOOKS, SURFACE_ORDER.indexOf('books'));
});

console.log(`${n} cases`);
