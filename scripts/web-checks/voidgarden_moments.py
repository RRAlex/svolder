# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's frame moments and warp looks in a browser: the post chain's
moment stage drawn for a `V` the check builds (the stage is handed a V and a held frame; the conductor
that picks the kinds is another task's). A cell is one engine at one tier (`webgl2`: the stock browser;
`webgpu`: the engine's WebGPU switches); every cell is the software renderer. The pixel cases are
statistics of the canvas read in the draw's own task (160 x 100 mean absolute difference, 0 to 255),
never golden images and never a frame rate.
  every_look_changes_the_picture_and_settles   per word (moment:shatter|planet|screens|wire, warp:streaks|
                                               portal|fold): the picture at the middle differs from neutral by
                                               more than 3, and equals it (under 0.05) at the end of the life
                                               and after a neutral V
  portal_shows_both_worlds                     a portal's ring shows the live new world inside (nearer to it than
                                               to the held old frame) and the held old frame outside
  vjfx_off_equals_neutral                      the four heavy kinds and the three warps draw nothing (equal to
                                               neutral) when the budget's vjfx was off at their start; Still draws none
  vjfx_is_latched_at_the_start                 a moment started with vjfx on keeps drawing when it goes off; one
                                               started without it draws nothing when it comes back
  the_fold_flap_stays_in_the_frame             where the page's far side would come from outside the frame (its
                                               mirror point is out) the fold shows no stretched edge texels: the
                                               picture there is the old frame's own, less than half as far from
                                               it as from the edge stretched over it
  shatter_shards_cover_the_frame               at the start of a break the held frame has content and the shards'
                                               own pass covers most of the frame with it (its statements built in
                                               its own function, not lost to the composite's)
  the_held_frame_follows_a_swap                a shatter after `held.swap()` draws the same as before
  planet_curls_inside_a_lens                   a lens and a planet: the lens region is warped too (the lens
                                               samples through the stage's coordinates)
  each_look_costs_little                       the draw time of each look against neutral (printed)
With WEB_CHECK_SHOTS=<dir> a still per look is written there as moments-<engine>-<cell>-<look>.png.
Usage: python3 voidgarden_moments.py chromium|firefox [webgl2,webgpu]"""
import base64
import json
import os
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')
SHOTS = os.environ.get('WEB_CHECK_SHOTS')

SETUP = """(async () => {
  const base = new URL('assets/themes/voidgarden/', document.baseURI).href;
  const { createV } = await import(base + 'vj/state.js');
  const d = __core.theme.driver;
  d.freeze(); d.hold(0, 60);
  await d.still(7, 20);
  await new Promise((r) => setTimeout(r, 0));
  const P = d.post();
  const canvas = document.querySelector('#vg-scene');
  const W = 160, H = 100, ASP = 1.6;
  const shot = () => { const o = document.createElement('canvas'); o.width = W; o.height = H;
    const g = o.getContext('2d'); g.drawImage(canvas, 0, 0, W, H); return g.getImageData(0, 0, W, H).data; };
  const draw = (V, vjfx = true) => { P.setVj(V, { budget: { vjfx } }); P.render(); return shot(); };
  const rho = (x, y) => Math.hypot(((x + 0.5) / W - 0.5) * ASP, (y + 0.5) / H - 0.5);
  const diff = (a, b, keep = () => true) => { let s = 0, n = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (!keep(rho(x, y), x, y)) continue;
      const i = (y * W + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3; }
    return n ? s / n : 0; };
  const neutral = createV();
  const on = (slot, kind, o = {}) => { const V = createV(); V.level = o.level ?? 1;
    Object.assign(V[slot], { kind, age: 0, dur: slot === 'warp' ? 3 : 4, k: 1, seed: 7, switchAt: 1.5, switched: false }, o.set || {}); return V; };
  const png = () => canvas.toDataURL('image/png');
  const N = draw(neutral);
  const S = {};
  window.__m = {
    // one render twice is equal
    async twice() { return diff(N, draw(neutral)); },
    // the moments: start (a shatter takes its picture), the middle, the end, a neutral V after, vjfx off
    async moment(kind, withShots) {
      const V = on('moment', kind); draw(V);
      // the middle: a shatter's shards are falling at 1.2 s (the cracks 0.5 s, the fall to about 2.4 s)
      const mid = kind === 'shatter' ? 1.2 : 2;
      V.moment.age = mid; const G = draw(V); const shotUrl = withShots ? png() : null;
      V.moment.age = 4; const E = draw(V);
      const A = draw(neutral);
      V.moment.age = mid; const off = diff(N, draw(V, false));
      // latched at the start: on then shed keeps drawing, off then back on draws nothing
      draw(neutral); V.moment.age = 1.0; draw(V, true); V.moment.age = mid; const stays = diff(N, draw(V, false));
      draw(neutral); V.moment.age = 1.0; draw(V, false); V.moment.age = mid; const stayed = diff(N, draw(V, true));
      draw(neutral);
      return { change: diff(N, G), end: diff(N, E), after: diff(N, A), off, stays, stayed, shot: shotUrl };
    },
    // the warps: streaks at the switch; portal and fold take the old frame before it, then open after it
    async warp(kind, withShots) {
      const V = on('warp', kind); let pre = null;
      if (kind === 'streaks') V.warp.age = 1.5; else { V.warp.age = 1.0; pre = diff(N, draw(V)); V.warp.switched = true; V.warp.age = 1.5 + 0.15 * 1.5; }
      const G = draw(V); const shotUrl = withShots ? png() : null;
      const at = V.warp.age;
      V.warp.age = 3; V.warp.switched = true; const E = draw(V);
      const A = draw(neutral);
      V.warp.switched = true; V.warp.age = at; const off = diff(N, draw(V, false));
      draw(neutral);
      return { change: diff(N, G), end: diff(N, E), after: diff(N, A), off, pre, shot: shotUrl };
    },
    // the fold's flap: where its mirror point is out of the frame the picture is the old frame's own
    async fold() {
      await d.still(7, 20);
      const base = draw(neutral);
      const V = on('warp', 'fold'); V.warp.age = 1.0; draw(V);
      V.warp.switched = true; V.warp.age = 1.5 + 0.3 * 1.5;
      const G = draw(V);
      const p2 = 0.3, ease = p2 * p2 * (3 - 2 * p2);
      const ang = ((7 * 0.37) % 1) * 6.28318530718, nx = Math.cos(ang), ny = Math.sin(ang);
      const ext = 0.5 * (Math.abs(nx) * ASP + Math.abs(ny));
      const f = ext * (1 - 2.6 * (p2 * 0.55 + ease * 0.45));
      const cell = (v, size) => Math.min(size - 1, Math.max(0, Math.floor(v * size)));
      let n = 0, s = 0, e = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const hx = (x + 0.5) / W, hy = (y + 0.5) / H;
        const dd = ((hx - 0.5) * ASP) * nx + (hy - 0.5) * ny;
        if (!(dd < f - 0.08 && dd > 2 * f - ext + 0.03)) continue;
        const k = (f - dd) * 2, mx = hx + nx * k / ASP, my = hy + ny * k;
        if (!(mx < -0.03 || mx > 1.03 || my < -0.03 || my > 1.03)) continue;
        const i = (y * W + x) * 4;
        s += Math.abs(G[i] - base[i]) + Math.abs(G[i + 1] - base[i + 1]) + Math.abs(G[i + 2] - base[i + 2]); n += 3;
        // what a stretched edge would show here: the frame's border at the mirror point, darkened as the page's back
        const j = (cell(my, H) * W + cell(mx, W)) * 4, dim = 0.42 + Math.exp((dd - f) * 5) * 0.3;
        e += Math.abs(G[i] - dim * base[j]) + Math.abs(G[i + 1] - dim * base[j + 1]) + Math.abs(G[i + 2] - dim * base[j + 2]);
      }
      draw(neutral);
      return { pixels: n / 3, diff: n ? s / n : 0, edge: n ? e / n : 0 };
    },
    async still() { const V = on('moment', 'planet', { level: 0, set: { age: 2 } }); return diff(N, draw(V)); },
    // the portal: the new world inside, the old frame outside
    async portal(withShots) {
      await d.still(7, 20);
      const PA = draw(neutral);
      // the stage holds the old world on the edge of the switch, while the last draw is still the old one;
      // here the old world is held by hand, the world changed, and the stage's own capture let through
      P.held.capture();
      const V = on('warp', 'portal'); V.warp.age = 1.0;
      await d.still(3, 9);
      const PB = draw(neutral);
      const take = P.held.capture; P.held.capture = () => true;
      V.warp.switched = true; V.warp.age = 1.5 + 0.1 * 1.5;
      const G = draw(V); const shotUrl = withShots ? png() : null;
      P.held.capture = take;
      const inside = (r) => r < 0.2, outside = (r) => r > 0.45;
      return { insideNew: diff(G, PB, inside), insideOld: diff(G, PA, inside),
        outsideNew: diff(G, PB, outside), outsideOld: diff(G, PA, outside), worlds: diff(PA, PB), shot: shotUrl };
    },
    // the shards' own pass at the start of a break (the shards at rest, the cracks just opening): its target (the
    // one the moment stage draws into besides the held pair) covers most of the frame, and the held frame it shows
    // has content
    async shards() {
      await d.still(7, 20); draw(neutral);
      const r = P.pipeline.renderer, m = P.stages.moments;
      const ownSet = Object.hasOwn(r, 'setRenderTarget'), set = r.setRenderTarget, mr = m.render;
      let target = null, inM = false;
      r.setRenderTarget = function (t, ...a) { if (inM && t && t !== P.held[0] && t !== P.held[1]) target = t; return set.call(this, t, ...a); };
      m.render = function (...a) { inM = true; try { return mr.apply(this, a); } finally { inM = false; } };
      const V = on('moment', 'shatter'); draw(V); V.moment.age = 0.2; draw(V);
      if (ownSet) r.setRenderTarget = set; else delete r.setRenderTarget;
      m.render = mr;
      const h2f = (v) => { const e = (v >> 10) & 31, f = v & 1023; return (v >> 15 ? -1 : 1) * (e === 0 ? f / 1024 * 2 ** -14 : 2 ** (e - 15) * (1 + f / 1024)); };
      const share = async (t, test) => { const px = await r.readRenderTargetPixelsAsync(t, 0, 0, t.width, t.height);
        const val = px instanceof Uint16Array ? h2f : (v) => v; let n = 0, k = 0;
        for (let i = 0; i < px.length; i += 4 * 5) { n++; if (test(val(px[i]), val(px[i + 1]), val(px[i + 2]), val(px[i + 3]))) k++; }
        return k / n; };
      const heldLit = await share(P.held[0], (r0, g, b) => r0 + g + b > 1e-4);
      const covered = target ? await share(target, (r0, g, b, a) => a > 0.5) : -1;
      draw(neutral);
      return { heldLit, covered, size: target ? [target.width, target.height] : null };
    },
    // the held frame follows a swap of the pair (two breaks running never have one shape: the break between them brings the first one back)
    async swap() {
      await d.still(7, 20);
      const base0 = draw(neutral);
      const broken = () => { const V = on('moment', 'shatter'); draw(V); V.moment.age = 1.2; const G = draw(V); draw(neutral); return [G, P.stages.moments.pattern]; };
      const [G1, first] = broken();
      const [, between] = broken(); P.held.swap();
      const [G2, second] = broken();
      const r = { change: diff(base0, G2), same: diff(G1, G2), shapes: [first, between, second] };
      P.held.swap(); draw(neutral);
      return r;
    },
    // a lens (the mirror in a circle) under a planet
    async lens(withShots) {
      await d.still(7, 20);
      const lens = P.uniforms.lens;
      lens.style.value = 5; lens.shape.value = 1; lens.pure.value = 0; lens.r.value = 0.3;
      lens.c.value.set(0.5, 0.5); lens.rot.value = 0; lens.ph.value = 0; lens.pulse.value = 0; lens.seed.value = 0.3;
      const plain = draw(neutral);
      const V = on('moment', 'planet', { set: { age: 2 } });
      const planet = draw(V);
      P.strengths.lens.value = 1;
      const withLens = draw(neutral);
      const curled = draw(V); const shotUrl = withShots ? png() : null;
      P.strengths.lens.value = 0;
      const inside = (r) => r < 0.2;
      return { lensDraws: diff(plain, withLens, inside), planetPlain: diff(plain, planet, inside),
        planetLens: diff(withLens, curled, inside), shot: shotUrl };
    },
    // the cost: the draw (setVj, render, the readback that waits for it), the median of 5
    async cost(slot, kind) {
      const V = slot === 'none' ? neutral : slot === 'warp' ? on('warp', kind, { set: { age: 1.5 + 0.15 * 1.5, switched: true } })
        : on('moment', kind, { set: { age: 2 } });
      if (slot === 'moment' && kind === 'shatter') draw(on('moment', kind));
      const ts = []; for (let i = 0; i < 5; i++) { const t = performance.now(); draw(V); ts.push(performance.now() - t); }
      ts.sort((a, b) => a - b); return ts[2];
    },
    // a still of a look at an age (for looking): a warp after its switch takes the old frame first
    async look(slot, kind, age, extra) {
      const V = on(slot, kind, { set: extra || {} });
      if (slot === 'warp' && kind !== 'streaks') { V.warp.age = 1.0; draw(V); V.warp.switched = true; } else draw(V);
      V[slot].age = age; draw(V); return png();
    },
    csp: () => window.__vg.csp,
  };
  return 1;
})()"""


def call(b, expr):
    return b.page(f'(async () => await window.__m.{expr})()')


def run_cell(cell):
    d = common.Daemon('gungnir2-v2', host='fake')
    b = vb.make(cell, size=(960, 600))
    shots = {}
    try:
        load(b, d, '?theme=voidgarden&vg-debug=atmo:none,contrast:off')
        tier = poll(lambda: b.page(f'{DRIVER}.tier()'), vb.START_S, 0.3)
        check(f'[{cell}] the scene is on the {cell} tier', tier == cell, tier)
        poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, vb.START_S)
        b.page(SETUP)
        w = json.dumps(bool(SHOTS))
        twice = call(b, 'twice()')
        check(f'[{cell}] one render twice is equal', twice < 0.05, twice)
        looks = {}
        for kind in ('shatter', 'planet', 'screens', 'wire'):
            looks[kind] = call(b, f'moment({json.dumps(kind)}, {w})')
        for kind in ('streaks', 'portal', 'fold'):
            looks[kind] = call(b, f'warp({json.dumps(kind)}, {w})')
        for kind, got in looks.items():
            if got.get('shot'):
                shots[kind] = got['shot']
            if got.get('pre') is not None:
                check(f'[{cell}] {kind}: before the switch the old world is live (equal to neutral, diff {got["pre"]:.3f})',
                      got['pre'] < 0.05, got)
            check(f'[{cell}] {kind}: the picture changes against neutral (change {got["change"]:.2f})',
                  got['change'] > 3, got)
            check(f'[{cell}] {kind}: it equals neutral at the end of the life (diff {got["end"]:.3f}) and after '
                  f'(diff {got["after"]:.3f})', got['end'] < 0.05 and got['after'] < 0.05, got)
        for kind in ('shatter', 'planet', 'screens', 'wire', 'streaks', 'portal', 'fold'):
            check(f'[{cell}] vjfx_off_equals_neutral: {kind} (diff {looks[kind]["off"]:.3f})', looks[kind]['off'] < 0.05, looks[kind])
        for kind in ('shatter', 'planet', 'screens', 'wire'):
            check(f'[{cell}] vjfx_is_latched_at_the_start: {kind} keeps drawing when vjfx goes off ({looks[kind]["stays"]:.2f}) '
                  f'and draws nothing when it comes back ({looks[kind]["stayed"]:.3f})',
                  looks[kind]['stays'] > 3 and looks[kind]['stayed'] < 0.05, looks[kind])
        fold = call(b, 'fold()')
        check(f'[{cell}] the_fold_flap_stays_in_the_frame: over {fold["pixels"]:.0f} pixels whose mirror point is out of the '
              f'frame the fold is the old frame ({fold["diff"]:.2f} from it, {fold["edge"]:.2f} from a stretched edge)',
              fold['pixels'] > 150 and fold['diff'] < 0.5 * fold['edge'], fold)
        still = call(b, 'still()')
        check(f'[{cell}] Still (level 0) draws no moment (diff {still:.3f})', still < 0.05, still)
        p = call(b, f'portal({w})')
        if p.get('shot'):
            shots['portal_worlds'] = p['shot']
        check(f'[{cell}] portal_shows_both_worlds: inside the ring the new world (to the new {p["insideNew"]:.2f}, to '
              f'the old {p["insideOld"]:.2f}), outside the held old frame (to the old {p["outsideOld"]:.2f}, to the '
              f'new {p["outsideNew"]:.2f}); the two worlds differ by {p["worlds"]:.1f}',
              p['worlds'] > 8 and p['insideNew'] < 0.6 * p['insideOld'] and p['outsideOld'] < 0.6 * p['outsideNew'], p)
        sh = call(b, 'shards()')
        check(f'[{cell}] shatter_shards_cover_the_frame: the held frame has content ({sh["heldLit"]:.2f} of it lit) and the '
              f'shards\' pass covers {sh["covered"]:.2f} of the frame at the start of a break',
              sh['heldLit'] > 0.5 and sh['covered'] > 0.5, sh)
        s = call(b, 'swap()')
        first, between, second = s['shapes']
        check(f'[{cell}] the held frame follows a swap (change {s["change"]:.2f}, same as before {s["same"]:.2f}; {first}, {between}, {second})',
              s['change'] > 3 and s['same'] < 1.0 and first == second != between, s)
        lens = call(b, f'lens({w})')
        if lens.get('shot'):
            shots['planet_lens'] = lens['shot']
        check(f'[{cell}] planet_curls_inside_a_lens: the lens region is warped too (the lens draws {lens["lensDraws"]:.1f}; '
              f'the planet moves its inside {lens["planetPlain"]:.1f} bare, {lens["planetLens"]:.1f} through the lens)',
              lens['lensDraws'] > 3 and lens['planetLens'] > 0.4 * lens['planetPlain'] and lens['planetLens'] > 3, lens)
        cost = {'neutral': call(b, "cost('none', '')")}
        for kind in ('shatter', 'planet', 'screens', 'wire'):
            cost[kind] = call(b, f"cost('moment', {json.dumps(kind)})")
        for kind in ('streaks', 'portal', 'fold'):
            cost[kind] = call(b, f"cost('warp', {json.dumps(kind)})")
        cost['neutral again'] = call(b, "cost('none', '')")
        base = cost['neutral']
        print(f'cost [{cell}] ms per draw (neutral {base:.0f}, again {cost["neutral again"]:.0f}): ' + ', '.join(
            f'{k} {v:.0f} ({v / base:.2f}x)' for k, v in cost.items() if not k.startswith('neutral')))
        check(f'[{cell}] each look draws in finite time', all(0 < v < 60000 for v in cost.values()), cost)
        csp = call(b, 'csp()')
        check(f'[{cell}] no CSP violation', csp == [], csp)
        if SHOTS:
            for name, url in shots.items():
                path = f'{SHOTS}/moments-{vb.engine}-{cell}-{name}.png'
                with open(path, 'wb') as f:
                    f.write(base64.b64decode(url.split(',', 1)[1]))
                print('still', path)
        found = vb.logs(b)
        check(f'[{cell}] no console error or warning, no page error', found == [], found[:4])
    finally:
        try:
            vb.forget(b, d)
        finally:
            b.close()
            d.stop()


for one in CELLS:
    run_cell(one)
vb.done('voidgarden_moments.py')
