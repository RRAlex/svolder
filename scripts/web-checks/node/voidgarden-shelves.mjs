/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the bookshelves of the tunnel (themes/voidgarden/worlds/fill/tunnel-books.js and the surface `books` of tsl/tunnel.js):
// what the music does to them, when they draw, and what keeps out of their way. The world runs on the vendored three.js and TSL (nodes
// made, no GPU).
// Run: node voidgarden-shelves.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { tubeWords } from './fixtures/stand-ins.mjs';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);
const { BOOKS, SHELVES, SURFACE_ORDER, wallOf } = await import(`${WEB}tsl/tunnel.js`);
const { createFillKit } = await import(`${WEB}worlds/fill-kit.js`);
const { createWorldRuntime, createModules } = await import(`${WEB}worlds/index.js`);
const { TUBE } = await import(`${WEB}worlds/tunnel.js`);
const { onWall } = await import(`${WEB}worlds/fill/tunnel.js`);
const { HEARD, SHELF, bookShape, boardShape, createShelfMusic, inSight, postShape, shareOf, shelfBand } = await import(`${WEB}worlds/fill/tunnel-books.js`);

const { ok } = cases(process.argv[2]);
const near = (a, b, e, what) => assert.ok(Math.abs(a - b) <= e, `${what}: ${a} against ${b}`);

const { uniforms, own } = tubeWords(T, S);
function visit(word, seed = 7) {
  globalThis.location = { search: `?vg-debug=world:tunnel,tube:land,${word}` };
  const land = { applyWorld() {}, warmWorld: () => [], releaseWorld() {} };
  const ctx = {
    T, S, u: uniforms(), atlas: new T.Texture(), audio: { spectrum: () => S.float(0.3) }, terrain: { height: () => 0, riverX: () => 0 }, land,
    chain: { applyWorld() {}, warmWorld: () => Promise.resolve(), releaseWorld() {} }, scene: new T.Scene(), camera: new T.PerspectiveCamera(),
    gpu: { compile: () => Promise.resolve() }, lib: { own: () => own, vn: () => S.float(0.5) },
  };
  ctx.fill = createFillKit(ctx);
  const rt = createWorldRuntime(ctx, { ...createModules() });
  rt.select('tunnel');
  rt.build(seed);
  return { ctx, rt, mesh: (name) => ctx.fill.live.root.children.find((c) => c.name === name) };
}
const done = () => { delete globalThis.location; };
const frame = ({ z = -100, dt = 1 / 60, events = [], level = 1, bins = null, cues = {}, loud = 0.5 } = {}) => ({
  t: 3, dt, cam: { x: 0, y: 4, z }, budget: { wfx: true }, wfx: true, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, bins,
  u: { time: 3, loud, light: level, bass: 0.5, mid: 0.4, high: 0.3 }, director: { groove: { energy: 0.5 }, sections: 0 }, events, cues,
  motion: level === 1 ? 'full' : level === 0.5 ? 'calm' : 'still',
});

ok('the_spectrum_lies_along_a_shelf_without_a_jump_the_bass_in_its_middle_and_the_next_shelf_half_a_length_further', () => {
  const seen = new Set();
  for (let id = -200; id < 200; id++) {
    const b = shelfBand(id, 4);
    assert.ok(Number.isInteger(b) && b >= 0 && b < HEARD, `band ${b}`);
    seen.add(b);
    assert.ok(Math.abs(b - shelfBand(id + 1, 4)) <= 1, `a step of one band at the most, book ${id}`);
    assert.equal(shelfBand(id, 5), shelfBand(id + HEARD, 4));
    assert.equal(shelfBand(id + HEARD * 2, 4), b);
  }
  assert.equal(seen.size, HEARD, 'every band has its book');
  assert.equal(shelfBand(HEARD, 0), 0);
  assert.ok(shelfBand(HEARD, 1) >= HEARD - 1);
});

