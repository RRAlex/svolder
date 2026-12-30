/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The drawn kinds of scene (themes/voidgarden/proto/kind-*.js) in plain node: their words, that none is a world of its own, that every
// material builds in both shader languages within the samplers a browser grants, and each kind flown with the real rig in every
// shot a tube has: no bad number, nothing solid near the camera or where it is, the lamps lit and the same scene from the
// same seed, and stillness of the works in silence.
// A kind that has forms (proto/forms.js) is flown in each of them too, and in the moment two of them meet at the camera.
//   node voidgarden-proto-kinds.mjs [word ...]      (all five, one seed; KINDS_SEEDS=3,8,12 its seeds; KINDS_FORMS=ruin-ruin@0,... the forms, `none` for none)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const seeds = (process.env.KINDS_SEEDS ?? '8').split(',').map(Number);
/** Nothing solid within this of the camera, units; the samplers every browser grants a stage. */
const ROOM = 0.7;
/** How far round the camera solid things are looked for: more than the way to the nearest wall, so every kind has a figure. */
const LOOK = 14;
const SAMPLERS = 16;
/** So many runs at a time, at most: each is a process that fills one core and holds up to 0.9 GB. */
const SIDE_BY_SIDE = 4;

if (!process.env.KIND_CHECK) {
  const { KIND_HOSTS, isKindWord, hostOf, kindAsked, loadKind } = await import(`${VG}proto/kinds.js`);
  const { debugOf } = await import(`${VG}debug.js`);
  const { WORLD_KINDS, JOURNEY_KINDS, createModules } = await import(`${VG}worlds/index.js`);
  const all = Object.keys(KIND_HOSTS);
  assert.deepEqual([...all].sort(), ['cave', 'instrument', 'library', 'machine', 'sea2']);
  for (const word of all) {
    const q = `?theme=voidgarden&vg-debug=world:${word}`;
    assert.ok(isKindWord(`world:${word}`) && !isKindWord(word));
    assert.equal(kindAsked(q), word);
    assert.deepEqual(debugOf(q).unknown, [], `world:${word} is a known debug word`);
    assert.equal(debugOf(q).world, KIND_HOSTS[word], `world:${word} is shown in the place of ${KIND_HOSTS[word]}`);
    assert.equal(hostOf(word), KIND_HOSTS[word]);
    assert.ok(WORLD_KINDS.includes(KIND_HOSTS[word]));
    assert.ok(!WORLD_KINDS.includes(word) && !JOURNEY_KINDS.includes(word), `${word} is a place of its host's (proto/places.js), no world of its own`);
  }
  for (const word of WORLD_KINDS) assert.equal(debugOf(`?vg-debug=world:${word}`).world, word, 'the shipped worlds keep their words');
  assert.deepEqual(debugOf('?vg-debug=world:attic').unknown, ['world:attic']);
  assert.equal(debugOf('?theme=voidgarden')?.world ?? null, null);
  assert.equal(await loadKind('?theme=voidgarden'), null, 'with no word no kind is loaded');
  assert.equal(await loadKind(undefined), null);
  assert.ok(Object.values(createModules()).every((m) => m.drawn === undefined), 'with no word every world is the shipped one');
  const words = process.argv.length > 2 ? process.argv.slice(2) : all;
  let bad = 0;
  const asked = process.env.KINDS_FORMS?.split(',').filter((form) => form !== 'none') ?? null;
  /** The forms of a kind as they are asked for: each alone, and the bringing in of each by the one before it, all but at the camera. */
  const formsOf = async (word) => {
    const { default: kind } = await import(`${VG}proto/kind-${word}.js`);
    if (!kind.forms) return [];
    const names = Object.keys(kind.forms);
    return asked ?? names.flatMap((name, i) => [`${name}-${name}@0`, `${names.at(i - 1)}-${name}@0.98`]);
  };
  /** One kind in one form, or in none, in a process of its own: what it said goes out when it ends, so two never mix. */
  const run = ([word, form]) => new Promise((done) => {
    const own = spawn(process.execPath, [fileURLToPath(import.meta.url), word], { env: { ...process.env, KIND_CHECK: '1', KIND_FORM: form ?? '' }, timeout: 900000 }); // (some take five minutes on a busy computer)
    const said = { stdout: '', stderr: '' };
    for (const way of ['stdout', 'stderr']) own[way].setEncoding('utf8').on('data', (text) => { said[way] += text; });
    own.on('error', (e) => { said.stderr += e.stack; });
    own.on('close', (status, signal) => {
      process.stdout.write(said.stdout);
      if (status !== 0) { bad++; console.log(`FAIL ${word} ${form ?? ''}${signal ? `: stopped at the time limit (${signal})` : ''}\n${said.stderr.split('\n').slice(0, 14).join('\n')}`); }
      done();
    });
  });
  // the kinds alone first: each of them takes as long as several of its forms
  const forms = await Promise.all(words.map(formsOf));
  const waiting = [...words.map((word) => [word, null]), ...words.flatMap((word, i) => forms[i].map((form) => [word, form]))];
  const count = waiting.length;
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => { while (waiting.length) await run(waiting.shift()); }));
  assert.equal(bad, 0, `${bad} of ${count} runs of ${words.length} kinds fail`);
  console.log(`ok   ${words.length} drawn kinds in ${count} runs`);
} else {
  const [word] = process.argv.slice(2);
  const { sceneOf } = await import('./fixtures/kind-scene.mjs');
  const { distance, dot, sameAhead, sub } = await import('./fixtures/flown-scene.mjs');
  const { buildShaders, compileGlsl, createSoftGl } = await import('./fixtures/soft-gl.mjs');
  const form = process.env.KIND_FORM || null;
  const scene = await sceneOf(word, seeds[0], { words: form ? `,form:${form}` : '' });
  const { TUBE_SHOTS } = await import(`${VG}motion.js`);
  const { createPick } = await import(`${VG}proto/lights-pick.js`);
  // what the page itself remembers and what outlives a room: the song it heard, and which lights it had on (no look comes again soon)
  const forget = () => { ctx.score.reset(); ctx.stands = createPick(); };
  const { T, S, ctx } = scene;
  const mine = () => ctx.scene.children.filter((o) => o.material?.name?.startsWith('kind-'));
  assert.equal(scene.worlds.module.drawn, word);
  assert.equal(mine().length, scene.worlds.module.probe().made.objects.length);

  const size = { materials: 0, vertex: 0, fragment: 0, triangles: 0 };
  const page = {};
  for (const mesh of mine()) {
    const name = mesh.material.name;
    // (one renderer for all of them, as in a page: it keeps the text of a named function, so one that reads a uniform would read
    // another's or none in the next body)
    const built = buildShaders(T, S, mesh, ctx.camera, ctx.scene, [640, 360], T.GLSLNodeBuilder, page.gl);
    const gpu = buildShaders(T, S, mesh, ctx.camera, ctx.scene, [640, 360], T.WGSLNodeBuilder, page.gpu);
    page.gl = built.renderer;
    page.gpu = gpu.renderer;
    assert.ok(gpu.vertexShader.includes('fn main') && gpu.fragmentShader.includes('fn main'), `${name} builds for WebGPU`);
    compileGlsl(built.vertexShader, 'vertex');
    compileGlsl(built.fragmentShader, 'fragment');
    const samplers = (code) => (code.match(/uniform (highp )?[iu]?sampler/g) ?? []).length;
    assert.ok(samplers(built.vertexShader) + samplers(built.fragmentShader) <= SAMPLERS, `${name} keeps to ${SAMPLERS} samplers`);
    size.materials += 1;
    size.vertex += built.vertexShader.length;
    size.fragment += built.fragmentShader.length;
    size.triangles += ((mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3) * Math.max(1, mesh.count ?? 1);
  }

  // a pipeline made ahead is found again by its text: that must not depend on which of the kind's bodies is built first
  const textsOf = (list) => {
    let renderer;
    return new Map(list.map((mesh) => {
      const made = buildShaders(T, S, mesh, ctx.camera, ctx.scene, [640, 360], T.WGSLNodeBuilder, renderer);
      ({ renderer } = made);
      return [mesh.material.name, made.vertexShader + made.fragmentShader];
    }));
  };
  scene.build(seeds[0]);
  const texts = textsOf(mine());
  scene.build(seeds[0]);
  for (const [name, text] of textsOf(mine().reverse())) assert.ok(text === texts.get(name), `${name}: the same shader whichever is built first`);

  /** The nearest solid triangle to the camera now, and whether every vertex has a place. */
  const nearest = () => {
    ctx.scene.updateMatrixWorld(true);
    const eye = ctx.camera.position.toArray();
    const gl = createSoftGl({ T, S, width: 64, height: 36 });
    let best = Infinity;
    let what = 'nothing';
    for (const mesh of mine()) {
      if (mesh.material.transparent || mesh.material.name === 'kind-dome' || mesh.material.vertexNode) continue;
      const V = gl.vertices(mesh, ctx.camera, ctx.scene);
      const vary = V.prog.vs.outs.find((o) => /At$/.test(o.name));
      assert.ok(vary, `${mesh.material.name} hands its world place on`);
      const ix = mesh.geometry.index?.array ?? Uint32Array.from({ length: V.n }, (_, i) => i);
      const at = (i) => { const o = i * V.stride + 4 + vary.at; return [V.out[o], V.out[o + 1], V.out[o + 2]]; };
      for (let i = 0; i < V.inst; i++) {
        const pts = Array.from({ length: V.n }, (_, k) => at(i * V.n + k));
        assert.ok(pts.every((q) => q.every(Number.isFinite)), `${mesh.material.name} ${i} has a place`);
        for (let k = 0; k + 2 < ix.length; k += 3) {
          const t = [pts[ix[k]], pts[ix[k + 1]], pts[ix[k + 2]]];
          if ([0, 1, 2].some((d) => Math.min(t[0][d], t[1][d], t[2][d]) > eye[d] + LOOK || Math.max(t[0][d], t[1][d], t[2][d]) < eye[d] - LOOK)) continue;
          const d = distance(eye, ...t);
          if (d < best) { best = d; what = mesh.material.name; }
        }
      }
    }
    const { nan = 0 } = gl.bad;
    assert.equal(nan, 0, 'no bad number in a vertex');
    return { best, what };
  };

  // a body drawn from one side winds all its faces one way about their normals: one the other way would be a hole
  for (const mesh of mine()) {
    const { index, attributes: { position: P, normal: N } } = mesh.geometry;
    if (mesh.material.side !== T.FrontSide || !N) continue;
    const ways = new Set();
    for (let k = 0; k < index.count; k += 3) {
      const [i, j, l] = [0, 1, 2].map((d) => index.getX(k + d));
      const [p, q, r] = [i, j, l].map((v) => [P.getX(v), P.getY(v), P.getZ(v)]);
      const [u, v] = [sub(q, p), sub(r, p)];
      const n = [0, 1, 2].map((d) => u[(d + 1) % 3] * v[(d + 2) % 3] - u[(d + 2) % 3] * v[(d + 1) % 3]);
      const about = dot(n, [0, 1, 2].map((d) => N.getComponent(i, d) + N.getComponent(j, d) + N.getComponent(l, d)));
      if (Math.abs(about) > 1e-9) ways.add(Math.sign(about));
    }
    assert.equal(ways.size, 1, `${mesh.material.name}: every face is wound one way`);
  }

  const said = [];
  let low = Infinity;
  for (const seed of seeds) {
    // (in a form of its own two shots: voidgarden-forms3.mjs flies every one through all of them)
    for (const shot of form ? [TUBE_SHOTS[0], TUBE_SHOTS.at(-1)] : TUBE_SHOTS) {
      scene.force = { shot };
      scene.build(seed);
      const { s, kit, made } = scene.worlds.module.probe();
      let reach = 0;
      for (let stop = 0; stop < (form ? 1 : 2); stop++) {
        scene.fly(6.5, {
          each: (rig, t) => {
            const at = [s.x - s.path(s.z) - s.axisX, s.y - s.axisY, s.z];
            assert.ok(at.every(Number.isFinite));
            assert.ok(!made.solid(...at), `${word} seed ${seed} shot ${shot} t=${t.toFixed(1)}: nothing stands where the camera is (${at.map((v) => v.toFixed(1))})`);
            for (const v of [...kit.lampAt, ...kit.lampOf, ...kit.beamAt]) assert.ok(v.toArray().every(Number.isFinite), 'every lamp has a place and a colour');
            reach = Math.max(reach, Math.abs(at[0]));
          },
        });
        const { best, what } = nearest();
        assert.ok(best > ROOM, `${word} seed ${seed} shot ${shot}: ${what} is ${best.toFixed(2)} from the camera`);
        if (best < low) { low = best; said[0] = what; }
      }
    }
  }

  assert.ok(low < LOOK, `${word}: something solid was measured`);

  // the picture: no bad number, neither black nor white, and the same from the same seed
  // (as a page opens: with nothing heard yet)
  const picture = () => { scene.force = null; forget(); scene.build(seeds[0]); scene.fly(5); return scene.draw(96, 54); };
  const a = picture();
  assert.deepEqual(Object.fromEntries(Object.entries(a.bad).filter(([, v]) => v)), {}, 'no bad number in the picture');
  const level = a.rgb8.reduce((n, v) => n + v, 0) / a.rgb8.length;
  assert.ok(level > 12 && level < 190, `the picture has light and dark (mean ${level.toFixed(0)})`);
  const b = picture();
  assert.ok(a.rgb8.every((v, i) => v === b.rgb8[i]), 'the same seed is the same scene');
  if (form) {
    console.log(`ok   ${word} ${form}: ${size.materials} materials, ${(size.triangles / 1000).toFixed(0)}k triangles, light ${level.toFixed(0)}, nearest ${low.toFixed(1)} (${said[0]})`);
    process.exit(0);
  }

  // made ahead and then shown: the meshes the compile saw are the ones drawn, and all of it starts from rest whatever the twin was
  // handed, so the picture is the one of a place built where it is shown
  ctx.land = { warmWorld: () => [], releaseWorld() {}, applyWorld() {}, sync() {} };
  await sameAhead(scene, word, { from: 'space', seed: seeds[0], forget, mine });
  delete ctx.land;
  scene.build(seeds[0]);
  scene.fly(5);

  // silence: the bands and the works come to rest
  scene.fly(4, { silent: true });
  const { kit } = scene.worlds.module.probe();
  assert.ok(kit.m.x.every((v) => Math.abs(v) < 0.02) && Math.abs(kit.m.swing) < 0.05, 'the bands come to rest in silence');
  const turn = kit.m.turn;
  scene.fly(1, { silent: true });
  assert.ok(Math.abs(kit.m.turn - turn) < 1e-3, 'the works stand still in silence');

  // Motion Still and reduced motion (the level is 0): the track plays on, and no hit, band or flash answers it
  scene.build(seeds[0]);
  scene.fly(3);
  scene.fly(3, { light: 0 });
  const held = scene.worlds.module.probe();
  let flash = 0;
  const steps = held.kit.m.turn;
  scene.fly(4, { light: 0, each: () => { flash = Math.max(flash, held.kit.m.swing, held.kit.m.snare); } });
  assert.ok(flash < 0.02, `no flash at Motion Still (${flash.toFixed(3)})`);
  assert.ok(Math.abs(held.kit.m.turn - steps) < 1e-3, 'the works stand still at Motion Still');
  // what a visit makes for itself goes with it: the same place a second time holds no table more
  const tables = new Set();
  const { set } = Object.getOwnPropertyDescriptor(T.Texture.prototype, 'needsUpdate');
  Object.defineProperty(T.Texture.prototype, 'needsUpdate', { configurable: true, set(v) { if (v) tables.add(this); set.call(this, v); } });
  const { dispose } = T.Texture.prototype;
  T.Texture.prototype.dispose = function free() { tables.delete(this); dispose.call(this); };
  // (a visit may begin in another form than the last one of its seed did, and a form has tables of its own: visits of one seed to the same forms are compared)
  const visits = [0, 1, 0, 1, 0, 1, 0].map((i) => { scene.build(seeds[0] + i); scene.fly(0.2); return [`${i}:${Object.keys(scene.worlds.module.probe().made?.of ?? {}).join('+')}`, tables.size]; });
  const again = new Map();
  for (const [forms, held] of visits.slice(2)) {
    assert.equal(held, again.get(forms) ?? held, `${word}: the tables held after each visit: ${visits.join(' ')}`);
    again.set(forms, held);
  }
  assert.ok(again.size < 5, `${word}: a form came twice`);
  console.log(`ok   ${word}: ${size.materials} materials, ${(size.vertex / 1000).toFixed(0)}k + ${(size.fragment / 1000).toFixed(0)}k of shader text, ${(size.triangles / 1000).toFixed(0)}k triangles, nearest ${low.toFixed(1)} (${said[0]})`);
}
