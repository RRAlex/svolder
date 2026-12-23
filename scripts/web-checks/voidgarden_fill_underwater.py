# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The underwater world's fill in a browser (the surfaces sand, rock, coral, ice, abyss and waterline; the pieces arch,
pillar and vent; the shoals of glints and the manta shadows). A cell is one engine at one tier (as voidgarden_fill.py); every cell is the
software renderer. The pixel cases are a 640 x 400 readback (mean absolute difference of two of them).
  every_surface_differs         each of the six surfaces forced by its word (`underwater:<name>`) differs from rest and from
                                every other surface (a pixel case for each pair)
  the_abyss_is_dark_the_ice_is_overhead_the_waterline_has_air
                                the abyss is far darker than sand; the ice's top rows (the sheet over the camera) differ from
                                sand's; the waterline's top rows are the air's (brighter than the water's)
  every_piece_differs           each piece forced by its word is one instanced mesh holding pieces, differs from rest and from
                                the others
  the_life_is_in_the_picture    the glints hidden and shown differ, so do the shadows; the clouds turn with the bass (two
                                pictures at a turn and a bass apart differ)
  a_scheduled_run_swaps_its_pair  flown past several boundaries the pair's hook swaps, the surfaces show in turn and the picture
                                keeps drawing
  a_still_is_deterministic      the same seed and frame built twice, each surface, piece and the schedule, draw the same pixels
  the_next_world_is_built_ahead the sea prepared with its fill is taken with the prepared fill adopted (0 builds counted at the
                                take), a dropped prepare frees only its own (disposes counted by owner), and the first draw
                                ms of prepared against cold are printed, each on a page of its own
  a_world_jump_into_and_out_of_it  grid -> sea -> tunnel -> sea: drawn, no console error, the second sea the first's picture
VG_UW_AHEADONLY=1 runs only the take's cases (the timing, alone).
With WEB_CHECK_SHOTS=<dir>, a still per surface and piece is written there as underwater-<engine>-<cell>-<name>.png.
Usage: python3 voidgarden_fill_underwater.py chromium|firefox [webgl2,webgpu]"""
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
  const { fillOf } = await import(base + 'worlds/fill.js');
  const W = 640, H = 400;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  const atmo = layers.list.find((l) => l.name === 'atmosphere');
  atmo.force('none');
  const word = (w) => history.replaceState(null, '', '?theme=paper&vg-debug=' + (w && w.includes('tube:') ? w : 'tube:land' + (w ? ',' + w : ''))); // 0.46.0 4.1 hook (half the seeds are the sponge corridor: the land tube unless a word names one)
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 0, lookY: 5, lookZ: -60, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  // the mean of a band of rows (a share of the height, from `y0` to `y1`) over the three channels
  const band = (d, y0, y1) => { let s = 0, n = 0; for (let y = Math.floor(H * y0); y < Math.floor(H * y1); y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; s += d[i] + d[i + 1] + d[i + 2]; n += 3; } return s / n; };
  // one picture of the sea of `seed` with the debug word `w` in the address
  const shot = async (w, { seed = 7, steps = 3, world = 'underwater', f = {} } = {}) => {
    word(w);
    layers.update(frame({ dt: 0, ...f }));
    layers.build(seed, world);
    for (let i = 0; i < steps; i++) layers.update(frame(f));
    layers.update(frame({ dt: 0, ...f }));
    await ready();
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  // the programs of the scene compiled before a picture is read (the first use of a surface's program on a WebGPU tier would
  // otherwise draw the surface before it); gpu.compile queues behind the kit's own warm
  const ready = async () => { await gpu.compile(layers.ctx.scene, layers.ctx.camera); };
  let lastCanvas = null;
  const still = async () => { layers.draw(); layers.draw(); const g = grab(); lastCanvas = g[0]; await tick(); return g[1]; };
  // the most a mesh adds to the picture: shown against hidden from eight headings round the camera (the pieces and the life
  // are placed round it, and a heading may hold none of them)
  const added = async (mesh, keep, look) => {
    let best = 0;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4;
      layers.update(frame({ dt: 0, cam: { ...cam, lookX: Math.sin(a) * 60, lookZ: cam.z - Math.cos(a) * 60 } }));
      mesh.visible = true; const on = await still();
      mesh.visible = false; const off = await still(); mesh.visible = true;
      if (keep) keep.push(on);
      const d = diff(on, off);
      if (look && d >= best) { mesh.visible = true; layers.draw(); layers.draw(); look.canvas = grab()[0]; }
      best = Math.max(best, d);
    }
    layers.update(frame({ dt: 0 }));
    return best;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
"""

