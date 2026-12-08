# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""First compile and first draw on the phone tier (390x844, DPR 3, touch, SwiftShader): a measuring
tool, not a check. Each read is a fresh Chromium loading `?theme=voidgarden` (plus `--words`) against one throwaway fake
daemon; the renderer's `perf().load` stamps give the ms from the update to the compiled pipeline and
to the first draw. Writes `{ "compile_ms": [..], "first_draw_ms": [..] }` to `--out`.

    python3 scripts/web-checks/vg_phone_probe.py --reads 3 --out phone.json

`--words <w,w>` forces vg-debug words on every load. `--web <dir>` serves another tree's web files (give that tree's daemon as SVOLDERD). `--port` names the
daemon's loopback port (default: a free one); never 8737/8738/8747."""
import argparse
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument('--reads', type=int, default=3, help='fresh loads (default 3)')
ap.add_argument('--out', help='write the JSON here')
ap.add_argument('--words', default='', help='vg-debug words (comma-joined) put into the URL (default: none)')
ap.add_argument('--web', default=os.path.join(os.path.dirname(os.path.dirname(HERE)), 'bins/svolderd/web'),
                help="the web dir to serve (default: this repo's)")
ap.add_argument('--port', type=int, help="the daemon's loopback port (default: a free one)")
args = ap.parse_args()
os.environ['SMOKE_WEB'] = os.path.abspath(args.web)
sys.path.insert(0, HERE)
import common  # noqa: E402

if args.port:
    common.free_port = lambda: args.port
BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""
D = '__core.theme.driver'

res = {'compile_ms': [], 'first_draw_ms': []}
d = common.Daemon('gungnir2-v2', host='fake')
try:
    for i in range(args.reads):
        b = common.Chromium(size=(390, 844), dpr=3, touch=True)
        try:
            b.goto(d.url + '?theme=voidgarden' + ('&vg-debug=' + args.words if args.words else ''), settle=1.0)
            b.page(BOOT)
            end = time.time() + 240
            while time.time() < end and not (b.page(f'{D}.perf()') or {}).get('load', {}).get('compiled'):
                time.sleep(0.5)
            p = b.page(f'{D}.perf()')
            load = p['load']
            res['compile_ms'].append(round(load['compiled'] - load['update']))
            res['first_draw_ms'].append(round(load['first']['draw']) if load.get('first') else None)
            print(json.dumps({'read': i, 'tier': p['tier'], 'load': load, 'draws': p['draws']}), flush=True)
        finally:
            b.close()
finally:
    d.stop()
print(json.dumps(res), flush=True)
if args.out:
    with open(args.out, 'w') as f:
        json.dump(res, f, indent=1)
