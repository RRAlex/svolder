/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the slow roll in the places one flies through (themes/voidgarden/flight-roll.js, motion.js): a whole even turn over many
// bars, now and then with a stop on the back; the music says when, which way, how long and whether it stops. It never runs beside a figure of
// flight-acro.js, comes often in a tube and never outside one, and Calm, Still and a silence have none.
// Run: node voidgarden-roll.mjs [part of a case's name]. `VG_THEME` points it at another copy of the theme.
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const { ROLL, createRoll, rollWord } = await load('flight-roll.js');
const { createRig } = await load('motion.js');
const { TUBE } = await load('worlds/tunnel.js');
const { createTerrain } = await load('layers/land.js');
const { createFeed } = await load('scene-wire.js');
const { Features } = await load('features.js');
const { debugOf, readoutLines } = await load('debug.js');
const { beginZoom, restZoom } = await load('vj/zoom.js');
const { land: waves } = await load('proto/waves.js');
const { songOf } = await import(new URL('./fixtures/vj-songs.mjs', import.meta.url));

const DEG = 180 / Math.PI;
const { okLater: ok } = cases(process.argv[2]);

/** The roll alone on a steady beat: `tell(bar, t)` changes what it is told; `each(roll, t, bar)` sees every step. */
function alone(bars, tell = () => null, each = () => {}, { word = null, bpm = 120, rate = 60, seed = 7 } = {}) {
  const r = createRoll({ word });
  let beat = 0;
  const input = {
    downbeat: false, beat: 0, bpm, heat: 0.6, loud: 0.4, cent: 0.4, part: 'groove', gone: false, full: true, inside: true, busy: false, hold: false, figure: false, left: Infinity, grid: 0, seed, restart: false,
  };
  const steps = Math.floor(((bars * 240) / bpm) * rate);
  for (let i = 0; i < steps; i++) {
    const before = Math.floor(beat / 4);
    beat += bpm / 60 / rate;
    const bar = Math.floor(beat / 4);
    Object.assign(input, {
      downbeat: bar !== before, beat, heat: 0.6, loud: 0.4, cent: 0.4, part: 'groove', gone: false, full: true, inside: true, busy: false, hold: false, figure: false, left: Infinity, grid: bar,
    }, tell(bar, (i + 1) / rate));
    r.step(1 / rate, input);
    each(r, (i + 1) / rate, bar);
  }
  return r;
}

/** The turns of such a run: from and to (seconds and bars), which way, how long planned, whether it stopped on the back and for how many bars, its fastest and its hardest. */
function turnsOf(bars, tell, more = {}) {
  const list = [];
  let was = 0;
  let speed = 0;
  const rate = more.rate ?? 60;
  alone(bars, tell, (r, t, bar) => {
    if (r.began) {
      list.push({
        name: r.name, bars: r.bars, dir: r.dir, from: t, fromBar: bar, to: null, toBar: null, back: 0, fast: 0, hard: 0, home: false, most: 0,
      });
      was = 0;
      speed = 0;
    }
    const last = list.at(-1);
    if (last && last.to === null) {
      if (r.name === null) {
        last.to = t;
        last.toBar = bar;
        last.end = was * DEG;
      } else {
        const v = (r.roll - was) * rate;
        last.fast = Math.max(last.fast, Math.abs(v) * DEG);
        last.hard = Math.max(last.hard, Math.abs(v - speed) * rate * DEG);
        speed = v;
        was = r.roll;
        last.most = Math.max(last.most, Math.abs(r.roll) * DEG);
        last.home ||= r.homing;
        if (Math.abs(Math.abs(r.roll) - Math.PI) < 0.01) last.back += 1 / rate;
      }
    }
    more.each?.(r, t, bar);
  }, more);
  return list;
}

await ok('a_whole_turn_is_slow_and_even_from_a_bar_line_to_a_bar_line', () => {
  console.log('bpm    heat  bars  seconds  fastest (degrees a second)');
  for (const bpm of [70, 85, 100, 120, 128, 150, 174]) {
    for (const heat of [0.1, 0.9]) {
      const [turn] = turnsOf(60, () => ({ heat }), { bpm });
      assert.ok(turn && turn.to !== null, `${bpm}: one comes`);
      const s = turn.to - turn.from;
      console.log(`${String(bpm).padStart(3)} ${heat.toFixed(1).padStart(6)} ${String(turn.bars).padStart(5)} ${s.toFixed(1).padStart(8)} ${turn.fast.toFixed(0).padStart(8)}`);
      assert.ok(Math.abs(s - (turn.bars * 240) / bpm) < 0.1, `${bpm}: it lasts its bars`);
      assert.ok(s >= 11 && s <= 32, `${bpm} at ${heat}: slow motion, and not for ever (${s.toFixed(1)} s)`);
      assert.ok(turn.fast < (360 / s) * 1.25, `${bpm}: even (${turn.fast.toFixed(0)} degrees a second, ${(360 / s).toFixed(0)} on the whole)`);
      assert.ok(Math.abs(Math.abs(turn.end) - 360) < 1.5, `${bpm}: a whole turn (${turn.end.toFixed(1)})`);
      assert.ok(turn.hard < 60, `${bpm}: no jerk (${turn.hard.toFixed(0)} degrees a second in a second)`);
    }
  }
});

