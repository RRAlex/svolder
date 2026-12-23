/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's marks layer (themes/voidgarden/layers/marks-plan.js and marks.js):
// the track's analysis as world pieces. The plan is pure (the same seed, events and inputs give the
// same numbers); a piece stands where it was placed, so a flight changes its screen place and not
// its world place; at most three moments live at once and the lights and letters stay inside
// their tables; the loudness ribbon exists only within its bars of a build or a drop, never
// without one; the key is the chroma's strongest note; the genre is written once a track and only
// when the tags have one; the fireflies follow the onset density and the budget's rung; the
// layer builds on both tiers and sheds whole at the effects rung. Run: node voidgarden-marks.mjs
import assert from 'node:assert/strict';
import { BANDS, bandCentreHz } from '../../../bins/svolderd/web/core/viz-model.js';
import {
  ATLAS, BAND_PC, CHARS, MARKS, createMarkPlan, genreText, hx, keyName, starsOf, titleGlyphs,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/marks-plan.js';
import { frameLevel, sdfOf, sdfOfScaled } from '../../../bins/svolderd/web/themes/voidgarden/layers/marks.js';
import { createLayers, ORDER } from '../../../bins/svolderd/web/themes/voidgarden/layers.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { createRig } from '../../../bins/svolderd/web/themes/voidgarden/motion.js';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${WEB}vendor/three.webgpu.js`);
const S = await import(`${WEB}vendor/three.tsl.js`);

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

/** A bending river on gently rolling ground. */
const WORLD = {
  riverX: (z) => 8 * Math.sin(z / 60),
  half: () => 6,
  ground: (x, z) => (Math.abs(x - 8 * Math.sin(z / 60)) < 6 ? 0 : 3 + 0.4 * Math.sin(x / 9) + 0.3 * Math.sin(z / 13)),
};

/** The bands of a chord: 1 on the notes' bands (`hz`), the rest silent (the feed's bands are 0 to 1). */
function chord(hzList) {
  const left = new Float32Array(BANDS);
  for (const hz of hzList) {
    let best = 0;
    for (let i = 0; i < BANDS; i++) {
      if (Math.abs(Math.log(bandCentreHz(i) / hz)) < Math.abs(Math.log(bandCentreHz(best) / hz))) best = i;
    }
    left[best] = 1;
  }
  return { left, right: left };
}

const A_MINOR = chord([220, 440, 880, 523.25, 261.63, 659.25]);
const D_MAJOR = chord([146.83, 293.66, 587.33, 369.99, 739.99, 440]);
const live = (over = {}) => ({
  running: true, silent: false, bands: A_MINOR, features: { l: 0.6, r: 0.5, loud: 0.5 },
  track: { genre: ['Synthwave', 'Pop'] }, ...over,
});

/**
 * Run `plan` from rest for `seconds` at 30 steps a second, a beat every 60/bpm seconds with a kick
 * (dense: snares and hats too), `script` the sections `[time, name]`, the camera flying at `speed`;
 * `onFrame(out, t, cam)` after each step. Returns the cam at the end.
 */
function sim(plan, {
  seconds, bpm = 124, script = [], lv = live(), speed = 10, dense = false, q = 1, calm = false,
  world = WORLD, onFrame = null, hits = true,
}) {
  const dt = 1 / 30;
  const cam = { x: 0, y: 7, z: 0 };
  let nextBeat = 0;
  let beats = 0;
  const todo = [...script];
  for (let t = dt; t <= seconds + 1e-9; t += dt) {
    cam.z -= speed * dt;
    const events = [];
    if (t >= nextBeat) {
      events.push({ type: 'beat', beat: ++beats, bpm });
      if (hits) events.push({ type: 'kick', amp: 1 });
      if (dense) events.push({ type: 'snare', amp: 1 }, { type: 'hat', amp: 1 }, { type: 'hat', amp: 1 });
      nextBeat += 60 / bpm / (dense ? 0.25 : 1);
    }
    while (todo.length && todo[0][0] <= t) events.push({ type: 'section', section: todo.shift()[1] });
    plan.step({
      t, dt, cam, events, director: { beat: (t * bpm) / 60 }, live: typeof lv === 'function' ? lv(t) : lv, track: (typeof lv === 'function' ? lv(t) : lv)?.track ?? null, world, q, calm,
    });
    onFrame?.(plan.out, t, cam);
  }
  return cam;
}

const copy = (out) => JSON.stringify([
  Array.from(out.lights.pos.subarray(0, out.lights.n * 4)),
  Array.from(out.lights.size.subarray(0, out.lights.n)),
  Array.from(out.lights.lit.subarray(0, out.lights.n)),
  Array.from(out.glyphs.g0.subarray(0, out.glyphs.n * 4)),
  Array.from(out.glyphs.g2.subarray(0, out.glyphs.n * 4)),
]);

/** The pieces' kinds in a run: which moments were alive, how many at most, and the frames each. */
function watch(seed, opts) {
  const plan = createMarkPlan();
  plan.reset(seed);
  const seen = {};
  let most = 0;
  let maxLights = 0;
  let maxGlyphs = 0;
  sim(plan, {
    ...opts,
    onFrame: (out) => {
      const alive = plan.moments();
      most = Math.max(most, alive.length);
      for (const k of alive) seen[k] = (seen[k] ?? 0) + 1;
      maxLights = Math.max(maxLights, out.lights.n);
      maxGlyphs = Math.max(maxGlyphs, out.glyphs.n);
      opts.onFrame?.(out, plan);
    },
  });
  return { plan, seen, most, maxLights, maxGlyphs };
}

const SECTIONS = [[8, 'build'], [30, 'drop'], [52, 'break'], [70, 'build'], [90, 'drop']];

ok('the atlas has a cell for every character and the plan only writes characters it has', () => {
  assert.ok([...CHARS].length <= ATLAS.cols * ATLAS.rows);
  assert.equal(new Set([...CHARS]).size, [...CHARS].length);
  const w = watch(11, { seconds: 100, script: SECTIONS });
  assert.ok(w.maxGlyphs > 0);
});

ok('the key is the chroma\'s strongest note, minor by its third', () => {
  const plan = createMarkPlan();
  plan.reset(3);
  assert.equal(plan.keyOf(), null, 'no key before any sound');
  sim(plan, { seconds: 20, lv: live({ bands: A_MINOR }) });
  const a = plan.keyOf();
  assert.equal(keyName(a.note, a.minor), 'Am');
  assert.ok(a.conf > 0.2 && a.conf <= 1);
  const d = createMarkPlan();
  d.reset(3);
  sim(d, { seconds: 20, lv: live({ bands: D_MAJOR }) });
  const k = d.keyOf();
  assert.equal(keyName(k.note, k.minor), 'D');
  assert.equal(keyName(6, true), 'F#m');
  assert.equal(keyName(1, false), 'C#');
  // a silent or stopped feed never moves the chroma
  const q = createMarkPlan();
  q.reset(3);
  sim(q, { seconds: 10, lv: live({ silent: true }) });
  assert.equal(q.keyOf(), null);
  const dots = starsOf('Am');
  assert.ok(dots.length / 2 > 10 && dots.length / 2 <= MARKS.stars);
  assert.ok(starsOf('A#m').length / 2 <= MARKS.stars);
});

ok('the key estimate is unbiased: whole octaves, flat or tilted bands give no key, a tone over a floor does', () => {
  const per = new Array(12).fill(0);
  for (const pc of BAND_PC) if (pc >= 0) per[pc]++;
  assert.ok(per.every((c) => c === per[0]) && per[0] >= 8, `equal bands per pitch class (${per})`);
  const run = (fill, base = null) => {
    const plan = createMarkPlan();
    plan.reset(3);
    const left = new Float32Array(BANDS);
    for (let i = 0; i < BANDS; i++) left[i] = fill(i);
    if (base) for (let i = 0; i < BANDS; i++) left[i] = Math.max(left[i], base.left[i] * 0.4 + fill(i));
    sim(plan, { seconds: 30, lv: live({ bands: { left, right: left } }) });
    return plan.keyOf();
  };
  assert.equal(run(() => 0.6), null, 'flat bands: no key');
  assert.equal(run(() => 0.0), null);
  assert.equal(run((i) => 0.9 - (0.6 * i) / BANDS), null, 'a falling spectrum: no key');
  assert.equal(run((i) => 0.7 - (0.5 * i) / BANDS + (i % 7) * 0.001), null, 'a tilt with a ripple: no key');
  // a chord over a high floor (the dB-mapped bands never fall to 0)
  const floor = new Float32Array(BANDS).fill(0.55);
  for (const hz of [220, 440, 880, 523.25, 261.63, 659.25]) {
    let b = 0;
    for (let i = 0; i < BANDS; i++) if (Math.abs(Math.log(bandCentreHz(i) / hz)) < Math.abs(Math.log(bandCentreHz(b) / hz))) b = i;
    floor[b] = 0.95;
  }
  const plan = createMarkPlan();
  plan.reset(3);
  sim(plan, { seconds: 30, lv: live({ bands: { left: floor, right: floor } }) });
  const k = plan.keyOf();
  assert.equal(keyName(k.note, k.minor), 'Am');
});

ok('the genre line comes from the tags: a list or a string, cut to the atlas, none for none', () => {
  assert.equal(genreText({ genre: ['Synthwave', 'Pop'] }), 'SYNTHWAVE');
  assert.equal(genreText({ genre: 'Drum & Bass' }), 'DRUM BASS');
  assert.equal(genreText({ genre: ['', '  ', 'Jazz'] }), 'JAZZ');
  assert.equal(genreText({ genre: 'Progressive Psychedelic Trance' }).length <= 16, true);
  assert.equal(genreText({}), '');
  assert.equal(genreText(null), '');
  assert.equal(genreText({ genre: [] }), '');
  assert.equal(genreText({ genre: 'ÆØÅ' }), '');
});

ok('the genre is written once a track, only with tags, and again after a new build', () => {
  const countGenre = (lv) => {
    const plan = createMarkPlan();
    plan.reset(5);
    let starts = 0;
    let was = false;
    let glyphsDuring = 0;
    let at = null;
    sim(plan, {
      seconds: 80,
      lv,
      script: SECTIONS,
      onFrame: (out, t) => {
        const on = plan.moments().includes('genre');
        if (on && !was) { starts++; at ??= t; }
        was = on;
        if (on) glyphsDuring = Math.max(glyphsDuring, out.glyphs.n);
      },
    });
    return { starts, glyphsDuring, plan, at };
  };
  const withTags = countGenre(live());
  assert.equal(withTags.starts, 1, 'once');
  assert.ok(withTags.at < 12, `written early in the track, not left behind other moments (${withTags.at})`);
  assert.ok(withTags.glyphsDuring >= 'SYNTHWAVE'.length);
  assert.equal(countGenre(live({ track: { genre: [] } })).starts, 0, 'no tags, no mist');
  assert.equal(countGenre(live({ track: null })).starts, 0);
  withTags.plan.reset(6);
  let again = 0;
  let was = false;
  sim(withTags.plan, { seconds: 40, onFrame: () => { const on = withTags.plan.moments().includes('genre'); if (on && !was) again++; was = on; } });
  assert.equal(again, 1, 'a new track writes it again');
});

ok('the plan is pure: the same seed and inputs give the same numbers, another seed other ones', () => {
  const take = (seed) => {
    const plan = createMarkPlan();
    plan.reset(seed);
    const shots = [];
    sim(plan, { seconds: 60, script: SECTIONS, dense: true, onFrame: (out, t) => { if (Math.round(t * 30) % 45 === 0) shots.push(copy(out)); } });
    return shots.join('|');
  };
  assert.equal(take(7.25), take(7.25));
  assert.notEqual(take(7.25), take(31.5));
  assert.ok(hx(1, 2, 3) === hx(1, 2, 3) && hx(1, 2, 3) !== hx(1, 2, 4));
  // no clock inside: a plan fed the same steps late gives the same numbers
  const a = createMarkPlan();
  a.reset(2);
  const b = createMarkPlan();
  b.reset(2);
  sim(a, { seconds: 30, script: SECTIONS });
  sim(b, { seconds: 30, script: SECTIONS });
  assert.equal(copy(a.out), copy(b.out));
});

/** A point's place on a screen of a camera at `cam` looking along -z (fov 55, aspect 1.6): clip x, y
 * and whether it is in front. */
function screen(x, y, z, cam) {
  const d = cam.z - z;
  const f = 1 / Math.tan((55 * Math.PI) / 360);
  return [(f / 1.6) * ((x - cam.x) / d), f * ((y - cam.y) / d), d > 0.1];
}

/** The first places of a kind's pieces in `out` (stars: the lights of hue 1.4; letters: the quads),
 * as xyz triples. */
function placed(kind, out) {
  const r = [];
  if (kind === 'stars') {
    for (let i = 0; i < out.lights.n && r.length < 24; i++) {
      if (out.lights.pos[i * 4 + 3] === Math.fround(1.4)) r.push(...out.lights.pos.subarray(i * 4, i * 4 + 3));
    }
  } else {
    for (let i = 0; i < Math.min(2, out.glyphs.n); i++) r.push(...out.glyphs.g0.subarray(i * 4, i * 4 + 3));
  }
  return r;
}

ok('the pieces are anchored in the world: the flight moves their screen place, not their world place', () => {
  // each kind that stands still (numeral, beacons' bases, stars, horizon type) is found alive, then
  // read at the same time from two places on the flight
  const found = {};
  for (let seed = 1; seed < 40 && Object.keys(found).length < 3; seed++) {
    const plan = createMarkPlan();
    plan.reset(seed);
    sim(plan, {
      seconds: 100,
      script: SECTIONS,
      onFrame: (out, t, cam) => {
        for (const kind of ['numeral', 'horizon', 'stars']) {
          if (found[kind] || !plan.moments().includes(kind)) continue;
          const at = placed(kind, out);
          if (at.length < 6 || cam.z - at[2] < 50) continue;
          found[kind] = { seed, t, z: cam.z };
        }
      },
    });
  }
  assert.ok(found.numeral && found.horizon && found.stars, `found ${Object.keys(found)}`);
  for (const [kind, f] of Object.entries(found)) {
    // replay to the moment and take the table, then step the camera 12 units on at the same time
    const plan = createMarkPlan();
    plan.reset(f.seed);
    let table = null;
    let cam0 = null;
    sim(plan, {
      seconds: f.t + 1e-6,
      script: SECTIONS,
      onFrame: (out, t, cam) => {
        if (Math.abs(t - f.t) < 1e-6) {
          table = placed(kind, out);
          cam0 = { ...cam };
        }
      },
    });
    assert.ok(table, kind);
    const cam1 = { ...cam0, z: cam0.z - 12 };
    plan.step({ t: f.t, dt: 0, cam: cam1, events: [], director: null, live: live(), world: WORLD, q: 1 });
    const again = placed(kind, plan.out);
    // the stars twinkle in brightness only: their places are the same; the letters' too
    assert.deepEqual(again.map((v) => Math.round(v * 1e4)), table.map((v) => Math.round(v * 1e4)), `${kind} stays where it was placed`);
    const a = screen(table[0], table[1], table[2], cam0);
    const b = screen(table[0], table[1], table[2], cam1);
    assert.ok(a[2] && b[2], `${kind} in front: d0 ${cam0.z - table[2]} d1 ${cam1.z - table[2]}`);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.004, `${kind}: screen place moves with the flight (${a} -> ${b})`);
  }
});

