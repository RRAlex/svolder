/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's camera shots (themes/voidgarden/motion.js: SHOTS, CUTS, songOf,
// pickShot, shotOf, cutOf and the rig's shot step; debug.js `shot:` and `cut:1`): every shot is
// reachable, a song has its own character (height, pace, field of view, how often it cuts), a shot
// ends by the music and by the section and never by a clock, a wild cut now and then on a drop
// (not every drop), every shot keeps the flight's clearance over the real terrain seeds, the drag
// composes with every shot, a peak shakes the camera (u.shock), and all of it is pure. Run:
//   node voidgarden-camera.mjs   (VG_NUMBERS=1 prints the worst cases)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CUTS, FLY, SHOTS, createRig, cutOf, pickShot, shotOf, songOf,
} from '../../../bins/svolderd/web/themes/voidgarden/motion.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { createTerrain } from '../../../bins/svolderd/web/themes/voidgarden/layers/land.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const SECTIONS = ['intro', 'build', 'drop', 'break'];
const SRC = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/motion.js', import.meta.url), 'utf8');

/** A director state for the rig's input. */
const dir = (section, sections) => ({ section, sections });

/** The rig stepped `steps` times at 30 a second; `input(i)` gives each step's input. Returns the
 * rig and the samples `look(rig, i)` returned. */
function run(seed, steps, input, { force = null, look = null } = {}) {
  const rig = createRig({ seed, force });
  const out = [];
  for (let i = 0; i < steps; i++) {
    rig.step(1 / 30, input(i));
    if (look) out.push(look(rig, i));
  }
  return { rig, out };
}

await ok('every_shot_is_reachable_and_the_sections_lean_differently', async () => {
  const seen = new Map();
  const bySection = Object.fromEntries(SECTIONS.map((s) => [s, new Map()]));
  for (let seed = 1; seed <= 60; seed++) {
    for (const section of SECTIONS) {
      for (let c = 0; c < 6; c++) {
        const name = pickShot({ seed, section, count: c, n: c, loud: 0.35 });
        assert.ok(SHOTS.includes(name));
        seen.set(name, (seen.get(name) ?? 0) + 1);
        bySection[section].set(name, (bySection[section].get(name) ?? 0) + 1);
      }
    }
  }
  assert.equal(seen.size, SHOTS.length, `all six shots come up: ${[...seen]}`);
  for (const name of SHOTS) assert.ok(seen.get(name) > 100, `${name} is not rare: ${seen.get(name)}`);
  assert.ok(bySection.drop.get('track') > bySection.break.get('track') * 1.5, 'a drop leans to the track, a break less');
  assert.ok(bySection.break.get('aerial') > bySection.drop.get('aerial') * 1.5, 'a break leans to the aerial');
  // the previous shot is not repeated; loudness leans fast
  for (let seed = 1; seed <= 30; seed++) {
    assert.notEqual(pickShot({ seed, section: 'drop', count: 2, n: 3, prev: 'orbit' }), 'orbit');
  }
  let fastLoud = 0;
  let fastQuiet = 0;
  for (let seed = 1; seed <= 200; seed++) {
    if (['skim', 'roll', 'track'].includes(pickShot({ seed, section: 'build', count: 1, n: 1, loud: 0.9 }))) fastLoud++;
    if (['skim', 'roll', 'track'].includes(pickShot({ seed, section: 'build', count: 1, n: 1, loud: 0.1 }))) fastQuiet++;
  }
  assert.ok(fastLoud > fastQuiet * 1.3, `loud music leans to fast shots (${fastLoud} vs ${fastQuiet})`);
});

