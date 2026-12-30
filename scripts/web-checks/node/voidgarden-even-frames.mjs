/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the rule that no live frame works out the whole ground anew (0.46.0): the real layers over a song on the ground,
// with a renderer that draws nothing. What stands on the land asks it for heights (the forest, the city, the beacons' eruptions, the
// liquid's look for a place among the towers), and the number asked in a frame is what the frame's script pays, on any machine: a step
// of the flight, a step of the land's drift, an eruption and the first frames of a new land each ask for `MOST` at most. Run: node voidgarden-even-frames.mjs
import assert from 'node:assert/strict';
import { heardOf, songOf } from './fixtures/vj-songs.mjs';
import { cases, n } from './tally.mjs';

const THEME = '../../../bins/svolderd/web/themes/voidgarden';
const load = (path) => import(`${THEME}/${path}`);
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const { createLayers } = await load('layers.js');
const { createRig } = await load('motion.js');
const { createFeed } = await load('scene-wire.js');
const { palette } = await load('palette.js');

const { okLater: ok } = cases(process.argv[2]);

/** The most heights a live frame may ask of the land. */
const MOST = 5000;

/** `seconds` of a song on the ground of `seed`: for each frame after the first, the heights it asked for and what came with it. */
async function flight(seed, seconds) {
  const renderer = {
    compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800), getClearColor() {}, getClearAlpha: () => 1, setClearColor() {},
    getRenderTarget: () => null, setRenderTarget() {}, render() {},
  };
  const caps = { tier: 'webgpu', compute: true, neighbours: true, timestamps: false, maxParticles: 40000 };
  const gpu = {
    T, S, tier: caps.tier, caps, renderer, render() {}, compileCompute: () => Promise.resolve(),
    compile: (scene, camera, show) => { show?.(true); show?.(false); return Promise.resolve(); },
  };
  const feed = createFeed();
  const D = feed.director.state;
  D.seed = seed;
  const layers = createLayers(gpu, { seed });
  const rig = createRig({ seed });
  const colours = palette(null, { title: `song ${seed}`, artist: 'nobody' });
  layers.build(seed, 'ground');
  let asked = 0;
  let land = null;
  let drift = 0;
  const frames = [];
  for (const step of songOf('edm', { seed, bars: Math.ceil(seconds / 1.8) }).steps(30)) {
    if (step.t > seconds) break;
    if (frames.length % 20 === 0) await new Promise((resolve) => { setImmediate(resolve); });
    const events = feed.director.step(step.dt, heardOf(step));
    rig.step(step.dt, { motion: 'full', features: step.values, cues: {}, director: D, events, vj: feed.vj.V, aspect: 1.6, terrain: layers.ctx.terrain });
    const mirror = layers.ctx.land.mirror;
    if (mirror !== land) {
      const height = mirror.height;
      mirror.height = (...a) => { asked++; return height(...a); };
      land = mirror;
    }
    asked = 0;
    const erupted = layers.ctx.beacons.erupts;
    layers.update({
      t: D.time, dt: step.dt, cam: rig.cam, u: { ...rig.u, light: 1 }, budget: { q: 1, back: 1, wfx: true, drift: 1, vjfx: true, lenses: 3 }, palette: colours,
      seed, events, director: D, section: D.section, cues: {}, vj: feed.vj.V, looping: true,
      live: { running: true, silent: false, features: step.values, raw: step.raw, values: step.values },
    });
    frames.push({ t: step.t, asked, erupted: layers.ctx.beacons.erupts !== erupted, drifted: mirror.morph.n !== drift });
    drift = mirror.morph.n;
  }
  const city = layers.ctx.city === true;
  layers.dispose();
  return { frames, city };
}

/** The frames a new land's first planting is counted over. */
const FIRST = 12;
const most = (list) => list.reduce((a, b) => (b.asked > a.asked ? b : a), { asked: 0 });
let whole = 0;
const flights = [];
for (const seed of [2, 5]) flights.push(await flight(seed, 110));

await ok('the flights have what they are held to: steps of the drift, eruptions, a city, and a first planting that asks for much', () => {
  const all = flights.flatMap((f) => f.frames);
  // (the first planting comes over some frames)
  const planted = flights.map((f) => f.frames.slice(0, FIRST).reduce((sum, frame) => sum + frame.asked, 0));
  whole = Math.min(...planted);
  console.log(`     first plantings ${planted.join(' ')}, drifts ${all.filter((f) => f.drifted).length}, eruptions ${all.filter((f) => f.erupted).length}, cities ${flights.filter((f) => f.city).length}`);
  assert.ok(whole > 1.5 * MOST, `the first planting asks for ${whole}`);
  assert.ok(all.filter((f) => f.drifted).length >= 5 && all.filter((f) => f.erupted).length >= 3 && flights.some((f) => f.city));
});

for (const [name, pick] of [
  ['an eruption', (f) => f.erupted], ['a step of the drift', (f) => f.drifted && !f.erupted], ['a step of the flight', (f) => !f.drifted && !f.erupted],
]) {
  await ok(`${name} asks the land for ${MOST} heights at most in its frame`, () => {
    const worst = most(flights.flatMap((f) => f.frames.slice(1).filter(pick)));
    console.log(`     at most ${worst.asked}, at ${worst.t?.toFixed(2)} s`);
    assert.ok(worst.asked <= MOST, `${worst.asked} at ${worst.t?.toFixed(2)} s`);
  });
}

await ok(`a new land's first frames ask for ${MOST} heights at most each`, () => {
  const worst = most(flights.flatMap((f) => f.frames.slice(0, FIRST)));
  console.log(`     at most ${worst.asked}, at ${worst.t?.toFixed(2)} s`);
  assert.ok(worst.asked <= MOST, `${worst.asked} at ${worst.t?.toFixed(2)} s`);
});

console.log(`${n} cases`);
process.exit(0);
