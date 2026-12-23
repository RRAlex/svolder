# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Frame rate per `vg-debug` word on SwiftShader (a measuring tool, not a check: it asserts nothing).

One headless Chromium with the four SwiftShader WebGPU flags holds both renderer tiers in one page; the
renderer's own probe (`?vg-probe=1`) draws each tier for a while and `driver.perf().pick.fps` reports
draws a second per tier. Each word is loaded `--reads` times against one throwaway fake daemon, and the
median of the reads is kept. `rest` is no word (the scene as it comes). Writes
`{ "<word>": { "webgpu": {"reads": [..], "median": n}, "webgl2": {...} } }` to `--out`.

    python3 scripts/web-checks/vg_probe.py --words rest lens:tunnel world:mirror --reads 3 --out probe.json

`--web <dir>` serves another tree's web files (a baseline worktree's `bins/svolderd/web`); give that
tree's daemon binary as SVOLDERD to match. Never touches ports 8737/8738/8747: `--port` names the
daemon's loopback port (default: a free one).

`--gpu host` runs the same probe on the machine's real GPU (headless Chromium without the SwiftShader
flags) and also reports the GPU time a frame takes (`gpuMs`, the renderer's own timestamp query) where
the renderer exposes it. It refuses (exit 2) unless VG_PROBE_HOST=1 is set: lanes never run it, the
release controller runs it alone at a wave's gate."""
import argparse
import json
import os
import statistics
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument('--words', nargs='+', default=['rest'], help="vg-debug words; 'rest' is none (default: rest)")
ap.add_argument('--reads', type=int, default=3, help='loads per word (default 3)')
ap.add_argument('--out', help='write the JSON here (always printed a word at a time)')
ap.add_argument('--web', default=os.path.join(os.path.dirname(os.path.dirname(HERE)), 'bins/svolderd/web'),
                help="the web dir to serve (default: this repo's)")
ap.add_argument('--settle', action='store_true',
                help='live mode: each tier is loaded alone (vg-gpu), the word settles (the chain draws the composite the word '
                     'ends on: lean for rest, the lens composite for a lens word on WebGPU, else a variant stable for 3 polls), '
                     'then frames are counted for --window seconds; the cap (--cap) hit is said in the output')
ap.add_argument('--cap', type=float, default=40.0, help='--settle: seconds a word may take to settle (default 40)')
ap.add_argument('--window', type=float, default=8.0, help='--settle: seconds counted (default 8)')
ap.add_argument('--gpu', choices=('swiftshader', 'host'), default='swiftshader',
                help='swiftshader (default) or host: the real GPU, which needs VG_PROBE_HOST=1 and adds gpuMs')
ap.add_argument('--port', type=int, help="the daemon's loopback port (default: a free one)")
args = ap.parse_args()
if args.gpu == 'host' and os.environ.get('VG_PROBE_HOST') != '1':
    print('vg_probe: --gpu host runs on the real GPU and is the controller\'s alone: set VG_PROBE_HOST=1 to run it',
          file=sys.stderr)
    sys.exit(2)
HOST = args.gpu == 'host'
os.environ['SMOKE_WEB'] = os.path.abspath(args.web)
sys.path.insert(0, HERE)
import common  # noqa: E402

if args.port:
    common.free_port = lambda: args.port
FLAGS = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader',
         '--use-angle=swiftshader']
if HOST:
    FLAGS = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--enable-gpu', '--ignore-gpu-blocklist',
             '--use-angle=gl']
BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""
DRV = '__core.theme.driver'
PICK = 'svolder.theme.voidgarden.renderer-pick'


def poll(read, secs, every=0.5):
    end = time.time() + secs
    got = read()
    while not got and time.time() < end:
        time.sleep(every)
        got = read()
    return got


RAF = """(() => { if (!window.__raf) { window.__n = 0; window.__raf = 1; const f = () => { window.__n++; requestAnimationFrame(f); }; f(); }
  const p = __core.theme.driver.post(); return p ? { v: p.variant, aa: p.smaa ? p.smaa.pass : null, n: window.__n, t: performance.now() } : null; })()"""


GPU_MS = f'{DRV}.perf().gpuMs'


def gpu_median(samples):
    return round(statistics.median(samples), 3) if samples else None


