/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The builds of the giant garden and of the sea (themes/voidgarden/proto/garden*.js, sea-*.js, kind-sea2.js) in plain node: which one a visit gets, by
// its seed and by the music; the proportions and what in the music brings each; the swarm (proto/swarm.js) both play with, over made-up songs with the
// real director, VJ and rhythm; and, drawn, that only what stands is drawn, that one build becomes the other and back, and that nothing is in the
// camera's way in any build, at any stage of the change and in any act.
//   node voidgarden-forms4.mjs [word ...]      (the cases whose names hold one of the words; all with none, about four minutes)
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

// (the page's modules read the address once: a place drawn as in the page has a process of its own)
const drawn = process.env.FORMS_DRAWN ?? null;
if (drawn === 'garden') globalThis.location = { search: '?vg-debug=land:garden' };
if (drawn === 'sea') globalThis.location = { search: '?vg-debug=world:sea2' };
const { playRhythm, songNamed } = await import('./fixtures/rhythm-songs.mjs');
const { actsStand, apart, beginsEvenly, followsTheMusic, heardIn, keepsStill, mean, music, nothing, seedFor, seedsOf: seeds, songs } = await import('./fixtures/forms-of.mjs');
const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { pairOf } = await import(`${VG}proto/forms.js`);
const { MEASURES, moodFor } = await import(`${VG}proto/mood.js`);
const { createScore } = await import(`${VG}proto/score.js`);
const { mulberry } = await import(`${VG}rng.js`);
const gardenPlan = await import(`${VG}proto/garden-plan.js`);
const seaForms = await import(`${VG}proto/sea-forms.js`);
const PLACES = {
  garden: {
    ...gardenPlan, ...await import(`${VG}proto/garden-play.js`), sizes: (seed, mood) => gardenPlan.planOf(mulberry(seed), ['grass', 'caps'], mood),
    room: () => ({ eye: [1.5, -1], z: 0, side: 13, low: -3.8, high: 13, wide: 0.55 }),
  },
  sea: {
    ...seaForms, ...await import(`${VG}proto/sea-play.js`), sizes: (seed, mood) => seaForms.sizesOf(mood, mulberry(seed)),
    room: (form) => ({ eye: [0, 0], z: 0, swing: 0.4, low: -9, high: 28, flocks: seaForms.schoolsOf(form, mulberry(3)), ...seaForms.SWIM[form] }),
  },
};
/** The name of a place in the page. */
const PAGE = { garden: 'garden', sea: 'sea2' };
const placeOf = (name) => ({ name: PAGE[name], forms: PLACES[name].FORMS });

const { okLater: ok } = cases(process.argv.slice(2));

/** The song played to a score and to what a place plays of it: `each(row)` after every step. */
function play(song, place, { level = 1, each, seed = 5, form = Object.keys(PLACES[place].FORMS)[0], ...options } = {}) {
  const Q = createScore();
  const own = PLACES[place].createPlay(seed);
  const room = PLACES[place].room(form);
  const beatS = 60 / song.bpm;
  /** One step at the song's time `t`: the flight is where it was then. */
  const step = (frame, t) => { Q.step(frame); room.z = -t * 12; own.step(Q, room); };
  playRhythm(song, {
    level, ...options,
    each({ t, dt, V, rhythm, events, values, raw, director, harmony }) {
      const frame = { dt, u: { time: t, loud: values.loud, bass: values.bass ?? 0, light: level }, director, vj: V, rhythm: rhythm.out, events, cues: {}, live: { raw, harmony } };
      step(frame, t);
      each({ t, dt, beatS, Q, own, room, frame, step });
    },
  });
  return { Q, own };
}

await ok('with_nothing_heard_every_build_comes_about_as_often', () => { for (const name of Object.keys(PLACES)) beginsEvenly(placeOf(name), 0.36); });

