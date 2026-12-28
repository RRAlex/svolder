# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The edge-harshness number of thin features, before and after (a measuring tool, it asserts nothing).

    python3 scripts/web-checks/vg_edges.py --base-ref <git ref> [--tip <web dir>] [--tiers webgl2,webgpu]
                                           [--features rain,grid,...] [--size 1280x720] [--out <file.json>]

For each feature below, one fixed still (the same words, seed and time on both trees) is drawn on each tier in
SwiftShader Chromium, and its picture is measured on the feature's own light `F` (the still minus the same still with
the feature off, where there is an off still; else the picture), less its grey opening over 15 pixels (a top-hat: only what
stands out of its surroundings is left, at its own height, so a line widened at the same light keeps it; a tint a weather
lays over the whole frame is not the feature). The feature's
pixels are those with `F` above a tenth of
its 99.5th percentile (and above 2/255). Of the pixel pairs (neighbours across and down) touching one of them whose step
is an edge at all (above a tenth of the brighter pixel, and above 2/255), the share whose step is over `HARSH` (half) of
the brighter pixel: a single-pixel jump from dark to bright, which is what a thin line drawn without an anti-aliased edge
is made of; the threshold is the feature's own, so a dim feature is measured as a bright one. Lower is softer. A second
number, the feature's mean light over the frame (`F` x 100), tells a softer feature from a dimmer one. Both are printed per
feature and tier as `before after`, with the count of edge pairs. A still is drawn until two in a row are the same
picture (the land, the sky and the first compile all in), and that is said when it does not happen.
`--base-ref` is a git ref whose `bins/svolderd/web` is the "before" tree (extracted with `git archive`); `--tip` the
"after" web dir (default: this repo's). Needs numpy and PIL. Never touches ports 8737/8738/8747."""
import argparse
import io
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))

#: feature -> (vg-debug words, seed, t, the same words with the feature off or None): fixed stills, each showing its thin
#: feature large enough to measure. With an off still, the feature's light is the still minus it (additive features);
#: with None it is the picture (the feature fills it).
FEATURES = {
    'rain': ('atmo:storm', 7, 20, 'atmo:none'),
    'neonrain': ('atmo:neonrain', 7, 20, 'atmo:none'),
    'dust': ('atmo:sandstorm', 7, 20, 'atmo:none'),
    'grid-lines': ('world:grid,grid:square,atmo:none', 7, 20, None),
    'grid-nodes': ('world:grid,grid:nodes,atmo:none', 7, 20, None),
    'code-glyphs': ('world:data,data:ledger,atmo:none', 7, 20, None),
    'lasers': ('world:ground,beacon:lasers,atmo:none', 7, 20, 'world:ground,nobeacons,atmo:none'),
}
EDGE_ABS, EDGE_REL, HARSH, FEATURE, HIPASS = 2 / 255.0, 0.10, 0.50, 0.10, 7

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument('--self-test', action='store_true', help='check the light measure on synthetic lines and exit')
ap.add_argument('--base-ref', help="git ref of the 'before' tree")
ap.add_argument('--tip', default=os.path.join(REPO, 'bins/svolderd/web'), help="the 'after' web dir (default: this repo's)")
ap.add_argument('--tiers', default='webgl2,webgpu', help='comma-joined renderer tiers (default both)')
ap.add_argument('--features', default=','.join(FEATURES), help='comma-joined features (default all)')
ap.add_argument('--size', default='1280x720')
ap.add_argument('--out', help='write the numbers here as JSON')
ap.add_argument('--host', default='fake', help="the daemon's host player: fake (default) or off")
ap.add_argument('--git', default=REPO, help='the repository `--base-ref` is read from (default: this one)')
ap.add_argument('--png-dir', help='also keep each still here as <feature>-<tier>-<side>.png')
ARGV = ap.parse_args()
sys.path.insert(0, HERE)
import common  # noqa: E402
import vg_tree  # noqa: E402
from vg_tree import BOOT, DRIVER, HIDE, dims, extract_base  # noqa: E402

