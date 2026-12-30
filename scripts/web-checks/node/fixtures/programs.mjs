/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Writes the WebGPU programs of Void Garden's worlds and drawn places as files for a browser to read (voidgarden_programs.py), with no graphics card: the
// real layers are built for each of `places` with the seeds 0 to `seeds`, every surface a world's fill lays over the land with them, and three's own shader
// builder writes each material's text. Two texts that differ in their numbers alone are one.
//   node programs.mjs <out.json> <seeds> [words of the address, or -] <place> [<place> ...]     ->  [{ what, stage, code, key }, ...], `key` the same for two such texts
// VOIDGARDEN names another folder of the theme.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { bareGpu, writerOf } from './bare-gpu.mjs';

const [out, seeds, words, ...places] = process.argv.slice(2);
globalThis.location = { search: words === '-' ? '' : `?vg-debug=${words}` };
const ROOT = process.env.VOIDGARDEN ?? '../../../../bins/svolderd/web/themes/voidgarden';
const T = await import(`${ROOT}/vendor/three.webgpu.js`);
const S = await import(`${ROOT}/vendor/three.tsl.js`);
const { createLayers } = await import(`${ROOT}/layers.js`);
const { surfaceNames } = await import(`${ROOT}/worlds/fill.js`);
const { isPlace, loadPlace } = await import(`${ROOT}/proto/places.js`);
for (const place of places) if (isPlace(place)) await loadPlace(place);

const layers = createLayers(bareGpu(T, S, 'webgpu', { caps: { compute: true, floatTargets: true } }), { seed: 0 });
const { ctx } = layers;
const write = writerOf(T, 'webgpu');
const texts = new Map();
const take = (what, mesh) => {
  const b = write(mesh, ctx);
  for (const stage of ['vertex', 'fragment']) {
    const code = b[`${stage}Shader`];
    const key = createHash('sha256').update(code.replace(/\d+\.\d+(?:e[-+]?\d+)?/g, '#')).digest('hex');
    if (!texts.has(key)) texts.set(key, { what, stage, code, key });
  }
};
for (const place of places) {
  for (let seed = 0; seed < Number(seeds); seed++) {
    layers.build(seed, place);
    const seen = new Set();
    ctx.scene.traverse((o) => {
      if (!o.material?.isNodeMaterial || seen.has(o.material)) return;
      seen.add(o.material);
      take(`${place} ${seed}: ${o.material.name || o.name || o.parent?.name || o.type}`, o);
    });
    if (seed === 0 && ctx.world.fillWire && !isPlace(place)) {
      const names = surfaceNames(place);
      names.forEach((name, i) => {
        const [land] = ctx.land.warmWorld({ vertex: ctx.world.vertex, colour: ctx.world.fillWire.colour(i, (i + 1) % names.length) }, null);
        if (land) take(`${place}: ${name}`, land); // (the pair on show has its land already)
      });
    }
  }
}
writeFileSync(out, JSON.stringify([...texts.values()]));
console.log(`${places.join(', ')}: ${texts.size} programs`);