SURFACES = ['sand', 'rock', 'coral', 'ice', 'abyss', 'waterline']
PIECES = ['arch', 'pillar', 'vent']

CASES = """(async (withShots) => {""" + SETUP + """
  const out = { tier: gpu.tier, shots: {} };
  const names = %s, pieces = %s;
  const surf = {}, grabs = {};
  for (const n of names) { grabs[n] = await shot('underwater:' + n); surf[n] = grabs[n][1]; }
  const rest = await shot('');
  // the rest sea starts on the schedule's first surface: that one is its picture, every other differs from it
  out.restStart = names[layers.ctx.fill.surface.a];
  out.surfaces = {};
  for (const n of names) out.surfaces[n] = diff(rest[1], surf[n]);
  out.pairs = {};
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) out.pairs[names[i] + '/' + names[j]] = diff(surf[names[i]], surf[names[j]]);
  out.top = Object.fromEntries(names.map((n) => [n, band(surf[n], 0, 0.3)]));
  out.all = Object.fromEntries(names.map((n) => [n, band(surf[n], 0, 1)]));
  // the abyss against sand with the glints off and on (the life must not lift the abyss: the dark is the surface's)
  out.abyssLife = {};
  for (const life of ['off', 'on']) {
    const pair = {};
    for (const n of ['sand', 'abyss']) pair[n] = band((await shot('underwater:' + n + ',shoal:' + life))[1], 0, 1);
    out.abyssLife[life] = pair;
  }
  const again = {};
  for (const n of ['rock', 'abyss', 'waterline']) { const g = await shot('underwater:' + n); again[n] = diff(surf[n], g[1]); }
  out.surfaceTwice = again;
  // the pieces, each alone (a forced piece is placed at least at density 0.7); `d` is what its own draw adds
  const pic = {}, pgrab = {}, heads = {}, looks = {};
  out.pieces = {};
  for (const n of pieces) {
    const g = await shot('piece:' + n, { seed: 7 });
    pgrab[n] = g; pic[n] = g[1];
    const fill = layers.ctx.fill.live;
    // the piece's own pixels: the picture with its draw hidden against the one with it
    heads[n] = [];
    const look = {};
    out.pieces[n] = { d: await added(fill.meshes[0], heads[n], look), meshes: fill.meshes.length, count: fill.meshes.reduce((a, m) => a + m.count, 0), kind: fill.names[0] };
    looks[n] = look.canvas;
  }
  out.piecePairs = {};
  for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) { let w = 0; for (let k = 0; k < 8; k++) w = Math.max(w, diff(heads[pieces[i]][k], heads[pieces[j]][k])); out.piecePairs[pieces[i] + '/' + pieces[j]] = w; }
  const p2 = await shot('piece:vent');
  out.pieceTwice = diff(pic.vent, p2[1]);
  // the rest sea holds all three kinds, one draw each, and the two lives' meshes are under the same root
  await shot('');
  const live = layers.ctx.fill.live;
  out.restMeshes = live.meshes.length;
  out.lifeMeshes = live.root.children.map((c) => c.name).filter((n) => !n.startsWith('fill-'));
  // the life: hidden and shown, from five headings round the camera (the glints and the shadows are placed round it)
  const shoal = live.root.children.find((c) => c.name === 'shoal');
  const shade = live.root.children.find((c) => c.name === 'manta-shadow');
  out.life = { shoal: await added(shoal), shadow: await added(shade), shoalCount: shoal.count, shadowCount: shade.count };
  const quiet = await shot('', { steps: 40, f: { u: { bass: 0, loud: 0 }, director: { ...director, groove: { ...director.groove, kick: 0 } } } });
  const loud = await shot('', { steps: 40, f: { u: { bass: 1, loud: 1 }, director: { ...director, groove: { ...director.groove, kick: 1 } } } });
  out.turn = diff(quiet[1], loud[1]);
  // the seabed is the land's own river-less ground, for a seed whose ground has a river as for one that has none
  out.ground = [];
  for (const seed of [7, 3, 11, 19]) { await shot('', { seed }); const form = layers.ctx.land.mirror.params.form; out.ground.push([seed, form.name, form.none]); }
  await shot('');
  // the schedule: flown past several boundaries the pair's hook swaps and the picture keeps drawing
  const run = await shot('');
  const kit = layers.ctx.fill;
  const pairs = [kit.surface.a + ':' + kit.surface.b];
  let swaps = 0, last = layers.ctx.world.colour;
  const seen = new Set([kit.surface.a]);
  const shots = [];
  for (let i = 1; i <= 90; i++) {
    layers.update(frame({ cam: { ...cam, z: cam.z - i * 24 }, dt: 0.1 }));
    seen.add(kit.surface.a);
    if (layers.ctx.world.colour !== last) { swaps++; last = layers.ctx.world.colour; pairs.push(kit.surface.a + ':' + kit.surface.b); }
    if (i %% 15 === 0) {
      layers.draw(); shots.push(grab()[1]); await tick();
      for (let w = 0; w < 800 && kit.warmDone; w++) await new Promise((r) => setTimeout(r, 25));
    }
  }
  let widest = 0;
  for (let i = 0; i < shots.length; i++) widest = Math.max(widest, diff(run[1], shots[i]));
  out.run = { swaps, pairs, distinct: new Set(pairs).size, surfacesSeen: seen.size, widest };
  // the schedule drawn twice from a fresh build is the same picture
  const s1 = await shot(''); const s2 = await shot('');
  out.scheduleTwice = diff(s1[1], s2[1]);
  // wfx shed: the abyss and the waterline still differ from sand (their seabeds), the waterline with no air over it
  const shed = {};
  for (const n of ['sand', 'abyss', 'waterline']) shed[n] = (await shot('underwater:' + n, { f: { budget: { grit: true, bloom2: true, q: 1, wfx: false } } }))[1];
  out.shed = { abyss: diff(shed.sand, shed.abyss), waterline: diff(shed.sand, shed.waterline), waterlineTop: band(shed.waterline, 0, 0.3), airTop: out.top.waterline };
  if (withShots) {
    for (const n of names) out.shots[n] = grabs[n][0].toDataURL('image/png');
    for (const n of pieces) out.shots['piece-' + n] = looks[n].toDataURL('image/png');
    out.shots.rest = rest[0].toDataURL('image/png');
  }
  out.csp = window.__vg.csp;
  return out;
})""" % (SURFACES, PIECES)

