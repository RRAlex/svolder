/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the wheel of drops of Void Garden (themes/voidgarden/layers/drops-plan.js and drops-colours.js):
// each voice's strike lights its own place on its own ring, it is drawn in at the end of a build and wide within a
// beat of the drop, a drop that brings it has it there at once, Calm has no flash, leap or spray, its sizes fit the
// narrower side of the picture, no value is ever out of range whatever the steps of time, and its six colours are told
// apart in every palette. And the layer itself among the real ones, on a card that draws nothing: it is there while it is called for. No GPU, no clock. Run: node voidgarden-wheel.mjs [part of a case's name].
import assert from 'node:assert/strict';
import { MOST, RINGS, WHEEL, createWheel, fitOf } from '../../../bins/svolderd/web/themes/voidgarden/layers/drops-plan.js';
import { PEARL, sixOf } from '../../../bins/svolderd/web/themes/voidgarden/layers/drops-colours.js';
import { PALETTES, oklchOf, hueGap } from '../../../bins/svolderd/web/themes/voidgarden/palette.js';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);
const VOICE = ['kick', 'snare', 'hat', 'bass'];
const FIRST = RINGS.map((_, r) => RINGS.slice(0, r).reduce((sum, x) => sum + x.n, 0));
const ringOf = (v) => RINGS.findIndex((x) => x.voice === v);
const LISTS = ['a', 'phi', 'near', 'size', 'back', 'side', 'lit', 'hot', 'seen', 'wax', 'own'];

const songAt = (more = {}) => ({
  pos: 100, bps: 2, slip: 0, songs: 1, part: 'groove', build: 0, breath: 0, rest: 0, ...more,
  drop: { on: false, no: 0, age: 99, ...more.drop },
});
const quietVoices = () => VOICE.map(() => ({
  n: 0, x: new Float32Array(6), ago: new Float32Array(6).fill(99), amp: new Float32Array(6),
}));
const loopOf = () => ({ voices: quietVoices(), struck: [], said: { fours: 0 } });
const strikes = (p, v, x, ago = 0, amp = 1) => {
  const o = p.voices[v];
  o.n = 1;
  o.x[0] = x;
  o.ago[0] = ago;
  o.amp[0] = amp;
};
const how = (more = {}) => ({ dt: 1 / 60, on: true, least: 0.3, loud: 0.6, motion: 1, ...more });

/** Runs the wheel on a song that goes on, `secs` seconds at 60 frames, and returns it. */
function run(wheel, song, p, secs, more = {}, each = null) {
  for (let i = 0; i < Math.round(secs * 60); i++) {
    song.pos += song.bps / 60;
    song.drop.age += 1 / 60;
    each?.(i / 60);
    wheel.step(song, p, how(more));
  }
  return wheel;
}
const outer = (w) => w.rings[RINGS.length - 1].a;
const sane = (w, why) => {
  for (const k of LISTS) {
    for (let i = 0; i < MOST; i++) assert.ok(Number.isFinite(w.out[k][i]), `${why}: ${k}[${i}] ${w.out[k][i]}`);
  }
  for (let i = 0; i < MOST; i++) {
    assert.ok(w.out.size[i] >= 0 && w.out.size[i] < 0.6, `${why}: size ${w.out.size[i]}`);
    assert.ok(w.out.size[i] === 0 || (w.out.a[i] > -0.3 && w.out.a[i] < 4), `${why}: far out ${w.out.a[i]}`);
    assert.ok(w.out.lit[i] >= 0 && w.out.lit[i] < 5, `${why}: light ${w.out.lit[i]}`);
    assert.ok(w.out.seen[i] >= 0 && w.out.seen[i] <= 1, `${why}: seen ${w.out.seen[i]}`);
    assert.ok(w.out.tone[i] < 6, `${why}: tone ${w.out.tone[i]}`);
  }
  assert.ok(w.up >= 0 && w.up <= 1 && w.open > -0.3 && w.open < 2, `${why}: up ${w.up} open ${w.open}`);
  for (const l of w.lamps) assert.ok(Number.isFinite(l.k) && l.k >= 0 && l.k < 3, `${why}: lamp ${l.k}`);
};

