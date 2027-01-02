/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The stones that circle the centre piece (themes/voidgarden/proto/arc-plan.js `GUEST`, proto/arc-build.js `MOONS`, layers/arc.js `RING`), in plain node: they are there for a part of a song and gone
// again, when the music calls them; they grow out of nothing and go into it; what else is on top does not notice them; on the page's own flights they stay behind the centre piece and out of the
// middle of the picture, and in a room inside its walls. Told from the instances as the layer lays them.
//   node voidgarden-stones.mjs [name]      (`name`: only the cases whose name holds it; SHOW=1 prints what was measured)
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { trackAt } from './fixtures/flown-scene.mjs';
import { framesOf, playLights } from './fixtures/light-songs.mjs';
import { SONGS, part, songNamed, songOf as songOfParts } from './fixtures/rhythm-songs.mjs';
import { songOf, storeOf } from './fixtures/vj-songs.mjs';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { ARC, GUEST = { voice: 'moons', least: 32, most: 64, go: 4 }, NAMES, createArc } = await import(`${VG}proto/arc-plan.js`);
const { createKnown } = await import(`${VG}proto/arc-known.js`);
const { createSongs } = await import(`${VG}vj/songs.js`);
const { createTune } = await import(`${VG}proto/arc-tune.js`);
const { KIND } = await import(`${VG}proto/arc-pieces.js`);
const { BUILDS } = await import(`${VG}proto/arc-build.js`);
const { BALL } = await import(`${VG}proto/arc-ball.js`);
const { MEASURES, moodFor } = await import(`${VG}proto/mood.js`);
const { createLayers } = await import(`${VG}layers.js`);
const { createHeroState } = await import(`${VG}layers/hero.js`);
const { RADIUS, SPONGE_TUBE } = await import(`${VG}worlds/tunnel-sponge.js`);
const { SHOTS, TUBE_SHOTS, createRig } = await import(`${VG}motion.js`);
const T = await import(`${VG}vendor/three.webgpu.js`);
const S = await import(`${VG}vendor/three.tsl.js`);
const { BANDS } = await import(new URL('../../../bins/svolderd/web/core/viz-model.js', import.meta.url).href);

const { ok } = cases(process.argv[2]);
const show = (...what) => { if (process.env.SHOW) console.log(...what); };
const mood = (more = {}) => moodFor({}, { ...Object.fromEntries(MEASURES.map((name) => [name, 0.5])), sure: 1, key: 1, ...more }, 1);
const isGuest = (x) => x.voice === GUEST.voice;

// ------------------------------------------------------------------ when they come: whole made-up songs through the page's own ear
const MADE = [...SONGS.map((name) => [name, songNamed(name)]), ...['edm', 'dense', 'flat'].map((kind) => [`${kind} long`, songOf(kind, { bars: 128 })])];
let wall = 0;
/** What the plan did with a song (`songs`: a browser's store of songs, which remembers it): `share` of the time they were there, `visits` `[{ from, to, by, loud, peak, went }]`, places in beats. */
function heard([name, song], songs = null) {
  const arc = createArc();
  const known = createKnown(songs ? { songs } : {});
  const began = (wall += 1000);
  const out = { name, share: 0, visits: [], kept: [], most: 0 };
  let [all, there, peak, fell] = [0, 0, 0, 0];
  let was = false;
  playLights(framesOf(song), { title: name, each({ t, dt, got, score }) {
    const place = { at: t, length: song.seconds, on: true, now: began + t };
    const p = known.step({ bands: got.bands ?? null, loud: got.raw?.loud ?? 0, events: got.events, score, song: got.song ?? null, place, track: { headline: name, artist: 'x' }, had: arc.kept ?? arc.things.length, guest: arc.visit });
    arc.step({ parts: p, score, seed: 5, at: t, length: song.seconds, count: known.count, guest: known.guest });
    peak = Math.max(peak, p.voices.loud);
    const drop = score.fell.on && score.fell.no !== fell;
    if (drop) fell = score.fell.no;
    const guest = arc.things.find(isGuest) ?? null;
    const on = guest !== null && (guest.left ?? null) === null;
    all += dt;
    if (guest) there += dt;
    if (on && !was) out.visits.push({ since: t, from: score.pos, by: drop ? 'drop' : p.began ? 'part' : 'phrase', loud: p.voices.loud, peak });
    if (!on && was) Object.assign(out.visits.at(-1), { gone: t, to: score.pos, went: p.began ? 'part' : score.beat > 0.5 ? 'phrase' : 'still' });
    was = on;
    const stay = arc.things.filter((x) => !isGuest(x)).map((x) => x.voice);
    if (stay.length > (out.kept.at(-1)?.length ?? 0)) out.kept.push(stay);
    assert.ok(stay.length >= (out.kept.at(-1)?.length ?? 0) && (out.kept.at(-1) ?? []).every((v) => stay.includes(v)), `${name}: something that stays went away`);
    out.most = Math.max(out.most, stay.length);
  } });
  out.share = there / all;
  out.state = known.tell().state;
  known.save();
  show(`${name.padEnd(12)} ${song.seconds.toFixed(0)} s, there ${(out.share * 100).toFixed(0)} %:`, out.visits.map((v) => `${v.from.toFixed(1)}-${v.to?.toFixed(1) ?? 'end'} (${v.by}, ${v.went ?? ''})`).join(' '), '| stay', out.kept.at(-1)?.join(' '));
  return out;
}
let plays = null;
const played = () => (plays ??= MADE.map((made) => heard(made)));

