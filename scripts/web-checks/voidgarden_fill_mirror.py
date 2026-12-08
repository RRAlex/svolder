# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The mirror world's forms in a browser (the fill kit's schedule over horizon, side, four and kaleido, drawn by the mirror's post
hook; `mirror:<form>` forces one). A cell is one engine at one tier (as voidgarden_fill.py); every cell is the software
renderer. The pixel cases are a 640 x 400 readback (mean absolute difference of two of them). Rich (the ripple, the fade and the
tint of the reflection, `wfx`) is shed for the symmetry cases, so a reflected half is the other half's exact mirror image.
  each_form_differs_from_the_others   horizon, side, four and kaleido forced one after another: every pair of the six differs
  a_form_is_the_symmetry_it_is_named_for   side: the left half is the right half mirrored; four: also the upper half is the lower
                                  mirrored about the horizon line; kaleido: turned by two slices (120 degrees) it is the same
                                  picture, far more than turned by 45 degrees; horizon: the rows above are the rows below mirrored
  a_flight_changes_form_without_compiling   `world:mirror` flown over 4000 units shows three forms or more, the uniforms follow
                                  the kit's run, and no more node graphs are built than the same flight with one form held
  the_kaleido_turns_at_the_motion_level   the kaleido's turn (read from the hook's uniforms) is TURN_RATE-ish at Full, half at Calm, none at Still
  a_still_is_deterministic        the same seed and form, built twice, draw the same pixels
  a_world_jump_in_and_out_holds   mirror -> grid -> mirror again (taken made ahead): the mirror's form picture is the same as the
                                  first visit's, the hook is the mirror's in, the grid's out
  the_next_world_is_built_ahead   the mirror prepared (its fill on the record) is taken with the prepared fill adopted and fewer
                                  node builds at the take than a cold take (no prepare), on a page of its own for each, and
                                  its first draw ms are printed
With WEB_CHECK_SHOTS=<dir>, a still per form is written there as fill-mirror-<engine>-<cell>-<form>.png.
Usage: python3 voidgarden_fill_mirror.py chromium|firefox [webgl2,webgpu]"""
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


FORMS = ['horizon', 'side', 'four', 'kaleido']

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
  const word = (w) => history.replaceState(null, '', '?theme=paper' + (w ? '&vg-debug=' + w : ''));
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  // a camera level with the horizon: the mirror line is the middle of the picture
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 7, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  let plain = false;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: !plain, bloom2: true, q: 1, wfx: !plain }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  // the picture of the world `kind` of `seed` with the debug word `w`; `rich` false sheds the reflection's extras (wfx)
  const shot = async (w, { seed = 7, steps = 3, kind = 'mirror', rich = true } = {}) => {
    word(w);
    plain = !rich;
    layers.update(frame({ dt: 0 }));
    layers.build(seed, kind);
    for (let i = 0; i < steps; i++) layers.update(frame());
    layers.update(frame({ dt: 0 }));
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
"""

