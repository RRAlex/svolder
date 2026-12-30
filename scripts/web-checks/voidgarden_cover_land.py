# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's cover as a landscape (themes/voidgarden/layers/cover-land*.js, tsl/cover-land*.js), in one browser at each
tier: held from the air it shows the cover's own colours where the cover has them; the flight low through it is another
picture and repeats; a white, a black, a plain and a portrait cover are neither blank nor blown out; with it gone the land's
own picture is back to the pixel; a live page told `coverland:demo` makes it beside the frame, sinks the land, flies and
gives the land back; a page that was hidden has its land at once; and remounting the theme while it is up frees every
material. No page error. With WEB_CHECK_SHOTS=<directory> the stills are kept there, 1280 by 720.
Run: python3 voidgarden_cover_land.py chromium|firefox [webgl2,webgpu]"""
import io
import json
import os
import sys
import time

import common
import voidgarden_base as vb
from PIL import Image, ImageChops, ImageStat

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
SHOTS = os.environ.get('WEB_CHECK_SHOTS')
SIZE = (1280, 720) if SHOTS else (640, 360)
# the live part asks what happens, not how it looks: tiny and with the track run fast, for a frame of several seconds counts as a
# gap, and a gap gives the land back at once
LIVE, PACE = (160, 90), 4
SEED, AT = 19, 20
# seconds of the made-up track: seen whole from the air, flat in the hush, low through it, over its far edge, going under
AIR, FLAT, LOW, FAR, UNDER = 7.0, 8.6, 11.4, 14.2, 16.2
HIDE = """(() => { const c = document.querySelector('#vg-scene');
  for (const e of document.querySelectorAll('body *')) if (e !== c) e.style.setProperty('visibility', 'hidden', 'important');
  c.style.setProperty('visibility', 'visible', 'important'); return 1; })()"""
D = vb.DRIVER
# pictures drawn by code: [width, height, what fills them]
COVERS = {
    'halves': [256, 256, "g.fillStyle = '#d01818'; g.fillRect(0, 0, 128, 256); g.fillStyle = '#18a040'; g.fillRect(128, 0, 128, 256);"],
    'white': [256, 256, "g.fillStyle = '#fbfbf8'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#e4e4e0'; g.fillRect(60, 90, 130, 24);"],
    'black': [256, 256, "g.fillStyle = '#050506'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#2a2a30'; g.beginPath(); g.arc(128, 128, 60, 0, 7); g.fill();"],
    'few': [256, 256, "g.fillStyle = '#16181f'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#e8412c'; g.beginPath(); g.arc(150, 110, 74, 0, 7); g.fill();"],
    'portrait': [170, 256, "const s = g.createLinearGradient(0, 0, 0, 256); s.addColorStop(0, '#243a7a'); s.addColorStop(0.55, '#d8794a');"
                 " s.addColorStop(1, '#2b1a22'); g.fillStyle = s; g.fillRect(0, 0, 170, 256); g.fillStyle = '#f0c890'; g.beginPath();"
                 " g.ellipse(85, 120, 38, 52, 0, 0, 7); g.fill();"],
}


def cover(b, name):
    """Hand the page a cover (None: the made-up one)."""
    if name is None:
        b.page(f'(async () => {{ {D}.layerCtx().coverPicture = null; return 1; }})()')
        return
    w, h, fill = COVERS[name]
    b.page(f"""(async () => {{ const c = document.createElement('canvas'); c.width = {w}; c.height = {h};
      const g = c.getContext('2d'); {fill} {D}.layerCtx().coverPicture = c; return 1; }})()""")


def still(b, hold, keep=None):
    b.page(f"(async () => {{ const d = {D}; d.layerCtx().coverLand.hold({json.dumps(hold)}); await d.still({SEED}, {AT}); return 1; }})()")
    time.sleep(0.6)
    got = Image.open(io.BytesIO(b.shot())).convert('RGB')
    if SHOTS and keep:
        got.save(os.path.join(SHOTS, f'{keep}.png'))
    return got


def apart(a, b):
    """The share of pixels more than 8 apart."""
    hist = ImageChops.difference(a, b).convert('L').histogram()
    return sum(hist[9:]) / (a.width * a.height)


def lights(a):
    """`(mean, share over 245)` of a picture's light."""
    grey = a.convert('L')
    return ImageStat.Stat(grey).mean[0], sum(grey.histogram()[245:]) / (a.width * a.height)


def probe(b, what):
    return b.page(f'(async () => {D}.layerCtx().coverLand.{what})()')


def no_error(b, cell):
    """Neither the browser nor the page has logged an error."""
    errs = [e for e in (b.errors if vb.engine == 'chromium' else b.collect_errors()) if 'favicon' not in e]
    bad = [x for x in b.page('window.__vg.logs') if x.startswith('error')]
    vb.check(f'{cell}: no page error', not errs and not bad, str((errs + bad)[:3]))


