# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's veils in a browser: a soft film drawn by a pass of its own over the post chain's
picture. A cell is one engine at one tier (as voidgarden_lens.py); every cell is the software renderer. The pixel cases are
mean absolute differences of two 640 x 400 readbacks (0 to 255).
  flash_sweep_draws_and_differs_from_rest / the_flash_pass_is_made_at_a_half_bar / the_flash_pass_is_kept / the_first_frame_of_a_flash_hit_builds_nothing
                                    `hit:sweep` shows over the ground; the pass is made at a half bar of a running VJ (none at a Still), kept through a world change, and a hit's first frame builds no node
  veil_grain_differs_from_rest      `veil:grain` over the ground and the grid differs from `veil:none` and shows at Motion Still
  a_still_is_deterministic          a still of a seed with the veil, twice (the VJ neutral and running), draws the same pixels
  the_pass_exists_only_while_shown  the layer has a pass with a veil and none with `veil:none`
  the_next_veil_is_made_ahead       on a page of its own (as cold as the control) the section change takes the veil made ahead:
                                    its first draw makes no node builds and the first frame the veil shows makes none either, where a
                                    veil with nothing ahead builds its nodes at the swap; the first draw after the swap is faster
With WEB_CHECK_SHOTS=<dir>, a still per veil is written there as veil-<engine>-<cell>-<name>-<world>.png.
Usage: python3 voidgarden_effects.py chromium|firefox [webgl2,webgpu]"""
import os
import sys
import time

import common
import voidgarden_base as vb
from voidgarden_base import BOOT, check, done, engine, make_cell as make

CELLS = (sys.argv[2] if len(sys.argv) > 2 else 'webgl2,webgpu').split(',')
SHOTS = os.environ.get('WEB_CHECK_SHOTS')


CASES = vb.page_js("""(async (withShots, mode) => {
  __IMPORTS__
  const { createV } = await import(base + 'vj/state.js');
  const { pickVeil } = await import(base + 'layers/veil-kinds.js');
  const { BODIES } = await import(base + 'tsl/veil.js');
  const W = 640, H = 400;
  const out = { stats: {}, still: {}, pass: {}, motion: {} };
  __GPU__
  const layers = createLayers(gpu, { seed: 7 });
  out.tier = gpu.tier;
  const veil = layers.list.find((l) => l.name === 'veil');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5, light: 1 };
  const cam = { x: 0, y: 7, z: -20, lookX: 14, lookY: 4, lookZ: -54, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const director = (sections = 0) => ({ groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build', sections });
  const VJ = createV(); VJ.level = 1;
  const frame = (o = {}) => ({ t: 3, dt: 0.1, cam, budget: { grit: true, bloom2: true, q: 1, wfx: true }, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director: director(o.sections ?? 0), section: 'build', events: [], vj: VJ, looping: true, ...o, u: { ...baseU, ...(o.u || {}) } });
  __GRAB__
  const tick = () => new Promise((r) => setTimeout(r, 0));
  __DIFF__
  const luma = (d) => { let l = 0; for (let i = 0; i < W * H * 4; i += 4) l += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return l / (W * H); };
  // a pause between two waiting frames that also lets the draws asked for run: a WebGPU queue that only grows keeps a compile behind it for minutes
  const drained = async () => { await new Promise((r) => setTimeout(r, 50)); await gpu.renderer.backend.device?.queue.onSubmittedWorkDone(); };
  // one picture of the world `kind` of `seed` as a still: the veil forced (a name, 'none' or null), a few frames, then drawn twice and read
  const shot = async (word, { kind = 'ground', seed = 7, f = frame, still = false } = {}) => {
    veil.force(word);
    layers.update(f({ dt: 0 }));
    const drawn = veil.state.warmed;
    if (still) layers.build(seed); else layers.build(seed, kind); // the shot draws the kind it is asked for
    for (let i = 0; i < 3; i++) layers.update(f({ dt: 0 }));
    // the SMAA pass draws once compiled and its lookups decoded: the shot waits for it, so it is the same picture whenever it is made
    for (let i = 0; i < 1200 && layers.list.find((l) => l.name === 'post').post.smaa.pass === 'pending'; i++) await new Promise((r) => setTimeout(r, 50));
    // a live frame shows a new veil once it is compiled in the background and drawn at no strength
    for (let i = 0; i < 1200 && veil.built && veil.state.warmed === drawn; i++) { layers.draw(); await drained(); }
    layers.draw(); layers.draw();
    const g = grab(); await tick(); return g;
  };
  layers.update(frame({ dt: 0.05 }));
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { layers.update(frame({ dt: 0.05 })); layers.draw(); await new Promise((r) => setTimeout(r, 120)); }
  // made ahead, timed on a page of its own for each mode (programs are cached by shader code, so a veil drawn before would make the next one cheap): a
  // section that shows none, then the next section's grain. `warmed`: the first section is lived through (the layer makes the grain ahead at a quiet downbeat two bars in and the
  // render draws it once at no strength); `cold`: the track starts at the veil's section (nothing ahead)
  if (mode) {
    let at = null;
    for (let s = 1; s < 800 && !at; s += 0.37) for (let k = 1; k < 30 && !at; k++) if (pickVeil(s, k, BODIES) === null && pickVeil(s, k + 1, BODIES) === 'grain') at = { s, k };
    veil.force(mode === 'bare' ? 'none' : null);
    layers.build(at.s, 'ground'); // a build with a kind is not a still: no veil of section 0 is on show
    if (mode === 'warmed' || mode === 'bare') {
      // two bars in (4 s at 120 a minute), then a half bar: the layer makes the grain ahead, the render draws it once at no strength
      for (let i = 0; i < 9; i++) { layers.update(frame({ dt: 0.5, sections: at.k })); layers.draw(); }
      layers.update(frame({ dt: 0.05, sections: at.k, events: [{ type: 'beat', beat: 6 }] })); layers.draw(); layers.draw();
      for (let i = 0; i < 1200 && mode === 'warmed' && veil.state.warmed === 0; i++) { await drained(); layers.draw(); }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (mode === 'cold') { layers.update(frame({ dt: 0.05, sections: at.k })); layers.draw(); }
    const nodes = gpu.renderer._nodes;
    let made = 0;
    const was = nodes._createNodeBuilderState.bind(nodes);
    nodes._createNodeBuilderState = (...a) => { made++; return was(...a); };
    // the swap: the section change, then the first draw alone
    layers.update(frame({ dt: 0.05, sections: at.k + 1 }));
    const t0 = performance.now();
    layers.draw();
    const ms = performance.now() - t0;
    const first = made;
    // and 12 frames more (the same window in every mode): the first that shows the veil
    let shownAt = -1;
    for (let i = 0; i < 12; i++) {
      layers.update(frame({ dt: 0.05, sections: at.k + 1 }));
      layers.draw();
      if (shownAt < 0 && veil.state.drawAmount > 0) shownAt = i;
    }
    // a veil nothing was made ahead for shows once its compile is over
    let later = false;
    const inFrames = made;
    for (let i = 0; i < 1200 && mode === 'cold' && !later; i++) {
      await drained();
      layers.update(frame({ dt: 0.05, sections: at.k + 1 }));
      layers.draw();
      later = veil.state.drawAmount > 0;
    }
    return { ms, first, made: inFrames, shownAt, later, name: veil.state.name, csp: window.__vg.csp };
  }
  const rest = {}, grain = {};
  for (const kind of ['ground', 'grid']) {
    layers.build(7, kind);
    rest[kind] = await shot('none', { kind });
    grain[kind] = await shot('grain', { kind });
    out.stats[kind] = { rest: luma(rest[kind][1]), grain: luma(grain[kind][1]), d: diff(rest[kind][1], grain[kind][1]), built: veil.built };
    if (withShots) out.stats[kind].png = { rest: rest[kind][0].toDataURL('image/png'), grain: grain[kind][0].toDataURL('image/png') };
  }
  out.kinds = { rest: diff(rest.ground[1], rest.grid[1]), grain: diff(grain.ground[1], grain.grid[1]) };
  // the pass exists only while a veil shows
  veil.force('none'); layers.build(7); out.pass.none = veil.built;
  veil.force('grain'); layers.build(7); out.pass.grain = veil.built;
  veil.force('none'); layers.build(7); out.pass.noneAgain = veil.built;
  // Motion Still (the VJ at level 0): the veil is scene content and still shows; none of the VJ's own reaches it
  { const still = Object.assign(createV(), { level: 0 });
    const a = await shot('none', { f: (o = {}) => frame({ ...o, vj: still }) });
    const b = await shot('grain', { f: (o = {}) => frame({ ...o, vj: still }) });
    out.motion = { d: diff(a[1], b[1]) }; }
  // a still is deterministic: the same seed, the veil built as a still, the same pixels twice (the VJ neutral, then running)
  for (const [name, vj] of [['neutral', null], ['running', Object.assign(createV(), { level: 1, tension: 0.9 })]]) {
    const f = (o = {}) => frame({ ...o, vj: vj ?? undefined });
    const a = await shot('grain', { seed: 5, f, still: true });
    await shot('none', { seed: 9, still: true });
    const b = await shot('grain', { seed: 5, f, still: true });
    out.still[name] = diff(a[1], b[1]);
  }
  // the flash pass: made once at a quiet half bar of a running VJ (none at a Still or with no VJ), kept through a world change and a long quiet,
  // and the first frame of a hit after that builds nothing; `hit:sweep` draws and differs from rest
  { const flash = layers.list.find((l) => l.name === 'flash');
    veil.force('none'); layers.build(7, 'ground');
    const HALF = [{ type: 'beat', beat: 6 }];
    const hitV = (kind) => { const V = Object.assign(createV(), { level: 1 }); Object.assign(V.hit, { kind, age: 1, dur: 2, k: 1, seed: 300 }); return V; };
    const fshot = async (V, n = 3) => { for (let i = 0; i < n; i++) { layers.update(frame({ dt: 0.05, vj: V })); layers.draw(); } const g = grab(); await tick(); return g; };
    out.flash = { before: flash.built };
    // a Still (the VJ at level 0) and no VJ: half bars come and nothing is made
    const stillV = Object.assign(createV(), { level: 0 });
    for (let i = 0; i < 12; i++) { layers.update(frame({ dt: 0.5, vj: stillV, events: HALF })); layers.draw(); }
    for (let i = 0; i < 12; i++) { layers.update(frame({ dt: 0.5, vj: undefined, events: HALF })); layers.draw(); }
    out.flash.still = flash.built;
    // a running VJ: a bar of running, then the half bar makes the pass and the render draws it once at no strength
    const run = hitV(null);
    // a half bar inside the first bar (0.5 s of running) makes nothing; the rest of the bar and more pass with no half bar
    layers.update(frame({ dt: 0.5, vj: run, events: HALF })); layers.draw();
    out.flash.early = flash.built;
    for (let i = 0; i < 8; i++) { layers.update(frame({ dt: 0.5, vj: run })); layers.draw(); }
    layers.update(frame({ dt: 0.05, vj: run, events: HALF })); layers.draw(); layers.draw();
    for (let i = 0; i < 1200 && flash.state.warmed === 0; i++) { await drained(); layers.draw(); }
    out.flash.made = flash.state.made; out.flash.warmed = flash.state.warmed; out.flash.ahead = flash.built;
    // a world change and a long quiet leave it
    layers.build(7, 'grid');
    layers.update(frame({ dt: 600, vj: run })); layers.draw();
    out.flash.kept = flash.built; out.flash.madeAfter = flash.state.made;
    // the first frame of a flash hit builds nothing and draws at strength
    const none = await fshot(run);
    const V = hitV('sweep');
    // the node builds in that frame, and how many are the flash pass's own (the chain may build its own for a frame that has a hit)
    const nodes = gpu.renderer._nodes; let built = 0, own = 0;
    const was = nodes._createNodeBuilderState.bind(nodes);
    nodes._createNodeBuilderState = (...a) => { built++; if (a[0]?.material?.name === 'vg-flash') own++; return was(...a); };
    layers.update(frame({ dt: 0.05, vj: V })); layers.draw();
    out.flash.firstBuilds = own; out.flash.allBuilds = built; out.flash.firstLevel = flash.state.level; out.flash.madeHit = flash.state.made;
    nodes._createNodeBuilderState = was;
    const sweep = await fshot(V);
    out.flash.d = diff(none[1], sweep[1]);
    if (withShots) out.flash.png = sweep[0].toDataURL('image/png'); }
  out.csp = window.__vg.csp;
  return out;
})""")


def load(b, url):
    """Open the page and boot the core; ask again when the page is busy and the CDP call times out (software renderer under load)."""
    for tries in range(5):
        try:
            b.goto(f'{url}?theme=paper', settle=1.0)
            b.page(BOOT)
            return
        except TimeoutError:
            print(f'info retry: loading {url} timed out (try {tries + 1} of 5)', flush=True)
            if tries == 4:
                raise
            time.sleep(20)


def poll_cases(b, js, tag):
    return vb.poll_cases(b, js, tag, 1500.0, retry=True)


save = vb.saver(SHOTS)


def cases(b, cell):
    got = poll_cases(b, CASES + "(" + ('true' if SHOTS else 'false') + ")", 'veil')
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    for kind, s in got['stats'].items():
        print(f'info [{cell}] {kind}: rest luma {s["rest"]:.2f}, grain luma {s["grain"]:.2f}, diff {s["d"]:.2f}')
        check(f'[{cell}] veil_grain_differs_from_rest: over the {kind} the grain differs ({s["d"]:.2f})', s['d'] > 1.5, s)
        if SHOTS and 'png' in s:
            for name, png in s['png'].items():
                save(f'veil-{engine}-{cell}-{name}-{kind}', png)
    for name, d in got['kinds'].items():
        check(f'[{cell}] the_grid_is_drawn: the grid shot of {name} differs from the ground shot ({d:.2f})', d > 0.5, got['kinds'])
    check(f'[{cell}] veil_grain_differs_from_rest: at Motion Still the veil still shows ({got["motion"]["d"]:.2f})', got['motion']['d'] > 1.5, got['motion'])
    for name, d in got['still'].items():
        check(f'[{cell}] a_still_is_deterministic: with the VJ {name}, twice differs by {d:.4f}', d < 0.01, d)
    f = got['flash']
    check(f'[{cell}] flash_sweep_draws_and_differs_from_rest: the sweep differs from rest ({f["d"]:.2f})', f['d'] > 0.5, f)
    check(f'[{cell}] the_flash_pass_is_made_at_a_half_bar: none before {f["before"]}, none at a Still or with no VJ {f["still"]}, none in the first bar {f["early"]}, made at the half bar {f["ahead"]} (made {f["made"]}, drawn once at no strength {f["warmed"]})',
          f['before'] is False and f['still'] is False and f['early'] is False and f['ahead'] is True and f['made'] == 1 and f['warmed'] == 1, f)
    check(f'[{cell}] the_flash_pass_is_kept: through a world change and a long quiet {f["kept"]} (made {f["madeAfter"]})', f['kept'] is True and f['madeAfter'] == 1, f)
    check(f'[{cell}] the_first_frame_of_a_flash_hit_builds_nothing: {f["firstBuilds"]} nodes, made {f["madeHit"]}, level {f["firstLevel"]:.2f}',
          f['firstBuilds'] == 0 and f['madeHit'] == 1 and f['firstLevel'] > 0.3, f)
    if SHOTS and 'png' in f:
        save(f'hit-sweep-{engine}-{cell}', f['png'])
    p = got['pass']
    check(f'[{cell}] the_pass_exists_only_while_shown: with grain {p["grain"]}, with none {p["none"]} and {p["noneAgain"]}',
          p['grain'] is True and p['none'] is False and p['noneAgain'] is False, p)


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = make(cell)
    try:
        found = []
        ms = {'cold': [], 'warmed': [], 'bare': []}
        first = {'cold': [], 'warmed': [], 'bare': []}
        made = {'cold': [], 'warmed': [], 'bare': []}
        for mode in ('cold', 'warmed', 'bare', 'cold', 'warmed'):  # a bare floor: veil:none through the same section change
            load(b, d.url)
            r = poll_cases(b, CASES + f"(false, '{mode}')", 'ahead' + mode)
            ms[mode].append(r['ms'])
            first[mode].append(r['first'])
            made[mode].append(r['made'])
            shows = r['name'] is None and r['shownAt'] < 0 if mode == 'bare' else r['name'] == 'grain' and (r['shownAt'] < 0 and r['later'] if mode == 'cold' else r['shownAt'] >= 0)
            check(f'[{cell}] the_next_veil_is_made_ahead: the {mode} swap {"shows none" if mode == "bare" else "shows the grain"}', shows, r)
            found += vb.page_logs(b)
        print(f'info [{cell}] first draw after the swap, ms: cold {[round(x) for x in ms["cold"]]}, warmed {[round(x) for x in ms["warmed"]]}, '
              f'bare {[round(x) for x in ms["bare"]]}; node builds in it: cold {first["cold"]}, warmed {first["warmed"]}, bare {first["bare"]}; '
              f'in the 12 frames after: cold {made["cold"]}, warmed {made["warmed"]}, bare {made["bare"]}')
        check(f'[{cell}] the_next_veil_is_made_ahead: the swap draw builds no more with the veil made ahead than with none '
              f'(warmed {first["warmed"]} <= bare {first["bare"]}) nor does one that was not (cold {first["cold"]})',
              max(first['warmed'] + first['cold']) <= min(first['bare']), [first, made])
        check(f'[{cell}] the_next_veil_is_made_ahead: the 12 frames after the swap build no more than with none '
              f'(warmed {made["warmed"]}, cold {made["cold"]} <= bare {made["bare"]})', max(made['warmed'] + made['cold']) <= min(made['bare']), made)
        print(f'info [{cell}] the first draw after the swap, best warmed {min(ms["warmed"]):.0f} ms against cold {min(ms["cold"]):.0f} ms (the build counts are the proof)')
        load(b, d.url)
        cases(b, cell)
        vb.clean_log(b, cell, found)
    finally:
        vb.end_cell(b, d)


for cell in CELLS:
    one_cell(cell)
done(f'voidgarden_effects.py {engine}')
