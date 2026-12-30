# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's city (layers/city.js) in a browser, over the sky world, the ground and the mirror world: it draws (the
picture changes with it, a share of pixels not a trace), a frame repeats to the pixel, a still built again after another
is the same (sky and ground), and disposing it frees the geometries it made. Over the ground also: the first live frame
with reflections links no program, the reflections change the picture, a camera put inside a tower sees past it, and
quick world changes, each while the last one's programs are still being linked, leave no geometry behind (the page links beside
its frames, as on a graphics card: the software renderer does it in the call). A cell is one engine at one tier (voidgarden_veils.py), software renderer.
Usage: python3 voidgarden_city.py chromium|firefox [webgl2,webgpu]"""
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
}
{
  // a program is done `linkMs` after its link began, and a deleted one is never said to be (KHR_parallel_shader_compile)
  const DONE = 0x91B1, vg = window.__vg, proto = WebGL2RenderingContext.prototype, began = new Map(), gone = new WeakSet();
  const { getExtension, linkProgram, deleteProgram, getProgramParameter } = proto;
  vg.linkMs = 0;
  vg.linking = () => [...began.values()].filter((at) => performance.now() - at < vg.linkMs).length;
  proto.getExtension = function (name) { return getExtension.call(this, name) ?? (name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: DONE } : null); };
  proto.linkProgram = function (p) { began.set(p, performance.now()); return linkProgram.call(this, p); };
  proto.deleteProgram = function (p) { gone.add(p); began.delete(p); return deleteProgram.call(this, p); };
  proto.getProgramParameter = function (p, what) {
    if (what === DONE) return gone.has(p) ? null : performance.now() - (began.get(p) ?? 0) >= vg.linkMs;
    began.delete(p);
    return getProgramParameter.call(this, p, what);
  };
}"""

CASES = """(async () => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu, isCompiling } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createRig } = await import(base + 'motion.js');
  const W = 640, H = 360;
  const out = {};
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return x.getImageData(0, 0, W, H).data; };
  const changed = (a, b) => { let n = 0; for (let i = 0; i < W * H * 4; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) n++; return n / (W * H); };
  out.tier = gpu.tier;
  for (const [kind, seed] of [['sky', 3], ['ground', 21], ['mirror', 7]]) {
    const layers = createLayers(gpu, { seed, kind, world: kind });
    const city = layers.list.find((l) => l.name === 'city');
    const rig = createRig({ seed });
    const budget = { grit: false, bloom2: true, q: 1, wfx: true, water: 1, sky: 1, det: 1, rings: 1, flora: 1, post: 1, hero: 1, scale: 1, back: 1, drift: 0, vjfx: false, lenses: 0 };
    layers.setOff(['lens', 'coverlens', 'marks', 'veil', 'flash', 'objects', 'cover']);
    layers.build(seed);
    for (let i = 0; i < 40; i++) rig.step(1 / 30, { motion: 'full', features: {}, cues: {}, director: { seed }, events: [], aspect: W / H, terrain: layers.ctx.terrain ?? undefined });
    const frame = () => layers.update({ t: 3, dt: 0, whole: true, cam: rig.cam, u: { ...rig.u, colRate: 1, fade: 1 }, budget, palette: ['#7fe0ff', '#ff7a4d', '#ffd24d', '#0b1a1f', '#c04dff'], seed, events: [], director: { seed, section: 'groove' }, section: 'groove', cues: {} });
    frame();
    await gpu.compile(layers.ctx.scene, layers.ctx.camera);
    frame(); layers.draw(); layers.draw();
    const on = grab();
    frame(); layers.draw(); layers.draw();
    const again = grab();
    // another still, then the first one's seed again (the mirror world's own stills differ in 0.2 % of their bytes without a city)
    let differs = null;
    if (kind !== 'mirror') {
      layers.build(seed + 1); frame(); layers.draw();
      layers.build(seed); frame(); layers.draw(); layers.draw();
      const rebuilt = grab();
      differs = 0;
      for (let i = 0; i < on.length; i++) if (on[i] !== rebuilt[i]) differs++;
    }
    city.object.visible = false; layers.draw(); layers.draw();
    const off = grab();
    city.object.visible = true;
    const before = gpu.renderer.info.memory.geometries;
    city.dispose();
    out[kind] = { share: changed(on, off), repeat: changed(on, again), differs, towers: city.state.towers, freed: before - gpu.renderer.info.memory.geometries };
    layers.dispose();
  }
  out.live = await (async () => {
    const layers = createLayers(gpu, { seed: 21, kind: 'ground' });
    const city = layers.list.find((l) => l.name === 'city');
    const rig = createRig({ seed: 21 });
    const budget = { grit: false, bloom2: true, q: 1, wfx: true, water: 1, sky: 1, det: 1, rings: 1, flora: 1, post: 1, hero: 1, scale: 1, back: 1, drift: 0, vjfx: false, lenses: 0 };
    layers.setOff(['lens', 'coverlens', 'marks', 'veil', 'flash', 'objects', 'cover', 'atmosphere']);
    layers.build(21, 'ground');
    for (let i = 0; i < 40; i++) rig.step(1 / 30, { motion: 'full', features: {}, cues: {}, director: { seed: 21 }, events: [], aspect: W / H, terrain: layers.ctx.terrain ?? undefined });
    const frame = (dt, over = {}) => layers.update({ t: 3, dt, cam: rig.cam, u: { ...rig.u, colRate: 1, fade: 1 }, budget: { ...budget, ...over }, palette: ['#7fe0ff', '#ff7a4d', '#ffd24d', '#0b1a1f', '#c04dff'], seed: 21, events: [], director: { seed: 21, section: 'groove' }, section: 'groove', cues: {} });
    const turn = () => new Promise((r) => setTimeout(r, 0));
    frame(0);
    await gpu.compile(layers.ctx.scene, layers.ctx.camera);
    for (let i = 0; i < 600 && !city.state.ready; i++) { await new Promise((r) => setTimeout(r, 100)); }
    // rising: the reflections are not shown yet
    frame(0.1); layers.draw(); layers.draw();
    const early = city.state.reflecting;
    const links = window.__vg.links;
    for (let i = 0; i < 20; i++) frame(0.1);
    layers.draw(); layers.draw();
    const linked = window.__vg.links - links;
    frame(0); layers.draw(); layers.draw();
    const wet = grab();
    const reflecting = city.state.reflecting;
    frame(0, { water: 0.5 }); layers.draw(); layers.draw();
    const dry = grab();
    // the eye put inside the nearest tower
    const near = city.towers().filter((t) => t.h > 8).sort((a, b) => Math.abs(a.z - rig.cam.z + 14) - Math.abs(b.z - rig.cam.z + 14))[0];
    const eye = { ...rig.cam, x: near.x, y: near.base + near.h * 0.5, z: near.z, anchorZ: near.z, lookX: near.x, lookY: near.base + near.h * 0.5, lookZ: near.z - 30 };
    Object.assign(rig.cam, eye);
    frame(0); layers.draw(); layers.draw();
    const inside = grab();
    city.object.visible = false; layers.draw(); layers.draw();
    const bare = grab();
    city.object.visible = true;
    // quick world changes, each in the middle of the compile the last one began
    const kinds = ['sky', 'ground', 'sky', 'ground', 'sky', 'ground', 'sky'];
    window.__vg.linkMs = 300;
    let caught = 0;
    for (const kind of kinds) {
      layers.build(21, kind); frame(0.1); await turn();
      for (let i = 0; i < 300 && isCompiling(gpu.renderer) && !window.__vg.linking(); i++) await new Promise((r) => setTimeout(r, 10));
      if (window.__vg.linking()) caught++;
    }
    city.dispose();
    for (let i = 0; i < 300 && isCompiling(gpu.renderer); i++) await new Promise((r) => setTimeout(r, 100));
    window.__vg.linkMs = 0;
    await gpu.compile(layers.ctx.scene, layers.ctx.camera);
    layers.dispose();
    return { early, reflecting, linked, caught, wet: changed(wet, dry), inside: changed(inside, bare) };
  })();
  out.left = gpu.renderer.info.memory.geometries;
  out.csp = window.__vg.csp.concat(window.__vg.logs);
  return out;
})"""


