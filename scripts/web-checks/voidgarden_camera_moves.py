# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's camera moves in a browser (0.44.0 task 5.6): the whip's smear and the race's streaks are a pass of their
own (layers/whipblur.js) drawn over the post chain's picture from the scene a frame back. A cell is one engine at one tier (as
voidgarden_lens.py); every cell is the software renderer. The pixel cases are mean absolute differences of two 640 x 400
readbacks (0 to 255).
  whip_blur_differs_from_rest        a live whip (the rig's `u.whip`) over the ground differs from the same frame at rest
  race_streaks_differ_from_rest      a race's charge (`u.race`) differs from rest
  the_blur_pass_exists_only_while_near   none before a move is near, one once armed, let go after a quiet spell, none with no V or at Still
  the_blur_pass_is_warmed            made on the arming frame, drawn once at no strength once compiled; the draw at strength builds no node
  the_blur_builds_nothing_on_a_frame   on pages of their own: neither the frame that arms the pass nor the first that shows it builds a node
                                     (it is compiled in the background)
  a_still_is_deterministic           a still of a seed with the VJ at rest and with a whip running draws the same pixels twice
With WEB_CHECK_SHOTS=<dir>, a still per move is written there as camera-<engine>-<cell>-<name>.png.
Usage: python3 voidgarden_camera_moves.py chromium|firefox [webgl2,webgpu]"""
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


CASES = """(async (withShots, mode) => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createGpu } = await import(base + 'gpu.js');
  const { createLayers } = await import(base + 'layers.js');
  const { createV } = await import(base + 'vj/state.js');
  const { createRig } = await import(base + 'motion.js');
  const { createTimewarp } = await import(base + 'vj/timewarp.js');
  // the move pages draw at the strip's size (320 x 200): the pairs are the same pixels' differences at a quarter of the software cost
  const small = !!mode && String(mode).startsWith('move:');
  const W = small ? 320 : 640, H = small ? 200 : 400;
  const t00 = performance.now();
  const out = { stats: {}, still: {} };
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  // the move pages pin the look lenses off: a lens holds a frame the same in both runs and hides the move under it
  if (small) layers.list.find((l) => l.name === 'post').setEffectsOff(['lens']);
  out.tier = gpu.tier;
  const blur = layers.list.find((l) => l.name === 'whipblur');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1, whip: 0, race: 0 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = () => ({ groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 0 });
  const VJ = createV(); VJ.level = 1; VJ.part = 'groove';
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director: director(), section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const nodes = gpu.renderer._nodes;
  let built = 0; let who = [];
  const was = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (...a) => { built++; who.push(String(a[0]?.object?.name || a[0]?.object?.constructor?.name || '?') + ':' + String(a[0]?.material?.name || a[0]?.material?.type || '?')); return was(...a); };
  const step = (o) => { layers.update(frame(o)); layers.draw(); };
  const fresh = async () => {
    layers.update(frame({ dt: 0.05 }));
    await gpu.compile(layers.ctx.scene, layers.ctx.camera);
    for (let i = 0; i < 3; i++) { step({ dt: 0.05 }); await new Promise((r) => setTimeout(r, 120)); }
  };
  await fresh();
  // the pass is made at a half bar after the VJ has run a while; the first draw of a fresh pass (cold) against the first shown draw of
  // a pass made ahead (warmed); each on a page of its own
  const live = async () => { for (let i = 0; i < 5; i++) { step({ dt: 0.5 }); await new Promise((r) => setTimeout(r, 60)); } };
  const half = { dt: 0.5, events: [{ type: 'beat', beat: 6 }] };
  // a pause between two waiting frames that also lets the draws asked for run: a WebGPU queue that only grows keeps a compile behind it for minutes
  const drained = async () => { await new Promise((r) => setTimeout(r, 50)); await gpu.renderer.backend.device?.queue.onSubmittedWorkDone(); };
  // frames of no time until the pass is compiled and drawn at no strength
  const settled = async () => { for (let i = 0; i < 1200 && blur.built && blur.state.warmed === 0; i++) { await drained(); step({ dt: 0 }); } };
  const only = mode && mode.startsWith('move:') ? mode.slice(5) : null;
  if (mode && !only) {
    await live();
    if (mode === 'warmed') {
      step(half);
      await settled();
      // the chain's own passes may compile on the first frame after the arm (WebGPU, lazily): a plain frame takes those, then the whip's
      step({ dt: 0.05 });
      await new Promise((r) => setTimeout(r, 200));
      built = 0; who = [];
      const t0 = performance.now();
      step({ dt: 0.05, u: { whip: 1 } });
      return { ms: performance.now() - t0, built, who, amount: blur.state.amount, made: blur.state.made };
    }
    built = 0;
    const t0 = performance.now();
    step(half);
    return { ms: performance.now() - t0, built, amount: blur.state.amount, made: blur.state.made };
  }
  if (!only) {
    // before: no pass; a whip with no pass shows no blur and makes none
    out.before = blur.built;
    step({ dt: 0.05, u: { whip: 1 } });
    out.early = { built: blur.built, amount: blur.state.amount };
    const rest = await (async () => { for (let i = 0; i < 3; i++) step({ dt: 0.05 }); const g = grab(); await tick(); return g; })();
    // live running, then a half bar: made on that frame and drawn once at no strength
    await live();
    built = 0;
    step(half);
    const armBuilds = built;
    await settled();
    out.arm = { builds: armBuilds, made: blur.state.made, warmed: blur.state.warmed, amount: blur.state.amount, built: blur.built };
    // the draw at strength after the warm builds no node
    built = 0;
    step({ dt: 0.05, u: { whip: 1 } });
    out.whipBuilds = built; out.whipAmount = blur.state.amount;
    // each shot from the same settled state (a build, then the same three steps) with the move's input and without it, as the move pages do
    const shotOf = async (u) => {
      layers.build(7); layers.update(frame({ dt: 0 }));
      await gpu.compile(layers.ctx.scene, layers.ctx.camera);
      await new Promise((r) => setTimeout(r, 150));
      for (let i = 0; i < 3; i++) step({ dt: 0.05, u });
      const g = grab(); await tick(); return g;
    };
    await shotOf({});
    const rest2 = await shotOf({});
    const rest3 = await shotOf({});
    const whip = await shotOf({ whip: 1 });
    const race = await shotOf({ race: 0.9 });
    out.stats = { whip: diff(rest2[1], whip[1]), race: diff(rest2[1], race[1]), rests: diff(rest3[1], rest2[1]), kind: blur.state.kind };
    if (withShots) out.png = { rest: rest2[0].toDataURL('image/png'), whip: whip[0].toDataURL('image/png'), race: race[0].toDataURL('image/png') };
    // kept through a build (a world change or a new track): no second pass, nothing warmed again
    out.during = blur.built;
    layers.build(7, 'grid');
    built = 0;
    step({ dt: 0.05, u: { race: 0.8 } });
    out.kept = { built: blur.built, made: blur.state.made, builds: built, warmedAgain: blur.state.warmed };
    layers.build(7, 'ground');
    // a neutral V makes none (a fresh layer list)
    { const l2 = createLayers(gpu, { seed: 7 }); const b2 = l2.list.find((l) => l.name === 'whipblur');
      const neutral = createV();
      for (let i = 0; i < 8; i++) { l2.update({ ...frame({ dt: 0.5, vj: neutral, events: i === 7 ? [{ type: 'beat', beat: 6 }] : [], u: { whip: 1 } }) }); l2.draw(); }
      out.neutral = b2.built; l2.dispose(); }
  }
  // the moves through the real rig and timewarp: each forced word, mid-move, against the same run with it off
  const DTS = 0.1;
  const simulate = async (spec, on, grabAt) => {
    layers.build(7); layers.update(frame({ dt: 0 }));
    await gpu.compile(layers.ctx.scene, layers.ctx.camera);
    await new Promise((r) => setTimeout(r, 150));
    const rig = createRig({ seed: 7, force: spec.force ?? null });
    const tw = createTimewarp();
    const V = createV(); V.level = 1; V.part = 'groove';
    let beat = 0; const shots = [];
    for (let i = 0; i <= spec.steps; i++) {
      const t = i * DTS;
      const events = i % 5 === 0 ? [{ type: 'beat', beat: beat++, bpm: 120 }] : [];
      if (on && t === spec.peakAt) events.push({ type: 'peak' });
      V.part = spec.part ?? 'groove'; V.tension = on ? (spec.tension ?? 0) : 0;
      V.hit.kind = null; V.moment.kind = null;
      if (on && spec.set) spec.set(V, t);
      const dir = { ...director(), beat: beat, section: 'build' };
      rig.step(DTS, { motion: 'full', aspect: W / H, terrain: layers.ctx.terrain ?? undefined, features: { loud: 0.5, flux: 0.2 }, director: dir, events, vj: V });
      const at = layers.ctx.hero?.at;
      const sub = { hero: { x: at ? at.x : 0, y: at ? at.y : 3, z: at ? at.z : rig.cam.z - 23, hs: Math.max(2, layers.ctx.hero?.hs ?? 2) } };
      const out2 = tw.step(DTS, { cam: rig.cam, u: rig.u, t, V, events, director: dir, terrain: layers.ctx.terrain ?? undefined, subjects: sub });
      layers.update({ t, dt: DTS, cam: out2.cam, u: out2.u, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director: dir, section: 'build', events, vj: V, looping: true });
      layers.draw();
      if (grabAt.includes(i)) { const g = grab(); shots.push(g); await tick(); }
      if (i >= grabAt[grabAt.length - 1]) break; // the run ends at its last grab
    }
    return shots;
  };
  const sheet = (list) => { const c = document.createElement('canvas'); c.width = 320 * list.length; c.height = 200; const x = c.getContext('2d'); list.forEach((g, k) => x.drawImage(g[0], 320 * k, 0, 320, 200)); return c.toDataURL('image/png'); };
  const specs = {
    'hit-crash': { steps: 70, at: [42], strip: [40, 42, 44, 47, 52], set: (V, t) => { if (t >= 4 && t < 4.5) Object.assign(V.hit, { kind: 'crash', age: t - 4, dur: 0.5, k: 1, seed: 4 }); } },
    'hit-roll': { steps: 70, at: [52], strip: [40, 45, 50, 55, 60], set: (V, t) => { if (t >= 4 && t < 8) Object.assign(V.hit, { kind: 'roll', age: t - 4, dur: 4, k: 1, seed: 10 }); } },
    'moment-rise': { steps: 90, at: [58], strip: [40, 48, 58, 70, 86], set: (V, t) => { if (t >= 4 && t < 8) Object.assign(V.moment, { kind: 'rise', age: t - 4, dur: 4, k: 1, seed: 0.3 }); } },
    'cut-whip': { steps: 60, at: [42], strip: [39, 41, 42, 44, 48], force: { cut: 'whip' }, peakAt: 4 },
    'shot-race': { steps: 70, at: [60], strip: [20, 35, 50, 60, 68], force: { shot: 'race' }, part: 'build', tension: 1 },
  };
  out.moves = {};
  // each move on a page of its own (a move leaves state in the layers that the next one would start from)
  for (const [name, spec] of Object.entries(specs).filter(([n]) => n === only)) {
    // the first run of a page, to the move's last frame: pipelines and worlds finish compiling in it, and every run
    // after it starts from the same state
    await simulate(spec, false, [Math.max(...spec.at, ...spec.strip)]);
    await settled();
    const frames = [...new Set([...spec.at, ...spec.strip])];
    const idx = [...new Set([...frames, 30])].sort((x, y) => x - y);
    const a = await simulate(spec, false, idx);
    const a2 = await simulate(spec, false, idx);
    const b = await simulate(spec, true, idx);
    // a frame can be held whole by a look lens (the same in both runs): the move's number is the best of the strip's frames
    const at = (list, f) => list[idx.indexOf(f)][1];
    const dMax = (x, y) => Math.max(...frames.map((f) => diff(at(x, f), at(y, f))));
    out.moves[name] = {
      early: !!spec.tension, d: dMax(a2, b), noise: dMax(a, a2), pre: diff(at(a2, 30), at(b, 30)),
    };
    if (withShots) out.moves[name].png = sheet(spec.strip.map((i) => b[idx.indexOf(i)]));
  }
  // a still of a seed is the same twice, with the VJ at rest and with a whip running (a still carries no V)
  if (!only) for (const [name, vj, u] of [['rest', undefined, {}], ['whipping', undefined, { whip: 1, race: 0.9, arm: 1 }]]) {
    const f = (o = {}) => frame({ ...o, vj, u: { ...u } });
    const shot = async () => { layers.update(f({ dt: 0 })); layers.build(5); for (let i = 0; i < 3; i++) layers.update(f({ dt: 0 })); layers.draw(); layers.draw(); const g = grab(); await tick(); return g; };
    const a = await shot(); await shot(); const b = await shot();
    out.still[name] = diff(a[1], b[1]);
  }
  out.ms = performance.now() - t00;
  out.csp = window.__vg.csp;
  out.logs = window.__vg.logs;
  return out;
})"""


def make(cell):
    if engine == 'chromium':
        b = common.Chromium(size=(1280, 800), args=CHROMIUM_WEBGPU if cell == 'webgpu' else [])
    else:
        b = common.Firefox(size=(1280, 800), extra_prefs=FIREFOX_WEBGPU if cell == 'webgpu' else [])
    b.preload(HOOK)
    return b


def poll_cases(b, js, tag, limit=2400.0):
    b.page(f"(() => {{ window.__{tag}Done = null; window.__{tag}Err = null; ({js}).then((r) => {{ window.__{tag}Done = r; }}, "
           f"(e) => {{ window.__{tag}Err = String((e && e.stack) || e); }}); return 1; }})()")
    end = time.time() + limit
    while time.time() < end:
        # a long synchronous stretch of frames keeps the page from answering for a while on a busy
        # machine (the call times out at 60 s): ask again until the limit
        try:
            err = b.page(f'window.__{tag}Err')
            if err:
                raise RuntimeError(err)
            got = b.page(f'window.__{tag}Done')
        except TimeoutError:
            continue
        if got:
            return got
        time.sleep(1.0)
    raise RuntimeError(f'the cases did not finish in {limit:.0f} s')


def save(name, data_url):
    os.makedirs(SHOTS, exist_ok=True)
    with open(f'{SHOTS}/{name}.png', 'wb') as f:
        f.write(base64.b64decode(data_url.split(',')[1]))
    print('still', f'{SHOTS}/{name}.png')


MOVES = os.environ.get('CAM_MOVES', 'hit-crash,hit-roll,moment-rise,cut-whip,shot-race').split(',')
DURL = None


def cases(b, cell):
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'cam')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    s = got['stats']
    print(f'info [{cell}] whip diff {s["whip"]:.2f}, race diff {s["race"]:.2f}, rest against rest {s["rests"]:.3f}')
    check(f'[{cell}] whip_blur_differs_from_rest: the whip differs ({s["whip"]:.2f}) and rest against rest ({s["rests"]:.3f})',
          s['whip'] > 3 and s['rests'] < 0.01, s)
    check(f'[{cell}] race_streaks_differ_from_rest: the race differs ({s["race"]:.2f}) and rest against rest is {s["rests"]:.3f}', s['race'] > 3 and s['rests'] < 0.01, s)
    k = got['kept']
    check(f'[{cell}] the_blur_pass_is_made_once_and_kept: none before {got["before"]}, a whip with no pass shows none ({got["early"]}), one after a half bar {got["during"]}, kept through a build ({k}), none for a neutral V {got["neutral"]}',
          got['before'] is False and got['early']['built'] is False and got['early']['amount'] == 0 and got['during'] is True
          and k['built'] is True and k['made'] == 1 and k['warmedAgain'] == 1 and got['neutral'] is False, got)
    a = got['arm']
    check(f'[{cell}] the_blur_pass_is_warmed: made {a["made"]}, drawn once at no strength ({a["warmed"]}, amount {a["amount"]}), then the draw at strength builds {got["whipBuilds"]} nodes at amount {got["whipAmount"]:.2f}',
          a['made'] == 1 and a['warmed'] == 1 and a['amount'] == 0 and a['builds'] == 0 and got['whipBuilds'] == 0 and got['whipAmount'] > 0.5, got)
    for name, d in got['still'].items():
        check(f'[{cell}] a_still_is_deterministic: with the VJ {name}, twice differs by {d:.4f}', d < 0.01, d)
    # every forced word through the real rig and timewarp, mid-move, differs from the same run with it off by more than the run differs from itself
    moves = {}
    # the moves' pixel pairs are measured on the webgl2 tier only (their numbers match across tiers to 0.01); the blur pass's
    # first-shown-draw build count and the whip and race pairs run on both
    for name in (MOVES if cell == 'webgl2' else []):
        b.goto(f'{DURL}?theme=paper', settle=1.0)
        b.page(BOOT)
        t1 = time.time()
        got1 = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ", 'move:" + name + "')", 'mv')
        moves.update(got1['moves'])
        print(f'info [{cell}] move page {name}: {time.time() - t1:.0f} s wall, {got1["ms"] / 1000:.0f} s in the page')
    for name, m in moves.items():
        print(f'info [{cell}] {name}: diff {m["d"]:.2f} (off against off {m["noise"]:.2f}, before the move {m["pre"]:.2f})')
        check(f'[{cell}] {name}_differs_from_rest: {m["d"]:.2f} against {m["noise"]:.2f} for the run against itself and {m["pre"]:.2f} before the move', m['d'] > 3 and m['d'] > m['noise'] * 3 + 1 and (m['early'] or m['pre'] < 1), m)
        if SHOTS and 'png' in m:
            save(f'camera-{engine}-{cell}-strip-{name}', m['png'])
    if SHOTS and 'png' in got:
        for name, png in got['png'].items():
            save(f'camera-{engine}-{cell}-{name}', png)


def one_cell(cell):
    global DURL
    d = common.Daemon('gungnir2-v2', host='fake')
    DURL = d.url
    b = make(cell)
    try:
        found = []
        ms = {'cold': [], 'warmed': []}
        builds = {'cold': [], 'warmed': []}
        for mode in ('cold', 'warmed', 'cold', 'warmed'):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, CASES + f"(false, '{mode}')", 'ahead' + mode)
            ms[mode].append(r['ms'])
            builds[mode].append(r['built'])
            if mode == 'warmed': print('info nodes built in the warmed first draw:', r.get('who'))
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        print(f'info [{cell}] first draw of the blur pass, ms: cold {[round(x) for x in ms["cold"]]}, warmed {[round(x) for x in ms["warmed"]]}; '
              f'node builds in it: cold {builds["cold"]}, warmed {builds["warmed"]}')
        check(f'[{cell}] the_blur_builds_nothing_on_a_frame: neither the first shown draw of a pass armed ahead nor the draw that arms it builds a node (warmed {builds["warmed"]}, cold {builds["cold"]})',
              max(builds['warmed'] + builds['cold']) == 0, builds)
        print(f'info [{cell}] the first draw armed ahead against cold, best ms: {min(ms["warmed"]):.0f} against {min(ms["cold"]):.0f} (numbers, not a check: the node builds are the proof)')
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
print(f'voidgarden_camera_moves.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
