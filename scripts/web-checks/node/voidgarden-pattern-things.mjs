/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the things of the worlds that play the song's own loop (themes/voidgarden/tsl/pattern-things.js), built as the page builds them on three's own shader builders for
// both renderers: which of a world's programs play, that what they add stands in a branch that is not taken while the pattern does not run, and that `pattern:off` leaves none of it.
// Run: node voidgarden-pattern-things.mjs [part of a case's name]. `VG_THEME` points it at another copy of the theme.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bareGpu, writerOf } from './fixtures/bare-gpu.mjs';
import { cases, n } from './tally.mjs';

const ON = process.env.PATTERN_THINGS !== 'off';
const OWN = { arches, rows };
if (OWN[process.env.PATTERN_THINGS]) { await OWN[process.env.PATTERN_THINGS](); process.exit(0); }
globalThis.location = { search: `?vg-debug=pattern:${ON ? 'on' : 'off'}` };
const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');
const { createLayers } = await load('layers.js');
const { patternShare } = await load('tsl/pattern.js');
const { FORM, bodyMaterial } = await load('tsl/tunnel-bodies.js');
const { jetGeometry, jetMaterial } = await load('tsl/tunnel-jets.js');
const { PIECES, layout } = await load('worlds/fill/tunnel-bodies.js');
const { createSpongeMaterial } = await load('tsl/sponge.js');
const { ok } = cases(process.argv[2]);

/** What plays in each world besides the lights and the centre piece: how many of the programs of its scene ask whether the pattern runs, at the least. */
const PLAYS = { ground: 12, space: 4, sky: 2, mirror: 12, underwater: 5, tunnel: 4 };

function stage(tier) {
  const layers = createLayers(bareGpu(T, S, tier, { caps: { compute: tier === 'webgpu', floatTargets: true } }), { seed: 0 });
  const { ctx } = layers;
  const write = writerOf(T, tier);
  /** The text of each stage of a mesh's program, and whether it asks for the pattern's own number. */
  const read = (mesh) => {
    const b = write(mesh, ctx);
    const { on } = ctx.patternColours ?? {};
    const asks = ['vertex', 'fragment'].some((name) => b.uniforms[name].some((u) => u.node === on || u.node?.value === on));
    return { vertex: b.vertexShader, fragment: b.fragmentShader, asks, uniforms: b.uniforms };
  };
  return { layers, ctx, read };
}

for (const tier of ['webgpu', 'webgl2']) {
  const { layers, ctx, read } = stage(tier);
  for (const [kind, least] of Object.entries(PLAYS)) {
    ok(`${kind}: ${ON ? 'its things play' : 'nothing of it is built'} (${tier})`, () => {
      layers.build(1, kind);
      const all = new Set();
      ctx.scene.traverse((o) => { if (o.material?.isNodeMaterial && o.layers.mask !== 0) all.add(o); });
      const seen = new Set();
      const playing = [];
      for (const mesh of all) {
        if (seen.has(mesh.material) || ctx.world.off.some((name) => layers.list.find((l) => l.name === name)?.object?.getObjectById?.(mesh.id))) continue;
        seen.add(mesh.material);
        const by = read(mesh);
        if (by.asks) playing.push({ mesh, by });
      }
      if (!ON) { assert.equal(playing.length, 0); return; }
      assert.ok(patternShare(ctx).on.value === 0, 'it waits for the song');
      if (process.env.LIST) console.log(`    ${kind}: ${playing.map(({ mesh }) => mesh.material.name || mesh.name || `${mesh.type} ${mesh.renderOrder}`).join(', ')}`);
      assert.ok(playing.length >= least, `${playing.length} programs play, ${least} at the least`);
    });
  }
}

ok(`mirror: ${ON ? 'its seam and its reflection play, one texture read as before' : 'the hook is as it was'}`, () => {
  for (const tier of ['webgpu', 'webgl2']) {
    const { layers, ctx, read } = stage(tier);
    layers.build(1, 'mirror');
    const m = new T.MeshBasicNodeMaterial();
    m.colorNode = ctx.world.post(S.texture(new T.DataTexture(new Uint8Array(4), 1, 1)), S.float(0));
    const by = read(new T.Mesh(new T.PlaneGeometry(1, 1), m));
    assert.equal(by.asks, ON, tier);
    assert.equal(by.uniforms.fragment.filter((u) => /texture/i.test(u.type)).length, 1);
  }
});

