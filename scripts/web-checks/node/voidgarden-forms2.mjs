/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The builds of the stone organ and of the record (themes/voidgarden/proto/pipes*.js, grooves*.js) in plain node: which one a visit gets, by its
// seed and by the music; the proportions and what in the music brings each; one build becoming the other and back; nothing in the camera's way
// in any build, at any stage of the change and in any act; and what they play over made-up songs with the real director, VJ and rhythm.
//   node voidgarden-forms2.mjs [word ...]      (the cases whose names hold one of the words; all with none, about three minutes)
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

// (the page's modules read the address once: a place drawn as in the page has a process of its own)
const drawn = process.env.FORMS_DRAWN ?? null;
if (drawn) globalThis.location = { search: `?vg-debug=land:${drawn}` };
const { playRhythm, songNamed } = await import('./fixtures/rhythm-songs.mjs');
const { actsStand, apart, beginsEvenly, followsTheMusic, heardIn, keepsStill, music, nothing, pairs, seedFor, seedsOf: seeds, songs, visitOf } = await import('./fixtures/forms-of.mjs');
const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { pairOf } = await import(`${VG}proto/forms.js`);
const { roofOf } = await import(`${VG}proto/world.js`);
const { moodFor } = await import(`${VG}proto/mood.js`);
const { createScore } = await import(`${VG}proto/score.js`);
const { createPulse } = await import(`${VG}proto/kit.js`);
const { mulberry } = await import(`${VG}rng.js`);
const PLACES = {
  pipes: { ...await import(`${VG}proto/pipes-forms.js`), ...await import(`${VG}proto/pipes-play.js`), land: (await import(`${VG}proto/pipes.js`)).land },
  grooves: { ...await import(`${VG}proto/grooves-forms.js`), ...await import(`${VG}proto/grooves-play.js`), land: (await import(`${VG}proto/grooves.js`)).land },
};

const { okLater: ok } = cases(process.argv.slice(2));

const placeOf = (name) => ({ name, forms: PLACES[name].FORMS });

/** The song played to a score and to what a place plays of it: `each(row)` after every step. */
function play(song, place, { level = 1, each, turn = null, seed = 5, ...options } = {}) {
  const Q = createScore();
  const own = PLACES[place].createPlay(seed);
  const pulse = createPulse();
  const beatS = 60 / song.bpm;
  playRhythm(song, {
    level, ...options,
    each({ t, dt, V, rhythm, events, values, raw, director, harmony }) {
      const bins = Float32Array.from({ length: 64 }, (_, i) => (values.loud ?? 0) * 2 * Math.exp(-i / 24) * (0.6 + 0.4 * Math.sin(t * 9 + i)));
      const frame = { dt, u: { time: t, loud: values.loud, bass: values.bass ?? 0, light: level }, director, vj: V, rhythm: rhythm.out, events, cues: {}, live: { raw, harmony, bins } };
      turn?.(frame, t / beatS / 4);
      Q.step(frame);
      pulse.step(frame);
      own.step(Q, pulse);
      each({ t, dt, bar: t / beatS / 4, beatS, Q, own, frame, pulse });
    },
  });
  return { Q, own };
}

// (the record's hills ask one thing of the music (loud), so a seed alone suits them a little oftener than a build that asks two)
await ok('with_nothing_heard_every_build_comes_about_as_often', () => { for (const name of Object.keys(PLACES)) beginsEvenly(placeOf(name), 0.36); });

await ok('the_music_brings_the_builds', () => {
  const all = (name, more) => {
    const got = new Set(seeds(120).map((seed) => pairOf({ name, forms: PLACES[name].FORMS }, seed, music(more, seed), null).names[0]));
    return [...got].join();
  };
  for (const [more, organ, record] of [
    [{ loud: 0.95, dense: 0.9, tune: 0.3 }, 'cliffs', null], [{ tune: 0.95, tempo: 0.9 }, 'theatre', null], [{ dense: 0.05, bright: 0.95, loud: 0.3 }, 'floating', null],
    [{ hum: 0.95, bright: 0.1, dense: 0.3 }, 'cave', null], [{ loud: 0.95, minor: 0.05 }, null, 'hills'], [{ loud: 0.95, minor: 0.95 }, null, 'hills'], [{ bass: 0.95, hum: 0.95 }, null, 'canyon'],
    [{ loud: 0.05, dense: 0.05 }, null, 'wax'], [{ dense: 0.95, tempo: 0.95 }, null, 'broken'],
  ]) {
    if (organ) assert.equal(all('pipes', more), organ, JSON.stringify(more));
    if (record) assert.equal(all('grooves', more), record, JSON.stringify(more));
  }
});