await ok('loud_music_turns_faster_than_soft_music', () => {
  const [soft] = turnsOf(60, () => ({ heat: 0.05 }));
  const [loud] = turnsOf(60, () => ({ heat: 0.95 }));
  assert.ok(loud.bars < soft.bars, `${loud.bars} bars against ${soft.bars}`);
});

await ok('the_music_says_which_way', () => {
  for (const seed of [1, 2, 3, 4]) {
    const [up] = turnsOf(40, (bar) => ({ inside: bar >= 4, cent: bar < 4 ? 0.3 : 0.45 }), { seed });
    const [down] = turnsOf(40, (bar) => ({ inside: bar >= 4, cent: bar < 4 ? 0.45 : 0.3 }), { seed });
    assert.equal(up.dir, 1, 'brighter than before: to the right');
    assert.equal(down.dir, -1, 'darker: to the left');
    const steady = turnsOf(120, undefined, { seed });
    assert.ok(steady.length >= 3);
    for (let i = 1; i < steady.length; i++) assert.equal(steady[i].dir, -steady[i - 1].dir, 'the same as before: the other way than last');
  }
});

await ok('music_that_falls_away_leaves_it_on_its_back_until_the_beat_is_back', () => {
  // the break begins with the turn under way, in its first half
  for (const at of [5, 6]) {
    const [turn] = turnsOf(60, (bar) => (bar >= at && bar < at + 9 ? { loud: 0.1, part: 'break' } : null));
    assert.ok(turn.to !== null && !turn.home);
    assert.ok(turn.back > 6, `break in bar ${at}: on its back for ${turn.back.toFixed(1)} s`);
    assert.ok(turn.fast < 60 && turn.hard < 60, `softly (${turn.fast.toFixed(0)}, ${turn.hard.toFixed(0)})`);
    assert.ok(Math.abs(Math.abs(turn.end) - 360) < 1.5, 'and on to upright, the same way');
    assert.ok(turn.toBar - (at + 9) <= 7, `soon after the beat is back (bar ${turn.toBar})`);
  }
  // past its back the turn is finished
  const [late] = turnsOf(60, (bar) => (bar >= 11 ? { loud: 0.1, part: 'break' } : null));
  assert.ok(late.back < 2, `past the half it goes on (${late.back.toFixed(1)} s)`);
  // softer than the bars before: it plans the stop
  const [soft] = turnsOf(60, (bar) => ({ inside: bar >= 4, loud: bar < 4 ? 0.5 : 0.36 }));
  assert.equal(soft.name, 'stop');
  assert.ok(soft.back > 7 && soft.back < 14, `a stop of about four bars (${soft.back.toFixed(1)} s)`);
});

await ok('steady_music_stops_on_its_back_now_and_then', () => {
  const list = turnsOf(300);
  const stops = list.filter((x) => x.name === 'stop').length;
  assert.ok(stops >= list.length / 5 && stops <= list.length / 2, `${stops} of ${list.length}`);
});

await ok('it_is_seen_upright_first_and_between_two', () => {
  const list = turnsOf(200, (bar) => ({ inside: bar >= 5 }));
  assert.ok(list[0].fromBar >= 5 + ROLL.first, `from bar ${list[0].fromBar}`);
  for (let i = 1; i < list.length; i++) {
    const rest = list[i].fromBar - list[i - 1].toBar;
    assert.ok(rest >= ROLL.rest[1] && rest <= ROLL.rest[0] + 4, `${rest} bars upright`);
    assert.equal(list[i].fromBar % 4, 0, 'from a line of the phrase');
  }
});

await ok('none_without_room_and_none_outside_a_place_one_flies_through', () => {
  assert.equal(turnsOf(80, () => ({ inside: false })).length, 0, 'open land');
  assert.equal(turnsOf(80, () => ({ full: false })).length, 0, 'a lower Motion level');
  assert.equal(turnsOf(80, () => ({ gone: true })).length, 0, 'silence');
  assert.equal(turnsOf(80, () => ({ busy: true })).length, 0, 'a journey');
  assert.equal(turnsOf(80, () => ({ figure: true })).length, 0, 'a figure of the camera');
  assert.equal(turnsOf(80, () => ({ hold: true })).length, 0, 'an endless zoom');
  assert.equal(turnsOf(80, () => ({ left: 7 })).length, 0, 'the scene is about to change');
  for (const x of turnsOf(80, (bar) => ({ left: 12 - (bar % 16) }))) assert.ok(x.bars <= 12, 'no longer than the scene');
});

