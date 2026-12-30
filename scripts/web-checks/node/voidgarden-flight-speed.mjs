/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the speed of Void Garden's flight (themes/voidgarden/flight-drive.js, motion.js): the songs of the VJ
// simulation through the real features, director and live VJ and the rig over real terrain, in the three settings `fly:now`,
// `fly:fast` and `fly:faster`, and its gaits (flight-gait.js: the glide, the cruise and the rushes, `rush:middle|short|long|off`). Prints the
// tables (units a second in each gait; when a rush starts, why and for how many bars). Run: node voidgarden-flight-speed.mjs [part of a
// case's name]. `VG_THEME` points it at another copy of the theme.
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const motion = await load('motion.js');
const { createRig, JOURNEY_V } = motion;
const drive = await load('flight-drive.js');
const { PACES, TOPS, LOW, createDrive, gaitAt, leadOf, speedAt, tempoHeat, topOf } = drive;
const { HOWS, RUSHES, createGait, lengthOf, restOf } = await load('flight-gait.js');
const { createTerrain } = await load('layers/land.js');
const cacheMod = await load('layers/land-cache.js');
const { createFeed } = await load('scene-wire.js');
const { Features } = await load('features.js');
const { createV } = await load('vj/state.js');
const { songOf, stepFeed } = await import(new URL('./fixtures/vj-songs.mjs', import.meta.url));

const { okLater: ok } = cases(process.argv[2]);

/** The songs: a quiet start of `quiet` bars, then the kind of music under test (the edm brings its own parts). */
const SONGS = {
  calm: { kind: 'calm', bpm: 92, quiet: 0, bars: 26 },
  'heavy 85 bpm': { kind: 'dense', bpm: 85, quiet: 8, bars: 24 },
  // (its kicks start in full after its break, 80 bars in)
  'house 124 bpm': { kind: 'edm', bpm: 124, quiet: 0, bars: null, kicksAt: 80 },
  '174 bpm': { kind: 'dense', bpm: 174, quiet: 14, bars: 44 },
  'no drop 118 bpm': { kind: 'flat', bpm: 118, quiet: 10, bars: 36 },
};

/** The steps of a song (what `steps()` of the fixture yields), its quiet start first; `kicks` the second its kicks start. */
function songSteps({ kind, bpm, quiet, bars, kicksAt = null }, seed, rate) {
  const main = songOf(kind, { seed, bpm, bars });
  const bar = 240 / main.bpm;
  const start = quiet * bar;
  const intro = quiet > 0 ? songOf('calm', { seed, bpm: main.bpm, bars: quiet }) : null;
  const features = new Features();
  const seconds = start + main.seconds;
  function* steps() {
    let next = 0;
    for (let i = 0; i < Math.floor(seconds * rate); i++) {
      const t = (i + 1) / rate;
      let frame = null;
      if (t >= next) {
        frame = next < start ? intro.frameAt(next) : main.frameAt(next - start);
        frame.t = next * 1000;
        next += 1 / 30;
        features.observe(frame);
      }
      features.step(1 / rate, { gate: 1, mute: false });
      yield { t, dt: 1 / rate, frame, raw: features.raw, values: features.values };
    }
  }
  return { steps, seconds, kicks: kind === 'calm' ? null : kicksAt === null ? start : kicksAt * bar, calmTo: kicksAt === null ? start : 16 * bar };
}

/** A song flown at a setting, `rate` steps a second: the speeds, a second-by-second list, and what `each(rig, terrain, step, events, vj)` sees. The world
 * stays `kind`; `flat` flies over no land at all (the music alone moves the speed). */