/** What the songs are heard as, worked out once each. */
const heard = new Map();
const heardAs = (name, song) => { if (!heard.has(name)) heard.set(name, heardIn(song)); return heard.get(name); };

await ok('over_the_songs_every_build_is_reached_and_one_song_has_its_own', () => {
  for (const [name, { FORMS }] of Object.entries(PLACES)) {
    const reached = {};
    const of = {};
    for (const [word, song] of songs()) {
      const count = {};
      for (const mood of heardAs(word, song)) for (const seed of seeds(12)) { const [a] = pairOf({ name, forms: FORMS }, seed, moodFor({}, mood, seed), null).names; count[a] = (count[a] ?? 0) + 1; }
      for (const a of Object.keys(count)) reached[a] = (reached[a] ?? 0) + count[a];
      of[word] = count;
    }
    assert.equal(Object.keys(reached).length, 4, `${name}: ${JSON.stringify(of)}`);
    // the same moment of a song brings the same build for nearly every seed; two songs of another character share little
    const sure = [];
    for (const [word, song] of songs()) for (const mood of heardAs(word, song)) {
      const got = seeds(24).map((seed) => pairOf({ name, forms: FORMS }, seed, moodFor({}, mood, seed), null).names[0]);
      sure.push(Math.max(...Object.keys(FORMS).map((a) => got.filter((b) => b === a).length)) / got.length);
    }
    assert.ok(sure.reduce((a, b) => a + b) / sure.length > 0.75, `${name}: the music decides (${(sure.reduce((a, b) => a + b) / sure.length).toFixed(2)} of the seeds agree)`);
    const share = (a, b) => { const [x, y] = [a, b].map((c) => Object.values(c).reduce((p, q) => p + q)); return Object.keys(FORMS).reduce((sum, k) => sum + Math.min((a[k] ?? 0) / x, (b[k] ?? 0) / y), 0); };
    assert.ok(share(of.bare, of.dnb) < 0.6 && share(of.bare, of.anthem) < 0.6, `${name}: ${JSON.stringify(of)}`);
  }
});

await ok('the_proportions_follow_the_music_and_the_seed_bends_them_a_little', () => {
  // what was agreed to bring each of them
  const by = {
    pipes: { thick: 'bass', tall: 'loud', apart: 'dense', broken: 'bright', wet: 'hum', open: 'minor' },
    grooves: { high: 'loud', deep: 'bass', wide: 'tempo', rough: 'bright', shards: 'dense', dry: 'hum' },
  };
  for (const [name, { PROPORTIONS, planOf, FORMS }] of Object.entries(PLACES)) {
    const forms = Object.keys(FORMS).slice(0, 2);
    assert.deepEqual(Object.fromEntries(Object.entries(PROPORTIONS).map(([key, row]) => [key, row[2]])), by[name]);
    followsTheMusic(name, PROPORTIONS, (seed, mood) => planOf(mulberry(seed), forms, mood));
  }
});

/** Every pose a place can stand in: its parts and its figures. */
const posesOf = ({ PARTS, FIGURES }) => Object.entries({ ...PARTS, ...FIGURES });

await ok('nothing_stands_or_hangs_in_the_way_in_any_build_change_and_act', () => {
  for (const [name, place] of Object.entries(PLACES)) {
    let least = Infinity;
    let highest = 0;
    let roof = Infinity;
    for (const pair of pairs(Object.keys(place.FORMS))) {
      for (const seed of seeds(6)) {
        const { land } = place;
        const { P, s } = visitOf(land, seed + pair[0].length * 3, pair);
        roof = Math.min(roof, roofOf(land, P));
        for (const form of [0, 0.35, 0.6, 1]) {
          for (const far of form === 0 || form === 0.35 ? [1] : [0.4, 1]) {
            for (const [act, pose] of posesOf(place)) {
              P.play.pose.set(pose);
              P.play.stair = 16;
              for (let k = 0; k < 14; k++) {
                const z = -40 - (k * 37.7 + seed) * 1.3;
                Object.assign(s, { form, far, z: z + 12, x: P.line(z + 12) });
                for (const d of [-2.5, 0, 2.5]) {
                  const x = P.line(z) + d;
                  const h = land.height(P, s, x, z);
                  assert.ok(Number.isFinite(h));
                  highest = Math.max(highest, h);
                  // the flight keeps 3 to 16 units over the ground: from there up to what hangs there is room
                  let room = 0;
                  if (land.solid) while (room < 24 && !land.solid(P, s, x, h + 3 + room, z)) room++;
                  else room = 24;
                  least = Math.min(least, room);
                  assert.ok(room >= 9, `${name} ${pair.join(' to ')} at ${form}, ${act}, seed ${seed.toFixed(1)}: ${room} free over the flight at ${d} across`);
                }
              }
            }
          }
        }
      }
    }
    assert.ok(highest < roof - 6, `${name}: the lane is never higher than ${highest.toFixed(1)}`);
    console.log(`     ${name}: at least ${least} units free over the flight, its floor at ${highest.toFixed(1)} at the highest`);
  }
});