const [jets, bodies] = [jetGeometry(T), layout(T, Object.values(PIECES)[0])];
ok(`tunnel: ${ON ? 'every kind of body on its wall, the steam and the carved corridor play' : 'its bodies, the steam and the carved corridor are as they were'}`, () => {
  for (const tier of ['webgpu', 'webgl2']) {
    const { layers, ctx, read } = stage(tier);
    layers.build(1, 'tunnel');
    for (const m of [...Object.keys(FORM).map((form) => bodyMaterial(ctx, [form])), jetMaterial(ctx)]) assert.equal(read(new T.InstancedMesh(m.name === 'tunnel-jet' ? jets : bodies, m, 2)).asks, ON, `${m.name} (${tier})`);
    assert.equal(read(new T.Mesh(new T.PlaneGeometry(2, 2), createSpongeMaterial(ctx, { wave1: 1, len1: 90, wave2: 1, len2: 40 }).material)).asks, ON, `the corridor (${tier})`);
  }
});

if (ON) {
  // (each in a process of its own: a page's modules read its address once, when they are loaded)
  for (const [name, says] of [['arches', 'arches: the place is built and flown while the pattern runs'], ['rows', 'tunnel: what stands on the wall is lit where the rings on it are, and by its own waves without the pattern']]) {
    ok(says, () => {
      const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, PATTERN_THINGS: name }, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr.split('\n').slice(0, 14).join('\n'));
    });
  }
  const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { env: { ...process.env, PATTERN_THINGS: 'off' }, encoding: 'utf8' });
  process.stdout.write(run.stdout.replace(/^(?=.)/gm, 'off: '));
  assert.equal(run.status, 0, `with no pattern:\n${run.stderr}`);
}
console.log(`voidgarden-pattern-things: ${n} cases passed`);

/** The real arches in the page's own runtime, flown until the pattern runs. */
async function arches() {
  const { sceneOf } = await import('./fixtures/land-scene.mjs');
  let search = '';
  Object.defineProperty(globalThis, 'location', { configurable: true, get: () => ({ search }), set: (x) => { search = `${x.search},pattern:on`; } });
  const scene = await sceneOf('arches', 8);
  const { patternOn, runs } = await import('../../../bins/svolderd/web/themes/voidgarden/tsl/pattern.js');
  let ran = 0;
  scene.fly(16, { each: () => { if (runs(scene.ctx) && patternOn(scene.ctx) > 0.9) ran++; } });
  assert.ok(ran > 60, `it ran in ${ran} of 480 frames`);
}

/** The tunnel's row by the shader's own words over plain numbers: a piece of the wall at a depth and an angle. */
async function rows() {
  globalThis.location = { search: '?vg-debug=pattern:on' };
  const V = '../../../bins/svolderd/web/themes/voidgarden/';
  const three = await import(`${V}vendor/three.webgpu.js`);
  const { read, words } = await import('./fixtures/tsl-numbers.mjs');
  const { patternShare: share, placeRings } = await import(`${V}tsl/pattern.js`);
  const { rowOf } = await import(`${V}tsl/tunnel-row.js`);
  const { createRow } = await import(`${V}worlds/tunnel-row.js`);
  Object.getPrototypeOf(words.float(0)).oneMinus ??= function oneMinus() { return words.float(1).sub(this); };
  const ctx = { S: words, T: three, u: {} };
  const R = rowOf(ctx);
  const { view, tube } = placeRings(ctx);
  // a kick that has just struck at the third of the eight rings, a snare at the first sector, and a wave of the row's own under way
  const strike = (x, amp) => ({ n: 1, x: [x], ago: [0], amp: [amp], pos: 0 });
  view.write({ voices: [strike(2 / 8, 1), strike(0, 1), strike(0, 0), strike(0, 0)], bar: 0, slow: 0 });
  const row = createRow();
  row.step(1 / 60, { events: [{ type: 'kick', amp: 1 }], bpm: 120, camZ: 0, live: true, level: 1, loud: 1, part: 'groove' });
  row.write(R);
  const at = (z, ang) => read(R.at(words.float(z), words.float(ang), words.float(0)));
  const waves = (z, ang) => read(R.lit(R.place(words.float(z)), R.round(words.float(ang)), words.float(0)));
  for (const on of [0, 1]) {
    share(ctx).on.value = on;
    const lit = [0, 0];
    for (let z = -10; z > -118; z -= 3.7) for (let ang = -3; ang <= 3; ang += 0.31) {
      const [k, s] = at(z, ang);
      if (!on) { assert.deepEqual([k, s], waves(z, ang), `at ${z}`); continue; }
      const [r, round] = read(tube(words.float(z), words.float(ang)));
      if (Math.min(...[r, round].map((v) => Math.abs(v * 8 - Math.round(v * 8)))) < 0.05) continue; // (on an edge)
      assert.equal(k > 0.3, Math.floor(r * 8) === 2, `the ring ${r * 8} is ${k} at ${z}`);
      assert.equal(s > 0.3, Math.floor(round * 8) === 0, `the sector ${round * 8} is ${s} at ${z}, ${ang}`);
      lit[0] += k > 0.3; lit[1] += s > 0.3;
    }
    if (on) assert.ok(lit[0] > 10 && lit[1] > 10, `${lit}`);
  }
}
