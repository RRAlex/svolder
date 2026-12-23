# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's fill kit in a browser, seen in the tunnel (the one world filled so far). A cell is one engine at one
tier (as voidgarden_atmosphere.py); every cell is the software renderer. The pixel cases are a 640 x 400 readback (mean absolute
difference of two of them). The tunnel's own surfaces, pieces and life are voidgarden_fill_tunnel.py's.
  the_kit_is_neutral              a style of today's (`tunnel:rings`) with the kit draws the same pixels as with `fill:off` (the kit's
                                  blend of one surface is the style's own hook), with no atmosphere
  a_forced_surface_differs        `tunnel:geode` changes the walls (a surface in the tunnel's own colour hook)
  a_scheduled_run_swaps_its_pair  the visit runs the schedule over the surfaces (two in the graph at a time): flown past
                                  several boundaries the pair's hook swaps and the picture keeps drawing
  a_forced_piece_shows            `piece:fan` puts an instanced kind in the window and in the picture (one draw: one mesh)
  a_still_is_deterministic        the same seed and frame, built twice with the surface or the piece forced, draw the same pixels
  the_next_world_is_built_ahead   the tunnel prepared with its fill is taken with the prepared fill adopted (the record's root
                                  is the live one: nothing built at the take) and fewer node builds than a take whose
                                  prepare had no fill, on a page of its own for each, and its first draw ms are printed
With WEB_CHECK_SHOTS=<dir>, a still per forced word is written there as fill-<engine>-<cell>-<name>.png.
Usage: python3 voidgarden_fill.py chromium|firefox [webgl2,webgpu]"""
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
  const layers = createLayers(gpu, { seed: 7 });
  const atmo = layers.list.find((l) => l.name === 'atmosphere');
  atmo.force('none');
  const word = (w) => history.replaceState(null, '', '?theme=paper&vg-debug=' + (w && w.includes('tube:') ? w : 'tube:land' + (w ? ',' + w : ''))); // 0.46.0 4.1 hook (half the seeds are the sponge corridor: the land tube unless a word names one)
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const pink = (d) => { let n = 0; for (let i = 0; i < W * H * 4; i += 4) if (d[i + 1] > 200 && d[i] < 110 && d[i + 2] < 110) n++; return n; };
  // one picture of the tunnel of `seed` with the debug word `w` in the address
  const shot = async (w, { seed = 7, steps = 3 } = {}) => {
    word(w);
    layers.update(frame({ dt: 0 }));
    layers.build(seed, 'tunnel');
    for (let i = 0; i < steps; i++) layers.update(frame());
    layers.update(frame({ dt: 0 }));
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
"""

CASES = """(async (withShots, hashOnly) => {""" + SETUP + """
  const out = { tier: gpu.tier, shots: {} };
  const rest = await shot('');
  const kitLive = layers.ctx.fill ? layers.ctx.fill.live : null;
  const restMeshes = kitLive === null ? -1 : kitLive.meshes.filter(Boolean).length;
  // the tunnel as it was before the kit: the palette's style, no fill (`fill:off`), hashed so a tree without the kit can record the same
  const old = await shot('fill:off');
  let h = 2166136261;
  for (let i = 0; i < old[1].length; i += 4) { h ^= old[1][i] | (old[1][i + 1] << 8) | (old[1][i + 2] << 16); h = Math.imul(h, 16777619); }
  out.hash = (h >>> 0).toString(16);
  if (!layers.ctx.fill || hashOnly) { out.baseOnly = true; return out; }
  out.restMeshes = restMeshes;
  // the walls alone: the fill's pieces and life hidden, as `fill:off` has none
  const bare = async (w) => {
    await shot(w);
    const f = layers.ctx.fill.live;
    if (f) f.root.visible = false;
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g[1];
  };
  out.neutral = diff(await bare('tunnel:rings'), await bare('fill:off,tunnel:rings'));
  const surf = await shot('tunnel:geode');
  out.surface = diff(rest[1], surf[1]);
  const surf2 = await shot('tunnel:geode');
  out.surfaceTwice = diff(surf[1], surf2[1]);
  // the schedule over the test surfaces: flown past several boundaries, the pair's hook swaps and the picture keeps drawing
  const run = await shot('world:tunnel');
  const kit = layers.ctx.fill;
  const pairs = [`${kit.surface.a}:${kit.surface.b}`];
  let swaps = 0, last = layers.ctx.world.colour, edgeAhead = kit.surface.edge - Math.abs(cam.z);
  const afterFirst = [];
  for (let i = 1; i <= 90; i++) {
    layers.update(frame({ cam: { ...cam, z: cam.z - i * 24 }, dt: 0.1 }));
    if (layers.ctx.world.colour !== last) { swaps++; last = layers.ctx.world.colour; pairs.push(`${kit.surface.a}:${kit.surface.b}`); }
    if (i % 15 === 0) {
      layers.draw(); afterFirst.push(grab()[1]); await tick();
      // a flight is slow against a compile: the pair warmed for the next run lands before the camera is there
      for (let w = 0; w < 800 && kit.warmDone; w++) await new Promise((r) => setTimeout(r, 25));
    }
  }
  out.run = { swaps, pairs, edgeAhead, differs: diff(run[1], afterFirst[afterFirst.length - 1]), distinct: new Set(pairs).size };
  const cubes = await shot('piece:fan');
  const fill = layers.ctx.fill.live;
  // the piece's own pixels: the same still with its mesh hidden
  fill.meshes.forEach((m) => { if (m) m.visible = false; });
  layers.draw(); layers.draw();
  const hidden = grab(); await tick();
  fill.meshes.forEach((m) => { if (m) m.visible = true; });
  out.piece = { own: diff(cubes[1], hidden[1]), d: diff(rest[1], cubes[1]), meshes: fill.meshes.filter(Boolean).length, count: fill.meshes.reduce((a, m) => a + (m ? m.count : 0), 0), draws: fill.root.children.filter((c) => c.name.startsWith('fill-')).length };
  const cubes2 = await shot('piece:fan');
  out.pieceTwice = diff(cubes[1], cubes2[1]);
  const unknown = await shot('piece:nope');
  out.unknown = diff(rest[1], unknown[1]);
  if (withShots) out.shots = { rest: rest[0].toDataURL('image/png'), surface: surf[0].toDataURL('image/png'), piece: cubes[0].toDataURL('image/png') };
  out.csp = window.__vg.csp;
  return out;
})"""

# the take: `mode` is how the fill was prepared: 'prepared' (with its fill), 'cold' (a prepare made with `fill:off`, so the take builds the fill)
# or 'bare' (the prepare AND the take under `fill:off`: the world alone, the floor the prepared take must not exceed). The first draw
# follows one update after the take, inside the frames a taken world keeps its scratch twin's resources.
AHEAD = """(async (mode) => {""" + SETUP + """
  await shot('');
  // another world is on show; the tunnel is prepared (its fill beside it, or none), then taken
  layers.update(frame()); layers.build(7, 'grid'); layers.update(frame());
  word(mode === 'prepared' ? 'piece:fan' : 'fill:off');
  const takeWord = mode === 'bare' ? 'fill:off' : 'piece:fan';
  const fillKit = layers.ctx.fill;
  const real = fillKit.prepare;
  let record = null;
  fillKit.prepare = (...a) => { record = real(...a); return record; };
  layers.prepare('tunnel', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'tunnel') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  const nodes = gpu.renderer._nodes;
  let made = 0;
  const was = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
  word(takeWord);
  layers.update(frame({ dt: 0 }));
  const t0 = performance.now();
  layers.build(11, 'tunnel');
  layers.update(frame());
  const t1 = performance.now();
  layers.draw();
  const t2 = performance.now();
  layers.draw();
  const live = fillKit.live;
  return {
    ms: t2 - t1, buildMs: t1 - t0, made, prepared: record !== null && record.root !== undefined && record.rec.shown === true,
    adopted: !!(record && live && live.root === record.root), meshes: live ? live.meshes.filter(Boolean).length : -1, csp: window.__vg.csp,
  };
})"""


def make(cell):
    if engine == 'chromium':
        b = common.Chromium(size=(1280, 800), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def poll_cases(b, js, tag, limit=1500.0):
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
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ", " + ('true' if os.environ.get('VG_FILL_BASEONLY') else 'false') + ")", 'fill')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    if got.get('baseOnly'):
        # a tree without the kit (the base): only the tunnel still's hash is recorded
        import json
        rec = os.environ['VG_FILL_RECORD']
        data = json.load(open(rec)) if os.path.exists(rec) else {}
        data[f'{engine}-{cell}'] = got['hash']
        json.dump(data, open(rec, 'w'))
        return
    check(f'[{cell}] the_kit_is_neutral: tunnel:rings with the kit differs from fill:off by {got["neutral"]:.4f}',
          got['neutral'] < 0.01, got)
    check(f'[{cell}] the_kit_is_neutral: the kit builds one mesh for each of the five kinds in play ({got["restMeshes"]})',
          got['restMeshes'] == 5, got)
    check(f'[{cell}] a_forced_surface_differs: tunnel:geode differs from rest by {got["surface"]:.1f}', got['surface'] > 3, got)
    rn = got['run']
    check(f'[{cell}] a_scheduled_run_swaps_its_pair: flown over about 2000 units the pair changed {rn["swaps"]} times ({rn["distinct"]} pairs), the first run ends {rn["edgeAhead"]:.0f} units on, the picture differs by {rn["differs"]:.1f}',
          rn['swaps'] >= 3 and rn['distinct'] >= 3 and rn['differs'] > 3, rn)
    base = os.environ.get('VG_FILL_BASE')
    rec = os.environ.get('VG_FILL_RECORD')
    if rec:
        import json
        data = json.load(open(rec)) if os.path.exists(rec) else {}
        data[f'{engine}-{cell}'] = got['hash']
        json.dump(data, open(rec, 'w'))
    if base:
        import json
        want = json.load(open(base)).get(f'{engine}-{cell}')
        check(f'[{cell}] the_kit_is_neutral: the tunnel under fill:off equals the base tree\'s ({got["hash"]} against {want})', got['hash'] == want, got['hash'])
    pc = got['piece']
    check(f'[{cell}] a_forced_piece_shows: piece:fan makes one instanced mesh ({pc["meshes"]}, {pc["draws"]} child) holding {pc["count"]} fans',
          pc['meshes'] == 1 and pc['draws'] == 1 and pc['count'] >= 1, pc)
    check(f'[{cell}] a_forced_piece_shows: the picture differs by {pc["d"]:.2f}, its own pixels by {pc["own"]:.2f}',
          pc['d'] > 0.2 and pc['own'] > 0.15, pc)
    check(f'[{cell}] a_forced_piece_shows: piece:nope forces nothing (differs from rest by {got["unknown"]:.4f})', got['unknown'] < 0.01, got)
    check(f'[{cell}] a_still_is_deterministic: the surface twice differs by {got["surfaceTwice"]:.4f}, the piece twice by {got["pieceTwice"]:.4f}',
          got['surfaceTwice'] < 0.01 and got['pieceTwice'] < 0.01, got)
    if SHOTS and got.get('shots'):
        for name, png in got['shots'].items():
            save(f'fill-{engine}-{cell}-tunnel-{name}', png)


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
            r = poll_cases(b, AHEAD + f"('{mode}')", 'ahead' + mode)
            ms[mode].append(r['ms'])
            made[mode].append(r['made'])
            if mode == 'bare':
                check(f'[{cell}] the_next_world_is_built_ahead: the bare take has no fill', r['meshes'] == -1 and not r['adopted'], r)
                found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
                continue
            check(f'[{cell}] the_next_world_is_built_ahead: the {mode} take shows the piece ({r["meshes"]} mesh)', r['meshes'] == 1, r)
            if mode == 'prepared':
                check(f'[{cell}] the_next_world_is_built_ahead: the prepared fill is the live one (adopted, nothing built at the take)',
                      r['prepared'] and r['adopted'], r)
            else:
                check(f'[{cell}] the_next_world_is_built_ahead: a prepare with no fill is not adopted', not r['adopted'], r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        print(f'info [{cell}] first draw of the tunnel after the take, ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}, bare {[round(x) for x in ms["bare"]]}; node builds at the take: cold {made["cold"]}, prepared {made["prepared"]}, bare {made["bare"]}')
        if not os.environ.get('VG_FILL_BASEONLY'):
            check(f'[{cell}] the_next_world_is_built_ahead: a fill made ahead is taken with fewer node builds (prepared {made["prepared"]}, cold {made["cold"]}) and a first draw no slower than cold within 2 ms of noise (best {min(ms["prepared"]):.0f} against {min(ms["cold"]):.0f} ms)',
              max(made['prepared']) < min(made['cold']) and min(ms['prepared']) <= min(ms['cold']) + 2, [ms, made])
            check(f'[{cell}] the_next_world_is_built_ahead: the prepared take adds no node build to the bare floor (prepared {made["prepared"]}, bare {made["bare"]}), the cold take more (cold {made["cold"]})',
                  max(made['prepared']) <= min(made['bare']) and min(made['cold']) > max(made['bare']), [ms, made])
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
print(f'voidgarden_fill.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
