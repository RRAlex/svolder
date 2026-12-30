# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's folding ground (layers/fold.js, tsl/fold.js) in a browser, on a city visit that folds. The bent copies put
on while the land is flat draw what the layers' own materials draw; a fold held at three angles draws, repeats to the pixel
and comes out the same after another scene; the towers stand on the screen where the CPU's twin of the bend puts them (the
shaders' bend is that function); a live build and its drop link no program, end flat, and the next scene has no bent copy
left. A cell is one engine at one tier, software renderer. Usage: python3 voidgarden_fold.py chromium|firefox [webgl2,webgpu]"""
import sys

import common
import voidgarden_base as vb
from voidgarden_base import BOOT, check, done, engine

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
# the shared hook, and the programs the renderer links counted
HOOK = vb.PAGE_HOOK.replace('csp: [] };', 'csp: [], links: 0 };') + """
for (const [proto, names] of [[globalThis.WebGL2RenderingContext?.prototype, ['linkProgram']],
  [globalThis.GPUDevice?.prototype, ['createRenderPipeline', 'createRenderPipelineAsync']]]) {
  for (const name of names) {
    const was = proto?.[name];
    if (was) proto[name] = function (...a) { window.__vg.links++; return was.apply(this, a); };
  }
}"""

CASES = """(async () => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createRig } = await import(base + 'motion.js');
  const { foldMatrix } = await import(base + 'layers/fold-plan.js');
  const { MAST } = await import(base + 'layers/city-plan.js');
  const W = 640, H = 360, SEED = 228;
  const out = {};
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  out.tier = gpu.tier;
  const { T } = gpu;
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return x.getImageData(0, 0, W, H).data; };
  const differ = (a, b, i, least) => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > least;
  const changed = (a, b, least = 24) => { let n = 0; for (let i = 0; i < W * H * 4; i += 4) if (differ(a, b, i, least)) n++; return n / (W * H); };
  const bytes = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
  const budget = { grit: false, bloom2: false, q: 1, wfx: true, water: 1, sky: 1, det: 1, rings: 1, flora: 1, post: 1, hero: 1, scale: 1, back: 1, drift: 0, vjfx: true, lenses: 0 };
  const palette = ['#7fe0ff', '#ff7a4d', '#ffd24d', '#0b1a1f', '#c04dff'];
  const layers = createLayers(gpu, { seed: SEED, kind: 'ground', centre: 'sphere' });
  const { ctx } = layers;
  const [fold, city, land] = ['fold', 'city', 'land'].map((name) => layers.list.find((l) => l.name === name));
  layers.setOff(['lens', 'coverlens', 'veil', 'flash', 'objects', 'cover', 'atmosphere']);
  const rigOf = (seed) => { const rig = createRig({ seed }); for (let i = 0; i < 40; i++) rig.step(1 / 30, { motion: 'full', features: {}, cues: {}, director: { seed }, events: [], aspect: W / H, terrain: ctx.terrain ?? undefined }); return rig; };
  let rig = rigOf(SEED);
  const show = (over) => layers.update({ t: 3, dt: 0, cam: rig.cam, u: { ...rig.u, colRate: 1, fade: 1, light: 1, loud: 0.5 }, budget, palette, seed: SEED, events: [], director: { seed: SEED, section: 'groove', beat: 400, bpm: 120, hits: [0, 0, 0], groove: { kick: 0, snare: 0, hat: 0, energy: 0.5, bar: 0, down: 0 } }, section: 'groove', cues: {}, ...over });
  // (twice: the land takes the centre piece's light a frame after it is placed)
  const still = (share, seed = SEED) => { layers.build(seed); fold.hold(share); show({ whole: true, seed }); show({ whole: true, seed }); layers.draw(); layers.draw(); return grab(); };
  const turnOf = () => fold.probe().state.turn;

  // stills
  still(0.2);
  await gpu.compile(ctx.scene, ctx.camera);
  out.held = {};
  for (const share of [0.25, 0.6, 1]) {
    const on = still(share);
    const turn = turnOf();
    show({ whole: true }); layers.draw(); layers.draw();
    const again = bytes(on, grab());
    // where the twin puts the towers against where the picture has them
    city.object.visible = false; layers.draw(); layers.draw();
    const off = grab();
    city.object.visible = true;
    // the ground itself is there and lit: a picture without it is another one
    land.object.visible = false; layers.draw(); layers.draw();
    const ground = changed(on, grab());
    land.object.visible = true;
    const cam = ctx.camera;
    const boxes = [];
    const m = new T.Matrix4();
    const p = new T.Vector3();
    for (const t of city.towers()) {
      m.fromArray(foldMatrix(cam.position, { turn, waveR: 0, waveH: 0 }, t.x, t.z));
      let x0 = 9e9, x1 = -9e9, y0 = 9e9, y1 = -9e9, ahead = 0;
      for (let i = 0; i < 8; i++) {
        const u = (i & 1 ? 0.62 : -0.62) * t.w, v = (i & 2 ? 0.62 : -0.62) * t.d;
        p.set(t.x + u * Math.cos(t.turn) + v * Math.sin(t.turn), t.base + (i & 4 ? t.h * MAST : 0), t.z - u * Math.sin(t.turn) + v * Math.cos(t.turn)).applyMatrix4(m).applyMatrix4(cam.matrixWorldInverse);
        if (p.z > -0.3) continue;
        ahead++;
        p.applyMatrix4(cam.projectionMatrix);
        x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      }
      if (ahead === 8) boxes.push([(x0 * 0.5 + 0.5) * W - 4, (x1 * 0.5 + 0.5) * W + 4, (0.5 - y1 * 0.5) * H - 4, (0.5 - y0 * 0.5) * H + 4]);
      else if (ahead > 0) boxes.push([0, 0, 0, 0]);
    }
    let all = 0, inside = 0, covered = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const isIn = boxes.some((b) => x >= b[0] && x <= b[1] && y >= b[2] && y <= b[3]);
      if (isIn) covered++;
      if (!differ(on, off, (y * W + x) * 4, 60)) continue;
      all++;
      if (isIn) inside++;
    }
    out.held[share] = { turn, share: all / (W * H), inside: inside / Math.max(1, all), boxes: covered / (W * H), again, ground };
  }
  const first = still(0.6);
  still(0.6, 225);
  out.rebuilt = bytes(first, still(0.6));
  fold.hold(null);

  // live: a build of eight bars and its drop
  rig = rigOf(SEED);
  layers.build(SEED, 'ground');
  const turn = () => new Promise((r) => setTimeout(r, 0));
  let beat = 400;
  let lifted = 0;
  const step = (dt, part, pending = null) => {
    const was = Math.floor(beat);
    beat += dt * 2;
    const events = Math.floor(beat) !== was ? [{ type: 'beat', beat: Math.floor(beat) }] : [];
    show({ t: beat / 2, dt, looping: true, events, director: { seed: SEED, section: part, pending, beat, bpm: 120 }, section: part,
      vj: null, live: { silent: false } });
    lifted = Math.max(lifted, turnOf());
  };
  ctx.drawn = true;
  step(0.02, 'groove'); layers.draw();
  await gpu.compile(ctx.scene, ctx.camera);
  for (let i = 0; i < 3000; i++) { if (fold.probe().worn && city.state.ready) break; step(0, 'groove'); await new Promise((r) => setTimeout(r, i < 70 ? 0 : 200)); }
  out.live = { worn: fold.probe().worn, racks: fold.probe().racks, compiles: fold.probe().compiles };
  // the copies on a flat land against the layers' own (the streets not lit yet)
  for (let i = 0; i < 20; i++) step(0.1, 'groove');
  fold.probe().nodes.uni.town.value = 0;
  layers.draw(); layers.draw();
  const dressed = grab();
  const racks = fold.racks().filter((r) => r.worn);
  for (const r of racks) r.mesh.material = r.own;
  ctx.land.dropMelt();
  layers.draw(); layers.draw();
  out.live.flat = changed(dressed, grab());
  for (const r of racks) r.mesh.material = r.worn.material;
  step(0, 'groove');
  layers.draw(); layers.draw();
  const links = window.__vg.links;
  while (Math.floor(beat / 4) === Math.floor((beat + 0.2) / 4)) step(0.1, 'groove');
  for (let i = 0; i < 175; i++) { step(0.1, 'build'); if (i % 25 === 0) { layers.draw(); await turn(); } }
  out.live.lifted = lifted;
  out.live.phase = fold.probe().state.phase;
  const up = (layers.draw(), layers.draw(), grab());
  for (let i = 0; i < 30 && fold.probe().state.phase === 'rise'; i++) step(0.1, 'build', 'drop');
  out.live.snap = fold.probe().state.phase;
  for (let i = 0; i < 40; i++) { step(0.03, 'drop'); if (i % 8 === 0) { layers.draw(); await turn(); } }
  for (let i = 0; i < 40; i++) step(0.1, 'drop');
  layers.draw(); layers.draw();
  out.live.after = turnOf();
  out.live.change = changed(up, grab());
  out.live.linked = window.__vg.links - links;
  // the next scene
  layers.build(42, 'ground');
  step(0.1, 'groove'); layers.draw(); await turn();
  let left = 0;
  ctx.scene.traverse((o) => { if (o.material?.contextNode) left++; });
  out.live.left = left;
  out.live.copies = fold.probe().copies;
  await gpu.compile(ctx.scene, ctx.camera);
  layers.dispose();
  out.csp = window.__vg.csp.concat(window.__vg.logs);
  return out;
})"""


def main():
    daemon = common.Daemon('gungnir2-v2', host='fake')
    try:
        for cell in CELLS:
            b = vb.make_cell(cell, size=(1000, 700), hook=HOOK)
            try:
                b.goto(f'{daemon.url}?theme=paper&vg-debug=fold:on', settle=1.0)
                b.page(BOOT)
                got = vb.poll_cases(b, CASES + '()', 'cases', 1100.0, retry='silent')
                check(f'[{cell}] the tier is {cell}', got['tier'] == cell, got['tier'])
                for share, h in got['held'].items():
                    print(f'info [{cell}] held at {share}: {h}')
                    check(f'[{cell}] a_held_fold_draws at {share}', h['turn'] > 0.5 and h['share'] > 0.02, h)
                    check(f'[{cell}] the_ground_draws at {share}', h['ground'] > 0.05, h)
                    check(f'[{cell}] the_towers_are_where_the_twin_puts_them at {share}', h['inside'] > 0.93, h)
                    check(f'[{cell}] a_frame_repeats at {share}', h['again'] == 0, h)
                check(f'[{cell}] a_still_is_deterministic', got['rebuilt'] == 0, got['rebuilt'])
                live = got['live']
                print(f'info [{cell}] live: {live}')
                check(f'[{cell}] the_copies_are_put_on', live['worn'] and live['racks'] >= 8, live)
                check(f'[{cell}] on_a_flat_land_they_draw_the_same', live['flat'] < 0.02, live)
                check(f'[{cell}] a_build_folds_and_the_drop_snaps', live['lifted'] > 2.7 and live['snap'] == 'snap' and live['after'] == 0, live)
                check(f'[{cell}] nothing_is_made_during_it', live['linked'] == 0, live)
                check(f'[{cell}] the_next_scene_has_none_of_it', live['left'] == 0 and live['copies'] == 0, live)
                check(f'[{cell}] no errors', not got['csp'], got['csp'])
            finally:
                b.close()
    finally:
        daemon.stop()
    done(f'voidgarden_fold.py {engine}')


main()