ok('they are a guest: about a quarter of the time over the made-up songs, never half of one, in most of them', () => {
  const all = played();
  const share = all.reduce((sum, x) => sum + x.share, 0) / all.length;
  assert.ok(share > 0.12 && share < 0.33, `there ${(share * 100).toFixed(0)} % of the time`);
  for (const x of all) assert.ok(x.share < 0.45, `${x.name}: ${(x.share * 100).toFixed(0)} %`);
  assert.ok(all.filter((x) => x.visits.length).length >= all.length * 0.6, `in ${all.filter((x) => x.visits.length).length} songs of ${all.length}`);
});

ok('a drop or a part as loud as the song has been calls them, on its beat; they go on a beat too, with a part or a phrase', () => {
  for (const { name, visits } of played()) for (const v of visits) {
    const beat = (pos) => Math.min(pos % 1, 1 - (pos % 1));
    assert.ok(v.by === 'drop' || v.loud > v.peak * 0.85, `${name}: at ${v.from.toFixed(1)} with ${v.loud.toFixed(2)} of ${v.peak.toFixed(2)}`);
    assert.ok(v.by === 'drop' || beat(v.from) < 0.1, `${name}: they come at ${v.from.toFixed(2)}`);
    if (v.to === undefined) continue;
    assert.ok(beat(v.to) < 0.1, `${name}: they go at ${v.to.toFixed(2)}`);
    assert.ok(v.to - v.from >= GUEST.least - 1 && v.to - v.from <= GUEST.most + 17, `${name}: they stay ${(v.to - v.from).toFixed(0)} beats`);
  }
});

ok('where no beat is heard they leave too, and in a slow song after three quarters of a minute', () => {
  const FOUR = 'x...x...x...x...';
  const pads = songOfParts({ bpm: 120, parts: [part('intro', 8, 0.05, { kick: FOUR, deep: 6 }), part('build', 8, 0.08, { to: 0.15, kick: FOUR, snare: 'x.x.x.x.x.x.x.x.' }), part('drop', 4, 0.22, { kick: FOUR, snare: '....x.......x...', deep: 26 }), part('break', 60, 0.2, { deep: 1, chords: [[0, 4, 7], [5, 9, 0]] })] });
  const slow = songOfParts({ bpm: 54, parts: [part('intro', 8, 0.05, { kick: FOUR, deep: 6 }), part('verse', 8, 0.1, { kick: FOUR, deep: 8 }), part('chorus', 20, 0.24, { kick: FOUR, snare: '....x.......x...', deep: 20 })] });
  for (const [name, song, most] of [['a drop and then pads', pads, 40], ['slow', slow, 52]]) {
    const { visits } = heard([name, song]);
    assert.ok(visits.length >= 1, `${name}: they never come`);
    for (const v of visits) assert.ok((v.gone ?? song.seconds) - v.since < most, `${name}: they stay ${((v.gone ?? song.seconds) - v.since).toFixed(0)} s, from ${v.since.toFixed(0)}`);
  }
});

ok('a song heard before has them as often again, also where a phrase or a drop inside a part called them', () => {
  const FOUR = 'x...x...x...x...';
  const even = songOfParts({ bpm: 120, parts: [part('intro', 8, 0.05, { kick: FOUR, deep: 6 }), part('verse', 230, 0.2, { kick: FOUR, snare: '....x.......x...', hat: '..x...x...x...x.', deep: 20 })] });
  for (const [name, song] of [['even', even], ...MADE.filter(([made]) => ['house', 'rock', 'dense long', 'edm long'].includes(made))]) {
    const songs = createSongs({ store: storeOf() });
    const [one, two] = [heard([name, song], songs), heard([name, song], songs)];
    assert.ok(one.visits.length >= (name === 'even' ? 3 : 1), `${name}: ${one.visits.length} visits`);
    assert.equal(two.visits.length, one.visits.length, `${name}: first ${one.visits.map((v) => v.since.toFixed(0))}, then ${two.visits.map((v) => v.since.toFixed(0))}`);
    assert.ok(Math.abs(two.share - one.share) < 0.06, `${name}: ${(one.share * 100).toFixed(0)} % and then ${(two.share * 100).toFixed(0)} %`);
    one.visits.forEach((v, i) => assert.ok(Math.abs(v.since - two.visits[i].since) < 6, `${name}: at ${v.since.toFixed(0)} s, then at ${two.visits[i].since.toFixed(0)}`));
  }
});

ok('five others stay as before, whatever the guest does', () => {
  assert.equal(NAMES.length, ARC.full + 1);
  const all = played();
  assert.ok(all.some((x) => x.most === ARC.full), 'never all five');
  assert.ok(all.every((x) => x.most <= ARC.full && !x.kept.flat().includes(GUEST.voice)));
});

