# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's atmospheres in a browser: storm and noir over the ground and over a second world. A cell is one
engine at one tier (as voidgarden_lens.py); every cell is the software renderer. The pixel cases are statistics of a
640 x 400 readback (mean luminance and mean saturation, 0 to 255) and mean absolute differences of two of them.
  each_atmosphere_differs_from_rest  storm and noir, forced with the layer's `force` (the word `atmo:<name>`'s own path), on the
                                     ground and on the grid: storm's picture is darker than rest's, noir's far less saturated
  noir_keeps_only_the_accent         noir's saturation is under a third of rest's, and what colour is left is near the accent
  a_still_is_deterministic           the same seed and time, built as a still, draw the same pixels twice for each atmosphere
  lightning_follows_hits_and_motion  a loud peak lights the storm's picture; the same frame at Motion Still (light 0) does not,
                                     and a quiet one does not; Calm lights it less than Full; a still frame has no bolt
  extras_off_keeps_the_body          with the world effects off storm has no flash quad and noir no post hook, and both still
                                     draw and differ from rest
  the_next_visit_is_built_ahead      `prepare` builds the next visit's atmosphere (a storm) and compiles it: taking the visit (on a
                                     page of its own, as cold as the control) builds none of the atmosphere's nodes (a take with none
                                     prepared does) nor the land's and the river's (made ahead in both), each counted by the part of
                                     the scene it is for, and its first draw makes no more pipelines (its ms are printed, info only)
  the_pass_exists_only_while_shown   noir's post hook is in the chain only while noir shows
  a_forced_none_is_plain             `none` draws what the plain scene does