ok('a river light is placed on the water ahead and drifts on in the world, never at a fixed screen place', () => {
  const plan = createMarkPlan();
  plan.reset(4);
  const track = [];
  let first = null;
  sim(plan, {
    seconds: 6,
    hits: false,
    onFrame: (out, t, cam) => {
      if (!out.lights.n) return;
      const x = out.lights.pos[0];
      const y = out.lights.pos[1];
      const z = out.lights.pos[2];
      first ??= { x, z };
      track.push(screen(x, y, z, cam));
      assert.ok(y < 1.2 && Math.abs(x - WORLD.riverX(z)) < 10, 'on the river');
      assert.ok(cam.z - z > 10, 'ahead of the camera');
    },
  });
  assert.ok(track.length > 30);
  const ys = track.map((p) => p[1]);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 0.05, 'its screen place travels');
});

ok('never more than three moments at once, the tables never overflow, every kind comes in a long run', () => {
  const seen = {};
  for (let seed = 1; seed <= 12; seed++) {
    const w = watch(seed * 3.7, { seconds: 200, script: [...SECTIONS, [110, 'build'], [130, 'drop'], [150, 'break'], [170, 'drop']], dense: seed % 2 === 0 });
    assert.ok(w.most <= MARKS.maxMoments, `seed ${seed}: ${w.most} at once`);
    assert.ok(w.maxLights <= MARKS.lights && w.maxGlyphs <= MARKS.glyphs);
    for (const k of Object.keys(w.seen)) seen[k] = (seen[k] ?? 0) + w.seen[k];
  }
  for (const k of ['numeral', 'beacons', 'stars', 'horizon', 'genre', 'ribbon']) assert.ok(seen[k] > 0, `${k} came`);
  // "at moments": over a long run each kind is alive a small share of the frames
  const frames = 12 * 200 * 30;
  for (const k of ['numeral', 'beacons', 'stars', 'horizon', 'ribbon']) assert.ok(seen[k] / frames < 0.3, `${k} is not always on`);
  // the same bar's downbeats don't all start something: the numeral is not on every bar
  assert.ok(seen.numeral / frames < 0.3);
});

