# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's endless zoom (themes/voidgarden/vj/zoom.js, tsl/zoom.js, layers/zoom.js), in one browser at each tier: a held
moment of a fall changes the picture, and repeats; with none coming, and
once it is over, there is no pass and the picture is the scene's own; a live page told `warp:zoom` compiles the pass before the fall begins, falls,
changes the world as it throws, survives a resize in the fall and lets the pass go after it; remounting the theme in a fall leaves
nothing behind. A frame longer than a second ends a fall (vj/conductor.js), so on a machine that slow the change is said to be not
looked at. No page error. Run: python3 voidgarden_zoom.py chromium|firefox [webgl2,webgpu]"""
import io
import sys
import time

import common
import voidgarden_base as vb
from PIL import Image, ImageChops

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
SIZE = (640, 360)
LIVE = (320, 180)
SEED = 3
# seconds into the made-up run (vj/zoom.js `STILL`): the glass at rest in the build, late and fast, and after it is over
FALL, FAST, OVER = 7.6, 12.9, 15.7
HIDE = """(() => { const c = document.querySelector('#vg-scene');
  for (const e of document.querySelectorAll('body *')) if (e !== c) e.style.setProperty('visibility', 'hidden', 'important');
  c.style.setProperty('visibility', 'visible', 'important'); return 1; })()"""
D = vb.DRIVER
# the pictures compared are all of the same budget: a page that ran on a busy machine has let go of some of the scene
FREEZE = f'(async () => {{ {D}.freeze(); {D}.hold(0, 60); return 1; }})()'
# the picture drawn is on the screen: the GPU's work is done and two frames have gone by
DONE = f"""(async () => {{ const r = {D}.layerCtx().gpu.renderer.backend; if (r.device) await r.device.queue.onSubmittedWorkDone(); else r.gl?.finish?.();
  for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done)); return 1; }})()"""
# every frame of the live page: the worlds seen, and the longest frame of a fall
WATCH = f"""(async () => {{ const d = {D}; const w = window.__zoom = {{ worlds: [], longest: 0 }}; let last = 0;
  const f = (now) => {{ const c = d.layerCtx(); const falls = c?.zoomFalls === true; const k = d.perf().seeds.layers; if (w.worlds.at(-1) !== k) w.worlds.push(k);
    if (falls && last) w.longest = Math.max(w.longest, (now - last) / 1000); last = falls ? now : 0; requestAnimationFrame(f); }};
  requestAnimationFrame(f); return 1; }})()"""


def still(b, at):
    b.page(f'(async () => {{ await {D}.still({SEED}, {at}); return 1; }})()')
    b.page(DONE)
    time.sleep(0.6)
    shot = b.shot()
    end = time.time() + 20
    while time.time() < end:
        time.sleep(0.4)
        last, shot = shot, b.shot()
        if last == shot:
            break
    return Image.open(io.BytesIO(shot)).convert('RGB')


def apart(a, b):
    """The share of pixels more than 8 apart."""
    hist = ImageChops.difference(a, b).convert('L').histogram()
    return sum(hist[9:]) / (a.width * a.height)


def probe(b):
    return b.page(f'(async () => {{ const c = {D}.layerCtx(); return c?.chain?.zoomProbe ?? null; }})()')


for cell in CELLS:
    b = vb.make(cell, size=SIZE)
    d = common.Daemon('gungnir2-v2', host='fake')
    try:
        vb.forget(b, d)
        gpu = '&vg-gpu=webgl2' if cell == 'webgl2' else ''
        words = 'world:data,pal:colour'

        # held moments
        got = vb.load(b, d, f'?theme=voidgarden&vg-debug={words}{gpu}', settle=2.0)
        vb.check(f'{cell}: the theme mounts', got == 'voidgarden', got)
        time.sleep(4)
        b.page(FREEZE)
        b.page(HIDE)
        vb.check(f'{cell}: with no fall there is no pass', probe(b) is None)
        still(b, FALL)  # (the first still of a page is not compared: on WebGPU the scene alone draws it otherwise than the next)
        plain = still(b, FALL)
        vb.check(f'{cell}: the scene alone repeats', apart(plain, still(b, FALL)) < 0.002)
        plain_over = still(b, OVER)
        got = vb.load(b, d, f'?theme=voidgarden&vg-debug={words},warp:zoom{gpu}', settle=2.0)
        time.sleep(4)
        b.page(FREEZE)
        b.page(HIDE)
        still(b, FALL)
        fall = still(b, FALL)
        vb.check(f'{cell}: the pass draws a held fall', (probe(b) or {}).get('fresh') is True, str(probe(b)))
        vb.check(f'{cell}: a fall changes the picture', apart(plain, fall) > 0.1, f'{apart(plain, fall):.3f}')
        vb.check(f'{cell}: and is not blank', len(fall.getcolors(1 << 20) or range(1 << 20)) > 200)
        again = still(b, FALL)
        vb.check(f'{cell}: and repeats', apart(fall, again) < 0.002, f'{apart(fall, again):.4f}')
        fast = still(b, FAST)
        vb.check(f'{cell}: late in it the speed draws', apart(fall, fast) > 0.1, f'{apart(fall, fast):.3f}')
        over = still(b, OVER)
        vb.check(f'{cell}: over, the pass is let go', probe(b) is None, str(probe(b)))
        vb.check(f'{cell}: and the picture is the scene again', apart(plain_over, over) < 0.002, f'{apart(plain_over, over):.4f}')

        # live: the word prepares a world and the pass, falls, and throws the world out
        b.resize(*LIVE)
        got = vb.load(b, d, f'?theme=voidgarden&vg-debug=warp:zoom{gpu}', settle=2.0)
        ready = vb.poll(lambda: (probe(b) or {}).get('ready') is True, secs=600.0, every=1.0)
        vb.check(f'{cell}: a live page compiles the pass ahead', ready is True, str(probe(b)))
        b.page(WATCH)
        falls = vb.poll(lambda: (probe(b) or {}).get('fresh') is True, secs=600.0, every=0.5)
        vb.check(f'{cell}: and falls', falls is True, str(probe(b)))
        b.resize(400, 240)
        time.sleep(1)
        p = probe(b) or {}
        size = b.page('(() => { const c = document.querySelector("#vg-scene"); return [c.width, c.height]; })()')
        vb.check(f'{cell}: at the canvas\'s size, also after a resize', not p.get('fresh') or p.get('size') == size, f'{p.get("size")} {size}')
        changed = vb.poll(lambda: len(b.page('window.__zoom.worlds')) > 1, secs=180.0, every=0.5)
        longest = b.page('window.__zoom.longest')
        if not changed and longest > 1:
            print(f'info {cell}: a frame of a fall took {longest:.1f} s, which ends it: the change of worlds was not looked at')
        else:
            vb.check(f'{cell}: the world changes in it', changed is True, f'the longest frame {longest:.2f} s')
        gone = vb.poll(lambda: (probe(b) or {}).get('fresh') is not True, secs=120.0, every=0.5)
        vb.check(f'{cell}: and the pass rests after it', gone is True, str(probe(b)))
        vb.poll(lambda: (probe(b) or {}).get('fresh') is True, secs=120.0, every=0.5)
        b.page('(async () => { await __core.remount(); return 1; })()')
        time.sleep(2)
        shot = Image.open(io.BytesIO(b.shot())).convert('RGB')
        vb.check(f'{cell}: remounted in a fall, the theme draws', len(shot.getcolors(1 << 20) or range(1 << 20)) > 200)
        errs = [e for e in (b.errors if vb.engine == 'chromium' else b.collect_errors()) if 'favicon' not in e]
        bad = [x for x in b.page('window.__vg.logs') if x.startswith('error')]
        vb.check(f'{cell}: no page error', not errs and not bad, str((errs + bad)[:3]))
    finally:
        b.close()
        d.stop()

vb.done('voidgarden_zoom.py')