CASES = """(async (withShots) => {""" + SETUP + """
  const out = { tier: gpu.tier, shots: {}, forms: {} };
  const FORMS = ['horizon', 'side', 'four', 'kaleido'];
  const pics = {};
  for (const f of FORMS) pics[f] = await shot('world:mirror,mirror:' + f);
  out.pairs = {};
  for (let i = 0; i < FORMS.length; i++) for (let j = i + 1; j < FORMS.length; j++) out.pairs[FORMS[i] + '/' + FORMS[j]] = diff(pics[FORMS[i]][1], pics[FORMS[j]][1]);
  // each form twice: a still is deterministic
  out.twice = {};
  for (const f of FORMS) out.twice[f] = diff(pics[f][1], (await shot('world:mirror,mirror:' + f))[1]);
  // the symmetries, with the reflection's extras shed
  const flat = {};
  for (const f of FORMS) flat[f] = (await shot('world:mirror,mirror:' + f, { rich: false }))[1];
  // a reflected part is drawn 0.9 as bright as the picture it reflects (the plain mirror's dim): each pixel is divided by its factor
  const px = (d, x, y, r = false) => { const o = (y * W + x) * 4; const k = r ? 0.9 : 1; return [d[o] / k, d[o + 1] / k, d[o + 2] / k]; };
  const mean = (pairs) => { let s = 0, n = 0; for (const [a, b] of pairs) { for (let c = 0; c < 3; c++) s += Math.abs(a[c] - b[c]); n += 3; } return s / n; };
  const M = 14;
  // the left half of a picture against its mirror image: `refl(x, y)` says which pixels are reflected ones
  const lrOf = (d, refl) => { const p = []; for (let y = 0; y < H; y += 3) for (let x = M; x < W / 2 - M; x += 3) p.push([px(d, x, y, refl(x, y)), px(d, W - 1 - x, y, refl(W - 1 - x, y))]); return mean(p); };
  const udOf = (d, refl) => { const p = []; for (let y = M; y < H / 2 - M; y += 3) for (let x = 0; x < W; x += 3) p.push([px(d, x, y, refl(x, y)), px(d, x, H - 1 - y, refl(x, H - 1 - y))]); return mean(p); };
  const left = (x, y) => x < W / 2;
  const up = (x, y) => y < H / 2;
  const any = (x, y) => x < W / 2 || y < H / 2;
  out.sym = {
    sideLR: lrOf(flat.side, left), sideUD: udOf(flat.side, left),
    fourLR: lrOf(flat.four, any), fourUD: udOf(flat.four, any),
    horizonUD: udOf(flat.horizon, up), horizonLR: lrOf(flat.horizon, up),
  };
  // the kaleido turned by 120 degrees (two slices) about the middle, against 45 degrees: the picture inside a disc
  const rot = (deg) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    const src = document.createElement('canvas'); src.width = W; src.height = H;
    const d = new ImageData(new Uint8ClampedArray(flat.kaleido), W, H); src.getContext('2d').putImageData(d, 0, 0);
    x.translate(W / 2, H / 2); x.rotate(deg * Math.PI / 180); x.translate(-W / 2, -H / 2); x.drawImage(src, 0, 0);
    const r = x.getImageData(0, 0, W, H).data; const p = [];
    for (let y = 0; y < H; y += 2) for (let xx = 0; xx < W; xx += 2) { const dx = xx - W / 2, dy = y - H / 2; if (dx * dx + dy * dy < 150 * 150) p.push([px(flat.kaleido, xx, y), [r[(y * W + xx) * 4], r[(y * W + xx) * 4 + 1], r[(y * W + xx) * 4 + 2]]]); }
    return mean(p);
  };
  out.kal = { r120: rot(120), r45: rot(45), r60: rot(60) };
  // the schedule: flown over 4000 units, the forms change, the uniforms follow, and no graph is built beyond what the same flight
  // builds with one form held (the control: the scene's own tiles and the like)
  const nodes = gpu.renderer._nodes;
  const flight = async (w) => {
    await shot(w);
    const kit = layers.ctx.fill;
    let built = 0;
    const was = nodes._createNodeBuilderState.bind(nodes);
    nodes._createNodeBuilderState = (...a) => { built++; return was(...a); };
    const seen = new Set(); const pairs = new Set(); let blended = 0; let lastD = null; let moved = 0;
    const start = kit.surface.a;
    for (let i = 1; i <= 160; i++) {
      layers.update(frame({ cam: { ...cam, z: cam.z - i * 25, lookZ: cam.lookZ - i * 25 }, dt: 0.1 }));
      seen.add(kit.surface.a); pairs.add(kit.surface.a + ':' + kit.surface.b);
      if (kit.surface.mix > 0 && kit.surface.mix < 1) blended++;
      if (i % 8 === 0) { layers.draw(); const g = grab()[1]; if (lastD && diff(lastD, g) > 1) moved++; lastD = g; await tick(); }
    }
    nodes._createNodeBuilderState = was;
    return { forms: [...seen], pairs: pairs.size, blended, built, moved, start };
  };
  out.control = (await flight('world:mirror,mirror:horizon')).built;
  out.run = await flight('world:mirror');
  // the kaleido turns at the Motion level
  const kalAt = async (level) => {
    VJ.level = level;
    await shot('world:mirror,mirror:kaleido');
    const turn = layers.ctx.world.post.parts.turn;
    const t0 = turn.value;
    for (let i = 0; i < 30; i++) layers.update(frame({ dt: 0.1 }));
    VJ.level = 1;
    return Math.abs(turn.value - t0);
  };
  out.turn = { full: await kalAt(1), calm: await kalAt(0.5), still: await kalAt(0) };
  if (withShots) for (const f of FORMS) out.shots[f] = pics[f][0].toDataURL('image/png');
  out.csp = window.__vg.csp;
  return out;
})"""