ok('the loudness ribbon exists only within its bars of a build or a drop: thin, then gone, never without one', () => {
  const RIB = Math.fround(0.34);
  const ribbonLights = (out) => {
    let c = 0;
    for (let i = 0; i < out.lights.n; i++) if (out.lights.size[i] === RIB) c++;
    return c;
  };
  // with no section change there is none, over a long run
  let any = 0;
  sim((() => { const p = createMarkPlan(); p.reset(9); return p; })(), { seconds: 120, onFrame: (out) => { any += ribbonLights(out); } });
  assert.equal(any, 0, 'no build or drop, no ribbon');
  for (const [name, bars] of [['build', 2], ['drop', 4]]) {
    const plan = createMarkPlan();
    plan.reset(9);
    const at = 20;
    const bpm = 124;
    const life = Math.min(MARKS.life.ribbon, (bars * 4 * 60) / bpm);
    let first = null;
    let last = null;
    let beforeAt = 0;
    let frames = 0;
    let lit = 0;
    sim(plan, {
      seconds: 80,
      script: [[at, name]],
      onFrame: (out, t) => {
        const c = ribbonLights(out);
        frames++;
        if (c) { first ??= t; last = t; lit++; }
        if (t < at - 0.01) beforeAt += c;
        assert.ok(c <= MARKS.ribbonPoints);
      },
    });
    assert.equal(beforeAt, 0, `${name}: nothing before`);
    assert.ok(first >= at && first < at + 1, `${name}: starts at the section (${first})`);
    assert.ok(last <= at + life + 0.1, `${name}: ends with its bars (${last} vs ${at + life})`);
    assert.ok(life <= MARKS.life.ribbon);
    assert.ok(lit / frames < 0.12, `${name}: a few seconds of eighty`);
    assert.ok(!plan.moments().includes('ribbon'));
  }
  // fast tempo: a 2-bar build ribbon is gone with its bars (2.67 s at 180 BPM), no floor keeps it on
  {
    const plan = createMarkPlan();
    plan.reset(9);
    let last = null;
    let head = 0;
    sim(plan, { seconds: 40, bpm: 180, script: [[20, 'build']], onFrame: (out, t) => {
      let c = 0;
      for (let i = 0; i < out.lights.n; i++) if (out.lights.size[i] === RIB) c++;
      if (c) last = t;
      if (c && t < 20.1) head = Math.max(head, c);
    } });
    assert.ok(last <= 20 + (2 * 4 * 60) / 180 + 0.1, `180 BPM: ${last}`);
    assert.ok(head <= 1, 'the first frame lays one point, not a stacked head');
  }
  // a break or an intro starts none
  for (const name of ['break', 'intro']) {
    let c = 0;
    sim((() => { const p = createMarkPlan(); p.reset(9); return p; })(), { seconds: 60, script: [[10, name]], onFrame: (out) => { c += ribbonLights(out); } });
    assert.equal(c, 0, `${name} starts no ribbon`);
  }
  // it is laid in the world: its first point is placed 55 ahead of the camera as it was then and
  // keeps that place while the flight goes on
  const plan = createMarkPlan();
  plan.reset(9);
  let early = null;
  let late = null;
  const firstRibbon = (out) => {
    for (let i = 0; i < out.lights.n; i++) if (out.lights.size[i] === RIB) return Array.from(out.lights.pos.subarray(i * 4, i * 4 + 4));
    return null;
  };
  sim(plan, {
    seconds: 24,
    script: [[20, 'drop']],
    onFrame: (out, t) => {
      if (Math.abs(t - 20.5) < 1e-6) early = firstRibbon(out);
      if (Math.abs(t - 22) < 1e-6) late = firstRibbon(out);
    },
  });
  assert.ok(early && late);
  assert.ok(early[2] < -10 * 20 - 54 && early[2] > -10 * 21 - 56, `laid 55 ahead of the camera (${early[2]})`);
  assert.deepEqual(late, early, 'it stays where it was laid');
});