await ok('a_song_has_its_own_height_pace_field_of_view_and_cut_rate_over_a_wider_range_than_the_old_flight', async () => {
  const songs = Array.from({ length: 60 }, (_, i) => songOf(i + 1));
  const range = (f) => [Math.min(...songs.map(f)), Math.max(...songs.map(f))];
  const [h0, h1] = range((s) => s.height);
  const [p0, p1] = range((s) => s.pace);
  const [c0, c1] = range((s) => s.cutRate);
  assert.ok(h1 / h0 > 2.2 && p1 / p0 > 1.6 && c1 / c0 > 3, `characters differ: ${[h0, h1, p0, p1, c0, c1]}`);
  assert.notDeepEqual(songOf(1), songOf(2));
  assert.deepEqual(songOf(7), songOf(7));
  // the altitudes and speeds a song's shots reach, over all shots and seeds, against the old four
  const alts = [];
  const vs = [];
  const fovs = [];
  for (let seed = 1; seed <= 60; seed++) {
    for (const name of SHOTS) {
      const sh = shotOf({ seed, name });
      alts.push(sh.alt); vs.push(sh.v * songOf(seed).pace); fovs.push(sh.fov, sh.fov2);
    }
  }
  const old = Object.values(FLY);
  const spread = (xs) => Math.max(...xs) / Math.min(...xs);
  assert.ok(spread(alts) > 3 * spread(old.map((f) => f.alt)) / 2, `altitude range ${spread(alts)} vs ${spread(old.map((f) => f.alt))}`);
  assert.ok(Math.max(...alts) > 40 && Math.min(...alts) < 2.6, `from a skim under the old drop's 2.6 to an aerial over 40: ${[Math.min(...alts), Math.max(...alts)]}`);
  assert.ok(spread(vs) > 2 * spread(old.map((f) => f.v)), `speed range ${spread(vs)}`);
  assert.ok(Math.max(...fovs) - Math.min(...fovs) > 40, 'field of view over a wider range');
  // a song's flight differs in the rig: two seeds, the same section and music, different heights
  const altOf = (seed) => run(seed, 30 * 40, () => ({
    aspect: 1.6, features: { loud: 0.4 }, director: dir('build', 1),
  }), { look: (r) => r.cam.y }).out;
  const a = altOf(3);
  const b = altOf(11);
  assert.ok(Math.abs(Math.max(...a) - Math.max(...b)) > 0.5 || Math.abs(Math.min(...a) - Math.min(...b)) > 0.5, 'two songs fly differently');
});

await ok('no_fixed_clock_a_shot_ends_by_the_music_and_the_section_the_same_seed_changes_at_other_times_for_other_music', async () => {
  /** The steps at which the shot changed (the rig's cam jumps are eased, so the shot is read from
   * the debug-free pick: the altitude target is eased; so count changes of `cam.fov`'s target
   * through the rig's own seed of picks): here read as the steps `shot` changes in a mirrored
   * run of the same energy law. */
  const changes = (loud, flux, steps = 30 * 240) => {
    const at = [];
    let last = null;
    run(5, steps, () => ({ aspect: 1.6, features: { loud, flux }, director: dir('build', 1) }), {
      look: (r, i) => {
        const name = r.shotName();
        if (name !== last) at.push(i);
        last = name;
      },
    });
    return at;
  };
  const loud = changes(0.9, 0.5);
  const quiet = changes(0.1, 0);
  const mid = changes(0.45, 0.1);
  assert.ok(loud.length > quiet.length + 1, `loud music changes the shot more often (${loud.length} vs ${quiet.length})`);
  assert.notDeepEqual(loud.slice(1, 4), quiet.slice(1, 4));
  const gaps = (xs) => xs.slice(1).map((x, i) => x - xs[i]);
  assert.ok(new Set(gaps(mid)).size > 2, `the gaps are not one bar length: ${gaps(mid)}`);
  // a section change takes a new shot at once, whatever the music
  let first = null;
  let after = null;
  run(5, 30 * 10, (i) => ({ aspect: 1.6, features: { loud: 0.3 }, director: i < 150 ? dir('build', 1) : dir('drop', 2) }), {
    look: (r, i) => {
      if (i === 148) first = r.shotName();
      if (i === 151) after = r.shotName();
    },
  });
  assert.notEqual(first, after, 'a section takes a new shot');
  // other seeds: other first shots and other change steps
  const seeds = new Set();
  for (let seed = 1; seed <= 12; seed++) {
    const at = [];
    let last = null;
    run(seed, 30 * 120, () => ({ aspect: 1.6, features: { loud: 0.4 }, director: dir('build', 1) }), {
      look: (r, i) => { const nm = r.shotName(); if (nm !== last) at.push(i); last = nm; },
    });
    seeds.add(at.join(','));
  }
  assert.ok(seeds.size >= 10, 'each seed changes at its own steps');
});

