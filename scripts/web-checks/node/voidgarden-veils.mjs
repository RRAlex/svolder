// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the Void Garden veils beyond the grain (tsl/veil.js bodies `leaks`, `scanlines`, `dirt`, `corners`;
// the layer is layers/veil.js and is covered case by case in voidgarden-effects.mjs): every veil has a body that builds
// into a blended pass of its own over the real three/TSL, the layer makes each one, warms it once at no strength and
// shows it whole in a still the same twice (a still has no VJ), the pick reaches all five names at the share of one
// section in three, the bodies draw nothing live (no clock, no random), and nothing of them is in the shared post files.
// Run: node voidgarden-veils.mjs [part of a case's name]; `VG_THEME` points at another copy of the theme (the
// base, to see a case red).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const T = await import(new URL('vendor/three.webgpu.js', THEME));
const S = await import(new URL('vendor/three.tsl.js', THEME));
const { veilLayer } = await load('layers/veil.js');
const { createVeilMaterial, BODIES, SHADERS } = await load('tsl/veil.js');
const { VEILS, pickVeil } = await load('layers/veil-kinds.js');

const { okLater: ok } = cases(process.argv[2]);

const NEW = ['leaks', 'scanlines', 'dirt', 'corners'];
const fullU = () => ({
  time: S.uniform(0),
  calm: S.uniform(0),
  colA: S.uniform(new T.Color('#7fe0ff')),
  colB: S.uniform(new T.Color('#ff7a4d')),
});
const bloomTexture = new T.Texture();
/** The visit's own set of a thing (tsl/lib.js `own`). */
const set = { main: S.uniform(new T.Color('#ff9a4d')), second: S.uniform(new T.Color('#ff5a6a')) };
const lib = { own: () => set };

/** A layer over the real namespaces with a fake renderer; each quad draw is logged at the strength it was drawn. */
function rig(name) {
  const log = [];
  const renderer = {
    autoClear: true,
    toneMapping: 0,
    outputColorSpace: 'srgb',
    getDrawingBufferSize: (v) => v.set(1280, 800),
    render() {},
  };
  const ctx = { T, S, gpu: { renderer }, u: fullU(), lib, chainTextures: { bloom: bloomTexture }, render() {} };
  const layer = veilLayer(ctx, { asked: name });
  const quadRender = T.QuadMesh.prototype.render;
  T.QuadMesh.prototype.render = function render() { log.push(layer.state.drawAmount); };
  return { layer, log, done() { T.QuadMesh.prototype.render = quadRender; } };
}

await ok('every_veil_has_a_body_in_the_table_and_the_pass_is_a_blended_quad_with_no_depth', async () => {
  assert.deepEqual([...BODIES], [...VEILS], 'a body for every name of the pick, in its order');
  for (const name of NEW) {
    assert.equal(typeof SHADERS[name], 'function', name);
    const { material, uniforms } = createVeilMaterial({ T, S, u: fullU(), lib, bloom: bloomTexture }, name);
    assert.ok(material.transparent && !material.depthTest && !material.depthWrite, `${name}: blended, no depth`);
    assert.ok(material.fragmentNode, `${name}: a fragment node`);
    assert.equal(uniforms.amount.value, 0, `${name}: starts at no strength`);
    const bare = createVeilMaterial({ T, S, u: fullU(), lib }, name);
    assert.ok(bare.material.fragmentNode, `${name}: builds with no bloom (dirt reads black)`);
  }
});

await ok('a_forced_veil_is_made_once_warmed_once_at_no_strength_and_shown_whole_in_a_still', async () => {
  for (const name of NEW) {
    const r = rig(name);
    r.layer.build(5, true);
    r.layer.update({ dt: 0, director: { sections: 0 }, events: [] });
    assert.equal(r.layer.state.name, name, `${name}: on show at once in a still`);
    assert.equal(r.layer.state.next, null, `${name}: a still makes nothing ahead`);
    r.layer.over();
    r.layer.over();
    assert.equal(r.layer.state.made, 1, `${name}: one pass`);
    assert.equal(r.layer.state.warmed, 1, `${name}: warmed once`);
    assert.deepEqual(r.log, [0, 1, 1], `${name}: at no strength first, then whole`);
    r.layer.dispose();
    r.done();
  }
});

await ok('a_still_with_each_veil_is_the_same_twice_with_a_snare_in_its_frames', async () => {
  const digest = (name, events) => {
    const r = rig(name);
    r.layer.build(11, true);
    r.layer.update({ dt: 0, director: { sections: 0 }, events });
    r.layer.over();
    const out = JSON.stringify([r.log, r.layer.state]);
    r.done();
    return out;
  };
  for (const name of NEW) {
    const a = digest(name, []);
    assert.equal(a, digest(name, [{ type: 'snare', amp: 1 }]), name);
    assert.equal(a, digest(name, []), name);
  }
});

await ok('the_pick_reaches_every_name_and_keeps_one_section_in_three', async () => {
  const seen = new Map();
  let shown = 0;
  let total = 0;
  for (let seed = 1; seed < 400; seed += 0.7) {
    for (let k = 0; k < 12; k++) {
      total++;
      const v = pickVeil(seed, k);
      if (v) { shown++; seen.set(v, (seen.get(v) ?? 0) + 1); }
    }
  }
  assert.deepEqual([...seen.keys()].sort(), [...VEILS].sort(), 'all five are picked');
  for (const [name, c] of seen) assert.ok(c > shown / 5 * 0.6, `${name} is not rare (${c} of ${shown})`);
  assert.ok(Math.abs(shown / total - 1 / 3) < 0.04, `about a third (${(shown / total).toFixed(3)})`);
});

await ok('the_bodies_read_no_clock_and_no_random_and_the_post_files_hold_no_veil', async () => {
  const src = readFileSync(new URL(`${THEME}tsl/veil.js`, import.meta.url), 'utf8');
  assert.ok(!/Math\.random|Date\.now|performance\.now/.test(src), 'seeded and uniform-driven only');
  for (const file of ['tsl/post.js', 'layers/post.js', 'tsl/lens.js', 'tsl/hits.js']) {
    const text = readFileSync(new URL(`${THEME}${file}`, import.meta.url), 'utf8');
    assert.ok(!/veil/i.test(text), `${file}: no veil in it`);
  }
});

console.log(`voidgarden-veils.mjs: ${n} ok`);
