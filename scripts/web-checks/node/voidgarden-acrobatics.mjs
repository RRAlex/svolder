/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the figures the camera flies when the music is intense (themes/voidgarden/flight-acro.js, motion.js): the songs of the VJ
// simulation through the real features, director and live VJ and the rig over real terrain. A figure starts and ends on a downbeat, level;
// rests lie between two; calm music, Calm and Still have none; the camera keeps its height. Run: node voidgarden-acrobatics.mjs [part of a
// case's name]. `VG_THEME` points it at another copy of the theme.
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const { createRig } = await load('motion.js');
const { BEND, TURNS, createAcro, even, halfTurnBeats, offersOf, poseOf, turnWord } = await load('flight-acro.js');
const { createTerrain } = await load('layers/land.js');
const { createFeed } = await load('scene-wire.js');
const { Features } = await load('features.js');
const { debugOf, readoutLines } = await load('debug.js');
const { songOf } = await import(new URL('./fixtures/vj-songs.mjs', import.meta.url));

const DEG = 180 / Math.PI;
const BIG = ['upsidedown', 'over', 'helix'];
const { okLater: ok } = cases(process.argv[2]);

/** The songs: a quiet start of `quiet` bars, then the kind of music under test (the edm brings its own parts). */
const SONGS = {
  calm: { kind: 'calm', bpm: 92, quiet: 0, bars: 60 },
  'heavy 85 bpm': { kind: 'dense', bpm: 85, quiet: 8, bars: 130 },
  'house 124 bpm': { kind: 'edm', bpm: 124, quiet: 0, bars: 208 },
  '174 bpm': { kind: 'dense', bpm: 174, quiet: 14, bars: 200 },
  'no drop 118 bpm': { kind: 'flat', bpm: 118, quiet: 10, bars: 190 },
};

/** A song flown: `each(rig, step, events, feed)` sees every step; `turn` the address's word. */
function fly(song, seed, {
  rate = 30, each, motion = 'full', level = 1, turn = null, flat = true, kind = 'ground', cut = null,
}) {
  const main = songOf(song.kind, { seed, bpm: song.bpm, bars: song.bars });
  const start = song.quiet * (240 / main.bpm);
  const intro = song.quiet > 0 ? songOf('calm', { seed, bpm: main.bpm, bars: song.quiet }) : null;
  const features = new Features();
  const terrain = flat ? undefined : createTerrain(seed);
  if (terrain) terrain.kind = kind;
  const rig = createRig({ seed, force: { shot: null, cut: false, turn } });
  const feed = createFeed({ force: null });
  feed.director.state.seed = seed;
  const seconds = start + main.seconds;
  let next = 0;
  for (let i = 0; i < Math.floor(seconds * rate); i++) {
    const t = (i + 1) / rate;
    const dt = 1 / rate;
    let frame = null;
    if (t >= next) {
      frame = next < start ? intro.frameAt(next) : main.frameAt(next - start);
      frame.t = next * 1000;
      next += 1 / 30;
      features.observe(frame);
    }
    const mute = cut !== null && t >= cut;
    features.step(dt, { gate: mute ? 0 : 1, mute });
    const events = feed.director.step(dt, {
      frame, raw: features.raw, values: features.values, now: t * 1000, offsetMs: 0, mute, pause: false,
    });
    feed.vj.step(dt, {
      director: feed.director.state, values: features.values, events, level, afford: { drift: 1, vjfx: true }, wallMs: t * 1000, keep: rig.acro().name !== null, jump() {},
    });
    const vj = feed.vj.V;
    const journey = vj.journey.kind;
    rig.step(dt, {
      motion, aspect: 1.6, features: features.values, cues: { mute }, director: feed.director.state, events, vj, terrain, scenes: feed.vj.scenes,
    });
    vj.gait = rig.fly().gait;
    vj.rushLeft = rig.gait().left;
    vj.turn = rig.acro().name;
    each?.(rig, { t, dt }, events, feed, journey);
  }
  return { seconds, bar: 240 / feed.director.state.bpm, rig };
}