await ok('one_build_becomes_the_other_and_back_as_it_came', () => {
  for (const [name, place] of Object.entries(PLACES)) {
    for (const pair of pairs(Object.keys(place.FORMS))) {
      const { land } = PLACES[name];
      const { P, s } = visitOf(land, 31.7, pair);
      P.play.pose.set(place.PARTS.quiet);
      const spots = Array.from({ length: 160 }, (_, i) => [((i * 37) % 120) - 60, -((i * 53) % 240)]);
      const read = (form, far = 1) => { Object.assign(s, { form, far }); return spots.map(([d, z]) => land.height(P, s, P.line(z) + d, z)); };
      const way = Array.from({ length: 41 }, (_, i) => read(i / 40));
      for (let i = 1; i < way.length; i++) {
        const most = Math.max(...way[i].map((v, k) => Math.abs(v - way[i - 1][k])));
        // (a cylinder comes from afar like a train out of a tunnel: what it reaches changes at once, the rest not at all)
        if (!pair.includes('wax')) assert.ok(most < 16, `${name} ${pair.join(' to ')}: at ${i}/40 the land goes ${most.toFixed(1)} units at once`);
      }
      const apart = way[0].reduce((sum, v, k) => sum + Math.abs(v - way[40][k]), 0) / spots.length;
      assert.ok(apart > 2 || (pair.includes('floating') && apart > 0.5), `${name} ${pair.join(' to ')}: ${apart.toFixed(1)} units apart`);
      for (let i = 40; i >= 0; i -= 5) assert.deepEqual(read(i / 40), way[i], 'back it is as it was');
      // the bigger the change of the music, the more of the second build there is; the first knows nothing of it
      const sum = (list) => list.reduce((a, b) => a + Math.abs(b), 0);
      assert.deepEqual(read(0, 0.4), way[0]);
      if (pair[1] !== 'wax') { const [small, big] = [sum(read(1, 0.4)), sum(read(1, 1))]; assert.ok(small < big * (pair[1] === 'floating' ? 0.95 : 0.8), `${name} ${pair[1]}: ${small.toFixed(0)} and ${big.toFixed(0)}`); }
    }
  }
});

await ok('the_acts_of_a_drop_stand_on_the_beat', () => {
  for (const [name, place] of Object.entries(PLACES)) actsStand(name, place, (song, options) => play(song, name, options));
});

await ok('a_build_climbs_a_rank_a_beat_and_a_scratch_ends_on_it', () => {
  let stood = 0;
  let last = null;
  play(songNamed('dnb'), 'pipes', {
    each({ Q, own }) {
      const beat = Math.floor(Q.pos);
      if (last && beat !== last.beat && Q.build > 0.15 && last.build > 0.15) {
        assert.ok(Math.abs(own.stair - Math.round(own.stair)) < 0.2, `on the beat a rank stands (${own.stair.toFixed(2)})`);
        assert.ok(own.stair >= last.stair - 1e-6, 'and none sinks');
        assert.ok(own.stair - last.stair < 0.45, `it came up to there before the beat, not on it at once (${last.stair.toFixed(2)} to ${own.stair.toFixed(2)})`);
        stood++;
      }
      last = { beat, stair: own.stair, build: Q.build };
    },
  });
  assert.ok(stood > 40, `${stood} beats of builds`);
  const { SCRATCH, scratchAt } = PLACES.grooves;
  for (let i = 0; i <= 400; i++) { const v = scratchAt(i / 100, 4); assert.ok(v <= 0 && v >= -SCRATCH.far && (i / 100 > 4 - SCRATCH.beats || v === 0)); }
  assert.ok(Math.abs(scratchAt(3.9999, 4)) < 1e-3 && scratchAt(3.72, 4) < -0.5 * SCRATCH.far);
  let back = 0;
  let turned = null;
  play(songNamed('house'), 'grooves', { each({ own, Q }) { if (turned !== null && own.turned < turned - 1e-6 && Q.drop.on) back++; turned = own.turned; } });
  assert.ok(back > 40, 'the disc is scratched');
  let calm = 0;
  turned = null;
  play(songNamed('house'), 'grooves', { level: 0.5, each({ own, Q }) { if (turned !== null && own.turned < turned - 1e-6 && Q.drop.on) calm++; turned = own.turned; } });
  assert.equal(calm, 0, 'not in Calm');
});