def main():
    daemon = common.Daemon('gungnir2-v2', host='fake')
    try:
        for cell in CELLS:
            b = vb.make_cell(cell, size=(1000, 700), hook=HOOK)
            try:
                b.goto(f'{daemon.url}?theme=paper&vg-debug=city:on', settle=1.0)
                b.page(BOOT)
                got = vb.poll_cases(b, CASES + '()', 'cases', 900.0, retry='silent')
                check(f'[{cell}] the tier is {cell}', got['tier'] == cell, got['tier'])
                for kind in ('sky', 'ground', 'mirror'):
                    g = got[kind]
                    print(f'info [{cell}] {kind}: {g}')
                    check(f'[{cell}] the_city_draws over the {kind}', g['towers'] > 10 and g['share'] > 0.01, g)
                    check(f'[{cell}] a_frame_repeats over the {kind}', g['repeat'] == 0, g)
                    if kind != 'mirror':
                        check(f'[{cell}] a_still_is_deterministic over the {kind}: built again after another seed, no byte differs', g['differs'] == 0, g)
                    check(f'[{cell}] dispose_frees over the {kind}', g['freed'] >= 6, g)
                live = got['live']
                print(f'info [{cell}] live: {live}, geometries left {got["left"]}')
                check(f'[{cell}] reflections_were_made_ahead', not live['early'] and live['reflecting'] and live['linked'] == 0, live)
                check(f'[{cell}] the_reflections_show', live['wet'] > 0.002, live)
                check(f'[{cell}] a_tower_gives_way_to_the_eye', live['inside'] < 0.35, live)
                check(f'[{cell}] quick_world_changes_leave_nothing', got['left'] <= 3 and (cell != 'webgl2' or live['caught'] > 0), [got['left'], live['caught']])
                check(f'[{cell}] no errors', not got['csp'], got['csp'])
            finally:
                b.close()
    finally:
        daemon.stop()
    done(f'voidgarden_city.py {engine}')


main()