/** The figures of a flown song: when each began and ended (seconds), its bars, whether a bar line was there, and how level the view was. */
function figuresOf(song, seed, more = {}) {
  const list = [];
  const rushes = [];
  let was = null;
  let rush = false;
  let lines = [];
  const run = fly(song, seed, {
    ...more,
    each: (rig, step, events, feed, journey) => {
      const a = rig.acro();
      const line = events.some((e) => e.type === 'beat') && Math.round(feed.director.state.beat) % 4 === 0;
      if (line) lines.push(step.t);
      if (rig.fly().gait === 'rush' && !rush) rushes.push({ t: step.t, figure: null });
      rush = rig.fly().gait === 'rush';
      if (a.name !== null && was === null) {
        list.push({
          name: a.name, bars: a.bars, from: step.t, to: null, gait: rig.fly().gait, why: rig.fly().why, left: rig.fly().left, onLine: line, level0: rig.cam.roll * DEG, most: 0, home: false, rush: rushes.length,
        });
        if (rushes.length) rushes.at(-1).figure = a.name;
      }
      const last = list.at(-1);
      if (a.name !== null) {
        last.most = Math.max(last.most, Math.abs(a.roll * DEG));
        last.home ||= a.homing;
      }
      if (a.name === null && was !== null) Object.assign(last, { to: step.t, level1: rig.cam.roll * DEG, journey });
      was = a.name;
      more.each?.(rig, step, events, feed, journey);
    },
  });
  for (const f of list) if (f.to !== null) f.off = Math.min(...lines.map((t) => Math.abs(t - f.to)));
  return { list, rushes, minutes: run.seconds / 60, bar: run.bar };
}

await ok('a_figure_is_whole_even_and_ends_on_a_full_turn', () => {
  const out = { roll: 0 };
  for (const name of TURNS) {
    for (const bars of [4, 8]) {
      const beats = bars * 4;
      assert.ok(Math.abs(poseOf(name, 0, beats, 2, out).roll) < 1e-9, `${name}: from level`);
      const end = poseOf(name, beats, beats, 2, out);
      assert.ok(Math.abs(end.roll - (name === 'knife' ? 0 : 2 * Math.PI)) < 1e-9, `${name}: to a whole turn (on edge: back)`);
      assert.ok(Math.abs(end.pitch) < 1e-9 && Math.abs(end.lift) < 1e-9 && Math.abs(end.side) < 1e-9, `${name}: back to its place`);
      if (name === 'knife') continue;
      let last = 0;
      for (let p = 0; p <= beats; p += 0.05) {
        const { roll } = poseOf(name, p, beats, 2, out);
        assert.ok(roll >= last - 1e-9, `${name}: it turns on, never back`);
        last = roll;
      }
    }
  }
  assert.ok(Math.abs(poseOf('upsidedown', 8, 16, 2, out).roll - Math.PI) < 1e-9, 'on its back in the middle');
  assert.ok(Math.abs(even(0.5) - 0.5) < 1e-9 && Math.abs(even(0.6) - even(0.5) - (even(0.5) - even(0.4))) < 1e-9, 'an even rate');
  for (const bpm of [60, 85, 118, 124, 150, 174, 200]) assert.ok((halfTurnBeats(bpm) * 60) / bpm >= 0.8 && (halfTurnBeats(bpm) * 60) / bpm <= 1.7, `half a turn at ${bpm} bpm takes ${((halfTurnBeats(bpm) * 60) / bpm).toFixed(2)} s`);
});

