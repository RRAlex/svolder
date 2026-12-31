/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the mosaic lens (layers/lens-mosaic.js, tsl/lens-mosaic.js): the music plays its tiles. The lens's own shader text (tsl/lens.js `apply`, the
// mosaic's branch) is worked out on numbers over a made-up picture, with the numbers the real director gives it: with no beat nothing moves; a kick lifts a
// few tiles, others each time; a snare's wave turns tile after tile over, outward from one point; the tiles are large in a calm part and finer as the music
// gets denser, changing on a bar only; all of it settles into the same quiet, flat picture. The tiles follow the lens's shape, edges lie on whole pixels, the slots go their own ways, Calm moves
// half as much and Still nothing, a still is the live picture at rest, and the pass reads the picture and its bloom once.
// Run: node voidgarden-lens-mosaic.mjs [part of a case's name]; `VG_THEME` points at another copy of the theme.
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { apart, changed, lensOn, middle, share } from './fixtures/lens-numbers.mjs';
import { cases, failed, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { SHAPES, fitShape, shapeSdf } = await import(`${THEME}layers/lens.js`);
const { TILES, leastOf, levelOf, tileSide } = await import(`${THEME}layers/lens-mosaic.js`).catch(() => ({ TILES: null }));
const { TILE } = await import(`${THEME}tsl/lens-mosaic.js`).catch(() => ({ TILE: null }));
const only = process.argv[2] ?? '';
const { tried } = cases();
const ok = (name, fn) => { if (name.includes(only)) tried(name, fn); };
const okLater = async (name, fn) => {
  if (!name.includes(only)) return;
  const said = await fn().then(() => null, (e) => e);
  tried(name, () => { if (said) throw said; });
};

// (tall enough for a lens over the whole picture to have all three sizes)
const W = 640;
const H = 480;
const ASPECT = W / H;
const { screen, player: playerOf, net: netOf } = await lensOn(THEME, 'mosaic');
const player = (more) => playerOf({ aspect: ASPECT, height: H, ...more });
const NONE = Object.freeze([]);
const scr = screen(W, H);
/** The same over a picture of one colour, for the lines between the tiles. */
const flat = screen(W, H, { plain: [0.5, 0.5, 0.5] });
const net = (p, more) => netOf(p, { to: scr, ...more });
/** The joints between the tiles along the row `at`: where each begins and ends. */
function lines(p, { to = flat, at = null } = {}) {
  to.take(p.lens.state, p.lens.slots);
  const y = at ?? Math.floor(to.h / 2) + 3;
  const dark = [];
  for (let x = 0; x < to.w; x++) dark.push(Math.max(...to.colour(x, y)) < 0.45);
  const out = [];
  for (let x = 1; x < to.w; x++) if (dark[x] && !dark[x - 1]) { let e = x; while (dark[e]) e++; out.push([x, e]); }
  return out;
}
const pitch = (p, more) => { const l = lines(p, more); return l.slice(1, -1).map((q, i) => q[0] - l[i][0]); };

const CALM = { energy: 0.12 };
const DENSE = { energy: 1 };

// ---- the cases

ok('with_no_beat_nothing_changes', () => {
  const p = player().run(3, CALM);
  const a = net(p);
  p.run(2.3, { ...CALM, bars: false });
  assert.equal(changed(a, net(p), 0.0001).length, 0);
});

ok('a_kick_lifts_a_few_tiles_others_each_time_and_they_settle', () => {
  const p = player().run(3, CALM);
  const rest = net(p);
  const lifted = [];
  for (let k = 0; k < 3; k++) {
    p.step(1 / 60, { ...CALM, hits: [{ type: 'kick', amp: 1 }] });
    p.run(0.07, CALM);
    const now = changed(rest, net(p), 0.08);
    assert.ok(now.length / rest.length > 0.015 && now.length / rest.length < 0.3, `kick ${k}: ${(100 * now.length / rest.length).toFixed(1)} % of the picture`);
    lifted.push(new Set(now.map(([x, y]) => `${x},${y}`)));
    p.run(1.5, { ...CALM, bars: false });
    assert.equal(changed(rest, net(p), 0.01).length, 0, 'it does not settle');
  }
  const both = [...lifted[0]].filter((q) => lifted[1].has(q)).length;
  assert.ok(both < 0.5 * Math.min(lifted[0].size, lifted[1].size), 'the next kick lifts the same tiles');
});

ok('a_lifted_tile_is_larger_and_lit', () => {
  const p = player().run(3, CALM);
  const rest = lines(p);
  let wider = 0;
  let brighter = 0;
  for (let k = 0; k < 6; k++) {
    const was = net(p);
    p.step(1 / 60, { ...CALM, hits: [{ type: 'kick', amp: 1 }] });
    p.run(0.05, CALM);
    const now = net(p);
    brighter += now.filter((q, i) => Math.max(...q[2]) > Math.max(...was[i][2]) + 0.15).length;
    // a joint that a lifted tile now covers
    flat.take(p.lens.state, p.lens.slots);
    for (let y = 8; y < H; y += 20) for (const [a, b] of rest.slice(1, -1)) if (Math.max(...flat.colour((a + b) >> 1, y)) > 0.55) wider++;
    p.run(1.4, { ...CALM, bars: false });
  }
  assert.ok(wider > 0, 'none comes over its joint');
  assert.ok(brighter > 10, 'none is lit');
});

ok('a_snare_turns_the_tiles_over_outward_from_one_point_and_they_settle', () => {
  const p = player().run(3, CALM);
  const rest = net(p);
  p.step(1 / 60, { ...CALM, hits: [{ type: 'snare', amp: 1 }] });
  const r = p.lens.state.tiles ?? { ox: 0, oy: 0 };
  const seen = new Set();
  const front = [];
  for (let i = 0; i < 14; i++) {
    p.run(4 / 60, { ...CALM, bars: false });
    const now = changed(rest, net(p), 0.06);
    for (const [x, y] of now) seen.add(`${x},${y}`);
    if (now.length > 30) front.push(now.reduce((s, [x, y]) => s + Math.hypot((x - W / 2) / H - r.ox, (y - H / 2) / H - r.oy), 0) / now.length);
  }
  assert.ok(seen.size > 0.9 * rest.length, `${(100 * seen.size / rest.length).toFixed(0)} % of the picture turned over`);
  assert.ok(front.length >= 5 && front.at(-1) > front[0] + 0.3, `it runs from ${front[0]?.toFixed(2)} to ${front.at(-1)?.toFixed(2)} heights`);
  for (let i = 1; i < front.length; i++) assert.ok(front[i] > front[i - 1] - 0.03, `the wave runs back: ${front.map((v) => v.toFixed(2))}`);
  p.run(0.5, { ...CALM, bars: false });
  assert.equal(changed(rest, net(p), 0.01).length, 0, 'it does not settle');
});

ok('the_song_s_own_kick_and_snare_play_it_also_when_the_lens_hangs_on_a_cable', () => {
  const p = player().run(1, CALM);
  const song = [{ type: 'kick', amp: 1 }];
  p.lens.step(1 / 60, { events: NONE, hits: song, energy: 0.1, vj: null });
  p.lens.step(0.05, { events: NONE, hits: NONE, energy: 0.1, vj: null });
  assert.ok(p.lens.state.tiles?.lift > 0.8);
  p.lens.step(1 / 60, { events: NONE, hits: [{ type: 'snare', amp: 1 }], energy: 0.1, vj: null });
  assert.ok(p.lens.state.tiles.wave[0] >= 0);
});

ok('waves_start_at_other_points', () => {
  const p = player().run(1, CALM);
  const at = new Set();
  for (let k = 0; k < 6; k++) {
    p.step(1 / 60, { ...CALM, hits: [{ type: 'snare', amp: 1 }] });
    at.add(`${p.lens.state.tiles?.ox.toFixed(2)},${p.lens.state.tiles?.oy.toFixed(2)}`);
    p.run(1.2, { ...CALM, bars: false });
  }
  assert.ok(at.size >= 5, `${at.size} points`);
});

ok('a_calm_part_has_large_tiles_and_a_dense_one_fine_ones_and_the_size_turns_on_a_bar', () => {
  const p = player();
  p.run(6, CALM);
  const large = middle(pitch(p));
  p.run(1, { ...DENSE, bars: false });
  assert.equal(middle(pitch(p)), large, 'it changes with no bar');
  const starts = [];
  let turning = false;
  p.run(9, DENSE, (t, bar) => {
    const now = (p.lens.state.tiles?.turn ?? -1) >= 0;
    if (now && !turning) starts.push(bar);
    turning = now;
  });
  const fine = middle(pitch(p));
  assert.equal(large, 4 * fine, `large ${large}, fine ${fine} pixels`);
  assert.equal(starts.length, 2, `${starts.length} changes`);
  assert.ok(starts.every(Boolean), 'a change starts off the bar');
  const held = net(p);
  p.run(8, DENSE);
  assert.equal(changed(held, net(p), 0.0001).length, 0, 'it does not hold');
  p.run(12, CALM);
  assert.equal(middle(pitch(p)), large, 'it does not come back');
});

ok('a_change_of_size_is_a_move_tile_after_tile', () => {
  const p = player();
  p.run(6, CALM);
  const before = net(p);
  let start = null;
  const steps = [];
  let was = before;
  p.run(6, DENSE, (t) => {
    if (start === null && (p.lens.state.tiles?.turn ?? -1) >= 0) start = t;
    if (start === null || t - start > 1.1) return;
    if (Math.round((t - start) * 60) % 6 !== 0) return;
    const now = net(p, { gap: 21 });
    if (steps.length) steps.at(-1).moved = share(was, now, 0.03);
    was = now;
    steps.push({ t: t - start, moved: 0 });
  });
  assert.ok(steps.length > 6, 'no change of size');
  const most = Math.max(...steps.map((q) => q.moved));
  assert.ok(steps.filter((q) => q.moved > 0.02).length >= 5, `seen in ${steps.filter((q) => q.moved > 0.02).length} tenths of a second`);
  assert.ok(most < 0.85, `${(100 * most).toFixed(0)} % of the picture changes in a tenth of a second`);
});

ok('nothing_jumps_when_a_change_begins_or_ends', () => {
  // (from frame to frame at the very ends of a change a tile stands where it stood)
  for (const [from, to] of [[CALM, DENSE], [DENSE, CALM]]) {
    const p = player();
    p.run(from === CALM ? 6 : 10, from);
    let was = net(p, { gap: 14 });
    let turning = false;
    let seen = 0;
    p.run(5, to, () => {
      const now = (p.lens.state.tiles?.turn ?? -1) >= 0;
      if (now !== turning) {
        const next = net(p, { gap: 14 });
        assert.ok(share(was, next, 0.05) < 0.03, `${(100 * share(was, next, 0.05)).toFixed(1)} % of the picture jumps as it ${now ? 'begins' : 'ends'}`);
        seen++;
      }
      turning = now;
      was = now || (p.lens.state.tiles?.want ?? null) !== null || p.beat % 4 > 3.9 || p.beat % 4 < 0.1 ? net(p, { gap: 14 }) : was;
    });
    assert.ok(seen >= 2, 'no change of size');
  }
});

ok('no_tile_is_asked_to_do_two_things_at_once', () => {
  // (every kind of hit, at every tempo: on each distance from the point at most one of the two waves and the change is turning a tile)
  assert.ok(TILES, 'there is no play');
  let roll = 7;
  const chance = () => { roll = (roll * 16807) % 2147483647; return roll / 2147483647; };
  let waves = 0;
  let changes = 0;
  for (const bpm of [64, 90, 120, 128, 150, 174, 190]) {
    const p = player({ bpm, seed: bpm });
    let busy = 0.3;
    for (let i = 0; i < 60 * 40; i++) {
      if (chance() < 0.004) busy = chance() < 0.5 ? 0.05 : 1;
      const hits = chance() < 0.06 ? [{ type: 'snare', amp: chance() }] : NONE;
      p.step(1 / 60, { energy: busy, snares: [1, 3], kicks: [0, 1, 2, 3], hits });
      const r = p.lens.state.tiles;
      if (r.turn === 0) changes++;
      if (r.wave[0] === 0 || r.wave[1] === 0) waves++;
      for (let d = 0; d <= TILES.crossS; d += TILES.crossS / 12) {
        const turning = [[r.turn, r.turnS], [r.wave[0], r.flipS], [r.wave[1], r.flipS]].filter(([t, s]) => t >= 0 && t - d > 1e-6 && t - d < s - 1e-6);
        assert.ok(turning.length <= 1, `at ${bpm} bpm: ${JSON.stringify(r)}`);
      }
    }
  }
  assert.ok(waves > 200 && changes > 20, `${waves} waves, ${changes} changes`);
});

ok('at_rest_the_picture_is_flat_tiles_with_a_thin_quiet_joint', () => {
  for (const [music, seconds] of [[CALM, 3], [DENSE, 9]]) {
    const p = player().run(seconds, music);
    scr.take(p.lens.state, p.lens.slots);
    const { narrow, coarse } = p.lens.state.tiles;
    const side = tileSide(narrow, H, coarse);
    let veil = 0;
    for (const [i, j] of [[0, 0], [3, -2], [-5, 1], [2, 4]]) {
      const [x0, y0] = [W / 2 + i * side, H / 2 + j * side];
      // (the tile's first column and row are its joint)
      const inside = [];
      for (let y = 1; y < side; y++) for (let x = 1; x < side; x++) inside.push(scr.colour(x0 + x, y0 + y));
      for (const c of inside) assert.ok(apart(c, inside[0]) <= TILE.hair + 0.003, `a tile is not flat: ${c} beside ${inside[0]}`);
      const joint = scr.colour(x0, y0 + 2).map((v, k) => v / inside[side + 2][k]);
      assert.ok(Math.max(...joint) - Math.min(...joint) < 0.1 && joint[0] > 0.5 && joint[0] < 0.95, `the joint is ${joint} of the tile's colour`);
      veil = Math.max(veil, (1 - joint[0]) * (1 - (1 - 1 / side) ** 2));
    }
    assert.ok(veil < 0.09, `the joints take ${(100 * veil).toFixed(1)} % of the light`);
  }
});

ok('the_joint_stays_thin_on_a_tall_picture_where_a_narrow_shape_keeps_the_tiles_small', () => {
  const [w, h] = [2560, 1440];
  const to = screen(w, h, { plain: [0.5, 0.5, 0.5] });
  for (const [narrow, side] of [[0.2, 6], [0.5, 8], [1, 11]]) {
    const p = player({ height: h }).run(9, DENSE);
    p.lens.state.tiles.narrow = narrow;
    const l = lines(p, { to });
    assert.equal(l[2][0] - l[1][0], side);
    const wide = l[2][1] - l[2][0];
    assert.ok(wide / side < 0.2, `a joint of ${wide} pixels between tiles of ${side}`);
  }
});

ok('the_lens_goes_by_the_size_its_shape_has_on_the_screen', () => {
  const want = {};
  for (const [shape, r, sphere] of [['ring', 0.35, 0.2], ['ring', 0.63, 0.36], ['sphere', 0.21, 0.2], ['sphere', 0.378, 0.36], ['band', null], ['strips', null], ['circle', null]]) {
    const p = player({ shape, height: 970 }).run(0.5, { ...CALM, sphere: sphere ? { x: 0.5, y: 0.5, r: sphere } : null });
    const { state } = p.lens;
    fitShape(want, shape, r ?? state.r, state.sd);
    for (const part of ['narrow', 'far']) {
      if (want[part] === Infinity) assert.equal(state[part], Infinity);
      else assert.ok(Math.abs(state[part] / want[part] - 1) < (r ? 1e-9 : 0.2), `${shape}: ${part} ${state[part]}, ${want[part]} on the screen`);
    }
    assert.ok(Math.abs(state.tiles.narrow / want.narrow - 1) < 0.2, `${shape}: the tiles go by ${state.tiles.narrow}, it is ${want.narrow} wide`);
  }
});

ok('the_tiles_are_fine_and_at_least_about_ten_lie_across_the_narrowest_part_of_every_shape', () => {
  assert.deepEqual([0, 1, 2].map((c) => tileSide(1, 800, c)), [24, 12, 6]);
  const out = {};
  for (const h of [720, 970, 1440]) {
    for (const shape of SHAPES) {
      const thin = shape === 'strips' || shape === 'letterbox';
      for (const r of thin ? [0.07, 0.12] : [0.14, 0.22, 0.3]) {
        for (const sd of [0.03, 0.21, 0.4, 0.62, 0.88]) {
          fitShape(out, shape, r, sd);
          for (let coarse = leastOf(out.narrow, h); coarse < TILES.levels; coarse++) {
            const side = tileSide(out.narrow, h, coarse);
            assert.ok(side >= TILES.least && Number.isInteger(side), `${shape}: tiles of ${side} pixels`);
            assert.ok(side === TILES.least || (out.narrow * h) / side >= (coarse === 0 ? 19 : 9), `${shape} at ${h}: ${((out.narrow * h) / side).toFixed(1)} tiles of ${side} pixels across`);
          }
          if (thin || shape === 'full') continue;
          // (what it calls the narrow part is that of the shape's own distance: twice as deep as its inside goes, or less)
          let deep = 0;
          for (let y = -1.2; y <= 2.2; y += 0.006) for (let x = -1; x <= 2; x += 0.0045) deep = Math.max(deep, -shapeSdf(shape, x, y, { cx: 0.5, cy: 0.5, r, sd, asp: 1.6 }));
          assert.ok(out.narrow <= 2 * deep * 1.35, `${shape} is ${(2 * deep).toFixed(3)} wide, not ${out.narrow.toFixed(3)}`);
        }
        if (h !== 970) break;
      }
    }
  }
});

ok('of_the_arms_an_arm_s_own_width_counts', () => {
  // (their middle is the widest: here the longest way along a circle that lies in one arm, for a lens of radius 1)
  const at = 0.7;
  const arms = [];
  for (let i = 0; i < 24; i++) {
    const c = { cx: 0, cy: 0, r: 1, sd: (0.03 + i * 0.381966) % 1, asp: 1 };
    const inside = Array.from({ length: 1500 }, (_, k) => shapeSdf('arms', at * Math.cos((k * Math.PI) / 750), at * Math.sin((k * Math.PI) / 750), c) < 0);
    const from = inside.indexOf(false);
    let most = 0;
    for (let k = 0, run = 0; k < 1500; k++) { run = inside[(from + k) % 1500] ? run + 1 : 0; most = Math.max(most, run); }
    arms.push((most * at * Math.PI) / 750);
  }
  const out = {};
  fitShape(out, 'arms', 1, 0.5);
  assert.ok(out.narrow < middle(arms) * 1.15 && out.narrow > middle(arms) * 0.5, `an arm is ${middle(arms).toFixed(2)} wide, not ${out.narrow}`);
});

ok('a_wave_reaches_the_ends_of_a_long_shape_in_its_own_time', () => {
  // (no part of a bar lies past the farthest point a wave is timed to: it would all turn over at once)
  for (let seed = 1; seed < 12; seed++) {
    const p = player({ seed, shape: 'band' }).run(1, CALM);
    p.lens.state.sd = (seed * 0.137) % 1;
    fitShape(p.lens.state, 'band', p.lens.state.r, p.lens.state.sd);
    p.step(1 / 60, CALM);
    p.step(1 / 60, { ...CALM, hits: [{ type: 'snare', amp: 1 }] });
    const { state } = p.lens;
    const r = state.tiles;
    for (const end of [-1, 1]) {
      const x = (state.cx - 0.5) * ASPECT + end * state.far * Math.cos(state.rot);
      const y = 0.5 - state.cy - end * state.far * Math.sin(state.rot);
      if (Math.abs(x) > ASPECT / 2 || Math.abs(y) > 0.5) continue; // off the screen
      assert.ok(Math.hypot(x - r.ox, y - r.oy) * r.slow <= TILES.crossS * 1.05, `seed ${seed}: ${JSON.stringify(r)}`);
    }
  }
});

ok('the_edges_lie_on_whole_pixels_the_same_way_apart_at_every_size_of_picture', () => {
  for (const [w, h] of [[960, 600], [1280, 720], [1725, 970], [2560, 1440], [900, 1600]]) {
    const to = screen(w, h, { plain: [0.5, 0.5, 0.5] });
    for (const [music, seconds] of [[CALM, 5], [DENSE, 10]]) {
      for (const seed of [0.02, 0.1]) {
        const p = player({ height: h }).run(seconds, music);
        p.lens.state.sd = seed;
        p.run(1 / 60, music);
        const gaps = pitch(p, { to });
        assert.ok(gaps.length > 3, `${w}x${h}: ${gaps.length} tiles`);
        assert.equal(Math.max(...gaps), Math.min(...gaps), `${w}x${h}: tiles of ${Math.min(...gaps)} to ${Math.max(...gaps)} pixels in one picture`);
        assert.ok(gaps[0] >= 6, `${w}x${h}: tiles of ${gaps[0]} pixels`);
      }
    }
  }
});

ok('the_slots_go_their_own_ways', () => {
  // (three lenses of the same style over the whole picture, each with a seed of its own, under the same hits)
  const three = [0, 1, 2].map((i) => {
    const p = player().run(0.1, CALM);
    p.lens.state.sd = [0.1, 0.45, 0.8][i];
    return p.run(2, CALM);
  });
  const slots = three.map((p) => p.lens.state);
  const draw = () => {
    scr.take(slots[0], [slots[1], slots[2]]);
    return [0, 1, 2].map((slot) => { const out = []; for (let y = 4; y < H; y += 17) for (let x = 4; x < W; x += 17) out.push([x, y, scr.colour(x, y, slot)]); return out; });
  };
  const apartAll = (d, by) => [[0, 1], [0, 2], [1, 2]].map(([a, b]) => share(d[a], d[b], by));
  for (const p of three) { p.step(1 / 60, { ...CALM, hits: [{ type: 'snare', amp: 1 }] }); p.run(0.2, CALM); }
  for (const v of apartAll(draw(), 0.1)) assert.ok(v > 0.3, `under a snare ${v.toFixed(2)}`);
});

ok('at_calm_half_as_much_at_still_nothing', () => {
  const most = (level) => {
    const p = player({ level }).run(3, CALM);
    const rest = net(p, { gap: 12 });
    p.step(1 / 60, { ...CALM, hits: [{ type: 'snare', amp: 1 }] });
    const seen = new Set();
    for (let i = 0; i < 14; i++) { p.run(4 / 60, { ...CALM, bars: false }); for (const [x, y] of changed(rest, net(p, { gap: 12 }), 0.06)) seen.add(`${x},${y}`); }
    p.step(1 / 60, { ...CALM, hits: [{ type: 'kick', amp: 1 }] });
    p.run(0.05, { ...CALM, bars: false });
    return { turned: seen.size / rest.length, high: p.lens.state.tiles?.lift ?? 0 };
  };
  const [full, calm, still] = [1, 0.5, 0].map(most);
  assert.ok(full.turned > 0.8 && calm.turned > 0.3 && calm.turned < 0.65, `turned: ${full.turned.toFixed(2)}, ${calm.turned.toFixed(2)}`);
  assert.ok(Math.abs(calm.high / full.high - 0.5) < 0.02, `lifted: ${full.high.toFixed(2)}, ${calm.high.toFixed(2)}`);
  assert.deepEqual(still, { turned: 0, high: 0 });
  const p = player({ level: 0 }).run(5, CALM);
  const was = middle(pitch(p));
  p.run(8, { ...DENSE, kicks: [0, 1, 2, 3], snares: [1, 3] });
  assert.equal(middle(pitch(p)), was, 'at Still the size changes');
  const quietly = net(p, { gap: 15 });
  p.run(0.1, { ...DENSE, kick: 1, bars: false });
  assert.equal(changed(quietly, net(p, { gap: 15 }), 0.0001).length, 0, 'at Still the bevels flash');
});

ok('the_same_song_and_seed_give_the_same_picture_and_a_still_is_the_live_one_at_rest', () => {
  const song = { kicks: [0, 1, 2, 3], snares: [1, 3] };
  const at = (rate) => {
    const p = player({ rate });
    for (const energy of [0.1, 1, 0.5]) p.run(4.05, { ...song, energy });
    return p;
  };
  const [a, b, c] = [at(60), at(60), at(144)];
  assert.equal(changed(net(a, { gap: 15 }), net(b, { gap: 15 }), 0).length, 0);
  assert.equal(c.lens.state.tiles?.coarse, a.lens.state.tiles?.coarse);
  for (const music of [CALM, DENSE]) {
    const live = player().run(12, music);
    const still = player();
    still.step(0, { ...music, still: true });
    assert.equal(changed(net(live, { gap: 15 }), net(still, { gap: 15 }), 0.0001).length, 0);
  }
});

ok('the_pass_reads_the_picture_and_its_bloom_once', () => {
  const p = player().run(2, CALM);
  scr.take(p.lens.state, p.lens.slots);
  scr.count.reads = 0;
  scr.colour(100, 100);
  assert.ok(scr.count.reads <= 2, `${scr.count.reads} reads`);
});

ok('under_the_cover_s_glass_a_tile_shows_one_whole_piece_of_the_picture', () => {
  // (the fold moves a tile's piece, never a pixel's: what two pixels of a tile read lies as far apart as with no glass, and the piece is another one)
  const p = player().run(2, CALM);
  const place = (x, y) => { scr.colour(x, y); return scr.count.at; };
  // (two pixels each of three tiles near the lens's middle, so no piece lies past the picture's edge)
  const side = middle(pitch(p));
  const spots = [[1, 1], [-2, 0], [0, -2]].flatMap(([i, j]) => [[0.3, 0.3], [0.7, 0.6]].map(([x, y]) => [Math.floor(W / 2 + (i + x) * side), Math.floor(H / 2 + (j + y) * side)]));
  const at = (glass) => {
    p.lens.state.glass = glass;
    scr.take(p.lens.state, p.lens.slots);
    return spots.map(([x, y]) => place(x, y));
  };
  const [plain, glass] = [at(undefined), at({ n: 6, k: 1, turn: 0.4 })];
  p.lens.state.glass = undefined;
  let moved = 0;
  for (let i = 0; i < spots.length; i += 2) {
    for (const c of [0, 1]) assert.ok(Math.abs((glass[i + 1][c] - glass[i][c]) - (plain[i + 1][c] - plain[i][c])) < 1e-6, 'a tile is torn');
    moved = Math.max(moved, Math.hypot(glass[i][0] - plain[i][0], glass[i][1] - plain[i][1]));
  }
  assert.ok(moved > 0.05, 'the glass folds nothing');
});

ok('a_kick_in_every_frame_still_lifts_tiles', () => {
  const p = player().run(1, CALM);
  let high = 0;
  for (let i = 0; i < 30; i++) { p.step(1 / 60, { ...CALM, bars: false, hits: [{ type: 'kick', amp: 1 }] }); high = Math.max(high, p.lens.state.tiles?.lift ?? 0); }
  assert.ok(high > 0.6, `they rise to ${high.toFixed(2)}`);
});

ok('a_reset_starts_the_tiles_anew_in_every_slot', () => {
  // (the same seed again: another visit of the same scene, on another part of the song)
  const p = player();
  for (const st of [p.lens.state, ...p.lens.slots]) Object.assign(st, { name: 'mosaic', on: true });
  const all = () => [p.lens.state, ...p.lens.slots].map((st) => st.tiles);
  p.run(6, { ...DENSE, kicks: [0, 1, 2, 3], snares: [1, 3] });
  p.step(1 / 60, { ...DENSE, hits: [{ type: 'snare', amp: 1 }] });
  p.lens.reset(3);
  p.lens.force('mosaic', 'full');
  for (const st of p.lens.slots) Object.assign(st, { name: 'mosaic', on: true });
  p.step(1 / 60, { ...CALM, bars: false });
  for (const [i, r] of all().entries()) assert.deepEqual([r.coarse, r.turn, ...r.wave, r.lift], [0, -1, -1, -1, 0], `slot ${i + 1}: ${JSON.stringify(r)}`);
});

ok('a_number_that_is_none_does_not_stop_the_size', () => {
  for (const bad of [{ energy: NaN }, { energy: 0.12, flux: NaN }, { energy: Infinity }]) {
    const p = player().run(3, CALM);
    p.lens.step(1 / 60, { flux: 0.1, vj: null, ...bad });
    p.run(10, DENSE);
    assert.equal(p.lens.state.tiles?.coarse, 2, `after ${JSON.stringify(bad)}`);
  }
});

ok('only_a_mosaic_over_the_whole_picture_at_full_strength_hides_what_lies_under_it', () => {
  const p = player().run(1, CALM);
  scr.take(p.lens.state, p.lens.slots);
  assert.deepEqual([scr.hides('mosaic', 1), scr.hides('mosaic', 0.9), scr.hides('mosaic', 0)], [true, false, false]);
  assert.equal(scr.hides('thermal', 1), null);
  const round = player({ shape: 'circle' }).run(1, CALM);
  scr.take(round.lens.state, round.lens.slots);
  assert.equal(scr.hides('mosaic', 1), false);
});

await okLater('the_layer_hands_over_the_tiles_and_the_song_s_own_hits', async () => {
  globalThis.location = { search: '?vg-debug=lens:mosaic,shape:full' };
  const three = await import(`${THEME}vendor/three.webgpu.js`);
  const tsl = await import(`${THEME}vendor/three.tsl.js`);
  const { createLayers } = await import(`${THEME}layers.js`);
  const size = [1280, 720];
  const layers = createLayers(bareGpu(three, tsl, 'webgpu', { renderer: { getDrawingBufferSize: (v) => v.set(...size) } }), { seed: 3 });
  layers.build(3);
  const layer = layers.list.find((l) => l.name === 'post');
  const { state } = layer.lens;
  const { uniforms } = layer.post;
  const v = uniforms.lens.mosaic?.v ?? [];
  const groove = { kick: 0, snare: 0, hat: 0, energy: 0.1, bar: 0, down: 0 };
  // (the glass hangs on a cable that is still: it hears none of the song's hits)
  const cabled = { cabled: true, events: [], director: { groove }, u: { bass: 0.1, mid: 0.1 } };
  const step = (events) => layer.update({
    t: 1, dt: 1 / 60, u: { calm: 0, frost: 0, static: 0, tear: 0, flat: 0.2, flux: 0, loud: 0.1, bass: 0.1, mid: 0.1 }, budget: { grit: true, bloom2: true, q: 1 }, events, cues: {},
    director: { groove, bpm: 120, beat: 1, section: 'build', hits: [0, 0, 0] }, section: 'build', seed: 3, palette: ['#7fe0ff', '#ff7a4d'], glass: cabled,
  });
  step([]);
  const side = () => tileSide(state.tiles.narrow, size[1], state.tiles.coarse);
  assert.equal(state.name, 'mosaic');
  assert.ok(v.length > 0 && Math.abs(v[0].value.x - 1 / side()) < 1e-9, `the tiles are ${1 / v[0]?.value.x} pixels wide in the shader, ${side()} here`);
  const was = side();
  size.splice(0, 2, 2560, 1440);
  layer.refit();
  assert.ok(side() > was && Math.abs(v[0].value.x - 1 / side()) < 1e-9, 'a new size of the picture leaves them as they were');
  step([{ type: 'snare', amp: 1 }]);
  assert.ok(v[2].value.x >= 0, 'the song\'s snare sends no wave');
  step([{ type: 'kick', amp: 1 }]);
  for (let i = 0; i < 3; i++) step([]);
  assert.ok(v[2].value.w > 0.5, 'the song\'s kick lifts none');
  layers.dispose?.();
});

ok('a_size_holds_a_little_past_its_edge', () => {
  assert.ok(TILES, 'there is no play');
  for (let i = 0; i < TILES.from.length; i++) {
    const edge = TILES.from[i];
    assert.equal(levelOf(edge + 0.5 * TILES.hold, i), i);
    assert.equal(levelOf(edge + 1.5 * TILES.hold, i), i + 1);
    assert.equal(levelOf(edge - 0.5 * TILES.hold, i + 1), i + 1);
    assert.equal(levelOf(edge - 1.5 * TILES.hold, i + 1), i);
  }
});

if (failed > 0) { console.log(`voidgarden-lens-mosaic: ${failed} failed`); process.exit(1); }
console.log(`voidgarden-lens-mosaic: ${n} cases ok`);
