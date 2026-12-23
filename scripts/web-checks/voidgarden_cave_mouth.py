# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The tunnel's cave mouth in a browser: the `approach` journey flies into an opening in a hillside, the cover is the dark
inside the mouth, and the tube's first metres are lit by daylight from behind. A cell is one engine at one tier (`webgl2`: the
stock browser; `webgpu`: the engine's WebGPU switches); every cell is the software renderer. The pictures are a 640 x 400
readback (mean absolute difference of two of them); the atmosphere is pinned off (`atmo.force('none')`: the blacklight lights the tube
on most visits).
  a_still_mid_approach_shows_the_hillside
                               the approach at k 0.3 differs from the same frame with the hillside hidden (its own pixels) and from
                               today's approach at the same k (the old rush, no mouth)
  the_cover_is_the_dark_inside_the_mouth
                               at the cover's peak (k 0.5) the view is dark; a little before it (k 0.34) the picture is not a flat
                               fade: the rock and the opening are in it
  the_first_metres_are_lit_by_daylight
                               in the tunnel 1 s after the switch the walls are brighter and warmer (the added light warm) with the
                               daylight than with the entry moved so far back that the view is past its reach, and brighter than the tunnel without the
                               fill and without the mouth (`fill:off`, the old dark start); 3.5 s after it the light has eased
  a_sponge_opening_ends_inside_the_corridor
                               with `tube:sponge` the tunnel made ahead before the journey decides the opening (its form cut in the
                               hill, Menger cells in the bore), the take ends the way in with the land hidden, and builds no node and
                               no pipeline beyond the floor (the land-tube approach below is unchanged)
  the_hillside_and_the_take_build_nothing
                               the first frame the hillside shows makes no node build and no pipeline, and the take into the tunnel
                               (prepared <= the bare floor < cold, one update then the draw) adds none for the light
With WEB_CHECK_SHOTS=<dir>, the approach at k 0.2, 0.4 and 0.5 and the tube's first metres at 0.5 s and 2 s after the switch are
written there as cave-<engine>-<cell>-<name>.png.
Usage: python3 voidgarden_cave_mouth.py chromium|firefox [webgl2,webgpu]"""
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
# the daylight's warmth (red minus blue) is at least this share of the brightness it adds to the walls (measured 0.38 on the led
# wall to 1.7 on the metal vents)
DAY_WARM_SHARE = 0.25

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
  const { createJourneyCam } = await import(base + 'vj/journey.js');
  const cave = await import(base + 'worlds/cave-mouth.js');
  const W = 640, H = 400;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  const atmo = layers.list.find((l) => l.name === 'atmosphere');
  atmo.force('none');
  const mouth = layers.list.find((l) => l.name === 'cavemouth');
  const mesh = mouth.object.children[0];
  // "shown" is drawn: the mesh and its group visible (three skips a hidden one, in a compile too) and one instance
  const shown = () => mesh.visible && mouth.object.visible && mesh.count === 1;
  const gone = () => mesh.visible && mouth.object.visible && mesh.count === 0;
  const info = gpu.renderer.info;
  info.autoReset = false;
  const calls = () => { const r = info.render; return r.drawCalls ?? r.calls; };
  // the land tube unless a word names the corridor: half the seeds are the sponge corridor otherwise
  const word = (w) => history.replaceState(null, '', '?theme=paper&vg-debug=' + (w && w.startsWith('tube:') ? w : 'tube:land' + (w ? ',' + w : '')));
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const J = VJ.journey;
  const setJ = (k, reverse = false) => { J.kind = 'approach'; J.k = k; J.reverse = reverse; J.from = 'ground'; J.to = 'tunnel'; J.dur = 8; };
  const noJ = () => { J.kind = null; J.k = 0; J.reverse = false; };
  // the rig's camera at journey progress k: flying on at 14 units a second, looking down the flight
  const rig = (k) => { const z = -20 - 14 * 8 * k; return { x: 0, y: 7, z, lookX: 0, lookY: 6, lookZ: z - 34, fov: 55, roll: 0, aspect: W / H, dist: 1 }; };
  const PAL = { v: ['#7fe0ff', '#ff7a4d'] };
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam: rig(0), budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: PAL.v, seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const moved = (a, b, lim = 30) => { let n = 0; for (let i = 0; i < W * H * 4; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > lim) n++; return n / (W * H); };
  const warm = (d) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += d[i] - d[i + 2]; return s / (W * H); };
  const stat = (d) => { let s = 0, q = 0; const n = W * H; for (let i = 0; i < W * H * 4; i += 4) { const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; s += l; q += l * l; } const m = s / n; return { mean: m, sd: Math.sqrt(Math.max(0, q / n - m * m)) }; };
  const draw = async () => { layers.draw(); layers.draw(); const g = grab(); await tick(); return g; };
  // the page's journey camera: flies the ground's approach up to progress k (steps of 0.05), the layers updated on each
  const fly = (jc, to, step = 0.05) => {
    let o = null;
    for (let k = 0; k <= to + 1e-9; k += step) { setJ(k); o = jc.pose(rig(k), J, k * 8, layers.builds, layers.ctx.terrain); layers.update(frame({ cam: o, t: k * 8 })); }
    return o;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
"""

