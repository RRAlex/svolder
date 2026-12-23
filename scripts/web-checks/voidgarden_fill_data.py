# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's data world, filled, in a browser: six ground surfaces, four set pieces and two lives
(worlds/fill/data.js). A cell is one engine at one tier (as voidgarden_fill.py); every cell is the software renderer.
The pixel cases are a 640 x 400 readback (mean absolute difference of two of them).
  the_surfaces_differ             `data:<surface>` for the six surfaces: no two read alike, none reads as the ground's frame
  a_forced_piece_shows            `piece:<name>` for the four pieces, one instanced mesh each, and each differs from the world
                                  with no fill (`fill:off`) and from every other piece
  the_lives_move                  the packets and the cursors are two more meshes under the fill's root, counted, moving with the
                                  camera and the scene's seconds, and a beat event lights the cursors
  a_scheduled_run_changes_surface the visit's first pair, then the schedule over the six surfaces: flown past several boundaries
                                  the pair's hook swaps and the picture keeps drawing
  a_still_is_deterministic        the same seed and frame built twice, with the surface or the piece forced, the same pixels
  the_next_world_is_built_ahead   the data world prepared beside the grid is taken with the prepared fill adopted (nothing built
                                  at the take) and fewer node builds than a cold take, each on a page of its own, first draws printed
  a_jump_into_and_out_of_the_world  the world after the data world (the grid, then the ground) holds no piece and no life of it
With WEB_CHECK_SHOTS=<dir>, a still per forced word is written there as filldata-<engine>-<cell>-<name>.png.
Usage: python3 voidgarden_fill_data.py chromium|firefox [webgl2,webgpu]"""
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
  const layers = createLayers(gpu, { seed: 7, centre: 'sphere' }); // the sphere: a ground-bars centre holds the land's set and the pair's swap waits for it
  const atmo = layers.list.find((l) => l.name === 'atmosphere');
  atmo.force('none');
  const word = (w) => history.replaceState(null, '', '?theme=paper' + (w ? '&vg-debug=' + w : ''));
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  // the camera rides the data world's flight line, looking down it
  const camAt = (z) => { const t = layers.ctx.terrain; const fx = t && t.flightX ? t.flightX : () => 0;
    return { x: fx(z), y: 9, z, lookX: fx(z - 40), lookY: 7, lookZ: z - 40, fov: 70, roll: 0, aspect: W / H, dist: 1 }; };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam: camAt(-20), budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  // one picture of the world `kind` of `seed` with the debug word `w` in the address
  // `near` stands the camera 45 units before the nearest piece ahead and looks at it (a piece is far down the window at the camera's start)
  const shot = async (w, { seed = 7, steps = 3, kind = 'data', near = false, z = null, time = 3 } = {}) => {
    word(w);
    layers.update(frame({ dt: 0 }));
    layers.build(seed, kind);
    for (let i = 0; i < steps; i++) layers.update(frame());
    let cam = camAt(z === null ? -20 : z);
    if (near) {
      const v = layers.ctx.fill.live.kit.view;
      let best = -1;
      for (let s = 0; s < v.slots; s++) if (v.kind[s] >= 0 && v.cell[s] >= v.lo && v.cell[s] <= v.hi && v.at[s * 5 + 2] < -60 && (best < 0 || v.at[s * 5 + 2] > v.at[best * 5 + 2])) best = s;
      if (best >= 0) {
        const o = best * 5;
        cam = camAt(v.at[o + 2] + 45);
        cam.lookX = v.at[o]; cam.lookY = v.at[o + 1] + 8; cam.lookZ = v.at[o + 2];
      }
    }
    // `time` is how far the scene's clock has run: the surfaces' motion (what tells rain from ledger) shows only once it has
    layers.update(frame({ dt: 0, cam, t: time, u: { time, gt: time } }));
    layers.update(frame({ dt: 0, cam, t: time, u: { time, gt: time } }));
    layers.draw(); layers.draw();
    const g = grab(); g.z = cam.z; await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
"""

SURFACES = ['rain', 'ledger', 'static', 'ascii', 'hexdump', 'circuits']
PIECES = ['terminalroom', 'termwindow', 'textbridge', 'servertower']