// ------------------------------------------------------------------ how they stand
const hits = (age, no = 4) => [{ age, amp: 1, n: no }];
/** The layer in a place, told what is on top: `draw(things, more)` a frame; the stones as they lie, each `{ own, x, y, z, r }`, `own` its number, `r` how far it reaches, and all pieces' own numbers. */
function stage(world, { tube = null, place = null } = {}) {
  const layers = createLayers(bareGpu(T, S, 'webgpu', { caps: { neighbours: true, maxParticles: 160000 } }), { seed: 5, world: tube ? 'tunnel' : world });
  const { ctx } = layers;
  if (tube) {
    ctx.world.place = place;
    ctx.terrain = { flightX: way, flightY: () => 0, height: () => 9 + (tube.below - 1.6) * tube.b, tube, axis: { axisX: 0, axisY: 9 + tube.below * tube.b } };
  }
  const layer = layers.list.find((l) => l.name === 'arc');
  const bands = { left: new Float32Array(BANDS).fill(0.5), right: new Float32Array(BANDS).fill(0.5) };
  const score = { songs: 7, pos: 100, bps: 2, slip: 0, beat: 1, quiet: false, level: 1, heard: mood(), fell: { no: 0, on: false, beat: 0 }, kicks: hits(0.1), snares: hits(0.1), hats: hits(0.05), tune: createTune() };
  const self = {
    world, ctx, layer, score,
    bass(v) { for (const side of [bands.left, bands.right]) side.fill(v, 0, 40); },
    draw(things, { t = 3, dt = 1 / 60, cam }) {
      ctx.score = score;
      const plan = ctx.arc.step;
      ctx.arc.step = () => {};
      ctx.arc.things.splice(0, 9, ...things);
      layer.update({ dt, u: { time: t }, cam, live: { bands, raw: { loud: 0.6 } }, events: [], track: null, place: null, director: { world: 1 } });
      ctx.arc.step = plan;
      const { great, pieces } = layer.solid();
      const { array } = great.mesh.geometry.attributes.pA.data;
      const all = Array.from({ length: great.count }, (_, i) => ({ ...great.at(i), own: array[i * 32 + 3] }));
      // (of a ball of two halves its middle, of a gyroscope its outermost ring)
      const stones = all.filter((p, i) => p.kind !== KIND.shell && !(p.kind === KIND.ring && i % 3)).map((p) => ({ own: p.own, x: p.x, y: p.y, z: p.z, r: p.kind === KIND.drop ? p.hx * 2 : Math.max(p.hx, p.hy, p.hz) }));
      const ball = layer.solid().ball;
      if (ball.count) { const { at, r } = ball.uniforms; stones.push({ own: 'ball', x: at.value.x, y: at.value.y, z: at.value.z, r: r.value }); }
      return { stones, laid: [...pieces, great].map((some) => [...some.mesh.geometry.attributes.pA.data.array.subarray(0, some.count * 32)]), counts: [pieces[0].count + pieces[1].count, great.count, layer.probe().threads] };
    },
  };
  layer.build(5);
  return self;
}
const thing = (voice, step = 0, more = {}) => ({ voice, step, came: 0, key: 1, front: false, left: null, ...more });
/** The stones on the picture: how far from its middle (1 at its edge, across and up), how far they reach in halves of its height, how far off they are. */
const v = new T.Vector3();
function seen(camera, p) {
  v.set(p.x, p.y, p.z).sub(camera.position);
  const far = v.length();
  const tan = Math.tan((camera.fov * Math.PI) / 360);
  v.applyQuaternion(camera.quaternion.clone().invert());
  const deep = -v.z;
  return { x: v.x / Math.max(deep, 0.01) / tan / camera.aspect, y: v.y / Math.max(deep, 0.01) / tan, r: p.r / Math.max(deep, 0.01) / tan, far, deep };
}

/** The places: the shots of its flights, and for a room its half width and height, how far under its middle the flight keeps, and the walls where they are farther off than the flight's own. */
const PLACES = {
  ground: { shots: SHOTS }, space: { shots: SHOTS }, sky: { shots: SHOTS }, mirror: { shots: SHOTS },
  library: { shots: TUBE_SHOTS, place: 'library', tube: { a: 11, b: 6.2, below: 0.2, holdX: 5.5 } },
  tunnel: { shots: TUBE_SHOTS, tube: { a: 34, b: 22, below: 0.55, holdX: 17 } },
  'carved tunnel': { shots: TUBE_SHOTS, tube: SPONGE_TUBE, wall: { a: RADIUS, b: RADIUS } },
};
const way = (z) => 10 * Math.sin(z / 54) + 4 * Math.sin(z / 21);

ok('they grow out of nothing and go into it, and nothing else changes for it', () => {
  for (const world of ['ground', 'space', 'library', 'tunnel', 'carved tunnel']) for (const step of [0, 1, 2]) {
    const st = stage(world, PLACES[world]);
    const cam = { x: PLACES[world].tube ? way(-120) : 0, y: 9, z: -120 };
    st.ctx.camera.position.set(cam.x, cam.y, cam.z);
    st.ctx.camera.aspect = 16 / 9;
    st.ctx.camera.updateMatrixWorld();
    const others = [thing('rows'), thing('bows', 1), thing('sparks')];
    const guest = thing(GUEST.voice, step, { came: 104, left: null });
    const [came, left, end] = [104, 144, 144 + GUEST.go];
    let had = new Map();
    let whole = 0;
    let [first, last] = [null, null];
    for (let f = 0; ; f++) {
      const pos = came + (f / 60) * 2;
      if (pos >= end) break;
      st.score.pos = pos;
      guest.left = pos >= left ? left : null;
      const { stones, laid } = st.draw([...others, guest], { t: pos / 2, cam });
      const now = new Map(stones.map((p) => [p.own, seen(st.ctx.camera, p).r]));
      const most = Math.max(0, ...now.values());
      first ??= most;
      last = most;
      whole = Math.max(whole, most);
      // (the quickest: one that sets while it steps, in a sixtieth of a second)
      if (f) for (const own of new Set([...now.keys(), ...had.keys()])) assert.ok(Math.abs((now.get(own) ?? 0) - (had.get(own) ?? 0)) < 0.09, `${world}-${step}: a stone jumps from ${had.get(own)?.toFixed(3)} to ${now.get(own)?.toFixed(3)} at ${(pos - came).toFixed(2)}`);
      had = now;
      if (f % 97 === 0) {
        const bare = st.draw(others, { t: pos / 2, dt: 0, cam }).laid;
        bare.forEach((list, k) => assert.deepEqual(laid[k].slice(0, list.length), list, `${world}-${step}: something else lies elsewhere for them`));
      }
    }
    assert.ok(whole > 0.04, `${world}-${step}: they are hardly there, ${whole.toFixed(3)}`);
    assert.ok(first < 0.012 && last < 0.012, `${world}-${step}: they come at ${first.toFixed(3)} and go at ${last.toFixed(3)} of half the picture`);
  }
});