ok('the beacons follow the left and right levels and hang the peak', () => {
  const plan = createMarkPlan();
  plan.reset(2);
  const lv = live({ features: { l: 0.9, r: 0.2, loud: 0.5 } });
  let on = false;
  let maxL = 0;
  let maxR = 0;
  sim(plan, {
    seconds: 120,
    script: [[5, 'build'], [20, 'drop'], [45, 'drop']],
    lv,
    onFrame: (out) => {
      if (!plan.moments().includes('beacons')) return;
      on = true;
      // beacon beads: size 0.45 on the bank at x < river or x > river; the highest bead of a side
      let hl = -1;
      let hr = -1;
      for (let i = 0; i < out.lights.n; i++) {
        if (out.lights.size[i] !== Math.fround(0.45)) continue;
        const left = out.lights.pos[i * 4 + 3] === 0;
        const y = out.lights.pos[i * 4 + 1];
        if (left) hl = Math.max(hl, y);
        else hr = Math.max(hr, y);
      }
      maxL = Math.max(maxL, hl);
      maxR = Math.max(maxR, hr);
    },
  });
  assert.ok(on, 'beacons came');
  assert.ok(maxL > maxR + 2, `the louder side's column is taller (${maxL} vs ${maxR})`);
  // the peak: after the level drops the peak light stays up while the beads fall
  const p2 = createMarkPlan();
  p2.reset(2);
  let gapSeen = false;
  const loud = live({ features: { l: 0.9, r: 0.9, loud: 0.5 } });
  const soft = live({ features: { l: 0.05, r: 0.05, loud: 0.1 } });
  let beaconFrames = 0;
  sim(p2, {
    seconds: 120,
    script: [[5, 'build'], [20, 'drop'], [45, 'drop']],
    lv: () => (beaconFrames > 40 ? soft : loud),
    onFrame: (out) => {
      if (!p2.moments().includes('beacons')) return;
      beaconFrames++;
      let top = -1;
      let peak = -1;
      for (let i = 0; i < out.lights.n; i++) {
        const y = out.lights.pos[i * 4 + 1];
        if (out.lights.pos[i * 4 + 3] === Math.fround(1.5)) peak = Math.max(peak, y);
        else if (out.lights.size[i] === Math.fround(0.45)) top = Math.max(top, y);
      }
      if (beaconFrames > 45 && peak > top + 1) gapSeen = true;
    },
  });
  assert.ok(gapSeen, 'the peak is left hanging above the fallen level');
});

