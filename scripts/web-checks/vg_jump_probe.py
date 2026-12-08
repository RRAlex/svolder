# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The longest frame around a journey's jump, per journey and tier on SwiftShader (640x360): a measuring
tool, not a check. A frame is the gap in ms between the page's `step` events with the scene held at its
top budget step; a journey is forced with `vg-debug=journey:<kind>`, and the gaps are read from its start
to its landing. Each journey runs on both tiers (WebGL2 in a stock Chromium, WebGPU with the SwiftShader
flags). Writes `{ "<journey>": { "<tier>": { "median_gap_ms", "max_gap_ms" } } }` to `--out`; the
`jump_gap_ms` of the step that carries the jump (and the window around it), the start frame's and the prepare
frame's (`prepare_gap_ms`: the step that asks for the next world, and the two after it) are added, and the median and
max gap of the lead (the steps between the prepare and the switch).

    python3 scripts/web-checks/vg_jump_probe.py --journeys approach dissolve --out jump.json

`--counts` counts the work instead of its time: WebGL2 `createProgram`, `createTexture`, `createFramebuffer` and
texture uploads, WebGPU `createRenderPipeline(Async)`, `createShaderModule`, `createTexture` (a render
attachment counts as a target) are counted per step, and the row gets `work`: the counts made from the step
before the switch's to the third after it (`work_per_step`: each of those steps, `work_lead`: from the prepare to
the switch), per counter.

`--web <dir>` serves another tree's web files (give that tree's daemon as SVOLDERD). `--port` names the
daemon's loopback port (default: a free one); never 8737/8738/8747."""
import argparse
import json
import os
import statistics
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument('--journeys', nargs='+', default=['approach', 'dissolve', 'glyph-rise', 'dive', 'climb', 'flip'],
                help='journey kinds (default: approach dissolve glyph-rise dive climb flip)')
ap.add_argument('--tiers', nargs='+', default=['webgl2', 'webgpu'], choices=['webgl2', 'webgpu'],
                help='tiers to run (default: both)')
ap.add_argument('--out', help='write the JSON here')
ap.add_argument('--web', default=os.path.join(os.path.dirname(os.path.dirname(HERE)), 'bins/svolderd/web'),
                help="the web dir to serve (default: this repo's)")
ap.add_argument('--port', type=int, help="the daemon's loopback port (default: a free one)")
ap.add_argument('--stacks', action='store_true', help="with --counts: print the render object (name, type, parent chain, material, visibility) of each pipeline the renderer made in the switch window")
ap.add_argument('--counts', action='store_true', help='add the work counts of the switch window (see above)')
args = ap.parse_args()
os.environ['SMOKE_WEB'] = os.path.abspath(args.web)
sys.path.insert(0, HERE)
import common  # noqa: E402

if args.port:
    common.free_port = lambda: args.port
FLAGS = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader',
         '--use-angle=swiftshader']
BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""
D = '__core.theme.driver'
# the renderer's pipeline maker, wrapped from the page: each call records the step it ran in and the render object
OBJ = """(() => { const r = __core.theme.driver.layerCtx().gpu.renderer; window.__objs = [];
  const make = r.backend.createRenderPipeline; const chain = (o) => { const c = []; for (; o && c.length < 6; o = o.parent) c.push((o.name || o.type)); return c.join('<'); };
  r.backend.createRenderPipeline = function (ro, ...rest) { const o = ro.object, m = ro.material;
    window.__objs.push({ at: (window.__rec || []).length, name: o.name || '', type: o.type, chain: chain(o.parent), visible: o.visible,
      material: m.type + (m.name ? ':' + m.name : ''), transparent: m.transparent, side: m.side, depthWrite: m.depthWrite, depthTest: m.depthTest, blending: m.blending, count: o.count ?? null,
      geometry: o.geometry?.type, order: o.renderOrder, layers: o.layers.mask });
    return make.call(this, ro, ...rest); }; return 1; })()"""
REC = """(() => { window.__rec = []; let last = null;
  window.__vgSteps.addEventListener('step', (e) => { const s = e.detail, V = s.vj; const at = e.timeStamp;
    const gap = last === null ? 0 : at - last; last = at;
    window.__rec.push({ gap, c: window.__cnt ? { ...window.__cnt } : null, j: V.journey.kind, k: V.journey.k, wk: s.director.worldKind,
      ev: (s.events || []).map((x) => x.type + (x.jump ? ':jump' : '')) }); }); return 1; })()"""
# the page's step emitter is the first non-window EventTarget given a `step` listener
PRELOAD = '''(() => { const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opt) {
    if (type === 'step' && this !== window && this !== document && !window.__vgSteps) window.__vgSteps = this;
    return add.call(this, type, fn, opt); }; })();'''