await ok('held_time_holds_what_plays_and_time_that_runs_back_takes_it_back', () => {
  for (const name of Object.keys(PLACES)) {
    let held = 0;
    let count = 0;
    const rows = [];
    const of = (own) => [...own.pose, own.hop, own.stair ?? 0, own.turned ?? 0];
    play(songNamed('house'), name, {
      each({ Q, own, frame, pulse, t, beatS }) {
        rows.push({ t, all: of(own) });
        if (rows.length % 311 !== 0 || !Q.drop.on || Q.drop.age < 4) return;
        const still = { ...frame, dt: 0, events: [] };
        const step = (time) => { Q.step({ ...still, u: { ...frame.u, time } }); pulse.step({ ...still, dt: 0 }); own.step(Q, pulse); };
        step(t);
        const here = of(own);
        step(t);
        assert.deepEqual(of(own), here, `${name}: held it stands`);
        for (const beats of [1.3, 5.2]) {
          const then = rows.findLast((r) => r.t <= t - beats * beatS);
          step(then.t);
          of(own).forEach((v, i) => assert.ok(Math.abs(v - then.all[i]) < 0.12, `${name}: ${beats} beats back it is as it was (${i}: ${v.toFixed(3)}, ${then.all[i].toFixed(3)})`));
          count++;
        }
        held++;
        step(t);
      },
    });
    assert.ok(held > 5 && count > 10, `${held} ${count}`);
  }
});

await ok('still_and_without_a_beat_nothing_plays_and_calm_goes_half_as_far', () => {
  const rests = (own) => assert.ok((own.stair ?? 0) === 0 && (own.turned ?? 0) === 0 && (own.lift ?? 0) === 0);
  for (const [name, place] of Object.entries(PLACES)) keepsStill(name, place, (song, options) => play(song, name, options), rests);
});