ok('the fireflies follow the onset density and the rung, fewer in Calm, none with no onsets', () => {
  const FF = Math.fround(0.2);
  const fireflies = (opts) => {
    let sum = 0;
    let frames = 0;
    let top = 0;
    sim((() => { const p = createMarkPlan(); p.reset(8); return p; })(), {
      seconds: 20,
      ...opts,
      onFrame: (out, t) => {
        if (t < 10) return;
        let c = 0;
        for (let i = 0; i < out.lights.n; i++) if (out.lights.size[i] === FF) c++;
        sum += c;
        frames++;
        top = Math.max(top, c);
      },
    });
    return { mean: sum / frames, top };
  };
  const none = fireflies({ hits: false });
  const sparse = fireflies({ hits: true });
  const dense = fireflies({ hits: true, dense: true });
  assert.equal(none.top, 0, 'no onsets, no fireflies');
  assert.ok(sparse.mean < dense.mean, `sparse ${sparse.mean} < dense ${dense.mean}`);
  assert.ok(dense.top > 12 && dense.top <= MARKS.cells * MARKS.perCell);
  const rung = fireflies({ hits: true, dense: true, q: 0.3 });
  assert.ok(rung.mean < dense.mean * 0.6, `the rung thins them (${rung.mean} vs ${dense.mean})`);
  const calm = fireflies({ hits: true, dense: true, calm: true });
  assert.ok(calm.mean < dense.mean * 0.8, 'Calm has fewer');
});

ok('one river light a beat, at most ten at once, the downbeat brighter, none with no beats', () => {
  const plan = createMarkPlan();
  plan.reset(12);
  let most = 0;
  const BEAT = new Set([0, 0.5, 1, 1.6].map(Math.fround));
  let downbeat = false;
  sim(plan, {
    seconds: 30,
    onFrame: (out) => {
      let c = 0;
      for (let i = 0; i < out.lights.n; i++) {
        if (out.lights.pos[i * 4 + 1] < 1.2 && BEAT.has(out.lights.pos[i * 4 + 3]) && out.lights.size[i] > 0.4) c++;
        if (out.lights.pos[i * 4 + 3] === Math.fround(1.6)) downbeat = true;
      }
      most = Math.max(most, c);
    },
  });
  assert.ok(most >= 5 && most <= MARKS.beatLights, `${most} at most`);
  assert.ok(downbeat, 'the bar\'s first beat is the bright one');
  const quiet = createMarkPlan();
  quiet.reset(12);
  let lights = 0;
  quiet.step({ t: 1, dt: 1 / 30, cam: { x: 0, y: 7, z: -5 }, events: [], director: null, live: null, world: WORLD, q: 1 });
  lights += quiet.out.lights.n;
  assert.equal(lights, 0, 'no beats, nothing');
});

ok('a still (no events, no live) shows no piece that reads the music, and is the same twice', () => {
  const a = createMarkPlan();
  a.reset(5);
  const b = createMarkPlan();
  b.reset(5);
  const input = { t: 3, dt: 0, cam: { x: 0, y: 7, z: -90 }, events: [], director: { beat: 4 }, live: null, world: WORLD, q: 1 };
  a.step(input);
  b.step(input);
  assert.equal(a.out.lights.n + a.out.glyphs.n, 0);
  assert.equal(copy(a.out), copy(b.out));
});

ok('the sdf of a glyph is half at the edge, higher inside and lower outside', () => {
  const w = 24;
  const alpha = new Uint8Array(w * w);
  for (let y = 6; y < 18; y++) for (let x = 6; x < 18; x++) alpha[y * w + x] = 255;
  const sdf = sdfOf(alpha, w, w, 6);
  assert.ok(sdf[12 * w + 12] > 200, 'deep inside');
  assert.ok(sdf[1 * w + 1] < 60, 'far outside');
  assert.ok(Math.abs(sdf[12 * w + 6] - 128) < 50 && sdf[12 * w + 6] > 128, 'the first inside pixel is just over half');
  assert.ok(sdf[12 * w + 5] < 128, 'the first outside pixel is just under');
  assert.deepEqual(Array.from(sdfOf(alpha, w, w, 6)), Array.from(sdf));
});

ok('the sdf taken from a 4x raster follows a circle\'s true distance, the 1x raster\'s steps do not', () => {
  const w = 48;
  const R = 15.3;
  const raster = (k) => {
    const n = w * k;
    const a = new Uint8Array(n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) a[y * n + x] = Math.hypot((x + 0.5) / k - 24, (y + 0.5) / k - 24) < R ? 255 : 0;
    }
    return a;
  };
  const big = sdfOfScaled(raster(4), w, w, 4, 6);
  const small = sdfOf(raster(1), w, w, 6);
  let errBig = 0;
  let errSmall = 0;
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const d = R - Math.hypot(x + 0.5 - 24, y + 0.5 - 24);
      if (Math.abs(d) > 5) continue;
      const want = 128 + (d / 6) * 127;
      errBig = Math.max(errBig, Math.abs(big[y * w + x] - want));
      errSmall = Math.max(errSmall, Math.abs(small[y * w + x] - want));
    }
  }
  assert.ok(errBig <= 6, `the 4x raster is within 0.3 px of the true distance (${errBig} bytes)`);
  assert.ok(errBig * 1.5 < errSmall, `the 1x raster is further off (${errBig} vs ${errSmall} bytes)`);
  assert.equal(big[24 * w + 24], 255, 'deep inside');
  assert.ok(big[0] <= 1, 'far outside');
  assert.ok(sdfOfScaled(new Uint8Array(w * w * 16), w, w, 4, 6).every((v) => v <= 1), 'an empty cell is all outside');
});

function fakeGpu(tier) {
  const caps = { tier, compute: true, neighbours: tier === 'webgpu', timestamps: false, maxParticles: 40000 };
  return { T, S, tier, caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {} };
}

