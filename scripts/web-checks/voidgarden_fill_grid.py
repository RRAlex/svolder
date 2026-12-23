# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's grid world filled, in a browser. A cell is one engine at one tier (as voidgarden_fill.py); every
cell is the software renderer. The pixel cases are a 640 x 400 readback (mean absolute difference of two of them).
  every_surface_differs        the unforced grid draws its own lattice (read from the page, the one the schedule shows at rest),
                               so that lattice forced by `grid:<name>` draws the same picture, each of the other six forced
                               lattices differs from the unforced grid, and the seven differ from each other
  every_piece_differs          each of the five set pieces forced by `piece:<name>` differs from the unforced grid and from
                               each of the others, and is one instanced mesh
  a_scheduled_run_swaps        the unforced grid flown over some thousand units swaps its pair of lattices several times and
                               keeps drawing
  a_still_is_deterministic     the same seed and frame, built twice with a surface or a piece forced, draw the same pixels
  the_next_world_is_built_ahead the grid prepared beside another world is taken with its fill adopted (nothing built at the
                               take): the node builds at a take are exactly the world's own (a `bare` take: `fill:off` at both the prepare and the
                               take) with the fill prepared, and the world's plus the fill's with none prepared; the first
                               draw ms are printed
With WEB_CHECK_SHOTS=<dir>, a still per surface and per piece is written there as grid-<name>.png (chromium webgl2 only).
Usage: python3 voidgarden_fill_grid.py chromium|firefox [webgl2,webgpu]"""
import base64
import os
import sys
import time

import common

engine = sys.argv[1] if len(sys.argv) > 1 else 'chromium'
CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
fails = []
passed = 0
t0 = time.time()
SHOTS = os.environ.get('WEB_CHECK_SHOTS')
SURFACES = ['square', 'diamond', 'triangle', 'nodes', 'hex', 'polar', 'scanline']
PIECES = ['canyon', 'room', 'pyramids', 'arch', 'mountains']

CHROMIUM_WEBGPU = ['--enable-unsafe-webgpu', '--enable-features=Vulkan',
                   '--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader']
FIREFOX_WEBGPU = ['user_pref("dom.webgpu.enabled", true);']

HOOK = """window.__vg = { logs: [], csp: [] };
for (const k of ['warn', 'error']) { const o = console[k].bind(console);
  console[k] = (...a) => { window.__vg.logs.push(k + ': ' + a.map(String).join(' ').slice(0, 300)); o(...a); }; }