ok('a_book_is_out_within_a_tenth_of_a_second_and_takes_three_times_as_long_back_and_comes_to_rest_at_its_level', () => {
  const m = createShelfMusic();
  const bins = new Float32Array(64).fill(0.8);
  let up = 0;
  while (m.heard[5] < 0.72 && up < 1) { m.step(1 / 120, { bins }); up += 1 / 120; }
  assert.ok(up <= 0.13, `out in ${up.toFixed(3)} s`);
  for (let i = 0; i < 240; i++) m.step(1 / 120, { bins });
  near(m.heard[5], 0.8, 0.01, 'at rest');
  let down = 0;
  while (m.heard[5] > 0.08 && down < 3) { m.step(1 / 120, { bins: null }); down += 1 / 120; }
  assert.ok(down > up * 3 && down < 1.2, `back in ${down.toFixed(3)} s`);
});

ok('each_beat_has_the_next_group_and_a_kick_sends_a_light_down_another_third_of_the_shelves', () => {
  const m = createShelfMusic();
  const thirds = [];
  const turns = [];
  for (let k = 0; k < 6; k++) {
    m.step(1 / 60, { events: [{ type: 'beat' }, { type: 'kick', amp: 1 }], camZ: -50 * k });
    turns.push(m.turn % SHELF.groups);
    thirds.push(m.third);
    near(m.front, -50 * k - SHELF.run / 60, 1e-6, 'it starts at the camera');
    for (let i = 0; i < 29; i++) m.step(1 / 60, {});
    near(m.age, 29 / 60, 1e-6, 'the beat\'s age');
    if (k) near(m.gap, 0.5, 0.02, 'the beat before it');
  }
  assert.deepEqual(turns, [1, 2, 3, 0, 1, 2]);
  assert.equal(new Set(thirds).size, 3);
  for (let i = 0; i < 6; i++) assert.notEqual(thirds[i], thirds[i + 1]);
  for (let i = 0; i < 120; i++) m.step(1 / 60, {});
  assert.equal(m.frontE, 0, 'the light has gone out');
});

ok('with_a_cable_the_groups_go_with_its_hits', () => {
  const m = createShelfMusic();
  m.step(1 / 60, { events: [{ type: 'beat' }], push: 'patch' });
  assert.equal(m.turn, 0);
  m.step(1 / 60, { events: [{ type: 'patch' }], push: 'patch' });
  assert.equal(m.turn, 1);
});

ok('muted_or_paused_nothing_new_begins_and_the_books_go_home_and_still_holds_every_number', () => {
  const m = createShelfMusic();
  const bins = new Float32Array(64).fill(0.9);
  for (let i = 0; i < 60; i++) m.step(1 / 60, { bins, events: i % 30 ? [] : [{ type: 'beat' }, { type: 'kick' }] });
  const { turn, third } = m;
  const before = Array.from(m.heard);
  const all = JSON.stringify([before, m.turn, m.age, m.front, m.frontE]);
  m.step(0.5, { bins, events: [{ type: 'beat' }, { type: 'kick' }], level: 0 });
  assert.equal(JSON.stringify([Array.from(m.heard), m.turn, m.age, m.front, m.frontE]), all, 'Still');
  for (let i = 0; i < 180; i++) m.step(1 / 60, { bins, events: [{ type: 'beat' }, { type: 'kick' }], live: false });
  assert.deepEqual([m.turn, m.third], [turn, third]);
  assert.ok(Math.max(...m.heard) < 0.01, 'every book is back');
});

ok('calm_brings_the_books_half_as_far_out', () => {
  const out = (level) => { const m = createShelfMusic(); for (let i = 0; i < 200; i++) m.step(1 / 60, { bins: new Float32Array(64).fill(0.8), level }); return m.heard[3]; };
  near(out(0.5), out(1) / 2, 0.01, 'calm');
});

/** How many of `mesh` a frame draws. */
const drawnOf = (mesh) => (mesh.visible && mesh.geometry.drawRange.count > 0 ? mesh.count : 0);

ok('the_shelves_draw_only_while_one_is_in_sight', () => {
  try {
    const on = visit('tunnel:books');
    on.rt.update(frame());
    on.rt.update(frame());
    const names = ['shelf-books', 'shelf-boards', 'shelf-posts'];
    for (const name of names) assert.ok(drawnOf(on.mesh(name)) > 100, `${name} draws`);
    assert.ok(on.mesh('shelf-books').count >= (SHELVES.rows * SHELVES.ahead) / SHELVES.book);
    const off = visit('tunnel:hex');
    off.rt.update(frame());
    off.rt.update(frame());
    for (const name of names) assert.equal(drawnOf(off.mesh(name)), 0, `${name} draws nothing on another wall`);
  } finally { done(); }
});