function fly(song, seed, word, { rate = 60, each = null, motionLevel = 'full', kind = 'ground', shot = null, rush = null, flat = false, hold = null, cover = false } = {}) {
  const terrain = flat ? undefined : createTerrain(seed);
  if (terrain) terrain.kind = kind;
  const rig = createRig({ seed, force: { fly: word, shot, cut: false, rush } });
  const feed = createFeed({ force: null });
  feed.director.state.seed = seed;
  const { steps, seconds, kicks, calmTo } = songSteps(song, seed, rate);
  const v = [];
  let z = 0;
  for (const step of steps()) {
    const events = stepFeed(feed, step, { cover, jump() {} });
    const vj = feed.vj.V;
    const journey = vj.journey.kind;
    vj.journey.kind = null; // (the world stays: no journey is flown)
    if (hold) vj.rushHold = hold(step.t);
    rig.step(step.dt, {
      motion: motionLevel, aspect: 1.6, features: step.values, director: feed.director.state, events, vj, terrain, scenes: feed.vj.scenes,
    });
    vj.journey.kind = journey;
    v.push((z - rig.cam.anchorZ) / step.dt);
    z = rig.cam.anchorZ;
    each?.(rig, terrain, step, events, feed);
  }
  return { v, seconds, kicks, calmTo, rate, bar: 240 / feed.director.state.bpm };
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

/** The seconds after the kicks start until the flight is at 80 % of the pace it keeps from 6 to 16 s after them. */
function rise({ v, kicks, rate }) {
  if (kicks === null) return null;
  const from = Math.floor(kicks * rate);
  const keeps = mean(v.slice(from + 6 * rate, from + 16 * rate));
  for (let i = from; i < v.length; i++) if (v[i] >= 0.8 * keeps) return (i - from) / rate;
  return Infinity;
}

const WORDS = ['now', 'fast', 'faster'];
await ok('the_table_of_the_songs_in_the_three_settings', async () => {
  console.log('song               setting   frames   glide  cruise    rush     top   (units a second, over the ground)');
  for (const [name, song] of Object.entries(SONGS)) {
    const table = {};
    for (const rate of [60, 30]) {
      for (const word of WORDS) {
        const by = {
          glide: [], cruise: [], rush: [], quiet: [], kicks: [],
        };
        const gaits = [];
        const r = fly(song, 3, word, { rate, each: (rig) => gaits.push(rig.fly().gait) });
        for (let i = Math.floor(rate * 3); i < r.v.length; i++) {
          by[gaits[i] ?? 'cruise'].push(r.v[i]);
          (r.kicks === null || i < r.calmTo * rate ? by.quiet : i >= (r.kicks + 3) * rate ? by.kicks : []).push(r.v[i]);
        }
        const row = {
          quiet: mean(by.quiet), kicks: mean(by.kicks), cruise: mean(by.cruise), rush: mean(by.rush), top: Math.max(...r.v),
        };
        (table[rate] ??= {})[word] = row;
        const f = (x) => (x > 0 ? x.toFixed(1) : '-').padStart(7);
        console.log(`${name.padEnd(18)} ${word.padEnd(8)} ${String(rate).padStart(5)}  ${f(row.quiet)} ${f(word === 'now' ? row.kicks : row.cruise)} ${f(word === 'now' ? 0 : row.rush)} ${f(row.top)}`);
      }
    }
    for (const rate of [60, 30]) {
      const { now, fast, faster } = table[rate];
      const at = `${name}, ${rate} frames`;
      assert.ok(fast.quiet < 9 && faster.quiet < 10, `${at}: the quiet part glides (${fast.quiet.toFixed(1)}, ${faster.quiet.toFixed(1)})`);
      if (song.kind === 'calm') continue;
      assert.ok(fast.cruise > 0.38 * PACES.fast.top && fast.cruise < 0.62 * PACES.fast.top, `${at}: a beat cruises at about half the top (${fast.cruise.toFixed(1)})`);
      assert.ok(fast.rush > 0.8 * PACES.fast.top, `${at}: a rush is near the top (${fast.rush.toFixed(1)})`);
      assert.ok(fast.rush > 1.6 * now.kicks, `${at}: much faster than the plain factor (${fast.rush.toFixed(1)} against ${now.kicks.toFixed(1)})`);
      assert.ok(faster.rush > 1.25 * fast.rush, `${at}: faster is clearly over fast in a rush (${faster.rush.toFixed(1)} against ${fast.rush.toFixed(1)})`);
      assert.ok(faster.cruise > 1.2 * fast.cruise, `${at}: and in a cruise (${faster.cruise.toFixed(1)} against ${fast.cruise.toFixed(1)})`);
      // the same flight whatever the frame rate
      const slow = table[30].fast;
      assert.ok(Math.abs(slow.rush - table[60].fast.rush) < 0.05 * PACES.fast.top, `${name}: a rush at 30 frames (${slow.rush.toFixed(1)}) is a rush at 60 (${table[60].fast.rush.toFixed(1)})`);
    }
  }
});

/** The rushes of a flown song: when each began and ended (seconds), its bars, why, and whether a bar line was there at either end. */
function rushesOf(song, seed, rush, rate, more = {}) {
  const list = [];
  const share = { glide: 0, cruise: 0, rush: 0 };
  let was = null;
  let steps = 0;
  let wait = 0;
  let longest = 0;
  const run = fly(song, seed, 'fast', {
    rate, rush, flat: true, ...more,
    each: (rig, terrain, step, events, feed) => {
      const f = rig.fly();
      const line = events.some((e) => e.type === 'beat') && Math.round(feed.director.state.beat) % 4 === 0;
      steps++;
      share[f.gait]++;
      if (f.gait === 'rush' && was !== 'rush') list.push({ from: step.t, to: null, why: f.why, length: f.length, onLine: line, how: f.how, bars: 0 });
      const last = list.at(-1);
      if (f.gait === 'rush') {
        last.length = f.length;
        if (!last.why.endsWith(f.why)) last.why += `>${f.why}`;
        if (line && was === 'rush') last.bars++;
      }
      if (f.gait !== 'rush' && was === 'rush') Object.assign(last, { to: step.t, offLine: line, bars: last.bars + (line ? 1 : 0), beat: f.beat });
      // the bars with a beat and no rush
      if (f.gait === 'cruise') wait += 1 / rate; else wait = 0;
      longest = Math.max(longest, wait);
      was = f.gait;
    },
  });
  const minutes = run.seconds / 60;
  return { list, share: Object.fromEntries(Object.entries(share).map(([k, n]) => [k, n / steps])), minutes, bar: run.bar, longest: longest / run.bar };
}

/** The songs long enough for a rest and the next rush. */
const LONG = {
  calm: SONGS.calm,
  'heavy 85 bpm': { ...SONGS['heavy 85 bpm'], bars: 96 },
  'house 124 bpm': { ...SONGS['house 124 bpm'], bars: 208 },
  '174 bpm': { ...SONGS['174 bpm'], bars: 144 },
  'no drop 118 bpm': { ...SONGS['no drop 118 bpm'], bars: 112 },
};

await ok('a_rush_is_a_counted_number_of_bars_from_a_downbeat_to_a_downbeat_with_a_rest_after_it', async () => {
  console.log('song               setting  frames   a minute  bars each, why it opened          glide cruise rush %   longest wait (bars)');
  for (const [name, song] of Object.entries(LONG)) {
    for (const rush of ['middle', 'short', 'long']) {
      const at60 = [];
      for (const rate of [60, 30]) {
        for (const seed of [3, 7]) {
          const r = rushesOf(song, seed, rush, rate);
          const at = `${name}, ${rush}, ${rate} frames, seed ${seed}`;
          const pc = (x) => (100 * x).toFixed(0).padStart(4);
          if (seed === 3) console.log(`${name.padEnd(18)} ${rush.padEnd(8)} ${String(rate).padStart(5)} ${(r.list.length / r.minutes).toFixed(1).padStart(9)}   ${r.list.map((x) => `${x.bars}${x.why.at(0)}`).join(' ').padEnd(32)} ${pc(r.share.glide)} ${pc(r.share.cruise)} ${pc(r.share.rush)}     ${r.longest.toFixed(0)}`);
          if (song.kind === 'calm') {
            assert.equal(r.list.length, 0, `${at}: calm music never rushes`);
            continue;
          }
          assert.ok(r.list.length > 0, at);
          for (const [i, x] of r.list.entries()) {
            const it = `${at}, rush ${i + 1} at ${x.from.toFixed(1)} s (${x.why})`;
            assert.ok(x.onLine, `${it} starts on a downbeat`);
            if (x.to === null) continue; // (the song's end)
            const cut = x.beat < 0.5; // a break or the end of the music
            assert.ok(cut || x.offLine, `${it} ends on a downbeat`);
            assert.ok(x.bars <= 16 && (cut || x.bars >= 4), `${it} lasts 4 to 16 bars (${x.bars})`);
            const next = r.list[i + 1];
            if (next) assert.ok(next.from - x.to >= 7.9 * r.bar, `${it}: at least 8 bars before the next (${((next.from - x.to) / r.bar).toFixed(1)})`);
          }
          assert.ok(r.longest <= 32.5, `${at}: no more than 32 bars of beat without one (${r.longest.toFixed(1)})`);
          if (rush === 'middle') assert.ok(r.share.rush >= 0.2 && r.share.rush <= 0.36, `${at}: a quarter to a third of the song (${pc(r.share.rush)} %)`);
          if (seed === 3) {
            if (rate === 60) at60.push(...r.list);
            else assert.deepEqual(r.list.map((x) => [x.why, x.bars]), at60.map((x) => [x.why, x.bars]), `${name}, ${rush}: the same rushes at 30 frames as at 60`);
          }
        }
      }
    }
  }
});

await ok('the_next_rush_is_not_the_last_one_again_and_the_vj_may_hold_one_off', async () => {
  const flat = LONG['no drop 118 bpm'];
  const r = rushesOf({ ...flat, bars: 200 }, 5, 'middle', 30);
  assert.ok(r.list.length >= 5, `${r.list.length} rushes`);
  for (let i = 1; i < r.list.length; i++) assert.notEqual(r.list[i].how, r.list[i - 1].how, 'another way of flying');
  assert.ok(new Set(r.list.map((x) => x.how)).size >= 4 && r.list.every((x) => HOWS.includes(x.how)), 'and most of them in a song');
  assert.ok(new Set(r.list.map((x) => x.length)).size >= 2, 'the lengths vary');
  // held off for its whole length, a song has none; the rush waits, and comes on a downbeat once it may
  assert.equal(rushesOf(flat, 5, 'middle', 30, { hold: () => true }).list.length, 0, 'none while the VJ says no');
  const first = r.list[0].from;
  const late = rushesOf(flat, 5, 'middle', 30, { hold: (t) => t < first + 3 * r.bar }).list[0];
  assert.ok(late.from >= first + 3 * r.bar && late.from < first + 9 * r.bar && late.onLine, `held off for three bars (${((late.from - first) / r.bar).toFixed(1)} bars later)`);
  for (const [name, R] of Object.entries(RUSHES)) {
    if (!R) continue;
    for (let n = 0; n < 200; n++) assert.ok(lengthOf(R, 9, n) % 4 === 0 && lengthOf(R, 9, n) >= 4 && lengthOf(R, 9, n) <= 16, name);
    for (const bars of [4, 8, 12, 16]) assert.ok(restOf(R, bars) >= 8 && restOf(R, bars) >= restOf(R, bars - 4), `${name}: a longer rest after a longer rush`);
  }
});

await ok('no_lens_is_swapped_in_and_no_cover_lens_offered_while_a_rush_runs', async () => {
  // the wire writes the flight's gait into the VJ's state after the rig's step; with none written the same songs do swap lenses there
  const count = (told) => {
    const n = { rush: 0, else: 0, things: 0 };
    for (const seed of [3, 7, 11, 19]) {
      for (const song of [LONG['house 124 bpm'], LONG['174 bpm']]) {
        fly(song, seed, 'fast', {
          rate: 30, rush: 'short', flat: true, cover: true, each: (rig, terrain, step, events, feed) => {
            const rushing = rig.fly().gait === 'rush';
            for (const e of events) {
              if ((e.type === 'vj-swap' && e.cat === 'lens') || e.type === 'vj-cover-lens') n[was && rushing ? 'rush' : 'else']++;
              else if (e.type === 'vj-swap' && e.cat === 'object' && rushing) n.things++;
            }
            was = rushing;
            if (told) feed.vj.V.gait = rig.fly().gait;
          },
        });
      }
    }
    return n;
  };
  let was = false;
  const free = count(false);
  const held = count(true);
  console.log(`   lenses in a rush: ${free.rush} when the VJ is not told, ${held.rush} when it is; outside one ${held.else}; objects in a rush ${free.things} and ${held.things}`);
  assert.ok(free.rush > 0 && held.else > 0, 'the songs do swap lenses');
  assert.equal(held.rush, 0);
});

await ok('a_drop_a_return_and_a_build_open_one_and_a_break_or_a_silence_ends_it_at_once', async () => {
  const drive1 = (g, bars, set, out = []) => {
    // 32 steps to a bar of 2 s
    for (let i = 0; i < bars * 32; i++) {
      g.step(2 / 32, { downbeat: i % 32 === 0, beat: 1, heat: 0.6, drop: false, tension: 0, section: false, barS: 2, busy: false, seed: 3, audible: true, restart: false, ...set?.(i / 32) });
      out.push(g.gait);
    }
    return out;
  };
  const g = createGait({ name: 'middle' });
  drive1(g, 10);
  assert.equal(g.gait, 'cruise', 'a lukewarm groove cruises');
  drive1(g, 1, (b) => ({ drop: b >= 0.5, heat: 0.9 }));
  assert.equal(g.gait, 'cruise', 'a drop in the middle of a bar waits for the next');
  drive1(g, 1, () => ({ drop: true, heat: 0.9 }));
  assert.ok(g.gait === 'rush' && g.why === 'drop' && g.length === 16, `${g.gait} ${g.why} ${g.length}`);
  drive1(g, 15, () => ({ drop: true, heat: 0.9 }));
  assert.equal(g.left, 1, 'its last bar');
  drive1(g, 8, () => ({ drop: true, heat: 0.9 }));
  assert.equal(g.gait, 'cruise', 'then it cruises, though the drop goes on');
  // a short drop: it cools
  const c = createGait({ name: 'middle' });
  drive1(c, 9);
  drive1(c, 8, () => ({ drop: true, heat: 0.9 }));
  drive1(c, 1, () => ({ heat: 0.5 }));
  assert.equal(c.gait, 'cruise', 'a drop that cooled after 8 bars lets go');
  // a build: a ramp, which the drop turns into the rush
  const b = createGait({ name: 'middle' });
  drive1(b, 9);
  drive1(b, 2, () => ({ tension: 0.8 }));
  assert.ok(b.gait === 'rush' && b.why === 'build' && b.ramp > 0.4 && b.ramp < 0.6, `half way up after two bars (${b.ramp.toFixed(2)})`);
  drive1(b, 2, () => ({ tension: 0.9 }));
  drive1(b, 1, () => ({ drop: true, heat: 0.95 }));
  assert.ok(b.why === 'drop' && b.ramp === 1 && b.bars + b.left === 16, `${b.why}, ${b.bars} bars done and ${b.left} to go`);
  // a build that loses its kicks rises on, and its drop has two seconds to bring them back
  const riser = createGait({ name: 'middle' });
  drive1(riser, 9);
  drive1(riser, 4, () => ({ beat: 0, heat: 0.3, tension: 0.85 }));
  assert.ok(riser.gait === 'rush' && riser.why === 'build' && riser.ramp > 0.9, `${riser.gait} ${riser.why} ${riser.ramp.toFixed(2)}: up without a kick`);
  drive1(riser, 0.4, () => ({ beat: 0, heat: 0.4, drop: true }));
  drive1(riser, 2, () => ({ heat: 0.9, drop: true }));
  assert.ok(riser.gait === 'rush' && riser.why === 'drop', `${riser.gait} ${riser.why}: the drop takes it over`);
  const empty = createGait({ name: 'middle' });
  drive1(empty, 9);
  drive1(empty, 4, () => ({ beat: 0, heat: 0.3, tension: 0.85 }));
  drive1(empty, 2, () => ({ beat: 0, heat: 0.1 }));
  assert.equal(empty.gait, 'glide', 'a build that led to nothing lets go');
  // a break ends it at once, a silence too; the beat's return after it is a return
  drive1(b, 0.5, () => ({ beat: 0.1, heat: 0.2 }));
  assert.equal(b.gait, 'glide', 'a break ends it in the middle of a bar');
  drive1(b, 7.5, () => ({ beat: 0, heat: 0.1 }));
  drive1(b, 12, () => ({ heat: 0.3 }), []);
  const back = createGait({ name: 'middle' });
  drive1(back, 12, () => ({ heat: 0.6 }));
  drive1(back, 4, () => ({ beat: 0, heat: 0.1 }));
  drive1(back, 3, () => ({ heat: 0.6 }));
  assert.ok(back.gait === 'rush' && back.why === 'return', `${back.gait} ${back.why}: the strong part is back`);
  drive1(back, 0.25, () => ({ audible: false }));
  assert.notEqual(back.gait, 'rush', 'a pause ends it');
  const off = createGait({ name: 'off' });
  drive1(off, 40, () => ({ drop: true, heat: 1 }));
  assert.equal(off.count, 0, '`off` never rushes');
});

const DT = 1 / 60;
/** A step's music at full: kicks and snares at `bpm`, loud; `calm` a pad with no hit. */
function music(i, { bpm = 128, calm = false } = {}) {
  const every = Math.round(3600 / bpm);
  const events = [];
  if (i % every === 0) events.push({ type: 'beat', beat: i / every, bpm });
  if (!calm && i % every === 0) events.push({ type: 'kick', amp: 0.95 });
  if (!calm && i % (2 * every) === every) events.push({ type: 'snare', amp: 0.8 });
  if (!calm && i % Math.round(every / 2) === 0) events.push({ type: 'hat', amp: 0.6 });
  return {
    features: calm ? { loud: 0.12, l: 0.12, r: 0.12, bass: 0.15, flux: 0.02 } : { loud: 0.75, l: 0.75, r: 0.75, bass: 0.8, flux: 0.6 },
    events,
    beat: i / every,
    bpm,
  };
}
/** The director of a drop, at the music's beat: a rush of 16 bars from the first downbeat on. */
const inDrop = (i, fps) => ({ director: { section: 'drop', sections: 1, bpm: 128, beat: (i * 60 / fps) / Math.round(3600 / 128) } });

/** A rig flown on that music for `secs`; `set(i)` gives a step's own inputs, `each(rig, i)` looks after it. */
function flown({
  seed = 3, fly: word = 'fast', shot = 'plain', secs = 20, terrain = createTerrain(seed), dt = DT, set = null, each = null, rush = null, ...song
}) {
  const rig = createRig({ seed, force: { fly: word, shot, cut: false, rush } });
  const every = Math.max(1, Math.round(dt * 60));
  for (let i = 0; i < secs / dt; i++) {
    const m = music(i * every, song);
    if (every > 1) for (let k = 1; k < every; k++) m.events.push(...music(i * every + k, song).events);
    rig.step(dt, {
      motion: 'full', aspect: 1.6, features: m.features, director: { section: 'build', sections: 1, bpm: m.bpm, beat: m.beat }, events: m.events, terrain, budget: { rings: 1 }, ...set?.(i),
    });
    each?.(rig, i);
  }
  return rig;
}

await ok('hard_kicks_in_half_time_count_as_fast_and_a_pad_at_the_same_tempo_does_not', async () => {
  assert.ok(tempoHeat(85, 1) > tempoHeat(125, 1), 'hard kicks at 85 bpm are read at twice the beats');
  assert.ok(tempoHeat(85, 0) < 0.2, 'a soft song at 85 bpm is slow');
  assert.equal(tempoHeat(0, 1), 0);
  let was = 0;
  for (let bpm = 60; bpm <= 200; bpm += 2) {
    const h = tempoHeat(bpm, 0);
    assert.ok(h >= was, `rising with the tempo (${bpm})`);
    was = h;
  }
  const heavy = flown({ bpm: 85, rush: 'off' }).flightV();
  const pad = flown({ bpm: 85, calm: true, rush: 'off' }).flightV();
  assert.ok(heavy > 8 * pad && pad < 8, `${heavy.toFixed(1)} against ${pad.toFixed(1)} units a second`);
});

await ok('the_heat_rises_within_two_beats_falls_over_seconds_and_a_mute_or_one_lone_hit_does_not_hold_it', async () => {
  const d = createDrive();
  const loud = { l: 0.7, r: 0.7, loud: 0.7, bass: 0.8, flux: 0.5 };
  const run = (secs, f, hits, audible = true) => {
    for (let i = 0; i < secs * 60; i++) d.step(DT, f, hits && i % 28 === 0 ? [{ type: 'kick', amp: 1 }, { type: 'snare', amp: 0.8 }] : [], 128, audible);
    return d.heat;
  };
  const up = run(0.95, loud, true);
  const full = run(6, loud, true);
  assert.ok(up > 0.75 * full, `two beats bring three quarters of it (${up.toFixed(2)} of ${full.toFixed(2)})`);
  const quiet = { l: 0.08, r: 0.08, loud: 0.3, bass: 0.1, flux: 0 };
  const one = run(1, quiet, false);
  assert.ok(one > 0.35 * full, `a bar's rest keeps a part of it (${one.toFixed(2)})`);
  assert.ok(run(7, quiet, false) < 0.05, 'and it lets go');
  run(6, loud, true);
  run(8, loud, true, false);
  assert.ok(d.heat < 0.05, `a mute lets go of it (${d.heat.toFixed(2)})`);
  d.reset();
  d.step(DT, quiet, [{ type: 'kick', amp: 1 }], 0, true);
  assert.ok(run(1, quiet, false) < 0.05, 'a lone hit in the quiet is no heat');
});

await ok('no_word_of_the_songs_parts_moves_the_heat_and_no_word_makes_calm_music_rush', async () => {
  for (const section of ['intro', 'build', 'drop', 'break']) {
    let most = 0;
    let rushed = 0;
    flown({ calm: true, secs: 30, set: (i) => ({ director: { ...inDrop(i, 60).director, section } }), each: (r) => { most = Math.max(most, r.flightV()); if (r.fly().gait === 'rush') rushed++; } });
    assert.ok(rushed === 0 && most < 9, `a pad called a ${section}: ${most.toFixed(1)} units a second, ${rushed} steps of a rush`);
  }
  const at = (section, calm) => flown({ calm, rush: 'off', set: () => ({ director: { section, sections: 1, bpm: 128, beat: 0 } }) }).flightV();
  for (const calm of [true, false]) {
    const all = ['intro', 'build', 'drop', 'break'].map((s) => at(s, calm));
    // (a build's dolly is its only say)
    assert.ok(Math.max(...all) <= 1.25 * Math.min(...all), `${calm ? 'calm' : 'wild'}: ${all.map((v) => v.toFixed(1))}`);
  }
});

await ok('each_kind_of_world_has_its_own_top_and_the_weak_step_a_lower_one', async () => {
  for (const word of ['fast', 'faster']) {
    const P = PACES[word];
    const row = [];
    for (const kind of Object.keys(TOPS)) {
      const terrain = createTerrain(3);
      terrain.kind = kind;
      for (const rings of [1, 0.4]) {
        let top = 0;
        const rig = flown({
          fly: word, secs: 14, terrain, shot: 'race', set: (i) => ({ budget: { rings }, ...inDrop(i, 60) }), each: (r) => { top = Math.max(top, r.flightV()); },
        });
        const cap = topOf(P, kind, rings);
        assert.ok(top <= cap * 1.001, `${word} ${kind} rings ${rings}: under its top (${top.toFixed(1)} of ${cap.toFixed(1)})`);
        assert.ok(rig.flightV() > 0.6 * cap, `${word} ${kind} rings ${rings}: near it in a rush (${rig.flightV().toFixed(1)} of ${cap.toFixed(1)})`);
        if (rings === 1) row.push(`${kind} ${top.toFixed(0)}`);
      }
    }
    console.log(`   ${word}: ${row.join(', ')} units a second`);
    assert.ok(TOPS.underwater < TOPS.space && TOPS.space <= TOPS.sky && TOPS.sky < TOPS.data, 'the sea, space and the sky keep a little calmer');
  }
  assert.ok(speedAt(PACES.fast, 0, 'ground') === LOW && speedAt(PACES.faster, 0, 'sky') === LOW, 'no heat is the same glide everywhere');
});

await ok('a_journey_is_flown_at_its_own_pace_and_the_speed_comes_back_gently', async () => {
  let before = 0;
  let after = 0;
  let worst = 0;
  let was = 0;
  let jump = 0;
  const V = createV();
  V.level = 1;
  V.part = 'drop';
  flown({
    secs: 26,
    set: (i) => {
      V.journey.kind = i >= 600 && i < 1080 ? 'arch' : null;
      return { vj: V, ...inDrop(i, 60) };
    },
    each: (r, i) => {
      const v = r.flightV();
      if (i === 599) before = v;
      if (i > 690 && i < 1080) worst = Math.max(worst, v);
      if (i >= 1080) jump = Math.max(jump, v - was);
      if (i === 26 * 60 - 1) after = v;
      was = v;
    },
  });
  assert.ok(before > 50, `fast before it (${before.toFixed(1)})`);
  assert.ok(worst <= JOURNEY_V * 1.05, `held in it from a second and a half on (${worst.toFixed(1)})`);
  assert.ok(jump * 60 <= 60 && after > 0.85 * before, `back after it without a jump (${(jump * 60).toFixed(1)} units a second, a second; ${after.toFixed(1)})`);
});

await ok('still_and_reduced_motion_fly_the_plain_factor_and_calm_halves_the_speed', async () => {
  const path = (word, set) => {
    const out = [];
    flown({ fly: word, secs: 8, shot: null, set: () => set, each: (r) => out.push(r.cam.x, r.cam.y, r.cam.z, r.cam.fov, r.cam.roll) });
    return out;
  };
  assert.deepEqual(path('faster', { motion: 'still' }), path('now', { motion: 'still' }), 'Still');
  const V = createV();
  V.level = 0;
  assert.deepEqual(path('faster', { vj: V }), path('now', { vj: V }), 'reduced motion');
  const full = flown({ secs: 16 }).flightV();
  const calm = flown({ secs: 16, set: () => ({ motion: 'calm' }) }).flightV();
  assert.ok(calm < 0.55 * full && calm > 0.4 * full, `Calm: ${calm.toFixed(1)} against ${full.toFixed(1)}`);
});

await ok('the_view_turns_with_the_bends_no_faster_than_the_setting_and_leans_into_them', async () => {
  for (const word of ['fast', 'faster']) {
    const P = PACES[word];
    let worst = 0;
    let lean = 0;
    let into = 0;
    let turns = 0;
    for (const seed of [1, 4, 9]) {
      const terrain = createTerrain(seed);
      let was = null;
      flown({
        fly: word, seed, terrain, secs: 24, shot: 'skim', set: (i) => inDrop(i, 60),
        each: (r, i) => {
          const z = r.cam.anchorZ;
          const h = Math.atan((terrain.riverX(z - 1) - terrain.riverX(z)));
          if (was !== null && i > 120) {
            const w = (h - was) / DT;
            worst = Math.max(worst, Math.abs(w));
            lean = Math.max(lean, Math.abs(r.cam.roll));
            if (Math.abs(w) > 0.35) {
              turns++;
              if (w * r.cam.roll < 0) into++;
            }
          }
          was = h;
        },
      });
    }
    // (the bend ahead is read a second out while the speed falls over about one, so a turn may pass the limit by a little)
    assert.ok(worst <= P.yaw * 1.25, `${word}: the turn holds (${worst.toFixed(2)} radians a second, ${P.yaw} asked)`);
    // (a rush leans 1.6 times as far)
    assert.ok(lean <= P.bank * 1.6 + 0.02 && lean > 0.15, `${word}: it leans (${lean.toFixed(2)})`);
    assert.ok(into > 0.8 * turns && turns > 20, `${word}: into the bend (${into} of ${turns})`);
  }
});

await ok('the_flight_clears_the_ground_at_the_top_speed', async () => {
  for (const word of ['now', 'fast', 'faster']) {
    let low = 99;
    let under = 0;
    let steps = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const terrain = createTerrain(seed);
      flown({
        fly: word, seed, terrain, secs: 24, shot: null, dt: 1 / 30, set: (i) => inDrop(i, 30),
        each: (r, i) => {
          if (i < 60) return;
          const up = r.cam.y - Math.max(terrain.height(r.cam.x, r.cam.z), 0);
          low = Math.min(low, up);
          steps++;
          if (up < 1.35) under++;
        },
      });
    }
    console.log(`   ${word}: ${low.toFixed(2)} units over the ground at the least`);
    assert.ok(low >= 1.3 && under <= steps * 0.001, `${word}: ${low.toFixed(2)} at the least, held up by the last guard in ${under} of ${steps} steps`);
  }
});