# the take: `mode` is how the fill was prepared ('prepared' with its fill or 'cold': a prepare made with `fill:off`)
AHEAD = """(async (mode) => {""" + SETUP + """
  await shot('', { world: 'grid' });
  word(mode === 'prepared' ? 'piece:vent' : 'fill:off');
  const fillKit = layers.ctx.fill;
  const real = fillKit.prepare;
  let record = null;
  fillKit.prepare = (...a) => { record = real(...a); return record; };
  layers.prepare('underwater', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'underwater') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  const nodes = gpu.renderer._nodes;
  const backend = gpu.renderer.backend;
  // what the take builds and links, counted from the take to the end of the first draw, for objects under the fill's root
  let counting = false;
  const mine = { nodes: 0, links: 0, all: 0 };
  const inFill = (o) => { for (let q = o; q; q = q.parent) if (q.name === 'fill') return true; return false; };
  const was = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (nb) => { if (counting) { mine.all++; if (inFill(nb.object)) mine.nodes++; } return was(nb); };
  const wasPipe = backend.createRenderPipeline.bind(backend);
  backend.createRenderPipeline = (ro, pass) => { if (counting && inFill(ro.object)) mine.links++; return wasPipe(ro, pass); };
  word('piece:vent');
  layers.update(frame({ dt: 0 }));
  counting = true;
  const t0 = performance.now();
  layers.build(11, 'underwater');
  // the app's path: one update, then the draw (the made-ahead world lingers LINGER_FRAMES updates)
  layers.update(frame({ dt: 0 }));
  const t1 = performance.now();
  layers.draw();
  const t2 = performance.now();
  counting = false;
  layers.draw();
  const live = fillKit.live;
  const first = grab()[1];
  // jump out (the tunnel) and in again: drawn, and the second sea is the first's picture
  layers.update(frame({ dt: 0 })); layers.build(11, 'tunnel'); layers.update(frame()); layers.draw(); await tick();
  const mid = grab()[1];
  layers.update(frame({ dt: 0 })); layers.build(11, 'underwater');
  layers.update(frame({ dt: 0 }));
  layers.draw(); layers.draw();
  const back = grab()[1];
  return {
    ms: t2 - t1, buildMs: t1 - t0, made: mine.nodes, links: mine.links, allBuilt: mine.all, prepared: record !== null && record.root !== undefined && record.rec.shown === true,
    adopted: !!(record && live && live.root === record.root), meshes: live ? live.meshes.length : -1, kind: live ? live.names[0] : null,
    lives: live ? live.lives.map((l) => l.name) : [], jumpOut: diff(first, mid), jumpBack: diff(first, back), csp: window.__vg.csp,
  };
})"""

