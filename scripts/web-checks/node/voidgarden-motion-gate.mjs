/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness: the layers' hit gate is one level. The scene wire hands every layer `u.light` (the level of
// `levelOf(motion)`) and `u.calm`; the post's kick and accents, the beacons' surge, the river's peak
// pulse and the hero's pulse read `calm`. A system that asks for reduced motion changes neither: a visualizer moves, and
// the menu's Motion is where a person says how much. Run: node voidgarden-motion-gate.mjs
import assert from 'node:assert/strict';
import { PAGES, fakes, rig } from './fixtures/wired-scene.mjs';
import { createAccents } from '../../../bins/svolderd/web/themes/voidgarden/layers/post.js';
import { createCadence } from '../../../bins/svolderd/web/themes/voidgarden/vj/cadence.js';
import { createSurge } from '../../../bins/svolderd/web/themes/voidgarden/tsl/post.js';
import { cases as casesOf, n } from './tally.mjs';

const { ok } = casesOf(process.argv[2]);

/** The frames the layers get from a wire whose motion preference is `motion` on a page that does (or does
 * not) ask for reduced motion. */
async function framesOf(motion, reduced) {
  const { log, seams } = fakes();
  const r = rig(() => PAGES.base, { prefs: { motion }, reduced });
  r.wire(seams);
  await new Promise((resolve) => setTimeout(resolve, 0));
  r.seen.loop.pace();
  for (let i = 1; i <= 8; i++) r.draw(0.1, i);
  r.control.abort();
  return log.updates.at(-1).u;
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