/** How far each stone goes in the picture from one drawing to the next, in halves of its height, at the most; those that are hardly there do not count. */
function farthest(had, now) {
  let most = 0;
  for (const [own, p] of now) { const o = had.get(own); if (o && Math.min(o.r, p.r) > 0.02) most = Math.max(most, Math.hypot((p.x - o.x) * (16 / 9), p.y - o.y)); }
  return most;
}
const placed = (st, stones) => new Map(stones.map((p) => [p.own, seen(st.ctx.camera, p)]));

ok('a drop calls them, all play as one and then by turns, and they step on from where they are', () => {
  for (const world of ['space', 'ground']) for (const biggest of [4, 8]) for (const step of [0, 1]) {
    const st = stage(world);
    st.ctx.camera.position.set(0, 9, -120);
    st.ctx.camera.aspect = 16 / 9;
    st.ctx.camera.updateMatrixWorld();
    let had = null;
    for (let f = 0; f < 30 * 30; f++) {
      const since = f / 30;
      st.score.pos = 106 + since; // (it falls in the middle of a bar)
      st.ctx.arc.unison = since < biggest ? 1 : 0;
      st.ctx.arc.answer = since >= biggest && since < biggest + 16 ? 1 : 0;
      const now = placed(st, st.draw([thing('waves'), thing(GUEST.voice, step, { came: 106 })], { t: st.score.pos / 2, cam: { x: 0, y: 9, z: -120 } }).stones);
      if (had) assert.ok(farthest(had, now) < 0.22, `${world}-${step}: a stone jumps ${farthest(had, now).toFixed(2)} half pictures at beat ${since.toFixed(2)}`);
      had = now;
    }
    st.ctx.arc.unison = 0; st.ctx.arc.answer = 0;
  }
});

ok('they follow a quick turn of the view without a jump, and are in their place at once where it is cut', () => {
  const st = stage('space');
  const { camera } = st.ctx;
  camera.aspect = 16 / 9;
  st.score.pos = 113.9;
  const cam = { x: 0, y: 9, z: -120 };
  const look = (yaw) => { camera.position.set(0, 9, -120); camera.rotation.set(0, yaw, 0); camera.updateMatrixWorld(); return st.draw([thing(GUEST.voice, 0, { came: 0 })], { t: 3, cam }).stones; };
  // (where a stone is, seen from the eye: a turning view must not move it back and forth)
  const way = (stones) => new Map(stones.map((p) => [p.own, Math.atan2(p.x, -(p.z + 120))]));
  let had = way(look(0));
  const turn = (65 * Math.PI) / 180 / 60;
  let inside = 0;
  for (let f = 1; f < 240; f++) {
    const stones = look(-f * turn);
    const now = way(stones);
    for (const [own, a] of now) { const by = Math.abs(((a - had.get(own) + Math.PI * 3) % (Math.PI * 2)) - Math.PI); assert.ok(by < turn * 4, `a stone turns ${((by * 180) / Math.PI).toFixed(1)} degrees in a picture, ${(f / 60).toFixed(2)} s on`); }
    for (const p of placed(st, stones).values()) inside += Math.abs(p.x) - p.r / camera.aspect < 1 / 3 && Math.abs(p.y) - p.r < 1 / 3;
    had = now;
  }
  assert.ok(inside < 240 * 3 * 0.1, `${inside} of ${239 * 3} are in the middle while it turns`);
  const at = [...placed(st, look(0)).values()];
  for (let f = 0; f < 60; f++) look(0);
  const rest = [...placed(st, look(0)).values()];
  const cut = [...placed(st, look(Math.PI * 0.6)).values()];
  cut.forEach((p, i) => assert.ok(Math.hypot(p.x - rest[i].x, p.y - rest[i].y) < 0.02, `after a cut one is at ${p.x.toFixed(2)} ${p.y.toFixed(2)}, not at ${rest[i].x.toFixed(2)} ${rest[i].y.toFixed(2)}`));
  assert.equal(at.length, rest.length);
});