ok('each_voice_lights_its_own_place_on_its_own_ring', () => {
  for (let v = 0; v < 4; v++) {
    const r = ringOf(v);
    const { n: many, steps } = RINGS[r];
    const w = createWheel();
    const p = loopOf();
    const song = songAt();
    run(w, song, p, 3);
    const at = 3 / steps;
    strikes(p, v, at + 1e-3);
    w.step(song, p, how());
    const k = v === 2 ? 3 : (3 * many) / steps;
    for (let other = 0; other < 4; other++) {
      const o = ringOf(other);
      for (let j = 0; j < RINGS[o].n; j++) {
        const hot = w.out.hot[FIRST[o] + j];
        const mine = other === v && j % (v === 2 ? steps : many) === k;
        if (mine) assert.ok(hot > 0.9, `${VOICE[v]}: its own drop ${j} burns (${hot})`);
        else assert.ok(hot < 0.5, `${VOICE[v]}: drop ${j} of the ${VOICE[other]} ring does not burn (${hot})`);
      }
    }
  }
});

ok('the_small_ones_between_the_rings_have_light_from_the_songs_steps', () => {
  const w = createWheel();
  const p = loopOf();
  const song = songAt();
  run(w, song, p, 3);
  const light = (r) => {
    const all = [];
    for (let k = 0; k < RINGS[r].n; k++) all.push(w.out.lit[FIRST[r] + k]);
    return all;
  };
  const before = Math.max(...light(2));
  strikes(p, 2, 1e-3, 3);
  run(w, song, p, 0.1);
  const now = light(2);
  assert.ok(Math.max(...now) > before + 0.1, `those by a struck step are lit: ${Math.max(...now)} from ${before}`);
  assert.ok(Math.min(...now) < Math.max(...now) - 0.1, 'and not all alike');
});

ok('one_that_comes_in_a_build_comes_drawn_in_and_never_opens_before_the_drop', () => {
  const w = createWheel();
  const p = loopOf();
  const song = songAt({ part: 'build', build: 0.4 });
  let most = 0;
  run(w, song, p, 8, { loud: 0.9 }, (t) => {
    song.build = Math.min(0.4 + t / 12, 1);
    most = Math.max(most, w.open);
  });
  assert.ok(most <= WHEEL.drawn * 1.15, `it was never wide before the drop: ${most}`);
  assert.ok(w.open < 0.2, `and is drawn in at the end of the build: ${w.open}`);
});

ok('it_closes_in_the_breath_and_is_wide_within_a_beat_of_the_drop_and_stays_so', () => {
  const w = createWheel();
  const p = loopOf();
  const song = songAt({ part: 'build', build: 0.9 });
  run(w, song, p, 4);
  Object.assign(song, { breath: 1 });
  run(w, song, p, 0.5);
  const closed = outer(w);
  assert.ok(w.open < 0.15, `closed in the breath: ${w.open}`);
  Object.assign(song, { breath: 0, part: 'drop', build: 0, drop: { on: true, no: 1, age: 0 } });
  run(w, song, p, 0.5);
  assert.ok(w.up === 1 && outer(w) > Math.max(0.9, closed + 0.35), `wide a beat after: ${outer(w)} from ${closed}`);
  run(w, song, p, 4);
  assert.ok(outer(w) > 0.95, `and it stays wide: ${outer(w)}`);
});

ok('a_drop_that_brings_it_has_it_there_at_once_out_of_nothing', () => {
  const w = createWheel();
  const p = loopOf();
  const song = songAt({ part: 'drop', drop: { on: true, no: 3, age: 0 } });
  w.step(song, p, how());
  assert.equal(w.up, 1, 'all of it, not over two and a half beats');
  assert.ok(outer(w) < 0.4, `out of nothing: ${outer(w)}`);
  run(w, song, p, 0.5);
  assert.ok(outer(w) > 0.8, `wide within a beat: ${outer(w)}`);
});