await ok('leaving_a_figure_a_silence_or_a_lower_level_bring_it_home_softly', () => {
  for (const [why, off] of [['left', { inside: false }], ['silence', { gone: true }], ['journey', { busy: true }], ['figure', { figure: true }], ['level', { full: false }]]) {
    for (const after of [0.4, 2, 5, 8, 11, 15]) {
      let from = null;
      const list = turnsOf(24, (bar, t) => (from !== null && t >= from + after ? off : null), { each: (r, t) => { if (r.began) from ??= t; } });
      const [x] = list;
      assert.equal(list.length, 1);
      const home = x.to - x.from - after;
      assert.ok(home < 4.8, `${why} after ${after} s: home in ${home.toFixed(1)} s`);
      assert.ok(x.fast < 110, `${why} after ${after} s: no snap (${x.fast.toFixed(0)} degrees a second)`);
      const end = Math.abs(x.end) % 360;
      assert.ok(Math.min(end, 360 - end) < 1.5, `${why} after ${after} s: upright (${x.end.toFixed(1)})`);
    }
  }
});

await ok('the_words_of_the_address_and_the_readout', () => {
  for (const w of ['on', 'back', 'off']) {
    assert.equal(rollWord(w), w);
    assert.equal(debugOf(`?vg-debug=roll:${w}`).camera.roll, w);
  }
  assert.equal(rollWord('left'), null);
  assert.equal(debugOf('?vg-debug=roll:left').camera?.roll, undefined);
  assert.equal(turnsOf(60, undefined, { word: 'off' }).length, 0);
  const on = turnsOf(60, undefined, { word: 'on' });
  assert.ok(on.length >= 4 && on[0].fromBar <= 2 && on.every((x) => x.name === 'whole'), `roll:on turns again and again (${on.length})`);
  assert.ok(turnsOf(60, undefined, { word: 'back' }).every((x) => x.name === 'stop'), 'roll:back stops on its back');
  const line = (fly) => readoutLines({ perf: { fly: { name: 'fast', v: 80, heat: 1, gait: 'cruise', since: 2, ...fly } }, fps: 60, canvas: [1, 1], dpr: 1, switches: [] }).find((x) => x.startsWith('slow roll')) ?? null;
  assert.equal(line({ roll: 'whole', rollLeft: 5, rollBars: 8 }), 'slow roll: whole, 5 of 8 bars left');
  assert.equal(line({ roll: null }), null);
});

/** A song flown inside a tube for its whole length (or, with `tubes`, in those of its scenes): `each(rig, t, vj)` sees every step. */
function fly(kind, seed, {
  bpm = 124, bars = 208, rate = 30, motion = 'full', level = 1, tube = TUBE, hollow = null, each,
}) {
  const main = songOf(kind, { seed, bpm, bars });
  const features = new Features();
  const terrain = createTerrain(seed);
  terrain.kind = tube ? 'tunnel' : 'ground';
  terrain.tube = tube;
  terrain.hollow = hollow;
  const rig = createRig({ seed });
  const feed = createFeed({ force: null });
  feed.director.state.seed = seed;
  let next = 0;
  for (let i = 0; i < Math.floor(main.seconds * rate); i++) {
    const t = (i + 1) / rate;
    const dt = 1 / rate;
    let frame = null;
    if (t >= next) {
      frame = main.frameAt(next);
      frame.t = next * 1000;
      next += 1 / 30;
      features.observe(frame);
    }
    features.step(dt, { gate: 1, mute: false });
    const events = feed.director.step(dt, {
      frame, raw: features.raw, values: features.values, now: t * 1000, offsetMs: 0, mute: false, pause: false,
    });
    feed.vj.step(dt, {
      director: feed.director.state, values: features.values, events, level, afford: { drift: 1, vjfx: true }, wallMs: t * 1000, keep: rig.acro().name !== null, jump() {},
    });
    const vj = feed.vj.V;
    rig.step(dt, {
      motion, aspect: 1.6, features: features.values, cues: { mute: false }, director: feed.director.state, events, vj, terrain, scenes: feed.vj.scenes,
    });
    vj.gait = rig.fly().gait;
    vj.rushLeft = rig.gait().left;
    vj.turn = rig.acro().name;
    each?.(rig, t, vj, feed);
  }
  return main.seconds;
}