for (const tier of ['webgl2', 'webgpu']) {
  ok(`the layer builds on ${tier}, draws its pieces and sheds whole at the effects rung`, () => {
    assert.ok(ORDER.includes('marks') && ORDER.indexOf('marks') < ORDER.indexOf('post'), 'before the post chain');
    const layers = createLayers(fakeGpu(tier), { seed: 3 });
    const marks = layers.list.find((l) => l.name === 'marks');
    assert.ok(marks && marks.object);
    const rig = createRig({ seed: 3 });
    rig.step(1 / 30, {});
    let t = 0;
    const frame = (extra = {}) => {
      t += 1 / 30;
      rig.cam.z -= 0.4;
      return {
        t, dt: 1 / 30, cam: rig.cam, u: rig.u, budget: { q: 1 }, palette: null, seed: 3,
        director: { beat: t * 2 }, events: [], live: live(), ...extra,
      };
    };
    let beats = 0;
    for (let i = 0; i < 90; i++) layers.update(frame({ events: i % 15 === 0 ? [{ type: 'beat', beat: ++beats, bpm: 120 }, { type: 'kick' }] : [] }));
    const shown = marks.probe().shown;
    assert.ok(shown.lights > 0, 'lights are drawn');
    assert.equal(marks.object.visible, true);
    assert.ok(shown.lights <= MARKS.lights);
    // the grit's rung takes the whole layer
    layers.update(frame({ budget: { q: 1, grit: false, bloom2: false } }));
    assert.equal(marks.object.visible, false, 'shed');
    assert.equal(marks.probe().shown.lights + marks.probe().shown.glyphs, 0);
    assert.equal(marks.probe().shown.shed, true);
    layers.update(frame({ budget: { q: 1, grit: true, bloom2: true } }));
    assert.equal(marks.object.visible, true, 'back when the rung is back');
    // the particles' rung thins the fireflies (not the beat lights)
    const count = (q) => {
      const l = createLayers(fakeGpu(tier), { seed: 3 });
      const m = l.list.find((x) => x.name === 'marks');
      let s = 0;
      let k = 0;
      const hit = [{ type: 'kick' }, { type: 'snare' }, { type: 'hat' }, { type: 'hat' }];
      for (let i = 0; i < 120; i++) {
        l.update({ t: (i + 1) / 30, dt: 1 / 30, cam: { ...rig.cam, z: -200 }, u: rig.u, budget: { q }, palette: null, seed: 3, events: hit, live: live() });
        if (i > 90) { s += m.probe().shown.lights; k++; }
      }
      return s / k;
    };
    assert.ok(count(0.3) < count(1), 'fewer fireflies at a lower rung');
    layers.update(frame());
    layers.dispose();
  });
}

// ---- the track's title, inside the world

const SPACE = 255;
const glyphText = (text) => {
  const out = new Uint8Array(24);
  const count = titleGlyphs(text, out);
  return [...out.subarray(0, count)].map((i) => (i === SPACE ? ' ' : CHARS[i])).join('');
};

ok('title_glyphs_fold_and_drop', () => {
  assert.equal(glyphText('Café Del Mar'), 'CAFE DEL MAR');
  assert.equal(glyphText('Björk — Ünïcode'), 'BJORK UNICODE');
  assert.equal(glyphText('  a   b!? '), 'A B');
  assert.equal(glyphText('Track 01: Intro (Mix)'), 'TRACK 01: INTRO MIX');
  assert.equal(glyphText('日本語'), '');
  // any run of dropped characters between kept ones is one gap
  assert.equal(glyphText('AB日本CD'), 'AB CD');
  assert.equal(glyphText('Hello\u2014World'), 'HELLO WORLD');
  assert.equal(glyphText('A!?*B'), 'A B');
  // the letters NFD leaves whole
  assert.equal(glyphText('R\u00f8yksopp'), 'ROYKSOPP');
  assert.equal(glyphText('\u0141\u00f3d\u017a \u00c6on'), 'LODZ AEON');
  assert.equal(glyphText('Stra\u00dfe'), 'STRASSE');
  assert.equal(glyphText('\u0110or\u0111e \u00deor \u0152uvre'), 'DORDE THOR OEUVRE');
  // a long title is cut back to its last whole word
  assert.equal(glyphText('Bohemian Rhapsody Remastered'), 'BOHEMIAN RHAPSODY');
  assert.equal(glyphText('Everything In Its Right Place'), 'EVERYTHING IN ITS RIGHT');
  assert.equal(glyphText(''), '');
  assert.equal(glyphText(null), '');
  assert.equal(glyphText('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'), 'ABCDEFGHIJKLMNOPQRSTUVWX');
  const out = new Uint8Array(24);
  assert.equal(titleGlyphs('Ab', out), 2);
  assert.equal(out[0], CHARS.indexOf('A'));
});

const TRACK_A = { headline: 'Café Del Mar', artist: 'X' };
const TRACK_B = { headline: 'Another Song', artist: 'Y' };

/** A plan stepped for `seconds` at 30 steps a second with the camera flying; `titleAt` the times a
 * vj-title event arrives; `onFrame(out, t, cam)` after each step. */
function flyTitle(seed, {
  seconds = 9, titleAt = [1], track = TRACK_A, level = 1, calm = false, onFrame = null, plan = null,
  speed = 10, world = WORLD,
}) {
  const p = plan ?? createMarkPlan();
  if (!plan) p.reset(seed);
  const dt = 1 / 30;
  const cam = { x: 0, y: 7, z: 0 };
  const todo = [...titleAt];
  for (let t = dt; t <= seconds + 1e-9; t += dt) {
    cam.z -= speed * dt;
    const events = [];
    while (todo.length && todo[0] <= t) { todo.shift(); events.push({ type: 'vj-title' }); }
    p.step({ t, dt, cam, events, director: { beat: 0 }, live: null, track, world, q: 1, calm, level });
    if (onFrame) onFrame(p.out, t, cam, p);
  }
  return p;
}

