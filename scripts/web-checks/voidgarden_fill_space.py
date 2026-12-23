# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The space world's fill in a browser (worlds/fill/space.js on the fill kit): four nebula moods, four set pieces, two lives. A
cell is one engine at one tier (as voidgarden_fill.py); every cell is the software renderer. The pixel cases are a 640 x 400
readback (mean absolute difference of two of them).
  the_moods_differ                each `space:<mood>` forced differs from the others (all six pairs) and from rest in all but the
                                  one rest starts on; the same word twice draws the same pixels; the word forces the dome's weights
  the_schedule_changes_the_mood   flown several boundaries the dome's weights follow the schedule's pair and the picture changes
  the_pieces_differ               each `piece:<name>` forced differs from rest and from the other three, builds one piece draw
                                  and the two life draws, and twice is the same picture
  the_lives_show_on_a_drop        a drop's entry makes comets and (with the world's effects) hyperspace lines: the picture
                                  differs from the same frame with no event; Motion Still and no effects show neither
  the_fill_is_made_ahead          space prepared with its fill is taken with the prepared fill adopted, 0 node builds under the fill
                                  root and no more builds than a take with no fill at all (a page of its own each; one update, then
                                  the draw), first draw ms printed
  a_jump_in_and_out_draws         ground -> space -> tunnel -> ground: each draws, the fill follows the world
With WEB_CHECK_SHOTS=<dir>, a still per forced word is written there as fill-space-<engine>-<cell>-<name>.png.
Usage: python3 voidgarden_fill_space.py chromium|firefox [webgl2,webgpu]"""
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
  // one picture of space of `seed` with the debug word `w` in the address; `after` runs on the built world before the picture
  const shot = async (w, { seed = 7, steps = 3, after = null, world = 'space', fr = {} } = {}) => {
    word(w);
    layers.update(frame({ dt: 0, ...fr }));
    layers.build(seed, world);
    for (let i = 0; i < steps; i++) layers.update(frame(fr));
    layers.update(frame({ dt: 0, ...fr }));
    if (after) await after();
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  const MOODS = ['veil', 'ember', 'glacier', 'viridian'];
  const PIECES = ['planet', 'belt', 'station', 'ringplane'];
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
"""