await ok('the_music_brings_the_builds', () => {
  for (const [name, more, form] of [
    ['garden', { loud: 0.9, dense: 0.85 }, 'grass'], ['garden', { bass: 0.95, minor: 0.95 }, 'caps'], ['garden', { tune: 0.95, minor: 0.05, loud: 0.3 }, 'pond'], ['garden', { bright: 0.95, dense: 0.1, loud: 0.3 }, 'winter'],
    ['sea', { bright: 0.8, tempo: 0.9 }, 'open'], ['sea', { tune: 0.95, dense: 0.1 }, 'kelp'], ['sea', { dense: 0.9, loud: 0.8, bright: 0.4 }, 'canyon'], ['sea', { bass: 0.95, bright: 0.02 }, 'deep'],
  ]) {
    const got = new Set(seeds(120).map((seed) => pairOf(placeOf(name), seed, music(more, seed), null).names[0]));
    assert.equal([...got].join(), form, `${name} ${JSON.stringify(more)}`);
  }
});

await ok('over_the_songs_every_build_is_reached_and_the_music_decides', () => {
  const heard = songs().map(([, song]) => heardIn(song));
  for (const [name, { FORMS }] of Object.entries(PLACES)) {
    const reached = {};
    const sure = [];
    for (const moods of heard) for (const mood of moods) {
      const got = seeds(24).map((seed) => pairOf(placeOf(name), seed, moodFor({}, mood, seed), null).names[0]);
      const count = Object.keys(FORMS).map((a) => got.filter((b) => b === a).length);
      count.forEach((v, i) => { reached[Object.keys(FORMS)[i]] = (reached[Object.keys(FORMS)[i]] ?? 0) + v; });
      sure.push(Math.max(...count) / got.length);
    }
    assert.ok(Object.values(reached).every((v) => v > 0), `${name}: ${JSON.stringify(reached)}`);
    assert.ok(mean(sure) > 0.7, `${name}: the music decides (${mean(sure).toFixed(2)} of the seeds agree)`);
  }
});

await ok('the_proportions_follow_the_music_and_the_seed_bends_them_a_little', () => {
  // what was agreed to bring each of them
  const by = {
    garden: { tall: 'loud', wide: 'bass', many: 'dense', dry: 'minor', dew: 'bright', bloom: 'tune', ice: 'bass' },
    sea: { close: 'dense', wide: 'bass', many: 'bright', warm: 'minor', long: 'hum' },
  };
  for (const [name, { PROPORTIONS, sizes }] of Object.entries(PLACES)) {
    assert.deepEqual(Object.fromEntries(Object.entries(PROPORTIONS).map(([key, row]) => [key, row[2]])), by[name]);
    followsTheMusic(name, PROPORTIONS, sizes);
  }
});

await ok('some_of_them_go_on_with_the_music_while_the_place_stands', () => {
  const { LIVE, PROPORTIONS, liveOf, planOf } = gardenPlan;
  for (const seed of seeds(20)) {
    const was = music({ loud: 0.4, tune: 0.5, bright: 0.6 }, seed);
    const P = planOf(mulberry(seed), ['pond', 'grass'], was);
    assert.deepEqual(liveOf(P, was), Object.fromEntries(LIVE.map((name) => [name, P[name]])), 'as planned while the music is as it was');
    for (const name of LIVE) {
      const [a, b, measure] = PROPORTIONS[name];
      const at = (v) => liveOf(P, { ...was, [measure]: v })[name];
      assert.ok(at(1) > P[name] + 0.2 * (b - a) || at(1) === b, `the garden's ${name} goes up with ${measure}`);
      assert.ok(at(0) < P[name] - 0.2 * (b - a) || at(0) === a, `and down (${at(0)})`);
      for (let v = 0; v < 1; v += 0.05) assert.ok(at(v) >= a && at(v) <= b && Math.abs(at(v + 0.05) - at(v)) < 0.06 * (b - a));
    }
  }
  for (const [name, [a, b, measure, why]] of Object.entries(seaForms.LIVE)) {
    assert.ok(MEASURES.includes(measure) && why.length > 8);
    for (const v of [0, 0.3, 1]) assert.ok(Math.abs(seaForms.liveOf(music({ [measure]: v }))[name] - (a + (b - a) * v)) < 1e-9, `the sea's ${name} goes with ${measure}`);
  }
});