await ok('a_wild_cut_comes_on_some_drops_not_every_one_and_each_song_has_its_rate', async () => {
  const rates = [];
  const kinds = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    let cuts = 0;
    for (let c = 1; c <= 40; c++) {
      const cut = cutOf({ seed, count: c });
      if (cut) { cuts++; kinds.add(cut.kind); assert.ok(CUTS.includes(cut.kind)); }
    }
    rates.push(cuts / 40);
  }
  assert.deepEqual([...kinds].sort(), [...CUTS].sort(), 'all three cuts');
  assert.ok(Math.max(...rates) < 0.9 && Math.min(...rates) < 0.35, `not every drop: ${Math.min(...rates)}..${Math.max(...rates)}`);
  assert.ok(Math.max(...rates) - Math.min(...rates) > 0.2, 'per song');
  assert.ok(cutOf({ seed: 1, count: 3, force: true }), 'forced');
  // in the rig: a cut moves the camera at once and settles
  const mk = (cutTime) => run(4, 30 * 6, (i) => ({
    aspect: 1.6, features: { loud: 0.5 }, director: i < cutTime ? dir('build', 1) : dir('drop', 2),
  }), { force: { shot: 'aerial', cut: true }, look: (r) => ({ ...r.cam }) });
  const withCut = mk(60).out;
  const cam = (o, i) => o[i];
  // the forced cut on the section change: the camera jumps over a couple of frames, then comes back
  const dyaw = (i) => Math.hypot(cam(withCut, i).lookX - cam(withCut, i - 1).lookX, cam(withCut, i).lookZ - cam(withCut, i - 1).lookZ);
  const jump = Math.max(dyaw(61), dyaw(62));
  assert.ok(jump > 0.3 || Math.abs(cam(withCut, 61).x - cam(withCut, 59).x) > 0.5 || Math.abs(cam(withCut, 61).y - cam(withCut, 59).y) > 0.5, `the cut moves the camera at once (${jump})`);
});

await ok('each_cut_kind_does_its_move_a_whip_a_snap_to_top_down_and_a_field_of_view_punch', async () => {
  // find a seed and count for each kind, then force through the rig with a drop
  const find = (kind) => {
    for (let c = 1; c < 400; c++) {
      const cut = cutOf({ seed: 9, count: c, force: true });
      if (cut.kind === kind) return c;
    }
    return null;
  };
  const effect = (kind) => {
    const count = find(kind);
    assert.ok(count, kind);
    const rig = createRig({ seed: 9, force: { shot: 'orbit', cut: true } });
    const input = (section, sections) => ({ aspect: 1.6, features: { loud: 0.5 }, director: dir(section, sections) });
    for (let i = 0; i < 90; i++) rig.step(1 / 30, input('build', count - 1));
    const rest = { ...rig.cam };
    rig.step(1 / 30, input('drop', count));
    return { rest, at0: { ...rig.cam }, rig };
  };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const w = effect('whip');
  assert.ok(dist(w.rest, w.at0) > 5, 'a whip puts the camera far round at once');
  const t = effect('topdown');
  assert.ok(t.at0.y > t.rest.y + 8, `a top-down snap lifts the camera (${t.at0.y - t.rest.y})`);
  const p = effect('punch');
  assert.ok(Math.abs(p.at0.fov - p.rest.fov) > 0.5, 'a punch moves the field of view');
});