await ok('figures_come_in_rushes_from_a_downbeat_to_a_downbeat_level_with_rests_between', () => {
  console.log('song               seed  rushes  figures (what, bars, why the rush opened)');
  for (const [name, song] of Object.entries(SONGS)) {
    for (const seed of [3, 7, 12]) {
      const r = figuresOf(song, seed);
      const at = `${name}, seed ${seed}`;
      console.log(`${name.padEnd(18)} ${String(seed).padStart(4)} ${String(r.rushes.length).padStart(6)}   ${r.list.map((f) => `${f.name} ${f.bars} ${f.why}${f.home ? ' (home early)' : ''}`).join(', ')}`);
      if (song.kind === 'calm') {
        assert.equal(r.list.length, 0, `${at}: calm music has none`);
        continue;
      }
      assert.ok(r.list.length >= 1, `${at}: a song that rushes has one`);
      for (const [i, f] of r.list.entries()) {
        const it = `${at}, ${f.name} at ${f.from.toFixed(1)} s`;
        assert.ok(f.gait === 'rush' && f.onLine, `${it} starts in a rush on a downbeat`);
        if (f.to === null) continue;
        assert.ok(Math.abs(f.level1) < 0.1, `${it} ends level (${f.level1.toFixed(3)} degrees)`);
        if (!f.home) {
          assert.ok(f.off < 0.07, `${it} ends on a downbeat (${(f.off * 1000).toFixed(0)} ms off)`);
          assert.ok(Math.abs((f.to - f.from) / r.bar - f.bars) < 0.1, `${it} lasts its ${f.bars} bars (${((f.to - f.from) / r.bar).toFixed(2)})`);
        }
        const next = r.list[i + 1];
        if (next) {
          assert.ok(next.from - f.to > 15.9 * r.bar, `${it}: sixteen bars upright before the next (${((next.from - f.to) / r.bar).toFixed(1)})`);
          // (a song with no drop has its peak all the same: its first big one)
          const peak = ['drop', 'return'].includes(next.why) || (BIG.includes(next.name) && !r.list.slice(0, i + 1).some((x) => BIG.includes(x.name)));
          assert.ok(next.rush > f.rush && (peak || next.rush - f.rush >= 3), `${it}: one in three at the most of the rushes that are no peak`);
        }
      }
    }
  }
});

await ok('the_first_big_one_waits_for_a_peak_and_calm_still_and_reduced_motion_have_none', () => {
  const r = figuresOf(SONGS['house 124 bpm'], 3);
  const big = r.list.filter((f) => BIG.includes(f.name));
  assert.ok(big.length >= 1 && big[0].name === 'upsidedown', 'the first big one is flown on its back');
  assert.ok(['drop', 'return'].includes(big[0].why), `on a peak: ${big[0].why}`);
  for (const more of [{ motion: 'calm', level: 0.5 }, { motion: 'still', level: 0 }, { level: 0 }]) {
    assert.equal(figuresOf(SONGS['174 bpm'], 7, more).list.length, 0, `none: ${JSON.stringify(more)}`);
    assert.equal(figuresOf(SONGS['174 bpm'], 7, { ...more, turn: 'upsidedown' }).list.length, 0, `none by name either: ${JSON.stringify(more)}`);
  }
  assert.equal(figuresOf(SONGS['174 bpm'], 7, { turn: 'off' }).list.length, 0, 'turn:off');
  const plain = figuresOf(SONGS['174 bpm'], 7).list.length;
  const more = figuresOf(SONGS['174 bpm'], 7, { turn: 'more' }).list.length;
  console.log(`   174 bpm: ${plain} figures, ${more} with turn:more`);
  assert.ok(more > plain, `more of them: ${more} against ${plain}`);
});

/** A figure alone, on a beat of 120: `set(t)` changes what it is told. */
function alone(word, seconds, set, each, rate = 60) {
  const a = createAcro({ word });
  let beat = 0;
  for (let i = 0; i < seconds * rate; i++) {
    const before = Math.floor(beat / 4);
    beat += 2 / rate;
    const t = (i + 1) / rate;
    a.step(1 / rate, {
      downbeat: Math.floor(beat / 4) !== before, beat, bpm: 120, heat: 0.9, gait: { gait: 'rush', opened: false, count: 1, left: 8, why: 'drop' }, full: true, gone: false, busy: false, offers: offersOf({}), bend: -1.5 * BEND, sceneLeft: 24, seed: 3, restart: false, vj: null, ...set?.(t),
    });
    each(a, t);
  }
  return a;
}

