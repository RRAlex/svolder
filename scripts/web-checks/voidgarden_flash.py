# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's flash patterns in a browser (0.44.0 task 5.4): the five hits drawn by the flash pass over the post
chain's picture. A cell is one engine at one tier (as voidgarden_lens.py); every cell is the software renderer. The pixel cases
are mean absolute differences of two 640 x 400 readbacks (0 to 255).
  flash_<name>_differs_from_rest   each of blinders, strobe-run, ring-burst, sweep and camflash, forced as a live hit at its crest, differs from
                                   the same picture with no hit, and from each of the others
  flash_blinders_swap_sides        the blinders light the left and the right on successive beats (the lit side's luma differs)
  flash_hit_is_made_ahead          on pages of their own a hit with no pass yet builds nothing on its frame: the pass is compiled in the background,
                                   then drawn once at no strength, and the first frame that shows a pattern builds nothing; every other
                                   pattern drawn after it builds nothing either
  flash_camflash_holds_a_frozen_frame  held (with the heavy rung), the flash fades over a copy of the finished frame: after the capture the
                                   camera moves, the held picture still matches the captured frame (about 0) and the live one differs
  flash_no_pass_at_still           no V, or the VJ at Motion Still, makes no pass and shows no light
With WEB_CHECK_SHOTS=<dir>, a still per pattern is written there as hit-<name>-<engine>-<cell>.png.
Usage: python3 voidgarden_flash.py chromium|firefox [webgl2,webgpu]"""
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
  const { levelOf, darkOf } = await import(base + 'tsl/flash.js');
  const W = 640, H = 400;
  const NAMES = ['blinders', 'strobe-run', 'ring-burst', 'sweep', 'camflash'];
  const out = { diff: {}, rest: {}, pair: {}, ahead: {}, still: {} };
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  out.tier = gpu.tier;
  const flash = layers.list.find((l) => l.name === 'flash');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = () => ({ groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 0 });
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director: director(), section: 'build', events: [], looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const luma = (d) => { let l = 0; for (let i = 0; i < W * H * 4; i += 4) l += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return l / (W * H); };
  const half = (d, right) => { let l = 0; for (let y = 0; y < H; y++) for (let x = right ? W / 2 : 0; x < (right ? W : W / 2); x++) { const i = (y * W + x) * 4; l += d[i] + d[i + 1] + d[i + 2]; } return l / (W * H / 2 * 3); };
  const DUR = 2;
  // the hit's progress with the strongest level
  const crest = (name) => { if (name === 'sweep') return 0.5; /* mid-crossing: the bar is on screen */ let best = 0, at = 0; for (let i = 0; i <= 2000; i++) { const v = levelOf(name, i / 2000, 300 / 1024); if (v > best + 1e-9) { best = v; at = i / 2000; } } return at; };
  const hitV = (kind, p, level = 1, hold = false) => { const V = Object.assign(createV(), { level }); if (kind) Object.assign(V.hit, { kind, age: p * DUR, dur: DUR, k: 1, seed: 300, hold }); return V; };
  const fshot = async (V, n = 3) => { for (let i = 0; i < n; i++) { layers.update(frame({ dt: 0, vj: V })); layers.draw(); } const g = grab(); await tick(); return g; };
  // a pause between two waiting frames that also lets the draws asked for run: a WebGPU queue that only grows keeps a compile behind it for minutes
  const drained = async () => { await new Promise((r) => setTimeout(r, 50)); await gpu.renderer.backend.device?.queue.onSubmittedWorkDone(); };
  // frames of no time while the pass of a live hit is compiled in the background, to the one that draws it at no strength
  const settled = async (V) => { for (let i = 0; i < 1200 && flash.state.warmed === 0; i++) { await drained(); layers.update(frame({ dt: 0, vj: V })); layers.draw(); } };
  // fresh pages: what the first hit frame and the frames after it build (the draws of the world are warm first)
  if (mode) {
    layers.build(7, 'ground');
    await fshot(hitV(null), 4);
    const nodes = gpu.renderer._nodes; let built = 0;
    const was = nodes._createNodeBuilderState.bind(nodes);
    nodes._createNodeBuilderState = (...a) => { built++; return was(...a); };
    const V = hitV('camflash', 0.02, 1, true);
    layers.update(frame({ dt: 0.05, vj: V }));
    let t0 = performance.now(); layers.draw(); const coldMs = performance.now() - t0;
    const coldBuilds = built, early = flash.state.warmed; built = 0;
    await settled(V);
    const warmed = flash.state.warmed, level0 = flash.state.level, behind = built; built = 0;
    V.hit.age = 0.1;
    layers.update(frame({ dt: 0.05, vj: V }));
    t0 = performance.now(); layers.draw(); const shownMs = performance.now() - t0;
    out.ahead = { coldMs, coldBuilds, early, behind, warmed, level0, shownMs, shownBuilds: built, shownLevel: flash.state.level, others: {} };
    for (const name of NAMES) {
      built = 0;
      const Vn = hitV(name, crest(name));
      layers.update(frame({ dt: 0.05, vj: Vn })); layers.draw();
      out.ahead.others[name] = { builds: built, level: flash.state.level };
    }
    nodes._createNodeBuilderState = was;
    out.csp = window.__vg.csp;
    return out;
  }
  layers.build(7, 'ground');
  const rest = await fshot(hitV(null));
  out.before = flash.built;
  await settled(hitV(NAMES[0], crest(NAMES[0])));
  const shots = {};
  for (const name of NAMES) {
    shots[name] = await fshot(hitV(name, crest(name)));
    out.diff[name] = { d: diff(rest[1], shots[name][1]), p: crest(name), level: flash.state.level, png: withShots ? shots[name][0].toDataURL('image/png') : null };
  }
  for (let i = 0; i < NAMES.length; i++) for (let j = i + 1; j < NAMES.length; j++) out.pair[NAMES[i] + '/' + NAMES[j]] = diff(shots[NAMES[i]][1], shots[NAMES[j]][1]);
  // the strobe run's dark between flashes: no light, the picture dimmed
  { let dp = 0; for (let i = 0; i <= 4000; i++) { const q = i / 4000; if (levelOf('strobe-run', q) === 0 && darkOf('strobe-run', q) > darkOf('strobe-run', dp)) dp = q; }
    const dk = await fshot(hitV('strobe-run', dp));
    out.dark = { p: dp, rest: luma(rest[1]), dim: luma(dk[1]) }; }
  // the blinders on beats 0 and 1: the lit side swaps (the readback at the crest of each beat's pulse)
  const b0 = await fshot(hitV('blinders', 0.02));
  const b1 = await fshot(hitV('blinders', 0.27));
  const r0 = [half(rest[1], false), half(rest[1], true)];
  out.blinders = { b0: [half(b0[1], false) - r0[0], half(b0[1], true) - r0[1]], b1: [half(b1[1], false) - r0[0], half(b1[1], true) - r0[1]] };
  // the camera flash over a frozen frame: copied on the hit's first frame, then the camera moves and the held picture does not
  { const cam2 = (x) => ({ ...cam, x });
    const one = async (V, x) => { layers.update(frame({ dt: 0, vj: V, cam: cam2(x) })); layers.draw(); const g = grab(); await tick(); return g; };
    const P = 0.3;
    await one(hitV('camflash', 0, 1, true), 0);                  // the hit's first frame, held: the copy is taken (the level is 0)
    const R = await one(hitV('camflash', P, 1, true), 0);        // the held picture at camera 0 (the copy is the live picture): the reference
    const F = await one(hitV('camflash', P, 1, true), 6);        // the camera moved: the held picture, the flash over it
    const F2 = await one(hitV('camflash', P, 1, true), 9);       // two frames on, no copy between
    const L = await one(hitV('camflash', P), 6);                 // not held, same camera: the live picture moved
    out.frozen = { toR: diff(F[1], R[1]), laterToR: diff(F2[1], R[1]), live: diff(L[1], F[1]), liveToR: diff(L[1], R[1]), captured: flash.state.captured,
      pngs: withShots ? { held: F[0].toDataURL('image/png'), live: L[0].toDataURL('image/png'), before: R[0].toDataURL('image/png') } : null }; }
  // no V, or Still: nothing is shown
  layers.build(7, 'ground');
  const none = await fshot(hitV(null, 0, 0));
  const lvl0 = await fshot(hitV('camflash', 0.02, 0));
  out.still = { d: diff(none[1], lvl0[1]), built: flash.built };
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
        # a page busy in long draws (the software renderer under load) can leave the call waiting past its 60 s: ask again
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


# the least mean difference from rest, per pattern, at its sample (the world is still: the rest is the only other change)
FLOOR = {'blinders': 6.0, 'strobe-run': 3.0, 'ring-burst': 2.0, 'sweep': 3.0, 'camflash': 30.0}


def cases(b, cell):
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ", null)", 'flash')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    check(f'[{cell}] flash_no_pass_at_still: no pass before the first hit ({got["before"]})', got['before'] is False, got)
    for name, s in got['diff'].items():
        print(f'info [{cell}] {name}: crest at {s["p"]:.3f}, level {s["level"]:.2f}, diff {s["d"]:.2f}')
        check(f'[{cell}] flash_{name}_differs_from_rest: {name} at its crest differs from rest ({s["d"]:.2f}, floor {FLOOR[name]})', s['d'] > FLOOR[name], s)
        if SHOTS and s['png']:
            save(f'hit-{name}-{engine}-{cell}', s['png'])
    low = {k: round(v, 2) for k, v in got['pair'].items() if v < 1.0}
    check(f'[{cell}] flash_<name>_differs_from_rest: every pattern differs from every other (smallest {min(got["pair"].values()):.2f})', not low, low)
    dk = got['dark']
    check(f'[{cell}] flash_strobe-run_differs_from_rest: between flashes the picture is dimmed (luma {dk["dim"]:.1f} against rest {dk["rest"]:.1f})', dk['dim'] < dk['rest'] * 0.7, dk)
    b = got['blinders']
    check(f'[{cell}] flash_blinders_swap_sides: beat 0 adds {b["b0"][0]:.1f} to the left and {b["b0"][1]:.1f} to the right, beat 1 adds {b["b1"][1]:.1f} to the right and {b["b1"][0]:.1f} to the left',
          b['b0'][0] > b['b0'][1] + 2 and b['b1'][1] > b['b1'][0] + 2, b)
    fz = got['frozen']
    print(f'info [{cell}] frozen: held vs the captured frame {fz["toR"]:.3f}, two frames later {fz["laterToR"]:.3f}, live vs held {fz["live"]:.2f}, live vs captured {fz["liveToR"]:.2f}, copies {fz["captured"]}')
    check(f'[{cell}] flash_camflash_holds_a_frozen_frame: after the camera moves the held picture still matches the captured frame ({fz["toR"]:.3f}, two frames later {fz["laterToR"]:.3f})', fz['toR'] < 1.0 and fz['laterToR'] < 1.0 and fz['captured'] == 1, fz)
    check(f'[{cell}] flash_camflash_holds_a_frozen_frame: the live picture does differ ({fz["live"]:.2f})', fz['live'] > 3.0 and fz['liveToR'] > 3.0, fz)
    if SHOTS and fz['pngs']:
        for k, v in fz['pngs'].items():
            save(f'hit-camflash-frozen-{k}-{engine}-{cell}', v)
    check(f'[{cell}] flash_no_pass_at_still: a hit at Motion Still draws nothing ({got["still"]["d"]:.4f})', got['still']['d'] < 0.5, got['still'])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        cold, shown, cb, sb, other = [], [], [], [], []
        for _ in range(2):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, CASES + "(false, 'ahead')", 'ahead')['ahead']
            cold.append(r['coldMs'])
            shown.append(r['shownMs'])
            cb.append(r['coldBuilds'])
            sb.append(r['shownBuilds'])
            other += [o['builds'] for o in r['others'].values()]
            check(f'[{cell}] flash_hit_is_made_ahead: the pass is compiled off the frame of the hit ({r["behind"]} node builds behind it) and drawn once at no strength (warmed {r["early"]}, then {r["warmed"]}, level {r["level0"]})', r['early'] == 0 and r['behind'] > 0 and r['warmed'] == 1 and r['level0'] == 0, r)
            check(f'[{cell}] flash_hit_is_made_ahead: the first frame the flash shows is lit ({r["shownLevel"]:.2f})', r['shownLevel'] > 0.3, r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        print(f'info [{cell}] the first draw of the hit, ms {[round(x) for x in cold]}, node builds {cb}; the first shown draw ms {[round(x) for x in shown]}, node builds {sb}; the other four patterns: builds {other}')
        check(f'[{cell}] flash_hit_is_made_ahead: the first draw of the hit builds no node ({cb}) and the first shown draw none ({sb})', max(cb) == 0 and max(sb) == 0, [cb, sb])
        check(f'[{cell}] flash_hit_is_made_ahead: no other pattern builds a node ({other})', max(other) == 0, other)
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
print(f'voidgarden_flash.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