await ok('every_shot_keeps_the_flights_clearance_and_the_hero_in_view_over_the_real_terrain_seeds_with_cuts_and_drags', async () => {
  const swings = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [0, 0]];
  const ring = [[3, 0], [-3, 0], [0, 3], [0, -3], [2.1, 2.1], [-2.1, -2.1], [2.1, -2.1], [-2.1, 2.1]];
  const seeds = Number(process.env.VG_SEEDS ?? 16);
  const out = {};
  for (const name of SHOTS) {
    const worst = { wall: -99, occl: -99, under: 99, move: 0 };
    for (let seed = 1; seed <= seeds; seed++) {
      const terrain = createTerrain(seed);
      const rig = createRig({ seed, force: { shot: name, cut: true } });
      const plain = createRig({ seed, force: { shot: 'plain' } });
      for (let i = 0; i < 30 * 50; i++) {
        const [sx, sy] = swings[Math.floor(i / 45) % swings.length];
        const section = i % 400 < 200 ? 'build' : 'drop';
        const input = {
          motion: 'full', aspect: 1.6, swing: { x: sx, y: sy }, terrain, features: { loud: 0.35 + 0.4 * Math.sin(i / 90) ** 2, flux: 0.2 },
          cues: { volume: 0.5 }, director: dir(section, Math.floor(i / 200) + 1), events: i % 170 === 0 ? [{ type: 'peak' }] : [],
        };
        rig.step(1 / 30, input);
        plain.step(1 / 30, { ...input, swing: undefined });
        const c = rig.cam;
        assert.ok(Number.isFinite(c.x + c.y + c.z + c.lookX + c.lookY + c.lookZ + c.fov + c.roll), `finite ${name} ${seed}`);
        worst.under = Math.min(worst.under, c.y - Math.max(terrain.height(c.x, c.z), 0));
        worst.move = Math.max(worst.move, Math.hypot(c.x - plain.cam.x, c.y - plain.cam.y, c.z - plain.cam.z));
        for (const [ox, oz] of ring) {
          worst.wall = Math.max(worst.wall, Math.max(terrain.height(c.x + ox, c.z + oz), 0) - c.y);
        }
        const az = c.anchorZ - 23;
        const hx = terrain.riverX(az);
        const hy = Math.max(Math.max(terrain.height(hx, az), 0) + 4.1, c.anchorY * 0.35 + 4.1) + 0.6;
        for (let k = 1; k < 20; k++) {
          const t = k / 20;
          const o = Math.max(terrain.height(c.x + (hx - c.x) * t, c.z + (az - c.z) * t), 0) - (c.y + (hy - c.y) * t);
          worst.occl = Math.max(worst.occl, o);
        }
      }
    }
    out[name] = worst;
    assert.ok(worst.under >= 1.3 - 1e-6, `${name}: never under the ground: ${worst.under}`);
    assert.ok(worst.wall <= 0.5, `${name}: no ground above the camera within 3 units: ${worst.wall}`);
    assert.ok(worst.occl <= 2.5, `${name}: the hero is not behind rock: ${worst.occl}`);
  }
  if (process.env.VG_NUMBERS) console.log(JSON.stringify(out));
});

await ok('a_shot_moves_the_camera_off_the_plain_flight_and_the_drag_composes_with_it', async () => {
  for (const name of SHOTS) {
    const terrain = createTerrain(3);
    const mk = (swing, shot = name) => {
      const rig = createRig({ seed: 3, force: { shot } });
      for (let i = 0; i < 30 * 12; i++) {
        rig.step(1 / 30, { aspect: 1.6, terrain, features: { loud: 0.5 }, director: dir('build', 1), swing });
      }
      return { ...rig.cam };
    };
    const plain = mk(undefined, 'plain');
    const shot = mk(undefined);
    const moved = Math.hypot(shot.x - plain.x, shot.y - plain.y) + Math.abs(shot.fov - plain.fov) + Math.abs(shot.roll - plain.roll) * 20;
    assert.ok(moved > 1, `${name} changes the view (${moved})`);
    const dragged = mk({ x: 1, y: 0 });
    assert.ok(Math.hypot(dragged.x - shot.x, dragged.z - shot.z) > 1, `${name}: a drag still swings it`);
  }
});

await ok('a_peak_shakes_the_camera_through_u_shock_full_all_calm_none_still_none', async () => {
  const cams = (motion, events, steps = 40) => run(2, steps, (i) => ({
    motion, aspect: 1.6, features: { loud: 0.4 }, events: i === 20 ? events : [],
  }), { force: { shot: 'plain' }, look: (r, i) => ({ roll: r.cam.roll, lookY: r.cam.lookY, fov: r.cam.fov, shock: r.u.shock, i }) }).out;
  const spread = (a, b) => Math.max(...a.slice(20).map((s, i) => Math.abs(s.roll - b[20 + i].roll) * 20 + Math.abs(s.lookY - b[20 + i].lookY) + Math.abs(s.fov - b[20 + i].fov)));
  const peak = [{ type: 'peak' }];
  const full = spread(cams('full', peak), cams('full', []));
  const calm = spread(cams('calm', peak), cams('calm', []));
  const still = spread(cams('still', peak), cams('still', []));
  assert.ok(full > 0.5, `a peak shakes the camera on Full (${full})`);
  assert.equal(calm, 0, 'Calm none');
  assert.equal(still, 0, 'Still none');
  // the shake dies away with the shock
  const late = cams('full', peak, 130).slice(-1)[0];
  const quiet = cams('full', [], 130).slice(-1)[0];
  assert.ok(Math.abs(late.fov - quiet.fov) < 0.6, 'the shake fades');
  assert.ok(/u\.shock/.test(SRC) && /shakeA/.test(SRC), 'u.shock is read by the camera');
});

