/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness: the layers' hit gate is one level. The scene wire hands every layer `u.light` (the level of
// `levelOf(motion)`) and `u.calm`; the post's kick and accents, the beacons' surge, the river's peak
// pulse and the hero's pulse read `calm`. A system that asks for reduced motion changes neither: a visualizer moves, and
// the menu's Motion is where a person says how much. Run: node voidgarden-motion-gate.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { page as domPage } from './dom.mjs';
import { wireScene } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { createAccents } from '../../../bins/svolderd/web/themes/voidgarden/layers/post.js';
import { createCadence } from '../../../bins/svolderd/web/themes/voidgarden/vj/cadence.js';
import { createSurge } from '../../../bins/svolderd/web/themes/voidgarden/tsl/post.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

const doc = JSON.parse(readFileSync(new URL('./fixtures/voidgarden-pages.json', import.meta.url)));

/** The frames the layers get from a wire whose motion preference is `motion` on a page that does (or does
 * not) ask for reduced motion. */
async function framesOf(motion, reduced) {
  const p = domPage('<div id="voidgarden"><canvas id="vg-scene"></canvas></div>');
  p.window.matchMedia = (q) => ({ matches: reduced && q.includes('reduced-motion') });
  p.window.WebGL2RenderingContext = function WebGL2RenderingContext() {};
  const control = new p.window.AbortController();
  let loop = null;
  const core = {
    prefs: { get: (k, d) => (k === 'motion' ? motion : d), set() {} },
    model: { page: () => doc.pages.base },
    computer: { side: () => 'device' },
    lifecycle: {
      canvasLoop: (o) => { loop = o; return { start() {}, stop() {}, running: false, reduced }; },
      watchVisible: () => ({ stop() {} }),
    },
    analysis: { open: () => ({ close() {} }) },
  };
  const vg = {
    page: p.document.getElementById('voidgarden'), core, signal: control.signal, prefs: core.prefs, steps: new EventTarget(),
  };
  const updates = [];
  const layers = {
    seed: 0, ctx: { audio: { set() {} } }, update: (f) => updates.push({ light: f.u.light, calm: f.u.calm }), draw() {}, build() {}, readStats: async () => ({}), dispose() {},
  };
  const gpu = { tier: 'webgl2', caps: { tier: 'webgl2' }, size() {}, target: () => ({}), dispose() {} };
  wireScene(vg, { createGpu: async () => gpu, makeLayers: () => layers });
  await new Promise((resolve) => setTimeout(resolve, 0));
  loop.pace();
  for (let i = 1; i <= 8; i++) loop.draw(0.1, i);
  control.abort();
  return updates.at(-1);
}

const cases = [
  ['full', false, 1, 0], ['calm', false, 0.5, 1], ['still', false, 0, 1], ['full', true, 1, 0], ['calm', true, 0.5, 1], ['still', true, 0, 1], [null, true, 1, 0],
];
for (const [motion, reduced, light, calm] of cases) {
  const f = await framesOf(motion, reduced);
  ok(`motion ${motion ?? 'not chosen'}${reduced ? ' while the system asks for reduced motion' : ''}: light ${light}, calm ${calm}`, () => {
    assert.equal(f.light, light, 'light');
    assert.equal(f.calm, calm, 'calm: the same level as the light');
  });
}

// the parts that read `calm` stop their hits on it: a peak that flashes, a snare in an open glitch window
ok('a peak under the reduced gate kicks no split, fires no accent and surges no beacon', () => {
  const accents = createAccents({ cadence: createCadence() });
  accents.onEvents([{ type: 'peak', flash: true }, { type: 'section', section: 'drop' }], { section: 'drop', t: 1, calm: true });
  assert.equal(accents.state.ca, 0, 'no chromatic kick');
  assert.equal(accents.state.fires, 0, 'no accent');
  const surge = createSurge();
  assert.equal(surge.step(0.1, [{ type: 'peak', flash: true }], true), 0, 'no surge');
});

console.log(`voidgarden-motion-gate: ${n} ok`);