# three frames drawn at rest after the compile (the page's own first frames); a variant of the builds case leaves them out
REST = """  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
"""
SETUP_HEAD = SETUP
SETUP = SETUP_HEAD + REST

CASES = """(async (withShots) => {""" + SETUP + """
  const out = { tier: gpu.tier, shots: {} };
  const png = (g) => (withShots ? g[0].toDataURL('image/png') : null);
  word('');
  const hold = (n) => { for (let i = 0; i < n; i++) layers.update(frame({ cam: rig(0) })); };
  // the approach on the ground: a still at k 0.2, 0.4 and 0.5 (the camera on the page's journey path), and the hillside hidden
  const stills = {};
  for (const k of [0.2, 0.3, 0.4, 0.5]) {
    cave.resetMouth();
    const jc = createJourneyCam();
    const o = fly(jc, k);
    const g = await draw();
    stills[k] = { g, drawn: shown() ? 1 : 0, o: { ...o }, plant: cave.MOUTH.planted };
    if (withShots && [0.2, 0.4, 0.5].includes(k)) out.shots['approach-k' + k.toFixed(1)] = png(g);
  }
  // a pale mood: the hill at k 0.2 under a pale palette
  PAL.v = ['#f1ece0', '#cdbf9f'];
  cave.resetMouth();
  { const jc = createJourneyCam(); fly(jc, 0.2); const g = await draw(); if (withShots) out.shots['approach-k0.2-pale'] = png(g); }
  PAL.v = ['#7fe0ff', '#ff7a4d'];
  // the same frame with the hillside hidden, and today's approach (no terrain: the mouth is not planted, the old rush)
  cave.resetMouth();
  { const jc = createJourneyCam(); fly(jc, 0.3); mesh.count = 0; const g = await draw();
    out.own = moved(stills[0.3].g[1], g[1]); out.hiddenDiff = diff(stills[0.3].g[1], g[1]); }
  cave.resetMouth();
  { const was = cave.MOUTH.terrain; cave.MOUTH.terrain = null;
    const jc = createJourneyCam(); const o = fly(jc, 0.3); cave.MOUTH.terrain = was;
    const g = await draw();
    out.today = diff(stills[0.3].g[1], g[1]); out.todayDrawn = mesh.count; out.todayFov = o.fov; }
  out.drawn = [stills[0.2].drawn, stills[0.3].drawn, stills[0.4].drawn];
  out.planted = stills[0.3].plant;
  // the cover: dark at its peak, not a flat fade a little before
  out.peak = stat(stills[0.5].g[1]);
  out.before = stat(stills[0.3].g[1]);
  cave.resetMouth();
  { const jc = createJourneyCam(); fly(jc, 0.46); const g = await draw(); out.peak46 = stat(g[1]); }
  cave.resetMouth();
  { const jc = createJourneyCam(); fly(jc, 0.34); const g = await draw(); out.mid34 = stat(g[1]); }
  noJ(); cave.resetMouth(); hold(2);
  // the tunnel's first metres: the camera in the bore at the switch, the world built for real (the tube round the camera), then `at` seconds
  // on at the rig's 14 units a second. One build gives the views to compare (the same tube, only the light differs): the daylight, the
  // entry moved 300 units back (the view is past its reach), and no journey (no daylight)
  const build = (fillOff) => {
    cave.resetMouth(); noJ(); layers.update(frame({ cam: rig(0) }));
    word(fillOff ? 'fill:off' : '');
    const jc = createJourneyCam();
    fly(jc, 0.5);
    layers.build(11, 'tunnel');
    return cave.MOUTH;
  };
  const view = async (M, at, mode) => {
    const o = { x: M.ex, y: M.ey, z: M.ez - 14 * at, lookX: M.ex, lookY: M.ey, lookZ: M.ez - 14 * at - 34, fov: 55, roll: 0, aspect: W / H, dist: 1 };
    if (mode === 'none') noJ(); else setJ(0.5 + at / 8);
    const z0 = M.z;
    if (mode === 'far') M.z = z0 + 300;
    // until two draws in a row agree (the post chain's history and the tube's easing settle)
    let g = null;
    for (let i = 0; i < 14; i++) {
      layers.update(frame({ cam: o, t: 3, dt: 0 }));
      const next = await draw();
      const same = g && diff(g[1], next[1]) < 0.3;
      g = next;
      if (same && i >= 3) break;
    }
    M.z = z0;
    return { g, stat: stat(g[1]), warm: warm(g[1]) };
  };
  // the cover clears over k 0.52 to 0.64: the light is judged 1 s after the switch (the cover gone), eased 3.5 s after it
  let M = build(false);
  const near = await view(M, 1, 'near');
  const far = await view(M, 1, 'far');
  const again = await view(M, 1, 'near');
  const late = await view(M, 3.5, 'near');
  const lateFar = await view(M, 3.5, 'far');
  M = build(true);
  const dark = await view(M, 1, 'none');
  out.light = {
    near: near.stat.mean, far: far.stat.mean, nearWarm: near.warm, farWarm: far.warm, late: late.stat.mean, lateFar: lateFar.stat.mean,
    dark: dark.stat.mean, repeat: diff(near.g[1], again.g[1]), nearVsFar: diff(near.g[1], far.g[1]), lateVsFar: diff(late.g[1], lateFar.g[1]),
  };
  out.lightMoved = moved(near.g[1], far.g[1], 24);
  if (withShots) {
    M = build(false);
    out.shots['tube-0.5s'] = png((await view(M, 0.5, 'near')).g);
    out.shots['tube-2s'] = png((await view(M, 2, 'near')).g);
    out.shots['tube-1s-no-daylight'] = png(far.g);
    out.shots['tube-1s-daylight'] = png(near.g);
  }
  return out;
})"""