await ok('the_flight_meets_no_tree_on_its_line_or_beside_it', async () => {
  // a tree is met when the camera passes inside its crown, under its top: islands in a split river (17.83), a shot beside the line over a forest (11)
  const { treesAround } = await import(new URL('layers/flora.js', THEME));
  const met = (word, seed, shot, lane) => {
    const terrain = createTerrain(seed);
    const rig = createRig({ seed, force: { fly: word, shot, cut: false } });
    const hit = new Set();
    let trees = [], from = Infinity;
    for (let i = 0; i < 25 * 60; i++) {
      const events = i % 29 === 0 ? [{ type: 'beat', beat: i / 29, bpm: 124 }, { type: 'kick', amp: 1 }] : [];
      rig.step(1 / 60, {
        budget: { rings: 1 }, motion: 'full', aspect: 1.6, features: { loud: 0.7, bass: 0.7, flux: 0.3 },
        director: { section: 'drop', bpm: 124, beat: i / 29 }, events, terrain,
      });
      const c = rig.cam;
      if (Math.abs(from - c.z) > 30) {
        from = c.z;
        const found = treesAround(terrain, seed, { x: c.x, z: c.z }, { x: 0, z: -1 }, 1, ['near', 'spire'], null, null, lane);
        trees = [...found.near.map((t) => ({ ...t, r: t.size * 0.5 })), ...found.spires.map((t) => ({ ...t, r: t.size * 0.2 }))];
      }
      for (const t of trees) if (Math.hypot(t.x - c.x, t.z - c.z) < t.r && c.y < t.y + t.size) hit.add(`${t.x},${t.z}`);
    }
    return hit.size;
  };
  assert.ok(met('fast', 17.83, 'skim', false) > 10, 'the line runs through trees where no lane is kept');
  for (const word of ['fast', 'faster']) {
    for (const [seed, shot] of [[17.83, 'skim'], [17.83, null], [11, null]]) assert.equal(met(word, seed, shot, true), 0, `${word}, seed ${seed}, ${shot ?? 'its own shots'}`);
  }
});