ok('what_comes_and_goes_with_the_shelves_keeps_its_count_which_its_build_is_kept_by', () => {
  // (three.js builds a mesh with no instance matrix again when its count passes one)
  const names = ['shelf-books', 'shelf-boards', 'shelf-posts', 'loose-books', 'loose-ink'];
  try {
    const counts = ['tunnel:books', 'tunnel:hex'].map((wall) => {
      const v = visit(wall);
      const made = names.map((name) => v.mesh(name).count);
      for (let i = 0; i < 3; i++) v.rt.update(frame());
      assert.deepEqual(names.map((name) => v.mesh(name).count), made, wall);
      return made;
    });
    assert.deepEqual(counts[0], counts[1]);
    assert.ok(Math.min(...counts[0]) > 1, String(counts[0]));
  } finally { done(); }
});

ok('the_light_at_the_end_takes_another_colour_on_each_beat_and_is_down_before_the_next', () => {
  const m = createShelfMusic();
  const step = (events, more = {}) => m.step(1 / 60, { events, live: true, level: 1, camZ: 0, ...more });
  const hues = [];
  for (let beat = 0; beat < 6; beat++) {
    step([{ type: 'beat' }]);
    for (let i = 0; i < 4; i++) step([]);
    assert.ok(m.glow > 0.7, `up on beat ${beat}: ${m.glow}`);
    hues.push(m.hue);
    for (let i = 0; i < 25; i++) step([]);
    assert.ok(m.glow < 0.35, `down before the next: ${m.glow}`);
  }
  assert.deepEqual(hues, [1, 2, 0, 1, 2, 0]);
  step([{ type: 'beat' }], { live: false });
  assert.equal(m.hue, 0, 'muted, none begins');
  const { glow } = m;
  step([{ type: 'beat' }], { level: 0 });
  assert.equal(m.glow, glow, 'Still');
  const calm = createShelfMusic();
  calm.step(1 / 60, { events: [{ type: 'beat' }], live: true, level: 0.5, camZ: 0 });
  assert.ok(calm.glow <= 0.5, `calm: ${calm.glow}`);
});

ok('the_shelves_run_on_into_a_light_where_they_end_and_no_sky_shows_there', () => {
  try {
    const on = visit('tunnel:books');
    on.rt.update(frame());
    on.rt.update(frame());
    const end = on.mesh('shelf-end');
    assert.equal(drawnOf(end), 1);
    const p = end.geometry.attributes.position;
    let far = 0;
    for (let i = 0; i < p.count; i++) far = Math.max(far, p.getY(i));
    assert.ok(far >= 1.2, `it reaches behind the last shelf all round: ${far}`);
    const off = visit('tunnel:hex');
    off.rt.update(frame());
    off.rt.update(frame());
    assert.equal(drawnOf(off.mesh('shelf-end')), 0, 'none on another wall');
  } finally { done(); }
});

ok('a_visit_s_tables_go_with_it', () => {
  const tables = new Set();
  const { set } = Object.getOwnPropertyDescriptor(T.Texture.prototype, 'needsUpdate');
  const { dispose } = T.Texture.prototype;
  Object.defineProperty(T.Texture.prototype, 'needsUpdate', { configurable: true, set(v) { if (v && this.isDataTexture) tables.add(this); set.call(this, v); } });
  T.Texture.prototype.dispose = function free() { tables.delete(this); dispose.call(this); };
  try {
    const { rt } = visit('tunnel:books');
    const held = [1, 2, 3, 4].map((seed) => { rt.build(seed); rt.update(frame()); rt.update(frame()); return tables.size; });
    assert.ok(held[0] >= 2, 'the shelves have tables');
    assert.equal(held[3], held[1], `after each visit: ${held}`);
  } finally {
    Object.defineProperty(T.Texture.prototype, 'needsUpdate', { configurable: true, set });
    T.Texture.prototype.dispose = dispose;
    done();
  }
});