CASES = """(async (withShots) => {""" + SETUP + """
  const SURF = """ + str(SURFACES) + """, PIECES = """ + str(PIECES) + """;
  const out = { tier: gpu.tier, shots: {}, surfaces: {}, pieces: {} };
  const ground = await shot('', { kind: 'ground' });
  const off = await shot('data:rain,fill:off');
  out.offMeshes = layers.ctx.fill.live === null ? -1 : layers.ctx.fill.live.meshes.length;
  // the surfaces: each differs from the ground's frame and from every other, and is the same twice
  const sg = {};
  for (const n of SURF) {
    sg[n] = await shot('data:' + n, { time: 7.3 });
    const again = await shot('data:' + n, { time: 7.3 });
    out.surfaces[n] = { ground: diff(ground[1], sg[n][1]), twice: diff(sg[n][1], again[1]) };
    if (withShots) out.shots['surface-' + n] = sg[n][0].toDataURL('image/png');
  }
  out.surfaceMin = 1e9; out.surfacePair = '';
  for (let i = 0; i < SURF.length; i++) for (let j = i + 1; j < SURF.length; j++) {
    const d = diff(sg[SURF[i]][1], sg[SURF[j]][1]);
    if (d < out.surfaceMin) { out.surfaceMin = d; out.surfacePair = SURF[i] + '/' + SURF[j]; }
  }
  // the pieces: one mesh each, in the picture, different from each other and from the world with no fill
  const pg = {};
  for (const n of PIECES) {
    pg[n] = await shot('data:rain,piece:' + n, { near: true });
    const live = layers.ctx.fill.live;
    const again = await shot('data:rain,piece:' + n, { near: true });
    // the same frame with the piece's mesh emptied: the piece's own pixels
    const again2 = await shot('data:rain,piece:' + n, { near: true });
    const mesh = layers.ctx.fill.live.meshes[0];
    mesh.count = 0;
    layers.draw(); layers.draw();
    const bare = grab();
    out.pieces[n] = { d: diff(bare[1], again2[1]), twice: diff(pg[n][1], again[1]), meshes: live.meshes.length,
      count: live.meshes.reduce((a, m) => a + m.count, 0), lives: live.root.children.length - live.meshes.length };
    if (withShots) out.shots['piece-' + n] = pg[n][0].toDataURL('image/png');
  }
  out.pieceMin = 1e9; out.piecePair = '';
  for (let i = 0; i < PIECES.length; i++) for (let j = i + 1; j < PIECES.length; j++) {
    const d = diff(pg[PIECES[i]][1], pg[PIECES[j]][1]);
    if (d < out.pieceMin) { out.pieceMin = d; out.piecePair = PIECES[i] + '/' + PIECES[j]; }
  }
  // the lives: two meshes under the root; they follow the camera and a beat event lights the cursors
  await shot('data:rain');
  const kit = layers.ctx.fill;
  const meshOf = (name) => kit.live.root.children.find((c) => c.name === name);
  const packets = meshOf('data-packets'), cursors = meshOf('data-cursors');
  const mat = (m) => Array.from(m.instanceMatrix.array.subarray(0, Math.max(1, m.count) * 16));
  const p0 = mat(packets), c0 = cursors.count, np = packets.count;
  layers.update(frame({ dt: 0.1, u: { time: 4 }, cam: camAt(-20 - 30) }));
  const p1 = mat(packets);
  layers.update(frame({ dt: 0.1, u: { time: 4.1 }, events: [{ type: 'beat', beat: 1, bpm: 120 }] }));
  const lit = cursors.count > 0 ? Array.from(cursors.instanceMatrix.array.subarray(0, cursors.count * 16)).filter((v, i) => i % 16 === 0 && v > 0).length : 0;
  for (let i = 0; i < 30; i++) layers.update(frame({ dt: 0.1, u: { time: 4.2 + i * 0.1 } }));
  const dark = Array.from(cursors.instanceMatrix.array.subarray(0, cursors.count * 16)).filter((v, i) => i % 16 === 0 && v > 0).length;
  layers.update(frame({ dt: 0.1, u: { time: 8 }, budget: { grit: true, bloom2: true, q: 1, wfx: false }, wfx: false }));
  out.lives = {
    packets: np, cursors: c0, moved: p0.some((v, i) => Math.abs(v - p1[i]) > 1e-3), finite: p1.every(Number.isFinite),
    lit, dark, hiddenWithoutWfx: packets.count === 0,
  };
  // the world in play: the colour hook is the pair's, the kit's wiring is set, the first pair is the visit's start
  await shot('');
  const w = layers.ctx.world;
  out.wired = { hasWire: typeof (w.fillWire && w.fillWire.colour) === 'function', pair: kit.surface.a + ':' + kit.surface.b };
  // the schedule: flown past several boundaries the pair's hook swaps and the picture keeps drawing
  const run = await shot('');
  const pairs = [`${kit.surface.a}:${kit.surface.b}`];
  let swaps = 0, last = layers.ctx.world.colour, edgeAhead = kit.surface.edge - Math.abs(camAt(-20).z);
  const afterFirst = [];
  for (let i = 1; i <= 90; i++) {
    layers.update(frame({ cam: camAt(-20 - i * 24), dt: 0.1 }));
    if (layers.ctx.world.colour !== last) { swaps++; last = layers.ctx.world.colour; pairs.push(`${kit.surface.a}:${kit.surface.b}`); }
    if (i % 15 === 0) {
      layers.draw(); afterFirst.push(grab()[1]); await tick();
      for (let w2 = 0; w2 < 800 && kit.warmDone; w2++) await new Promise((r) => setTimeout(r, 25));
    }
  }
  out.run = { swaps, pairs, edgeAhead, differs: diff(run[1], afterFirst[afterFirst.length - 1]), distinct: new Set(pairs).size };
  // a jump out: the grid, then the ground, hold nothing of the data world's fill
  await shot('data:rain,piece:terminalroom');
  const root = kit.live.root;
  const inScene = () => layers.ctx.scene.children.includes(root);
  const dataRec = kit.live;
  const into = { live: !!kit.live, inScene: inScene() };
  await shot('', { kind: 'grid' });
  const toGrid = { live: kit.live !== dataRec, inScene: inScene() };
  await shot('data:rain', { kind: 'data' });
  await shot('', { kind: 'ground' });
  const toGround = { live: kit.live !== dataRec, inScene: layers.ctx.scene.children.some((c) => c.name === 'fill') };
  out.jump = { into, toGrid, toGround };
  if (withShots) out.shots.ground = ground[0].toDataURL('image/png');
  out.csp = window.__vg.csp;
  return out;
})"""

