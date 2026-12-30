/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The frozen waves seen from outside, in plain node: the shader's own surface (themes/voidgarden/proto/waves.js `place`), worked out on numbers
// (fixtures/tsl-numbers.mjs) over seeds, builds and poses. A wave has an open lip and never is a closed roll, a low wave has a small lip, its crest is no straight
// line, the face goes over into the lip without a fold, two waves meet in the trough without a gap, and the flight is told of the water's real height.
//   node voidgarden-waves.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cases, n } from './tally.mjs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const { landOn, read, words } = await import('./fixtures/tsl-numbers.mjs');
const { FORMS, PARTS, POSE, PERIOD, land } = await import(`${VG}proto/waves.js`);
const { BASE, EYE, LEAN, LINE, PLATES, TUBE, eyeAt, plateNear, plateOf, sharesAt } = await import(`${VG}proto/waves-forms.js`);
const { ok } = cases(process.argv[2]);

const K = Object.fromEntries(POSE.map((k, i) => [k, i]));
const random = (seed) => { let h = (seed * 2654435761) >>> 0; return () => { h = (Math.imul(h, 1664525) + 1013904223) >>> 0; return h / 4294967296; }; };
const SEEDS = [3, 11, 29, 47];
const OPEN = ['quiet', 'groove', 'build', 'rest', 'fall', 'parted', 'peaks'];
const poseOf = (name) => PARTS[name] ?? FORMS[name];

/** The waves of a seed, standing in a pose, with or without a kick on its way: `at(c, z, k)` a point of the wave `k`, `[across from the way, up]`. */
function sea(seed, name, { forms = null, form = 0, kick = false } = {}) {
  const P = land.plan(seed, null, random(seed), forms, null);
  P.line = () => 0;
  const made = landOn(land, P);
  const s = { z: 0, form, far: 1 };
  const song = { beat: 1, level: 1, rest: 0, breath: 0, kicks: [], snares: [], strength: () => 1 };
  P.play.step = () => { P.play.pose.set(poseOf(name)); P.play.runs.fill(0); if (kick) P.play.runs.set([40, 1, 0, 1]); };
  made.update({ dt: 0, cam: { z: 0 } }, s, 0, song);
  return { P, s, at: (c, z, k) => { const [x, y] = read(made.place(...[c, z, k].map(words.float))); return [x * P.side, y]; } };
}
const section = (w, z, k, from, to, steps) => Array.from({ length: steps + 1 }, (_, i) => w.at(from + ((to - from) * i) / steps, z, k));
/** How far the underside of a lip turns from its foot to its end, radians. */
function turnOf(line) {
  let sum = 0;
  let last = null;
  for (let i = 1; i < line.length; i++) {
    const way = Math.atan2(line[i][1] - line[i - 1][1], line[i][0] - line[i - 1][0]);
    if (last !== null) { let d = way - last; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; sum += d; }
    last = way;
  }
  return sum;
}
const places = function* places() { for (const k of [-1, 0, 1]) for (let z = -8; z > -230; z -= 17) yield [z, k]; };

ok('a_wave_seen_from_outside_has_an_open_lip_and_never_is_a_closed_roll', () => {
  let broken = 0;
  for (const seed of SEEDS) {
    for (const name of OPEN) {
      const w = sea(seed, name);
      for (const [z, k] of places()) {
        const under = section(w, z, k, 1.2, 1.98, 24);
        const crest = Math.max(...section(w, z, k, 1, 3, 40).map((p) => p[1]));
        const turn = Math.abs(turnOf(under));
        const tip = w.at(2, z, k);
        if (turn > 1.2) broken++;
        assert.ok(turn < 2.75, `${name} ${seed} at ${z} of wave ${k}: the lip turns ${turn.toFixed(2)} rad, it closes on itself`);
        if (crest > 9) assert.ok(tip[1] > 0.25 * crest, `${name} ${seed} at ${z} of wave ${k}: its lip hangs down to ${tip[1].toFixed(1)} under a crest of ${crest.toFixed(1)}`);
      }
    }
  }
  assert.ok(broken > 60, `and they do break (${broken})`);
});