if not common.LIVE_ASSETS:
    sys.exit('vg_edges: SVOLDERD or SMOKE_EMBEDDED=1 is set, so the daemons would serve their embedded assets, not the '
             'two trees; unset them and run again')


def query(words, tier):
    return f'?theme=voidgarden&vg-gpu={tier}' + (f'&vg-debug={words}' if words else '')


class Tree(vg_tree.Tree):
    def open(self, words, size, tier):
        b = self.browser(size, tier)
        b.goto(self.d.url + query(words, tier), settle=1.0)
        if b.page(BOOT) != 'voidgarden':
            raise RuntimeError('Void Garden did not mount')
        for _ in range(100):  # the tier asked for is the one running and the loop has drawn (as the other still checks wait)
            if b.page(f'{DRIVER}.tier()') == tier and (b.page(f'{DRIVER}.perf().draws') or 0) > 2:
                break
            b.sleep(0.5)
        else:
            raise RuntimeError(f'the {tier} tier did not draw')
        b.page(f'{DRIVER}.freeze()')
        b.page(f'{DRIVER}.hold(0, 60)')
        return b


def lum(png):
    import numpy as np
    from PIL import Image
    return np.asarray(Image.open(io.BytesIO(png)).convert('L'), dtype=np.float32) / 255.0


def frame_png(b, seed, t):
    """The picture of the still at (seed, t), drawn until two in a row are the same picture: the land, the sky and the first
    compile are in only then (the first still of a tier is a part drawn). As voidgarden_looks: the frame is drawn, one task
    passes, then the post chain renders before the canvas is read."""
    import numpy as np
    prev = None
    for _ in range(12):
        b.page(f'''(async () => {{ const d = {DRIVER}; await d.still({seed}, {t});
          await new Promise((r) => setTimeout(r, 0)); d.post().render(); return 1; }})()''')
        b.page(HIDE)
        png = b.shot()
        cur = lum(png)
        if prev is not None and float(np.abs(cur - prev).max()) < 1 / 255.0:
            return png
        prev = cur
    print('vg_edges: the still did not settle in 12 draws; the last one is measured', file=sys.stderr)
    return png


def tophat(a, r):
    """`a` less its grey opening over the (2r+1)-pixel square (a minimum filter, then a maximum filter, edges clamped): what
    is brighter than its surroundings and narrower than the square, at its own height. A line widened at the same light
    keeps its light (a mean filter would take the more of a wider line)."""
    import numpy as np
    from numpy.lib.stride_tricks import sliding_window_view as win
    k = 2 * r + 1

    def pass_(x, fn, axis):
        pad = [(0, 0), (0, 0)]
        pad[axis] = (r, r)
        return fn(win(np.pad(x, pad, mode='edge'), k, axis=axis), axis=-1)
    o = a
    for fn in (np.min, np.max):
        for axis in (0, 1):
            o = pass_(o, fn, axis)
    return np.maximum(a - o, 0.0).astype(np.float32)


def selftest():
    """A line widened at the same light reads the same light (1 px against 2.5 px, on black and on a grey tint, within 3 %),
    and a line darker by half reads half."""
    import numpy as np
    for ground in (0.0, 0.2):
        light = {}
        for name, prof in (('1 px', [1.0]), ('2.5 px', [0.4, 0.4, 0.2]), ('half light', [0.5])):
            a = np.full((64, 64), ground, dtype=np.float32)
            a[:, 30:30 + len(prof)] += np.array(prof, dtype=np.float32)
            light[name] = float(tophat(a, HIPASS).mean()) * 100
        wide = light['2.5 px'] / light['1 px']
        print(f"vg_edges self-test, ground {ground}: light x100 1 px {light['1 px']:.4f}, 2.5 px {light['2.5 px']:.4f} "
              f"({wide:.3f}x), half light {light['half light'] / light['1 px']:.3f}x")
        assert abs(wide - 1) <= 0.03, f'a line widened at the same light reads {wide:.3f}x'
        assert abs(light['half light'] / light['1 px'] - 0.5) <= 0.03, 'a dimmer line reads dimmer'


