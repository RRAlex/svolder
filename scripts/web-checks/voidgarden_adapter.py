# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Which renderer the browser checks really run on (0.43.0 task L2.7). Every cell must draw on a
software renderer, never the machine's GPU: Chromium on SwiftShader, Firefox on lavapipe (WebGPU)
and llvmpipe (WebGL2). The page reads what the engine reports: `navigator.gpu.requestAdapter()`
-> `adapter.info` (vendor, architecture, description) and the WebGL2 renderer string
(WEBGL_debug_renderer_info). Firefox leaves the adapter's text fields empty; a software adapter (lavapipe) is
there flagged `isFallbackAdapter`, which counts as software too. A cell that names anything else (an AMD, Intel or NVIDIA part) fails.
  [webgl2] the WebGL2 renderer string names a software renderer
  [webgpu] the WebGPU adapter's info names a software renderer, and so does the WebGL2 string
  [none]   no WebGL2 context and no WebGPU adapter
Usage: python3 voidgarden_adapter.py chromium|firefox [webgl2,webgpu,none]"""
import re
import sys

import common
import voidgarden_base as vb
from voidgarden_base import check

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu,none').split(',')
SOFT = r'swiftshader|lavapipe|llvmpipe|software|llvm|softpipe'

READ = """(async () => {
  const out = { gl: null, adapter: null };
  try { const c = document.createElement('canvas'); const g = c.getContext('webgl2');
    if (g) { const x = g.getExtension('WEBGL_debug_renderer_info');
      out.gl = x ? g.getParameter(x.UNMASKED_VENDOR_WEBGL) + ' | ' + g.getParameter(x.UNMASKED_RENDERER_WEBGL)
                 : 'no debug info: ' + g.getParameter(g.VERSION); } } catch (e) { out.glError = String(e); }
  try { if (navigator.gpu) { const a = await navigator.gpu.requestAdapter();
    if (a) { const i = a.info || (a.requestAdapterInfo ? await a.requestAdapterInfo() : {});
      out.adapter = [i.vendor, i.architecture, i.device, i.description].join(' | ')
        + ' | fallback=' + (i.isFallbackAdapter ?? a.isFallbackAdapter); } } } catch (e) { out.adapterError = String(e); }
  return out; })()"""


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        got = b.page(READ)
        print(f'read [{vb.engine} {cell}]: {got}')
        soft = lambda s: bool(s) and bool(re.search(SOFT, s, re.I) or s.endswith('fallback=true'))
        if cell == 'none':
            check(f'[{cell}] no WebGL2 renderer and no WebGPU adapter', not got['gl'] and not got['adapter'], got)
            return
        check(f'[{cell}] the WebGL2 renderer is a software one', soft(got['gl']), got)
        if cell == 'webgpu':
            check(f'[{cell}] the WebGPU adapter is a software one', soft(got['adapter']), got)
    finally:
        b.close()
        d.stop()


for one in CELLS:
    one_cell(one)
vb.done('voidgarden_adapter.py')
