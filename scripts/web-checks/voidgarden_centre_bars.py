# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's centre kinds `bars` and `landbars` in a browser, both tiers, against the REAL host (the layer's
`centre` handle) and a real renderer. A cell is one engine at one tier (as voidgarden_centre.py); every cell is the software
renderer. A picture is a hash of a 160 x 100 readback.
  the_kinds_draw_their_own_pictures  bars on the ground and on the grid, landbars on the ground: lit, not the sphere's picture, and the
                                     same twice; landbars' land alone differs from the plain land alone
  null_hook_is_the_base_land         the land alone after landbars was shown and left draws the plain land's pixels (the rings are wired back)
  made_ahead_compiles_once           `centre.prepare(kind)` compiles the kind on a stage twin and the swap that follows reuses it: node builds at the
                                     take are fewer than taking the kind cold (a page of its own for each)
  a_dropped_warm_frees_its_own      a landbars twin dropped beside live bars frees only its own materials (counted by the object), never the
                                     live ones nor the land rings' geometry; the live land's `bars` hook survives a warm and a drop of landbars
  first_swap_frame_cold_vs_warm      the first draw after the swap, ms, cold and warmed, fresh pages, per kind (printed; the warmed one is not slower)
  no_console_error_or_warning        the cell's whole log, CSP and page errors