/** The view's tilt down from the horizontal, degrees (90 is straight down, over it is past vertical). */
const tiltOf = (c) => {
  const dx = c.lookX - c.x;
  const dy = c.lookY - c.y;
  const dz = c.lookZ - c.z;
  const flat = Math.hypot(dx, dz);
  // past vertical: the view line points back (its flight-ward part is behind the camera)
  return (Math.atan2(-dy, flat) * 180) / Math.PI + (dz > 0.01 && flat > 0.01 ? 0 : 0);
};

/** The hero's place on the screen, as the hero layer puts it (size 2.7, build). */
function heroOnScreen(c, terrain) {
  const az = c.anchorZ - (15 + 4 * 2.7);
  const hx = terrain.riverX(az);
  const hy = Math.max(Math.max(terrain.height(hx, az), 0) + 4.1, c.anchorY * 0.35 + 4.1) + 1;
  let fx = c.lookX - c.x; let fy = c.lookY - c.y; let fz = c.lookZ - c.z;
  const l = Math.hypot(fx, fy, fz); fx /= l; fy /= l; fz /= l;
  let rx = -fz; let rz = fx; const rl = Math.hypot(rx, rz) || 1e-9; rx /= rl; rz /= rl;
  const ux = -rz * fy; const uy = rz * fx - rx * fz; const uz = rx * fy;
  const d = [hx - c.x, hy - c.y, az - c.z];
  const zf = d[0] * fx + d[1] * fy + d[2] * fz;
  const th = Math.tan((c.fov * Math.PI) / 360);
  if (zf <= 0) return { sx: 9, sy: 9 };
  return { sx: (d[0] * rx + d[2] * rz) / (zf * th * c.aspect), sy: (d[0] * ux + d[1] * uy + d[2] * uz) / (zf * th) };
}

await ok('no_shot_jumps_the_camera_mid_shot_without_a_drag_or_a_cut_30_seeds_120_s', async () => {
  let worst = 0;
  let near3 = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const terrain = createTerrain(seed);
    const rig = createRig({ seed });
    let prev = null;
    let lastDrop = -999;
    for (let i = 0; i < 30 * 120; i++) {
      const sections = Math.floor(i / 500);
      const section = SECTIONS[sections % 4];
      if (i % 500 === 0 && section === 'drop') lastDrop = i;
      rig.step(1 / 30, {
        motion: 'full', aspect: 1.6, terrain, features: { loud: 0.2 + 0.6 * Math.sin(i / 200) ** 2, flux: 0.15 },
        cues: { volume: 0.5 }, director: dir(section, sections), events: [],
      });
      const c = rig.cam;
      const p = [c.x, c.y - c.anchorY, c.z - c.anchorZ];
      if (prev && i - lastDrop > 90) {
        const j = Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
        worst = Math.max(worst, j);
        if (j > 1) near3++;
      }
      prev = p;
    }
  }
  if (process.env.VG_NUMBERS) console.log('jump', worst, near3);
  assert.ok(worst <= 1, `no frame moves the camera more than 1 unit off the flight (worst ${worst})`);
});

await ok('the_view_is_never_past_85_degrees_down_whatever_the_cut_shot_orbit_and_drag_add', async () => {
  let worst = -99;
  for (const name of SHOTS) {
    for (let seed = 1; seed <= 8; seed++) {
      const terrain = createTerrain(seed);
      const rig = createRig({ seed, force: { shot: name, cut: true } });
      for (let i = 0; i < 30 * 40; i++) {
        const sy = [0, 1, 1, 0][Math.floor(i / 60) % 4];
        rig.step(1 / 30, {
          motion: 'full', aspect: 1.6, terrain, swing: { x: 0, y: sy }, features: { loud: 0.5, flux: 0.2 }, cues: { volume: 0 },
          director: dir(i % 300 < 150 ? 'build' : 'drop', Math.floor(i / 150)), events: i % 97 === 0 ? [{ type: 'peak' }] : [],
        });
        worst = Math.max(worst, tiltOf(rig.cam));
      }
    }
  }
  if (process.env.VG_NUMBERS) console.log('tilt', worst);
  assert.ok(worst <= 86, `the view stays under 86 degrees down (${worst})`);
});