/** What a flown song shows of it: the share of the time it turns, the turns, the seconds beside a figure, and the most the view tilts. */
function shown(kind, seed, more = {}) {
  const out = { on: 0, count: 0, both: 0, figures: 0, ways: new Set(), names: new Set(), tilt: 0, off: 0 };
  let figure = null;
  out.seconds = fly(kind, seed, {
    ...more,
    each: (rig, t, vj, feed) => {
      const r = rig.slow();
      const a = rig.acro();
      if (r.began) {
        out.count++;
        out.ways.add(r.dir);
        out.names.add(r.name);
      }
      if (r.name !== null) out.on += 1 / 30;
      if (r.name !== null && a.name !== null) out.both += 1 / 30;
      if (a.name !== null && figure === null) out.figures++;
      figure = a.name;
      if (r.name !== null && r.still > 0.8) out.off = Math.max(out.off, Math.abs(rig.cam.roll - r.roll) * DEG);
      out.tilt = Math.max(out.tilt, Math.abs(rig.cam.roll) * DEG);
      more.each?.(rig, t, vj, feed);
    },
  });
  return out;
}

await ok('in_a_tube_it_comes_often_and_never_beside_a_figure', () => {
  console.log('song     seed  bpm  turns  a minute  share of the time  figures  ways');
  let on = 0;
  let all = 0;
  for (const [kind, bpm] of [['edm', 124], ['dense', 174], ['flat', 100], ['dense', 85]]) {
    for (const seed of [3, 7, 12]) {
      const x = shown(kind, seed, { bpm, bars: 160 });
      console.log(`${kind.padEnd(8)} ${String(seed).padStart(4)} ${String(bpm).padStart(4)} ${String(x.count).padStart(6)} ${(x.count / (x.seconds / 60)).toFixed(2).padStart(9)} ${((100 * x.on) / x.seconds).toFixed(0).padStart(18)} ${String(x.figures).padStart(8)}  ${[...x.ways].join(' ')}`);
      assert.equal(x.both, 0, `${kind} ${seed}: never both`);
      assert.ok(x.count >= 3, `${kind} ${seed}: often (${x.count})`);
      on += x.on;
      all += x.seconds;
    }
  }
  const share = on / all;
  console.log(`   ${(100 * share).toFixed(0)} % of the time in a tube`);
  assert.ok(share > 0.3 && share < 0.75, `often, and not always (${(100 * share).toFixed(0)} %)`);
});

await ok('a_figure_still_has_its_rush_in_a_tube', () => {
  const x = shown('edm', 3, { bars: 208 });
  assert.ok(x.figures >= 1, 'a peak in a tube has its figure');
});

await ok('calm_still_and_the_open_land_have_none_and_a_hollow_wave_has', () => {
  for (const more of [{ motion: 'calm', level: 0.5 }, { motion: 'still', level: 0 }, { tube: null }]) {
    const x = shown('edm', 7, { bars: 100, ...more });
    assert.equal(x.count, 0, JSON.stringify(more));
  }
  const calm = shown('dense', 7, { bars: 100, motion: 'calm', level: 0.5 });
  assert.ok(calm.tilt <= 15, `Calm tilts by ${calm.tilt.toFixed(1)} degrees at the most`);
  assert.ok(shown('edm', 7, { bars: 100, tube: null, hollow: () => 1 }).count >= 2, 'inside a wave');
  assert.equal(shown('edm', 7, { bars: 100, tube: null, hollow: () => 0.2 }).count, 0, 'beside one');
});

await ok('the_view_follows_it_and_the_same_song_turns_the_same_way', () => {
  const path = (seed) => {
    const out = [];
    fly('edm', seed, { bars: 80, each: (rig) => out.push(rig.cam.roll) });
    return out;
  };
  assert.deepEqual(path(7), path(7));
  const x = shown('edm', 7, { bars: 120 });
  assert.ok(x.off < 14, `what the flight leans beside it stays small (${x.off.toFixed(1)} degrees)`);
});

await ok('a_wave_says_how_far_it_is_closed_and_a_zoom_goes_on_the_way_it_turns', () => {
  const of = (forms, form) => waves.hollow({ forms }, { form });
  assert.ok(of(['tunnel', 'swell'], 0) > 0.9 && of(['tunnel', 'swell'], 1) < 0.1, 'a tunnel that opens');
  assert.ok(of(['ice', 'tunnel'], 0) < 0.1 && of(['ice', 'tunnel'], 1) > 0.9, 'one that closes');
  assert.equal(of(['hang', 'ice'], 0.5), 0, 'none');
  // the view to the right (the picture's right side goes down) is the zoom's side -1
  for (const side of [1, -1]) for (const seed of [1, 2, 3]) assert.equal(beginZoom(restZoom({}), { seed, side }).side, side);
  assert.ok(new Set([1, 2, 3, 4, 5, 6].map((seed) => beginZoom(restZoom({}), { seed }).side)).size === 2, 'else the seed says');
});

console.log(`${n} ok`);