# the first hillside frame and the take: `mode` is how the tunnel was prepared: 'prepared' (with its fill), 'cold' (a prepare made with
# `fill:off`, so the take builds the fill and wires the wall), 'bare' (prepare and take both under `fill:off`: the no-fill floor) or 'sponge'
# (the tunnel made ahead before the journey starts, prepare and take both under `tube:sponge`: the opening is cut for the corridor)
BUILDS = """(async (mode) => {""" + SETUP + """
  const nodes = gpu.renderer._nodes;
  const backend = gpu.renderer.backend;
  let made = 0, pipes = 0;
  const wasNode = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (...a) => { made++; return wasNode(...a); };
  const wasPipe = backend.createRenderPipeline.bind(backend);
  backend.createRenderPipeline = (...a) => { pipes++; return wasPipe(...a); };
  const count = () => ({ made, pipes });
  const out = { mode };
  word(mode === 'sponge' ? 'tube:sponge' : '');
  if (mode === 'sponge') {
    layers.prepare('tunnel', 11);
    const g0 = performance.now();
    while (layers.waiting(11, 'tunnel') && performance.now() - g0 < 60000) await new Promise((r) => setTimeout(r, 100));
  }
  cave.resetMouth();
  const jc = createJourneyCam();
  // the first frame the hillside shows: one update (the move plants it), then the draw
  let a = count();
  info.reset();
  setJ(0.05);
  let o = jc.pose(rig(0.05), J, 0.4, layers.builds, layers.ctx.terrain);
  layers.update(frame({ cam: o, t: 0.4 }));
  layers.draw();
  out.firstShown = shown();
  out.mouth = mouth.probe();
  out.firstCalls = calls();
  out.firstMade = made - a.made; out.firstPipes = pipes - a.pipes;
  // the chain's one-off second frame (a pass it warms in the first) is drawn unmeasured, so the two counts below differ by the hillside alone
  layers.draw();
  // the same frame with the hillside not drawn: one draw call fewer
  mesh.count = 0; info.reset(); layers.draw(); out.hiddenCalls = calls(); mesh.count = 1;
  info.reset(); layers.draw(); out.shownCalls = calls();
  o = fly(jc, 0.45);
  // the tunnel made ahead (or not), then taken: one update after the build, then the draw
  word(mode === 'prepared' ? '' : mode === 'sponge' ? 'tube:sponge' : 'fill:off');
  layers.prepare('tunnel', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'tunnel') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  word(mode === 'bare' ? 'fill:off' : mode === 'sponge' ? 'tube:sponge' : '');
  a = count();
  setJ(0.52);
  layers.build(11, 'tunnel');
  layers.update(frame({ cam: o, t: 4.2 }));
  layers.draw();
  out.takeMade = made - a.made; out.takePipes = pipes - a.pipes;
  layers.draw();
  out.entered = cave.MOUTH.entered;
  out.land = layers.hiddenByWorld.includes('land');
  out.hiddenAfter = gone();
  out.csp = window.__vg.csp;
  return out;
})"""