ok('a_low_wave_has_a_small_lip', () => {
  for (const seed of SEEDS) {
    for (const name of ['fall', 'rest']) {
      const w = sea(seed, name);
      for (const [z, k] of places()) {
        const foot = w.at(1, z, k)[1];
        const lip = section(w, z, k, 1, 3, 40);
        const high = Math.max(...lip.map((p) => p[1])) - foot;
        const out = BASE + k * PERIOD - Math.min(...lip.map((p) => p[0])) - 4;
        assert.ok(high < Math.max(4.5, foot), `${name} ${seed} at ${z} of wave ${k}: a lip ${high.toFixed(1)} high on a face of ${foot.toFixed(1)}`);
        assert.ok(foot > 12 || out < 26, `${name} ${seed} at ${z} of wave ${k}: a lip thrown ${out.toFixed(1)} on a face of ${foot.toFixed(1)}`);
      }
    }
  }
});

ok('a_crest_rises_and_dips_along_the_wave', () => {
  let least = Infinity;
  for (const seed of SEEDS) {
    const w = sea(seed, 'groove');
    for (const k of [-1, 0, 1]) {
      // within a stretch as long as a wave is wide: what bends slower is no crest line that lives
      let steps = 0;
      for (let z = -10; z > -200; z -= 12) steps += Math.abs(w.at(1, z, k)[1] - w.at(1, z - 12, k)[1]);
      least = Math.min(least, steps / 16);
    }
  }
  assert.ok(least > 1, `${least.toFixed(2)} units up or down on 12 along`);
});

ok('the_face_goes_over_into_the_lip_without_a_fold', () => {
  for (const seed of SEEDS) {
    for (const [name, more] of [['groove', {}], ['parted', {}], ['fall', {}], ['groove', { forms: ['tunnel', 'hang'] }]]) {
      const w = sea(seed, name, more);
      for (const [z, k] of places()) {
        const line = section(w, z, k, 0.7, 1.12, 21);
        for (let i = 1; i < line.length; i++) assert.ok(line[i][1] > line[i - 1][1] - 0.12, `${name} ${seed} at ${z} of wave ${k}: the water folds down ${(line[i - 1][1] - line[i][1]).toFixed(2)} on its way up`);
      }
    }
  }
});

ok('two_waves_meet_in_the_trough_without_a_gap', () => {
  for (const seed of SEEDS) {
    for (const [name, more] of [['groove', {}], ['build', {}], ['groove', { forms: ['tunnel', 'hang'] }], ['build', { forms: ['hang', 'tunnel'], form: 1 }], ['groove', { forms: ['tunnel', 'hang'], form: 0.5 }]]) {
      const w = sea(seed, name, { ...more, kick: true });
      for (let z = -4; z > -120; z -= 6) {
        for (const k of [-2, -1, 0, 1]) {
          const [a, b] = [w.at(4, z, k), w.at(0, z, k + 1)];
          assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.02, `${name} ${seed} at ${z}: a gap of ${Math.hypot(a[0] - b[0], a[1] - b[1]).toFixed(2)} between the waves ${k} and ${k + 1}`);
        }
      }
    }
  }
});

ok('the_flight_is_told_of_the_water_s_real_height', () => {
  let worst = 0;
  for (const seed of SEEDS) {
    for (const name of ['groove', 'fall']) {
      const w = sea(seed, name);
      for (const [z, k] of places()) {
        for (const [x, y] of section(w, z, k, 0.2, 3.9, 50)) {
          const at = x * w.P.side;
          if (Math.abs(x) > PERIOD) continue;
          worst = Math.max(worst, y - Math.max(...[-3, 0, 3].map((d) => land.height(w.P, w.s, at + d, z, 1))));
        }
      }
    }
  }
  assert.ok(worst < 4, `the water stands ${worst.toFixed(1)} over what the flight is told`);
});