await ok('the_land_cache_has_no_hole_and_draws_nothing_at_once_under_the_flight_itself', async () => {
  // (five quiet seconds, then the kicks, under a shot that looks ahead: a cut and a view that swings home from behind draw levels at once at any speed)
  const T = await import(new URL('vendor/three.webgpu.js', THEME));
  const S = await import(new URL('vendor/three.tsl.js', THEME));
  const land = await load('layers/land.js');
  const sky = await load('layers/sky.js');
  const { CACHE, createLandCache, levelTexel } = cacheMod;
  // (measured from the camera's own place, as the shading reads the levels: a shot carries it up to 12 units off the flight's place)
  const SERVE = [[0, 30], [30, 60], [60, 120], [120, 240]];
  for (const [word, seed, rings, fps] of [
    ['fast', 7, 1, 60], ['fast', 3, 1, 30], ['fast', 12, 0.4, 60], ['fast', 12, 0.4, 30], ['fast', 2, 0.4, 30], ['fast', 9, 0.4, 30], ['fast', 5, 0.55, 20], ['fast', 8, 1, 20],
    ['faster', 7, 1, 60], ['faster', 3, 1, 30], ['faster', 12, 0.4, 60], ['faster', 12, 0.4, 30], ['faster', 5, 0.55, 20], ['faster', 8, 1, 20],
  ]) {
    const terrain = createTerrain(seed);
    const renderer = {
      autoClear: true, backend: {}, getRenderTarget: () => null, setRenderTarget() {}, render() {},
    };
    const ctx = {
      T, S, gpu: { renderer }, caps: { tier: 'webgpu', floatTargets: true }, lib: { uniformBlock: () => ({}) }, u: {},
    };
    const cache = createLandCache(ctx, land.terrainNodes(ctx), sky.shading(ctx));
    let holes = 0;
    let top = 0;
    let flownS = 0;
    let sum = 0;
    let tiles = 0;
    let most = 0;
    flown({
      fly: word, seed, terrain, dt: 1 / fps, secs: 30, shot: 'skim',
      set: (i) => ({ budget: { rings }, ...(i < 5 * fps ? { features: music(i, { calm: true }).features, events: [] } : inDrop(i, fps)) }),
      each: (r, f) => {
        const before = cache.stats().tiles;
        cache.update({ cam: r.cam, budget: { rings }, dt: 1 / fps }, terrain);
        if (f < 2 * fps) return;
        top = Math.max(top, r.flightV());
        if (r.gait().gait === 'rush') {
          flownS += 1 / fps;
          sum += r.flightV() / fps;
          const drawn = cache.stats().tiles - before;
          tiles += drawn;
          most = Math.max(most, drawn);
        }
        const { z } = r.cam;
        for (let k = 0; k < SERVE.length; k++) {
          const shown = cache.levels[k].shown;
          const tau = CACHE.tile * levelTexel(k);
          if (!shown || !(shown.z0 * tau <= z - SERVE[k][1] && shown.z1 * tau >= z - SERVE[k][0])) holes++;
        }
      },
    });
    const at = `${word}, seed ${seed}, rings ${rings}, ${fps} frames a second, up to ${top.toFixed(0)} units a second`;
    console.log(`   ${at} (${(sum / flownS).toFixed(0)} in ${flownS.toFixed(0)} s of rush): ${holes} holes, ${cache.stats().sync - CACHE.levels} levels drawn at once, ${cache.stats().caught} caught up by a row; ${(tiles / flownS).toFixed(0)} tiles a second, ${(tiles / flownS / fps).toFixed(0)} a frame, ${most} at the most`);
    assert.equal(holes, 0, at);
    assert.equal(cache.stats().sync, CACHE.levels, `${at}: no level is drawn at once after the first`);
  }
});