const Y = new T.Vector3(0, 1, 0);
/** The page's own flights through a place with the stones there: the numbers of every picture. `falls`: the second in which the build becomes a drop, and the camera dives. */
function flights(world, falls = null, body = null, aspect = 16 / 9, some = [0, 1]) {
  const got = { world, pictures: 0, stones: 0, cut: 0, over: 0, covers: 0, middle: 0, most: 0, mean: 0, near: Infinity, out: 0, wall: 0 };
  const { shots, tube = null, wall = tube } = PLACES[world];
  const sizes = [];
  for (const shot of some.length > 1 ? shots : shots.slice(0, 2)) for (const step of some) {
    const st = stage(world, PLACES[world]);
    const { ctx } = st;
    const { camera } = ctx;
    const rig = createRig({ seed: 5, force: { shot, cut: false, fly: 'now' } });
    const hero = createHeroState(5 + step);
    camera.aspect = aspect;
    const [right, up, fwd] = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
    for (let f = 0; f < 360; f++) {
      const [dt, t] = [1 / 30, f / 30];
      const m = trackAt(t, dt);
      const director = { ...m.director, section: (falls === null ? step : t > falls) ? 'drop' : 'build', sections: falls !== null && t > falls ? 2 : 1, hits: [0, 0, 0] };
      const { u, cam } = rig.step(dt, { motion: 'full', features: m.features, cues: { volume: 0.5 }, director, events: m.events, aspect: camera.aspect, terrain: ctx.terrain });
      camera.position.set(cam.x, cam.y, cam.z);
      camera.up.copy(Y);
      camera.lookAt(cam.lookX, cam.lookY, cam.lookZ);
      camera.rotateZ(cam.roll);
      camera.fov = Math.min(cam.fov, 120);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      camera.matrixWorld.extractBasis(right, up, fwd);
      fwd.negate();
      const live = hero.step({ dt, sdt: dt, u: { ...u, light: 1, calm: 0 }, terrain: ctx.terrain, director, events: m.events, cam: { ...cam, aspect: camera.aspect, right: right.toArray(), up: up.toArray(), forward: fwd.toArray() } });
      ctx.hero = { ...ctx.hero, at: { x: live.pos[0], y: live.pos[1], z: live.pos[2], size: live.hs } };
      st.score.pos = 100 + t * 2;
      // (the stones here, the one ball in a run of its own)
      const drawn = st.draw([thing(GUEST.voice, step, { came: 0, ...(body && { body }) })], { t, dt, cam }).stones;
      const stones = drawn.filter((p) => (p.own === 'ball') === (body === 'mirror'));
      if (f < 45) continue;
      const centre = seen(camera, { ...ctx.hero.at, r: live.hs });
      const there = live.hs > 0.3 && centre.deep > 1 && Math.abs(centre.x) < 1 && Math.abs(centre.y) < 1;
      got.pictures++;
      for (const p of stones) {
        const s = seen(camera, p);
        got.stones++;
        got.cut += Math.abs(s.x) + s.r / camera.aspect > 1.001;
        const inside = s.deep > 0 && Math.abs(s.x) - s.r / camera.aspect < 1 / 3 && Math.abs(s.y) - s.r < 1 / 3;
        got.middle += inside;
        got.over += inside && (there ? s.deep < centre.deep : s.far < 15);
        got.covers += there && Math.hypot((s.x - centre.x) * camera.aspect, s.y - centre.y) < s.r + centre.r && s.deep - p.r / 2 < centre.deep;
        if (s.deep > 0 && Math.abs(s.x) < 1 + s.r && Math.abs(s.y) < 1 + s.r) { sizes.push(s.r); got.near = Math.min(got.near, s.far - p.r); } else got.out++;
        if (tube) {
          const [x, y] = [(Math.abs(p.x - way(p.z)) + p.r * 0.85) / wall.a, (Math.abs(p.y - ctx.terrain.axis.axisY) + p.r * 0.85) / wall.b];
          got.wall = Math.max(got.wall, st.ctx.world.place ? Math.max(x, y) : Math.hypot((Math.abs(p.x - way(p.z)) + p.r * 0.6) / wall.a, (Math.abs(p.y - ctx.terrain.axis.axisY) + p.r * 0.6) / wall.b));
        }
      }
    }
  }
  sizes.sort((a, b) => a - b);
  got.most = sizes.at(-1);
  got.mean = sizes[sizes.length >> 1];
  show(`${world.padEnd(13)} largest ${(got.most * 100).toFixed(1)} % of the height, half of them over ${(got.mean * 100).toFixed(1)} %, nearest ${got.near.toFixed(1)} m, before the centre piece or in it ${(got.covers / got.stones * 100).toFixed(2)} %, before it in the middle third ${(got.over / got.stones * 100).toFixed(2)} %, in the middle third at all ${(got.middle / got.stones * 100).toFixed(1)} %, out of the picture ${(got.out / got.stones * 100).toFixed(1)} %, to the wall ${got.wall.toFixed(2)}`);
  return got;
}

ok('no stone fills the picture as the camera dives over open ground with a drop', () => {
  for (const world of ['ground', 'mirror']) {
    const got = flights(world, 5);
    assert.ok(got.most < 0.3, `${world}: one is ${(got.most * 100).toFixed(0)} % of the picture's height`);
  }
});

ok('on the page\'s own flights none passes before the centre piece in the middle third of the picture, and none stands large in the foreground', () => {
  for (const world of Object.keys(PLACES)) {
    const got = flights(world);
    assert.equal(got.over, 0, `${world}: ${got.over} of ${got.stones} are before the centre piece in the middle of the picture`);
    assert.ok(got.covers / got.stones < 0.002, `${world}: ${got.covers} of ${got.stones} cover the centre piece`);
    assert.ok(got.most < 0.3, `${world}: one is ${(got.most * 100).toFixed(0)} % of the picture's height`);
    assert.ok(got.near > 16, `${world}: one is ${got.near.toFixed(1)} m from the eye`);
    assert.ok(got.mean > 0.05 && got.mean < 0.16, `${world}: half of them are over ${(got.mean * 100).toFixed(0)} % of the picture's height`);
    // (a room may be too narrow for a way round it: there they pass behind the centre piece)
    assert.ok(got.middle / got.stones < (PLACES[world].tube ? 0.4 : 0.09), `${world}: ${(got.middle / got.stones * 100).toFixed(0)} % are in the middle third`);
    assert.ok(got.out / got.stones < 0.08, `${world}: ${(got.out / got.stones * 100).toFixed(0)} % are out of the picture`);
    assert.ok(got.wall < 1.02, `${world}: one stands in the wall, ${got.wall.toFixed(2)}`);
  }
});

ok('on the page\'s own flights the one ball stands beside the centre piece in the open, never in front of it in the middle, and in the picture', () => {
  for (const world of ['ground', 'space', 'sky', 'mirror']) {
    const got = flights(world, null, 'mirror');
    assert.equal(got.over, 0, `${world}: ${got.over} of ${got.stones} are before the centre piece in the middle of the picture`);
    assert.ok(got.covers / got.stones < 0.02, `${world}: ${got.covers} of ${got.stones} cover the centre piece`);
    assert.ok(got.most < 0.33 && got.mean > 0.2, `${world}: ${(got.mean * 100).toFixed(0)} to ${(got.most * 100).toFixed(0)} % of the picture's height`);
    assert.ok(got.out / got.stones < 0.08, `${world}: ${(got.out / got.stones * 100).toFixed(0)} % are out of the picture`);
  }
});