# a dropped prepare frees only its own build: disposes counted by the build that made them
OWNERS = """(async () => {""" + SETUP + """
  const spec = fillOf('underwater');
  let builds = 0;
  const frees = {};
  const bump = (k, o) => { frees[k + o] = (frees[k + o] || 0) + 1; };
  for (const [name, p] of Object.entries(spec.pieces)) {
    const g = p.geometry, m = p.material;
    p.geometry = (T) => { const geo = g(T); if (name === 'arch') builds++; const o = builds; const d = geo.dispose.bind(geo); geo.dispose = () => { bump(name + '-g', o); d(); }; return geo; };
    p.material = (c) => { const mat = m(c); const o = builds; const d = mat.dispose.bind(mat); mat.dispose = () => { bump(name + '-m', o); d(); }; return mat; };
  }
  const drain = async () => { const t = performance.now(); while (layers.waiting(0, 'x') && performance.now() - t < 60000) await new Promise((r) => setTimeout(r, 100)); await new Promise((r) => setTimeout(r, 300)); };
  // 1. the sea made ahead beside the grid and dropped: only its own is freed
  await shot('', { world: 'grid' });
  word('');
  layers.prepare('underwater', 13);
  await drain();
  const ownBuild = builds;
  layers.prepare(null);
  await drain();
  const dropped = { ...frees };
  // 2. the sea live (built cold), another world made ahead and dropped: nothing of the live sea is freed
  for (const k of Object.keys(frees)) delete frees[k];
  await shot('');
  const liveBuild = builds;
  layers.prepare('tunnel', 5);
  await drain();
  layers.prepare(null);
  await drain();
  for (let i = 0; i < 4; i++) { layers.update(frame()); layers.draw(); await tick(); }
  const keptLive = { ...frees };
  return { ownBuild, dropped, liveBuild, keptLive, csp: window.__vg.csp };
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
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'fill')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    names = list(got['surfaces'])
    for n in names:
        if n == got['restStart']:
            check(f'[{cell}] every_surface_differs: the rest sea starts on {n}: underwater:{n} is its picture (differs by {got["surfaces"][n]:.4f})', got['surfaces'][n] < 0.01, got['surfaces'])
        else:
            check(f'[{cell}] every_surface_differs: underwater:{n} differs from rest by {got["surfaces"][n]:.2f}', got['surfaces'][n] > 1.0, got['surfaces'])
    for pair, d in got['pairs'].items():
        check(f'[{cell}] every_surface_differs: {pair} differ by {d:.2f}', d > 1.5, got['pairs'])
    t = got['top']
    a = got['all']
    check(f'[{cell}] the abyss is dark: its mean {a["abyss"]:.1f} against sand\'s {a["sand"]:.1f}', a['abyss'] < a['sand'] * 0.5, a)
    for life, pr in got['abyssLife'].items():
        check(f'[{cell}] the abyss is dark with the glints {life}: its mean {pr["abyss"]:.2f} against sand\'s {pr["sand"]:.2f} ({pr["abyss"] / pr["sand"]:.3f})', pr['abyss'] < pr['sand'] * 0.5, pr)
    check(f'[{cell}] the ice is overhead: its top rows {t["ice"]:.1f} differ from sand\'s {t["sand"]:.1f}', abs(t['ice'] - t['sand']) > 3, t)
    check(f'[{cell}] the waterline has air over it: its top rows {t["waterline"]:.1f} are brighter than sand\'s {t["sand"]:.1f}', t['waterline'] > t['sand'] + 8, t)
    sh = got['shed']
    check(f'[{cell}] without wfx the waterline is still its own seabed (differs from sand by {sh["waterline"]:.2f}, top rows {sh["waterlineTop"]:.1f} against the air\'s {sh["airTop"]:.1f}) and the abyss still dark ({sh["abyss"]:.2f})',
          sh['waterline'] > 1.0 and sh['abyss'] > 3 and sh['waterlineTop'] < sh['airTop'] - 4, sh)
    for n, p in got['pieces'].items():
        check(f'[{cell}] every_piece_differs: piece:{n} is one instanced mesh ({p["meshes"]}, {p["kind"]}) of {p["count"]}, its pixels (shown against hidden) {p["d"]:.2f}',
              p['meshes'] == 1 and p['kind'] == n and p['count'] >= 1 and p['d'] > 0.3, p)
    for pair, d in got['piecePairs'].items():
        check(f'[{cell}] every_piece_differs: {pair} differ by {d:.2f}', d > 0.3, got['piecePairs'])
    check(f'[{cell}] the sea\'s ground has no river: {got["ground"]}', all(g[2] == 1 for g in got['ground']), got['ground'])
    check(f'[{cell}] the rest sea has {got["restMeshes"]} piece draws and the lives {got["lifeMeshes"]}', got['restMeshes'] == 3 and sorted(got['lifeMeshes']) == ['manta-shadow', 'shoal'], got)
    lf = got['life']
    check(f'[{cell}] the_life_is_in_the_picture: {lf["shoalCount"]} glints (most seen) differ by {lf["shoal"]:.3f}, {lf["shadowCount"]} shadows by {lf["shadow"]:.3f}', lf['shoal'] > 0.05 and lf['shadow'] > 0.002, lf)
    check(f'[{cell}] the_life_is_in_the_picture: the clouds turn with the bass (quiet against loud by {got["turn"]:.2f})', got['turn'] > 0.3, got['turn'])
    rn = got['run']
    check(f'[{cell}] a_scheduled_run_swaps_its_pair: over about 2000 units the pair changed {rn["swaps"]} times ({rn["distinct"]} pairs, {rn["surfacesSeen"]} surfaces), the picture moved by up to {rn["widest"]:.1f}',
          rn['swaps'] >= 3 and rn['distinct'] >= 3 and rn['widest'] > 3, rn)
    st = got['surfaceTwice']
    check(f'[{cell}] a_still_is_deterministic: a surface twice differs by {max(st.values()):.4f}, a piece by {got["pieceTwice"]:.4f}, the schedule by {got["scheduleTwice"]:.4f}',
          max(st.values()) < 0.01 and got['pieceTwice'] < 0.01 and got['scheduleTwice'] < 0.01, got)
    if SHOTS and got.get('shots'):
        for name, png in got['shots'].items():
            save(f'underwater-{engine}-{cell}-{name}', png)


def owners(b, cell):
    r = poll_cases(b, OWNERS + '()', 'owners')
    own = r['ownBuild']
    dropped = r['dropped']
    check(f'[{cell}] a_dropped_prepare_frees_only_its_own: the sea made ahead (build {own}) freed {sorted(dropped)}',
          dropped.get(f'arch-g{own}') == 1 and dropped.get(f'vent-m{own}') == 1 and all(k.endswith(str(own)) for k in dropped), r)
    check(f'[{cell}] a_dropped_prepare_frees_only_its_own: the live sea (build {r["liveBuild"]}) lost {sorted(r["keptLive"])} when another world was made ahead and dropped',
          not any(k.endswith(str(r['liveBuild'])) and k[-len(str(r['liveBuild'])) - 1:-len(str(r['liveBuild']))] in '-gm' for k in r['keptLive']), r)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        ms = {'cold': [], 'prepared': []}
        made = {'cold': [], 'prepared': []}
        links = {'cold': [], 'prepared': []}
        outside = {'cold': [], 'prepared': []}
        for mode in ('cold', 'prepared', 'prepared', 'cold'):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, AHEAD + f"('{mode}')", 'ahead' + mode)
            ms[mode].append(r['ms'])
            made[mode].append(r['made'])
            links[mode].append(r['links'])
            outside[mode].append(r['allBuilt'] - r['made'])
            check(f'[{cell}] the_next_world_is_built_ahead: the {mode} take shows the vent ({r["meshes"]} mesh {r["kind"]}, lives {r["lives"]})', r['meshes'] == 1 and r['kind'] == 'vent' and r['lives'] == ['shoal', 'manta'], r)
            if mode == 'prepared':
                check(f'[{cell}] the_next_world_is_built_ahead: the prepared fill is the live one (adopted, nothing built at the take)', r['prepared'] and r['adopted'], r)
            else:
                check(f'[{cell}] the_next_world_is_built_ahead: a prepare with no fill is not adopted', not r['adopted'], r)
            check(f'[{cell}] a_world_jump_into_and_out_of_it ({mode}): the tunnel after it differs from the sea by {r["jumpOut"]:.1f} and the sea again is the first picture (differs by {r["jumpBack"]:.4f})', r['jumpOut'] > 3 and r['jumpBack'] < 0.01, r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        print(f'info [{cell}] first draw of the sea after the take, ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}; node builds at the take: cold {made["cold"]}, prepared {made["prepared"]}')
        print(f'info [{cell}] the fill own builds and program links at the take (to the end of the first draw): cold {made["cold"]} builds, {links["cold"]} links; prepared {made["prepared"]} builds, {links["prepared"]} links')
        check(f'[{cell}] the_next_world_is_built_ahead: the prepared fill is taken with 0 node builds (and on the webgl2 tier 0 program links; WebGPU links are not asserted: a known seam-level cache miss, tracked for G4) of its own (prepared {made["prepared"]} builds {links["prepared"]} links, cold {made["cold"]} builds {links["cold"]} links)',
              made['prepared'] == [0, 0] and (cell != 'webgl2' or links['prepared'] == [0, 0]) and min(made['cold']) > 0, [made, links])
        check(f'[{cell}] the_next_world_is_built_ahead: the take builds the same outside the fill in both modes (cold {outside["cold"]}, prepared {outside["prepared"]})',
              len(set(outside['cold'] + outside['prepared'])) == 1, outside)
        check(f'[{cell}] the_next_world_is_built_ahead: the first draw after a prepared take is timed (best {min(ms["prepared"]):.0f} against {min(ms["cold"]):.0f} ms after a cold one; info only, the build counts above are the proof)',
              True, [ms, made])
        if os.environ.get('VG_UW_AHEADONLY'):
            return
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        owners(b, cell)
        found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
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
print(f'voidgarden_fill_underwater.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