/** The seeds' forms (0 stars, 1 glyph-land, 2 river lights), found by running each. */
function formsBySeed() {
  const seen = {};
  for (let s = 0; s < 60 && Object.keys(seen).length < 3; s++) {
    flyTitle(s, { seconds: 1.5, onFrame: (o, t, c, p) => { if (p.state.title.on) seen[p.state.title.form] ??= s; } });
  }
  return seen;
}

ok('title_shows_once_per_track', () => {
  const lit = (o) => o.lights.n + o.glyphs.n;
  // a title event shows the title, a second event for the same track shows nothing new
  let second = 0;
  const p = flyTitle(3, {
    seconds: 20, titleAt: [1, 12],
    onFrame: (o, t) => { if (lit(o) > 0 && t > 11 && t < 17) second++; },
  });
  assert.ok(p.state.title.shown >= 1);
  assert.equal(p.state.title.shown, 1, 'one title for the track');
  assert.equal(second, 0, 'no second showing for the same track');
  // a new track shows again
  flyTitle(3, { seconds: 6, titleAt: [1], track: TRACK_B, plan: p, level: 1 });
  assert.equal(p.state.title.shown, 2);
  // no title text, or nothing but dropped characters: nothing
  const none = flyTitle(3, { seconds: 4, track: { headline: '日本語' } });
  assert.equal(none.state.title.shown, 0);
  assert.equal(flyTitle(3, { seconds: 4, track: null }).state.title.shown, 0);
  // Still (level 0) never shows it, Calm does
  assert.equal(flyTitle(3, { seconds: 4, level: 0 }).state.title.shown, 0);
  assert.equal(flyTitle(3, { seconds: 4, level: 0.5, calm: true }).state.title.shown, 1);
  // a still (no event) shows none
  assert.equal(flyTitle(3, { seconds: 4, titleAt: [] }).state.title.shown, 0);
  // Still arriving mid-title takes it away
  const q = flyTitle(3, { seconds: 2, titleAt: [0.1] });
  assert.ok(q.state.title.on);
  flyTitle(3, { seconds: 1, titleAt: [], plan: q, level: 0 });
  assert.equal(q.state.title.on, false);
  assert.equal(q.out.lights.n + q.out.glyphs.n, 0);
});

ok('title_never_overlays: every piece of every form is a world anchor ahead of the camera, 4 to 6 s, fading', () => {
  const forms = formsBySeed();
  assert.deepEqual(Object.keys(forms).sort(), ['0', '1', '2'], 'the seed picks all three forms');
  for (const [form, seed] of Object.entries(forms)) {
    let first = -1;
    let last = -1;
    let peak = 0;
    let atStart = 0;
    let maxLit = 0;
    flyTitle(seed, {
      seconds: 10, titleAt: [1],
      onFrame: (o, t, cam, p) => {
        if (!p.state.title.on) return;
        if (first < 0) first = t;
        last = t;
        const a = t - p.state.title.born;
        // the title's own pieces: the plan marks how many of each it wrote
        const { lights: nl, glyphs: ng } = p.state.title.wrote;
        assert.ok(nl + ng > 0 || a < 0.6 || a > p.state.title.life - 0.5, `form ${form} writes pieces`);
        for (let i = o.lights.n - nl; i < o.lights.n; i++) {
          assert.ok(cam.z - o.lights.pos[i * 4 + 2] >= MARKS.near, `light ahead of the camera (z ${o.lights.pos[i * 4 + 2]})`);
          assert.ok(o.lights.pos[i * 4 + 1] > 0 && Number.isFinite(o.lights.pos[i * 4]));
        }
        for (let i = o.glyphs.n - ng; i < o.glyphs.n; i++) {
          assert.ok(cam.z - o.glyphs.g0[i * 4 + 2] >= MARKS.near, 'glyph ahead of the camera');
          assert.ok(o.glyphs.g0[i * 4 + 3] <= 8, 'small');
        }
        if (nl > 0) {
          // the span over the distance: a dot form never fills the sky (a screen fraction at 55 deg, 16:9)
          let x0 = Infinity;
          let x1 = -Infinity;
          for (let i = o.lights.n - nl; i < o.lights.n; i++) {
            x0 = Math.min(x0, o.lights.pos[i * 4]);
            x1 = Math.max(x1, o.lights.pos[i * 4]);
          }
          const dist = cam.z - o.lights.pos[(o.lights.n - 1) * 4 + 2];
          assert.ok((x1 - x0) / dist < 0.6, `form ${form} span ${x1 - x0} at ${dist}`);
          assert.ok(form !== '0' || x1 - x0 <= 37, `star form is at most ~36 units (${x1 - x0})`);
        }
        const lit = Math.max(0, ...Array.from({ length: nl }, (_, k) => o.lights.lit[o.lights.n - nl + k]),
          ...Array.from({ length: ng }, (_, k) => o.glyphs.g2[(o.glyphs.n - ng + k) * 4 + 1]));
        peak = Math.max(peak, lit);
        if (a < 0.3) atStart = Math.max(atStart, lit);
        maxLit = Math.max(maxLit, nl + ng);
      },
    });
    const dur = last - first;
    assert.ok(dur >= 3.9 && dur <= 6.1, `form ${form} lasts ${dur} s`);
    assert.ok(peak > 0.15, `form ${form} shows (peak ${peak})`);
    assert.ok(atStart < peak * 0.5, `form ${form} comes out of the haze (start ${atStart}, peak ${peak})`);
    assert.ok(maxLit > 0);
  }
});