ok('on a picture narrower than it is high the one ball is whole, in the open and in a room', () => {
  for (const world of ['space', 'library']) for (const [wide, high] of [[390, 844], [768, 1024]]) {
    const got = flights(world, null, 'mirror', wide / high, [0]);
    assert.equal(got.cut, 0, `${world} at ${wide}x${high}: cut at a side in ${got.cut} of ${got.stones} pictures`);
  }
});

// ------------------------------------------------------------------ what they are made of
const { arcAsked } = await import(`${VG}proto/index.js`);
const DANCE = { dense: 0.85, tempo: 0.9, loud: 0.85, bass: 0.6, bright: 0.5, hum: 0.3, tune: 0.3, minor: 0.5 };
const CALM = { dense: 0.15, tempo: 0.2, loud: 0.3, bass: 0.6, bright: 0.4, hum: 0.8, tune: 0.7, minor: 0.5 };
const kindsOf = (st, cam, more = {}) => { const { great, ball } = st.layer.solid(); st.draw([thing(GUEST.voice, 0, { came: 0, ...more })], { cam }); return [...new Set([...Array.from({ length: great.count }, (_, i) => great.at(i).kind), ...(ball.count ? [KIND.mirror] : [])])]; };
/** Where the ball is in the picture (../layers/arc.js `ballNow`). */
const ctxBall = (st) => { st.ctx.camera.updateMatrixWorld(); return st.ctx.arc.ball(); };
const eye = (st, world) => { const cam = { x: PLACES[world]?.tube ? way(-120) : 0, y: 9, z: -120 }; st.ctx.camera.position.set(cam.x, cam.y, cam.z); st.ctx.camera.aspect = 16 / 9; st.ctx.camera.updateMatrixWorld(); return cam; };

ok('every place has at least three bodies for them, no two alike, and the address can ask for one', () => {
  for (const [place, { moons }] of Object.entries(BUILDS)) {
    assert.ok(moons.length >= 3 && new Set(moons).size === moons.length, `${place}: ${moons}`);
    // (the ball of mirrors is none of them, and three are left where the crystals are not the song's)
    assert.ok(!moons.includes('mirror') && moons.filter((name) => name !== 'crystal').length >= 3, `${place}: ${moons}`);
  }
  for (const body of ['mirror', ...new Set(Object.values(BUILDS).flatMap((b) => b.moons))]) assert.deepEqual([arcAsked(`?vg-debug=arc:moons-${body}`)?.voice, arcAsked(`?vg-debug=arc:moons-${body}`)?.body], ['moons', body]);
  assert.equal(arcAsked('?vg-debug=arc:rows-mirror'), null);
  assert.equal(arcAsked('?vg-debug=arc:moons-1').step, 1);
});

ok('no music, no place and no form of theirs brings a ball of mirrors: it is there only where the plan has one', () => {
  for (const world of ['ground', 'space', 'grid', 'sky', 'mirror', 'library']) {
    const st = stage(world, PLACES[world] ?? {});
    const cam = eye(st, world);
    for (const song of [DANCE, CALM, {}]) for (let i = 0; i < 8; i++) {
      st.layer.build(i * 3.7 + 1);
      st.score.heard = mood(song);
      for (let step = 0; step < 7; step++) assert.ok(!kindsOf(st, cam, { step }).includes(KIND.mirror), `${world}, visit ${i}, form ${step}`);
    }
    kindsOf(st, cam, { body: 'mirror' });
    assert.equal(st.ctx.arc.ring, 'mirror', world);
  }
});

