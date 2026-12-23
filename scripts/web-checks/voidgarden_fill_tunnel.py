# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The tunnel's fill in a browser: eleven surfaces, five set pieces and three lives of the tunnel world. A cell
is one engine at one tier (as voidgarden_fill.py); every cell is the software renderer. The pixel cases are a 640 x 400 readback
(mean absolute difference of two of them).
  the_old_styles_are_neutral     `tunnel:<style>` of today's four styles with the kit draws the same pixels as `fill:off,tunnel:<style>`, both with the round section (`tubeform:round`) and no fork (`tubefork:off`, so the pictures are the base's)
                                 (the kit's blend of one surface is the style's own hook)
  highs_move_the_wall_colour     the same visit with the highs at 0 and at 1 differs (the lamps' colour leans to the accent)
  every_surface_differs          each of the eleven surfaces forced by its word differs from the visit as it comes (the schedule) and
                                 from every other surface (the least pair is reported), and is deterministic (the same word twice)
  every_piece_differs            each of the five pieces forced by its word is one instanced mesh in the window, differs from the visit
                                 and from the other pieces, and its own pixels show (hidden, the picture changes by more than a floor)
  the_life_shows                 the racers, the steam and a snare's sparks are in the picture (each hidden changes it), and a snare
                                 throws sparks
  the_streaks_light_the_wall     after beat events the streak pool adds lit pixels to the wall and darkens none (no NaN blocks)
  a_scheduled_visit_swaps        the visit flown past several boundaries swaps its pair and keeps drawing
  a_world_jump_in_and_out        grid -> tunnel -> ground -> tunnel: the fill is built and freed each time, and every frame draws
  the_next_world_is_built_ahead  the tunnel prepared with its fill is taken with the prepared fill adopted (nothing built at the take)
                                 and fewer node builds than a cold take, on pages of their own; first draw ms printed
With WEB_CHECK_SHOTS=<dir>, a still per surface and per piece is written there as tunnel-<engine>-<cell>-<name>.png.
Usage: python3 voidgarden_fill_tunnel.py chromium|firefox [webgl2,webgpu]"""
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
  // `tubefork:off` on every picture: with no fork in view the round tube draws the base's pixels (a plan's fork is the tube's own)
  const word = (w) => history.replaceState(null, '', '?theme=paper&vg-debug=tubefork:off,' + (w && w.includes('tube:') ? w : 'tube:land' + (w ? ',' + w : ''))); // 0.46.0 4.1 hook (half the seeds are the sponge corridor: the land tube unless a word names one)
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
  const shot = async (w, { seed = 7, steps = 3, u = {} } = {}) => {
    word(w);
    layers.update(frame({ dt: 0, u }));
    layers.build(seed, 'tunnel');
    for (let i = 0; i < steps; i++) layers.update(frame({ u }));
    layers.update(frame({ dt: 0, u }));
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
"""


STYLES = ['rings', 'hex', 'veins', 'data']
SURFACES = STYLES + ['carved', 'vents', 'geode', 'led', 'ice', 'glass', 'liquid']
PIECES = ['chamber', 'branch', 'catwalk', 'fan', 'gate']

CASES = """(async (withShots, surfaces, pieces, styles) => {""" + SETUP + """
  const out = { tier: gpu.tier, shots: {}, neutral: {}, surf: {}, twice: {}, piece: {}, life: {} };
  const png = (g) => (withShots ? g[0].toDataURL('image/png') : null);
  const rest = await shot('world:tunnel');
  out.first = surfaces[layers.ctx.fill.surface.a];
  const snap = {};
  for (const s of surfaces) {
    const g = await shot('tunnel:' + s);
    snap[s] = g[1];
    if (withShots) out.shots[s] = png(g);
  }
  // today's styles with the kit against the same with `fill:off`, the walls alone (the fill's pieces and life hidden)
  const bare = async (w) => {
    await shot(w);
    const f = layers.ctx.fill.live;
    if (f) f.root.visible = false;
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g[1];
  };
  for (const s of styles) out.neutral[s] = diff(await bare('tubeform:round,tunnel:' + s), await bare('tubeform:round,fill:off,tunnel:' + s));
  for (const s of surfaces) out.surf[s] = diff(rest[1], snap[s]);
  // the highs lean the lamps' colour to the accent: the same visit with the highs at 0 and at 1 differs on the wall (ribs, lane, rings)
  out.highs = diff((await shot('tunnel:rings', { u: { high: 0 } }))[1], (await shot('tunnel:rings', { u: { high: 1 } }))[1]);
  let least = [1e9, '', ''];
  const nearest = {};
  for (let i = 0; i < surfaces.length; i++) {
    for (let j = i + 1; j < surfaces.length; j++) {
      const d = diff(snap[surfaces[i]], snap[surfaces[j]]);
      if (d < least[0]) least = [d, surfaces[i], surfaces[j]];
      nearest[surfaces[i]] = Math.min(nearest[surfaces[i]] ?? 1e9, d);
      nearest[surfaces[j]] = Math.min(nearest[surfaces[j]] ?? 1e9, d);
    }
  }
  out.least = least;
  out.nearest = nearest;
  for (const s of ['carved', 'liquid', 'led']) { const g = await shot('tunnel:' + s); out.twice[s] = diff(snap[s], g[1]); }
  // the set pieces: one forced alone, then hidden, then each against the others
  const ps = {};
  for (const p of pieces) {
    const g = await shot('world:tunnel,piece:' + p);
    const fill = layers.ctx.fill.live;
    const mine = fill.meshes.filter((m) => m && m.name === 'fill-' + p);
    ps[p] = g[1];
    out.piece[p] = {
      meshes: fill.meshes.filter(Boolean).length, count: mine.reduce((a, m) => a + m.count, 0), restDiff: diff(rest[1], g[1]),
      draws: fill.root.children.filter((c) => c.name.startsWith('fill-')).length,
    };
    for (const m of fill.meshes) if (m) m.visible = false;
    layers.draw(); layers.draw();
    out.piece[p].own = diff(g[1], grab()[1]);
    await tick();
    if (withShots) out.shots['piece-' + p] = png(g);
    const again = await shot('world:tunnel,piece:' + p);
    out.piece[p].twice = diff(g[1], again[1]);
  }
  let leastP = [1e9, '', ''];
  for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) {
    const d = diff(ps[pieces[i]], ps[pieces[j]]);
    if (d < leastP[0]) leastP = [d, pieces[i], pieces[j]];
  }
  out.leastPiece = leastP;
  // the light streaks: a beat launches them, and the picture with the pool shown has lit pixels on the wall the hidden pool's does not
  // (a streak drawn off the box's own length is flung off screen or a slab, and its colour is NaN: black blocks, nothing added)
  {
    await shot('world:tunnel,tubewin:off,tubeform:round');
    const kit = layers.ctx.fill.live;
    for (let i = 0; i < 3; i++) layers.update(frame({ events: [{ type: 'beat', beat: i * 4 + 1, bpm: 120 }], dt: 0.1 }));
    for (let i = 0; i < 3; i++) layers.update(frame({ dt: 0.1 }));
    const sk = kit.root.children.find((c) => c.name === 'streaks');
    const live = Array.from({ length: sk.count }, (_, i) => sk.instanceMatrix.array[i * 16]).filter((v) => v !== 0).length;
    layers.draw(); layers.draw();
    const on = grab()[1]; await tick();
    sk.visible = false; layers.draw(); layers.draw();
    const off = grab()[1]; await tick();
    sk.visible = true;
    let added = 0, darker = 0, nan = 0;
    for (let i = 0; i < W * H * 4; i += 4) {
      const d = (on[i] + on[i + 1] + on[i + 2]) - (off[i] + off[i + 1] + off[i + 2]);
      if (d > 30) added++;
      if (d < -6) darker++;
      if (on[i] + on[i + 1] + on[i + 2] === 0 && off[i] + off[i + 1] + off[i + 2] > 60) nan++;
    }
    out.streaks = { live, added, darker, nan };
  }
  // the life: each pool hidden in turn on a still of the visit
  const lifeShot = await shot('world:tunnel');
  const fill = layers.ctx.fill.live;
  const pool = (n) => fill.root.children.find((c) => c.name === n);
  for (const n of ['racers', 'steam']) {
    pool(n).visible = false; layers.draw(); layers.draw();
    out.life[n] = diff(lifeShot[1], grab()[1]); await tick();
    pool(n).visible = true;
  }
  layers.update(frame({ events: [{ type: 'snare', amp: 1 }], dt: 0.05 }));
  layers.update(frame({ dt: 0.05 }));
  layers.draw(); layers.draw();
  const sp = pool('sparks');
  out.life.sparksLive = Array.from({ length: sp.count }, (_, i) => sp.instanceMatrix.array[i * 16]).filter((v) => v !== 0).length;
  const withSparks = grab()[1]; await tick();
  sp.visible = false; layers.draw(); layers.draw();
  out.life.sparks = diff(withSparks, grab()[1]); await tick();
  out.life.fills = [...new Set(fill.root.children.map((c) => c.name))].sort();
  // the visit's schedule over about 2000 units: the pair swaps and the picture keeps drawing
  const first = await shot('world:tunnel');
  const kit = layers.ctx.fill;
  const pairs = [`${kit.surface.a}:${kit.surface.b}`];
  let swaps = 0, last = layers.ctx.world.colour;
  let lastShot = null;
  for (let i = 1; i <= 90; i++) {
    layers.update(frame({ cam: { ...cam, z: cam.z - i * 24 }, dt: 0.1 }));
    if (layers.ctx.world.colour !== last) { swaps++; last = layers.ctx.world.colour; pairs.push(`${kit.surface.a}:${kit.surface.b}`); }
    if (i % 15 === 0) {
      layers.draw(); lastShot = grab()[1]; await tick();
      for (let w = 0; w < 800 && kit.warmDone; w++) await new Promise((r) => setTimeout(r, 25));
    }
  }
  out.run = { swaps, pairs, distinct: new Set(pairs).size, differs: diff(first[1], lastShot) };
  // pairs the schedule may show, wired by hand: each blend of two (a data wall and the spectrum wall read textures inside a branch) compiles and draws
  const wire = layers.ctx.world.fillWire;
  out.pairs = [];
  let before = lastShot;
  for (const [x, y] of [[3, 4], [7, 9], [6, 10], [5, 7], [1, 8], [10, 3]]) {
    layers.ctx.world.colour = wire.colour(x, y);
    layers.ctx.land.applyWorld();
    layers.update(frame({ dt: 0.1 }));
    layers.draw(); layers.draw();
    const g = grab()[1]; await tick();
    let lit = 0;
    for (let i = 0; i < g.length; i += 4) if (g[i] + g[i + 1] + g[i + 2] > 24) lit++;
    out.pairs.push({ pair: x + ':' + y, lit, moved: diff(before, g) });
    before = g;
  }
  if (withShots) out.shots.rest = png(first);
  out.csp = window.__vg.csp;
  return out;
})"""

# a world jump into and out of the tunnel: every build draws, the fill lives only in the tunnel
JUMP = """(async () => {""" + SETUP + """
  const out = { rounds: [] };
  await shot('');
  for (let r = 0; r < 2; r++) {
    word('world:tunnel');
    layers.update(frame()); layers.build(20 + r, 'grid'); layers.update(frame()); layers.draw();
    const grid = layers.ctx.fill.live === null || layers.ctx.fill.live.world !== 'tunnel';
    layers.update(frame()); layers.build(20 + r, 'tunnel'); for (let i = 0; i < 3; i++) layers.update(frame()); layers.draw(); layers.draw();
    const into = layers.ctx.fill.live;
    const intoOk = !!into && into.world === 'tunnel' && into.meshes.filter(Boolean).length === 5 && into.root.parent === layers.ctx.scene;
    const a = grab()[1]; await tick();
    layers.update(frame()); layers.build(20 + r, 'ground'); for (let i = 0; i < 3; i++) layers.update(frame()); layers.draw(); layers.draw();
    const outOk = layers.ctx.fill.live === null && !layers.ctx.scene.children.some((c) => c.name === 'fill') && layers.ctx.world.fillWire === null;
    out.rounds.push({ grid, intoOk, outOk, lit: a.some((v, i) => i % 4 !== 3 && v > 8) });
  }
  out.csp = window.__vg.csp;
  return out;
})"""

# the take: `mode` is how the fill was prepared: 'prepared' (with its fill), 'cold' (a prepare made with `fill:off`, so the take builds
# the fill and wires the wall) or 'bare' (prepare and take both under `fill:off`: the no-fill floor, the wall unwired)
AHEAD = """(async (mode) => {""" + SETUP + """
  await shot('');
  layers.update(frame()); layers.build(7, 'grid'); layers.update(frame());
  word(mode === 'prepared' ? 'world:tunnel' : 'fill:off');
  const takeWord = mode === 'bare' ? 'fill:off' : 'world:tunnel';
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
  // the app's path: one update after the build, then the draw (a later update lets go of the take's kept resources)
  layers.update(frame());
  const t1 = performance.now();
  layers.draw();
  const t2 = performance.now();
  layers.draw();
  for (let i = 0; i < 3; i++) layers.update(frame());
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
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ", " + repr(SURFACES) + ", " + repr(PIECES) + ", " + repr(STYLES) + ")", 'fill', 3000.0)
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    check(f'[{cell}] highs_move_the_wall_colour: the same visit with the highs at 0 and 1 differs by {got["highs"]:.3f}',
          got['highs'] > 0.05, got['highs'])
    for s in STYLES:
        check(f'[{cell}] the_old_styles_are_neutral: tunnel:{s} with the kit differs from fill:off by {got["neutral"][s]:.4f}',
              got['neutral'][s] < 0.01, got['neutral'])
    for s in SURFACES:
        check(f'[{cell}] every_surface_differs: {s} differs from the visit by {got["surf"][s]:.1f} (the visit starts on {got["first"]}) and from its nearest neighbour by {got["nearest"][s]:.1f}',
              (got['surf'][s] > 2 or s == got['first']) and got['nearest'][s] > 2.5, got)
    lt = got['least']
    check(f'[{cell}] every_surface_differs: the least pair is {lt[1]} / {lt[2]} at {lt[0]:.1f}', lt[0] > 2.5, lt)
    check(f'[{cell}] every_surface_differs: a word twice is the same picture ({got["twice"]})', max(got['twice'].values()) < 0.01, got['twice'])
    for p in PIECES:
        pc = got['piece'][p]
        check(f'[{cell}] every_piece_differs: piece:{p} is one instanced draw ({pc["draws"]}) holding {pc["count"]}, differs from the visit by {pc["restDiff"]:.2f}, its own pixels {pc["own"]:.2f}',
              pc['draws'] == 1 and pc['count'] >= 1 and pc['restDiff'] > 0.3 and pc['own'] > 0.15, pc)
        check(f'[{cell}] every_piece_differs: piece:{p} twice differs by {pc["twice"]:.4f}', pc['twice'] < 0.01, pc)
    lp = got['leastPiece']
    check(f'[{cell}] every_piece_differs: the least pair is {lp[1]} / {lp[2]} at {lp[0]:.2f}', lp[0] > 0.3, lp)
    sr = got['streaks']
    check(f'[{cell}] the_streaks_light_the_wall: {sr["live"]} streaks live add {sr["added"]} lit pixels (40 to 2 % of the frame), none darker ({sr["darker"]}), no black blocks ({sr["nan"]})',
          sr['live'] >= 1 and 40 <= sr['added'] <= 5120 and sr['darker'] == 0 and sr['nan'] == 0, sr)
    lf = got['life']
    check(f'[{cell}] the_life_shows: hiding the racers changes the picture by {lf["racers"]:.2f}, the steam by {lf["steam"]:.2f}',
          lf['racers'] > 0.15 and lf['steam'] > 0.05, lf)
    check(f'[{cell}] the_life_shows: a snare throws {lf["sparksLive"]} sparks, hiding them changes the picture by {lf["sparks"]:.2f}',
          lf['sparksLive'] == 6 and lf['sparks'] > 0.02, lf)
    rn = got['run']
    check(f'[{cell}] a_scheduled_visit_swaps: flown over about 2000 units the pair changed {rn["swaps"]} times ({rn["distinct"]} pairs), the picture differs by {rn["differs"]:.1f}',
          rn['swaps'] >= 3 and rn['distinct'] >= 3 and rn['differs'] > 3, rn)
    for pr in got['pairs']:
        check(f'[{cell}] a_scheduled_visit_swaps: the blend {pr["pair"]} compiles and draws ({pr["lit"]} lit pixels, the picture moved by {pr["moved"]:.1f})',
              pr['lit'] > 2000, pr)
    if SHOTS and got.get('shots'):
        for name, png in got['shots'].items():
            if png:
                save(f'tunnel-{engine}-{cell}-{name}', png)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        ms = {'cold': [], 'prepared': [], 'bare': []}
        made = {'cold': [], 'prepared': [], 'bare': []}
        for mode in ('cold', 'prepared', 'bare', 'cold', 'prepared', 'bare'):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, AHEAD + f"('{mode}')", 'ahead' + mode, 1500.0)
            ms[mode].append(r['ms'])
            made[mode].append(r['made'])
            if mode != 'bare':
                check(f'[{cell}] the_next_world_is_built_ahead: the {mode} take shows the fill ({r["meshes"]} pieces)', r['meshes'] == 5, r)
            if mode == 'prepared':
                check(f'[{cell}] the_next_world_is_built_ahead: the prepared fill is the live one (adopted, nothing built at the take)',
                      r['prepared'] and r['adopted'], r)
            else:
                check(f'[{cell}] the_next_world_is_built_ahead: a prepare with no fill is not adopted', not r['adopted'], r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        print(f'info [{cell}] first draw of the tunnel after the take, ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}, bare {[round(x) for x in ms["bare"]]}; node builds at the take: cold {made["cold"]}, prepared {made["prepared"]}, bare {made["bare"]}')
        check(f'[{cell}] the_next_world_is_built_ahead: a fill made ahead is taken with fewer node builds (prepared {made["prepared"]}, cold {made["cold"]}) and a first draw no slower than cold within 2 ms of noise (best {min(ms["prepared"]):.0f} against {min(ms["cold"]):.0f} ms)',
              max(made['prepared']) < min(made['cold']) and min(ms['prepared']) <= min(ms['cold']) + 2, [ms, made])
        # a fill left out of the warm still costs its programs at the take: the prepared take builds no more than the no-fill floor
        check(f'[{cell}] the_next_world_is_built_ahead: the prepared take builds no more than the no-fill floor (prepared {made["prepared"]}, bare {made["bare"]}), and the cold take builds more than it (cold {made["cold"]})',
              max(made['prepared']) <= min(made['bare']) and min(made['cold']) > max(made['bare']), [ms, made])
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        jr = poll_cases(b, JUMP + '()', 'jump', 1500.0)
        for i, rd in enumerate(jr['rounds']):
            check(f'[{cell}] a_world_jump_in_and_out: round {i}: the grid shows no tunnel fill, the tunnel builds its five pieces in the scene, leaving frees it, every frame draws ({rd})',
                  rd['grid'] and rd['intoOk'] and rd['outOk'] and rd['lit'], rd)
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
print(f'voidgarden_fill_tunnel.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
