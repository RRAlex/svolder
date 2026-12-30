# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The lights that become the cover (themes/voidgarden/layers/cover-lights*.js, tsl/cover-lights.js), in one browser at each
tier: held moments draw the picture, its shards and the landing, repeat, and leave the scene to the pixel as it was; a
colourful, a white, a black and a portrait cover each show; with no cover nothing shows; a live page told `coverlights:on`
compiles its store ahead, shows it, and a remount of the theme frees it. No page error. With WEB_CHECK_SHOTS=<dir> the
stills are written there. Run: python3 voidgarden_cover_lights.py chromium|firefox [webgl2,webgpu]"""
import io
import os
import sys
import time

import common
import voidgarden_base as vb
from PIL import Image, ImageChops, ImageStat

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
SHOTS = os.environ.get('WEB_CHECK_SHOTS')
SIZE = (1280, 720) if SHOTS else (640, 360)
SEED, AT = 19, 20
HIDE = """(() => { const c = document.querySelector('#vg-scene');
  for (const e of document.querySelectorAll('body *')) if (e !== c) e.style.setProperty('visibility', 'hidden', 'important');
  c.style.setProperty('visibility', 'visible', 'important'); return 1; })()"""
D = vb.DRIVER
# the covers: a sunset with a sun and hills, a white one with pale shapes, a black one with a dim disc, a portrait
COVERS = """(() => { const make = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h;
    paint(c.getContext('2d'), w, h); return c; };
  const sun = (x, w, h) => { const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#20145a'); g.addColorStop(0.45, '#c0306a');
    g.addColorStop(0.62, '#ffb040'); g.addColorStop(1, '#101030'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = '#ffe890'; x.beginPath(); x.arc(w * 0.62, h * 0.52, w * 0.16, 0, 7); x.fill();
    x.fillStyle = '#301a55'; x.beginPath(); x.moveTo(0, h * 0.66);
    for (const [px, py] of [[0.2, 0.46], [0.36, 0.6], [0.52, 0.5], [0.72, 0.68], [0.88, 0.54], [1, 0.62]]) x.lineTo(px * w, py * h);
    x.lineTo(w, h * 0.72); x.lineTo(0, h * 0.72); x.fill();
    x.fillStyle = '#40e0c0'; x.beginPath(); x.arc(w * 0.2, h * 0.2, w * 0.07, 0, 7); x.fill();
    x.fillStyle = '#ffd070'; for (let i = 0; i < 9; i++) x.fillRect(w * (0.5 + 0.02 * (i % 3)), h * (0.74 + i * 0.028), w * 0.22, h * 0.012); };
  window.__covers = {
    sun: make(512, 512, sun),
    white: make(512, 512, (x, w, h) => { x.fillStyle = '#fdfdfd'; x.fillRect(0, 0, w, h); x.fillStyle = '#e8d8ec'; x.beginPath();
      x.arc(w / 2, h / 2, w * 0.3, 0, 7); x.fill(); x.fillStyle = '#404050'; x.fillRect(w * 0.2, h * 0.82, w * 0.6, h * 0.05); }),
    black: make(512, 512, (x, w, h) => { x.fillStyle = '#000'; x.fillRect(0, 0, w, h); x.fillStyle = '#3a1424'; x.beginPath();
      x.arc(w / 2, h * 0.46, w * 0.3, 0, 7); x.fill(); x.fillStyle = '#506070'; x.fillRect(w * 0.25, h * 0.82, w * 0.5, h * 0.03); }),
    portrait: make(384, 512, sun),
  };
  return 1; })()"""


def still(b, cover, hold, name=None):
    b.page(f"""(async () => {{ const d = {D}; const c = d.layerCtx(); c.coverArt = window.__covers[{cover!r}] ?? null;
      c.coverLights.hold({'null' if hold is None else hold}); await d.still({SEED}, {AT}); return 1; }})()""")
    time.sleep(0.8)
    img = Image.open(io.BytesIO(b.shot())).convert('RGB')
    if SHOTS and name:
        img.save(f'{SHOTS}/{name}.png')
    return img


def apart(a, b):
    """The share of pixels more than 8 apart."""
    hist = ImageChops.difference(a, b).convert('L').histogram()
    return sum(hist[9:]) / (a.width * a.height)


def settled(b, name):
    """The scene alone, once two stills in a row are the same: its own parts may still be compiling when it mounts."""
    last = still(b, 'sun', None)
    for _ in range(20):
        now = still(b, 'sun', None, name)
        if apart(last, now) < 0.002:
            break
        last = now
        time.sleep(3)
    return now


def middle(img):
    w, h = img.size
    return ImageStat.Stat(img.crop((w * 3 // 8, h // 4, w * 5 // 8, h * 3 // 4)).convert('L'))


for cell in CELLS:
    b = vb.make(cell, size=SIZE)
    d = common.Daemon('gungnir2-v2', host='fake')
    tag = f'{vb.engine}-{cell}'
    try:
        vb.forget(b, d)
        gpu = '&vg-gpu=webgl2' if cell == 'webgl2' else ''
        got = vb.load(b, d, f'?theme=voidgarden&vg-debug=world:ground,city:downtown,pal:colour,coverlights:off{gpu}', settle=2.0)
        vb.check(f'{cell}: the theme mounts', got == 'voidgarden', got)
        time.sleep(4)
        b.page(f'(async () => {D}.freeze())()')
        b.page(HIDE)
        b.page(COVERS)
        bare = settled(b, f'{tag}-0-scene')
        form = still(b, 'sun', 2.0, f'{tag}-1-gather')
        hang = still(b, 'sun', 4.6, f'{tag}-2-hang')
        again = still(b, 'sun', 4.6)
        vb.check(f'{cell}: the gathering changes the picture', apart(bare, form) > 0.03, f'{apart(bare, form):.3f}')
        vb.check(f'{cell}: the picture stands', apart(bare, hang) > 0.2, f'{apart(bare, hang):.3f}')
        vb.check(f'{cell}: and repeats', apart(hang, again) < 0.002, f'{apart(hang, again):.4f}')
        tear = still(b, 'sun', 6.45, f'{tag}-3-tear')
        fly = still(b, 'sun', 7.1, f'{tag}-4-fly')
        home = still(b, 'sun', 8.6, f'{tag}-5-home')
        landed = still(b, 'sun', 9.8, f'{tag}-6-landed')
        vb.check(f'{cell}: it tears', apart(hang, tear) > 0.08, f'{apart(hang, tear):.3f}')
        vb.check(f'{cell}: the shards fly', apart(tear, fly) > 0.08, f'{apart(tear, fly):.3f}')
        vb.check(f'{cell}: the lights go home', apart(fly, home) > 0.05 and apart(bare, landed) > 0.02,
                 f'{apart(fly, home):.3f} {apart(bare, landed):.3f}')
        for name in ('sun', 'white', 'black', 'portrait'):
            img = still(b, name, 4.6, f'{tag}-hang-{name}')
            st = middle(img)
            vb.check(f'{cell}: the {name} cover reads: not flat, not white', st.stddev[0] > 9 and st.mean[0] < 215,
                     f'mean {st.mean[0]:.0f} dev {st.stddev[0]:.1f}')
        none = still(b, 'none', 4.6)
        vb.check(f'{cell}: no cover, no lights', apart(bare, none) < 0.002, f'{apart(bare, none):.4f}')
        after = still(b, 'sun', None)
        vb.check(f'{cell}: let go, the scene is as it was', apart(bare, after) < 0.002, f'{apart(bare, after):.4f}')

        got = vb.load(b, d, f'?theme=voidgarden&vg-debug=world:ground,city:downtown,coverlights:on{gpu}', settle=2.0)
        probe = f'(async () => {D}.layerCtx().coverLights.up)()'
        up = vb.poll(lambda: b.page(probe), secs=600.0, every=2.0)
        vb.check(f'{cell}: a live page compiles ahead and shows it', up is True)
        # the picture as the live page made it, ahead and with nothing in its place, against the one a still made on the spot
        b.page(f'(async () => {D}.freeze())()')
        b.page(HIDE)
        b.page(COVERS)
        live = still(b, 'sun', 4.6, f'{tag}-7-live')
        w, h = live.size
        box = (w * 3 // 8, h * 3 // 8, w * 5 // 8, h * 5 // 8)
        far = ImageStat.Stat(ImageChops.difference(live.crop(box).resize((16, 16)), hang.crop(box).resize((16, 16)))).mean
        vb.check(f'{cell}: made ahead, the glass shows the same cover', max(far) < 25, str([round(x) for x in far]))
        b.page("(async () => { await __core.remount(); return 1; })()")
        time.sleep(3)
        errs = [e for e in (b.errors if vb.engine == 'chromium' else b.collect_errors()) if 'favicon' not in e]
        bad = [x for x in b.page('window.__vg.logs') if x.startswith('error')]
        vb.check(f'{cell}: no page error through a remount', not errs and not bad, str((errs + bad)[:3]))
    finally:
        b.close()
        d.stop()

vb.done('voidgarden_cover_lights.py')