# the jump: mirror -> grid -> mirror (the return made ahead), the form picture the same as the first visit's
JUMP = """(async () => {""" + SETUP + """
  const out = { kinds: [], hooks: [] };
  const first = await shot('world:mirror,mirror:four');
  out.kinds.push(layers.ctx.world.kind); out.hooks.push(layers.ctx.world.post.name || typeof layers.ctx.world.post);
  const hook = layers.ctx.world.post;
  const grid = await shot('world:grid', { kind: 'grid' });
  out.kinds.push(layers.ctx.world.kind); out.gridPost = layers.ctx.world.post === hook;
  out.gridDiffers = diff(first[1], grid[1]);
  word('world:mirror,mirror:four');
  layers.prepare('mirror', 7);
  const gate = performance.now();
  while (layers.waiting(7, 'mirror') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  layers.update(frame({ dt: 0 }));
  layers.build(7, 'mirror');
  layers.update(frame());
  layers.draw(); layers.draw();
  const back = grab(); await tick();
  out.kinds.push(layers.ctx.world.kind); out.backPost = layers.ctx.world.post === hook;
  out.back = diff(first[1], back[1]);
  const live = layers.ctx.fill.live;
  out.module = live ? live.module.name : null;
  out.csp = window.__vg.csp;
  return out;
})()"""