def harshness(png, off=None):
    """(share of edge pixel pairs that are single-pixel jumps, the count of edge pairs, the feature's mean light x 100) of a
    PNG's luminance; with the PNG of the same frame `off` (the feature absent), the feature's light is the difference."""
    import numpy as np
    L = lum(png)
    F = L if off is None else np.maximum(L - lum(off), 0.0)
    F = tophat(F, HIPASS)  # a thin feature: what stands out of its surroundings (a tint over the frame does not)
    lit = F > max(2 / 255.0, FEATURE * float(np.percentile(F, 99.5)))
    steps, brighter = [], []
    for d, a, c, m in ((1, F[:, 1:], F[:, :-1], lit[:, 1:] | lit[:, :-1]), (0, F[1:, :], F[:-1, :], lit[1:, :] | lit[:-1, :])):
        steps.append(np.abs(a - c)[m])
        brighter.append(np.maximum(a, c)[m])
    step, hi = np.concatenate(steps), np.concatenate(brighter)
    edges = step > np.maximum(EDGE_ABS, EDGE_REL * hi)
    n = int(edges.sum())
    return (round(float((step[edges] > HARSH * hi[edges]).sum()) / n, 4) if n else 0.0), n, round(float(F.mean()) * 100, 3)


def main():
    if ARGV.self_test:
        return selftest()
    if not ARGV.base_ref:
        sys.exit('vg_edges: --base-ref is required')
    tiers = ARGV.tiers.split(',')
    names = [n for n in ARGV.features.split(',') if n]
    unknown = [n for n in names if n not in FEATURES]
    if unknown:
        sys.exit(f'vg_edges: unknown feature(s) {unknown}; known: {sorted(FEATURES)}')
    size = dims(ARGV.size)
    tmp = tempfile.mkdtemp(prefix='vg-edges-', dir=os.environ.get('TMPDIR') or None)
    trees, out = {}, {}
    try:
        trees['before'] = Tree(extract_base(ARGV.git, ARGV.base_ref, tmp), 'before', ARGV.host)
        trees['after'] = Tree(os.path.abspath(ARGV.tip), 'after', ARGV.host)
        print(f"{'feature':<12} {'tier':<7} {'harsh before':>12} {'after':>8} {'light before':>13} {'after':>8} "
              f"{'pairs before':>13} {'after':>8}", flush=True)
        for name in names:
            words, seed, t, off = FEATURES[name]
            for tier in tiers:
                row = {}
                for side, tree in trees.items():
                    b = tree.open(words, size, tier)
                    png = frame_png(b, seed, t)
                    if ARGV.png_dir:
                        os.makedirs(ARGV.png_dir, exist_ok=True)
                        with open(os.path.join(ARGV.png_dir, f'{name}-{tier}-{side}.png'), 'wb') as f:
                            f.write(png)
                    other = frame_png(tree.open(off, size, tier), seed, t) if off else None
                    row[side] = harshness(png, other)
                out[f'{name}:{tier}'] = {'before': row['before'][0], 'after': row['after'][0],
                                         'pairs_before': row['before'][1], 'pairs_after': row['after'][1],
                                         'light_before': row['before'][2], 'light_after': row['after'][2]}
                print(f"{name:<12} {tier:<7} {row['before'][0]:>12} {row['after'][0]:>8} {row['before'][2]:>13} "
                      f"{row['after'][2]:>8} {row['before'][1]:>13} {row['after'][1]:>8}", flush=True)
        if ARGV.out:
            with open(ARGV.out, 'w') as f:
                json.dump(out, f, indent=1)
    finally:
        for t in trees.values():
            t.close()
        shutil.rmtree(tmp, ignore_errors=True)


main()