With WEB_CHECK_SHOTS=<dir>, a still per atmosphere and world is written there as atmosphere-<engine>-<cell>-<name>-<world>.png.
Usage: python3 voidgarden_atmosphere.py chromium|firefox [webgl2,webgpu]
ATMO_FALL_ONLY=1 runs only the weather kinds (snow, ash, sandstorm): it skips the storm and noir blocks, 2.1's cases and the
made-ahead loop, so it is a look run, not a proof."""
import base64
import math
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
  const W = 640, H = 400;
  const out = { stats: {}, lightning: {}, extras: {}, ahead: {}, pass: {}, still: {} };
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.append(canvas);
  const gpu = await createGpu({ canvas }); gpu.size(W, H);
  const layers = createLayers(gpu, { seed: 7 });
  out.tier = gpu.tier;
  const atmo = layers.list.find((l) => l.name === 'atmosphere');
  const post = layers.list.find((l) => l.name === 'post');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections: 1 };
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return [c, x.getImageData(0, 0, W, H).data]; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const diff = (a, b) => { let s = 0; for (let i = 0; i < W * H * 4; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const stats = (d) => { let l = 0, s = 0, kept = 0; for (let i = 0; i < W * H * 4; i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2]; l += 0.2126 * r + 0.7152 * g + 0.0722 * b; const sat = Math.max(r, g, b) - Math.min(r, g, b); s += sat; if (sat > 40) kept++; } const n = W * H; return { luma: l / n, sat: s / n, kept: kept / n }; };
  // one picture of the world `kind` of `seed`: the atmosphere forced (a name, 'none' or null), the layers built (as a still when asked), a few
  // frames, then drawn twice and read
  const shot = async (word, { kind = 'ground', seed = 7, still = false, f = frame, steps = 3 } = {}) => {
    atmo.force(word);
    layers.update(f({ dt: 0 }));
    if (still) layers.build(seed); else layers.build(seed, kind);
    for (let i = 0; i < steps; i++) layers.update(f());
    layers.update(f({ dt: 0 }));
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  // the part of the scene a node build (a TSL graph built and its code generated) is for: the layer whose group holds the
  // object ('atmosphere', 'land', 'river', 'flora'...), 'scene' for another object of the scene, 'chain' for what the post
  // chain draws outside the scene (its composites and passes). A take is judged one part at a time, so a red names the part
  const groups = new Map(layers.list.filter((l) => l.object).map((l) => [l.object, l.name]));
  const partOf = (o) => {
    for (let p = o; p; p = p.parent) {
      if (groups.has(p)) return groups.get(p);
      if (p === layers.ctx.scene) return 'scene';
    }
    if (!o) return 'compute'; // a compute's builder has no object
    return String(o.name ?? '').startsWith('atmo:') ? 'atmosphere' : 'chain';
  };
  // the node builds the renderer does from here on, counted by part into the record returned
  const countBuilds = () => {
    const nodes = gpu.renderer._nodes;
    const by = {};
    const names = [];
    Object.defineProperty(by, 'chainNames', { value: names, enumerable: false });
    const was = nodes._createNodeBuilderState.bind(nodes);
    nodes._createNodeBuilderState = (nb, ...a) => {
      const k = partOf(nb.object);
      by[k] = (by[k] ?? 0) + 1;
      if (k === 'chain') names.push(`${nb.object?.type ?? nb.object?.constructor?.name}:${nb.object?.name || '-'}/${nb.material?.type ?? '-'}:${nb.material?.name || '-'}`);
      return was(nb, ...a);
    };
    return by;
  };
  // a take's builds: all, the atmosphere's own, the land's and the river's, the chain's, every other part's (by name), and
  // each part's
  const OWN_CHECK = ['atmosphere', 'land', 'river', 'chain', 'compute'];
  const partsOf = (by) => ({
    made: Object.values(by).reduce((s, n) => s + n, 0), own: by.atmosphere ?? 0, landRiver: (by.land ?? 0) + (by.river ?? 0), chain: by.chain ?? 0,
    others: Object.fromEntries(Object.entries(by).filter(([k]) => !OWN_CHECK.includes(k))), by: { ...by }, chainNames: [...by.chainNames],
  });
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  const coldMs = {};
  const timed = async (name, fn) => { const t = performance.now(); const r = await fn(); coldMs[name] = performance.now() - t; return r; };
  // the plain pictures
  const rest = {};
  for (const kind of ['ground', 'grid']) rest[kind] = await shot('none', { kind });
  // made ahead, timed on a page of its own for each mode (the programs are cached by shader code, so a storm drawn before
  // would make the next one cheap): a non-storm visit first, then the ground world (another world than the one on show) prepared (a storm beside it in the
  // `prepared` mode, none in the `cold` mode: the same release work in both), then the storm's visit taken and drawn
  if (mode) {
    atmo.force('none'); layers.update(frame()); layers.build(7, 'ground'); layers.update(frame());
    await shot('none', { kind: 'grid', seed: 12 });
    atmo.force(mode === 'prepared' ? 'storm' : 'none'); layers.update(frame());
    layers.prepare('ground', 11);
    const gate = performance.now();
    while (layers.waiting(11, 'ground') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
    // node builds the renderer does from here on, by part: a cold storm builds its own, a taken one finds them made, and the
    // land and the river made ahead for the visit find theirs made in both modes
    const by = countBuilds();
    // the take: the build and its frames, then the first draw alone (where a cold storm builds its nodes and links)
    atmo.force('storm'); layers.update(frame({ dt: 0 }));
    const t0 = performance.now();
    layers.build(11, 'ground');
    // as the live page: one update after the build, then the draw (the prepared world is let go three updates after the take,
    // so more updates before the timed draw would time a freed-and-relinked prepare, not the take)
    layers.update(frame());
    const t1 = performance.now();
    // the render pipelines the first draw makes itself (a compile ahead makes them as the async creator)
    let drawn = 0;
    const device = gpu.renderer.backend?.device;
    const makePipeline = device?.createRenderPipeline?.bind(device);
    if (makePipeline) device.createRenderPipeline = (...a) => { drawn++; return makePipeline(...a); };
    layers.draw();
    const t2 = performance.now();
    if (makePipeline) device.createRenderPipeline = makePipeline;
    for (let i = 0; i < 4; i++) { layers.update(frame(i === 3 ? { dt: 0 } : {})); layers.draw(); }
    return { ms: t2 - t1, buildMs: t1 - t0, ...partsOf(by), drawn, name: layers.ctx.atmo.name, csp: window.__vg.csp };
  }
  const storm = {};
  storm.grid = await shot('storm', { kind: 'grid' });
  storm.ground = await shot('storm', { kind: 'ground' });
  const noir = {};
  noir.grid = await shot('noir', { kind: 'grid' });
  noir.ground = await shot('noir', { kind: 'ground' });
  for (const kind of ['ground', 'grid']) {
    out.stats[kind] = { rest: stats(rest[kind][1]), storm: stats(storm[kind][1]), noir: stats(noir[kind][1]), dStorm: diff(rest[kind][1], storm[kind][1]), dNoir: diff(rest[kind][1], noir[kind][1]) };
    if (withShots) out.stats[kind].png = { rest: rest[kind][0].toDataURL('image/png'), storm: storm[kind][0].toDataURL('image/png'), noir: noir[kind][0].toDataURL('image/png') };
  }
  // the pass exists only while noir shows (the chain's world hook): noir on, then none
  const hooked = () => layers.ctx.world.post !== undefined && layers.ctx.world.post !== (layers.ctx.atmo.identity);
  atmo.force('noir'); layers.build(7, 'ground'); out.pass.noir = layers.ctx.atmo.post !== layers.ctx.atmo.identity;
  out.pass.hookNoir = hooked();
  atmo.force('storm'); layers.build(7, 'ground'); out.pass.storm = layers.ctx.atmo.post !== layers.ctx.atmo.identity; out.pass.hookStorm = hooked();
  atmo.force('none'); layers.build(7, 'ground'); out.pass.none = layers.ctx.atmo.post !== layers.ctx.atmo.identity; out.pass.hookNone = hooked();
  // a still is deterministic: the same seed and time, built as a still, the same pixels twice
  for (const name of ['storm', 'noir']) {
    const a = await shot(name, { still: true, seed: 5 });
    await shot('none', { kind: 'grid', seed: 9 });
    const b = await shot(name, { still: true, seed: 5 });
    out.still[name] = diff(a[1], b[1]);
  }
  // the flash quad alone on black: brighter at the bottom of the picture than at the top (screen y is down)
  {
    const { flashQuad } = await import(base + 'tsl/atmosphere.js');
    const quad = flashQuad(layers.ctx);
    quad.level.value = 0.3;
    const lone = new layers.ctx.T.Scene();
    lone.background = new layers.ctx.T.Color('#000000');
    lone.add(quad.mesh);
    gpu.renderer.render(lone, layers.ctx.camera);
    const g = grab(); await tick();
    const row = (y) => { let t = 0; for (let x = 0; x < W; x += 8) { const i = (y * W + x) * 4; t += g[1][i] + g[1][i + 1] + g[1][i + 2]; } return t / (3 * (W / 8)); };
    out.flashRows = { top: row(8), bottom: row(H - 8) };
  }
  // lightning: a loud peak lights the storm; Still and quiet frames do not; Calm lights it less; a frame with no events has none
  const bolt = async (o) => {
    atmo.force('storm'); layers.update(frame(o)); layers.build(7, 'ground');
    for (let i = 0; i < 4; i++) layers.update(frame(o));
    layers.update(frame({ ...o, dt: 0.02 }));
    layers.update(frame({ ...o, dt: 0.02, events: [] }));
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  // each condition against the same frames with no hit: only the bolt differs
  const peak = [{ type: 'peak', flash: true }];
  const pair = async (o) => {
    const quietOne = await bolt({ ...o, events: [] });
    const hit = await bolt({ ...o, events: peak, boltAt: 1 });
    return [quietOne, hit];
  };
  const [calm, full] = await pair({});
  const again = await bolt({ events: [] });
  const noise = diff(calm[1], again[1]);
  const [calmHalf, half] = await pair({ u: { light: 0.5 } });
  const [calmStill, still] = await pair({ u: { light: 0 } });
  const [calmQuiet, quiet] = await pair({ u: { loud: 0.05 } });
  const [calmVj, vjStill] = await pair({ vj: Object.assign(createV(), { level: 0 }) });
  out.lightning = { full: stats(full[1]).luma - stats(calm[1]).luma, half: stats(half[1]).luma - stats(calmHalf[1]).luma, still: stats(still[1]).luma - stats(calmStill[1]).luma, quiet: stats(quiet[1]).luma - stats(calmQuiet[1]).luma, vjStill: stats(vjStill[1]).luma - stats(calmVj[1]).luma, dFull: diff(full[1], calm[1]), noise };
  // the still: a kick (no peak: a peak also fires the VJ's pixel hit), the VJ neutral, so the fork and the lit land show alone
  if (withShots) {
    atmo.force('storm'); layers.update(frame()); layers.build(7, 'ground');
    for (let i = 0; i < 3; i++) layers.update(frame());
    layers.update(frame({ dt: 0.03, events: [{ type: 'kick', amp: 0.95 }] }));
    layers.update(frame({ dt: 0.03 }));
    layers.draw(); layers.draw();
    out.lightning.png = grab()[0].toDataURL('image/png');
  }
  // the world effects off: storm has no flash quad, noir no post hook, and both still draw
  const off = { budget: { grit: true, bloom2: true, q: 1, wfx: false } };
  const noWfx = {};
  for (const name of ['storm', 'noir']) {
    const g = await shot(name, { f: (o = {}) => frame({ ...off, ...o }) });
    noWfx[name] = { d: diff(rest.ground[1], g[1]), post: layers.ctx.atmo.post !== layers.ctx.atmo.identity };
  }
  out.extras = noWfx;
  atmo.force('storm'); layers.update(frame({ ...off })); layers.build(7, 'ground'); layers.update(frame({ ...off }));
  const flashCount = (() => { let n = 0; layers.ctx.atmo.root.traverse((o) => { if (o.renderOrder === 1000) n++; }); return n; })();
  out.extras.flashQuadsOff = flashCount;
  layers.update(frame()); layers.build(7, 'ground'); layers.update(frame());
  out.extras.flashQuadsOn = (() => { let n = 0; layers.ctx.atmo.root.traverse((o) => { if (o.renderOrder === 1000) n++; }); return n; })();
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
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'atmo')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    for kind, s in got['stats'].items():
        r, st, nr = s['rest'], s['storm'], s['noir']
        print(f'info [{cell}] {kind}: rest luma {r["luma"]:.1f} sat {r["sat"]:.1f}; storm luma {st["luma"]:.1f} sat {st["sat"]:.1f}; '
              f'noir luma {nr["luma"]:.1f} sat {nr["sat"]:.1f} kept {nr["kept"]:.3f}')
        check(f'[{cell}] each_atmosphere_differs_from_rest: storm over the {kind} differs ({s["dStorm"]:.1f}) and is darker '
              f'({st["luma"]:.1f} against {r["luma"]:.1f})', s['dStorm'] > 8 and st['luma'] < r['luma'] * 0.85, s)
        check(f'[{cell}] each_atmosphere_differs_from_rest: noir over the {kind} differs ({s["dNoir"]:.1f})', s['dNoir'] > 8, s)
        check(f'[{cell}] noir_keeps_only_the_accent: over the {kind} saturation {nr["sat"]:.1f} against rest {r["sat"]:.1f}',
              r['sat'] > 12 and nr['sat'] < r['sat'] * 0.34, s)
        if SHOTS and 'png' in s:
            for name, png in s['png'].items():
                save(f'atmosphere-{engine}-{cell}-{name}-{kind}', png)
    for name, d in got['still'].items():
        check(f'[{cell}] a_still_is_deterministic: {name} twice differs by {d:.4f}', d < 0.01, d)
    lt = got['lightning']
    check(f'[{cell}] lightning_follows_hits_and_motion: a loud peak lights the storm (+{lt["full"]:.1f} luma, diff {lt["dFull"]:.1f})',
          lt['full'] > 2, lt)
    check(f'[{cell}] lightning_follows_hits_and_motion: Calm lights it less (+{lt["half"]:.1f} against +{lt["full"]:.1f})',
          0 < lt['half'] < lt['full'], lt)
    check(f'[{cell}] lightning_follows_hits_and_motion: Motion Still {lt["still"]:+.2f}, the VJ at Still {lt["vjStill"]:+.2f}, quiet music {lt["quiet"]:+.2f} luma: no flash',
          max(abs(lt['still']), abs(lt['vjStill']), abs(lt['quiet'])) < min(1.5, lt['full'] * 0.25), lt)
    if SHOTS and lt.get('png'):
        save(f'atmosphere-{engine}-{cell}-storm-lightning-ground', lt['png'])
    fr = got['flashRows']
    check(f'[{cell}] lightning_follows_hits_and_motion: the flash is brighter low on the screen (top {fr["top"]:.0f}, bottom {fr["bottom"]:.0f}; screen y is down)',
          fr['top'] > 20 and fr['bottom'] > fr['top'] * 1.3, fr)
    ex = got['extras']
    for name in ('storm', 'noir'):
        check(f'[{cell}] extras_off_keeps_the_body: {name} with the world effects off still differs ({ex[name]["d"]:.1f})',
              ex[name]['d'] > 5, ex)
    check(f'[{cell}] extras_off_keeps_the_body: noir has no post hook with the effects off', ex['noir']['post'] is False, ex)
    check(f'[{cell}] extras_off_keeps_the_body: storm has the flash quad with the effects on ({ex["flashQuadsOn"]}) and not off ({ex["flashQuadsOff"]})',
          ex['flashQuadsOn'] == 1 and ex['flashQuadsOff'] == 0, ex)
    p = got['pass']
    check(f'[{cell}] the_pass_exists_only_while_shown: noir sets a hook ({p["noir"]}), storm ({p["storm"]}) and none ({p["none"]}) do not',
          p['noir'] is True and p['storm'] is False and p['none'] is False, p)
    check(f'[{cell}] the_pass_exists_only_while_shown: the chain\'s world hook follows ({p["hookNoir"]}, {p["hookStorm"]}, {p["hookNone"]})',
          p['hookNoir'] is True and p['hookStorm'] is False and p['hookNone'] is False, p)


# ---- snow, ash and sandstorm: the cases reuse the prelude of CASES (the page, the layers, `shot`)
FALL = ('snow', 'ash', 'sandstorm')
ASH_BELOW_SNOW = 0.9  # ash's ground is darker than snow's by at least this share
FALL_ONLY = os.environ.get('ATMO_FALL_ONLY') == '1'  # a look run of the weather kinds alone
EMBER_FLOOR = 0.025  # the share of the picture ash's embers turn orange, over rest, on the second world (about half of the 0.052 seen)
FOG_FLOOR = 0.5  # the fog's share at 30 units on the ground in a sandstorm (0.72 on the fixture, 0.61 in the clearest mood)
FALL_SECOND = {'snow': 'sky', 'ash': 'mirror', 'sandstorm': 'grid'}
_MARK = "  layers.update(frame({ dt: 0.05 }));\n  await gpu.compile"
assert _MARK in CASES, 'the cases prelude changed'
FALL_PRELUDE = CASES.split(_MARK)[0]

FALL_CASES = FALL_PRELUDE + """
  const kinds = %(kinds)s, second = %(second)s;
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  const tone = (d) => { let r = 0, g = 0, b = 0; for (let i = 0; i < W * H * 4; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; } const n = W * H; let orange = 0; for (let i = 0; i < W * H * 4; i += 4) { if (d[i] > 170 && d[i + 1] < d[i] * 0.85 && d[i + 2] < d[i] * 0.55) orange++; } return { r: r / n, g: g / n, b: b / n, warm: (r + 1) / (b + 1), orange: orange / n }; };
  const res = { stats: {}, still: {}, motion: {}, extras: {}, png: {} };
  const rest = {};
  for (const kind of ['ground', 'sky', 'mirror', 'grid']) rest[kind] = await shot('none', { kind });
  for (const name of kinds) {
    for (const kind of ['ground', second[name]]) {
      const g = await shot(name, { kind });
      res.stats[name + '|' + kind] = { rest: { ...stats(rest[kind][1]), ...tone(rest[kind][1]) }, now: { ...stats(g[1]), ...tone(g[1]) }, d: diff(rest[kind][1], g[1]), fogD: layers.ctx.env.fogD.value };
      if (withShots) res.png[name + '-' + kind] = g[0].toDataURL('image/png');
    }
    // a still is deterministic (the same seed and time built as a still, the same pixels twice)
    const a = await shot(name, { still: true, seed: 5 });
    await shot('none', { kind: 'grid', seed: 9 });
    const b = await shot(name, { still: true, seed: 5 });
    res.still[name] = diff(a[1], b[1]);
    // the field moves with the scene's clock and holds still when the clock does (the scene's Motion level scales the clock)
    const at = (time) => shot(name, { f: (o = {}) => frame({ ...o, u: { time, ...(o.u || {}) } }) });
    const t0 = await at(3), t1 = await at(3.6), t2 = await at(3);
    res.motion[name] = { moved: diff(t0[1], t1[1]), held: diff(t0[1], t2[1]) };
    // the effects shed: the body still differs from rest; the embers stay (ash)
    const off = { budget: { grit: true, bloom2: true, q: 1, wfx: false } };
    const shed = await shot(name, { f: (o = {}) => frame({ ...off, ...o }) });
    const count = (pred) => { let n = 0; layers.ctx.atmo.root.traverse((o) => { if (pred(o)) n++; }); return n; };
    const shedCounts = { instanced: count((o) => o.isInstancedMesh), glow: count((o) => o.userData && o.userData.glow === true) };
    await shot(name, {});
    res.extras[name] = { d: diff(rest.ground[1], shed[1]), off: shedCounts, on: { instanced: count((o) => o.isInstancedMesh), glow: count((o) => o.userData && o.userData.glow === true) } };
  }
  res.tier = gpu.tier;
  res.csp = window.__vg.csp;
  return res;
})""" % {'kinds': repr(list(FALL)), 'second': '{' + ', '.join(f"{k}: '{v}'" for k, v in FALL_SECOND.items()) + '}'}

# made ahead: a fresh page for each mode (the programs are cached by shader code), the kind prepared beside a
# ground visit or not (the same release work), then its visit taken; the node builds the renderer does from the take on
FALL_AHEAD = FALL_PRELUDE + """
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  atmo.force('none'); layers.update(frame()); layers.build(7, 'ground'); layers.update(frame());
  await shot('none', { kind: 'grid', seed: 12 });
  atmo.force(mode === 'prepared' ? NAME : 'none'); layers.update(frame());
  layers.prepare('ground', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'ground') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  const by = countBuilds();
  atmo.force(NAME); layers.update(frame({ dt: 0 }));
  layers.build(11, 'ground');
  layers.update(frame());
  const t1 = performance.now();
  let drawn = 0;
  const device = gpu.renderer.backend?.device;
  const makePipeline = device?.createRenderPipeline?.bind(device);
  if (makePipeline) device.createRenderPipeline = (...a) => { drawn++; return makePipeline(...a); };
  layers.draw();
  const t2 = performance.now();
  if (makePipeline) device.createRenderPipeline = makePipeline;
  for (let i = 0; i < 4; i++) { layers.update(frame(i === 3 ? { dt: 0 } : {})); layers.draw(); }
  return { ms: t2 - t1, ...partsOf(by), drawn, name: layers.ctx.atmo.name, csp: window.__vg.csp };
})"""


def fall_cases(b, cell, d):
    found = []
    b.goto(f'{d.url}?theme=paper', settle=1.0)
    b.page(BOOT)
    got = poll_cases(b, FALL_CASES + "(" + ('true' if SHOTS else 'false') + ")", 'fall')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want} (weather kinds)', got['tier'] == want, got['tier'])
    snow_luma = got['stats']['snow|ground']['now']['luma']
    for key, s in got['stats'].items():
        s['snow_luma'] = snow_luma
        name, kind = key.split('|')
        r, n = s['rest'], s['now']
        print(f'info [{cell}] {name} over the {kind}: rest luma {r["luma"]:.1f} sat {r["sat"]:.1f} warm {r["warm"]:.2f}; now luma {n["luma"]:.1f} sat {n["sat"]:.1f} warm {n["warm"]:.2f}; differs {s["d"]:.1f}')
        check(f'[{cell}] each_atmosphere_differs_from_rest: {name} over the {kind} differs ({s["d"]:.1f})', s['d'] > 8, s)
        fog30 = 1 - math.exp(-30 * s["fogD"])  # the ground factor, as the fixture and a clear mood alike
        print(f'info [{cell}] {name} over the {kind}: orange px {n["orange"]:.4f} (rest {r["orange"]:.4f}), blue over red {1 / n["warm"]:.2f}, fog at 30 units {fog30:.2f}')
        # the design's words, as absolute numbers over the ground (a night palette): snow white, ash grey, sandstorm orange
        if kind != 'ground' and name == 'ash':  # the grey ground hides the embers (16 px against 9 at rest); the second world shows them
            check(f'[{cell}] weather_looks_as_designed: ash shows embers over the {kind} ({n["orange"]:.4f} of the picture orange against {r["orange"]:.4f} at rest)',
                  n['orange'] > r['orange'] + EMBER_FLOOR, s)
        if kind == 'ground':
            if name == 'snow':
                check(f'[{cell}] weather_looks_as_designed: snow whitens the ground (luma {n["luma"]:.0f}, saturation {n["sat"]:.1f}, blue over red {1 / n["warm"]:.2f})',
                      n['luma'] > 150 and n['sat'] < 25 and 1 / n['warm'] < 1.15, s)
            if name == 'ash':
                check(f'[{cell}] weather_looks_as_designed: ash greys the ground (luma {n["luma"]:.0f}, saturation {n["sat"]:.1f}), lighter than rest and darker than snow',
                      n['sat'] < 20 and r['luma'] * 1.3 < n['luma'] < ASH_BELOW_SNOW * (s['snow_luma'] if 'snow_luma' in s else 1e9), s)
            if name == 'sandstorm':
                check(f'[{cell}] weather_looks_as_designed: sandstorm turns the ground orange (red over blue {n["warm"]:.2f}) with a short sight (fog {fog30:.2f} at 30 units)',
                      n['warm'] > 1.4 and fog30 > FOG_FLOOR, s)
        if SHOTS and f'{name}-{kind}' in got['png']:
            save(f'atmosphere-{engine}-{cell}-{name}-{kind}', got['png'][f'{name}-{kind}'])
    for name in FALL:
        check(f'[{cell}] a_still_is_deterministic: {name} twice differs by {got["still"][name]:.4f}', got['still'][name] < 0.01, got['still'])
        m = got['motion'][name]
        check(f'[{cell}] the_field_moves_with_the_clock: {name} moved {m["moved"]:.2f} and held {m["held"]:.4f}', m['moved'] > 0.15 and m['held'] < 0.01, m)
        ex = got['extras'][name]
        check(f'[{cell}] extras_off_keeps_the_body: {name} with the world effects off still differs ({ex["d"]:.1f})', ex['d'] > 5, ex)
        if name == 'ash':
            check(f'[{cell}] extras_off_keeps_the_body: ash keeps both draws off ({ex["off"]["instanced"]}) and on ({ex["on"]["instanced"]}), the glow only on ({ex["off"]["glow"]}, {ex["on"]["glow"]})',
                  ex['off']['instanced'] == 2 == ex['on']['instanced'] and ex['off']['glow'] == 0 and ex['on']['glow'] == 1, ex)
        if name == 'sandstorm':
            check(f'[{cell}] extras_off_keeps_the_body: sandstorm is the same draw with the effects off ({ex["off"]["instanced"]}, {ex["on"]["instanced"]})',
                  ex['off']['instanced'] == 1 == ex['on']['instanced'], ex)
    found += [f'csp: {c}' for c in got.get('csp') or []]
    # made ahead, per kind: none of its own node builds at the take, none of the land's or the river's
    for name in (() if FALL_ONLY else FALL):
        res = {'cold': [], 'prepared': []}
        for mode in ('cold', 'prepared', 'cold', 'prepared'):
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            r = poll_cases(b, FALL_AHEAD.replace('NAME', repr(name)) + f"(false, '{mode}')", 'fa' + mode)
            res[mode].append(r)
            check(f'[{cell}] the_next_visit_is_built_ahead: the {mode} take shows {name}', r['name'] == name, r)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        made_ahead_checks(cell, name, res)
    return found


def made_ahead_checks(cell, name, res):
    """The take of the visit of `name` made ahead (`res['prepared']`) against one made ahead with no atmosphere and taken with
    it cold (`res['cold']`), one part of the take per check (the parts the page counted, `partOf`): the atmosphere's own node
    builds, the land's and the river's (the ground of the visit is made ahead in both modes, so neither builds), every other
    layer's and the scene's, the flora's included (none either), and the pipelines the first draw makes. The chain's node
    builds are printed by object and material name and bounded: prepared <= cold."""
    col = {k: {m: [r[k] for r in v] for m, v in res.items()} for k in ('ms', 'own', 'landRiver', 'others', 'drawn', 'by', 'chain', 'chainNames')}
    ms, own, lr, pipes = col['ms'], col['own'], col['landRiver'], col['drawn']
    print(f'info [{cell}] first draw of the {name} visit after the take, ms: cold {[round(x) for x in ms["cold"]]}, prepared {[round(x) for x in ms["prepared"]]}; '
          f'node builds at the take by part: cold {col["by"]["cold"]}, prepared {col["by"]["prepared"]}; chain builds (object/material): cold {col["chainNames"]["cold"]}, prepared {col["chainNames"]["prepared"]}; pipelines the first draw made: cold {pipes["cold"]}, prepared {pipes["prepared"]}')
    check(f'[{cell}] the_next_visit_is_built_ahead: {name} made ahead is taken with none of its own node builds (the atmosphere\'s at the take: prepared {own["prepared"]}, cold {own["cold"]})',
          all(x == 0 for x in own['prepared']) and all(x > 0 for x in own['cold']), col)
    check(f'[{cell}] the_next_visit_is_built_ahead: the land and the river made ahead for the {name} visit are taken with none of their node builds (prepared {lr["prepared"]}, cold {lr["cold"]})',
          all(x == 0 for x in lr['prepared'] + lr['cold']), col)
    check(f'[{cell}] the_next_visit_is_built_ahead: every other layer of the {name} visit, the flora included, is taken with none of its node builds (prepared {col["others"]["prepared"]}, cold {col["others"]["cold"]})',
          not any(col['others']['prepared'] + col['others']['cold']), col)
    ch = col['chain']
    check(f'[{cell}] the_next_visit_is_built_ahead: the chain\'s node builds at the {name} take, prepared <= cold (prepared {ch["prepared"]}, cold {ch["cold"]})',
          max(ch['prepared']) <= min(ch['cold']), col)
    check(f'[{cell}] the_next_visit_is_built_ahead: the first draw of {name} made ahead makes {"fewer" if cell == "webgpu" else "no more"} pipelines than a cold one ({pipes["prepared"]} against {pipes["cold"]}; first draw best {min(ms["prepared"]):.0f} against {min(ms["cold"]):.0f} ms, info only)',
          max(pipes['prepared']) < min(pipes['cold']) if cell == 'webgpu' else max(pipes['prepared']) <= min(pipes['cold']), [ms, pipes])


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        if FALL_ONLY:
            print('info ATMO_FALL_ONLY=1: skipped the storm and noir blocks, 2.1 cases and the made-ahead loop')
        else:
            res = {'cold': [], 'prepared': []}
            for mode in ('cold', 'prepared', 'cold', 'prepared'):
                b.goto(f'{d.url}?theme=paper', settle=1.0)
                b.page(BOOT)
                r = poll_cases(b, CASES + f"(false, '{mode}')", 'ahead' + mode)
                res[mode].append(r)
                check(f'[{cell}] the_next_visit_is_built_ahead: the {mode} take shows the storm', r['name'] == 'storm', r)
                found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
            made_ahead_checks(cell, 'storm', res)
            b.goto(f'{d.url}?theme=paper', settle=1.0)
            b.page(BOOT)
            cases(b, cell)
            found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
        found += fall_cases(b, cell, d)  # 0.44.0 2.2 hook
        found += shimmer_cases(b, cell, d)  # 0.44.0 2.2b hook
        found += list(b.page('window.__vg.logs') or [])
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


# ---- the sandstorm's heat shimmer (tsl/atmo/fall.js `shimmerHook`): the cases reuse the prelude of CASES
SHIM_MOVE = 0.8  # mean abs difference the hook adds in its band at full strength (0 to 255)
SHIM_CASES = FALL_PRELUDE + """
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  // a sandstorm picture without its dust (the dust moves with the clock everywhere); `s` overrides the hook's strength
  const pic = async ({ time = 3, wfx = true, s = 1, kind = 'ground' } = {}) => {
    const f = (o = {}) => frame({ budget: { grit: true, bloom2: true, q: 1, wfx }, ...o, u: { time, ...(o.u || {}) } });
    atmo.force('sandstorm');
    layers.update(f({ dt: 0 })); layers.build(7, kind);
    for (let i = 0; i < 3; i++) layers.update(f());
    layers.update(f({ dt: 0 }));
    layers.ctx.atmo.root.traverse((o) => { if (o.isInstancedMesh) o.count = 0; });
    const made = layers.ctx.atmo.hooked('sandstorm');
    if (made) made.parts.amount.value = s;
    layers.draw(); layers.draw();
    const g = grab(); await tick();
    return { d: g[1], c: g[0], hook: layers.ctx.atmo.post !== layers.ctx.atmo.identity };
  };
  // y is down: row 0 is the top of the picture
  const rows = (a, b, y0, y1) => { let t = 0, n = 0; for (let y = Math.round(y0 * H); y < Math.round(y1 * H); y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; t += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3; } return t / n; };
  const R = { top: [0, 0.44], band: [0.5, 0.85], low: [0.92, 1] };
  const parts = (a, b) => ({ top: rows(a, b, ...R.top), band: rows(a, b, ...R.band), low: rows(a, b, ...R.low) });
  const res = { hook: {}, move: {}, off: {}, up: {} };
  const p3 = await pic({}); const p3s0 = await pic({ s: 0 });
  const p36 = await pic({ time: 3.6 }); const p36s0 = await pic({ time: 3.6, s: 0 });
  const half = await pic({ s: 0.5 }); const quarter = await pic({ s: 0.25 });
  const off = await pic({ wfx: false });
  res.hook = { on: p3.hook, s0: p3s0.hook, off: off.hook };
  res.effect = parts(p3.d, p3s0.d);
  res.move = { shimmer: parts(p3.d, p36.d), plain: parts(p3s0.d, p36s0.d) };
  res.off = { vsNone: parts(off.d, p3s0.d), vsOn: parts(off.d, p3.d) };
  res.up = { quarter: parts(quarter.d, p3s0.d).band, half: parts(half.d, p3s0.d).band, full: res.effect.band };
  res.png = {};
  if (withShots) {
    res.png['sandstorm-shimmer-calm-ground'] = p3s0.c.toDataURL('image/png');
    res.png['sandstorm-shimmer-full-ground'] = p3.c.toDataURL('image/png');
    for (const kind of ['ground', 'grid', 'sky']) {
      const g = await shot('sandstorm', { kind });
      res.png['sandstorm-shimmer-' + kind] = g[0].toDataURL('image/png');
    }
  }
  res.tier = gpu.tier;
  res.csp = window.__vg.csp;
  return res;
})"""

# made ahead, a fresh page for each mode: the sandstorm prepared beside a ground visit (`prepared`), not at all and taken
# anyway (`cold`), noir prepared and taken (`hooked`: the floor of a hooked atmosphere, which the post chain rebuilds at
# the take), or none prepared and none taken (`bare`); the take is one update, then the draw
SHIM_AHEAD = FALL_PRELUDE + """
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  atmo.force('none'); layers.update(frame()); layers.build(7, 'ground'); layers.update(frame());
  await shot('none', { kind: 'grid', seed: 12 });
  const NAME = { prepared: 'sandstorm', hooked: 'noir' }[mode] ?? 'none';
  atmo.force(NAME); layers.update(frame());
  layers.prepare('ground', 11);
  const gate = performance.now();
  while (layers.waiting(11, 'ground') && performance.now() - gate < 60000) await new Promise((r) => setTimeout(r, 100));
  const pipes = gpu.renderer._pipelines;
  let pipelines = 0;
  const by = countBuilds();
  const wasPipe = pipes._getRenderPipeline.bind(pipes);
  pipes._getRenderPipeline = (...a) => { pipelines++; return wasPipe(...a); };
  atmo.force({ cold: 'sandstorm', prepared: 'sandstorm', hooked: 'noir' }[mode] ?? 'none'); layers.update(frame({ dt: 0 }));
  layers.build(11, 'ground');
  layers.update(frame());
  const t1 = performance.now();
  layers.draw();
  const t2 = performance.now();
  layers.draw();
  return { ms: t2 - t1, ...partsOf(by), pipelines, name: layers.ctx.atmo.name, shimmer: layers.ctx.atmo.post !== layers.ctx.atmo.identity, csp: window.__vg.csp };
})"""


def shimmer_cases(b, cell, d):
    found = []
    b.goto(f'{d.url}?theme=paper', settle=1.0)
    b.page(BOOT)
    got = poll_cases(b, SHIM_CASES + "(" + ('true' if SHOTS else 'false') + ")", 'shim')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want} (shimmer)', got['tier'] == want, got['tier'])
    h, e, m, o, u = got['hook'], got['effect'], got['move'], got['off'], got['up']
    print(f'info [{cell}] shimmer: hook effect (mean abs diff, 0 to 255) top {e["top"]:.3f} band {e["band"]:.3f} low {e["low"]:.3f}; '
          f'moved with the clock: shimmer {m["shimmer"]["band"]:.3f} plain {m["plain"]["band"]:.3f}, top {m["shimmer"]["top"]:.3f} / {m["plain"]["top"]:.3f}; '
          f'wfx off vs hook at 0: {o["vsNone"]["band"]:.3f}; strength .25/.5/1: {u["quarter"]:.3f} {u["half"]:.3f} {u["full"]:.3f}')
    check(f'[{cell}] shimmer_hook_follows_wfx: the post hook is set with the effects on ({h["on"]}) and not with them off ({h["off"]})',
          h['on'] is True and h['off'] is False, h)
    check(f'[{cell}] shimmer_band_moves: the hook changes the lower band ({e["band"]:.2f}) and not above it ({e["top"]:.4f}) nor under it ({e["low"]:.4f}); y is down',
          e['band'] > SHIM_MOVE and e['top'] < 0.001 and e['low'] < 0.001, e)
    check(f'[{cell}] shimmer_band_moves: two frames at different u.time differ in the band by {m["shimmer"]["band"]:.2f} against {m["plain"]["band"]:.2f} with no shimmer, and the same above it ({m["shimmer"]["top"]:.3f}, {m["plain"]["top"]:.3f})',
          m['shimmer']['band'] > m['plain']['band'] + SHIM_MOVE * 0.5 and abs(m['shimmer']['top'] - m['plain']['top']) < 0.02, m)
    check(f'[{cell}] shimmer_off_with_wfx_off: with the effects off the band is the hook-less one ({o["vsNone"]["band"]:.3f}; the other effects differ by {o["vsNone"]["top"]:.2f} above it) and the shimmer differs from it ({o["vsOn"]["band"]:.2f})',
          o['vsNone']['band'] < o['vsOn']['band'] * 0.1 and o['vsOn']['band'] > SHIM_MOVE, o)
    check(f'[{cell}] shimmer_strength_up_down: the band\'s displacement grows with the strength ({u["quarter"]:.2f} < {u["half"]:.2f} < {u["full"]:.2f}), a half is about half',
          0 < u['quarter'] < u['half'] < u['full'] and 0.3 < u['half'] / u['full'] < 0.8, u)
    if SHOTS:
        for name, png in got['png'].items():
            save(f'atmosphere-{engine}-{cell}-{name}', png)
    found += [f'csp: {c}' for c in got.get('csp') or []]
    modes = ('cold', 'prepared', 'hooked', 'bare')
    res = {m: [] for m in modes}
    for mode in modes + modes:
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(BOOT)
        r = poll_cases(b, SHIM_AHEAD + f"(false, '{mode}')", 'sa' + mode)
        res[mode].append(r)
        want_name = {'cold': 'sandstorm', 'prepared': 'sandstorm', 'hooked': 'noir', 'bare': None}[mode]
        check(f'[{cell}] shimmer_made_ahead: the {mode} take shows {want_name or "none"} with the post hook {"off" if mode == "bare" else "on"}',
              r['name'] == want_name and r['shimmer'] is (mode != 'bare'), r)
        found += list(b.page('window.__vg.logs') or []) + [f'csp: {c}' for c in b.page('window.__vg.csp') or []]
    col = {key: {k: [r[key] for r in v] for k, v in res.items()} for key in ('made', 'pipelines', 'own', 'landRiver', 'others', 'chain', 'by', 'chainNames')}
    mk, pp, own, lr, ch = col['made'], col['pipelines'], col['own'], col['landRiver'], col['chain']
    print(f'info [{cell}] shimmer take: chain builds (object/material) {col["chainNames"]}')
    print(f'info [{cell}] shimmer take (one update, then the draw): node builds {mk}, by part {col["by"]}, pipelines {pp}, first draw ms {({k: [round(r["ms"]) for r in v] for k, v in res.items()})}')
    # one part of the take per check: the atmosphere's objects, the land's and the river's (the ground is made ahead in every
    # mode), every other layer's (the flora's included), the post chain's composites (the hook's, made ahead with the visit),
    # the pipelines
    check(f'[{cell}] shimmer_made_ahead: a prepared take builds none of the sandstorm\'s own objects ({own["prepared"]}; cold {own["cold"]})',
          all(x == 0 for x in own['prepared']) and all(x > 0 for x in own['cold']), col)
    check(f'[{cell}] shimmer_made_ahead: the land and the river made ahead are taken with none of their node builds ({lr})',
          all(x == 0 for v in lr.values() for x in v), col)
    check(f'[{cell}] shimmer_made_ahead: every other layer, the flora included, is taken with none of its node builds ({col["others"]})',
          not any(o for v in col['others'].values() for o in v), col)
    check(f'[{cell}] shimmer_made_ahead: the chain\'s node builds at the take, prepared <= bare floor < cold, and no more than a noir take ({ch})',
          max(ch['prepared']) <= min(ch['bare']) < min(ch['cold']) and max(ch['prepared']) <= min(ch['hooked']), col)
    check(f'[{cell}] shimmer_made_ahead: the pipelines of the take, prepared <= bare floor < cold, and no more than a noir take ({pp})',
          max(pp['prepared']) <= min(pp['bare']) < min(pp['cold']) and max(pp['prepared']) <= min(pp['hooked']), pp)
    return found


for cell in CELLS:
    one_cell(cell)
print(f'voidgarden_atmosphere.py {engine}: {passed} passed, {len(fails)} failed in {time.time() - t0:.0f} s')
sys.exit(1 if fails else 0)