await ok('every_form_of_the_sea_has_schools_of_its_own', () => {
  const of = Object.fromEntries(Object.keys(seaForms.FORMS).map((form) => [form, seeds(60).map((seed) => seaForms.schoolsOf(form, mulberry(seed)))]));
  for (const [form, visits] of Object.entries(of)) {
    assert.ok(new Set(visits.map((v) => JSON.stringify(v))).size === visits.length, `${form}: no two seeds have the same schools`);
    const sides = visits.flat().filter((v) => v.x < 0).length / visits.flat().length;
    assert.ok(sides > 0.35 && sides < 0.65, `${form}: they stand on both sides (${sides.toFixed(2)} left)`);
  }
  // how long one is for its height, and how many are in it: no two forms agree on both
  const shape = Object.fromEntries(Object.entries(of).map(([form, visits]) => [form, [mean(visits.flat().map((v) => v.long / v.high)), mean(visits.flat().map((v) => v.share))]]));
  const forms = Object.keys(shape);
  for (const a of forms) for (const b of forms) if (a < b) assert.ok(Math.abs(Math.log(shape[a][0] / shape[b][0])) > 0.3 || Math.abs(shape[a][1] - shape[b][1]) > 0.2, `${a} ${shape[a]} and ${b} ${shape[b]}`);
});

await ok('the_acts_of_a_drop_stand_on_the_beat', () => {
  for (const [name, place] of Object.entries(PLACES)) actsStand(name, place, (song, options) => play(song, name, options));
});

const v2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The members of a swarm that are to be seen now: `[x, y, how far ahead, size, number]` each. */
const shownOf = ({ table, count }) => Array.from({ length: count }, (_, i) => [table[i * 8], table[i * 8 + 1], -table[i * 8 + 2], table[i * 8 + 3], i]).filter((m) => m[3] > 0.05);

await ok('the_swarm_keeps_its_room_and_never_leaps', () => {
  for (const [name, place] of Object.entries(PLACES)) {
    const least = (place.FISH ?? place.SEEDS).least;
    for (const form of Object.keys(place.FORMS)) {
      if (name === 'garden' && form !== 'grass') continue; // (the garden's room is one)
      let near = Infinity;
      let leaps = 0;
      let aside = 0;
      let steps = 0;
      let was = null;
      play(songNamed('house'), name, {
        form,
        each({ own, room, dt, Q }) {
          assert.ok(own.swarm.table.every(Number.isFinite), `${name} ${form}: every place is a number`);
          const now = new Map(shownOf(own.swarm).map((m) => [m[4], m]));
          for (const m of now.values()) {
            const [x, y, ahead] = m;
            // (what is led round the camera may go a little under or over its room there)
            assert.ok(Math.abs(x) <= room.side + 0.8 && y >= room.low - 1.4 && y <= room.high + 1.4, `${name} ${form}, ${Q.part}: ${m[4]} is at ${x.toFixed(1)}, ${y.toFixed(1)}`);
            near = Math.min(near, Math.hypot(x - room.eye[0], y - room.eye[1], ahead));
            const before = was?.get(m[4]);
            if (!before || dt === 0 || Math.min(before[3], m[3]) < 0.5) continue;
            // (between two figures they go fast, and what is near goes by fast: a leap is wide both in the room and in the picture)
            const [p, q] = [before, m].map((v) => [0, 1].map((k) => Math.atan2(v[k] - room.eye[k], Math.max(v[2], 1))));
            const turn = v2(p, q);
            const wide = v2(before, m);
            if (Math.min(ahead, before[2]) > 1 && turn > 0.35) { aside = Math.max(aside, wide); if (wide > 4) leaps++; }
            steps++;
          }
          was = now;
        },
      });
      assert.ok(near >= least * 0.97, `${name} ${form}: ${near.toFixed(2)} from the camera at the nearest`);
      assert.ok(aside < 6 && leaps < steps * 1e-5, `${name} ${form}: ${leaps} leaps in ${steps} steps, one of them ${aside.toFixed(1)} units wide`);
      console.log(`     ${name} ${form}: ${near.toFixed(1)} from the camera at the nearest, ${aside.toFixed(1)} units aside in one step at the most, ${leaps} leaps in ${(steps / 1e6).toFixed(1)} million steps`);
    }
  }
});

