// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness: `createLayers`' `wfx` option (the budget's word, scene-wire.js hands it to `makeLayers`) reaches the
// atmosphere's record before any update, and a phone's first frame makes no glass on the monolith (none made, so none
// freed when the first frame sheds it). Run: node voidgarden-layers-wfx.mjs; `VG_THEME` points at another copy of the theme.
import assert from 'node:assert/strict';

const WEB = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${WEB}${path}`);
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const host = await load('layers/centre-host.js');
const { createLayers } = await load('layers.js');
const { createRig } = await load('motion.js');
const { createDirector } = await load('director.js');

let failed = 0;
const ok = (name, fn) => {
  try { fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, '-', e.message); }
};

function fakeGpu(tier) {
  const caps = { tier, compute: true, neighbours: false, timestamps: false, maxParticles: 40000 };
  return { T, S, tier, caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {} };
}

const REAL = { ...host.FACTORIES };
const made = [];
host.FACTORIES.monolith = (ctx) => { const k = REAL.monolith(ctx); made.push(k); return k; };

ok('createLayers_wfx_false_reaches_the_atmosphere_record_before_any_update', () => {
  const layers = createLayers(fakeGpu('webgl2'), { seed: 5, wfx: false });
  assert.equal(layers.ctx.budgetWfx, false);
  assert.equal(layers.ctx.atmo.wfx, false);
  const on = createLayers(fakeGpu('webgl2'), { seed: 5 });
  assert.equal(on.ctx.atmo.wfx, true, 'the default is the full word');
});

ok('a_phone_first_frame_makes_no_glass_on_the_monolith', () => {
  const disposed = [];
  const was = T.Material.prototype.dispose;
  T.Material.prototype.dispose = function dispose() { disposed.push(this); return was.call(this); };
  try {
    const layers = createLayers(fakeGpu('webgl2'), { seed: 5, centre: 'monolith', wfx: false });
    const rig = createRig({ seed: 5 });
    const director = createDirector();
    director.state.seed = 5;
    rig.step(0, { motion: 'full', features: {}, cues: {}, director: director.state, events: [], aspect: 1.6, terrain: layers.ctx.terrain ?? undefined });
    layers.update({ t: 0, dt: 0, cam: rig.cam, u: { ...rig.u }, budget: { q: 1, wfx: false }, palette: null, seed: 5, director: director.state, events: [] });
    const m = made.at(-1).probe();
    assert.equal(m.wears, 'opaque');
    const glassFreed = disposed.filter((mat) => mat.transparent && mat.depthWrite === false).length;
    assert.equal(glassFreed, 0, `no glass made and shed on the first frame (${glassFreed} freed)`);
  } finally {
    T.Material.prototype.dispose = was;
  }
});

console.log(failed ? `FAILED ${failed}` : 'all ok');
process.exit(failed ? 1 : 0);