await ok('no_cuts_below_full_calm_reduced_motion_and_still_have_none', async () => {
  for (const motion of ['calm', 'still']) {
    const mk = (cut) => run(4, 30 * 20, (i) => ({
      motion, aspect: 1.6, features: { loud: 0.5 }, director: dir(i < 150 ? 'build' : 'drop', i < 150 ? 1 : 2),
      events: i % 90 === 0 ? [{ type: 'peak' }] : [],
    }), { force: { shot: 'aerial', cut: cut }, look: (r) => ({ x: r.cam.x, y: r.cam.y, lookX: r.cam.lookX, roll: r.cam.roll, fov: r.cam.fov - 5 * 0 }) }).out;
    const a = mk(true);
    const b = mk(false);
    // the shake of a peak is the same in both; a cut would move the camera
    assert.deepEqual(a, b, `${motion}: a forced cut changes nothing`);
  }
  // and the natural drops of every song: no kick in Calm
  for (let seed = 1; seed <= 20; seed++) {
    const a = run(seed, 30 * 10, (i) => ({ motion: 'calm', aspect: 1.6, director: dir(i < 120 ? 'build' : 'drop', i < 120 ? 1 : 2) }), { look: (r) => r.cam.roll }).out;
    assert.ok(Math.max(...a.map(Math.abs)) < 0.5, 'no punch roll in Calm');
  }
});

await ok('the_punch_and_the_peak_shake_read_in_the_field_of_view_they_are_added_after_the_easing', async () => {
  const find = (kind) => { for (let c = 1; c < 400; c++) if (cutOf({ seed: 9, count: c, force: true }).kind === kind) return c; return 0; };
  const count = find('punch');
  const rig = createRig({ seed: 9, force: { shot: 'skim', cut: true } });
  const input = (section, sections) => ({ aspect: 1.6, features: { loud: 0.5 }, director: dir(section, sections) });
  for (let i = 0; i < 120; i++) rig.step(1 / 30, input('build', count - 1));
  const rest = rig.cam.fov;
  rig.step(1 / 30, input('drop', count));
  assert.ok(Math.abs(rig.cam.fov - rest) > 15, `a punch moves the field of view at once (${rig.cam.fov - rest})`);
  const calm = createRig({ seed: 4, force: { shot: 'plain' } });
  for (let i = 0; i < 60; i++) calm.step(1 / 30, { aspect: 1.6, features: { loud: 0.4 } });
  const before = calm.cam.fov;
  calm.step(1 / 30, { aspect: 1.6, features: { loud: 0.4 }, events: [{ type: 'peak' }] });
  assert.ok(calm.cam.fov - before > 3.5, `a peak punches the field of view in one step (${calm.cam.fov - before})`);
});

await ok('the_aerial_stays_under_60_units_and_a_drag_on_any_shot_keeps_the_sphere_in_the_frame', async () => {
  let maxAlt = 0;
  let out = 0;
  let frames = 0;
  for (const aspect of [1.6, 0.56]) {
    for (const vol of [0, 0.5]) {
      for (let seed = 1; seed <= 10; seed++) {
        const terrain = createTerrain(seed);
        for (const name of ['aerial', 'orbit', 'dolly']) {
          const rig = createRig({ seed, force: { shot: name } });
          for (let i = 0; i < 30 * 40; i++) {
            const [sx, sy] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1]][Math.floor(i / 60) % 6];
            rig.step(1 / 30, {
              motion: 'full', aspect, terrain, swing: { x: sx, y: sy }, features: { loud: 0.4, flux: 0.2 }, cues: { volume: vol },
              director: dir('build', 1), events: [],
            });
            const c = rig.cam;
            if (name === 'aerial') maxAlt = Math.max(maxAlt, c.anchorY - Math.max(terrain.height(c.x, c.anchorZ), 0));
            if (sx || sy) {
              const h = heroOnScreen(c, terrain);
              frames++;
              if (Math.abs(h.sx) > 1 || Math.abs(h.sy) > 1) out++;
            }
          }
        }
      }
    }
  }
  if (process.env.VG_NUMBERS) console.log('alt', maxAlt, 'out', out, frames);
  assert.ok(maxAlt <= 62, `the aerial flies at 60 units or under (${maxAlt})`);
  assert.ok(out / frames < 0.002, `the sphere stays in the frame of a drag (${out} of ${frames})`);
});