// (every build is drawn, most of them half changed, when two are there at once; a look takes ten seconds and more)
for (const [name, looks] of Object.entries({
  pipes: [['cliffs', 'theatre', 0, 'gate'], ['theatre', 'floating', 0.5, 'build'], ['floating', 'cave', 0.5, 'fan']],
  grooves: [['broken', 'hills', 0, 'roll'], ['hills', 'broken', 0.5, 'roll'], ['canyon', 'hills', 0.5, 'dots'], ['canyon', 'wax', 0.5, 'comb'], ['wax', 'broken', 0.5, 'comb']],
})) {
  await ok(`what_is_drawn_leaves_the_way_free_in_${name}`, async () => {
    if (!drawn) {
      apart(import.meta.url, name, `free_in_${name}`);
      return;
    }
    const { sceneOf } = await import('./fixtures/land-scene.mjs');
    const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
    const { distance } = await import('./fixtures/flown-scene.mjs');
    const scene = await sceneOf(name, 1);
    const { T, S, ctx } = scene;
    const { land } = scene.worlds.module.probe();
    let form = 0;
    Object.defineProperty(ctx.score, 'form', { get: () => form, set() {}, configurable: true });
    for (const [a, b, at, act] of looks) {
      const seed = seedFor(placeOf(name), [a, b]);
      form = at;
      scene.force = { shot: 'plain' };
      scene.build(seed);
      const { P, s, made } = scene.worlds.module.probe();
      assert.deepEqual(P.forms, [a, b]);
      const { step } = P.play;
      const pose = PLACES[name].FIGURES[act] ?? PLACES[name].PARTS[act];
      P.play.step = (song, pulse) => { step(song, pulse); P.play.pose.set(pose); P.play.stair = act === 'build' ? 16 : 0; P.play.hop = 1; return P.play; };
      scene.fly(2.5);
      const here = `${name} ${a} to ${b} at ${at}, ${act}`;
      const { x, y, z } = ctx.camera.position;
      // what the build on show has no part in is not drawn, and nothing changes what the renderer built for it
      for (const o of made.objects) assert.ok(o.visible && (o.geometry.drawRange.count === 0 || o.geometry.drawRange.count === Infinity), `${here}: ${o.material.name}`);
      // (the fire at the needle is drawn while it burns, whatever the build)
      const builds = made.objects.filter((o) => !/^land-fire/.test(o.material.name));
      if (at === 0) assert.ok(builds.every((o) => o.geometry.drawRange.count > 0) === (name === 'pipes' && !['floating', 'cave'].includes(b)), `${here}: the second build costs nothing yet`);
      const gl = createSoftGl({ T, S, width: 64, height: 36 });
      ctx.scene.updateMatrixWorld(true);
      // How far the flight is from being over the place `q`, and how far beside it that is. The record turns under the flight, so its way there is
      // the groove's own arc round the record's middle; the cylinder lies along the way.
      const { RC } = PLACES.grooves;
      const wayTo = (mesh, q) => {
        if (name !== 'grooves' || mesh.material.name === 'land-wax') return [s.z - q[2], q[0] - P.line(q[2])];
        const [mx, mz] = [(P.line(s.z) + P.side * RC - q[0]) * P.side, s.z - q[2]];
        return [Math.atan2(mz, mx) * RC, (RC - Math.hypot(mx, mz)) * P.side];
      };
      let nearest = Infinity;
      let lane = null;
      let count = 0;
      let longest = 0;
      for (const mesh of made.objects) {
        if (mesh.geometry.drawRange.count === 0 || mesh.material.transparent || mesh.material.name.includes('water')) continue;
        const V = gl.vertices(mesh, ctx.camera, ctx.scene);
        const vary = V.prog.vs.outs.find((o) => /At$/.test(o.name));
        const ix = mesh.geometry.index?.array ?? Uint32Array.from({ length: V.n }, (_, i) => i);
        const place = (i) => { const o = i * V.stride + 4 + vary.at; return [V.out[o], V.out[o + 1], V.out[o + 2]]; };
        for (let i = 0; i < V.inst; i++) {
          const pts = Array.from({ length: V.n }, (_, k) => place(i * V.n + k));
          assert.ok(pts[0].every(Number.isFinite), `${here}: ${mesh.material.name} ${i} has a place`);
          for (const q of pts) {
            count++;
            if (lane || mesh.material.name === 'land-arm') continue;
            const [ahead, beside] = wayTo(mesh, q);
            if (ahead < 0 || ahead > 100 || Math.abs(beside) > 2.5) continue;
            const over = q[1] - Math.max(0, land.height(P, s, P.line(s.z - ahead) + beside, s.z - ahead));
            if (over > 2.4 && over < roofOf(land, P)) lane = `${mesh.material.name} ${i}, ${ahead.toFixed(0)} ahead and ${over.toFixed(1)} over the ground`;
          }
          for (let k = 0; k + 2 < ix.length; k += 3) {
            const [p, q, r] = [pts[ix[k]], pts[ix[k + 1]], pts[ix[k + 2]]];
            if (mesh.material.name === 'land-wax') longest = Math.max(longest, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), Math.hypot(r[0] - q[0], r[1] - q[1], r[2] - q[2]));
            if (Math.min(p[0], q[0], r[0]) > x + 4 || Math.max(p[0], q[0], r[0]) < x - 4 || Math.min(p[2], q[2], r[2]) > z + 4 || Math.max(p[2], q[2], r[2]) < z - 4) continue;
            nearest = Math.min(nearest, distance([x, y, z], p, q, r));
          }
        }
      }
      assert.equal(lane, null, `${here}: nothing in the lane`);
      assert.ok(longest < 8, `${here}: the cylinder ends in a clean cut, no triangle hangs from its edge (${longest.toFixed(0)} long)`);
      assert.ok(nearest > 0.9, `${here}: ${nearest.toFixed(2)} from the camera`);
      for (const k of ['pow', 'sqrt', 'log', 'nan']) assert.equal(gl.bad[k], 0, `${here}: ${k} of a number it is not defined for`);
      console.log(`     ${here}: nearest ${nearest === Infinity ? 'over 4' : nearest.toFixed(1)}, ${Math.round(count / 1000)}k corners`);
    }
  });
}

assert.ok(n > 0, 'no such case');
console.log(`voidgarden-forms2.mjs: ${n} ok`);
