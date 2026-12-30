/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for how many textures Void Garden's programs read: a shader stage is sure of 16 on WebGPU and on WebGL2, and one
// that reads 17 is never drawn; of uniform buffers it is sure of 12. The real layers are built in every world on three's own shader builders for both renderers (no graphics
// card), and the textures are counted in the shader text of
//   - the land in every surface a world's fill lays over it (the tunnel's twelve walls, the grid's, the sea bed's, the data world's), and
//     in every two of them, as two runs that meet are one program: what a pair reads is what its two surfaces read together, and the
//     pair that reads most is built to prove it;
//   - everything else in the world's scene, and in every drawn place's (themes/voidgarden/proto/);
//   - the post chain's composites (tsl/post.js): the full one, which holds all that any other draws (a lens's own is a part of it), the lean one and
//     the edge pass.
// All of it with everything that can play the song's own loop built for it and the drawn places' visitors let in (`pattern:on,mix:on`), and without any of either
// (`pattern:off,mix:off`, a run of its own: the words are read once a page).
// None of them has a sum in its WebGPU shader that Firefox refuses the whole program for (`plainSums`).
// The land alone has to leave most of the 16 to what a world lays over it. Run: node voidgarden-textures.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bareGpu, writerOf } from './fixtures/bare-gpu.mjs';
import { plainSums } from './fixtures/soft-gl.mjs';
import { cases, failed } from './tally.mjs';

const ROOT = process.env.VOIDGARDEN ?? '../../../bins/svolderd/web/themes/voidgarden';
const PATTERN = process.env.TEXTURES_PATTERN !== '0';
/** The textures (and as many samplers) a stage is sure of, and the most the land may take of them by itself. */
const LIMIT = 16;
const LAND = 4;
/** The uniform buffers a stage is sure of. */
const BUFFERS = 12;
const HELD = PATTERN ? 'on' : 'off';
globalThis.location = { search: `?vg-debug=pattern:${HELD},mix:${HELD}` };

const T = await import(`${ROOT}/vendor/three.webgpu.js`);
const S = await import(`${ROOT}/vendor/three.tsl.js`);
const { createLayers } = await import(`${ROOT}/layers.js`);
const { surfaceNames } = await import(`${ROOT}/worlds/fill.js`);
const { WORLD_KINDS } = await import(`${ROOT}/worlds/index.js`);
const { kindOf } = await import(`${ROOT}/worlds/tunnel-sponge.js`);
const { plays } = await import(`${ROOT}/tsl/pattern.js`);
const { PLACES, loadPlace } = await import(`${ROOT}/proto/places.js`);
for (const place of Object.keys(PLACES)) await loadPlace(place);

// (a case that is over does not hide the next: every program over the limit is named in one run)
const { tried: ok } = cases(process.argv[2]);
const STAGES = ['vertex', 'fragment'];

/** The layers on a renderer that draws nothing, and `read(mesh)`: the textures each stage of its program reads and, in `buffers`, how many uniform buffers (`plain`: what of
 * all the programs read so far Firefox would refuse). */
