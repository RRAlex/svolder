/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The drawn lands (themes/voidgarden/proto/) in plain node: their words, their noise, that both shader languages build,
// and each land flown with the real rig in every shot it has: the height the flight reads is over what the GPU draws, no
// hole opens under the flight, nothing solid comes near the camera or stands in its lane ahead, a land built twice is the same, and so
// is one made ahead; its height hides the sun, and no pixel is over what the post chain takes.
//   node voidgarden-proto-lands.mjs [word ...]      (all eight, one seed, about three minutes; LANDS_FULL=1 more seeds,
//   shots and stops, a quarter of an hour; LANDS_SEEDS=3,8,12 its seeds)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const full = Boolean(process.env.LANDS_FULL);
const seeds = (process.env.LANDS_SEEDS ?? (full ? '3,8,12' : '8')).split(',').map(Number);
const stops = full ? 2 : 1;
/** The lane the flight keeps to: half its width, how far ahead it is looked at, and the clearance the flight keeps at least. */
const LANE = 2.5;
const LANE_AHEAD = 100;
const LOW = 2.4;
/** Nothing solid within this of the camera; how far under the drawn ground the flight's height may read, units. */
const ROOM = 0.9;
const UNDER = 1.1;

if (!process.env.LAND_JOB) {
  const { PROTO_LANDS, isProtoWord, protoAsked, loadProto } = await import(`${VG}proto/index.js`);
  const { LANDS, noise2 } = await import(`${VG}layers/land.js`);
  const { askedLand, LAND_WORDS } = await import(`${VG}layers/land-morph.js`);
  const { debugOf } = await import(`${VG}debug.js`);
  const { noise } = await import(`${VG}proto/noise.js`);
  assert.equal(PROTO_LANDS.length, 8);
  for (const word of PROTO_LANDS) {
    const q = `?theme=voidgarden&vg-debug=land:${word}`;
    assert.ok(isProtoWord(`land:${word}`));
    assert.equal(protoAsked(q), word);
    assert.deepEqual(debugOf(q).unknown, [], `land:${word} is a known debug word`);
    assert.equal(askedLand(q).land, null, `land:${word} is no land type of the terrain`);
    assert.ok(!LAND_WORDS.includes(word) && !LANDS.some((l) => l.word === word), `${word} is a place of the ground's (proto/places.js), no land type`);
  }
  assert.deepEqual(debugOf('?vg-debug=land:swamp').unknown, ['land:swamp']);
  assert.equal(await loadProto('?theme=voidgarden'), null, 'with no word no land is loaded');
  assert.equal(await loadProto(undefined), null);
  for (let i = 0; i < 4000; i++) {
    const x = (Math.sin(i * 12.9) * 43758.5) % 700;
    const y = (Math.sin(i * 78.2) * 24634.6) % 700;
    assert.equal(noise(x, y), noise2(x, y), `the lands' noise is the terrain's at ${x}, ${y}`);
  }
  const words = process.argv.length > 2 ? process.argv.slice(2) : PROTO_LANDS;
  let bad = 0;
  for (const word of words) {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), word], { env: { ...process.env, LAND_JOB: '1' }, encoding: 'utf8', timeout: 900000 }); // (the garden alone takes five minutes on a busy computer)
    process.stdout.write(run.stdout);
    if (run.status !== 0) { bad++; console.log(`FAIL ${word}${run.signal ? `: stopped at the time limit (${run.signal})` : ''}\n${run.stderr.split('\n').slice(0, 14).join('\n')}`); }
  }
  assert.equal(bad, 0, `${bad} of ${words.length} lands fail`);
  console.log(`ok   ${words.length} drawn lands`);
} else {
  const [word] = process.argv.slice(2);
  const { sceneOf } = await import('./fixtures/land-scene.mjs');
  const { distance, sameAhead } = await import('./fixtures/flown-scene.mjs');
  const { buildShaders, compileGlsl, createSoftGl } = await import('./fixtures/soft-gl.mjs');
  const scene = await sceneOf(word, seeds[0]);
  const { SHOTS } = await import(`${VG}motion.js`);
  const { landCover } = await import(`${VG}layers/sky.js`);
  const { createPick } = await import(`${VG}proto/lights-pick.js`);
  // what the page itself remembers and what outlives a land: the song it heard, and which lights it had on (no look comes again soon)
  const forget = () => { ctx.score.reset(); ctx.stands = createPick(); };
  const { T, S, ctx } = scene;
  const { land } = scene.worlds.module.probe();
  assert.equal(land.name, word);
  const mine = () => ctx.scene.children.filter((o) => o.material?.name?.startsWith('land-'));
  assert.ok(mine().length > 0);

  // both languages build, and the GLSL's types agree
  const seen = new Set();
  for (const mesh of mine()) {
    if (seen.has(mesh.material)) continue;
    seen.add(mesh.material);
    const built = buildShaders(T, S, mesh, ctx.camera, ctx.scene);
    const gpu = buildShaders(T, S, mesh, ctx.camera, ctx.scene, [640, 360], T.WGSLNodeBuilder);
    assert.ok(gpu.vertexShader.includes('fn main') && gpu.fragmentShader.includes('fn main'));
    // the renderer keeps a named function's text for every material: one that reads a uniform reads another's in the next
    for (const text of [gpu.vertexShader, gpu.fragmentShader]) {
      for (const part of text.split(/^fn /m).slice(1)) {
        const fn = part.slice(0, part.indexOf('('));
        if (fn.trim() !== 'main') assert.ok(!/nodeUniform|nodeVarying|varyings\./.test(part.slice(0, part.search(/^}/m))), `${mesh.material.name}: ${fn} is a function of its arguments alone`);
      }
    }
    compileGlsl(built.vertexShader, 'vertex');
    compileGlsl(built.fragmentShader, 'fragment');
    assert.ok((built.vertexShader.match(/uniform sampler/g) ?? []).length <= 16 && (built.fragmentShader.match(/uniform sampler/g) ?? []).length <= 16);
  }

  /** The solid triangles of the scene now, as `[x, y, z] * 3` rows near the camera, and the highest under it. */
  const look = (P, s) => {
    const { x, y, z } = ctx.camera.position;
    let hung = null;
    // (as the flight has it in this visit)
    const roof = scene.worlds.module.flight(ctx.terrain).altMax ?? 20;
    ctx.scene.updateMatrixWorld(true);
    ctx.camera.updateMatrixWorld();
    const gl = createSoftGl({ T, S, width: 64, height: 36 });
    let nearest = Infinity;
    let what = '';
    let under = -Infinity;
    for (const mesh of mine()) {
      if (mesh.material.transparent && !mesh.material.name.includes('water')) continue;
      if (mesh.geometry.drawRange.count === 0) continue; // (nothing of it is drawn now)
      const V = gl.vertices(mesh, ctx.camera, ctx.scene);
      const vary = V.prog.vs.outs.find((o) => /At$/.test(o.name));
      assert.ok(vary, `${mesh.material.name} hands its world place on`);
      const at = (i) => { const o = i * V.stride + 4 + vary.at; return [V.out[o], V.out[o + 1], V.out[o + 2]]; };
      const ix = mesh.geometry.index?.array ?? Uint32Array.from({ length: V.n }, (_, i) => i);
      const pts = Array.from({ length: V.n }, () => null);
      for (let i = 0; i < V.inst; i++) {
        const first = at(i * V.n);
        assert.ok(first.every(Number.isFinite), `${mesh.material.name} instance ${i} has a place`);
        for (let k = 0; k < V.n; k++) {
          const q = at(i * V.n + k);
          pts[k] = q;
          // (the record's arm keeps its distance ahead of the camera)
          if (hung || mesh.material.name === 'land-arm' || q[2] > z || q[2] < z - LANE_AHEAD || Math.abs(q[0] - P.line(q[2])) > LANE) continue;
          const over0 = q[1] - Math.max(0, land.height(P, s, q[0], q[2]));
          if (over0 > LOW && over0 < roof) hung = `${mesh.material.name} ${i}, ${(z - q[2]).toFixed(0)} ahead and ${over0.toFixed(1)} over the ground`;
        }
        for (let k = 0; k + 2 < ix.length; k += 3) {
          const a = pts[ix[k]]; const b = pts[ix[k + 1]]; const c = pts[ix[k + 2]];
          if (Math.min(a[0], b[0], c[0]) > x + 4 || Math.max(a[0], b[0], c[0]) < x - 4 || Math.min(a[2], b[2], c[2]) > z + 4 || Math.max(a[2], b[2], c[2]) < z - 4) continue;
          const d = distance([x, y, z], a, b, c);
          if (d < nearest) { nearest = d; what = `${mesh.material.name} ${i}`; }
          const hit = below(x, z, a, b, c);
          if (hit !== null && hit <= y) under = Math.max(under, hit);
        }
      }
    }
    return { nearest, what, under, hung, bad: gl.bad };
  };

  /** The camera's own place at every step: over the ground, and nothing standing or hanging there. */
  const clear = (name, P, s) => (rig, t, frame) => {
    const { x, y, z } = frame.cam;
    assert.ok([x, y, z].every(Number.isFinite));
    const h = land.height(P, s, x, z);
    assert.ok(Number.isFinite(h));
    assert.ok(y > h + 0.2, `${name} t=${t.toFixed(1)}: the camera at ${y.toFixed(1)} is over the ground at ${h.toFixed(1)}`);
    const solid = land.solid ?? land.blocked;
    if (solid) assert.ok(!solid(P, s, x, y, z), `${name} t=${t.toFixed(1)}: nothing stands where the camera is (${(x - P.line(z)).toFixed(1)} across, ${y.toFixed(1)} up)`);
  };
  for (const seed of [...seeds, 21, 34]) {
    for (const shot of SHOTS) {
      scene.force = { shot };
      scene.build(seed);
      const { P, s } = scene.worlds.module.probe();
      scene.fly(full ? 24 : 9, { section: 'build', each: clear(`${word} seed ${seed} shot ${shot}`, P, s) });
    }
  }

  let least = Infinity;
  let gap = -Infinity;
  for (const seed of seeds) {
    for (const shot of full ? [null, 'aerial', 'skim'] : [null]) {
      scene.force = shot ? { shot } : null;
      scene.build(seed);
      const { P, s } = scene.worlds.module.probe();
      const each = clear(`${word} seed ${seed} ${shot}`, P, s);
      for (let i = 0; i < stops; i++) {
        scene.fly(i === 0 ? 2.5 : 6.3, { section: ['build', 'drop', 'break'][i % 3], each });
        const seen0 = look(P, s);
        const { x, z } = ctx.camera.position;
        const here = `${word} seed ${seed} ${shot} stop ${i}`;
        assert.ok(seen0.under > -Infinity, `${here}: there is ground under the flight`);
        assert.ok(seen0.nearest > ROOM, `${here}: ${seen0.what} is ${seen0.nearest.toFixed(2)} from the camera`);
        assert.equal(seen0.hung, null, `${here}: nothing hangs or stands in the lane`);
        const h = Math.max(0, land.height(P, s, x, z));
        assert.ok(h > seen0.under - UNDER, `${here}: the flight reads ${h.toFixed(1)}, the ground drawn is at ${seen0.under.toFixed(1)}`);
        for (const k of ['pow', 'sqrt', 'log', 'nan']) assert.equal(seen0.bad[k], 0, `${here}: ${k} of a number it is not defined for`);
        least = Math.min(least, seen0.nearest);
        gap = Math.max(gap, seen0.under - h);
      }
    }
  }

  // every material lights a small picture without a number it is not defined for
  const { bad } = scene.draw(96, 54);
  assert.deepEqual(Object.fromEntries(Object.entries(bad).filter(([k, v]) => v && k !== 'smoothstep')), {}, `${word}: the picture is drawn from numbers`);

  // a silent still is the same twice
  const still = () => {
    scene.force = null;
    forget();
    scene.build(seeds[0]);
    scene.fly(1, { silent: true });
    const gl = createSoftGl({ T, S, width: 64, height: 36 });
    return mine().map((mesh) => {
      const { out, stride, prog } = gl.vertices(mesh, ctx.camera, ctx.scene);
      // (the fog at the corners, proto/finish.js, is of the sky's colours, and those ease on from the visit before)
      const outs = [...prog.vs.outs].sort((a, b) => a.at - b.at);
      const fog = Array.from({ length: stride }, (_, i) => /(Veil|Through)$/.test(outs.findLast((o) => o.at <= i - 4)?.name ?? ''));
      return out.reduce((a, v, i) => (fog[i % stride] ? a : (a * 31 + v * ((i % 7) + 1)) % 1e9), 7);
    });
  };
  assert.deepEqual(still(), still(), `${word}: the same seed is the same land`);
  // made ahead and then shown: the meshes the compile saw are the ones drawn, and all of it starts from rest whatever the twin was
  // handed, so the picture is the one of a place built where it is shown
  ctx.land = Object.assign(ctx.land, { warmWorld: () => [] });
  await sameAhead(scene, word, { from: 'sky', seed: seeds[0], forget, mine });
  // a sun behind the land's own height is hidden from the camera (its rays and its light on the fog go), one over it is not
  scene.build(seeds[0]);
  scene.fly(1);
  const eye = { x: scene.frame.cam.x, y: scene.frame.cam.y, z: scene.frame.cam.z };
  const out = { show: 1, wall: 0 };
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const [dx, dz] = [Math.sin(a), Math.cos(a)];
    landCover(ctx.terrain, eye, [dx * 0.17, 0.985, dz * 0.17], out);
    assert.ok(out.show > 0.99, `${word}: a sun near the zenith is open: ${out.show}`);
    landCover(ctx.terrain, { ...eye, y: ctx.terrain.height(eye.x, eye.z) - 60 }, [dx, 0, dz], out);
    assert.ok(out.show < 0.01, `${word}: from under the land no sun is seen`);
  }
  // what a visit makes for itself goes with it: the same place a second time holds no table more
  const held = new Set();
  const { set } = Object.getOwnPropertyDescriptor(T.Texture.prototype, 'needsUpdate');
  Object.defineProperty(T.Texture.prototype, 'needsUpdate', { configurable: true, set(v) { if (v) held.add(this); set.call(this, v); } });
  const { dispose } = T.Texture.prototype;
  T.Texture.prototype.dispose = function free() { held.delete(this); dispose.call(this); };
  const visits = [0, 1, 0, 1, 0].map((i) => { scene.build(seeds[0] + i); scene.fly(0.2); return held.size; });
  assert.equal(visits[4], visits[2], `${word}: the tables held after each visit: ${visits}`);
  console.log(`ok   ${word}: nearest ${least.toFixed(1)} from the camera, ${gap.toFixed(2)} at most between the ground read and drawn`);
}

/** The height of triangle (a, b, c) at (x, z), or null when it is not over or under the place. */
function below(x, z, a, b, c) {
  const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(d) < 1e-9) return null;
  const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
  const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
  if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) return null;
  return a[1] * u + b[1] * v + c[1] * (1 - u - v);
}