# the same case with no rest frame drawn between the compile and the first hillside frame: the compile alone has warmed it
BUILDS_FRESH = BUILDS.replace(SETUP, SETUP_HEAD, 1).replace('await gpu.compile(layers.ctx.scene, layers.ctx.camera);', 'if (window.__ctl) mouth.object.visible = false; await gpu.compile(layers.ctx.scene, layers.ctx.camera); mouth.object.visible = true;', 1)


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
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'cave', 3000.0)
    shots = got.pop('shots', {})
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    check(f'[{cell}] a_still_mid_approach_shows_the_hillside: one draw at k 0.2, 0.3, 0.4 ({got["drawn"]}), planted ({got["planted"]})',
          got['drawn'] == [1, 1, 1] and got['planted'], got)
    check(f'[{cell}] a_still_mid_approach_shows_the_hillside: hidden, {got["own"] * 100:.1f} % of the picture changes (mean {got["hiddenDiff"]:.1f}); today\'s approach at the same k differs by {got["today"]:.1f}, draws {got["todayDrawn"]}',
          got['own'] > 0.08 and got['today'] > 6 and got['todayDrawn'] == 0, got)
    pk, bf, m34 = got['peak'], got['before'], got['mid34']
    check(f'[{cell}] the_cover_is_the_dark_inside_the_mouth: at the cover\'s peak the view is dark (k 0.5 mean {pk["mean"]:.1f}, k 0.46 {got["peak46"]["mean"]:.1f}, of 255)',
          pk['mean'] < 14 and got['peak46']['mean'] < 20, got)
    check(f'[{cell}] the_cover_is_the_dark_inside_the_mouth: a little before it the picture is the rock and the opening, not a flat fade (k 0.34 sd {m34["sd"]:.1f} over mean {m34["mean"]:.1f}; k 0.3 sd {bf["sd"]:.1f})',
          m34['sd'] > 4 and bf['sd'] > 6, got)
    lt = got['light']
    # the light the daylight adds is warm: its red over blue is a share of the brightness it adds (a white light adds none), so the
    # bound holds on every surface the schedule can put there (the led wall, warm itself, gains the least: 0.38 of its lift)
    check(f'[{cell}] the_first_metres_are_lit_by_daylight: 1 s after the switch the walls are {lt["near"]:.1f} bright and {lt["nearWarm"]:.1f} warm (red minus blue), {lt["far"]:.1f} and {lt["farWarm"]:.1f} with the entry moved so far back that the view is past its reach (a repeat differs by {lt["repeat"]:.2f})',
          lt['repeat'] < 0.5 and lt['near'] > lt['far'] + 3 and lt['nearWarm'] - lt['farWarm'] > DAY_WARM_SHARE * (lt['near'] - lt['far']), got)
    check(f'[{cell}] the_first_metres_are_lit_by_daylight: the daylight changes {got["lightMoved"] * 100:.1f} % of the pixels, by {lt["nearVsFar"]:.1f} on average',
          got['lightMoved'] > 0.1 and lt['nearVsFar'] > 3, got)
    check(f'[{cell}] the_first_metres_are_lit_by_daylight: brighter than the tunnel without the fill and the mouth, the old dark start ({lt["dark"]:.1f})',
          lt['near'] > lt['dark'] + 3, got)
    check(f'[{cell}] the_first_metres_are_lit_by_daylight: 3.5 s after the switch the light has eased ({lt["late"]:.1f} against {lt["lateFar"]:.1f} with none, the pictures differ by {lt["lateVsFar"]:.2f}, against {lt["nearVsFar"]:.2f} at 1 s)',
          lt['lateVsFar'] < 0.5 * lt['nearVsFar'], got)
    if SHOTS and shots:
        for name, png in shots.items():
            if png:
                save(f'cave-{engine}-{cell}-{name}', png)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        floor = {'cold': [], 'prepared': [], 'bare': []}
        for mode in ('cold', 'prepared', 'bare', 'cold', 'prepared', 'bare'):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, BUILDS + f"('{mode}')", 'builds' + mode, 1500.0)
            floor[mode].append(r)
            check(f'[{cell}] the_hillside_and_the_take_build_nothing: {mode}: the hillside is drawn on its first frame ({r["firstShown"]}) with {r["firstMade"]} node builds and {r["firstPipes"]} pipelines',
                  r['firstShown'] and r['firstMade'] == 0 and r['firstPipes'] == 0, r)
            check(f'[{cell}] the_hillside_and_the_take_build_nothing: {mode}: the hillside is a draw call ({r["shownCalls"]} calls shown, {r["hiddenCalls"]} with it not drawn)',
                  r['shownCalls'] == r['hiddenCalls'] + 1, r)
            check(f'[{cell}] the_hillside_and_the_take_build_nothing: {mode}: the take ended the way in and the hillside is gone ({r["entered"]}, {r["hiddenAfter"]})',
                  r['entered'] and r['hiddenAfter'], r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        # the opening for the sponge corridor: the tunnel made ahead decides it, the take ends inside the corridor and builds no more than the floor
        for i in range(2):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, BUILDS + "('sponge')", f'buildssponge{i}', 1500.0)
            floor.setdefault('sponge', []).append(r)
            check(f'[{cell}] a_sponge_opening_ends_inside_the_corridor: the opening is cut for the corridor (cells {r["mouth"]["cells"]}, form {r["mouth"]["form"]}), the take ended the way in ({r["entered"]}) into a corridor that hides the land ({r["land"]}) and the hillside is gone ({r["hiddenAfter"]})',
                  r['mouth']['cells'] == 1 and r['entered'] and r['land'] and r['hiddenAfter'], r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        smade = [x['takeMade'] for x in floor['sponge']]
        spipes = [x['takePipes'] for x in floor['sponge']]
        check(f'[{cell}] a_sponge_opening_ends_inside_the_corridor: the take builds no node and no pipeline beyond the no-fill floor (sponge {smade}, bare {[x["takeMade"] for x in floor["bare"]]}; pipelines {spipes}, bare {[x["takePipes"] for x in floor["bare"]]})',
              max(smade) <= min(x['takeMade'] for x in floor['bare']) and max(spipes) <= min(x['takePipes'] for x in floor['bare']), [floor['sponge'], floor['bare']])
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        r = poll_cases(b, BUILDS_FRESH + "('prepared')", 'buildsfresh', 1500.0)
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        b.page('window.__ctl = true')
        c = poll_cases(b, BUILDS_FRESH + "('prepared')", 'buildsctl', 1500.0)
        check(f'[{cell}] the_hillside_and_the_take_build_nothing: compiled and then shown with no rest frame between: drawn ({r["firstShown"]}), {r["shownCalls"]} calls against {r["hiddenCalls"]}; the compile warmed the hillside: its first frame makes {r["firstMade"]} node builds and {r["firstPipes"]} pipelines, against {c["firstMade"]} and {c["firstPipes"]} when the compile has not seen it',
              r['firstShown'] and r['shownCalls'] == r['hiddenCalls'] + 1 and c['firstMade'] >= r['firstMade'] + 1 and c['firstPipes'] >= r['firstPipes'] + 1, [r, c])
        found += list(b.page('window.__vg.logs') or [])
        made = {m: [x['takeMade'] for x in floor[m]] for m in floor}
        pipes = {m: [x['takePipes'] for x in floor[m]] for m in floor}
        print(f'info [{cell}] node builds at the take: cold {made["cold"]}, prepared {made["prepared"]}, bare {made["bare"]}; pipelines: cold {pipes["cold"]}, prepared {pipes["prepared"]}, bare {pipes["bare"]}')
        check(f'[{cell}] the_hillside_and_the_take_build_nothing: the prepared take builds no more than the no-fill floor (prepared {made["prepared"]}, bare {made["bare"]}) and the cold take builds more than it (cold {made["cold"]})',
              max(made['prepared']) <= min(made['bare']) and min(made['cold']) > max(made['bare']), [made, pipes])
        check(f'[{cell}] the_hillside_and_the_take_build_nothing: the prepared take makes no more pipelines than the floor (prepared {pipes["prepared"]}, bare {pipes["bare"]}; cold {pipes["cold"]})',
              max(pipes['prepared']) <= min(pipes['bare']) and min(pipes['cold']) > max(pipes['bare']), [made, pipes])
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
print(f'voidgarden_cave_mouth.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