await ok('a_build_gathers_the_drop_lets_go_at_once_and_a_break_is_still', () => {
  /** How far apart the seen ones are: their mean way from their own middle. */
  const spread = (list) => { const c = [0, 1, 2].map((k) => mean(list.map((m) => m[k]))); return mean(list.map((m) => Math.hypot(...[0, 1, 2].map((k) => m[k] - c[k])))); };
  const seen = { garden: { before: [], after: [], build: 0, dew: 0, gone: 0 }, sea: { quiet: [], before: [], after: [], build: 0, ray: 0, rest: 0 } };
  for (const name of Object.keys(PLACES)) {
    const { K } = PLACES[name];
    let built = null;
    let drop = -1;
    play(songNamed('house'), name, {
      each({ own, Q }) {
        const list = shownOf(own.swarm);
        const row = seen[name];
        if (Q.build > 0.8) built = name === 'garden' ? list.length : spread(list);
        if (Q.drop.on && Q.drop.age > 0.4 && Q.drop.no !== drop) { drop = Q.drop.no; row.before.push(built); row.after.push(name === 'garden' ? list.length : spread(list)); }
        if (name === 'garden') {
          row.build = Math.max(row.build, own.pose[K.fold]);
          if (Q.rest > 0.8) { row.dew = Math.max(row.dew, own.drop[3]); row.gone = Math.max(row.gone, list.length); }
        } else {
          row.build = Math.max(row.build, own.shaft);
          if (Q.build === 0 && Q.rest === 0 && !Q.drop.on) row.quiet.push(spread(list));
          if (Q.rest > 0.8) { row.ray = Math.max(row.ray, own.ray[3]); row.rest = Math.max(row.rest, own.pose[K.far]); }
        }
      },
    });
  }
  const { garden, sea } = seen;
  assert.ok(garden.before.every((v) => v === 0) && garden.after.length === 2 && garden.after.every((v) => v > 200), `the seeds stay on their heads till the drop, then all are off within 0.4 s: ${garden.before} and ${garden.after}`);
  assert.ok(garden.build > 0.9, `the plants close over the way (${garden.build.toFixed(2)})`);
  assert.ok(garden.dew > 0.6 && garden.gone > 40, `in a break the drop of dew hangs there and seeds sink (${garden.dew.toFixed(2)}, ${garden.gone})`);
  sea.after.forEach((v, i) => assert.ok(v > sea.before[i] * 2.4 && sea.before[i] < mean(sea.quiet) * 0.5, `one tight ball, then it bursts: ${mean(sea.quiet).toFixed(1)}, ${sea.before[i].toFixed(1)}, ${v.toFixed(1)}`));
  // (the ball's own radius at the end of a build is 3 units, and it is drawn tighter with each beat)
  assert.ok(sea.before.every((v) => v < 4), `the ball is tight at the end of a build (${sea.before.map((v) => v.toFixed(1))})`);
  console.log(`     the seeds: ${garden.before} fly before the drop, ${garden.after} after it; the fish: ${mean(sea.quiet).toFixed(1)} units apart, ${sea.before.map((v) => v.toFixed(1))} in the ball, ${sea.after.map((v) => v.toFixed(1))} after the drop`);
  assert.ok(sea.after.length === 2 && sea.build > 0.9 && sea.ray > 0.9 && sea.rest > 0.9, `the light narrows, a ray passes, the fish are far: ${JSON.stringify({ build: sea.build, ray: sea.ray, rest: sea.rest })}`);
});