CASES = """(async (withShots) => {""" + SETUP + """
  const out = { tier: gpu.tier, shots: {}, moods: {}, pieces: {}, lives: {} };
  await shot('');
  const rest = await shot('');
  out.restWeights = Array.from(layers.ctx.fill.live.module.mood());
  out.restPair = (() => { const k = layers.ctx.fill; return k.live ? [k.surface.a, k.surface.b] : null; })();
  out.restMeshes = layers.ctx.fill.live ? layers.ctx.fill.live.root.children.map((c) => c.name) : [];
  // the moods
  const moods = {};
  for (const m of MOODS) {
    moods[m] = await shot('space:' + m);
    out.moods[m] = { weights: Array.from(layers.ctx.fill.live.module.mood()), restDiff: diff(rest[1], moods[m][1]) };
  }
  out.pairs = {};
  for (let i = 0; i < MOODS.length; i++) for (let j = i + 1; j < MOODS.length; j++) out.pairs[MOODS[i] + '/' + MOODS[j]] = diff(moods[MOODS[i]][1], moods[MOODS[j]][1]);
  const again = await shot('space:ember');
  out.moodTwice = diff(moods.ember[1], again[1]);
  const off = await shot('fill:off');
  out.fillOffLive = layers.ctx.fill.live === null;
  const veilBare = await shot('space:veil', { after: async () => { layers.ctx.fill.live.root.visible = false; } });
  out.fillOffVsVeil = diff(off[1], veilBare[1]);
  // the schedule: flown several boundaries the weights follow the pair and the picture changes
  await shot('');
  const kit = layers.ctx.fill;
  const seen = new Set();
  let first = null, last = null;
  for (let i = 1; i <= 120; i++) {
    layers.update(frame({ cam: { ...cam, z: cam.z - i * 40, lookZ: cam.lookZ - i * 40 }, dt: 0.5 }));
    const w = Array.from(layers.ctx.fill.live.module.mood());
    w.forEach((x, k) => { if (x > 0.99) seen.add(k); });
    if (i === 1) { layers.draw(); first = grab()[1]; await tick(); }
    if (i % 20 === 0) { layers.draw(); last = grab()[1]; await tick(); }
  }
  out.schedule = { seen: [...seen], differs: diff(first, last), sum: Array.from(layers.ctx.fill.live.module.mood()).reduce((a, b) => a + b, 0) };
  // the pieces
  const pieces = {};
  for (const p of PIECES) {
    pieces[p] = await shot('piece:' + p, { seed: 7, steps: 3 });
    const fill = layers.ctx.fill.live;
    const bare = await shot('piece:' + p, { seed: 7, steps: 3, after: async () => { layers.ctx.fill.live.meshes[0].visible = false; } });
    out.pieces[p] = {
      shows: diff(bare[1], pieces[p][1]),
      restDiff: diff(rest[1], pieces[p][1]), meshes: fill.meshes.length, count: fill.meshes.reduce((a, m) => a + m.count, 0),
      children: fill.root.children.map((c) => c.name),
    };
  }
  // a fly-through strip: the camera on a belt's centre, a few frames as it passes
  out.strip = [];
  if (withShots) {
    word('piece:belt');
    layers.update(frame({ dt: 0 })); layers.build(7, 'space');
    for (let i = 0; i < 3; i++) layers.update(frame());
    const kb = layers.ctx.fill.live;
    const bm = kb.meshes[kb.names.indexOf('belt')];
    const mx = bm.instanceMatrix.array;
    if (bm.count > 0) {
      const bx = mx[12], by = mx[13], bz = mx[14];
      for (const dz of [90, 45, 20, 0, -20, -45]) {
        const c2 = { ...cam, x: bx + 2, y: by + 1, z: bz + dz, lookX: bx + 2, lookY: by + 1, lookZ: bz + dz - 34 };
        layers.update(frame({ cam: c2, dt: 0.05 }));
        layers.draw(); layers.draw();
        out.strip.push([dz, grab()[0].toDataURL('image/png')]); await tick();
      }
      // the same flight with the camera 8 units off the belt's axis (through the band the parting moves), parted and raw
      // (the raw frames have the belt's material without its vertex stage)
      out.offcentre = { parted: [], raw: [] };
      const material = bm.material;
      const parting = material.positionNode;
      for (const mode of ['parted', 'raw']) {
        material.positionNode = mode === 'parted' ? parting : null;
        material.needsUpdate = true;
        for (const dz of [90, 45, 20, 0, -20, -45]) {
          const c3 = { ...cam, x: bx + 8, y: by + 1, z: bz + dz, lookX: bx + 8, lookY: by + 1, lookZ: bz + dz - 34 };
          layers.update(frame({ cam: c3, dt: 0.05 }));
          layers.draw(); layers.draw();
          out.offcentre[mode].push([dz, grab()[0].toDataURL('image/png')]); await tick();
        }
      }
      material.positionNode = parting;
      material.needsUpdate = true;
    }
  }
  out.piecePairs = {};
  for (let i = 0; i < PIECES.length; i++) for (let j = i + 1; j < PIECES.length; j++) out.piecePairs[PIECES[i] + '/' + PIECES[j]] = diff(pieces[PIECES[i]][1], pieces[PIECES[j]][1]);
  const pAgain = await shot('piece:station');
  out.pieceTwice = diff(pieces.station[1], pAgain[1]);
  const none = await shot('piece:nope');
  out.unknown = diff(rest[1], none[1]);
  // the lives, on a drop's entry: only the lives are handed the event (the other layers answer a drop with a flash of their own)
  const DROP = { type: 'section', section: 'drop', flash: true };
  const lifeShot = async (ev, { dt = 0.1, wfx = true, level = 1 } = {}) => {
    VJ.level = level;
    const r = await shot('space:veil', { fr: { wfx }, after: async () => {
      const k = layers.ctx.fill.live;
      for (let i = 0; i < 4; i++) for (const l of k.lives) l.update(layers.ctx, frame({ events: i === 0 ? ev : [], dt, wfx }), k.kit);
    } });
    const k = layers.ctx.fill.live;
    const comets = k.root.children.find((c) => c.name === 'comets');
    let shown = 0;
    for (let i = 0; i < 6; i++) { const m = comets.instanceMatrix.array; if (m[i * 16] || m[i * 16 + 1] || m[i * 16 + 2]) shown++; }
    VJ.level = 1;
    return { img: r, hyper: k.root.children.find((c) => c.name === 'hyperspace').count > 0, shown };
  };
  const quiet = await lifeShot([]);
  const lined = await lifeShot([DROP]);
  out.lives.hyper = lined.hyper;
  out.lives.quietHyper = quiet.hyper;
  out.lives.hyperDiff = diff(quiet.img[1], lined.img[1]);
  const cq = await lifeShot([], { dt: 0.5, wfx: false });
  const cd = await lifeShot([DROP], { dt: 0.5, wfx: false });
  out.lives.comets = { quiet: cq.shown, drop: cd.shown, diff: diff(cq.img[1], cd.img[1]), hyper: cd.hyper };
  const sq = await lifeShot([], { level: 0 });
  const sd = await lifeShot([DROP], { level: 0 });
  out.lives.still = { diff: diff(sq.img[1], sd.img[1]), hyper: sd.hyper, shown: sd.shown };
  // the same still twice
  const a1 = await shot('piece:planet');
  const a2 = await shot('piece:planet');
  out.twice = diff(a1[1], a2[1]);
  if (withShots) {
    out.shots = { rest: rest[0].toDataURL('image/png'), hyperspace: lined.img[0].toDataURL('image/png'), comets: cd.img[0].toDataURL('image/png') };
    for (const m of MOODS) out.shots['mood-' + m] = moods[m][0].toDataURL('image/png');
    for (const p of PIECES) out.shots['piece-' + p] = pieces[p][0].toDataURL('image/png');
    out.strip.forEach(([dz, png], i) => { out.shots['belt-fly-' + i + '-dz' + dz] = png; });
    for (const mode of ['parted', 'raw']) ((out.offcentre || {})[mode] || []).forEach(([dz, png], i) => { out.shots['belt-fly-offcentre-' + mode + '-' + i + '-dz' + dz] = png; });
  }
  out.csp = window.__vg.csp;
  return out;
})"""

