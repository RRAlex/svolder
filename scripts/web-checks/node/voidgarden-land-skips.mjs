/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for what a pixel of Void Garden's land does not work out (themes/voidgarden/layers/land.js `terrainColour` and `artModes`,
// tsl/underwater.js `waterOver`): what this land has none of (sand, ice, salt, lava, the art modes and their patches, the blocks, the
// crossfeed's mist), and under water what lies too far for the water to let anything of it through. The program three writes for the land is run
// here at some hundred places, once as it is and once with every such part worked out whether it is needed or not: the colour has to be the
// same to the last digit, for less work. Run: node voidgarden-land-skips.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { bareGpu } from './fixtures/bare-gpu.mjs';
import { buildShaders, compileGlsl, createHelpers } from './fixtures/soft-gl.mjs';
import { cases, n } from './tally.mjs';

globalThis.location = { search: '?vg-debug=pattern:off' };
const ROOT = process.env.VOIDGARDEN ?? '../../../bins/svolderd/web/themes/voidgarden';
const T = await import(`${ROOT}/vendor/three.webgpu.js`);
const S = await import(`${ROOT}/vendor/three.tsl.js`);
const { createLayers } = await import(`${ROOT}/layers.js`);
const { LANDS, createTerrain } = await import(`${ROOT}/layers/land.js`);
const { ok } = cases(process.argv[2]);

const plain = (v) => (v?.isColor ? [v.r, v.g, v.b] : v?.elements ? [...v.elements] : v?.isVector2 ? [v.x, v.y] : v?.isVector3 ? [v.x, v.y, v.z] : v?.isVector4 ? [v.x, v.y, v.z, v.w] : Number(v));

/** The colour of the land of world `kind` as `{ at(place), dear }`: with `whole` every part is worked out. `dear` counts the calls it makes. */
function colourOf(layers, whole) {
  const { ctx } = layers;
  const [mesh] = ctx.land.parked();
  const made = buildShaders(T, S, mesh, ctx.camera, ctx.scene);
  // (a surface's own slope from its neighbours is asked for only under a light or a mirrored cover, which are out)
  let text = made.fragmentShader.replace(/\bdFd[xy]\b/g, 'vec3');
  // (what the terrain cache's three textures hold: the height and the slope, and the material's noise)
  const held = ['vec4( vW.y, 0.35, 0.25, 0.9 )', 'vec4( 0.4, 0.6, 0.5, 0.3 )', 'vec4( 0.55, 0.45, 0.0, 0.0 )'];
  const names = [...new Set([...text.matchAll(/= textureLod\( (\w+),/g)].map((m) => m[1]))];
  assert.equal(names.length, 3, 'the cache alone is read');
  text = text.replace(/= textureLod\( (\w+),.*?;/g, (_, name) => `= ${held[names.indexOf(name)]};`);
  if (whole) text = text.replace(/> 0\.0 \) \) \{/g, '>= 0.0 ) ) {').replace(/< 260\.0 \) \) \{/g, '< 1e9 ) ) {');
  const program = compileGlsl(text, 'fragment');
  const frame = Object.assign(new T.NodeFrame(), { object: mesh, camera: ctx.camera, scene: ctx.scene, material: mesh.material, renderer: made.renderer, renderId: 1, frameId: 1 });
  const uniforms = {};
  const values = () => {
    for (const node of made.builder.updateNodes) node.update?.(frame);
    for (const u of [...made.builder.uniforms.vertex, ...made.builder.uniforms.fragment]) {
      if (u.node.updateType && u.node.updateType !== 'none') u.node.update(frame);
      uniforms[u.name] = u.node.array ? u.node.array.flatMap(plain) : plain(u.value);
    }
  };
  const inputs = new Float64Array(program.size.ins);
  const output = new Float64Array(4);
  const self = {
    dear: 0,
    at({ x, y, z, low }) {
      const { position: eye } = ctx.camera;
      const known = { vW: [x, y, z], vLo: [low], vRel: [x - eye.x, z - eye.z], vMist: [0.1], vE: [x - eye.x, y - eye.y, z - eye.z], v_positionWorld: [x, y, z] };
      for (const v of program.ins) {
        assert.ok(known[v.name], `the shader reads ${v.name}`);
        known[v.name].forEach((value, i) => { inputs[v.at + i] = value; });
      }
      values();
      const kept = {};
      for (const name of ['exp', 'sin', 'sqrt', 'imul', 'pow', 'floor', 'min', 'max']) {
        kept[name] = Math[name];
        Math[name] = (...a) => { self.dear++; return kept[name](...a); };
      }
      try {
        program.make(uniforms, {}, createHelpers())(inputs, output, 400, 200, 0.5, true);
      } finally {
        Object.assign(Math, kept);
      }
      return [...output];
    },
  };
  return self;
}