await ok('held_time_holds_what_plays_and_time_that_runs_back_takes_it_back', () => {
  for (const name of Object.keys(PLACES)) {
    let held = 0;
    let count = 0;
    const rows = [];
    const of = (own) => [...own.pose];
    play(songNamed('house'), name, {
      each({ Q, own, frame, t, beatS, step }) {
        const keep = rows.length % 3 === 0 ? Float32Array.from(own.swarm.table) : null;
        rows.push({ t, all: of(own), table: keep });
        if (rows.length % 311 !== 0 || !Q.drop.on || Q.drop.age < 4) return;
        const still = { ...frame, dt: 0, events: [] };
        const to = (time) => step({ ...still, u: { ...frame.u, time } }, time);
        to(t);
        const [here, there] = [of(own), Float32Array.from(own.swarm.table)];
        to(t);
        assert.deepEqual(of(own), here, `${name}: held it stands`);
        assert.deepEqual(own.swarm.table, there, `${name}: held every one of the swarm stands`);
        for (const beats of [1.3, 5.2]) {
          const then = rows.findLast((r) => r.t <= t - beats * beatS && r.table);
          to(then.t);
          of(own).forEach((v, i) => assert.ok(Math.abs(v - then.all[i]) < 0.12, `${name}: ${beats} beats back it is as it was (${i}: ${v.toFixed(3)}, ${then.all[i].toFixed(3)})`));
          const off = [];
          for (let i = 0; i < own.swarm.count; i++) if (then.table[i * 8 + 3] > 0.3) off.push(Math.hypot(...[0, 1, 2].map((k) => own.swarm.table[i * 8 + k] - then.table[i * 8 + k])));
          if (off.length) assert.ok(mean(off) < 1.2, `${name}: ${beats} beats back the swarm is where it was (${mean(off).toFixed(2)} units off)`);
          count++;
        }
        held++;
        to(t);
      },
    });
    assert.ok(held > 5 && count > 10, `${held} ${count}`);
  }
});

await ok('still_and_without_a_beat_nothing_plays_and_calm_goes_half_as_far', () => {
  for (const [name, place] of Object.entries(PLACES)) keepsStill(name, place, (song, options) => play(song, name, options));
});

await ok('no_rain_falls_on_the_winter_garden', async () => {
  const { guestFor } = await import(`${VG}proto/guests.js`);
  const stormy = music({ bass: 1, loud: 0.9 });
  const got = (names) => new Set(seeds(200).map((seed) => guestFor('garden', seed, stormy, { names })));
  assert.ok(got(['grass', 'pond']).has('storm'), 'a storm comes to the others');
  for (const names of [['winter', 'grass'], ['caps', 'winter']]) assert.ok(!got(names).has('storm'), `${names}`);
});


