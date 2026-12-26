# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's flora and water kinds in a browser (0.43.0 task 2.4). A cell is one engine at one tier
(`webgl2`: the stock browser; `webgpu`: the engine's WebGPU switches); every cell is the software renderer.
  every_flora_word_draws       `?vg-debug=flora:<word>` for each of the six plants (mushrooms, kelp, cables,
                               lightposts, cacti, the crystal grove): the scene is on the cell's tier, draws, logs nothing, the frame
                               of a seed and time is the same twice and differs from the plain frame's; a still of
                               each in /tmp/svolder/2.4/stills (for looking)
  every_water_word_draws       the same for `water:<word>` (ice, oil, lava, data) over the plain frame
  every_spire_word_draws       (0.46.0 task 4.4) `spire:<needles|slabs|columns>` over a spire-forest ground: each form
                               draws, is the same twice, differs from the other two (with the cover asked bare, so
                               only the form differs), no console error; `spire:<bare|moss|frost>` differ from each
                               other on a needle ground (moss and frost show); stills in /tmp/svolder/w460-4.4b/stills
Usage: python3 voidgarden_flora.py chromium|firefox [webgl2,webgpu]"""
import json
import os
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
OUT = '/tmp/svolder/2.4/stills'
SPIRE_OUT = '/tmp/svolder/w460-4.4b/stills'

FLORA = ['mushrooms', 'kelp', 'cables', 'lightposts', 'cacti', 'crystal']
WATER = ['ice', 'oil', 'lava', 'data']
SEED_T = (7, 20)
# seed 7 flies the plains ground form (no river in its frame), and the oil sheen shows only where
# there is water (ice, lava and the data stream force their own cover): the water words take the follow form
WET = ',ground:follow'
FRAME = f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60);
  const f = await d.frame({SEED_T[0]}, {SEED_T[1]}); return {{ mean: f.mean, luma: f.luma, lit: f.lit }}; }})()"""


def start(b, d, words, cell):
    load(b, d, f'?theme=voidgarden&vg-debug={words}')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), 40.0, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, 30.0)


def differs(a, c):
    return abs(a['luma'] - c['luma']) > 1e-6 or a['lit'] != c['lit'] or a['mean'] != c['mean']


def words_draw(b, d, cell, prefix, words, label, extra=''):
    os.makedirs(OUT, exist_ok=True)
    check(f'[{cell}] the plain scene is on the {cell} tier and drew', start(b, d, f'vj:off{extra}', cell))
    plain = b.page(FRAME)
    for word in words:
        ok = start(b, d, f'vj:off,{prefix}:{word}{extra}', cell)
        first = b.page(FRAME)
        again = b.page(FRAME)
        check(f'[{cell}] {prefix}:{word} draws on the {cell} tier', ok)
        check(f'[{cell}] {prefix}:{word}: the same seed and time give the same frame', first == again, [first, again])
        check(f'[{cell}] {prefix}:{word}: the frame differs from the plain {label}\'s', differs(first, plain), [first, plain])
        with open(f'{OUT}/{prefix}-{word}-{vb.engine}-{cell}.png', 'wb') as f:
            f.write(b.shot())
        found = vb.logs(b)
        check(f'[{cell}] {prefix}:{word}: no console error or warning, no CSP violation, no page error',
              found == [], found[:4])


SPIRES = ',arch:spires,ground:open'
SPIRE_SEED_T = (7, 20)
SPIRE_FRAME = FRAME.replace(f'd.frame({SEED_T[0]}, {SEED_T[1]})', f'd.frame({SPIRE_SEED_T[0]}, {SPIRE_SEED_T[1]})')


def spire_frames(b, d, cell, words, tag):
    os.makedirs(SPIRE_OUT, exist_ok=True)
    got = {}
    for word in words:
        ok = start(b, d, f'vj:off{SPIRES},{word}', cell)
        first = b.page(SPIRE_FRAME)
        again = b.page(SPIRE_FRAME)
        check(f'[{cell}] {word} draws on the {cell} tier', ok)
        check(f'[{cell}] {word}: the same seed and time give the same frame', first == again, [first, again])
        with open(f'{SPIRE_OUT}/{tag}-{word.replace(":", "-").replace(",", "_")}-{vb.engine}-{cell}.png', 'wb') as f:
            f.write(b.shot())
        found = vb.logs(b)
        check(f'[{cell}] {word}: no console error or warning, no CSP violation, no page error', found == [], found[:4])
        got[word] = first
    for i, a in enumerate(words):
        for c in words[i + 1:]:
            check(f'[{cell}] {a} and {c} draw different frames', differs(got[a], got[c]), [got[a], got[c]])


def every_spire_word_draws(b, d, cell):
    forms = [f'spire:{k},spire:bare' for k in ('needles', 'slabs', 'columns')]
    spire_frames(b, d, cell, forms, 'form')
    # the covers on one ground (needles): bare rock, moss and frost each differ
    spire_frames(b, d, cell, [f'spire:needles,spire:{k}' for k in ('bare', 'moss', 'frost')], 'cover')


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    # a small picture: the frames compared are drawn at a size of their own, the canvas only has to keep its pace
    b = vb.make(cell, size=(640, 400))
    try:
        words_draw(b, d, cell, 'flora', FLORA, 'frame')
        words_draw(b, d, cell, 'water', WATER, 'frame', WET)
        every_spire_word_draws(b, d, cell)
    finally:
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


for one in CELLS:
    one_cell(one)
vb.done('voidgarden_flora.py')