for cell in CELLS:
    gpu = '&vg-gpu=webgl2' if cell == 'webgl2' else ''
    b = vb.make(cell, size=SIZE)
    d = common.Daemon('gungnir2-v2', host='fake')
    try:
        vb.forget(b, d)
        # (the seed's own visit is a plain one on land)
        got = vb.load(b, d, f'?theme=voidgarden&vg-debug=world:ground,city:off,blobs:off,coverland:on,pal:colour{gpu}', settle=2.0)
        vb.check(f'{cell}: the theme mounts', got == 'voidgarden', got)
        time.sleep(4)
        b.page(f'(async () => {D}.freeze())()')
        b.page(HIDE)
        still(b, None)  # (a fresh page's first still on WebGPU is not yet the settled picture, with the field or without)
        land = still(b, None, f'{cell}-land')
        cover(b, 'halves')
        air = still(b, AIR, f'{cell}-halves-air')
        vb.check(f'{cell}: it changes the picture', apart(land, air) > 0.3, f'{apart(land, air):.3f}')
        w, h = air.size
        left = ImageStat.Stat(air.crop((int(w * 0.3), int(h * 0.4), int(w * 0.45), int(h * 0.75)))).mean
        right = ImageStat.Stat(air.crop((int(w * 0.55), int(h * 0.4), int(w * 0.7), int(h * 0.75)))).mean
        vb.check(f'{cell}: from the air the cover is there: red on its left, green on its right',
                 left[0] > left[1] * 1.25 and right[1] > right[0] * 1.1, f'{left} {right}')
        again = still(b, AIR)
        vb.check(f'{cell}: a second of it is one picture', apart(air, again) < 0.002, f'{apart(air, again):.4f}')
        cover(b, None)
        for name, at in (('air', AIR), ('flat', FLAT), ('low', LOW), ('far', FAR), ('under', UNDER)):
            if SHOTS or name == 'low':
                low = still(b, at, f'{cell}-made-{name}')
                vb.check(f'{cell}: {name} is not blank', len(low.getcolors(1 << 21) or range(1 << 21)) > 2000)
        for name in ('white', 'black', 'few', 'portrait'):
            cover(b, name)
            for where, at in (('air', AIR), ('low', LOW)):
                mean, blown = lights(still(b, at, f'{cell}-{name}-{where}'))
                vb.check(f'{cell}: a {name} cover from the {where} keeps its light', 8 < mean < 170 and blown < 0.06, f'{mean:.0f} {blown:.3f}')
        after = still(b, None)
        vb.check(f'{cell}: the land wears its own materials again', b.page(f'(async () => {D}.layerCtx().land.melting)()') is False)
        vb.check(f'{cell}: and draws its own picture', apart(land, after) < 0.002, f'{apart(land, after):.4f}')

        no_error(b, cell)
    finally:
        b.close()
        d.stop()

    # live: the made-up track over and over
    b = vb.make(cell, size=LIVE)
    d = common.Daemon('gungnir2-v2', host='fake')
    try:
        vb.forget(b, d)
        got = vb.load(b, d, f'?theme=voidgarden&vg-debug=world:ground,city:off,blobs:off,coverland:demo{gpu}', settle=2.0)
        probe(b, f'pace = {PACE}')
        ready = vb.poll(lambda: probe(b, 'probe().ready'), secs=600.0, every=2.0)
        vb.check(f'{cell}: a live page makes it beside the frame', ready is True)
        up = vb.poll(lambda: probe(b, 'up'), secs=600.0, every=0.5)
        vb.check(f'{cell}: the land goes under', up is True)
        flew = vb.poll(lambda: probe(b, "state.phase === 'run'"), secs=600.0, every=0.3)
        vb.check(f'{cell}: the camera flies through', flew is True)
        count = probe(b, 'probe().count')
        vb.check(f'{cell}: with columns in every form', count['far'] + count['middle'] + count['near'] > 300, str(count))
        b.page(vb.HIDE)
        time.sleep(2.5)
        b.page(vb.SHOW)
        back = vb.poll(lambda: probe(b, 'up') is False or probe(b, 'state.t') < 2, secs=60.0, every=0.2)
        vb.check(f'{cell}: a page that was hidden has its land again', back is True)
        up = vb.poll(lambda: probe(b, 'up'), secs=600.0, every=0.5)
        b.page(f"""(async () => {{ const p = {D}.layerCtx().coverLand.probe(); window.__gone = 0; window.__made = p.materials.length;
          for (const m of p.materials) m.addEventListener('dispose', () => window.__gone++); return 1; }})()""")
        b.page('(async () => { await __core.remount(); return 1; })()')
        freed = vb.poll(lambda: b.page('window.__made > 8 && window.__gone >= window.__made'), secs=20.0, every=0.5)
        vb.check(f'{cell}: remounting the theme frees every material', up is True and freed is True, str(b.page('[window.__gone, window.__made]')))
        no_error(b, cell)
    finally:
        b.close()
        d.stop()

vb.done('voidgarden_cover_land.py')
