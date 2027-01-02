// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for Void Garden's contrast (themes/voidgarden/tsl/contrast.js, debug.js's `contrast:` word): the small
// maps have the picture's shape and at least one point a side, and the word holds the step off, in every colour or in
// one. What the step does to a picture is voidgarden_contrast.py's. Run: node voidgarden-contrast.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { cases, n } from './tally.mjs';

const THEME = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url);
const { createContrast, mapSizes } = await import(new URL('tsl/contrast.js', THEME));
const { debugOf } = await import(new URL('debug.js', THEME));

const { ok } = cases(process.argv[2]);

ok('the_maps_have_the_pictures_shape', () => {
  assert.deepEqual(mapSizes(1280, 800), { small: [240, 150], near: [120, 75], wide: [30, 19] });
  assert.deepEqual(mapSizes(390, 844), { small: [111, 240], near: [55, 120], wide: [14, 30] });
  for (const [w, h] of [[1, 1], [0, 0], [4000, 2]]) {
    for (const m of Object.values(mapSizes(w, h))) assert.ok(m[0] >= 1 && m[1] >= 1);
  }
});

ok('the_word_holds_it', () => {
  for (const word of ['off', 'all', 'one']) {
    const asked = debugOf(`?vg-debug=contrast:${word}`);
    assert.equal(asked.contrast, word);
    assert.deepEqual(asked.unknown, []);
  }
  assert.equal(debugOf('?vg-debug=contrast:more').contrast, null);
  assert.deepEqual(debugOf('?vg-debug=contrast:more').unknown, ['contrast:more']);
});

ok('dispose_frees_every_target_and_material', () => {
  const made = [];
  class Made {
    constructor() { this.freed = 0; made.push(this); }
    dispose() { this.freed++; }
  }
  // (nodes are only put together here, never drawn: one thing that answers everything does for all of them)
  const node = new Proxy(() => {}, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : node),
    set: () => true,
    apply: () => node,
  });
  const T = { RenderTarget: class extends Made {}, NodeMaterial: class extends Made {}, QuadMesh: class {}, Vector2: class {}, HalfFloatType: 0 };
  const contrast = createContrast({
    T, S: node, renderer: {}, picture: node, depth: node, camera: { near: 1, far: 2 }, colours: [node, node, node],
  });
  const targets = made.filter((m) => m instanceof T.RenderTarget).length;
  assert.equal(targets, 7);
  assert.equal(made.length, 14, 'a material to each target');
  contrast.dispose();
  assert.deepEqual(made.map((m) => m.freed), made.map(() => 1));
});

console.log(`voidgarden-contrast: ${n} cases ok`);