COUNT = '''(() => { const c = window.__cnt = {};
  const wrap = (proto, names, key) => { if (!proto) return; for (const k of names) { const o = proto[k]; if (!o) continue;
    proto[k] = function (...a) { const n = key(k, a); c[n] = (c[n] || 0) + 1;
      return o.apply(this, a); }; } };
  const gl = (typeof WebGL2RenderingContext !== 'undefined') ? WebGL2RenderingContext.prototype : null;
  wrap(gl, ['createProgram', 'createFramebuffer', 'createTexture', 'texImage2D', 'texStorage2D', 'texSubImage2D', 'texImage3D', 'createRenderbuffer'], (k) => 'gl.' + k);
  const gpu = (typeof GPUDevice !== 'undefined') ? GPUDevice.prototype : null;
  wrap(gpu, ['createRenderPipeline', 'createRenderPipelineAsync', 'createComputePipeline', 'createShaderModule'], (k) => 'gpu.' + k);
  wrap(gpu, ['createTexture'], (k, a) => 'gpu.' + ((a[0] && a[0].usage & 16) ? 'target' : 'texture')); })();'''


def poll(read, secs, every=0.5):
    end = time.time() + secs
    got = read()
    while not got and time.time() < end:
        time.sleep(every)
        got = read()
    return got


def start_of(r, kind):
    return next((n for n in range(1, len(r)) if r[n]['j'] == kind and r[n - 1]['j'] != kind), None)


res = {}
d = common.Daemon('gungnir2-v2', host='fake')
try:
    for tier in args.tiers:
        b = common.Chromium(size=(640, 360), args=FLAGS if tier == 'webgpu' else [])
        try:
            b.preload(PRELOAD + (COUNT if args.counts else ''))
            for kind in args.journeys:
                b.goto(f'{d.url}?theme=voidgarden&vg-debug=journey:{kind}', settle=1.0)
                b.page(BOOT)
                poll(lambda: b.page(f'{D}.perf().draws') > 2, 60)
                b.page(f'{D}.hold(0, 60)')
                b.page(REC)
                if args.stacks:
                    b.page(OBJ)

                def done():
                    r = b.page('window.__rec') or []
                    i = start_of(r, kind)
                    return i is not None and any(x['j'] != kind for x in r[i:])
                poll(done, 240, 1.0)
                r = b.page('window.__rec') or []
                i = start_of(r, kind)
                if i is None:
                    print(json.dumps({'journey': kind, 'tier': tier, 'error': 'no journey', 'steps': len(r)}), flush=True)
                    res.setdefault(kind, {})[tier] = {'error': 'no journey'}
                    continue
                jump = next((n for n in range(i, len(r)) if any('jump' in e for e in r[n]['ev'])), None)
                wk = [x['wk'] for x in r]
                sw = next((n for n in range(i, len(r)) if wk[n] != wk[i - 1]), None)
                gaps = [x['gap'] for x in r]

                def win(c):
                    return round(max(gaps[max(1, c - 2):c + 4])) if c is not None else None
                # the step that asks for the world (`vj-prepare`) and the two after it: the prepare frame's own gap
                prep = next((n for n in range(1, len(r)) if 'vj-prepare' in r[n]['ev']), None)
                # the lead: the steps from the prepare to the switch (where the next world's land is filled ahead)
                end = sw if sw is not None else jump
                lead = gaps[prep + 1:end] if prep is not None and end is not None else []
                row = {'lead_median_gap_ms': round(statistics.median(lead)) if lead else None,
                       'lead_max_gap_ms': round(max(lead)) if lead else None,
                       'median_gap_ms': round(statistics.median(gaps[1:])), 'max_gap_ms': round(max(gaps)),
                       'start_gap_ms': win(i), 'jump_gap_ms': win(jump), 'switch_gap_ms': win(sw),
                       'prepare_gap_ms': round(max(gaps[prep:prep + 3])) if prep is not None else None,
                       'steps': len(r)}
                if args.counts and sw is not None:
                    def made(a, z):
                        ca, cz = r[a]['c'] or {}, r[z]['c'] or {}
                        return {k: cz.get(k, 0) - ca.get(k, 0) for k in sorted(set(ca) | set(cz)) if cz.get(k, 0) != ca.get(k, 0)}
                    z = min(sw + 3, len(r) - 1)
                    row['work'] = made(sw - 1, z)
                    row['work_per_step'] = [made(n - 1, n) for n in range(sw, z + 1)]
                    if args.stacks:
                        for ob in b.page('window.__objs') or []:
                            if sw - 1 <= ob['at'] <= z:
                                print(json.dumps({'journey': kind, 'tier': tier, 'step': ob['at'] - sw, 'made': ob}), flush=True)
                    row['work_lead'] = made(prep, sw - 1) if prep is not None else None
                res.setdefault(kind, {})[tier] = row
                print(json.dumps({'journey': kind, 'tier': tier, **row}), flush=True)
                if args.out:
                    with open(args.out, 'w') as f:
                        json.dump(res, f, indent=1)
        finally:
            b.close()
finally:
    d.stop()