function stage(tier) {
  const layers = createLayers(bareGpu(T, S, tier, { caps: { compute: tier === 'webgpu', floatTargets: true } }), { seed: 0 });
  const { ctx } = layers;
  const write = writerOf(T, tier);
  const plain = new Set();
  const TEXT = tier === 'webgpu' ? /^\s*@binding.*: texture_/gm : /^\s*uniform .*\w*sampler\w+ /gm;
  const BLOCK = tier === 'webgpu' ? /^\s*(?:@binding.* )?var<uniform>/gm : /^\s*(?:layout\( std140 \) )?uniform \w+ \{/gm;
  const read = (mesh) => {
    const b = write(mesh, ctx);
    if (tier === 'webgpu') for (const name of STAGES) for (const call of plainSums(b[`${name}Shader`])) plain.add(`${mesh.material.name || mesh.name}: ${call}`);
    const buffers = Object.fromEntries(STAGES.map((name) => [name, (b[`${name}Shader`].match(BLOCK) ?? []).length]));
    return { buffers, ...Object.fromEntries(STAGES.map((name) => {
      const own = new Set(b.uniforms[name].filter((u) => /texture/i.test(u.type)).map((u) => u.node.value.uuid));
      const text = (b[`${name}Shader`].match(TEXT) ?? []).length;
      assert.equal(own.size, text, `${name}: the textures found are the ones the shader declares`);
      return [name, own];
    })) };
  };
  return { layers, ctx, read, plain };
}

/** The seed of a visit to `kind`: the tunnel's is one with walls, or the sponge's. */
const seedOf = (sponge) => {
  let seed = 1;
  while ((kindOf(seed) === 'sponge') !== sponge) seed++;
  return seed;
};

for (const tier of ['webgpu', 'webgl2']) {
  const { layers, ctx, read, plain } = stage(tier);
  const over = [];
  const count = (what, by) => {
    for (const name of STAGES) {
      if (by[name].size > LIMIT) over.push(`${what}: ${by[name].size} textures in the ${name} stage`);
      if (by.buffers?.[name] > BUFFERS) over.push(`${what}: ${by.buffers[name]} uniform buffers in the ${name} stage`);
    }
  };
  const none = () => assert.equal(over.length, 0, `${over.length} over ${LIMIT} textures or ${BUFFERS} uniform buffers: ${over.join('; ')}`);
  /** The land wired as the world on show wires it, with its fill's surfaces `a` and `b` where it has any. */
  const land = (a, b) => {
    const [mesh] = ctx.land.warmWorld({ vertex: ctx.world.vertex, colour: ctx.world.fillWire.colour(a, b) }, null);
    return read(mesh);
  };
  const most = (by) => Math.max(...STAGES.map((name) => by[name].size));

  ok(`the_land_alone_leaves_the_worlds_their_textures_${tier}`, () => {
    ctx.land.cache.ensure();
    layers.build(1, 'ground');
    assert.equal(plays('place'), PATTERN);
    const [ring] = ctx.land.parked();
    const by = read(ring);
    console.log(`    ground: ${by.vertex.size} in the vertex stage, ${by.fragment.size} in the fragment stage`);
    assert.ok(most(by) >= 1, 'the land reads its cache');
    assert.ok(most(by) <= LAND, `the land alone reads ${most(by)} textures, ${LAND} at most`);
  });

  ok(`no_two_surfaces_a_world_lays_over_the_land_read_too_many_${tier}`, () => {
    over.length = 0;
    const filled = [];
    for (const kind of WORLD_KINDS) {
      layers.build(seedOf(false), kind);
      if (!ctx.world.fillWire) continue; // (its surfaces are on bodies of its own, or it has none: the next case)
      filled.push(kind);
      const names = surfaceNames(kind);
      const each = names.map((_, i) => land(i, i));
      let worst = { n: 0 };
      for (let a = 0; a < names.length; a++) {
        count(`${kind}: ${names[a]}`, each[a]);
        for (let b = a + 1; b < names.length; b++) {
          const by = Object.fromEntries(STAGES.map((name) => [name, new Set([...each[a][name], ...each[b][name]])]));
          count(`${kind}: ${names[a]} and ${names[b]}`, by);
          if (most(by) > worst.n) worst = { n: most(by), a, b };
        }
      }
      console.log(`    ${kind}: ${names.map((name, i) => `${name} ${each[i].fragment.size}`).join(', ')}; most: ${names[worst.a]} and ${names[worst.b]}, ${worst.n}`);
      assert.equal(most(land(worst.a, worst.b)), worst.n, `${kind}: a pair reads what its two surfaces read together`);
    }
    assert.deepEqual(filled, ['underwater', 'tunnel', 'grid', 'data'], 'the worlds that lay surfaces over the land');
    none();
  });

  ok(`nothing_else_in_a_world_or_a_drawn_place_reads_too_many_${tier}`, () => {
    over.length = 0;
    const seen = new Set();
    let top = { n: -1 };
    for (const [kind, sponge] of [...[...WORLD_KINDS, ...Object.keys(PLACES)].map((k) => [k, false]), ['tunnel', true]]) {
      layers.build(seedOf(sponge), kind);
      assert.equal(layers.world, kind);
      const before = seen.size;
      ctx.scene.traverse((o) => {
        if (!o.material?.isNodeMaterial || seen.has(o.material)) return;
        seen.add(o.material);
        const by = read(o);
        const what = `${kind}: ${o.material.name || o.name || o.parent?.name || o.type}`;
        count(what, by);
        if (most(by) > top.n) top = { n: most(by), what };
      });
      if (Object.hasOwn(PLACES, kind)) assert.ok(seen.size > before, `${kind} has programs of its own`);
    }
    console.log(`    ${seen.size} programs; most: ${top.what}, ${top.n}`);
    none();
  });

  ok(`none_of_the_composites_reads_too_many_${tier}`, () => {
    over.length = 0;
    const { pipelines } = layers.list.find((l) => l.name === 'post').post;
    assert.deepEqual(Object.keys(pipelines), ['full', 'lean', 'edge']);
    for (const [name, pipeline] of Object.entries(pipelines)) {
      pipeline._update(); // (three gives the quad its nodes at the first render)
      const by = read(pipeline._quadMesh);
      count(`the ${name} composite`, by);
      console.log(`    ${name}: ${by.fragment.size} textures, ${by.buffers.fragment} uniform buffers in the fragment stage`);
      assert.ok(most(by) >= 1 && by.buffers.fragment >= 1, `${name}: it reads the picture and its uniforms`);
    }
    none();
  });

  if (tier === 'webgpu') ok('firefox_can_read_every_one_of_them', () => assert.equal(plain.size, 0, `plain numbers alone in ${[...plain].join('; ')}`));
}

if (PATTERN) {
  const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { env: { ...process.env, TEXTURES_PATTERN: '0' }, encoding: 'utf8' });
  process.stdout.write(run.stdout.replace(/^(?=.)/gm, 'held off: '));
  assert.equal(run.status, 0, `without the pattern and the visitors:\n${run.stderr}`);
}
assert.equal(failed, 0, `${failed} cases fail`);