# the take: `mode` is how the fill was prepared: 'prepared' (with its fill) or 'cold' (a prepare made with `fill:off`, so the take builds the fill)
AHEAD = """(async (mode) => {""" + SETUP + """
  await shot('');
  // another world is on show; space is prepared (its fill beside it, or none), then taken
  layers.update(frame()); layers.build(7, 'grid'); layers.update(frame());
  word(mode === 'prepared' ? 'piece:planet' : 'fill:off');
  const fillKit = layers.ctx.fill;
  const real = fillKit.prepare;
  let record = null;
  fillKit.prepare = (...a) => { record = real(...a); return record; };
  layers.prepare('space', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'space') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  const nodes = gpu.renderer._nodes;
  let made = 0;
  const was = nodes._createNodeBuilderState.bind(nodes);
  let fillMade = 0;
  nodes._createNodeBuilderState = (...a) => {
    made++;
    const root = fillKit.live ? fillKit.live.root : null;
    for (let o = a[0] && a[0].object; root && o; o = o.parent) if (o === root) { fillMade++; break; }
    return was(...a);
  };
  word(mode === 'bare' ? 'fill:off' : 'piece:planet');
  layers.update(frame({ dt: 0 }));
  const t0 = performance.now();
  layers.build(11, 'space');
  layers.update(frame());
  const t1 = performance.now();
  layers.draw();
  const t2 = performance.now();
  layers.draw();
  const live = fillKit.live;
  return {
    ms: t2 - t1, buildMs: t1 - t0, made, fillMade, prepared: record !== null && record.root !== undefined && record.rec.shown === true,
    adopted: !!(record && live && live.root === record.root), meshes: live ? live.meshes.length : -1, csp: window.__vg.csp,
  };
})"""