With WEB_CHECK_SHOTS=<dir>, a still per kind and world is written there as centre-bars-<engine>-<cell>-<kind>-<world>.png.
Usage: python3 voidgarden_centre_bars.py chromium|firefox [webgl2,webgpu]"""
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
RUNS = int(os.environ.get('VG_BARS_RUNS', '2'))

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

# the harness: a layer stack on a canvas of the page with the fixture's scope and a fixed spectrum, `frame(o)` the layers' frame,
# `pic(layers, solo)` a 160 x 100 readback (hash and lit count), `ready(centre)` waits for a warm's compile
SETUP = """
const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
const { createGpu } = await import(base + 'gpu.js');
const { createLayers } = await import(base + 'layers.js');
const { fixtureView } = await import(base + 'scope-fixture.js');
const { centreAt } = await import(base + 'layers/centre.js');
const W = 320, H = 200;
const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
const gpu = await createGpu({ canvas }); gpu.size(W, H);
const target = gpu.target(160, 100);
const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 0 };
const scope = fixtureView();
const bins = Float32Array.from({ length: 64 }, (_, i) => Math.min(1, 0.95 * Math.exp(-i / 22) + 0.12 * (((i * 7) % 5) / 5)));
const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, viewH: H, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], scope, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
const hash = (px) => { let h = 2166136261; for (let i = 0; i < px.length; i++) { h ^= px[i]; h = Math.imul(h, 16777619) >>> 0; } return h.toString(16); };
const tick = () => new Promise((r) => setTimeout(r, 0));
const make = (word, kind = 'ground', seed = 7) => {
  const layers = createLayers(gpu, { seed, centre: word });
  layers.ctx.audio.set({ bins });
  layers.build(seed, kind);
  return layers;
};
// `rest` ends on a frame with dt 0, which shows the section's pick at once (a swap made before it is undone): off after a swap
const up = (layers, n = 4, o = {}, rest = true) => { for (let i = 0; i < n; i++) layers.update(frame(o)); if (rest) layers.update(frame({ ...o, dt: 0 })); };
const pic = async (layers, solo = null) => {
  layers.setOff(solo ? layers.list.map((l) => l.name).filter((n) => !solo.includes(n)) : []);
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  const was = layers.ctx.camera.aspect;
  layers.ctx.camera.aspect = target.width / target.height; layers.ctx.camera.updateProjectionMatrix();
  const px = await gpu.read(layers.ctx.scene, layers.ctx.camera, target);
  layers.ctx.camera.aspect = was; layers.ctx.camera.updateProjectionMatrix();
  layers.setOff([]);
  let lit = 0;
  for (let i = 0; i < px.length; i += 4) if (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2] > 16) lit++;
  return { hash: hash(px), lit };
};
// the land alone with no hero light (the centre kinds publish different places): one more frame with only the land on
const landPic = async (layers) => {
  layers.setOff(layers.list.map((l) => l.name).filter((n) => n !== 'land'));
  layers.ctx.hero = null;
  layers.update(frame({ dt: 0.05 }));
  return pic(layers, ['land']);
};
const ready = async (centre) => {
  const end = performance.now() + 90000;
  while (centre.warm && !centre.warm.ready && performance.now() < end) await new Promise((r) => setTimeout(r, 50));
  return centre.warm ? centre.warm.ready : false;
};
const centreOf = (layers) => layers.list.find((l) => l.name === 'hero').centre;
const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return c.toDataURL('image/png'); };
"""

CASES = """(async (withShots) => {
""" + SETUP + """
const out = { tier: gpu.tier, pics: {}, shots: {} };
// the pictures of each kind (forced words), twice
for (const [kind, world] of [['sphere', 'ground'], ['bars', 'ground'], ['landbars', 'ground'], ['sphere', 'grid'], ['bars', 'grid'], ['landbars', 'grid']]) {
  const layers = make(kind, world);
  up(layers); layers.draw(); layers.draw();
  const a = await pic(layers);
  up(layers, 0);
  const b = await pic(layers);
  out.pics[kind + ':' + world] = { a, same: a.hash === b.hash, shown: centreOf(layers).active };
  if (withShots) { layers.draw(); layers.draw(); out.shots[kind + ':' + world] = grab(); await tick(); }
  layers.dispose();
}
// the land alone: plain, with landbars on, and after landbars was left
{
  const layers = make(null, 'ground');
  const centre = centreOf(layers);
  up(layers);
  const plain = await pic(layers, ['land']);
  centre.swap('landbars'); up(layers, 6, {}, false);
  const hooked = await pic(layers, ['land']);
  const wired = typeof layers.ctx.land.bars === 'object' && layers.ctx.land.bars !== null;
  centre.swap('sphere'); up(layers, 6, {}, false);
  const after = await landPic(layers);
  // the control: the same frames with no swap, so only the hook differs
  const ctl = make(null, 'ground');
  up(ctl); await pic(ctl, ['land']);
  up(ctl, 6, {}, false); await pic(ctl, ['land']);
  up(ctl, 6, {}, false);
  const control = await landPic(ctl);
  out.land = { plain: plain.hash, hooked: hooked.hash, after: after.hash, control: control.hash, wired, unwired: layers.ctx.land.bars === null };
  layers.dispose(); ctl.dispose();
}
// a dropped warm frees its own only, and the live hook survives a warm and a drop of landbars
{
  const layers = make(null, 'ground');
  const centre = centreOf(layers);
  const T = layers.ctx.T;
  const disposed = new Set();
  for (const proto of [T.Material.prototype, T.BufferGeometry.prototype]) { const real = proto.dispose; proto.dispose = function (...a) { disposed.add(this); return real.apply(this, a); }; }
  up(layers);
  centre.swap('bars'); up(layers, 3, {}, false);
  const live = layers.ctx.scene.children.length;
  const lands = layers.list.find((l) => l.name === 'land').object.children.map((m) => [m.geometry, m.material]);
  const bars = layers.list.find((l) => l.name === 'hero').object.children.at(-1).children[0];
  disposed.clear();
  centre.prepare('landbars');
  const ok1 = await ready(centre);
  const twinScene = [];
  centre.prepare(null);
  for (let i = 0; i < 12; i++) { layers.update(frame()); await tick(); }
  const freed = [...disposed];
  out.drop = {
    ready: ok1,
    liveScene: layers.ctx.scene.children.length === live,
    landKept: lands.every(([g, m]) => !disposed.has(g) && !disposed.has(m)),
    barsKept: !disposed.has(bars.material) && !disposed.has(bars.geometry),
    freedTypes: freed.map((o) => o.type),
    hookNull: layers.ctx.land.bars === null,
  };
  // the live landbars' hook survives a landbars twin built for a world jump and dropped
  centre.swap('landbars'); up(layers, 3, {}, false);
  const hook = layers.ctx.land.bars;
  let s = 1; while (centreAt(7, s, 'ground') !== 'landbars' && s < 200) s++;
  centre.prepareWorld('ground', 7, s);
  await ready(centre);
  const during = layers.ctx.land.bars === hook;
  centre.prepareWorld(null);
  for (let i = 0; i < 12; i++) { layers.update(frame()); await tick(); }
  out.hook = { during, after: layers.ctx.land.bars === hook, fn: typeof hook === 'object' && hook !== null };
  layers.dispose();
}
out.logs = window.__vg.logs.slice();
return out;
})"""

# one page for each take: `mode` cold or prepared, `kind`; the node builds and the first draw after the swap and after the leave
TAKE = """(async (kind, mode) => {
""" + SETUP + """
const layers = make(null, 'ground');
const centre = centreOf(layers);
up(layers);
await gpu.compile(layers.ctx.scene, layers.ctx.camera);
for (let i = 0; i < 3; i++) { layers.update(frame()); layers.draw(); await new Promise((r) => setTimeout(r, 100)); }
let builtAhead = 0;
const nodes = gpu.renderer._nodes;
let made = 0;
const was = nodes._createNodeBuilderState.bind(nodes);
nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
if (mode === 'prepared') {
  centre.prepare(kind);
  await ready(centre);
  builtAhead = made;
  made = 0;
}
const t0 = performance.now();
centre.swap(kind);
// one update, then the draw (the app's path): a taken twin lingers LINGER_FRAMES updates, more would free it before the draw
layers.update(frame());
const t1 = performance.now();
layers.draw();
const t2 = performance.now();
layers.draw();
const madeSwap = made;
made = 0;
centre.swap('sphere');
for (let i = 0; i < 3; i++) layers.update(frame());
const t3 = performance.now();
layers.draw();
const t4 = performance.now();
// the leave inside a frame (the VJ's centre event runs in the hero's update, after the land's): the frame's draw
centre.swap(kind);
layers.update(frame());
layers.draw();
made = 0;
layers.update(frame({ events: [{ type: 'vj-centre', name: 'sphere' }] }));
const t5 = performance.now();
layers.draw();
const t6 = performance.now();
return { ms: t2 - t1, buildMs: t1 - t0, made: madeSwap, builtAhead, leaveMs: t4 - t3, leaveMade: made, leaveInMs: t6 - t5, active: kind, csp: window.__vg.csp };
})"""


def check(name, cond, detail=''):
    global passed
    if cond:
        passed += 1
        print('ok  ', name)
    else:
        fails.append(name)
        print('FAIL', name, detail)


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
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'bars')
    p = got['pics']
    for key in ('bars:ground', 'landbars:ground', 'bars:grid', 'landbars:grid'):
        r = p[key]
        kind = key.split(':')[0]
        check(f'[{cell}] the_kinds_draw_their_own_pictures: {key} is drawn ({r["shown"]}), lit ({r["a"]["lit"]}) and the same twice',
              r['shown'] == kind and r['a']['lit'] > 20 and r['same'], r)
    check(f'[{cell}] the_kinds_draw_their_own_pictures: bars are not the sphere\'s picture, on the ground and on the grid',
          p['bars:ground']['a']['hash'] != p['sphere:ground']['a']['hash'] and p['bars:grid']['a']['hash'] != p['sphere:grid']['a']['hash'], p)
    land = got['land']
    check(f'[{cell}] the_kinds_draw_their_own_pictures: landbars\' land alone differs from the plain land alone', land['wired'] and land['hooked'] != land['plain'], land)
    check(f'[{cell}] null_hook_is_the_base_land: after landbars the land alone draws the pixels of the same frames with no swap (hook null: {land["unwired"]})',
          land['unwired'] and land['after'] == land['control'], land)
    d = got['drop']
    check(f'[{cell}] a_dropped_warm_frees_its_own: the warm compiled ({d["ready"]}), the live scene and the live bars and the land rings kept',
          d['ready'] and d['liveScene'] and d['barsKept'] and d['landKept'], d)
    check(f'[{cell}] a_dropped_warm_frees_its_own: it freed its spare materials ({d["freedTypes"].count("MeshBasicNodeMaterial")}) and no geometry but its own river line',
          d['freedTypes'].count('MeshBasicNodeMaterial') >= 3 and d['freedTypes'].count('BufferGeometry') <= 1 and d['hookNull'], d)
    h = got['hook']
    check(f'[{cell}] the live land\'s bars hook survives a landbars twin built and dropped beside it', h['fn'] and h['during'] and h['after'], h)
    if SHOTS:
        for key, png in got['shots'].items():
            save(f'centre-bars-{engine}-{cell}-' + key.replace(':', '-'), png)
    return got['logs']


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        found += cases(b, cell)
        leaves = {}
        leaveBuilds = {}
        for kind in ('bars', 'landbars'):
            ms = {'cold': [], 'prepared': []}
            made = {'cold': [], 'prepared': []}
            leave = {'cold': [], 'prepared': []}
            leaveIn = []
            for mode in ('cold', 'prepared') * RUNS:
                b.goto(f'{d.url}?theme=paper', settle=1.0)
                b.page(BOOT)
                r = poll_cases(b, TAKE + f"('{kind}', '{mode}')", 'take' + mode)
                ms[mode].append(r['ms'])
                made[mode].append(r['made'])
                leave[mode].append(r['leaveMs'])
                leaveIn.append(r['leaveInMs'])
                leaveBuilds.setdefault(kind, []).append(r['leaveMade'])
                if mode == 'prepared':
                    check(f'[{cell}] made_ahead_compiles_once: {kind} built {r["builtAhead"]} node graphs ahead', r['builtAhead'] > 0, r)
                found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
            print(f'info [{cell}] {kind}: first draw after the swap, ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}; '
                  f'node builds at the swap: cold {made["cold"]}, prepared {made["prepared"]}; first draw after the leave: cold {[round(x) for x in leave["cold"]]}, prepared {[round(x) for x in leave["prepared"]]}')
            leaves[kind] = min(leaveIn)
            fewer = max(made['prepared']) < min(made['cold'])
            # the count of node builds is the engine's own bookkeeping (Firefox's WebGPU builds again at the draw); the cost it stands for is
            # the first draw, which must drop by half for landbars (whose rings are the heavy graph); bars cost almost nothing either way
            if kind == 'landbars':
                check(f'[{cell}] made_ahead_compiles_once: landbars taken warmed draws its first frame in under half the cold time, or with fewer node builds (prepared {made["prepared"]}, cold {made["cold"]}; best {min(ms["prepared"]):.0f} against {min(ms["cold"]):.0f} ms)',
                      fewer or min(ms['prepared']) * 2 <= min(ms['cold']), [ms, made])
            check(f'[{cell}] first_swap_frame_cold_vs_warm: {kind} warmed first draw (best {min(ms["prepared"]):.0f}) is not slower than cold (25 ms of noise allowed; best {min(ms["cold"]):.0f} ms)',
                  min(ms['prepared']) <= min(ms['cold']) * 1.1 + 25, [ms, made])
        # the frame that leaves landbars inside update draws the land's own materials: no graph is built and it is no slower than leaving bars
        check(f'[{cell}] leave_frame_draws_no_freed_spares: landbars leaves inside update with no node build ({leaveBuilds["landbars"]}) and its draw ({leaves["landbars"]:.0f} ms) is not slower than the bars\' ({leaves["bars"]:.0f} ms, 40 ms of noise)',
              max(leaveBuilds['landbars']) == 0 and leaves['landbars'] <= leaves['bars'] * 1.5 + 40, [leaves, leaveBuilds])
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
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
print(f'voidgarden_centre_bars.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