await ok('at_20_frames_a_second_the_near_ground_in_the_picture_is_all_on_the_finest_level', async () => {
  const T = await import(new URL('vendor/three.webgpu.js', THEME));
  const S = await import(new URL('vendor/three.tsl.js', THEME));
  const land = await load('layers/land.js');
  const sky = await load('layers/sky.js');
  const { aimCamera } = await load('layers.js');
  const { CACHE, createLandCache, levelTexel } = cacheMod;
  const camera = new T.PerspectiveCamera();
  const ray = new T.Vector3();
  const at = new T.Vector3();
  for (const [word, seed, shot] of [['now', 8, 'skim'], ['fast', 8, 'skim'], ['faster', 8, 'skim'], ['fast', 5, null]]) {
    const terrain = createTerrain(seed);
    const renderer = {
      autoClear: true, backend: {}, getRenderTarget: () => null, setRenderTarget() {}, render() {},
    };
    const ctx = {
      T, S, gpu: { renderer }, caps: { tier: 'webgpu', floatTargets: true }, lib: { uniformBlock: () => ({}) }, u: {},
    };
    const cache = createLandCache(ctx, land.terrainNodes(ctx), sky.shading(ctx));
    let points = 0;
    let coarse = 0;
    let least = 99;
    flown({
      fly: word, seed, terrain, dt: 1 / 20, secs: 30, shot, set: (i) => ({ budget: { rings: 1 }, ...inDrop(i, 20) }),
      each: (r, f) => {
        cache.update({ cam: r.cam, budget: { rings: 1 }, dt: 1 / 20 }, terrain);
        const { shown } = cache.levels[0];
        if (f < 40 || f % 3 || !shown) return;
        const tau = CACHE.tile * levelTexel(0);
        aimCamera(camera, r.cam);
        camera.updateMatrixWorld();
        // the ground under a grid of the picture's lower half, up to 20 units out: a level blends into the next over its outer tile
        for (const y of [-1, -0.8, -0.6, -0.4]) for (const x of [-1, -0.5, 0, 0.5, 1]) {
          ray.set(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
          for (let d = 0.5; d < 20; d += 0.5) {
            at.copy(camera.position).addScaledVector(ray, d);
            if (at.y > Math.max(0, terrain.height(at.x, at.z))) continue;
            const inside = Math.min(at.x - shown.x0 * tau, shown.x1 * tau - at.x, at.z - shown.z0 * tau, shown.z1 * tau - at.z);
            points++;
            least = Math.min(least, inside);
            if (inside < tau) coarse++;
            break;
          }
        }
      },
    });
    console.log(`   ${word}, seed ${seed}: ${points} points of ground within 20 units, at least ${least.toFixed(1)} units inside the finest level`);
    assert.ok(points > 1000, `${word}, seed ${seed}: ${points} points`);
    assert.equal(coarse, 0, `${word}, seed ${seed}`);
  }
});

await ok('what_is_placed_ahead_goes_further_out_with_the_speed', async () => {
  assert.equal(leadOf(8), 0);
  assert.equal(leadOf(30), 0);
  for (let v = 31; v < 120; v += 1) assert.ok(leadOf(v) > leadOf(v - 1));
  // the title's letters on the land stand 72 units out: with the lead they are ahead for over a second and a half at any speed
  for (const v of [40, 60, 84, 116]) assert.ok((72 - 12 + leadOf(v)) / v > 1.4, `${v} units a second: ${((60 + leadOf(v)) / v).toFixed(2)} s`);
});

await ok('a_slow_machine_rushes_as_fast_and_only_the_weak_land_step_holds_it', async () => {
  const tops = {};
  for (const word of ['fast', 'faster']) {
    const at = {};
    for (const [fps, rings] of [[60, 1], [30, 1], [20, 1], [60, 0.4], [30, 0.4], [20, 0.4]]) {
      const v = [];
      const cruise = [];
      flown({
        fly: word, dt: 1 / fps, secs: 44, shot: 'skim',
        // (a page opened in the middle of a loud song: 8 bars of rush, then the cruise, and a drop half a minute in)
        set: (i) => ({ budget: { rings }, director: { ...inDrop(i, fps).director, section: i < 30 * fps ? 'groove' : 'drop' } }),
        each: (r, i) => { if (i > 35 * fps) v.push(r.flightV()); else if (i > 22 * fps && i < 29 * fps) cruise.push(r.flightV()); },
      });
      at[`${fps} ${rings}`] = mean(v);
      console.log(`   ${word}, ${fps} frames a second, rings ${rings}: ${mean(cruise).toFixed(0)} in the cruise, ${mean(v).toFixed(0)} in the rush`);
      assert.ok(mean(v) > 1.35 * mean(cruise), `${word} ${fps} ${rings}: a rush is felt (${mean(cruise).toFixed(1)} to ${mean(v).toFixed(1)})`);
    }
    tops[word] = at;
    assert.ok(at['30 1'] > 0.95 * at['60 1'], `${word}: as fast at 30 frames (${at['30 1'].toFixed(1)} against ${at['60 1'].toFixed(1)})`);
    assert.ok(at['20 1'] > 0.85 * at['60 1'], `${word}: nearly as fast at 20 (${at['20 1'].toFixed(1)})`);
    assert.ok(at['20 0.4'] > 0.85 * at['60 0.4'], `${word}: the weak step holds its own top at 20 frames too (${at['20 0.4'].toFixed(1)} against ${at['60 0.4'].toFixed(1)})`);
  }
  for (const k of Object.keys(tops.fast)) assert.ok(tops.faster[k] > 1.2 * tops.fast[k], `${k}: faster is clearly over fast (${tops.faster[k].toFixed(1)} against ${tops.fast[k].toFixed(1)})`);
});

console.log(`${n} cases`);