ok('one_called_well_after_a_drop_comes_as_in_a_groove', () => {
  const w = createWheel();
  const p = loopOf();
  const song = songAt({ part: 'drop', drop: { on: true, no: 3, age: 20 } });
  run(w, song, p, 0.25);
  assert.ok(w.up > 0 && w.up < 0.5, `it comes in its own time: ${w.up}`);
});

ok('in_calm_nothing_flashes_leaps_or_is_thrown_out', () => {
  const w = createWheel();
  const p = loopOf();
  const song = songAt();
  run(w, song, p, 3, { motion: 0.55 });
  strikes(p, 0, 0);
  strikes(p, 1, 0.5);
  p.struck = [{ type: 'kick', amp: 1 }, { type: 'snare', amp: 1 }];
  run(w, song, p, 0.05, { motion: 0.55 });
  p.struck = [];
  Object.assign(song, { part: 'drop', drop: { on: true, no: 1, age: 0 } });
  run(w, song, p, 0.05, { motion: 0.55 });
  for (let i = 0; i < MOST; i++) assert.ok(w.out.hot[i] === 0, `no flash (${i}: ${w.out.hot[i]})`);
  const flights = FIRST[RINGS.length - 1] + RINGS[RINGS.length - 1].n;
  for (let i = flights; i < MOST; i++) assert.equal(w.out.size[i], 0, 'nothing flies');
  const fresh = createWheel();
  fresh.step(songAt({ drop: { on: true, no: 2, age: 0 } }), loopOf(), how({ motion: 0.55 }));
  assert.ok(fresh.up < 0.1, 'and no drop has it burst out at once');
});

ok('it_goes_without_a_jump_when_it_is_called_away', () => {
  const w = createWheel();
  const p = loopOf();
  const song = songAt();
  run(w, song, p, 3);
  let last = w.up;
  let size = 0;
  run(w, song, p, 2, { on: false }, () => {
    assert.ok(last - w.up < 0.05, `no jump: ${last} to ${w.up}`);
    last = w.up;
    size = w.out.size[FIRST[1]];
  });
  assert.equal(w.up, 0);
  assert.ok(size < 0.02, 'shrunk away');
});

ok('no_number_is_out_of_range_whatever_the_steps_of_time', () => {
  const steps = [1 / 240, 1 / 60, 1 / 20, 0.3, 2];
  for (const dt of steps) {
    const w = createWheel();
    const p = loopOf();
    const song = songAt({ pos: 10 });
    for (let i = 0; i < 400; i++) {
      song.pos += song.bps * dt;
      if (i % 7 === 0) strikes(p, i % 4, (i % 16) / 16, 0, 1);
      p.struck = i % 7 === 0 ? [{ type: VOICE[i % 4], amp: 1 }] : [];
      if (i === 100) Object.assign(song, { part: 'build', build: 0.7 });
      if (i === 150) Object.assign(song, { part: 'drop', build: 0, drop: { on: true, no: 1, age: 0 } });
      if (i === 200) song.pos += 500; // (a seek)
      if (i === 230) song.pos -= 300; // (time that runs back)
      if (i === 260) song.bps = 4;
      if (i === 300) Object.assign(song, { songs: 2, pos: 0 });
      if (i === 320) Object.assign(song, { slip: 16 });
      if (i === 321) Object.assign(song, { slip: 0 });
      w.step(song, p, how({ dt: Math.min(dt, 0.1), on: i < 380 }));
      sane(w, `dt ${dt}, step ${i}`);
    }
  }
});

ok('a_loop_of_no_voices_and_a_held_song_leave_it_at_rest', () => {
  const w = createWheel();
  const p = loopOf();
  const song = songAt();
  run(w, song, p, 3);
  sane(w, 'no voices');
  const up = w.up;
  for (let i = 0; i < 300; i++) w.step(song, p, how());
  sane(w, 'held');
  assert.equal(w.up, up);
});