// (every build is drawn alone, folded over the way or in an act, and half changed, when two are there at once)
const LOOKS = {
  garden: [['grass', 'caps', 0, 'build'], ['caps', 'pond', 0, 'build'], ['pond', 'winter', 0, 'build'], ['winter', 'grass', 0, 'build'], ['grass', 'pond', 0.5, 'build'], ['caps', 'winter', 0.5, 'wheel'], ['pond', 'caps', 0.5, 'rest'], ['winter', 'grass', 0.5, 'spiral']],
  sea: [['open', 'kelp', 0, 'wall'], ['kelp', 'canyon', 0, 'build'], ['canyon', 'deep', 0, 'ring'], ['deep', 'open', 0, 'rest'], ['open', 'deep', 0.5, 'build'], ['kelp', 'open', 0.5, 'spiral'], ['canyon', 'kelp', 0.5, 'streams'], ['deep', 'canyon', 0.5, 'burst']],
};
for (const [name, looks] of Object.entries(LOOKS)) {
  await ok(`what_is_drawn_leaves_the_way_free_in_the_${name}`, async () => {
    if (!drawn) {
      apart(import.meta.url, name, `free_in_the_${name}`);
      return;
    }
    const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
    const { distance } = await import('./fixtures/flown-scene.mjs');
    const garden = name === 'garden';
    const scene = garden ? await (await import('./fixtures/land-scene.mjs')).sceneOf('garden', 1) : await (await import('./fixtures/kind-scene.mjs')).sceneOf('sea2', 1);
    const { T, S, ctx } = scene;
    const { FIGURES, PARTS } = PLACES[name];
    let form = 0;
    Object.defineProperty(ctx.score, 'form', { get: () => form, set() {}, configurable: true });
    Object.defineProperty(ctx.score, 'far', { get: () => 1, set() {}, configurable: true });
    const probe = () => scene.worlds.module.probe();
    const playOf = (made) => made.objects.find((o) => o.userData.plays).userData.plays;
    // (the seeds in the air, the drop and the dew that jumps are there while the music plays them, in every build)
    const played = new Set(['land-fluff', 'land-pip', 'land-bead', 'land-leaps']);
    const standing = (made) => made.objects.filter((o) => o.geometry.drawRange.count > 0 && !played.has(o.material.name)).map((o) => o.material.name).sort();
    const build = (a, b, at) => {
      form = at;
      scene.force = { shot: 'plain' };
      ctx.score.reset();
      scene.build(seedFor(placeOf(name), [a, b]));
      return probe();
    };
    // what the build on show has no part in is not drawn, and nothing changes what the renderer made for it: it is there from the first frame on
    const alone = {};
    for (const [a, b] of looks.slice(0, 4)) {
      const { made } = build(a, b, 0);
      scene.fly(0.4);
      alone[a] = standing(made);
      const all = made.objects.length;
      assert.ok(made.objects.every((o) => o.visible && (o.geometry.drawRange.count === 0 || o.geometry.drawRange.count === Infinity)));
      form = 1;
      scene.fly(0.4);
      assert.equal(made.objects.length, all, `${name} ${a} to ${b}: nothing is built when the second build comes`);
      alone[`to ${b}`] = standing(made);
    }
    for (const a of Object.keys(PLACES[name].FORMS)) assert.deepEqual(alone[`to ${a}`], alone[a], `${name}: when the change is over only the ${a} is drawn`);

    for (const [a, b, at, act] of looks) {
      const { P, s, made, kit } = build(a, b, at);
      const own = playOf(made);
      const { step } = own;
      const pose = FIGURES[act] ?? PARTS[act];
      own.step = (song, room) => { for (const p of [PARTS.quiet, PARTS.groove]) assert.ok(p); const was = [...PARTS.quiet]; PARTS.quiet.set(pose); PARTS.groove.set(pose); step(song, room); PARTS.quiet.set(was); PARTS.groove.set(was); return own; };
      let nearest = Infinity;
      let lane = null;
      let count = 0;
      const here = `${name} ${a} to ${b} at ${at}, ${act}`;
      for (let stop = 0; stop < 2; stop++) {
        scene.fly(stop ? 4 : 2.5);
        const { x, y, z } = ctx.camera.position;
        const gl = createSoftGl({ T, S, width: 64, height: 36 });
        ctx.scene.updateMatrixWorld(true);
        for (const mesh of made.objects) {
          const material = mesh.material.name;
          if (mesh.geometry.drawRange.count === 0 || mesh.material.transparent || mesh.material.vertexNode || /water|dome/.test(material)) continue;
          const V = gl.vertices(mesh, ctx.camera, ctx.scene);
          const vary = V.prog.vs.outs.find((o) => /At$/.test(o.name));
          assert.ok(vary, `${material} hands its place on`);
          const ix = mesh.geometry.index?.array ?? Uint32Array.from({ length: V.n }, (_, i) => i);
          const place = (i) => { const o = i * V.stride + 4 + vary.at; return [V.out[o], V.out[o + 1], V.out[o + 2]]; };
          // (the swarm and what swims keep clear of the camera by themselves: they may cross the way further on)
          const swims = /sea2-(fish|manta|jelly)|pip|bead/.test(material) || mesh.userData.plays;
          for (let i = 0; i < V.inst; i++) {
            const pts = Array.from({ length: V.n }, (_, k) => place(i * V.n + k));
            assert.ok(pts[0].every(Number.isFinite), `${here}: ${material} ${i} has a place`);
            if (!swims || garden) for (const q of pts) {
              count++;
              const ahead = s.z - q[2];
              if (lane || swims || ahead < 0 || ahead > 100) continue;
              if (garden) {
                const beside = q[0] - P.line(q[2]);
                const over = q[1] - Math.max(0, probe().made.objects ? gardenPlan.groundAt(P, at, beside, q[2]) : 0);
                if (Math.abs(beside) < 2.5 && over > 2.4 && over < 13) lane = `${material} ${i}, ${ahead.toFixed(0)} ahead, ${over.toFixed(1)} over the ground and ${beside.toFixed(1)} across`;
              } else if (Math.abs(q[0] - s.path(q[2]) - s.axisX) < 2.5 && Math.abs(q[1] - s.axisY) < 2.5) lane = `${material} ${i}, ${ahead.toFixed(0)} ahead`;
            }
            for (let k = 0; k + 2 < ix.length; k += 3) {
              const [p, q, r] = [pts[ix[k]], pts[ix[k + 1]], pts[ix[k + 2]]];
              if (Math.min(p[0], q[0], r[0]) > x + 6 || Math.max(p[0], q[0], r[0]) < x - 6 || Math.min(p[2], q[2], r[2]) > z + 6 || Math.max(p[2], q[2], r[2]) < z - 6) continue;
              nearest = Math.min(nearest, distance([x, y, z], p, q, r));
            }
          }
        }
        assert.equal(lane, null, `${here}: nothing in the lane`);
        assert.ok(nearest > 0.9, `${here}: ${nearest.toFixed(2)} from the camera`);
        for (const k of ['pow', 'sqrt', 'log', 'nan']) assert.equal(gl.bad[k] ?? 0, 0, `${here}: ${k} of a number it is not defined for`);
      }
      assert.ok(count > 1000 && (garden || kit));
      console.log(`     ${here}: nearest ${nearest === Infinity ? 'over 6' : nearest.toFixed(1)}, ${Math.round(count / 1000)}k corners`);
    }

    // one build becomes the other, and back it is as it came
    const [a, b] = looks[garden ? 0 : 1];
    /** The picture after three stretches of the flight with the change that far on in each. */
    const picture = (...way) => { build(a, b, way[0]); for (const at of way) { form = at; scene.fly(0.4); } return scene.draw(64, 36).rgb8; };
    const [first, half, whole, back] = [[0, 0, 0], [0, 0, 0.5], [0, 0, 1], [0, 1, 0]].map((way) => picture(...way));
    const off = (p, q) => mean(Array.from(p, (v, i) => Math.abs(v - q[i])));
    const far = [off(first, half), off(half, whole), off(first, whole), off(first, back)].map((v) => v.toFixed(2));
    assert.ok(far[2] > 6 && far[0] > 1.5 && far[1] > 1.5, `${name}: the pictures of a change are ${far} apart`);
    assert.ok(far[3] < 1, `${name}: back it is as it was (${far} apart)`);
    console.log(`     ${name} ${a} to ${b}: half changed ${far[0]} from the first picture, whole ${far[2]}, back ${far[3]}`);
  });
}

assert.ok(n > 0, 'no such case');
console.log(`voidgarden-forms4.mjs: ${n} ok`);
