# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The review page: each card's before and after, side by side (a measuring and looking tool, it asserts nothing).

    python3 scripts/web-checks/vg_review.py --base-ref <git ref> --cards a.json [b.json ...] --out <dir>
                                            [--tip <web dir>] [--still-size 1280x720] [--clip-size 640x360]

`--base-ref` is a git ref whose `bins/svolderd/web` is extracted with `git archive` into a temp dir (the "before");
`--tip` is the web dir of the "after" (default: this repo's). A card file is a JSON list of
`{ "id", "wave", "title", "note", "words", "seed", "t", "clip_s"? }`: `words` is the comma-joined `vg-debug` words (`words_before`, if given, is the before side's, for a word the branch renamed)
(empty or "rest" is none), `seed` and `t` the frame (`driver.still(seed, t)`, pure in both), `clip_s` a clip's seconds
(frames `t + i/24`, 24 fps, webm). Several card files are merged by id (a later file wins). Each tree is served by its own
scoped fake daemon on a free loopback port, drawn in one SwiftShader Chromium on the stock WebGL2 tier.

`--out` gets `index.html` (a card each: a drag slider over the two stills at the same size, the two clips side by side
when there are any, the title, the note and the stills' pixel difference), the pictures and clips, and `manifest.json`
(per card: the files, `diff_pct` (share of pixels that differ by more than 8 of 255 in any channel) and `diff_mean`).
The page makes no network fetch: open it from a folder or serve it with `python3 -m http.server 8794 --bind 127.0.0.1`.
Needs ffmpeg for clips. Never touches ports 8737/8738/8747."""
import argparse
import asyncio
import base64
import html
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument('--base-ref', required=True, help="git ref of the 'before' tree")
ap.add_argument('--tip', default=os.path.join(REPO, 'bins/svolderd/web'), help="the 'after' web dir (default: this repo's)")
ap.add_argument('--cards', nargs='+', required=True, help='card JSON files, merged by id')
ap.add_argument('--out', required=True, help='output directory (created)')
ap.add_argument('--still-size', default='1280x720')
ap.add_argument('--clip-size', default='640x360')
ap.add_argument('--tiers', default='webgl2', help='comma-joined renderer tiers to draw stills on: webgl2, webgpu (default webgl2)')
ap.add_argument('--fps', type=int, default=24)
ap.add_argument('--host', default='fake', help="the daemon's host player: fake (default, as the still checks) or off")
ap.add_argument('--git', default=REPO, help='the repository `--base-ref` is read from (default: this one)')
ARGV = ap.parse_args()
sys.path.insert(0, HERE)
import common  # noqa: E402

if not common.LIVE_ASSETS:
    sys.exit('vg_review: SVOLDERD or SMOKE_EMBEDDED=1 is set, so the daemons would serve their embedded assets, not the '
             'two trees; unset them and run again')

BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""
DRIVER = '__core.theme.driver'
KEEP = ("try { localStorage.setItem('svolder.theme.voidgarden.fade-after', '600');"
        " localStorage.setItem('svolder.theme.voidgarden.motion', '\"full\"'); } catch (e) {}")
FLAGS = {'webgl2': [], 'webgpu': ['--enable-unsafe-webgpu', '--enable-features=Vulkan',
                                  '--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader']}
HIDE = """(() => { const c = document.querySelector('#vg-scene');
  for (const e of document.querySelectorAll('body *')) if (!e.contains(c)) e.style.visibility = 'hidden';
  return 1; })()"""


def dims(text):
    w, _, h = text.partition('x')
    return int(w), int(h)


def load_cards(paths):
    merged = {}
    for p in paths:
        with open(p) as f:
            for c in json.load(f):
                for k in ('id', 'wave', 'title', 'note', 'words', 'seed', 't'):
                    if k not in c:
                        raise SystemExit(f'{p}: card {c.get("id", "?")} has no "{k}"')
                if not re.fullmatch(r'[A-Za-z0-9._:-]+', str(c['id'])):
                    raise SystemExit(f'{p}: card id {c["id"]!r} must match [A-Za-z0-9._:-]+')
                merged[c['id']] = c
    return sorted(merged.values(), key=lambda c: (str(c['wave']), c['id']))


def extract_base(ref, dest):
    """`bins/svolderd/web` of `ref`, as a web dir under dest."""
    data = subprocess.run(['git', '-C', ARGV.git, 'archive', ref, 'bins/svolderd/web'], check=True,
                          stdout=subprocess.PIPE).stdout
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        t.extractall(dest, filter='data')
    return os.path.join(dest, 'bins/svolderd/web')


def query(card, tier, side='after'):
    w = card.get('words_before', card['words']) if side == 'before' else card['words']  # 0.46.0 3.2 hook: a renamed word
    words = '' if w in ('', 'rest') else f"&vg-debug={w}"
    return f'?theme=voidgarden&vg-gpu={tier}{words}'


MIME = {'.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json'}


class _Events(list):
    """The browser's event list; a paused request for a file the daemon does not list is answered from the tree."""

    def __init__(self, tree, browser):
        super().__init__()
        self.tree, self.browser = tree, browser

    def append(self, msg):
        super().append(msg)
        if msg['method'] == 'Fetch.requestPaused':
            asyncio.ensure_future(self.tree.fulfil(self.browser, msg['params']), loop=self.browser.loop)


class Tree:
    """One web dir served by its own fake daemon, with one browser per (size, tier) opened on demand.

    A daemon serves only the files its own build lists, so the tip's daemon answers 404 for a file an older tree still
    has (a module the tip renamed away) and the older page then falls back to another theme. Every such file is
    answered to the browser from the tree itself (a CDP Fetch fulfil, only for those urls), and said on stdout."""

    def __init__(self, web, label):
        common.WEB = web
        self.web, self.label = web, label
        self.d = common.Daemon('gungnir2-v2', host=ARGV.host)
        self.browsers = {}
        self.filled = self.unserved()
        if self.filled:
            print(f'{label}: the daemon does not list {len(self.filled)} file(s) this tree has, answered from the tree: '
                  + ', '.join(sorted(self.filled)), flush=True)

    def unserved(self):
        """Files of the tree (js, css, json below its top folder) the daemon answers 404 for: {url path: file}."""
        out = {}
        for dp, _, names in os.walk(self.web):
            for n in names:
                path = os.path.join(dp, n)
                rel = os.path.relpath(path, self.web)
                if os.path.dirname(rel) == '' or os.path.splitext(n)[1] not in MIME:
                    continue
                try:
                    urllib.request.urlopen(f'{self.d.url}assets/{rel}').read()
                except urllib.error.HTTPError as e:
                    if e.code == 404:
                        out[f'/assets/{rel}'] = path
        return out

    async def fulfil(self, b, params):
        path = self.filled.get(re.sub(r'^https?://[^/]+', '', params['request']['url']).split('?')[0])
        if path is None:
            return
        with open(path, 'rb') as f:
            body = base64.b64encode(f.read()).decode()
        mime = MIME[os.path.splitext(path)[1]]
        await b._send('Fetch.fulfillRequest', {
            'requestId': params['requestId'], 'responseCode': 200, 'body': body,
            'responseHeaders': [{'name': 'Content-Type', 'value': f'{mime}; charset=utf-8'},
                                {'name': 'Cache-Control', 'value': 'no-store'}]})

    def browser(self, size, tier):
        key = (size, tier)
        if key not in self.browsers:
            b = common.Chromium(size=size, args=FLAGS[tier])
            b.preload(KEEP)
            if self.filled:
                b.events = _Events(self, b)
                b.send('Fetch.enable', {'patterns': [
                    {'urlPattern': f'*{u}*', 'requestStage': 'Request'} for u in self.filled]})
            self.browsers[key] = b
        return self.browsers[key]

    def open(self, card, size, tier):
        b = self.browser(size, tier)
        b.goto(self.d.url + query(card, tier, self.label), settle=1.0)
        if b.page(BOOT) != 'voidgarden':
            raise RuntimeError('Void Garden did not mount')
        b.sleep(3)
        # SMAA (WebGPU) compiles its passes and decodes its lookups after boot: a still frozen before that shows the edge pass
        b.page(f'''(async () => {{ const end = Date.now() + 55000;
          while (Date.now() < end && {DRIVER}.post().smaa?.started && {DRIVER}.post().smaa.pass === 'pending') await new Promise((r) => setTimeout(r, 250));
          return 1; }})()''')
        b.page(f'{DRIVER}.freeze()')
        b.page(f'{DRIVER}.hold(0, 60)')
        return b

    def close(self):
        for b in self.browsers.values():
            try:
                b.close()
            except Exception as e:
                print(f'browser close failed: {e}', file=sys.stderr)
        try:
            self.d.stop()
        except Exception as e:
            print(f'daemon stop failed: {e}', file=sys.stderr)


def frame_png(b, seed, t):
    # 0.46.0 2.5 hook: the layers' own render (the chain, then the passes over its picture such as the veil and the cover lens)
    # as voidgarden_looks: the frame is drawn, one task passes, then the post chain renders before the canvas is read
    b.page(f'''(async () => {{ const d = {DRIVER}; await d.still({seed}, {t});
      await new Promise((r) => setTimeout(r, 0)); d.layerCtx().render(); return 1; }})()''')
    b.page(HIDE)
    return b.shot()


def encode(frames, path, fps):
    """webm (vp9) of the PNG frames, piped to ffmpeg, kept small."""
    cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 'image2pipe', '-framerate', str(fps), '-i', '-',
           '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '38', '-pix_fmt', 'yuv420p', '-row-mt', '1', path]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for f in frames:
        p.stdin.write(f)
    p.stdin.close()
    if p.wait() != 0:
        raise RuntimeError('ffmpeg failed')


def pixel_diff(a, b):
    """(share of pixels differing by more than 8 in any channel, mean absolute difference 0..255) of two PNGs."""
    from PIL import Image, ImageChops
    ia, ib = Image.open(io.BytesIO(a)).convert('RGB'), Image.open(io.BytesIO(b)).convert('RGB')
    if ia.size != ib.size:
        return 100.0, 255.0
    d = ImageChops.difference(ia, ib)
    r, g, bl = d.split()
    # the per-channel maximum
    m = ImageChops.lighter(ImageChops.lighter(r, g), bl)
    h = m.histogram()
    total = ia.size[0] * ia.size[1]
    over = sum(h[9:])
    mean = sum(i * n for i, n in enumerate(h)) / total
    return round(100.0 * over / total, 4), round(mean, 4)


def page(cards, items, tiers):
    sections = {}
    for c in cards:
        sections.setdefault(c['wave'], []).append(c)
    out = []
    for wave, cs in sections.items():
        out.append(f'<h2>Wave {html.escape(str(wave))}</h2>')
        for c in cs:
            it = items[c['id']]
            for tier in tiers:
                s = it['stills'][tier]
                label = f' <small>({tier})</small>' if len(tiers) > 1 else ''
                out.append(f'''<section class="card" id="{html.escape(c['id'])}-{tier}">
<h3>{html.escape(c['title'])}{label}</h3>
<p class="note">{html.escape(c['note'])}</p>
<p class="meta">words: <code>{html.escape(c['words'] or 'rest')}</code> &middot; seed {c['seed']} &middot; t {c['t']} s &middot; pixels changed: {s['diff_pct']} % (mean {s['diff_mean']} of 255)</p>
<div class="cmp" style="--pos:50%;aspect-ratio:{it['aspect']}">
<img class="before" src="{s['before']}" alt="before"><img class="after" src="{s['after']}" alt="after">
<span class="tag l">before</span><span class="tag r">after</span><span class="bar"></span>
<input type="range" min="0" max="100" value="50" aria-label="before and after: drag to compare">
</div>''')
            if it.get('clips'):
                out.append(f'''<div class="clips"><figure><video src="{it['clips']['before']}" loop muted playsinline controls preload="metadata"></video><figcaption>before</figcaption></figure>
<figure><video src="{it['clips']['after']}" loop muted playsinline controls preload="metadata"></video><figcaption>after</figcaption></figure>
<button type="button" class="both">play both</button></div>''')
            out.append('</section>')
    return PAGE.replace('@@BODY@@', '\n'.join(out))


PAGE = '''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Void Garden review</title>
<style>
:root{color-scheme:dark;--bg:#0c0d12;--fg:#e8e8ee;--mut:#9a9aa8;--line:#2a2c38}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif;padding:1rem 1.5rem 4rem;max-width:1320px;margin-inline:auto}
h1{font-weight:600}h2{margin-top:2.5rem;border-bottom:1px solid var(--line);padding-bottom:.3rem}h3{margin:0 0 .2rem}
.card{margin:1.5rem 0 2.5rem}.note{margin:.2rem 0;max-width:70ch}.meta{color:var(--mut);margin:.2rem 0 .6rem;font-size:13px}
code{background:#1b1d27;padding:.05em .35em;border-radius:3px}
.cmp{position:relative;width:100%;overflow:hidden;background:#000;user-select:none}
.cmp img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block}
.cmp .after{clip-path:inset(0 0 0 var(--pos))}
.cmp .bar{position:absolute;top:0;bottom:0;left:var(--pos);width:2px;background:#fff;box-shadow:0 0 6px #000;pointer-events:none}
.cmp .tag{position:absolute;top:8px;padding:2px 8px;background:#000a;border-radius:3px;font-size:12px;pointer-events:none}
.cmp .l{left:8px}.cmp .r{right:8px}
.cmp input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:ew-resize}
.clips{display:flex;gap:.8rem;flex-wrap:wrap;margin-top:.8rem}.clips figure{margin:0;flex:1 1 320px}
.clips .both{align-self:flex-start;background:#1b1d27;color:var(--fg);border:1px solid var(--line);border-radius:3px;padding:.2rem .7rem;cursor:pointer}
.clips video{width:100%;background:#000;display:block}.clips figcaption{color:var(--mut);font-size:13px}
</style></head><body>
<h1>Void Garden review</h1>
<p class="meta">Drag across each still: left of the line is before, right is after. Clips play side by side.</p>
@@BODY@@
<script>
for (const box of document.querySelectorAll('.cmp')) {
  const input = box.querySelector('input');
  const set = () => box.style.setProperty('--pos', input.value + '%');
  input.addEventListener('input', set);
  set();
}
for (const btn of document.querySelectorAll('.both')) {
  btn.addEventListener('click', () => {
    const vs = btn.parentElement.querySelectorAll('video');
    for (const v of vs) { v.pause(); v.currentTime = 0; }
    for (const v of vs) v.play();
  });
}
</script></body></html>
'''


def main():
    tiers = ARGV.tiers.split(',')
    cards = load_cards(ARGV.cards)
    os.makedirs(ARGV.out, exist_ok=True)
    for sub in ('img', 'clips'):
        os.makedirs(os.path.join(ARGV.out, sub), exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='vg-review-', dir=os.environ.get('TMPDIR') or None)
    items = {c['id']: {'stills': {}, 'aspect': '%d / %d' % dims(ARGV.still_size)} for c in cards}
    trees = {}
    try:
        trees['before'] = Tree(extract_base(ARGV.base_ref, tmp), 'before')
        trees['after'] = Tree(os.path.abspath(ARGV.tip), 'after')
        ss, cs = dims(ARGV.still_size), dims(ARGV.clip_size)
        for c in cards:
            it = items[c['id']]
            for tier in tiers:
                shots = {}
                for side, tree in trees.items():
                    b = tree.open(c, ss, tier)
                    shots[side] = frame_png(b, c['seed'], c['t'])
                s = {}
                for side, png in shots.items():
                    name = f"img/{c['id']}-{tier}-{side}.png"
                    with open(os.path.join(ARGV.out, name), 'wb') as f:
                        f.write(png)
                    s[side] = name
                s['diff_pct'], s['diff_mean'] = pixel_diff(shots['before'], shots['after'])
                it['stills'][tier] = s
                print(f"still {c['id']} {tier}: {s['diff_pct']} % changed", flush=True)
            if c.get('clip_s'):
                n = max(1, round(c['clip_s'] * ARGV.fps))
                clips = {}
                for side, tree in trees.items():
                    b = tree.open(c, cs, tiers[0])
                    frames = [frame_png(b, c['seed'], c['t'] + i / ARGV.fps) for i in range(n)]
                    name = f"clips/{c['id']}-{side}.webm"
                    encode(frames, os.path.join(ARGV.out, name), ARGV.fps)
                    clips[side] = name
                    print(f"clip {name}: {os.path.getsize(os.path.join(ARGV.out, name)) // 1024} KiB", flush=True)
                it['clips'] = clips
        with open(os.path.join(ARGV.out, 'index.html'), 'w') as f:
            f.write(page(cards, items, tiers))
        with open(os.path.join(ARGV.out, 'manifest.json'), 'w') as f:
            json.dump({c['id']: items[c['id']] for c in cards}, f, indent=1)
        print(os.path.join(ARGV.out, 'index.html'))
    finally:
        for t in trees.values():
            t.close()
        shutil.rmtree(tmp, ignore_errors=True)


main()