ok('its_half_heights_are_told_of_the_narrower_side', () => {
  assert.equal(fitOf(16 / 9), 1);
  assert.equal(fitOf(21 / 9), 1);
  assert.equal(fitOf(844 / 390), 1);
  assert.equal(fitOf(390 / 844), 390 / 844);
  const widest = WHEEL.wide[1] * 1.2;
  for (const [x, y] of [[390, 844], [844, 390], [1280, 720], [2560, 1440], [2520, 1080]]) {
    const w = createWheel();
    run(w, songAt({ part: 'drop', drop: { on: true, no: 1, age: 0 } }), loopOf(), 3, { least: 0.48 });
    const px = outer(w) * fitOf(x / y) * (y / 2);
    assert.ok(px <= widest * (Math.min(x, y) / 2), `${x}x${y}: ${px} px from the middle`);
  }
});

ok('six_colours_from_every_palette_each_told_from_its_neighbour', () => {
  const out = Array.from({ length: 6 }, () => new Float32Array(3));
  const mates = new Uint8Array(6);
  const toHex = (c) => `#${[...c].map((v) => {
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(Math.max(s, 0), 1) * 255).toString(16).padStart(2, '0');
  }).join('')}`;
  for (const set of PALETTES) {
    sixOf(set, out, mates);
    const six = out.map((c) => oklchOf(toHex(c)));
    for (let k = 0; k < 6; k++) {
      for (const v of out[k]) assert.ok(v >= 0 && v <= 1.001, `${set}: ${v}`);
      const [L, C, h] = six[k];
      const [L2, C2, h2] = six[(k + 1) % 6];
      const apart = Math.abs(L - L2) > 0.08 || Math.abs(C - C2) > 0.06 || hueGap(h, h2) >= 20;
      assert.ok(apart, `${set}: ${k} and its neighbour are alike (${six[k]} and ${six[(k + 1) % 6]})`);
    }
    assert.ok(six[PEARL][0] > 0.78, `${set}: the pearl is light`);
    assert.ok(mates.every((m) => m < 6));
  }
});

ok('what is under way goes with the count where another one begins', () => {
  const FLOWN = FIRST[RINGS.length - 1] + RINGS[RINGS.length - 1].n; // (what flies and what is sown lies after the rings)
  const p = loopOf();
  const song = songAt();
  const w = createWheel();
  run(w, song, p, 2);
  Object.assign(song, { part: 'drop', drop: { on: true, no: 1, age: 0 } });
  run(w, song, p, 0.4, {}, (t) => {
    p.struck = Math.round(t * 60) % 10 === 0 ? [{ type: 'kick', amp: 1 }, { type: 'snare', amp: 1 }] : [];
    if (p.struck.length) { strikes(p, 0, 0); strikes(p, 1, 0.5); }
  });
  p.struck = [];
  const flying = () => { let many = 0; for (let i = FLOWN; i < MOST; i++) many += w.out.size[i] > 0; return many; };
  run(w, song, p, 1 / 60);
  const was = flying();
  assert.ok(was > 3, `${was} under way`);
  Object.assign(song, { slip: 400 });
  song.pos += 400;
  w.step(song, p, how());
  assert.ok(flying() >= was - 1, `${flying()} of ${was} are still under way`);
});

ok('where the count slips on, and as a stutter or slowed time ends, it does not leap', () => {
  for (const jump of [2, 16, 400]) {
    const w = createWheel();
    const p = loopOf();
    const song = songAt();
    run(w, song, p, 0.2);
    const was = w.up;
    song.pos += jump;
    w.step(song, p, how());
    assert.ok(w.up - was <= 0.11, `${jump} beats on: from ${was.toFixed(2)} to ${w.up.toFixed(2)} in one picture`);
  }
});

// ------------------------------------------------------------------ the layer, among the real ones, stepped as the page steps them
globalThis.location ??= { search: '' };
const VG = '../../../bins/svolderd/web/themes/voidgarden/';
const T = await import(`${VG}vendor/three.webgpu.js`);
const S = await import(`${VG}vendor/three.tsl.js`);
const { createLayers } = await import(`${VG}layers.js`);
const { createRig } = await import(`${VG}motion.js`);
const { createDirector } = await import(`${VG}director.js`);