ok('the_flight_knows_the_plates_of_ice_as_thick_as_they_are_drawn', () => {
  const pose = POSE.map(() => 1);
  let great = 0;
  let small = 0;
  for (const seed of SEEDS) {
    const P = land.plan(seed, null, random(seed), null, null);
    for (let k = -30; k < 0; k++) {
      for (let q = 0; q < PLATES.slots; q++) {
        const p = plateOf(P, k, q);
        if (!p) continue;
        const [a, b] = PLATES.thick.map((v) => v * (q > 3 ? PLATES.bit : 1));
        assert.ok(p.thick >= a && p.thick <= b, `plate ${k}, ${q} is ${p.thick} thick`);
        if (q > 3) small++; else great++;
        // in the ice at its foot, and at its face
        const at = p.out + Math.sign(p.out) * (p.thick / 2) * Math.cos(p.turn) * 0.9;
        assert.ok(plateNear(P, pose, K, 1, at, 0.1, p.z, 0), `nothing at the face of plate ${k}, ${q}`);
      }
      assert.ok(!plateNear(P, pose, K, 1, 0.01, 2, k * PLATES.step, 1), 'the way itself is open');
    }
  }
  assert.ok(great > 100 && small > 50, `${great} and ${small} plates seen`);
  assert.match(readFileSync(new URL(`${VG}proto/waves-bodies.js`), 'utf8'), /thick: THICK, bit: BIT \} = PLATES/, 'the drawing reads the same numbers');
});

ok('where_the_way_through_the_water_ends_stands_the_eye_of_the_wave_and_only_there', () => {
  const P = { round: 16, side: -1, forms: ['tunnel', 'swell'], line: (z) => z * 0.1 };
  const today = { high: 1, lean: 0, gate: 0, roof: 1 };
  const eye = (forms, form, pose = {}, crest = 20) => eyeAt({ ...P, forms }, { form }, -100, { ...today, ...pose }, crest);
  // in the tunnel: in the middle of its section, as wide as its wall, as far ahead as the water is drawn
  const [x, y, ahead, R, k] = eye(['tunnel', 'swell'], 0);
  assert.deepEqual([k, ahead], [1, EYE.tunnel]);
  assert.ok(Math.abs(x - P.line(-100 - EYE.tunnel)) < 1e-9 && Math.abs(y - (P.round * (TUBE.foot - Math.sin(LEAN)) + 0.4)) < 1e-9 && R > P.round && R < P.round * 1.2);
  // as the next form comes nearer so does it: the water that is left of the tunnel always ends in it, until the change is on the flight
  let last = EYE.tunnel;
  for (let form = 0; form <= 0.36; form += 0.02) {
    const [, , at, , there] = eye(['tunnel', 'swell'], form);
    assert.ok(there > 0.9 && at <= last && last - at < 20, `${form.toFixed(2)}: ${there.toFixed(2)} of it ${at.toFixed(0)} units ahead`);
    assert.ok(sharesAt({ forms: ['tunnel', 'swell'] }, { form }, at)[1] > 0.5, `${form.toFixed(2)}: it stands in what is left of the tunnel`);
    last = at;
  }
  assert.ok(last < 220 && last > EYE.near);
  // it is gone before the tunnel is, and is not there in the others
  assert.equal(eye(['tunnel', 'swell'], 0.6)[4], 0);
  for (const name of ['hang', 'swell', 'ice']) assert.equal(eye([name, name], 0)[4], 0, name);
  assert.equal(eye(null, 0)[4], 0);
  // the tube of a drop has one, round the middle of its arc; its arches, a sea laid low and a tunnel without its roof have none
  const tube = eye(['hang', 'hang'], 0, { lean: 1 });
  assert.deepEqual([tube[4], tube[2]], [1, EYE.tube]);
  assert.ok(Math.abs(tube[0] - P.line(-100 - EYE.tube) + (BASE - (EYE.arc / EYE.turn) * Math.cos(LEAN) - LINE)) < 1e-9, 'on the side its wave stands on');
  assert.equal(eye(['hang', 'hang'], 0, { lean: 1, gate: 1 })[4], 0);
  assert.equal(eye(['swell', 'swell'], 0, { lean: 1 })[4], 0);
  assert.equal(eye(['tunnel', 'tunnel'], 0, { roof: 0 })[4], 0);
  // (its walls open as soon as the roof is less than whole: from there on the eye would stand bare in the open sea)
  assert.equal(eye(['tunnel', 'tunnel'], 0, { roof: 0.9 })[4], 0);
  assert.equal(eye(['tunnel', 'tunnel'], 0, { roof: 1 })[4], 1);
});

console.log(`voidgarden-waves.mjs: ${n} ok`);