await ok('a_break_a_silence_a_journey_and_a_lower_level_bring_it_home_at_once_softly', () => {
  for (const name of TURNS) {
    for (const [why, off] of [['gone', { gone: true }], ['busy', { busy: true }], ['full', { full: false }]]) {
      for (const after of [0.3, 1.1, 3, 6.4]) {
        let from = null;
        let left = null;
        let last = 0;
        let fast = 0;
        let home = null;
        alone(name, 20, (t) => (from !== null && t >= from + after ? off : null), (a, t) => {
          if (a.began) from ??= t;
          if (from === null) return;
          // (the step in which the whole turn drops out is no turn)
          const step = Math.abs(a.roll - last);
          if (a.name !== null) fast = Math.max(fast, step * 60 * DEG);
          last = a.roll;
          if (t > from + after && left === null) left = a.roll * DEG;
          if (left !== null && home === null && a.name === null) home = t - from - after;
        });
        assert.ok(home !== null && home < 3.5, `${name}, ${why} after ${after} s: home in ${home} s from ${left?.toFixed(0)} degrees`);
        assert.ok(fast < 420, `${name}, ${why} after ${after} s: no snap (${fast.toFixed(0)} degrees a second)`);
      }
    }
  }
});

await ok('the_rest_of_the_camera_is_quiet_while_it_turns', () => {
  const fov = [];
  let tilt = 0;
  figuresOf(SONGS['174 bpm'], 7, {
    flat: false, turn: 'corkscrew', each: (rig, step, events, feed) => {
      const a = rig.acro();
      if (a.name === null || a.homing || a.still < 1) return;
      const { cam } = rig;
      tilt = Math.max(tilt, Math.abs(cam.roll - a.roll) * DEG);
      if (rig.fly().gait === 'rush') {
        fov.push([step.t, cam.fov, a.left]);
      }
    },
  });
  assert.ok(tilt < 0.1, `nothing else tilts the view (${tilt.toFixed(3)} degrees)`);
  let jump = 0;
  let when = null;
  for (let i = 1; i < fov.length; i++) {
    const by = Math.abs(fov[i][1] - fov[i - 1][1]);
    if (fov[i][0] - fov[i - 1][0] < 0.05 && by > jump) [jump, when] = [by, fov[i]];
  }
  console.log(`   the lens moves ${jump.toFixed(2)} degrees in a thirtieth of a second at the most (at ${when?.[0].toFixed(1)} s, ${when?.[1].toFixed(0)} degrees, ${when?.[2]} bars left)`);
  assert.ok(jump < 0.8, `the lens is steady (${jump.toFixed(2)})`);
});

await ok('a_scene_is_offered_what_it_has_room_for', () => {
  const of = (scene) => offersOf({ kind: 'ground', ...scene });
  assert.deepEqual([...of({})].sort(), [...TURNS].sort(), 'the open land takes any');
  for (const scene of [{ kind: 'tunnel', tube: true }, { kind: 'tunnel', place: 'cave', room: true }, { place: 'garden', roof: true }, { place: 'waves' }, { forest: true }, { kind: 'mirror', mirror: true }]) {
    for (const name of ['over', 'helix']) assert.ok(!of(scene).includes(name), `${JSON.stringify(scene)}: no ${name}`);
  }
  assert.ok(!of({ kind: 'mirror', mirror: true }).includes('upsidedown'), 'a picture folded about its horizon looks the same on its back');
  assert.equal(of({ forest: true })[0], 'knife');
  assert.ok(!of({ forest: true }).includes('corkscrew'), 'a slow turn among trees is only busy');
  assert.ok(of({ water: true }).indexOf('corkscrew') < of({}).indexOf('corkscrew'), 'over water it reads');
  assert.equal(of({ kind: 'space' })[0], 'corkscrew');
  for (const scene of [{ kind: 'space' }, { kind: 'tunnel', tube: true }]) assert.ok(!of(scene).includes('upsidedown'), 'no up: staying on its back there is not seen');
  assert.ok(of({ kind: 'tunnel', tube: true, place: 'cave', room: true }).includes('upsidedown'), 'a room has a floor');
});

