// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness: no uniform of any Void Garden layer is ever without a value of the type it was made with. three takes a
// uniform's type from its value when a shader is built, so one that holds nothing at that moment stops the build ("Uniform
// "null" not implemented"), on a renderer only: no other harness builds a shader of every layer. Here each uniform a layer
// makes is kept with its maker's line, the real layer list goes through every world, the city, the blobs, the melt and the
// folding ground under the product's own director and rig (a build, its drop, a break, a pause), and each uniform is looked
// at after every step. Run: node voidgarden-uniforms.mjs [case]; `VOIDGARDEN` points at another copy of the theme.
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';

const WEB = process.env.VOIDGARDEN ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${WEB.replace(/\/?$/, '/')}${path}`);
// a layer reads its word as it is made
globalThis.location = { search: '' };
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const { createLayers } = await load('layers.js');
const { createDirector } = await load('director.js');
const { createRig } = await load('motion.js');
const { WORLD_KINDS } = await load('worlds/index.js');

const PALETTE = ['#7fe0ff', '#ff7a4d', '#ffd24d', '#0b1a1f', '#c04dff'];
const BUDGET = {
  grit: true, bloom2: true, q: 1, wfx: true, vjfx: true, water: 1, sky: 1, det: 1, rings: 1, flora: 1, post: 1, hero: 1, scale: 1,
  back: 1, drift: 1, lenses: 0, fxaa: true,
};
const DT = 1 / 10;

/** The line that made a uniform: the first of the theme's own under this file's. */
const maker = () => {
  const lines = new Error().stack.split('\n').slice(3).filter((l) => !l.includes('/vendor/') && !l.includes('voidgarden-uniforms'));
  return (lines[0] ?? '').replace(/^.*voidgarden\//, '').replace(/\)$/, '');
};
const sort = (v) => (v === null || v === undefined ? 'nothing' : typeof v === 'object' ? v.constructor.name : typeof v);
const sound = (v) => (typeof v === 'number' ? !Number.isNaN(v) : !v.isVector4 || ![v.x, v.y, v.z, v.w].some(Number.isNaN));

function stand(tier, made) {
  const uniform = (value, ...rest) => {
    const node = S.uniform(value, ...rest);
    if (node.isUniformNode) made.push({ node, was: sort(node.value), at: maker(), typed: Boolean(node.nodeType) });
    return node;
  };
  return bareGpu(T, { ...S, uniform }, tier, { caps: { compute: tier === 'webgpu' } });
}

/** The loudness of the song at `t`: a groove, a build, its drop, a break. */
const loudAt = (t) => (t < 2 ? 0.35 : t < 5 ? 0.35 + (t - 2) * 0.05 : t < 9 ? 0.8 : 0.08);

async function visit({ kind, seed, word = '', tier = 'webgpu', full = true }) {
  globalThis.location.search = word ? `?vg-debug=${word}` : '';
  const made = [];
  const layers = createLayers(stand(tier, made), { seed });
  layers.build(seed, kind);
  const { ctx } = layers;
  ctx.drawn = true;
  const rig = createRig({ seed });
  const director = createDirector();
  director.state.seed = seed;
  const wrong = new Map();
  const look = (when) => {
    for (const m of made) {
      const now = sort(m.node.value);
      if (now === m.was && sound(m.node.value)) continue;
      // (a type of its own lets a uniform wait for its first value)
      if (m.typed && now === 'nothing' && m.was === 'nothing') continue;
      if (!wrong.has(m.at)) wrong.set(m.at, `${m.at}: ${m.was} became ${now === m.was ? 'not a number' : now} (${when})`);
    }
  };
  look('as it was made');
  for (let i = 0; i < 120; i++) {
    const t = i * DT;
    const pause = t > 11;
    const loud = pause ? 0 : loudAt(t);
    const raw = { bass: i % 5 ? loud * 0.3 : loud, mid: i % 7 ? loud * 0.3 : loud, high: loud * 0.5, peak: i === 50 };
    const values = { loud, flux: 0.2, ...raw };
    const { state } = director;
    const events = director.step(DT, { frame: { bpm: 120 }, raw, values, now: t * 1000, pause }) ?? [];
    const features = { loud, bass: raw.bass, mid: raw.mid, high: raw.high };
    rig.step(DT, { motion: 'full', features, cues: {}, director: state, events, aspect: 16 / 9, terrain: ctx.terrain ?? undefined });
    // (the layers alone are handed the thinner director: a seed and a section, later a groove of one part)
    const told = full ? state : { seed, section: state.section, ...(i < 60 ? {} : { groove: { energy: state.groove.energy } }) };
    layers.update({
      t, dt: DT, cam: rig.cam, u: { ...rig.u, light: 1 }, events, director: told, section: state.section, cues: {}, looping: !pause, seed,
      live: { silent: pause }, budget: BUDGET, palette: PALETTE,
    });
    for (let k = 0; k < 6; k++) await null;
    look(`${t.toFixed(1)} s, ${state.section}${pause ? ', paused' : ''}`);
  }
  layers.dispose?.();
  assert.ok(made.length > 100, `${made.length} uniforms kept`);
  assert.deepEqual([...wrong.values()], [], 'every uniform keeps a value of its type');
  return made.length;
}

const cases = {
  async each_world_on_both_renderers() {
    for (const kind of WORLD_KINDS) {
      for (const tier of ['webgpu', 'webgl2']) console.log('   ', kind, tier, await visit({ kind, seed: 3, tier }));
    }
  },
  async what_shares_the_ground() {
    for (const [word, seed] of [['fold:on', 228], ['city:on', 42], ['blobs:on', 5], ['melt:on', 5]]) {
      console.log('   ', word, await visit({ kind: 'ground', seed, word }));
    }
  },
  // a page that knows the scene but not the music (a still, a looking tool, a check) hands in a thinner director
  async a_director_with_parts_missing() {
    console.log('   ', await visit({ kind: 'ground', seed: 228, word: 'fold:on', full: false }));
  },
};

let failed = 0;
for (const [name, run] of Object.entries(cases)) {
  if (process.argv[2] && !name.includes(process.argv[2])) continue;
  try {
    await run();
    console.log('ok', name);
  } catch (e) {
    failed++;
    console.log('FAIL', name, '-', e.message);
  }
}
process.exit(failed ? 1 : 0);