# a jump into and out of space: ground -> space -> tunnel -> ground, a picture each
JUMP = """(async () => {""" + SETUP + """
  const out = { steps: [] };
  const step = async (name, seed, world, w) => {
    word(w);
    layers.update(frame({ dt: 0 }));
    layers.build(seed, world);
    for (let i = 0; i < 3; i++) layers.update(frame());
    layers.draw(); layers.draw();
    const g = grab(); await tick();
    let lit = 0;
    for (let i = 0; i < g[1].length; i += 4) if (g[1][i] + g[1][i + 1] + g[1][i + 2] > 30) lit++;
    const k = layers.ctx.fill.live;
    out.steps.push({ name, lit, fill: k ? k.world : null, children: layers.ctx.scene.children.length });
  };
  await step('ground', 5, 'ground', '');
  await step('space', 5, 'space', '');
  await step('tunnel', 5, 'tunnel', '');
  await step('ground-again', 5, 'ground', '');
  await step('space-again', 6, 'space', 'space:glacier');
  await step('ground-last', 6, 'ground', '');
  out.csp = window.__vg.csp;
  return out;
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
    check(f'[{cell}] rest builds the four piece draws and the two life draws ({got["restMeshes"]})',
          len(got['restMeshes']) == 6 and 'comets' in got['restMeshes'] and 'hyperspace' in got['restMeshes'], got['restMeshes'])
    moods = got['moods']
    names = list(moods)
    check(f'[{cell}] the_moods_differ: a word forces the dome\'s weights to its own mood',
          all(moods[m]['weights'] == [1.0 if k == i else 0.0 for k in range(4)] for i, m in enumerate(names)), moods)
    pairs = got['pairs']
    check(f'[{cell}] the_moods_differ: all six pairs differ (least {min(pairs.values()):.1f} of 255: {", ".join(f"{k} {v:.1f}" for k, v in pairs.items())})',
          min(pairs.values()) > 3, pairs)
    same = [m for m in names if moods[m]['restDiff'] < 0.05]
    check(f'[{cell}] the_moods_differ: rest equals the mood the visit starts on ({got["restWeights"]}) and differs from the other three by {", ".join(f"{m} {moods[m]["restDiff"]:.1f}" for m in names)}',
          len(same) == 1 and got['restWeights'][names.index(same[0])] == 1.0 and all(moods[m]['restDiff'] > 3 for m in names if m != same[0]), [same, moods])
    check(f'[{cell}] the_moods_differ: the same word twice differs by {got["moodTwice"]:.4f}', got['moodTwice'] < 0.01, got)
    check(f'[{cell}] the_moods_differ: fill:off builds no fill ({got["fillOffLive"]}) and draws the veil (differs by {got["fillOffVsVeil"]:.4f})',
          got['fillOffLive'] and got['fillOffVsVeil'] < 0.01, got)
    sc = got['schedule']
    check(f'[{cell}] the_schedule_changes_the_mood: flown 4800 units the dome sat on {len(sc["seen"])} moods, weights sum {sc["sum"]:.4f}, the picture differs by {sc["differs"]:.1f}',
          len(sc['seen']) >= 2 and abs(sc['sum'] - 1) < 1e-3 and sc['differs'] > 3, sc)
    pcs = got['pieces']
    for name, p in pcs.items():
        check(f'[{cell}] the_pieces_differ: piece:{name} makes one piece draw ({p["meshes"]}) holding {p["count"]} and the two life draws ({p["children"]}), the piece changes the picture by {p["shows"]:.2f}, differs from rest by {p["restDiff"]:.2f}',
              p['meshes'] == 1 and p['count'] >= 1 and len(p['children']) == 3 and p['restDiff'] > 0.2 and p['shows'] > 0.3, p)
    pp = got['piecePairs']
    check(f'[{cell}] the_pieces_differ: all six pairs differ (least {min(pp.values()):.2f}: {", ".join(f"{k} {v:.2f}" for k, v in pp.items())})',
          min(pp.values()) > 0.1, pp)
    check(f'[{cell}] the_pieces_differ: the same piece twice differs by {got["pieceTwice"]:.4f}, twice with the planet by {got["twice"]:.4f}; piece:nope forces nothing ({got["unknown"]:.4f})',
          got['pieceTwice'] < 0.01 and got['twice'] < 0.01 and got['unknown'] < 0.01, got)
    lv = got['lives']
    check(f'[{cell}] the_lives_show_on_a_drop: a drop\'s entry stretches the stars into lines (visible {lv["hyper"]}, none before: {lv["quietHyper"]}), the picture differs by {lv["hyperDiff"]:.2f}',
          lv['hyper'] is True and lv['quietHyper'] is False and lv['hyperDiff'] > 0.3, lv)
    cm = lv['comets']
    check(f'[{cell}] the_lives_show_on_a_drop: with no effects a drop launches comets ({cm["quiet"]} shown before, {cm["drop"]} after), no lines ({cm["hyper"]}), the picture differs by {cm["diff"]:.3f}',
          cm['quiet'] == 1 and cm['drop'] == 3 and cm['hyper'] is False and cm['diff'] > 0.02, lv)
    st = lv['still']
    check(f'[{cell}] the_lives_show_on_a_drop: Motion Still shows neither (lines {st["hyper"]}, {st["shown"]} comet, differs by {st["diff"]:.4f})',
          st['hyper'] is False and st['shown'] == 1 and st['diff'] < 0.01, lv)
    if SHOTS and got.get('shots'):
        for name, png in got['shots'].items():
            save(f'fill-space-{engine}-{cell}-{name}', png)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        ms = {'cold': [], 'prepared': [], 'bare': []}
        made = {'cold': [], 'prepared': [], 'bare': []}
        fill_made = {'cold': [], 'prepared': [], 'bare': []}
        for mode in ('bare', 'cold', 'prepared', 'prepared', 'cold', 'bare'):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, AHEAD + f"('{mode}')", 'ahead' + mode)
            ms[mode].append(r['ms'])
            made[mode].append(r['made'])
            fill_made[mode].append(r['fillMade'])
            if mode != 'bare':
                check(f'[{cell}] the_fill_is_made_ahead: the {mode} take shows the piece ({r["meshes"]} mesh)', r['meshes'] == 1, r)
            if mode == 'prepared':
                check(f'[{cell}] the_fill_is_made_ahead: the prepared fill is the live one (adopted, nothing built at the take)',
                      r['prepared'] and r['adopted'], r)
            else:
                check(f'[{cell}] the_fill_is_made_ahead: a prepare with no fill is not adopted ({mode})', not r['adopted'], r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        print(f'info [{cell}] first draw of space after the take, ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}, bare {[round(x) for x in ms["bare"]]}; node builds at the take: cold {made["cold"]}, prepared {made["prepared"]}, bare {made["bare"]}; under the fill root: cold {fill_made["cold"]}, prepared {fill_made["prepared"]}')
        check(f'[{cell}] the_fill_is_made_ahead: a take of a prepared fill builds 0 nodes under the fill root (prepared {fill_made["prepared"]}, cold {fill_made["cold"]})',
              max(fill_made['prepared']) == 0 and min(fill_made['cold']) > 0, fill_made)
        check(f'[{cell}] the_fill_is_made_ahead: a prepared take adds no node builds over a take with no fill at all (prepared {made["prepared"]}, bare {made["bare"]})',
              max(made['prepared']) <= min(made['bare']), made)
        check(f'[{cell}] the_fill_is_made_ahead: a first draw no slower than cold within 30 % and 40 ms of noise (best {min(ms["prepared"]):.0f} against {min(ms["cold"]):.0f} ms)',
              min(ms['prepared']) <= min(ms['cold']) * 1.3 + 40, ms)
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        cases(b, cell)
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        jr = poll_cases(b, JUMP + '()', 'jump')
        for st in jr['steps']:
            check(f'[{cell}] a_jump_in_and_out_draws: {st["name"]} draws ({st["lit"]} lit pixels), its fill is {st["fill"]}', st['lit'] > 2000, st)
        fills = [st['fill'] for st in jr['steps']]
        check(f'[{cell}] a_jump_in_and_out_draws: the fill follows the world {fills}', fills == [None, 'space', 'tunnel', None, 'space', None], fills)
        check(f'[{cell}] a_jump_in_and_out_draws: leaving leaves no body behind (scene children {[st["children"] for st in jr["steps"]]})',
              jr['steps'][0]['children'] == jr['steps'][3]['children'] == jr['steps'][5]['children'], jr)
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
print(f'voidgarden_fill_space.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
