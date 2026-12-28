# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's fire and flyers objects in a browser, drawn on the software renderer:
each new kind kept in view by `obj:<name>` (the plan's force) puts lights on the screen and changes the picture
against the layer switched off, the flock is drawn by the flyers module, a Calm frame still draws, and a kind that is
not showing puts nothing on the screen. The pixel cases compare two 480 x 300 readbacks, never golden images and never a
frame rate; a kind must read at the default camera, so at least 150 pixels change by more than 24 of 255 against
the layer off (the smallest, the paper planes, change 330, whatever colours the scene has).
A cell is one engine at one tier (as voidgarden_content.py).
Usage: python3 voidgarden_fire_flyers.py chromium|firefox [webgl2,webgpu]"""
import base64
import os
import sys

import common
import voidgarden_base as vb
from voidgarden_base import BOOT, check, done, engine

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')


CASES = vb.page_js("""(async () => {
  __IMPORTS__
  const W = 480, H = 300;
  __GPU__
  const out = { tier: gpu.tier, kinds: {} };
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0 };
  const cam = { x: 0, y: 7, z: 0, lookX: 0, lookY: 4, lookZ: -34, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  let calm = 0;
  const beatsOf = (t, dt) => {
    const b = Math.floor(t * 2);
    if (dt <= 0 || b <= lastBeat) return [];
    lastBeat = b;
    return [{ type: 'beat', beat: b, bpm: 120 }];
  };
  let lastBeat = Math.floor(3 * 2);
  // a beat event on each whole beat of a running step (120 bpm), none on a still's draw
  const frame = (t, dt) => ({ t, dt, cam, events: beatsOf(t, dt), u: { ...baseU, calm }, budget: { grit: true, bloom2: true, q: 1 },
    palette: ['#7fe0ff', '#ff7a4d'], seed: 7, section: 'build',
    director: { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: t * 2, bpm: 120, hits: [3, 1, 0], section: 'build' } });
  const rest = () => new Promise((r) => setTimeout(r, 0));
  const layers = createLayers(gpu, { seed: 7 });
  layers.update(frame(3, 0));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return x.getImageData(0, 0, W, H).data; };
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const clear = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 24) n += 1; return n; };
  const ob = layers.list.find((l) => l.name === 'objects');
  let t = 3;
  const run = async (kind, secs) => {
    ob.probe().plan.force(kind, true);
    let most = 0;
    for (let i = 0; i < secs * 10; i++) { t += 0.1; layers.update(frame(t, 0.1)); most = Math.max(most, ob.probe().shown.lights + ob.probe().shown.puffs); }
    let best = 0; let seen = 0; let shot = ''; let shotLights = -1;
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < 12; i++) { t += 0.1; layers.update(frame(t, 0.1)); }
      layers.update(frame(t, 0)); layers.draw(); const on = grab();
      const lit = ob.probe().shown.lights; if (lit > shotLights) { shotLights = lit; shot = canvas.toDataURL('image/png'); } await rest();
      layers.setOff(['objects']); layers.update(frame(t, 0)); layers.draw(); const off = grab(); await rest(); layers.setOff([]);
      best = Math.max(best, diff(on, off)); seen = Math.max(seen, clear(on, off));
    }
    return { most, kept: ob.probe().plan.moments().includes(kind), diff: best, seen, shot };
  };
  for (const kind of ['fireworks', 'fountains', 'geysers', 'torches', 'drones', 'fireflies', 'mantas', 'paperplanes', 'balloons', 'flock']) {
    out.kinds[kind] = await run(kind, 9);
  }
  calm = 1;
  out.calm = await run('balloons', 6);
  calm = 0;
  ob.probe().plan.force(null);
  layers.setOff([]);
  layers.dispose();
  out.csp = window.__vg.csp;
  return out;
})()""")


def make(cell):
    return vb.make_cell(cell, (640, 400))


def run_cases(b):
    return vb.poll_cases(b, CASES, 'pf', 900.0)


def cases(b, cell):
    got = run_cases(b)
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    shots = os.environ.get('VG_SHOTS')
    for kind, r in got['kinds'].items():
        if shots:
            with open(f'{shots}/{kind}-{cell}.png', 'wb') as f:
                f.write(base64.b64decode(r['shot'].split(',', 1)[1]))
        check(f'[{cell}] {kind}: kept, puts {r["most"]} sprites on the screen and changes {r["seen"]} pixels clearly '
              f'against the layer off ({r["diff"]:.2f})', r['kept'] and r['most'] >= 8 and r['seen'] >= 150, r)
    c = got['calm']
    check(f'[{cell}] a Calm frame still draws ({c["most"]} sprites, diff {c["diff"]:.2f})', c['most'] >= 8 and c['diff'] > 0.005, c)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        # no mood over the scene: the seed's own (blacklight) dims the small lights the cases measure
        b.goto(f'{d.url}?theme=paper&vg-debug=atmo:none', settle=1.0)
        b.page(BOOT)
        cases(b, cell)
        vb.clean_log(b, cell)
    finally:
        vb.end_cell(b, d)


for cell in CELLS:
    one_cell(cell)
done(f'voidgarden_fire_flyers.py {engine}')