def sample_gpu(secs):
    """The renderer's GPU ms a frame (null when it exposes none), sampled for `secs`: its median or None."""
    out, end = [], time.time() + secs
    while time.time() < end:
        v = b.page(GPU_MS)
        if isinstance(v, (int, float)):
            out.append(v)
        time.sleep(0.25)
    return gpu_median(out)


def settled_read(url_base, word, tier):
    """One load on one tier alone: settle, then count frames. Returns (fps, variant, capped, changed): changed when the composite drawn differs between the window's two ends."""
    b.page(f'(localStorage.removeItem("{PICK}"), 1)')
    b.goto(f'{url_base}&vg-gpu={tier}', settle=1.0)
    b.page(BOOT)
    want = 'lean' if word == 'rest' else ('lens' if 'lens:' in word and tier == 'webgpu' else None)
    end = time.time() + args.cap
    same, last, capped = 0, None, True
    while time.time() < end:
        r = b.page(RAF)
        if r and r.get('aa') == 'pending' and tier == 'webgpu':  # the SMAA pass is still compiling or decoding: the draws are the edge pass's until it is ready
            same, last = 0, None
        elif r:
            same = same + 1 if r['v'] == last else 0
            last = r['v']
            if (want and r['v'] == want and same >= 2) or (not want and same >= 3):
                capped = False
                break
        time.sleep(1.0)
    a = b.page(RAF)
    if HOST:
        gpu_reads.append(sample_gpu(args.window))
    else:
        time.sleep(args.window)
    z = b.page(RAF)
    if not (a and z):
        return None, last, capped, False
    return (z['n'] - a['n']) / ((z['t'] - a['t']) / 1000), z['v'] + (f"+{z['aa']}" if z.get('aa') else ''), capped, a['v'] != z['v']


d = common.Daemon('gungnir2-v2', host='fake')
b = common.Chromium(size=(1280, 800), args=FLAGS, swiftshader=not HOST)
gpu_reads = []
res = {}
try:
    b.goto(f'{d.url}?theme=voidgarden', settle=1.0)
    b.page(BOOT)
    for w in args.words:
        if args.settle:
            base = d.url + '?theme=voidgarden' + ('' if w == 'rest' else f'&vg-debug={w}')
            vals = {'webgpu': [], 'webgl2': []}
            gpus = {'webgpu': [], 'webgl2': []}
            notes = []
            for t in vals:
                for _ in range(args.reads):
                    gpu_reads.clear()
                    fps, v, capped, changed = settled_read(base, w, t)
                    if fps is not None:
                        vals[t].append(fps)
                        gpus[t] += [g for g in gpu_reads if g is not None]
                    notes.append(f'{t}:{v}' + (' CAP HIT' if capped else '') + (' CHANGED IN WINDOW' if changed else ''))
            res[w] = {t: {'reads': [round(x, 3) for x in v], 'median': round(statistics.median(v), 3) if v else None}
                      for t, v in vals.items()}
            res[w]['drawn'] = notes
            if HOST:
                res[w]['gpuMs'] = {t: gpu_median(g) for t, g in gpus.items()}
            print(w, res[w], flush=True)
            if args.out:
                with open(args.out, 'w') as f:
                    json.dump(res, f, indent=1)
            continue
        q = '?theme=voidgarden&vg-probe=1' + ('' if w == 'rest' else f'&vg-debug={w}')
        vals = {'webgpu': [], 'webgl2': []}
        gpu = []
        for _ in range(args.reads):
            # a stored pick would skip the probe
            b.page(f'(localStorage.removeItem("{PICK}"), 1)')
            b.goto(d.url + q, settle=1.0)
            b.page(BOOT)
            poll(lambda: b.page(f'{DRV}.tier()'), 120.0, 0.3)
            pick = poll(lambda: b.page(f'{DRV}.perf().pick'), 60.0) or {}
            for t in vals:
                v = (pick.get('fps') or {}).get(t)
                if v is not None:
                    vals[t].append(v)
            if HOST:
                g = sample_gpu(3.0)
                if g is not None:
                    gpu.append(g)
        res[w] = {t: {'reads': [round(x, 3) for x in v],
                      'median': round(statistics.median(v), 3) if v else None} for t, v in vals.items()}
        if HOST:
            # the GPU time is the live tier's (the one the probe picked), sampled after each pick
            res[w]['gpuMs'] = {'live': gpu_median(gpu)}
        print(w, res[w], flush=True)
        if args.out:
            with open(args.out, 'w') as f:
                json.dump(res, f, indent=1)
finally:
    b.close()
    d.stop()