/** The theme's layers on a card that draws nothing. `self.want`: whether the wheel is called for; `self.frames(n, u)` steps `n` pictures. */
function layered({ aspect = 16 / 9 } = {}) {
  const gpu = bareGpu(T, S, 'webgpu', { caps: { neighbours: true, maxParticles: 160000 } });
  const layers = createLayers(gpu, { seed: 3 });
  const rig = createRig({ seed: 3 });
  const director = createDirector();
  const self = { layers, ctx: layers.ctx, drops: layers.list.find((l) => l.name === 'drops'), want: true, t: 0, last: null };
  // (the page's own rule is the song's: this one says what the case says, and only when it is stepped)
  self.ctx.calls = { ball: false, wheel: false, step() { this.wheel = self.want; }, none() { this.wheel = false; } };
  self.frames = (many, u = {}) => {
    for (let i = 0; i < many; i++) {
      const dt = 1 / 30;
      self.t += dt;
      // (a song of two beats a second, so that the page's score goes on)
      const heard = { ...director.state, time: self.t, bpm: 120, beat: self.t * 2, beatIn: 0.5 - (self.t % 0.5), section: 'groove' };
      rig.step(dt, { motion: 'full', features: {}, cues: {}, director: heard, events: [], aspect, terrain: self.ctx.terrain ?? undefined });
      self.last = { t: self.t, dt, cam: rig.cam, u: { ...rig.u, ...u }, budget: { q: 1 }, palette: null, seed: 3, director: heard, events: [] };
      layers.update(self.last);
    }
  };
  return self;
}
const finite = (object) => {
  let bad = 0;
  object.traverse((o) => {
    for (const a of Object.values(o.geometry?.attributes ?? {})) for (const v of (a.data ?? a).array) bad += !Number.isFinite(v);
  });
  return bad;
};

ok('among the real layers it is there while it is called for, drawn, and the others are told how far; then it is gone', () => {
  const s = layered();
  s.frames(150);
  const there = s.drops.probe();
  assert.equal(there.up, 1, 'it is called and does not come');
  assert.ok(there.n > 0, 'it is there and none of its drops is drawn');
  assert.equal(s.ctx.wheel, 1, 'the other players are not told');
  s.want = false;
  s.frames(150);
  assert.equal(s.drops.probe().up, 0);
  assert.equal(s.ctx.wheel, 0);
});

ok('after Motion was at Still, one that nobody calls is not there', () => {
  const s = layered();
  s.frames(150);
  s.frames(1, { light: 0 });
  assert.equal(s.ctx.wheel, 0);
  s.want = false;
  s.frames(1);
  assert.equal(s.drops.probe().up, 0, `it stands there at ${s.ctx.wheel}`);
});

ok('while the sphere\'s middle is out of the picture the wheel does not shrink', () => {
  const s = layered();
  s.frames(150);
  const at = s.ctx.hero.at;
  s.ctx.hero = { ...s.ctx.hero, at: { ...at, size: 0 } };
  for (let i = 0; i < 60; i++) {
    s.drops.update(s.last);
    assert.equal(s.drops.probe().up, 1, `picture ${i}`);
  }
});

ok('the eye in the very middle of it leaves no number that is none', () => {
  const s = layered();
  s.want = false;
  s.frames(5);
  s.want = true;
  s.frames(1);
  s.drops.hide();
  const { x, y, z } = s.ctx.camera.position;
  s.ctx.hero = { ...s.ctx.hero, at: { x, y, z, size: 1 } };
  s.drops.update(s.last);
  s.frames(60);
  const { far, least, hang } = s.drops.probe();
  assert.ok([far, least, ...hang].every(Number.isFinite), `${far}, ${least}, ${hang}`);
  assert.equal(finite(s.drops.object), 0);
});

console.log(`${n} ok`);