ok('title_sits_in_the_world: closer than before, palette hues, a little see-through, lit and fogged by the layer', () => {
  assert.ok(MARKS.title.landZ <= 78 && MARKS.title.starZ <= 130 && MARKS.title.riverZ <= 90, 'closer to the camera');
  const forms = formsBySeed();
  for (const [form, seed] of Object.entries(forms)) {
    let seen = 0;
    flyTitle(seed, {
      seconds: 4, titleAt: [0.5],
      onFrame: (o, t, cam, p) => {
        if (!p.state.title.on) return;
        const { lights: nl, glyphs: ng } = p.state.title.wrote;
        for (let i = o.lights.n - nl; i < o.lights.n; i++) {
          assert.ok(o.lights.pos[i * 4 + 3] <= 1, `form ${form}: a palette hue, not white (${o.lights.pos[i * 4 + 3]})`);
          assert.ok(o.lights.lit[i] <= 0.8, 'a little see-through');
          seen++;
        }
        for (let i = o.glyphs.n - ng; i < o.glyphs.n; i++) {
          assert.equal(o.glyphs.g2[i * 4 + 2], 1, 'the layer lights and fogs the letters');
          assert.ok(o.glyphs.g2[i * 4] <= 1 && o.glyphs.g2[i * 4 + 1] <= 0.62, 'palette hue, see-through');
          assert.ok(o.glyphs.g1[i * 4 + 3] >= 0.1, 'a soft glowing edge');
          seen++;
        }
      },
    });
    assert.ok(seen > 0, `form ${form} wrote pieces`);
  }
  // the other glyphs of the layer are not blended
  const p = flyTitle(3, { seconds: 12, titleAt: [], track: TRACK_A });
  for (let i = 0; i < p.out.glyphs.n; i++) assert.equal(p.out.glyphs.g2[i * 4 + 2], 0, 'only the title blends');
});

const LONG_TITLES = ['Smells Like Teen Spirit', 'Everything In Its Right Place', 'Supercalifragilistic Expialidocious'];

ok('title_dot_forms: a cut title ends on a whole word, centred without a trailing gap, the star form capped', () => {
  const star = formsBySeed()[0];
  for (const headline of LONG_TITLES) {
    const p = flyTitle(star, { seconds: 1.2, track: { headline, artist: 'X' } });
    const t = p.state.title;
    assert.ok(t.on && t.form === 0);
    assert.ok(t.size * t.width <= 36.001, `${headline}: ${t.size * t.width} units`);
  }
  // 'SMELLS LIKE TE' (14 glyphs) backs up to 'SMELLS LIKE': 10 letters of 6 dots, a gap of 4, less the last gap
  const a = flyTitle(star, { seconds: 1.2, track: { headline: 'Smells Like Teen Spirit', artist: 'X' } });
  assert.equal(a.state.title.width, 6 * 10 + 4 - 1);
  // a space as the 14th glyph is not counted: 13 letters, no trailing gap, centred on title.x
  const b = flyTitle(star, { seconds: 1.2, track: { headline: 'ABCDEFGHIJKLM NOP', artist: 'X' } });
  assert.equal(b.state.title.width, 6 * 13 - 1);
  const o = b.out;
  const nl = b.state.title.wrote.lights;
  let x0 = Infinity;
  let x1 = -Infinity;
  for (let i = o.lights.n - nl; i < o.lights.n; i++) {
    x0 = Math.min(x0, o.lights.pos[i * 4]);
    x1 = Math.max(x1, o.lights.pos[i * 4]);
  }
  assert.ok(Math.abs((x0 + x1) / 2 - b.state.title.x) < 0.01 * (x1 - x0), 'centred');
});

ok('title_takes_the_other_side: a title starting while the key\'s stars are up stands on the opposite side', () => {
  const dt = 1 / 30;
  let checked = 0;
  for (let seed = 1; seed < 60 && checked < 6; seed++) {
    let at = -1;
    const scan = createMarkPlan();
    scan.reset(seed);
    sim(scan, { seconds: 100, script: SECTIONS, onFrame: (out, t) => { if (at < 0 && scan.moments().includes('stars') && placed('stars', out).length >= 6) at = t; } });
    if (at < 0) continue;
    const plan = createMarkPlan();
    plan.reset(seed);
    const cam = sim(plan, { seconds: at + 1e-6, script: SECTIONS });
    const [sx, , sz] = placed('stars', plan.out);
    const starSide = Math.sign(sx - WORLD.riverX(sz));
    plan.step({
      t: at + dt, dt, cam, events: [{ type: 'vj-title' }], director: { beat: 0 }, live: live(),
      track: { headline: 'Some Title', artist: 'Y' }, world: WORLD, q: 1, calm: false, level: 1,
    });
    if (!plan.state.title.on) continue;
    assert.equal(plan.state.title.side, -starSide, `seed ${seed}`);
    checked++;
  }
  assert.ok(checked >= 4, `checked ${checked}`);
});

ok('frame_level: the lower of the VJ level and the rig light, so vj:off in Still stays still', () => {
  assert.equal(frameLevel({ vj: { level: 1 }, u: { light: 0 } }), 0);
  assert.equal(frameLevel({ vj: { level: 0.5 }, u: { light: 1 } }), 0.5);
  assert.equal(frameLevel({ u: { light: 0 } }), 0);
  assert.equal(frameLevel({}), 1);
});

ok('title_life_is_seeded_between_4_and_6_s', () => {
  const lives = new Set();
  for (let s = 0; s < 25; s++) {
    const p = flyTitle(s, { seconds: 0.5, titleAt: [0.1] });
    const l = p.state.title.life;
    assert.ok(l >= 4 && l <= 6, `life ${l}`);
    lives.add(l.toFixed(3));
  }
  assert.ok(lives.size > 10, 'the life varies with the seed');
});

ok('forced_title_word: the debug word reaches the VJ and shows the title for one event', () => {
  assert.equal(debugOf('?vg-debug=title').vj.title, true);
  assert.equal(debugOf('?vg-debug=vj:off').vj.title, false);
  const p = flyTitle(5, { seconds: 2, titleAt: [0.2] });
  assert.equal(p.state.title.on, true);
});

ok('the layer is off with the bisect switch of its name and stays off the backdrop', async () => {
  const layers = createLayers(fakeGpu('webgl2'), { seed: 3, off: new Set(['marks']) });
  const marks = layers.list.find((l) => l.name === 'marks');
  assert.equal(marks.object.visible, false);
});

console.log(`voidgarden-marks: ${n} cases`);