ok('the_share_of_the_shelves_goes_over_with_the_wall_s_blend', () => {
  const s = { a: BOOKS, b: 2, edge: 1000 };
  assert.equal(shareOf(s, -900), 1);
  near(shareOf(s, -1000), 0.5, 1e-9, 'at the seam');
  assert.equal(shareOf(s, -1100), 0);
  assert.equal(shareOf({ a: 2, b: BOOKS, edge: 1000 }, -1100), 1);
  assert.equal(shareOf({ a: 1, b: 2, edge: 1000 }, -1000), 0);
  assert.ok(inSight({ a: 2, b: BOOKS, edge: 1000 }, -1000 + SHELVES.ahead - 5), 'seen coming');
  assert.ok(!inSight({ a: 2, b: BOOKS, edge: 1000 }, -1000 + SHELVES.ahead + 20));
  assert.ok(inSight(s, -1000), 'and until the last is behind the camera');
  assert.ok(!inSight(s, -1000 - SHELVES.behind - 14));
});

ok('what_runs_along_the_wall_runs_before_the_books_and_on_another_wall_where_it_always_did', () => {
  try {
    const far = (word) => {
      const { ctx, rt } = visit(word);
      rt.update(frame());
      rt.update(frame());
      const w = onWall(ctx.terrain, -160, Math.PI / 2, 1.2);
      return TUBE.a - (w.x - ctx.terrain.flightX(-160) - ctx.terrain.axis.axisX);
    };
    near(far('tunnel:hex,tubeform:round'), 1.2, 0.02, 'on the hex wall');
    near(far('tunnel:books,tubeform:round'), 3.8, 0.02, 'before the books');
  } finally { done(); }
});

ok('the_openings_reach_the_wall_s_numbers_so_the_shelves_make_room_for_them', () => {
  try {
    const { ctx, rt } = visit('tunnel:books,tubewin:on');
    for (let i = 0; i < 4; i++) rt.update(frame());
    const W = wallOf(ctx, TUBE);
    const sh = ctx.terrain.shape;
    const shown = [0, 1, 2].filter((i) => sh.openK[i] > 0);
    assert.ok(shown.length > 0, 'a window is open');
    for (let i = 0; i < 3; i++) {
      const o = W.open[i].value;
      near(o.z, sh.openLen[i] * sh.openK[i], 1e-6, `opening ${i}, its half length`);
      near(o.w, sh.openHalf[i] * sh.openK[i], 1e-6, `opening ${i}, its half angle`);
      if (sh.openK[i] > 0) { near(o.x, sh.openZ[i], 1e-6, 'its depth'); near(o.y, sh.openAng[i], 1e-6, 'its angle'); }
    }
  } finally { done(); }
});

ok('the_wall_has_one_set_of_numbers_for_a_mount_whichever_stage_asks', () => {
  try {
    const { ctx } = visit('tunnel:books');
    assert.equal(wallOf(ctx, TUBE), wallOf(Object.create(ctx), TUBE));
  } finally { done(); }
});

ok('the_book_the_board_and_the_post_are_whole_and_within_their_measures', () => {
  const box = (g) => { g.computeBoundingBox(); return g.boundingBox; };
  for (const [name, g] of [['book', bookShape(T)], ['board', boardShape(T)], ['post', postShape(T)]]) {
    const P = g.attributes.position; const M = g.attributes.normal;
    assert.equal(P.count, g.attributes.part.count, name);
    for (let i = 0; i < P.count; i++) assert.ok(Math.hypot(M.getX(i), M.getY(i), M.getZ(i)) > 0.6, `${name}: a normal at ${i}`);
    assert.ok(Math.max(...g.index.array) < P.count);
  }
  const b = box(bookShape(T));
  assert.deepEqual([b.min.y, b.max.y, b.min.z, b.max.z].map((v) => Math.round(v * 100) / 100), [0, 1, -0.5, 0.5]);
  assert.ok(b.min.x === 0 && b.max.x <= 1);
  assert.equal(SURFACE_ORDER[BOOKS], 'books');
});

console.log(`${n} ok`);
