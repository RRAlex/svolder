# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Void Garden's full-page hits in a browser: the hits stage (tsl/hits.js) in the
post chain, driven by a hand-made VJ state `V` handed to the layers as `frame.vj`, read back from
the canvas in the draw's own task (statistics, never golden images and never a frame rate). A cell is
one engine at one tier (`webgl2`: the stock browser; `webgpu`: the engine's WebGPU switches).
  neutral_changes_nothing     a neutral V, a V at Still and a jerky kind at Calm draw what a frame with no V draws
  hit:white                   luma up by more than 60 % of what is left to white
  hit:black                   lit pixels under 15 % of the picture
  hit:blackout                the fog of war's dim copy: not flat black (mean luma over 2) and under 65 % of the plain picture's
  hit:negative, hit:inverse   another picture (over 12 % of full scale from the plain one), under 2 % of it near white, with light and dark of its own
  hit:plug                    whole at its start; at its smallest the picture stands in a band in the middle, as light as it was, and round it is the scene's
                              light, darker than the picture and no black
  hit:strobe                  two draws a strobe's half period apart alternate light and dark
  hit:tear                    a share of the rows is shifted sideways, the rest are untouched
  freeze_skips_draws          the scene's guard with `holdOf`: the canvas stays equal for each hold's draws
                              (at most 4), the burst has 3 to 6 holds, and the release draw (the jolt frame)
                              differs from the same frame without the jolt
Usage: python3 voidgarden_hits.py chromium|firefox [webgl2,webgpu]
`WEB_CHECK_SHOTS=<dir>` also saves a still of every kind."""
import base64
import os
import sys

import common
import voidgarden_base as vb
from voidgarden_base import check

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
SHOTS = os.environ.get('WEB_CHECK_SHOTS')

CASES = vb.page_js("""(async (shots) => {
  __IMPORTS__
  const { createV } = await import(base + 'vj/state.js');
  const { freezePattern, holdOf, PATTERN_SIZE, PLUG } = await import(base + 'tsl/hits.js');
  const { createHoldGuard } = await import(base + 'scene-wire.js');
  const W = 640, H = 400;
  const out = { shots: {} };
  __GPU__
  const layers = createLayers(gpu, { seed: 7 });
  out.tier = gpu.tier;
  layers.build(7);
  const bl = layers.list.find((l) => l.name === 'beacons');
  const baseU = { time: 3, gt: 3, bass: 0.5, mid: 0.4, high: 0.3, l: .4, r: .4, width: .6, loud: .6, flux: .2, cent: .4, flat: .2, peak: 0, shock: 1, morph: 0, frost: 0, haze: 0, cross: 0, grain: 0, static: 0, tear: 0, tearY: 0, fade: 1, seed: 7, calm: 0, colRate: 1, volume: .5 };
  const director = { groove: { kick: 0.5, snare: 0.2, hat: 0.1, energy: 0.7, bar: 0.2, down: 0.1 }, beat: 9, bpm: 120, hits: [3, 1, 0], section: 'build' };
  const budget = { grit: true, bloom2: true, q: 1 };
  layers.update({ t: 3, dt: 0.05, cam: { x: 0, y: 7, z: 0, lookX: 26, lookY: 4, lookZ: -34, fov: 55, roll: 0, aspect: W / H, dist: 1 }, u: baseU, budget, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build' });
  const m = bl.state.members[0];
  const aim = { x: m.x - 20, y: m.y + 6, z: m.z + 30, lookX: m.x, lookY: m.y + 4, lookZ: m.z, fov: 55, roll: 0, aspect: W / H, dist: 1 };
  const frame = (vj, loud = 0.6) => ({ t: 3, dt: 0.05, cam: aim, u: { ...baseU, loud }, budget, palette: ['#7fe0ff', '#ff7a4d'], seed: 7, director, section: 'build', vj });
  const grab = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(canvas, 0, 0); return { px: x.getImageData(0, 0, W, H).data, c }; };
  const lumaAt = (px, i) => 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
  const stats = (px) => { let l = 0, lit = 0, r = 0, g = 0, b = 0; const rows = new Uint8Array(H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; const v = lumaAt(px, i);
      l += v; r += px[i]; g += px[i + 1]; b += px[i + 2]; if (v > 25) { lit++; rows[y] = 1; } }
    const n = W * H; return { luma: l / n, lit: lit / n, rows: rows.reduce((a, c) => a + c, 0) / H, ch: [r / n, g / n, b / n] }; };
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (W * H * 3); };
  const draw = async (vj, loud) => { layers.update(frame(vj, loud)); layers.draw(); const g = grab(); await new Promise((r) => setTimeout(r, 0)); return g; };
  const vOf = (kind, age, dur, level = 1, as = 'hit') => { const V = createV(); V.level = level;
    V[as].kind = kind; V[as].age = age; V[as].dur = dur; V[as].k = level >= 1 ? 1 : 0.5; V[as].seed = 3; return V; };
  await gpu.compile(layers.ctx.scene, layers.ctx.camera);
  for (let i = 0; i < 3; i++) { await draw(null); await new Promise((r) => setTimeout(r, 150)); }
  const none = await draw(null); const again = await draw(null);
  const base0 = stats(none.px);
  out.base = { ...base0, again: diff(none.px, again.px) };
  const save = (name, g) => { if (shots) out.shots[name] = g.c.toDataURL('image/png'); };
  save('none', none);
  // a neutral V, Still and the jerky kinds at Calm change nothing; a flash at Calm is half of one
  out.neutral = { v: diff(none.px, (await draw(createV())).px),
    still: diff(none.px, (await draw(vOf('white', 0.1, 1, 0))).px),
    calmStrobe: diff(none.px, (await draw(vOf('strobe', 0.5, 1, 0.5))).px),
    calmTear: diff(none.px, (await draw(vOf('tear', 0.5, 1, 0.5))).px),
    calmWhite: diff(none.px, (await draw(vOf('white', 0.06, 1, 0.5))).px) };
  // each kind at its strongest, and what it did
  const kinds = {};
  const at = async (kind, p, level = 1, as = 'hit') => { const dur = 2; const g = await draw(vOf(kind, p * dur, dur, level, as)); save(kind + '-' + p, g); return g; };
  { const g = await at('white', 0.06); kinds.white = stats(g.px); }
  { const g = await at('black', 0.5); kinds.black = stats(g.px); }
  { const g = await at('blackout', 0.5, 1, 'moment'); kinds.blackout = stats(g.px); }
  const turned = (g) => { const l = []; let white = 0;
    for (let i = 0; i < g.px.length; i += 4) { const [r, gr, b] = [g.px[i], g.px[i + 1], g.px[i + 2]]; if (Math.min(r, gr, b) >= 184) white++; l.push(0.2126 * r + 0.7152 * gr + 0.0722 * b); }
    l.sort((x, y) => x - y);
    return { ...stats(g.px), white: white / l.length, spread: l[Math.floor(l.length * 0.95)] - l[Math.floor(l.length * 0.05)], from: diff(none.px, g.px) }; };
  { const g = await at('negative', 0.5); kinds.negative = turned(g); }
  { const g = await at('inverse', 0.5, 1, 'moment'); kinds.inverse = turned(g); }
  { const g0 = await at('plug', 0.02); kinds.plugStart = { ...stats(g0.px), same: diff(none.px, g0.px) };
    await at('plug', 0.4);
    const g = await at('plug', 0.98); const sum = { in: 0, out: 0 }; const count = { in: 0, out: 0, black: 0 };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [dx, dy] = [Math.abs((x + 0.5) / W - 0.5) * 2 - PLUG.least[0], Math.abs((y + 0.5) / H - 0.5) * 2 - PLUG.least[1]];
      const v = lumaAt(g.px, (y * W + x) * 4);
      if (dx < -0.02 && dy < -0.02) { sum.in += v; count.in++; } else if (dx > 0.02 || dy > 0.02) { sum.out += v; count.out++; if (v < 8) count.black++; }
    }
    kinds.plug = { inside: sum.in / count.in, outside: sum.out / count.out, black: count.black / count.out }; }
  { const on = await draw(vOf('strobe', 1.0, 2)); const off = await draw(vOf('strobe', 1.0625, 2));
    kinds.strobe = { on: stats(on.px).luma, off: stats(off.px).luma }; save('strobe-on', on); save('strobe-off', off); }
  { const g = await at('tear', 0.4); let changed = 0;
    for (let y = 0; y < H; y++) { let s = 0; for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; s += Math.abs(g.px[i] - none.px[i]) + Math.abs(g.px[i + 1] - none.px[i + 1]) + Math.abs(g.px[i + 2] - none.px[i + 2]); } if (s / W / 3 > 3) changed++; }
    kinds.tear = { changed: changed / H, diff: diff(none.px, g.px) }; }
  out.kinds = kinds;
  // the freeze burst through the scene's guard: a held draw is skipped, so the canvas keeps its picture
  { const dur = 0.5, seed = 11; const pattern = freezePattern(seed, dur, new Float64Array(PATTERN_SIZE));
    const V = vOf('freeze', 0, dur); V.hit.seed = seed;
    const guard = createHoldGuard(); const ticks = []; let n = 0; let was = false;
    await draw(createV(), 0.3);
    for (let i = 0; i * (1 / 60) < dur + 0.1; i++) {
      const t = i / 60; V.hit.age = t; const skip = guard.skip(holdOf(V), t);
      const tick = { skip, frames: null, jolt: null };
      if (skip) { tick.frames = gpu.renderer.info.render.frame; } else {
        n++; const g = await draw(V, 0.3 + 0.02 * n);
        if (was) { const control = await draw(V, 0.3 + 0.02 * n); const control2 = await draw(V, 0.3 + 0.02 * n);
          tick.jolt = diff(g.px, control.px); tick.noise = diff(control.px, control2.px); save('freeze-jolt', g); }
        tick.frames = gpu.renderer.info.render.frame; }
      was = skip; ticks.push(tick);
    }
    const runs = []; let run = 0;
    for (const tk of ticks) { if (tk.skip) run++; else { if (run) runs.push(run); run = 0; } }
    if (run) runs.push(run);
    out.freeze = { runs, holds: pattern[0], // a held tick draws nothing: the renderer's frame count stays where the last drawn tick left it
      stuck: ticks.every((t, i) => !t.skip || i === 0 || t.frames === ticks[i - 1].frames),
      jolts: ticks.filter((t) => t.jolt !== null).map((t) => t.jolt), noise: Math.max(...ticks.filter((t) => t.jolt !== null).map((t) => t.noise)) };
  }
  out.csp = window.__vg.csp;
  return out;
})""")


def run_cases(b):
    return vb.poll_cases(b, f"({CASES})({'true' if SHOTS else 'false'})", 'h', 900.0)


def cases(b, cell):
    got = run_cases(b)
    want = 'webgpu' if cell == 'webgpu' else 'webgl2'
    check(f'[{cell}] the tier is {want}', got['tier'] == want, got['tier'])
    base = got['base']
    check(f'[{cell}] the plain picture is lit enough to read the hits against it, and a repeat is equal',
          base['lit'] > 0.3 and base['again'] < 0.5, base)
    nt = got['neutral']
    check(f'[{cell}] neutral_changes_nothing: a neutral V, Still, and strobe and tear at Calm draw the plain picture; '
          'a flash at Calm is softened, not gone',
          max(nt['v'], nt['still'], nt['calmStrobe'], nt['calmTear']) < 1.5 and nt['calmWhite'] > 5, nt)
    k = got['kinds']
    bl = base['luma']
    check(f'[{cell}] hit:white lifts the luma by more than 60 % of what is left to white',
          k['white']['luma'] > bl + 0.6 * (255 - bl), [bl, k['white']['luma']])
    check(f'[{cell}] hit:black leaves under 15 % of the picture lit', k['black']['lit'] < 0.15, k['black'])
    bo = k['blackout']
    check(f'[{cell}] hit:blackout is the dim copy of the scene (mean luma over 2, under 65 % of the picture\'s)',
          2 < bo['luma'] < 0.65 * bl, [bo['luma'], bl])
    for name in ('negative', 'inverse'):
        t = k[name]
        check(f'[{cell}] hit:{name} is another picture with light and dark of its own and no white one (from the plain one {t["from"]:.1f}, near white {t["white"]:.3f}, luma {t["luma"]:.1f} of {bl:.1f}, spread {t["spread"]:.1f})',
              t['from'] > 30 and t['white'] < 0.02 and t['luma'] < 153 and t['spread'] > 40, t)
    # at its start the plug squeezes the picture by under 1 % of its height, so the difference is the picture's own
    # vertical detail: the slab adds some (2.61 with it in both browsers, under 2.5 at the merge before it), so 3
    check(f'[{cell}] hit:plug is the whole picture at its start', k['plugStart']['same'] < 3, k['plugStart'])
    pl = k['plug']
    check(f'[{cell}] hit:plug leaves the picture in the middle, as light as it was (within a quarter)', abs(pl['inside'] - bl) < 0.25 * bl, [pl, bl])
    check(f'[{cell}] and round it the scene\'s own light, darker than the picture and no black', pl['black'] < 0.05 and 8 < pl['outside'] < 0.85 * pl['inside'], pl)
    st = k['strobe']
    check(f'[{cell}] hit:strobe alternates light and dark draws', st['on'] > st['off'] + 100, st)
    te = k['tear']
    check(f'[{cell}] hit:tear shifts a share of the rows and leaves the rest', 0.05 < te['changed'] < 0.8, te)
    fr = got['freeze']
    check(f'[{cell}] freeze_skips_draws: 3 to 6 holds, each 1 to 4 skipped draws, the renderer draws nothing through each',
          fr['holds'] >= 3 and len(fr['runs']) >= 3 and all(1 <= r <= 4 for r in fr['runs'])
          and fr['stuck'], fr)
    check(f'[{cell}] and each release draw (the jolt frame) differs from the same frame with no jolt',
          len(fr['jolts']) >= len(fr['runs']) - 1 and all(j > 0.1 and j > 5 * fr['noise'] for j in fr['jolts']), fr)
    if SHOTS and got['shots']:
        os.makedirs(SHOTS, exist_ok=True)
        for name, url in got['shots'].items():
            with open(f'{SHOTS}/hits-{vb.engine}-{cell}-{name}.png', 'wb') as f:
                f.write(base64.b64decode(url.split(',')[1]))


def one_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell)
    try:
        b.goto(f'{d.url}?theme=paper', settle=1.0)
        b.page(vb.BOOT)
        cases(b, cell)
        found = vb.logs(b)
        check(f'[{cell}] no console error or warning, no CSP violation, no page error', found == [], found[:4])
    finally:
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


for one in CELLS:
    one_cell(one)
vb.done('voidgarden_hits.py')
