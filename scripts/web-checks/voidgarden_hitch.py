# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden makes nothing on a live frame after its first picture: what shows for the first time some seconds in (a flash, a
veil, the split backdrop, another centre kind, the next world) was compiled in the background before, and what was made is not
made again. Counted at the renderer over `SECONDS` of the fake player's loop, the page's own frames only: a render pipeline the
draw waits for (`createRenderPipeline` with no promise list; a compile ahead hands one in), a shader built from its nodes in the
draw's own call, and the same two for compute. Per renderer (`webgl2`, `webgpu`) and visit:
  loop    the visit as it comes
  glass   the monolith on the ground: its glass (two sides, two pipelines) under a floor that turns wet and dry
  <renderer>_<visit>_makes_nothing_on_a_live_frame    0, or only names of `ALLOWED` (each with its reason)
The canvas is small: a software renderer draws few frames a second, and each frame takes all that came since the last one.
Usage: python3 voidgarden_hitch.py chromium|firefox [webgl2,webgpu] [loop,glass] [seconds]"""
import sys
import time

import common

engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
TIERS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
VISITS = (sys.argv[3] if len(sys.argv) > 3 else 'loop,glass').split(',')
SECONDS = float(sys.argv[4]) if len(sys.argv) > 4 else 40.0
WORDS = {'loop': '', 'glass': 'centre:monolith,world:ground'}
# what a live frame may make: part of the material's name, and why it is not made ahead
ALLOWED = {}
SIZE = (240, 135)
FLAGS = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader']
FIREFOX_WEBGPU = ['user_pref("dom.webgpu.enabled", true);']
BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""
WATCH = """(() => {
  const H = window.__hitch = { live: [], draws: 0, ahead: 0, first: 0, tier: null };
  const hook = () => {
    const ctx = window.__core?.theme?.driver?.layerCtx?.();
    const renderer = ctx?.gpu?.renderer;
    if (!renderer || !ctx.render) { setTimeout(hook, 5); return; }
    H.tier = ctx.gpu.tier;
    const draw = ctx.render;
    ctx.render = (...a) => { draw(...a); if (++H.draws === 1) H.first = performance.now(); };
    const nameOf = (ro) => {
      const up = [];
      for (let o = ro.object; o && up.length < 3; o = o.parent) up.push(o.name || o.type);
      return `${ro.material.name || ro.material.type}#${ro.material.id} ${up.join('<')}`;
    };
    const saw = (kind, name, began) => {
      if (H.draws < 1) return;
      const now = performance.now();
      H.live.push({ kind, name, ms: Math.round(now - began), at: Math.round((now - H.first) / 100) / 10, draw: H.draws });
    };
    const { backend, _nodes: nodes } = renderer;
    const pipeline = backend.createRenderPipeline.bind(backend);
    backend.createRenderPipeline = (ro, promises) => {
      const began = performance.now();
      const made = pipeline(ro, promises);
      if (promises) H.ahead++; else saw('pipeline', nameOf(ro), began);
      return made;
    };
    const compute = backend.createComputePipeline.bind(backend);
    backend.createComputePipeline = (p, bindings, promises) => {
      const began = performance.now();
      const made = compute(p, bindings, promises);
      if (promises) H.ahead++; else saw('compute pipeline', p.computeProgram?.name || 'compute', began);
      return made;
    };
    const build = nodes.getForRender.bind(nodes);
    nodes.getForRender = (ro, waits = null) => {
      const known = waits !== null || nodes.get(ro).nodeBuilderState !== undefined || nodes.nodeBuilderCache.has(nodes.getForRenderCacheKey(ro));
      const began = performance.now();
      const made = build(ro, waits);
      if (!known) saw('shader', nameOf(ro), began);
      return made;
    };
  };
  hook();
})();"""
READ = """(() => { const { live, draws, ahead, first, tier } = window.__hitch;
  return { live, draws, ahead, first, tier, now: performance.now() }; })()"""
t0 = time.time()
passed, fails = 0, []


def check(name, cond, detail=''):
    global passed
    if cond:
        passed += 1
        print(f'ok   {name}')
    else:
        fails.append(name)
        print(f'FAIL {name}: {detail}')


def read(b):
    """What the page counted so far: a software renderer on a busy machine may hold the page for more than one question's time."""
    for _ in range(4):
        try:
            return b.page(READ)
        except TimeoutError:
            print('info the page did not answer in time, asking again')
    return b.page(READ)


def visit(d, tier, name):
    b = common.Chromium(size=SIZE, args=FLAGS) if engine == 'chromium' else common.Firefox(size=SIZE, extra_prefs=FIREFOX_WEBGPU)
    try:
        b.preload(WATCH)
        words = f'&vg-debug={WORDS[name]}' if WORDS[name] else ''
        b.goto(f'{d.url}?theme=voidgarden&vg-gpu={tier}{words}', settle=1.0)
        b.page(BOOT)
        end = time.time() + 240 + SECONDS
        got = read(b)
        while time.time() < end and (got['draws'] < 1 or got['now'] - got['first'] < SECONDS * 1000):
            time.sleep(1.0)
            got = read(b)
        if tier == 'webgpu' and got['tier'] == 'webgl2':
            print(f'     {tier} {name}: this browser gives the page no WebGPU, nothing to count')
            return
        check(f'{tier}_{name}_ran', got['tier'] == tier and got['draws'] >= 8 and got['ahead'] > 0 and got['now'] - got['first'] >= SECONDS * 1000,
              {k: v for k, v in got.items() if k != 'live'})
        bad = [e for e in got['live'] if not any(a in e['name'] for a in ALLOWED)]
        print(f"     {tier} {name}: {got['draws']} draws, {got['ahead']} pipelines made ahead, {len(got['live'])} things made on a live frame")
        check(f'{tier}_{name}_makes_nothing_on_a_live_frame', not bad,
              f'{len(bad)}:' + ''.join(f"\n       {e['at']:5.1f} s draw {e['draw']:4} {e['ms']:4} ms {e['kind']:16} {e['name']}" for e in bad))
        errors = [e for e in (b.errors if engine == 'chromium' else b.collect_errors()) if 'favicon' not in e]
        check(f'{tier}_{name}_no_page_error', errors == [], errors[:3])
    finally:
        b.close()


d = common.Daemon('gungnir2-v2', host='fake')
try:
    for tier in TIERS:
        for name in VISITS:
            visit(d, tier, name)
finally:
    d.stop()
print(f'voidgarden_hitch.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