function stage(kind) {
  const layers = createLayers(bareGpu(T, S, 'webgl2', { caps: { compute: false, floatTargets: true } }), { seed: 0 });
  layers.build(1, kind);
  const { ctx } = layers;
  ctx.camera.position.set(3, 14, -400);
  ctx.camera.updateMatrixWorld();
  ctx.land.cache.ensure();
  return { layers, ctx };
}
const flown = (layers) => layers.list.find((l) => l.name === 'land').update({
  t: 3, dt: 0.03, cam: { x: 3, y: 14, z: -400, lookX: 3, lookY: 8, lookZ: -440, fov: 60, aspect: 1.6 }, u: { bass: 0.6, mid: 0.4, high: 0.3, loud: 0.5, cent: 0.4, time: 3 }, events: [],
  director: { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, section: 'build' },
});
let turn = 11;
const rnd = () => { turn = (Math.imul(turn, 1103515245) + 12345) >>> 0; return turn / 2 ** 32; };
const place = (reach) => {
  const [a, r] = [rnd() * Math.PI * 2, 4 + rnd() * reach];
  return { x: 3 + Math.sin(a) * r, y: rnd() * 16, z: -400 + Math.cos(a) * r, low: rnd() * 12 };
};
const both = (layers, places, name) => {
  const [quick, whole] = [colourOf(layers, false), colourOf(layers, true)];
  let lit = 0;
  for (const p of places) {
    const [a, b] = [quick.at(p), whole.at(p)];
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-9), `${name} at ${JSON.stringify(p)}: ${a} is not ${b}`);
    lit = Math.max(lit, a[0], a[1], a[2]);
  }
  assert.ok(lit > 0.01, `${name}: a colour to compare`);
  return quick.dear / whole.dear;
};

ok('ground: every land has the colour it has with everything worked out, for less work', () => {
  const { layers, ctx } = stage('ground');
  ctx.u.fade.value = 1;
  const shares = LANDS.map((land, id) => {
    ctx.land.use(createTerrain(5, { forceLand: id, forceForm: 0 }));
    flown(layers);
    ctx.land.sync({ cam: { z: -1800 * 0.5 } });
    return { land: land.word, share: both(layers, Array.from({ length: 24 }, () => place(150)), land.name) };
  });
  console.log(`   (${shares.map(({ land, share }) => `${land} ${(share * 100).toFixed(0)} %`).join(', ')})`);
  const most = { plain: 0.92, wire: 0.85, contour: 0.85, glyph: 0.9, blocks: 0.75 };
  for (const { land, share } of shares) assert.ok(share < (most[land] ?? 0.97), `${land} does ${(share * 100).toFixed(0)} % of the work`);
});

ok('ground: the crossfeed mist still lies along the river when it is on', () => {
  const { layers, ctx } = stage('ground');
  ctx.u.fade.value = 1;
  ctx.land.use(createTerrain(5, { forceLand: 0, forceForm: 0 }));
  flown(layers);
  const at = { x: ctx.land.mirror.riverX(-400) + 1, y: 1, z: -400, low: 1 };
  ctx.u.cross.value = 0;
  const off = colourOf(layers, false).at(at);
  ctx.u.cross.value = 1;
  const on = colourOf(layers, false).at(at);
  assert.ok(on[0] + on[1] + on[2] > off[0] + off[1] + off[2] + 0.01, `${on} against ${off}`);
  both(layers, Array.from({ length: 24 }, () => place(60)), 'with the mist');
});

ok('under water: what the water hides is not worked out, and the colour is the same near and far', () => {
  const { layers, ctx } = stage('underwater');
  ctx.u.fade.value = 1;
  flown(layers);
  const near = both(layers, Array.from({ length: 40 }, () => place(240)), 'near');
  const far = both(layers, Array.from({ length: 40 }, () => { const p = place(1); const a = rnd() * 6.3; const r = 262 + rnd() * 400; return { ...p, x: 3 + Math.sin(a) * r, z: -400 + Math.cos(a) * r }; }), 'far');
  console.log(`   (near ${(near * 100).toFixed(0)} %, far ${(far * 100).toFixed(0)} % of the work)`);
  assert.ok(near < 0.95 && far < 0.1);
});

console.log(`voidgarden-land-skips: ${n} ok`);