await ok('over_the_top_and_the_helix_keep_over_the_land_and_look_at_what_is_drawn', () => {
  // the ground a corner of the picture shows is never further behind the camera, along its own heading (the land is drawn by it), than the least a
  // land is drawn (16 units)
  const corner = (cam, sx, sy) => {
    const f = [cam.lookX - cam.x, cam.lookY - cam.y, cam.lookZ - cam.z];
    const l = Math.hypot(...f);
    f.forEach((v, i) => { f[i] = v / l; });
    const flat = Math.hypot(f[0], f[2]);
    const right = [-f[2] / flat, 0, f[0] / flat];
    const up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
    const th = Math.tan((cam.fov * Math.PI) / 360);
    const x = sx * th * cam.aspect;
    const y = sy * th;
    const c = Math.cos(cam.roll);
    const s = Math.sin(cam.roll);
    const a = x * c - y * s;
    const b = x * s + y * c;
    const d = f.map((v, i) => v + right[i] * a + up[i] * b);
    return { down: -d[1], back: -(d[0] * f[0] + d[2] * f[2]) / flat };
  };
  for (const name of TURNS) {
    let least = Infinity;
    let behind = 0;
    let high = 0;
    let seen = 0;
    for (const seed of [3, 7, 12, 21]) {
      const terrain = createTerrain(seed);
      figuresOf({ ...SONGS['174 bpm'], bars: 60 }, seed, {
        flat: false, turn: name, each: (rig) => {
          if (rig.acro().name === null) return;
          seen++;
          const { cam } = rig;
          const ground = Math.max(terrain.height(cam.x, cam.z), 0);
          least = Math.min(least, cam.y - ground);
          high = Math.max(high, cam.y);
          for (const [sx, sy] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
            const d = corner(cam, sx, sy);
            if (d.down > 1e-3 && d.back > 0) behind = Math.max(behind, (d.back * (cam.y - ground)) / d.down);
          }
        },
      });
    }
    console.log(`   ${name.padEnd(10)} ${String(seen).padStart(5)} steps, ${least.toFixed(1)} units over the ground at the least, up to ${high.toFixed(0)} high, sees the ground ${behind.toFixed(1)} units behind at the most`);
    assert.ok(seen > 0, `${name} was flown`);
    assert.ok(least > 1.2, `${name}: over the ground (${least.toFixed(2)})`);
    assert.ok(high <= 75, `${name}: ${high.toFixed(0)} units high`);
    assert.ok(behind < 16, `${name}: the corners see drawn land only (${behind.toFixed(1)} units behind)`);
  }
});

await ok('calm_tilts_the_horizon_by_fifteen_degrees_at_the_most', () => {
  let most = 0;
  for (const [name, seed] of [['174 bpm', 3], ['house 124 bpm', 7]]) {
    figuresOf(SONGS[name], seed, { flat: false, motion: 'calm', level: 0.5, each: (rig) => { most = Math.max(most, Math.abs(rig.cam.roll) * DEG); } });
  }
  assert.ok(most <= 15 + 1e-6, `${most.toFixed(1)} degrees`);
});

await ok('the_words_of_the_address_and_the_readout', () => {
  for (const name of TURNS) assert.equal(debugOf(`?vg-debug=turn:${name}`).camera.turn, name);
  assert.equal(debugOf('?vg-debug=turn:180').camera.turn, 180);
  assert.equal(debugOf('?vg-debug=turn:0').camera.turn, 0);
  assert.equal(debugOf('?vg-debug=rush:long').camera.turn, undefined);
  assert.deepEqual(debugOf('?vg-debug=turn:over-there,turn:more').unknown, ['turn:over-there']);
  assert.equal(turnWord('361'), null);
  const line = (fly) => readoutLines({ perf: { fly: { name: 'fast', v: 80, heat: 1, gait: 'rush', rush: 'middle', left: 6, length: 16, why: 'drop', how: 'low', ...fly } }, fps: 60, canvas: [1, 1], dpr: 1, switches: [] }).find((l) => l.startsWith('turn')) ?? null;
  assert.equal(line({ turn: 'corkscrew', turnLeft: 3, turnBars: 8 }), 'turn: corkscrew, 3 of 8 bars left');
  assert.equal(line({ turn: null, turnNext: 'upsidedown' }), 'turn: upsidedown to come');
  assert.equal(line({ turn: null }), null);
  // held by its degrees, the view is turned by just that
  const rig = createRig({ seed: 3, force: { turn: 90 } });
  for (let i = 0; i < 30; i++) rig.step(1 / 30, { motion: 'full', features: {}, events: [] });
  assert.ok(Math.abs(rig.cam.roll * DEG - 90) < 1e-6, `${rig.cam.roll * DEG}`);
});

console.log(`${n} ok`);
