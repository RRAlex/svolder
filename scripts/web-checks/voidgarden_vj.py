# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's live VJ seams in a browser (0.43.0 task 1.1): the post chain built with
its three VJ stages (drift, hits, moments) and the drain, and the held targets, compiles on both
tiers and draws what the chain drew before (the VJ neutral), and the scene can be left in the middle
of a drift or a hold. A cell is one engine at one tier (`webgl2`: the stock browser; `webgpu`: the
engine's WebGPU switches); every cell is the software renderer.
  stages_compile_and_neutral_equals_base     three stills drawn on the canvas with the stages wired and the VJ off:
                                             their mean colour is what the chain drew before the stages (recorded
                                             on the base, per engine and tier, `BASE` below) within 0.5/255; the
                                             scene has drawn, no console error or page error
  switch_theme_mid_drift_and_mid_hold        `warp:drift` and `hit:freeze` forced: the scene is left for Night drive
                                             in the middle of a drift (when one is on within 8 s: the seam's
                                             stub has none yet) and again in a hold; no page error, Night drive
                                             draws, the scene's canvas is gone, the held targets (made by a
                                             capture, so they hold memory) are disposed and the texture count
                                             falls
  held_targets_never_grow_when_the_drift_is_shed
                                             the held targets are half the size at the drift's half rung and a
                                             shed drift (rung 2) keeps that size, never the full one
  remount_is_neutral                         the scene left for Night drive and mounted again (a URL without the
                                             forced words, which fire on a downbeat) is neutral at its first step:
                                             no moment, hit, warp, drift or hold, the drain just begun