ok('the one ball of mirrors turns slowly and goes on with every beat, and none of its mirrors is too small for the picture', () => {
  const st = stage('space');
  const cam = eye(st, 'space');
  const { ball, great } = st.layer.solid();
  const at = Array.from({ length: 240 }, (_, f) => {
    st.score.pos = 112 + f / 30;
    st.draw([thing(GUEST.voice, 0, { came: 0, body: 'mirror' })], { cam, t: st.score.pos / 2, dt: 1 / 60 });
    const { y, w } = ball.uniforms.q.value;
    assert.ok(ball.count === 1 && great.count === 0, `${ball.count} balls and ${great.count} other bodies`);
    return 2 * Math.atan2(y, w);
  });
  const by = (a, b) => ((b - a) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
  const steps = Array.from({ length: 8 }, (_, k) => [by(at[k * 30], at[Math.min(k * 30 + 12, 239)]), by(at[k * 30 + 14], at[Math.min(k * 30 + 29, 239)])]);
  for (const [first, rest] of steps) assert.ok(first > 0.2 && first < 0.5 && rest > 0 && rest < 0.12, `it turns ${first.toFixed(2)} with the beat and ${rest.toFixed(2)} after it`);
  // at 1725 by 970, what the middle of it shows of one mirror
  const size = ctxBall(st).size;
  assert.ok(size > 0.2 && (size * 485 * 2 * Math.PI) / BALL.round > 4, `${size} of half the height`);
});

ok('in a room the ball comes to the eye, stands beside the centre piece and has the focus; in the open it does neither', () => {
  for (const [world, near] of [['library', true], ['space', false], ['ground', false]]) {
    const st = stage(world, PLACES[world] ?? {});
    const cam = eye(st, world);
    st.ctx.hero = { at: { x: 0, y: 0, z: 0, size: 1.5 } };
    const ahead = new T.Vector3(0, 0, -20).applyQuaternion(st.ctx.camera.quaternion).add(st.ctx.camera.position);
    Object.assign(st.ctx.hero.at, { x: ahead.x, y: ahead.y, z: ahead.z });
    st.score.pos = 112;
    for (let f = 0; f < 90; f++) st.draw([thing(GUEST.voice, 0, { came: 0, body: 'mirror' })], { cam, t: f / 30, dt: 1 / 30 });
    const b = ctxBall(st);
    const hero = 1.5 / (20 * Math.tan((st.ctx.camera.fov * Math.PI) / 360));
    if (near) {
      assert.ok(b.size > 0.4 && st.ctx.ballFocus?.k > 0.9 && Math.abs(st.ctx.ballFocus.far - b.far) < 2, `${world}: ${b.size} of half the height, focus ${JSON.stringify(st.ctx.ballFocus)}`);
      assert.ok(Math.abs(b.x) * st.ctx.camera.aspect - b.size > hero - 0.02, `${world}: it covers part of the centre piece (${b.x} across, ${b.size} large, the piece ${hero})`);
    } else assert.ok(b.size < 0.33 && st.ctx.ballFocus === null, `${world}: ${b.size}, focus ${JSON.stringify(st.ctx.ballFocus)}`);
  }
});

ok('they throw spots of light on the ground and on a room\'s walls, which jump with the kick, and nothing in the open air', () => {
  const spots = (st, world, no, since) => {
    const cam = eye(st, world);
    st.score.kicks = [{ age: since / st.score.bps, amp: 1, n: no }];
    st.score.pos = 112;
    st.draw([thing(GUEST.voice, 0, { came: 0, body: 'mirror' })], { cam, t: 3 });
    const un = st.ctx.air.uniforms;
    return ['x', 'y', 'z'].map((k) => ({ x: un.arcLampX.value[k], y: un.arcLampY.value[k], z: un.arcLampZ.value[k], light: un.arcLampC.reduce((a, c) => a + c.value[k], 0) }));
  };
  for (const world of ['ground', 'library', 'space']) {
    const st = stage(world, PLACES[world] ?? {});
    const [a, b] = [spots(st, world, 4, 2), spots(st, world, 5, 2)];
    if (world === 'space') { assert.ok(a.every((p) => p.light < 1e-6)); continue; }
    assert.ok(a.filter((p) => p.light > 0.05).length === 3, `${world}: ${a.map((p) => p.light.toFixed(2))}`);
    for (const p of a) {
      if (world === 'ground') assert.ok(Math.abs(p.y - Math.max(st.ctx.terrain.height(p.x, p.z), 0)) < 0.5, `a spot ${p.y.toFixed(1)} m up`);
      else { const { a: wide, b: high } = PLACES[world].tube; const off = Math.hypot((p.x - way(p.z)) / wide, (p.y - st.ctx.terrain.axis.axisY) / high); assert.ok(off > 0.85 && off < 1.05, `a spot at ${off.toFixed(2)} of the way to the wall`); }
    }
    const far = (x, y) => Math.min(...y.map((p) => Math.hypot(p.x - x.x, p.y - x.y, p.z - x.z)));
    assert.ok(a.filter((p) => far(p, b) > 3).length >= 2, `${world}: they stay where they are`);
    // (from one picture to the next they fly there)
    const c = spots(st, world, 5, 0);
    for (const p of a) assert.ok(far(p, c) < 0.8, `${world}: a spot is suddenly elsewhere`);
  }
});

ok('the spots stay lit when other things light their own lamps', () => {
  for (const world of ['ground', 'library']) for (const step of [0, 1, 2]) {
    const st = stage(world, PLACES[world]);
    const cam = eye(st, world);
    const un = st.ctx.air.uniforms;
    const lamps = () => ['x', 'y', 'z', 'w'].map((k) => ({ x: un.arcLampX.value[k], y: un.arcLampY.value[k], z: un.arcLampZ.value[k], light: un.arcLampC.reduce((sum, c) => sum + c.value[k], 0) })).filter((p) => p.light > 1e-6);
    let others = 0;
    for (let f = 0; f < 8 * 30; f++) {
      const pos = 112 + f / 15;
      st.score.pos = pos;
      const [kick, snare] = [Math.floor(pos / 2), Math.floor((pos - 1) / 2)]; // (one after the other)
      st.score.kicks = [{ age: (pos - kick * 2) / 2, amp: 1, n: kick }];
      st.score.snares = [{ age: (pos - 1 - snare * 2) / 2, amp: 1, n: snare }];
      const balls = thing(GUEST.voice, 0, { came: 0, body: 'mirror' });
      st.draw([balls], { cam, t: pos / 2 });
      const alone = lamps();
      st.draw([thing('rows', step, { front: true }), thing('bows', step, { front: true }), balls], { cam, t: pos / 2, dt: 0 });
      const all = lamps();
      for (const p of alone) { const same = all.find((o) => Math.hypot(o.x - p.x, o.y - p.y, o.z - p.z) < 0.01); assert.ok(same && Math.abs(same.light - p.light) < 1e-6, `${world}-${step}: a spot is out at beat ${(pos - 112).toFixed(2)}`); }
      others += all.length > 3;
    }
    if (step === 0) assert.ok(others > 20, `${world}: nothing else lights a lamp`);
  }
});

ok('two visits running never bring the same body, also in a scene whose crystals are not the song\'s', () => {
  const kinds = (st, cam, step) => kindsOf(st, cam, { step }).filter((k) => k !== KIND.shell).join();
  let bare = 0;
  for (const world of ['ground', 'space', 'sky', 'grid', 'mirror', 'data', 'underwater']) {
    const st = stage(world);
    const cam = eye(st, world);
    for (let i = 0; i < 12; i++) {
      st.layer.build(i * 3.7 + 1);
      st.score.heard = mood([DANCE, CALM, {}][i % 3]);
      const row = Array.from({ length: 7 }, (_, step) => kinds(st, cam, step));
      if (!row.includes(String(KIND.crystal))) bare++;
      row.slice(1).forEach((k, j) => assert.notEqual(k, row[j], `${world}, visit ${i}: ${row.join(' ')}`));
    }
  }
  assert.ok(bare > 20, `only ${bare} scenes without the song's crystals`);
});

ok('the ball stands on the side away from the sun from its first picture, and does not cross over the centre piece', () => {
  for (const sun of [1, -1]) for (const world of ['space', 'ground']) {
    const st = stage(world);
    const cam = eye(st, world);
    st.ctx.shading.env.sunDir.value.set(sun, 0.3, 0).normalize();
    const across = Array.from({ length: 30 }, (_, f) => {
      st.score.pos = 112 + f / 30;
      st.draw([thing(GUEST.voice, 0, { came: 0, body: 'mirror' })], { cam, t: f / 60, dt: 1 / 60 });
      return ctxBall(st).x;
    });
    assert.ok(across.every((x) => x * sun < -0.1), `${world}, sun on the ${sun > 0 ? 'right' : 'left'}: ${across.filter((_, f) => f % 5 === 0).map((x) => x.toFixed(2))}`);
  }
});

ok('a picture with no width for a moment does not leave the ball nowhere for good', () => {
  const st = stage('library', PLACES.library);
  const cam = eye(st, 'library');
  const ahead = new T.Vector3(0, 0, -20).add(st.ctx.camera.position);
  st.ctx.hero = { at: { x: ahead.x, y: ahead.y, z: ahead.z, size: 1.5 } };
  const frame = (f) => { st.score.pos = 112 + f / 30; st.draw([thing(GUEST.voice, 0, { came: 0, body: 'mirror' })], { cam, t: f / 60, dt: 1 / 60 }); };
  for (let f = 0; f < 30; f++) frame(f);
  st.ctx.camera.aspect = 0;
  frame(30);
  st.ctx.camera.aspect = 16 / 9;
  for (let f = 31; f < 60; f++) frame(f);
  const { x, y, size } = ctxBall(st);
  assert.ok([x, y, size].every(Number.isFinite), `at ${x}, ${y}, ${size} large`);
});

ok('balls of glass come to calm music and not to a dance song, and their fire is as bright as the bass', () => {
  for (const world of ['ground', 'space', 'sky']) {
    const st = stage(world);
    const cam = eye(st, world);
    const comes = (song) => Array.from({ length: 24 }, (_, i) => { st.layer.build(i * 3.7 + 1); st.score.heard = mood(song); return kindsOf(st, cam).includes(KIND.glass); }).filter(Boolean).length;
    const [calm, dance] = [comes(CALM), comes(DANCE)];
    assert.ok(calm >= 12 && dance === 0, `${world}: ${calm} of 24 visits of a calm song, ${dance} of a dance song`);
  }
  const st = stage('space');
  const cam = eye(st, 'space');
  const { great } = st.layer.solid();
  const fire = (bass) => { for (let f = 0; f < 60; f++) { st.bass(bass * (0.3 + 0.7 * (f / 60))); st.score.pos = 113.5; st.draw([thing(GUEST.voice, 0, { came: 0, body: 'glass' })], { cam }); } return great.mesh.geometry.attributes.pA.data.array[26]; };
  const [none, full] = [fire(0), fire(0.9)];
  assert.ok(full > none * 2.5, `${none.toFixed(2)} without bass, ${full.toFixed(2)} with it`);
});

ok('a gyroscope is three rings inside each other, and with every beat another of them steps on', () => {
  const st = stage('grid');
  const cam = eye(st, 'grid');
  const { great } = st.layer.solid();
  const rings = (pos) => {
    st.score.pos = pos;
    st.draw([thing(GUEST.voice, 1, { came: 0, body: 'gyro' })], { cam, t: 3 });
    const { array } = great.mesh.geometry.attributes.pA.data;
    return { count: great.count, first: [0, 1, 2].map((i) => ({ q: [...array.subarray(i * 32 + 4, i * 32 + 8)], x: array[i * 32], wide: array[i * 32 + 8] })) };
  };
  const { count, first } = rings(113);
  assert.ok(count <= 15 && count % 3 === 0, `${count} rings`);
  assert.ok(first[0].wide > first[1].wide * 1.15 && first[1].wide > first[2].wide * 1.15 && first.every((r) => r.x === first[0].x));
  // (how far a ring has turned against the one it hangs in: the outermost against the world)
  const times = ([ax, ay, az, aw], [bx, by, bz, bw]) => [-ax * bw + aw * bx - ay * bz + az * by, -ay * bw + aw * by - az * bx + ax * bz, -az * bw + aw * bz - ax * by + ay * bx, aw * bw + ax * bx + ay * by + az * bz]; // a turned back, then b
  const own = (list) => list.map((r, i) => (i ? times(list[i - 1].q, r.q) : r.q));
  const turned = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(times(a, b)[3])));
  const steps = Array.from({ length: 6 }, (_, k) => { const [a, b] = [own(rings(113 + k + 0.001).first), own(rings(113 + k + 0.98).first)]; return a.map((q, i) => turned(q, b[i])); });
  for (const [k, by] of steps.entries()) { const most = Math.max(...by); assert.ok(most > 0.8 && by.filter((a) => a > 0.05).length === 1, `beat ${k}: ${by.map((a) => a.toFixed(2))}`); }
  assert.deepEqual(steps.slice(0, 3).map((by) => by.indexOf(Math.max(...by))).sort(), [0, 1, 2]);
});

console.log(`voidgarden-stones: ${n} cases`);