addEventListener('securitypolicyviolation', (e) => window.__vg.csp.push(e.violatedDirective + ' ' + e.blockedURI));
addEventListener('error', (e) => window.__vg.logs.push('error: ' + e.message));
addEventListener('unhandledrejection', (e) => window.__vg.logs.push('rejection: ' + e.reason));"""
BOOT = """import(new URL('assets/core/boot.js', document.baseURI)).then(async (m) => {
  await m.mounted; window.__core = m.core; return m.core.theme.id; })"""


def check(name, cond, detail=''):
    global passed
    if cond:
        passed += 1
        print('ok  ', name)
    else:
        fails.append(name)
        print('FAIL', name, detail)


SETUP = """
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createV } = await import(base + 'vj/state.js');
  const W = 640, H = 400;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7, centre: 'sphere' }); // the sphere: a ground-bars centre holds the land's set and the pair's swap waits for it
  const atmo = layers.list.find((l) => l.name === 'atmosphere');
  atmo.force('none');
  const word = (w) => history.replaceState(null, '', '?theme=paper' + (w ? '&vg-debug=' + w : ''));
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const pink = (d) => { let n = 0; for (let i = 0; i < W * H * 4; i += 4) if (d[i + 1] > 200 && d[i] < 110 && d[i + 2] < 110) n++; return n; };
  // one picture of the grid of `seed` with the debug word `w` in the address
  const shot = async (w, { seed = 7, steps = 3 } = {}) => {
    word(w);
    layers.update(frame({ dt: 0 }));
    layers.build(seed, 'grid');
    for (let i = 0; i < steps; i++) layers.update(frame());
    layers.update(frame({ dt: 0 }));
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
"""

CASES = """(async (withShots, surfaces, pieces) => {""" + SETUP + """
  const out = { tier: gpu.tier, shots: {}, surface: {}, piece: {}, pairs: {} };
  const rest = await shot('world:grid');
  const lat = (await import(base + 'worlds/fill.js')).surfaceNames('grid');
  const sf = layers.ctx.fill.surface;
  out.own = { a: lat[sf.a] ?? null, mix: sf.mix };
  const forced = {};
  const dataUrls = {};
  for (const name of surfaces) { forced['grid:' + name] = await shot('world:grid,grid:' + name); dataUrls['grid-' + name] = forced['grid:' + name][0]; }
  for (const name of pieces) {
    forced['piece:' + name] = await shot('world:grid,piece:' + name);
    const f = layers.ctx.fill.live;
    out.piece[name] = { meshes: f.meshes.length, draws: f.root.children.length, count: f.meshes.reduce((a, m) => a + m.count, 0) };
    dataUrls['piece-' + name] = forced['piece:' + name][0];
  }
  const names = Object.keys(forced);
  out.vsRest = {}; out.between = [];
  for (const k of names) out.vsRest[k] = diff(rest[1], forced[k][1]);
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const same = (names[i].startsWith('grid:') && names[j].startsWith('grid:')) || (names[i].startsWith('piece:') && names[j].startsWith('piece:'));
    if (same) out.between.push([names[i], names[j], diff(forced[names[i]][1], forced[names[j]][1])]);
  }
  const twice = {};
  for (const w of ['grid:hex', 'piece:arch']) { const x = await shot('world:grid,' + w); twice[w] = diff(forced[w][1], x[1]); }
  out.twice = twice;
  // the schedule over the real surfaces: flown past several boundaries, the pair's hook swaps and the picture keeps drawing
  const first = await shot('world:grid');
  const kit = layers.ctx.fill;
  const pairs = [kit.surface.a + ':' + kit.surface.b];
  let swaps = 0, last = layers.ctx.world.colour;
  const pics = [];
  for (let i = 1; i <= 90; i++) {
    layers.update(frame({ cam: { ...cam, z: cam.z - i * 24 }, dt: 0.1 }));
    if (layers.ctx.world.colour !== last) { swaps++; last = layers.ctx.world.colour; pairs.push(kit.surface.a + ':' + kit.surface.b); }
    if (i % 15 === 0) {
      layers.draw(); pics.push(grab()[1]); await tick();
      for (let w = 0; w < 800 && kit.warmDone; w++) await new Promise((r) => setTimeout(r, 25));
    }
  }
  out.run = { swaps, pairs, distinct: new Set(pairs).size, differs: diff(first[1], pics[pics.length - 1]) };
  if (withShots) { out.shots = {}; for (const k of Object.keys(dataUrls)) out.shots[k] = dataUrls[k].toDataURL('image/png'); out.shots.rest = rest[0].toDataURL('image/png'); }
  out.csp = window.__vg.csp;
  return out;
})"""

AHEAD = """(async (mode) => {""" + SETUP + """
  await shot('world:grid');
  // another world is on show; the grid is prepared (its fill beside it, or none), then taken (mode 'cold': the fill is not prepared; mode 'bare': the fill is off
  // at both, the world's own builds)
  layers.update(frame()); layers.build(7, 'tunnel'); layers.update(frame());
  word(mode === 'bare' ? 'world:grid,fill:off' : 'world:grid,piece:canyon');
  const fillKit = layers.ctx.fill;
  const real = fillKit.prepare;
  let record = null;
  // cold: the world is prepared at the take's own address, but its fill is not (the kit's prepare answers none)
  fillKit.prepare = mode === 'cold' ? () => null : (...a) => { record = real(...a); return record; };
  layers.prepare('grid', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'grid') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  const nodes = gpu.renderer._nodes;
  let made = 0;
  const was = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
  word(mode === 'bare' ? 'world:grid,fill:off' : 'world:grid,piece:canyon');
  layers.update(frame({ dt: 0 }));
  const t0 = performance.now();
  layers.build(11, 'grid');
  layers.update(frame());
  const t1 = performance.now();
  layers.draw();
  const t2 = performance.now();
  layers.draw();
  const live = fillKit.live;
  return {
    ms: t2 - t1, buildMs: t1 - t0, made, prepared: record !== null && record.root !== undefined && record.rec.shown === true,
    adopted: !!(record && live && live.root === record.root), meshes: live ? live.meshes.length : -1, csp: window.__vg.csp,
  };
})"""

def make(cell):
    if engine == 'chromium':
        b = common.Chromium(size=(1280, 800), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def poll_cases(b, js, tag, limit=3600.0):
    b.page(f"(() => {{ window.__{tag}Done = null; window.__{tag}Err = null; ({js}).then((r) => {{ window.__{tag}Done = r; }}, "
           f"(e) => {{ window.__{tag}Err = String((e && e.stack) || e); }}); return 1; }})()")
    end = time.time() + limit
    while time.time() < end:
        err = b.page(f'window.__{tag}Err')
        if err:
            raise RuntimeError(err)
        got = b.page(f'window.__{tag}Done')
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError(f'the cases did not finish in {limit:.0f} s')


def save(name, data_url):
    os.makedirs(SHOTS, exist_ok=True)
    with open(f'{SHOTS}/{name}.png', 'wb') as f:
        f.write(base64.b64decode(data_url.split(',')[1]))
    print('still', f'{SHOTS}/{name}.png')


def cases(b, cell):
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS and engine == 'chromium' and cell == 'webgl2' else 'false')
                     + ", " + str(SURFACES) + ", " + str(PIECES) + ")", 'fillgrid')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    low = {k: round(v, 2) for k, v in got['vsRest'].items()}
    own = got['own']['a']
    others = [s for s in SURFACES if s != own]
    check(f'[{cell}] every_surface_differs: the unforced grid draws its own lattice ({own}, blend {got["own"]["mix"]:.2f}) as the forced `grid:{own}` does '
          f'({got["vsRest"].get("grid:" + str(own), -1):.4f}) and each of the other {len(others)} forced lattices differs from it ({low})',
          own in SURFACES and got['own']['mix'] == 0 and got['vsRest']['grid:' + own] < 0.02
          and all(got['vsRest']['grid:' + s] > 0.15 for s in others), low)
    check(f'[{cell}] every_piece_differs: each forced piece differs from the unforced grid',
          all(got['vsRest']['piece:' + p] > 0.15 for p in PIECES), low)
    for kind in ('grid:', 'piece:'):
        pairs = [(a, b, d) for a, b, d in got['between'] if a.startswith(kind)]
        worst = min(pairs, key=lambda p: p[2])
        check(f'[{cell}] every_{"surface" if kind == "grid:" else "piece"}_differs: all {len(pairs)} pairs differ from each other (closest {worst[0]} / {worst[1]} by {worst[2]:.2f})',
              worst[2] > 0.15, pairs)
    check(f'[{cell}] every_piece_differs: each piece is one instanced mesh (and the nodes one beside it) and places some ({got["piece"]})',
          all(v['meshes'] == 1 and v['draws'] == 2 and v['count'] >= 1 for v in got['piece'].values()), got['piece'])
    rn = got['run']
    check(f'[{cell}] a_scheduled_run_swaps: flown over about 2000 units the pair changed {rn["swaps"]} times ({rn["distinct"]} pairs), the picture differs by {rn["differs"]:.1f}',
          rn['swaps'] >= 3 and rn['distinct'] >= 3 and rn['differs'] > 1, rn)
    check(f'[{cell}] a_still_is_deterministic: the surface twice differs by {got["twice"]["grid:hex"]:.4f}, the piece twice by {got["twice"]["piece:arch"]:.4f}',
          all(v < 0.01 for v in got['twice'].values()), got['twice'])
    if SHOTS and got.get('shots'):
        for name, png in got['shots'].items():
            save(f'grid-{name}', png)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        ms = {'cold': [], 'prepared': [], 'bare': []}
        made = {'cold': [], 'prepared': [], 'bare': []}
        for mode in (() if os.environ.get('VG_FILL_BASEONLY') else ('cold', 'prepared', 'bare', 'cold', 'prepared', 'bare')):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, AHEAD + f"('{mode}')", 'aheadgrid' + mode)
            ms[mode].append(r['ms'])
            made[mode].append(r['made'])
            if mode != 'bare':
                check(f'[{cell}] the_next_world_is_built_ahead: the {mode} take shows the piece ({r["meshes"]} mesh)', r['meshes'] == 1, r)
            if mode == 'bare':
                check(f'[{cell}] the_next_world_is_built_ahead: the bare world draws no fill', r['meshes'] <= 0 and not r['adopted'], r)
            elif mode == 'prepared':
                check(f'[{cell}] the_next_world_is_built_ahead: the prepared fill is the live one (adopted, nothing built at the take)',
                      r['prepared'] and r['adopted'], r)
            else:
                check(f'[{cell}] the_next_world_is_built_ahead: a prepare with no fill is not adopted', not r['adopted'], r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        if not os.environ.get('VG_FILL_BASEONLY'):
            # the timing is for the quiet gate to judge; the counts are exact
            print(f'info [{cell}] first draw of the grid after the take, ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}, bare {[round(x) for x in ms["bare"]]}; node builds at the take: cold {made["cold"]}, prepared {made["prepared"]}, bare {made["bare"]}')
            w = made['bare']
            check(f'[{cell}] the_next_world_is_built_ahead: a fill made ahead adds no node build at a take (prepared {made["prepared"]} at most the bare world {w})',
                  max(made['prepared']) <= min(w), made)
            check(f'[{cell}] the_next_world_is_built_ahead: a take with no fill made ahead builds the fill and nothing else (cold {made["cold"]} is the bare {w} plus the canyon fill, 2 node builds)',
                  set(made['cold']) == {max(w) + 2} and len(set(w)) == 1, made)
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        cases(b, cell)
        found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        errs = b.errors if engine == 'chromium' else b.collect_errors()
        found += [e for e in errs if 'favicon' not in e]
        check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])
    finally:
        try:
            b.goto(f'{d.url}assets/core/frame.css', settle=0.2)
            b.page('localStorage.clear()')
        finally:
            b.close()
            d.stop()


for cell in CELLS:
    one_cell(cell)
print(f'voidgarden_fill_grid.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