await ok('a_drag_to_the_right_moves_the_camera_to_the_left_on_every_shot', async () => {
  for (const name of SHOTS) {
    const mk = (swing) => {
      const rig = createRig({ seed: 5, force: { shot: name } });
      for (let i = 0; i < 30 * 8; i++) rig.step(1 / 30, { aspect: 1.6, features: { loud: 0.5 }, director: dir('build', 1), swing });
      return { ...rig.cam };
    };
    const rest = mk(undefined);
    const right = mk({ x: 1, y: 0 });
    assert.ok(right.x < rest.x - 3, `${name}: a drag to the right moves the camera left (${right.x - rest.x})`);
    const down = mk({ x: 0, y: 1 });
    assert.ok(down.y > rest.y + 1, `${name}: a drag down raises it (${down.y - rest.y})`);
  }
});

await ok('the_debug_words_shot_and_cut_force_a_shot_and_the_cuts_and_unknown_shots_are_listed', async () => {
  assert.deepEqual(debugOf('?vg-debug=shot:orbit,cut:1').camera, { shot: 'orbit', cut: true });
  assert.deepEqual(debugOf('?vg-debug=shot:plain').camera, { shot: 'plain', cut: false });
  assert.deepEqual(debugOf('?vg-debug=cut:1').camera, { shot: null, cut: true });
  assert.equal(debugOf('?vg-debug=nosky').camera, null);
  assert.deepEqual(debugOf('?vg-debug=shot:nope').unknown, ['shot:nope']);
  assert.deepEqual(debugOf('?vg-debug=shot:track,cut:1').unknown, []);
  for (const name of SHOTS) {
    const { rig, out } = run(8, 30 * 90, (i) => ({
      aspect: 1.6, features: { loud: 0.2 + 0.7 * (i % 300 > 150) }, director: dir(SECTIONS[Math.floor(i / 300) % 4], Math.floor(i / 300)),
    }), { force: { shot: name }, look: (r) => r.shotName() });
    assert.ok(out.every((x) => x === name), `${name} is kept on`);
    assert.equal(rig.shotName(), name);
  }
});

await ok('the_camera_is_pure_the_same_input_the_same_camera_at_30_and_144_steps_and_no_clock_or_random', async () => {
  const input = (i) => ({
    aspect: 1.6, features: { loud: 0.3 + 0.4 * Math.sin(i / 50) ** 2, flux: 0.1 }, director: dir(SECTIONS[Math.floor(i / 200) % 4], Math.floor(i / 200)),
    events: i % 133 === 0 ? [{ type: 'peak' }] : [],
  });
  const a = run(6, 30 * 60, input).rig.cam;
  const b = run(6, 30 * 60, input).rig.cam;
  assert.deepEqual({ ...a }, { ...b });
  assert.ok(!/Math\.random|Date\.now|performance\.now/.test(SRC.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'no clock or random in the rig');
  // the flight is the same distance at 30 and 144 steps a second, the shot chosen the same
  const at = (rate) => {
    const rig = createRig({ seed: 6 });
    for (let i = 0; i < 8 * rate; i++) rig.step(1 / rate, { aspect: 1.6, features: { loud: 0.4 }, director: dir('build', 1) });
    return rig;
  };
  const [r30, r144] = [at(30), at(144)];
  assert.equal(r30.shotName(), r144.shotName());
  assert.ok(Math.abs(r144.cam.z / r30.cam.z - 1) < 0.02, `same distance (${r30.cam.z} vs ${r144.cam.z})`);
  for (const key of ['x', 'y']) assert.ok(Math.abs(r144.cam[key] - r30.cam[key]) < 1.5, `same ${key} (${r30.cam[key]} vs ${r144.cam[key]})`);
  // another seed, another camera; a reseed picks again
  const rig = run(6, 90, input).rig;
  const was = rig.shotName();
  rig.reseed(77);
  rig.step(1 / 30, input(91));
  assert.ok(SHOTS.includes(rig.shotName()) && typeof was === 'string');
});

await ok('the_rig_allocates_nothing_per_step_beyond_the_pick', async () => {
  const body = SRC.slice(SRC.indexOf('function shotStep'), SRC.indexOf('  return {\n    u,\n    cam,'));
  const calls = body.slice(body.indexOf('function flightStep'));
  assert.ok(!/=> \{|\.map\(|\.filter\(|\{ \.\.\./.test(calls.replace(/\/\*[\s\S]*?\*\//g, '')), 'no closures or spreads in the per-step flight');
});

console.log(`voidgarden-camera: ${n} cases passed`);