# the take: `mode` is how the fill was prepared: 'prepared' (with its fill) or 'cold' (a prepare made with `fill:off`, so the take builds the fill)
AHEAD = """(async (mode) => {""" + SETUP + """
  await shot('', { kind: 'data' });
  // another world is on show; the data world is prepared (its fill beside it, or none), then taken
  layers.update(frame()); layers.build(7, 'grid'); layers.update(frame());
  word(mode === 'prepared' ? 'data:hexdump,piece:servertower' : 'data:hexdump,fill:off'); // the land's hook is the same pair in both modes: only the fill differs
  const fillKit = layers.ctx.fill;
  const real = fillKit.prepare;
  let record = null;
  fillKit.prepare = (...a) => { record = real(...a); return record; };
  layers.prepare('data', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'data') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  const nodes = gpu.renderer._nodes;
  let made = 0;
  const was = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
  word(mode === 'bare' ? 'data:hexdump,fill:off' : 'data:hexdump,piece:servertower');
  layers.update(frame({ dt: 0 }));
  const t0 = performance.now();
  layers.build(11, 'data');
  layers.update(frame()); // one update, then the draw: a prepared world is freed after LINGER_FRAMES (3) updates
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
    check(f'[{cell}] fill:off builds no piece mesh ({got["offMeshes"]})', got['offMeshes'] == -1, got)
    for n, r in got['surfaces'].items():
        check(f'[{cell}] the_surfaces_differ: data:{n} differs from the ground by {r["ground"]:.1f}, twice by {r["twice"]:.4f}',
              r['ground'] > 3 and r['twice'] < 0.01, r)
    check(f'[{cell}] the_surfaces_differ: the least gap between two surfaces is {got["surfaceMin"]:.2f} ({got["surfacePair"]})',
          got['surfaceMin'] > 0.3, got)
    for n, r in got['pieces'].items():
        check(f'[{cell}] a_forced_piece_shows: piece:{n} makes one instanced mesh ({r["meshes"]}) holding {r["count"]} and the world\'s '
              f'{r["lives"]} lives; the piece alone changes the picture by {r["d"]:.2f}, twice by {r["twice"]:.4f}',
              r['meshes'] == 1 and r['count'] >= 1 and r['lives'] == 2 and r['d'] > 0.3 and r['twice'] < 0.01, r)
    check(f'[{cell}] a_forced_piece_shows: the least gap between two pieces is {got["pieceMin"]:.2f} ({got["piecePair"]})',
          got['pieceMin'] > 0.3, got)
    lv = got['lives']
    check(f'[{cell}] the_lives_move: {lv["packets"]} packets and {lv["cursors"]} cursors, the packets moved with the camera, a beat '
          f'lit {lv["lit"]} cursors and {lv["dark"]} are lit once it has fallen, none drawn without wfx',
          lv['packets'] > 5 and lv['cursors'] == 12 and lv['moved'] and lv['finite'] and lv['lit'] >= 3 and lv['dark'] <= 0
          and lv['hiddenWithoutWfx'], lv)
    check(f'[{cell}] the data world is wired for the schedule (pair {got["wired"]["pair"]})', got['wired']['hasWire'], got['wired'])
    rn = got['run']
    check(f'[{cell}] a_scheduled_run_changes_surface: flown over about 2000 units the pair changed {rn["swaps"]} times ({rn["distinct"]} pairs), the first run ends {rn["edgeAhead"]:.0f} units on, the picture differs by {rn["differs"]:.1f}',
          rn['swaps'] >= 3 and rn['distinct'] >= 3 and rn['differs'] > 3, rn)
    jp = got['jump']
    check(f'[{cell}] a_jump_into_and_out_of_the_world: the fill is live in the data world, gone and out of the scene in the grid and on the ground',
          jp['into']['live'] and jp['into']['inScene'] and jp['toGrid']['live'] and not jp['toGrid']['inScene'] and jp['toGround']['live']
          and not jp['toGround']['inScene'], jp)
    if SHOTS and got.get('shots'):
        for name, png in got['shots'].items():
            save(f'filldata-{engine}-{cell}-{name}', png)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        ms = {'bare': [], 'cold': [], 'prepared': []}
        made = {'bare': [], 'cold': [], 'prepared': []}
        for mode in (() if os.environ.get('VG_FILL_BASEONLY') else ('bare', 'cold', 'prepared', 'bare', 'cold', 'prepared')):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, AHEAD + f"('{mode}')", 'ahead' + mode)
            ms[mode].append(r['ms'])
            made[mode].append(r['made'])
            if mode == 'bare':
                check(f'[{cell}] the_next_world_is_built_ahead: the bare take (prepare and take under fill:off) has no fill ({r["meshes"]})', r['meshes'] == -1 and not r['adopted'], r)
                found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
                continue
            check(f'[{cell}] the_next_world_is_built_ahead: the {mode} take shows the piece ({r["meshes"]} mesh)', r['meshes'] == 1, r)
            if mode == 'prepared':
                check(f'[{cell}] the_next_world_is_built_ahead: the prepared fill is the live one (adopted, nothing built at the take)',
                      r['prepared'] and r['adopted'], r)
            else:
                check(f'[{cell}] the_next_world_is_built_ahead: a prepare with no fill is not adopted', not r['adopted'], r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        print(f'info [{cell}] first draw of the data world after the take, ms: bare {[round(x) for x in ms["bare"]]}, cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}; node builds at the take: cold {made["cold"]}, prepared {made["prepared"]}')
        if not os.environ.get('VG_FILL_BASEONLY'):
            check(f'[{cell}] the_next_world_is_built_ahead: the fill made ahead adds no node build at the take over bare and a cold fill adds some (prepared {made["prepared"]}, bare {made["bare"]}, cold {made["cold"]}; the first draws in ms are info above, not a bound: under load two runs of equal cost differ by seconds)',
              max(made['prepared']) <= min(made['bare']) and max(made['prepared']) < min(made['cold']), [ms, made])
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        if not os.environ.get('VG_FILL_ONLYAHEAD'):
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
print(f'voidgarden_fill_data.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