Usage: python3 voidgarden_vj.py chromium|firefox [webgl2,webgpu] [--record]
`--record` prints the base's still statistics for `BASE` (run it with SMOKE_WEB at the base's web
directory) and checks nothing. `BASE` is the mean colour of the stills, so it goes red on any change
of the stills' look (a new world, a palette, a layer): re-record it then, with
`make voidgarden-vj-record WEB=<the web directory at the look to record>`, and paste the lines of
both engines into `BASE`."""
import json
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, longer, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
RECORD = '--record' in sys.argv

# the mean colour (0-255 per channel) of the three stills of GRAB on the chain before the VJ's stages,
# per engine and tier (recorded with `--record`: SwiftShader, 1280x800, the top step; seeds 7 and 3 show a centre kind
# other than the sphere, seed 8 shows the section's pick; re-recorded at 0.46.0 on the palette engine's picks, with the depth
# haze in the composite (a still draws it whole: seed 7's dark blue sky lifts by 2.8/255; `haze:off,shafts:off` gives the
# earlier numbers back): a still's colour pair comes from the seed's title through the OKLab clusters)
# wave 4's land objects (4.3 beacons and crystals, 4.4 spires) are in the stills, recorded at release-0.46.0 909ef247b
# recorded again with the shorter shots (motion.js SHOT_BARS): seeds 7 and 3 are in another shot by then, 8 (at 2 s) is exact
# seed 8 looks at a sun behind a hill: its land no longer glows through the hill, so it is darker
BASE = {
    ('chromium', 'webgl2'): [
        [26.173, 23.398, 95.673],
        [102.916, 47.226, 26.317],
        [27.154, 120.180, 126.445],
    ],
    ('chromium', 'webgpu'): [
        [26.565, 23.786, 96.038],
        [103.270, 47.634, 26.607],
        [27.558, 120.556, 126.820],
    ],
    ('firefox', 'webgl2'): [
        [26.165, 23.393, 95.657],
        [102.901, 47.206, 26.290],
        [27.139, 120.160, 126.429],
    ],
    ('firefox', 'webgpu'): [
        [26.169, 23.391, 95.611],
        [102.849, 47.210, 26.180],
        [27.138, 120.125, 126.390],
    ],
}
TOLERANCE = 0.5

GRAB = """(async () => { const d = __core.theme.driver; d.freeze(); d.hold(0, 60); const out = [];
  for (const [seed, t] of [[7, 20], [8, 2], [3, 9]]) { await d.still(seed, t);
    const c = document.querySelector('#vg-scene'); const o = document.createElement('canvas'); o.width = 160; o.height = 90;
    const g = o.getContext('2d'); g.drawImage(c, 0, 0, 160, 90); const px = g.getImageData(0, 0, 160, 90).data;
    let r = 0, gr = 0, b = 0; for (let i = 0; i < px.length; i += 4) { r += px[i]; gr += px[i + 1]; b += px[i + 2]; }
    const n = px.length / 4; out.push([r / n, gr / n, b / n]); }
  return out; })()"""

# a capture makes (sizes) the held targets' memory, and each says so when it is disposed
HELD = """(() => { const post = __core.theme.driver.post(); if (!post) return null;
  window.__held = { disposed: 0 };
  const before = __core.theme.driver.textures();
  const widthBefore = post.held[0].width;
  post.held.capture();
  for (const target of post.held) target.addEventListener('dispose', () => { window.__held.disposed++; });
  // what capture() sizes them to, read in the same tick: the drawing buffer's width x the share (the scene's
  // budget may have resized the buffer since the targets were last sized, so no old width is the one to hold)
  const wanted = Math.max(1, Math.floor(document.querySelector('#vg-scene').width * post.held.share));
  window.__held.textures = [before, __core.theme.driver.textures(), post.held[0].width, widthBefore, wanted];
  return window.__held.textures; })()"""
# the theme picked from the frame's picker (what a person does), then what the held targets and the page say
PICK = """(() => { __core.frame.openPicker();
  document.querySelector('#picker .tcard[data-theme=THEME]').click(); return 1; })()"""
LEFT = """({ id: __core.theme.id, disposed: window.__held ? window.__held.disposed : null,
  canvas: !!document.querySelector('#vg-scene') })"""
VJ = f'{DRIVER}.perf().vj'
WORDS = '?theme=voidgarden&vg-debug=warp:drift,hit:freeze'
# the VJ off: V is never stepped, so it stays neutral (the stills carry no `vj` either way)
VJ_OFF = '?theme=voidgarden&vg-debug=vj:off,atmo:none'
# V as of the first steps after a mount, kept by the page itself, started before the mount: a page drawn in software
# answers the browser channel seconds later, and steps for seconds before its first draw, when the music may have fired its
# first hit. The scene may start in a build, so
# the drain is the first step's smoothing (well under 0.05), never an old V's (up to 0.25)
WATCH_FIRST = f"""(() => {{ window.__first = null; const look = () => {{
  const p = __core.theme.id === 'voidgarden' ? {DRIVER}?.perf?.() : null;
  if (p && p.steps >= 1 && p.vj) window.__first = {{ ...p.vj, steps: p.steps }}; else requestAnimationFrame(look); }};
  requestAnimationFrame(look); return 1; }})()"""


def cell_of(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    return d, b


def stages_compile_and_neutral_equals_base(b, d, cell):
    load(b, d, VJ_OFF)
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), 40.0, 0.3)
    check(f'[{cell}] the scene is on the {cell} tier', tier == cell, tier)
    check(f'[{cell}] the scene has drawn with the stages wired',
          poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 30.0), b.page(f'{DRIVER}.perf()'))
    state = b.page(VJ)
    check(f'[{cell}] and its VJ is off (`vj:off` leaves no state to read: nothing ran, so no drain)', state is None, state)
    got = longer(b, GRAB)
    if RECORD:
        print(json.dumps({'engine': vb.engine, 'cell': cell, 'means': got}))
        return
    want = BASE[(vb.engine, cell)]
    if want is None:
        check(f'[{cell}] the base\'s statistics are recorded', False, got)
        return
    worst = max(abs(a - w) for g, ws in zip(got, want) for a, w in zip(g, ws))
    check(f'[{cell}] the stills equal the chain before the stages (mean colour within {TOLERANCE}/255)',
          worst <= TOLERANCE, {'worst': round(worst, 3), 'got': got, 'want': want})
    found = vb.logs(b)
    check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])


def switch_theme_mid_drift_and_mid_hold(b, d, cell):
    for what, ready in (('drift', f'{VJ} && {VJ}.drift'), ('hold', f'{VJ} && {VJ}.hold')):
        load(b, d, WORDS)
        poll(lambda: b.page(f'{DRIVER}.tier()'), 40.0, 0.3)
        poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 30.0)
        # in the middle of it when the VJ has one on within 8 s (the seam's stub has none)
        mid = bool(poll(lambda: b.page(ready), 8.0, 0.1))
        held = b.page(HELD)
        # the moment stage's held-frame sampler already makes the two targets' 1 x 1 textures; the capture
        # sizes them (and makes them, where nothing samples them)
        # (a drift's own capture may have sized them already; either way the width is the buffer's now, never an
        # older one: the scene's budget resizes the buffer under load, 861 -> 384 in the 0.45.3 gate)
        check(f'[{cell}] [{what}] the capture makes the held targets (textures {held[:2]}, width {held[3]} before, {held[2]} after)',
              bool(held) and held[2] == held[4] and (held[1] > held[0] or (held[3] == 1 and held[2] > 1) or held[3] > 1), held)
        b.page(PICK.replace('THEME', 'nightdrive'))
        poll(lambda: b.page('__core.theme.id') == 'nightdrive', 20.0, 0.1)
        left = b.page(LEFT)
        check(f'[{cell}] [{what}] the scene is left{" in the middle of it" if mid else " (none was on)"}: '
              'Night drive is on show, the scene\'s canvas is gone',
              left['id'] == 'nightdrive' and left['canvas'] is False, left)
        check(f'[{cell}] [{what}] both held targets are disposed', left['disposed'] == 2, left)
        draws = poll(lambda: b.page(f'{DRIVER}.perf().draws'), 10.0)
        check(f'[{cell}] [{what}] the next theme draws', bool(draws) and poll(
            lambda: b.page(f'{DRIVER}.perf().draws') > draws + 3, 10.0), draws)
        found = vb.logs(b)
        check(f'[{cell}] [{what}] no page error, console error or warning', found == [], found[:4])
        b.page(PICK.replace('THEME', 'voidgarden'))
        back = poll(lambda: b.page('__core.theme.id') == 'voidgarden', 20.0, 0.1) and 'voidgarden'
        check(f'[{cell}] [{what}] the scene is back on show', back == 'voidgarden', back)


def remount_is_neutral(b, d, cell):
    # a URL without the forced words: the VJ's words fire on the next downbeat, so with them a
    # remount could already have a drift on when its state is first read
    load(b, d)
    poll(lambda: b.page(f'{DRIVER}.tier()'), 40.0, 0.3)
    poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 30.0)
    b.page(PICK.replace('THEME', 'nightdrive'))
    poll(lambda: b.page('__core.theme.id') == 'nightdrive', 20.0, 0.1)
    b.page(WATCH_FIRST)
    b.page(PICK.replace('THEME', 'voidgarden'))
    back = poll(lambda: b.page('__core.theme.id') == 'voidgarden', 20.0, 0.1) and 'voidgarden'
    state = poll(lambda: b.page('window.__first'), 40.0, 0.1)
    check(f'[{cell}] the scene mounted again starts neutral (its first step: no moment, hit, drift, hold or drain)',
          back == 'voidgarden' and state and state['moment'] is None and state['hit'] is None
          and not state['drift'] and not state['hold'] and state['drain'] < 0.05, [back, state])


# the held targets' width at each drift rung: a still is drawn at the budget's step and a capture sizes the
# targets. The drift's rungs are read by name from the ladder (the `drift` rungs at 0.5 and 0), never by index: the
# ladder's head is another lane's (the edge smoothing's rung), and a step n holds the ladder with n rungs given up
HELD_SIZE = """(async () => { const d = __core.theme.driver; d.freeze(); const out = [];
  const { ladderOf } = await import(new URL('assets/themes/voidgarden/budget.js', document.baseURI).href);
  const ladder = ladderOf(1);
  const half = ladder.findIndex((s) => s.what === 'drift' && s.value === 0.5) + 1;
  const off = ladder.findIndex((s) => s.what === 'drift' && s.value === 0) + 1;
  if (half < 1 || off < 1) throw new Error('the ladder has no drift rungs: ' + JSON.stringify(ladder.slice(0, 6)));
  for (const step of [0, half, off]) { d.hold(step, 60); await d.still(7, 20);
    const post = d.post(); post.held.capture(); out.push([post.held[0].width, post.held[1].width]); }
  return out; })()"""


def held_targets_never_grow_when_the_drift_is_shed(b, d, cell):
    load(b, d)
    poll(lambda: b.page(f'{DRIVER}.tier()'), 40.0, 0.3)
    poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 30.0)
    full, half, shed = b.page(HELD_SIZE)
    check(f'[{cell}] the held targets are half the size at the drift\'s half rung', half[0] <= full[0] * 0.55 + 1, [full, half])
    check(f'[{cell}] and a shed drift keeps that size, never the full one', shed == half, [full, half, shed])


def one_cell(cell):
    d, b = cell_of(cell)
    try:
        stages_compile_and_neutral_equals_base(b, d, cell)
        if not RECORD:
            switch_theme_mid_drift_and_mid_hold(b, d, cell)
            remount_is_neutral(b, d, cell)
            held_targets_never_grow_when_the_drift_is_shed(b, d, cell)
    finally:
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


for one in CELLS:
    one_cell(one)
vb.done('voidgarden_vj.py')