# the take: `mode` is how the mirror was made ahead: 'prepared' (prepare, then take) or 'cold' (no prepare at all)
AHEAD = """(async (mode) => {""" + SETUP + """
  await shot('');
  layers.update(frame()); layers.build(7, 'grid'); layers.update(frame());
  word('world:mirror,mirror:four');
  const fillKit = layers.ctx.fill;
  const real = fillKit.prepare;
  let record = null;
  fillKit.prepare = (...a) => { record = real(...a); return record; };
  if (mode === 'prepared') {
    layers.prepare('mirror', 11);
    const gate = performance.now();
    while (layers.waiting(11, 'mirror') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  }
  const nodes = gpu.renderer._nodes;
  let made = 0;
  const was = nodes._createNodeBuilderState.bind(nodes);
  nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
  layers.update(frame({ dt: 0 }));
  const t0 = performance.now();
  layers.build(11, 'mirror');
  layers.update(frame());
  const t1 = performance.now();
  layers.draw();
  const t2 = performance.now();
  layers.draw();
  const live = fillKit.live;
  return {
    ms: t2 - t1, buildMs: t1 - t0, made, prepared: record !== null && record.root !== undefined && record.module.name === 'mirror',
    adopted: !!(record && live && live.root === record.root), module: live ? live.module.name : null, csp: window.__vg.csp,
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
    pr = got['pairs']
    worst = min(pr.values())
    check(f'[{cell}] each_form_differs_from_the_others: the six pairs differ by at least {worst:.1f} ({", ".join(f"{k} {v:.1f}" for k, v in pr.items())})',
          worst > 3, pr)
    sy = got['sym']
    check(f'[{cell}] a_form_is_the_symmetry_it_is_named_for: side is left-right symmetric ({sy["sideLR"]:.2f}) and not up-down ({sy["sideUD"]:.1f})',
          sy['sideLR'] < 4 and sy['sideUD'] > 3 * sy['sideLR'], sy)
    check(f'[{cell}] a_form_is_the_symmetry_it_is_named_for: four is symmetric both ways ({sy["fourLR"]:.2f}, {sy["fourUD"]:.2f})',
          sy['fourLR'] < 4 and sy['fourUD'] < 4, sy)
    check(f'[{cell}] a_form_is_the_symmetry_it_is_named_for: horizon is symmetric up-down ({sy["horizonUD"]:.2f}), not left-right ({sy["horizonLR"]:.1f})',
          sy['horizonUD'] < 4 and sy['horizonLR'] > 3 * sy['horizonUD'], sy)
    kl = got['kal']
    check(f'[{cell}] a_form_is_the_symmetry_it_is_named_for: the kaleido turned by two slices differs by {kl["r120"]:.2f}, by 45 degrees {kl["r45"]:.2f}, by one slice {kl["r60"]:.2f}',
          kl['r120'] < 0.4 * kl['r45'] and kl['r120'] < 0.6 * kl['r60'], kl)
    rn = got['run']
    check(f'[{cell}] a_flight_changes_form_without_compiling: forms {rn["forms"]} ({rn["pairs"]} pairs, {rn["blended"]} blended frames) over 4000 units, {rn["built"]} graphs built (one form held over the same flight: {got["control"]}), the picture moved {rn["moved"]} times',
          len(rn['forms']) >= 3 and rn['pairs'] >= 3 and rn['blended'] > 0 and rn['built'] <= got['control'] and rn['moved'] >= 3, rn)
    tn = got['turn']
    check(f'[{cell}] the_kaleido_turns_at_the_motion_level: Full {tn["full"]:.3f} rad in 3 s, Calm {tn["calm"]:.3f}, Still {tn["still"]:.3f}',
          tn['full'] > 0.2 and abs(tn['calm'] - tn['full'] / 2) < 0.01 and tn['still'] == 0, tn)
    tw = got['twice']
    check(f'[{cell}] a_still_is_deterministic: each form built twice differs by {max(tw.values()):.4f}', max(tw.values()) < 0.01, tw)
    if SHOTS and got.get('shots'):
        for name, png in got['shots'].items():
            save(f'fill-mirror-{engine}-{cell}-{name}', png)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        ms = {'cold': [], 'prepared': []}
        made = {'cold': [], 'prepared': []}
        for mode in ('cold', 'prepared', 'cold', 'prepared'):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, AHEAD + f"('{mode}')", 'ahead' + mode)
            ms[mode].append(r['ms'])
            made[mode].append(r['made'])
            check(f'[{cell}] the_next_world_is_built_ahead: the {mode} take shows the mirror ({r["module"]})', r['module'] == 'mirror', r)
            if mode == 'prepared':
                check(f'[{cell}] the_next_world_is_built_ahead: the mirror\'s fill was prepared and is the live one (adopted)', r['prepared'] and r['adopted'], r)
            else:
                check(f'[{cell}] the_next_world_is_built_ahead: a cold take adopts nothing', not r['adopted'], r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        print(f'info [{cell}] first draw of the mirror after the take, ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}; node builds at the take: cold {made["cold"]}, prepared {made["prepared"]}')
        check(f'[{cell}] the_next_world_is_built_ahead: a mirror made ahead is taken with fewer node builds at the take (prepared {made["prepared"]}, cold {made["cold"]}) and a first draw no slower than cold within 2 ms of noise (best {min(ms["prepared"]):.0f} against {min(ms["cold"]):.0f} ms)',
              max(made['prepared']) < min(made['cold']) and min(ms['prepared']) <= min(ms['cold']) + 2, [ms, made])
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        j = poll_cases(b, JUMP, 'jump')
        check(f'[{cell}] a_world_jump_in_and_out_holds: mirror {j["kinds"]}, the grid is not under the mirror\'s hook, the return keeps the mirror\'s hook and its picture (differs from the first visit by {j["back"]:.2f}, a form against another is 20 or more, from the grid by {j["gridDiffers"]:.1f})',
              j['kinds'] == ['mirror', 'grid', 'mirror'] and not j['gridPost'] and j['backPost'] and j['back'] < 5 and j['gridDiffers'] > 3 * j['back'] and j['module'] == 'mirror', j)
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
print(f'voidgarden_fill_mirror.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
