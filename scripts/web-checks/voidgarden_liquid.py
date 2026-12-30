# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's liquid blobs in a browser (layers/liquid.js). A cell is one engine at one tier (`webgl2`: the
stock browser; `webgpu`: the engine's WebGPU switches), every cell the software renderer.
  each finish draws            `?vg-debug=blobs:<finish>` over a ground with a river: balls are drawn, the march target
                               read back holds covered pixels and no channel above the shading's bound, the three
                               finishes colour them differently, the frame differs from the one with `blobs:off`, the
                               same seed and time give the same frame, nothing is logged
  let go while compiling       the layer on its own target, dropped before its compile ends: the texture count comes back
  a visit without them frees   a seed whose visit shows them makes a target and its depth; a seed whose visit does not
                               lets both go (the renderer's texture count comes back)
Usage: python3 voidgarden_liquid.py chromium|firefox [webgl2,webgpu]"""
import sys

import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
WET = 'vj:off,world:ground,ground:follow'
T = 8
READ = f'{DRIVER}.layerCtx().liquid.read()'
PICKS = """(async () => { const K = await import(new URL('assets/themes/voidgarden/layers/liquid-kinds.js', document.baseURI).href);
  const tier = %s; const all = Array.from({ length: 200 }, (_, i) => i + 1);
  return { shown: all.filter((s) => K.pickLiquid(s, 'ground', true, tier).shown).slice(0, 8),
    hidden: all.find((s) => !K.pickLiquid(s, 'ground', true, tier).shown) }; })()"""
EARLY = """(async () => { const d = %s; const at = new URL('assets/themes/voidgarden/', document.baseURI).href;
  d.freeze(); const ctx = d.layerCtx(); const { liquidLayer } = await import(at + 'layers/liquid.js');
  let before = null; const out = [];
  // the first round runs to the end, so what a compile makes once and keeps for all is in the count taken after it
  for (const ms of [8000, 0, 5, 40]) {
    const keep = ctx.liquid; const layer = liquidLayer(ctx, { asked: 'on' });
    layer.build(7); layer.prepare('ground', 7); ctx.liquid = keep;
    await new Promise((r) => setTimeout(r, ms)); layer.dispose();
    await new Promise((r) => setTimeout(r, 6000));
    if (before === null) before = d.textures(); else out.push(d.textures() - before);
  }
  return out; })()""" % DRIVER


def frame(b, seed):
    """The statistics of the frame of `seed`, then its still on the canvas: a still keeps its own build, so the layer's state
    and the renderer's textures are the ones of that seed. Two calls, each short on a software renderer."""
    f = b.page(f"""(async () => {{ const d = {DRIVER}; d.freeze(); d.hold(0, 60);
      const f = await d.frame({seed}, {T}); return {{ mean: f.mean, luma: f.luma, lit: f.lit }}; }})()""")
    f.update(b.page(f"""(async () => {{ const d = {DRIVER}; await d.still({seed}, {T});
      return {{ state: {{ ...d.layerCtx().liquid }}, textures: d.textures() }}; }})()"""))
    return f


def start(b, d, words, cell):
    load(b, d, f'?theme=voidgarden&vg-debug={words}')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), vb.START_S, 0.3)
    return tier == cell and poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, vb.START_S)


def picture(f):
    return (f['luma'], f['lit'], f['mean'])


for cell in CELLS:
    d = vb.common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        check(f'[{cell}] blobs:off draws on the {cell} tier', start(b, d, f'{WET},blobs:off', cell))
        plain = frame(b, 7)
        check(f'[{cell}] blobs:off makes nothing', plain['state']['made'] == 0 and not plain['state']['shown'], plain['state'])
        colours = {}
        for finish in ('chrome', 'oil', 'glass'):
            ok = start(b, d, f'{WET},blobs:{finish}', cell)
            first = frame(b, 7)
            again = frame(b, 7)
            st = first['state']
            check(f'[{cell}] blobs:{finish} draws on the {cell} tier', ok)
            check(f'[{cell}] blobs:{finish}: the cluster is built with its balls and the finish asked',
                  st['built'] and st['count'] > 5 and st['finish'] == finish, st)
            got = b.page(READ)
            colours[finish] = tuple(got['sum'])
            check(f'[{cell}] blobs:{finish}: no channel of it runs away', 0 < got['peak'] <= 8, got['peak'])
            check(f'[{cell}] blobs:{finish}: the march draws the cluster into its target', got['covered'] > 200, got)
            check(f'[{cell}] blobs:{finish}: the same seed and time give the same frame', picture(first) == picture(again))
            check(f'[{cell}] blobs:{finish}: the frame differs from the plain one', picture(first) != picture(plain),
                  [picture(first), picture(plain)])
            found = vb.logs(b)
            check(f'[{cell}] blobs:{finish}: no console error or warning, no CSP violation, no page error', found == [], found[:4])
        check(f'[{cell}] the three finishes colour the cluster differently', len(set(colours.values())) == 3, colours)
        check(f'[{cell}] the plain scene draws', start(b, d, WET, cell))
        leaks = b.page(EARLY)
        check(f'[{cell}] let go 0, 5 and 40 ms into its compile, it leaves no texture behind', leaks == [0, 0, 0], leaks)
        check(f'[{cell}] the plain scene draws again', start(b, d, WET, cell))
        picks = b.page(PICKS % f'{DRIVER}.tier()')
        hidden = picks['hidden']
        # a shown visit still waits when the centre piece leaves it no room: take the first that draws
        shown = next((s for s in picks['shown'] if frame(b, s)['state']['count'] > 5), None)
        check(f'[{cell}] some seed shows them and some does not', bool(shown and hidden), [shown, hidden])
        if shown and hidden:
            # (the rest of the two scenes has textures of its own, more in the one or in the other: the shown one is told from itself without them)
            start(b, d, f'{WET},blobs:off', cell)
            frame(b, hidden)
            bare = frame(b, shown)['textures']
            start(b, d, WET, cell)
            frame(b, hidden)
            before = frame(b, hidden)['textures']
            on = frame(b, shown)
            check(f'[{cell}] a visit that shows them makes the target and its depth ({on["textures"]} textures, {bare} without them, {before} in the scene before)',
                  on['state']['built'] and on['textures'] >= bare + 2, [before, bare, on['textures'], on['state']])
            off = frame(b, hidden)
            check(f'[{cell}] a visit without them lets both go', off['textures'] <= before, [before, off['textures']])
        found = vb.logs(b)
        check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])
    finally:
        b.close()
        d.stop()

vb.done('voidgarden_liquid.py')
