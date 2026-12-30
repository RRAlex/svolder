# SPDX-FileCopyrightText: 2026 the svolder authors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The theme Void Garden's motion image drift in a browser: the old picture kept
without a keyframe, advected by the new world's motion, and resolved. The check drives the drift
itself (the post chain's `setVj` is given its own `V`, the loop is stopped and the chain rendered by
hand), so it does not wait on the conductor. A cell is one engine at one tier (`webgl2`: the stock
browser; `webgpu`: the engine's WebGPU switches); every cell is the software renderer.
  drift_holds_the_old_world       `warp:drift` across a world change: the frame half a second in
                                  correlates with the captured frame above 0.6 and with a fresh render of
                                  the new world below 0.4; once the drift resolves the frame equals the live
                                  render of the new world (mean difference under 2/255)
  drift_follows_the_camera        the camera turned by a known angle between two renders shifts the held
                                  content by the pixels a pinhole predicts (focal length x tan), within 2
  drift_follows_a_pitch           the camera tipped by a known angle shifts the held content down the screen by
                                  focal length x tan, within 2 px, the sign checked (y is down on both engines)
  drift_moves_near_more_than_far  a strafe moves the held ground (near) more than the held sky (far), on both
                                  engines' depth mapping
  drift_survives_a_camera_jump    a teleport between two renders leaves the held picture in the frame
                                  (correlation with the frame before above 0.6)
  drift_disposes_all_targets      leaving the theme disposes the held pair and the drift's own field target
  drift_rung_off_draws_none       at the ladder's step where the drift rung is 0 no drift pass runs and the
                                  frame is the live one; at step 0 the same drift runs its passes
  the drift's own cost            printed (not asserted): the ms one advect pass takes on the software
                                  renderer (10 passes ahead of a frame, against the frame alone)
Usage: python3 voidgarden_drift.py chromium|firefox [webgl2,webgpu]"""
import sys

import common
import voidgarden_base as vb
from voidgarden_base import DRIVER, check, load, poll

CELLS = ([a for a in sys.argv[2:] if not a.startswith('--')] or ['webgl2,webgpu'])[0].split(',')

# a V of the post chain's own (what vj/state.js makes, neutral); the chain's `setVj` always gets it,
# so the layers' draws (a still's) carry the drift the check sets
SETUP = """(async () => { const d = __core.theme.driver; d.freeze(); d.hold(0, 60);
  const post = d.post();
  const V = { level: 1, part: null, tension: 0, partAge: 0, drain: 0,
    moment: { kind: null, age: 0, dur: 0, k: 0, seed: 0 }, hit: { kind: null, age: 0, dur: 0, k: 0, seed: 0 },
    warp: { kind: null, age: 0, dur: 0, k: 0, switchAt: 0, switched: false },
    journey: { kind: null, from: null, to: null, age: 0, dur: 0, k: 0, switched: false, reverse: false },
    drift: { on: false, age: 0, dur: 0, k: 0, resolve: 'snap', capture: false },
    hold: false, jolt: 0, tokens: 0, fresh: (c, r) => r[0], seen() {} };
  const orig = post.setVj.bind(post);
  post.setVj = (v, f) => orig(V, f);
  const grab = (W = 320, H = 200) => { const c = document.querySelector('#vg-scene'); const o = document.createElement('canvas');
    o.width = W; o.height = H; const g = o.getContext('2d'); g.drawImage(c, 0, 0, W, H);
    const px = g.getImageData(0, 0, W, H).data; const l = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) l[i] = 0.2126 * px[4 * i] + 0.7152 * px[4 * i + 1] + 0.0722 * px[4 * i + 2];
    return l; };
  const corr = (a, b) => { let ma = 0, mb = 0; for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; }
    ma /= a.length; mb /= a.length; let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y; }
    return ab / Math.sqrt(aa * bb + 1e-9); };
  const meanDiff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
  // the horizontal shift s (canvas pixels of W) that best maps `a` onto `b`: b(x) ~ a(x - s), over a
  // central band, with a parabola through the best three
  // `vert`: the shift down the rows instead; `band`: [x0, x1, y0, y1] as shares of W and H
  const shiftOf = (a, b, W, H, vert = false, band = [0.4, 0.6, 0.3, 0.7]) => { const x0 = Math.floor(W * band[0]), x1 = Math.floor(W * band[1]);
    const y0 = Math.floor(H * band[2]), y1 = Math.floor(H * band[3]); const R = 60; const cost = [];
    for (let s = -R; s <= R; s++) { let e = 0; for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x++) {
      const d = vert ? b[y * W + x] - a[(y - s) * W + x] : b[y * W + x] - a[y * W + x - s]; e += d * d; } cost.push(e); }
    let k = 1; for (let i = 1; i < cost.length - 1; i++) if (cost[i] < cost[k]) k = i;
    const c0 = cost[k - 1], c1 = cost[k], c2 = cost[k + 1]; const sub = (c0 - c2) / (2 * (c0 - 2 * c1 + c2) + 1e-9);
    return (k - R) + sub; };
  // the chain's effects (the lens, the barcode, the grain) are the new world's own overlays and are not
  // the drift's: a frame is read with them off
  const plain = () => { for (const k of Object.keys(post.strengths)) post.strengths[k].value = 0; post.render(); };
  const drift = (o) => Object.assign(V.drift, { on: false, age: 0, dur: 6, k: 1, resolve: 'snap', capture: false }, o);
  window.__T = { d, post, V, grab, corr, meanDiff, shiftOf, drift, plain };
  return d.tier(); })()"""

# each step is one call of the page (a draw on the software renderer takes seconds, and a call may take `common.CALL_S`)
# the old world A, the drift across the change to B: half a second in, then resolved
HOLDS = [
    """(async () => { const { d, grab, drift, plain } = window.__T; window.__S = {};
  drift({ on: false }); await d.still(3, 9); plain(); window.__S.A = grab(); return 1; })()""",
    """(async () => { const { d, grab, drift, plain } = window.__T;
  drift({ on: false }); await d.still(6, 40); plain(); window.__S.B = grab(); return 1; })()""",
    """(async () => { const { d, drift } = window.__T;
  drift({ on: false }); await d.still(3, 9);
  drift({ on: true, capture: true, age: 0 }); await d.still(6, 40); return 1; })()""",
    """(async () => { const { post, grab, drift, plain } = window.__T;
  drift({ on: true, age: 0.5 }); post.setVj(null, {}); plain(); plain(); window.__S.mid = grab();
  window.__S.passes = post.stages.drift.passes; return 1; })()""",
    """(async () => { const { post, grab, drift, plain, corr, meanDiff } = window.__T; const S = window.__S;
  drift({ on: true, age: 6 }); post.setVj(null, {}); plain(); const done = grab();
  return { toOld: corr(S.mid, S.A), toNew: corr(S.mid, S.B), oldToNew: corr(S.A, S.B), resolved: meanDiff(done, S.B),
    passes: S.passes }; })()""",
]

# a turn of the camera between two renders: the held content moves by the focal length times tan
TURN = [
    """(async () => { const { d, drift } = window.__T;
  drift({ on: false }); await d.still(7, 20);
  drift({ on: true, capture: true, age: 0 }); await d.still(7, 20); return 1; })()""",
    """(async () => { const { post, grab, shiftOf, drift } = window.__T; const th = 0.04;
  drift({ on: true, age: 0.1 }); post.setVj(null, {}); post.render(); const before = grab(1280, 800);
  const cam = post.camera; cam.rotateY(th);
  post.render(); const after = grab(1280, 800);
  const f = 400 / Math.tan(cam.fov * Math.PI / 360);
  return { got: shiftOf(before, after, 1280, 800), want: f * Math.tan(th), passes: post.stages.drift.passes }; })()""",
]
PITCH = [TURN[0], TURN[1].replace('cam.rotateY(th)', 'cam.rotateX(th)').replace(
    'shiftOf(before, after, 1280, 800)', 'shiftOf(before, after, 1280, 800, true)')]

# a strafe: the ground band (near) moves more than the sky band (far); then a teleport leaves the old picture
STRAFE = [
    TURN[0],
    """(async () => { const { post, grab, shiftOf, drift } = window.__T;
  drift({ on: true, age: 0.1 }); post.setVj(null, {}); post.render(); const before = grab(1280, 800);
  post.camera.translateX(2);
  post.render(); const after = grab(1280, 800);
  return { ground: shiftOf(before, after, 1280, 800, false, [0.3, 0.7, 0.78, 0.95]),
    sky: shiftOf(before, after, 1280, 800, false, [0.3, 0.7, 0.05, 0.2]), passes: post.stages.drift.passes }; })()""",
]
JUMP = [
    TURN[0],
    """(async () => { const { post, grab, corr, drift } = window.__T;
  drift({ on: true, age: 0.1 }); post.setVj(null, {}); post.render(); post.render(); const before = grab();
  const n = post.stages.drift.passes;
  post.camera.translateX(80); post.render(); const jump = grab();
  post.camera.translateX(0.2); post.render(); const next = grab();
  return { kept: corr(before, jump), next: corr(before, next), advects: post.stages.drift.passes - n }; })()""",
]

# the theme left: the held pair and the drift's own field target are disposed
DISPOSE = [
    """(() => { const { post } = window.__T; window.__gone = 0; const field = post.stages.drift.field;
  for (const t of [...post.held, field]) t.addEventListener('dispose', () => { window.__gone++; });
  __core.frame.openPicker(); document.querySelector('#picker .tcard[data-theme=nightdrive]').click(); return 1; })()""",
]

# the ladder's head is the SMAA rung (step 1), so the drift's rungs are step 0 (full), step 2 (half) and step 3 (off)
# the ladder's drift rung at 0: V asks for a drift and nothing is drawn; at step 0 the passes run
RUNG = [
    """(async () => { const { d, drift } = window.__T; d.hold(STEP, 60);
  drift({ on: false }); await d.still(7, 20); window.__S = { before: window.__T.post.stages.drift.passes };
  drift({ on: true, capture: true, age: 0 }); await d.still(8, 2); return 1; })()""",
    """(async () => { const { post, drift } = window.__T;
  drift({ on: true, age: 0.2 }); post.setVj(null, {}); post.render(); post.render();
  return { passes: post.stages.drift.passes - window.__S.before, size: post.held[0].width }; })()""",
]

# the drift pass alone: 10 more passes drawn ahead of a frame that draws one, against that frame alone (the
# work is in order, so the frame's read of the canvas waits for all of it); one frame a call
COST = [
    """(async () => { const { d, drift } = window.__T; d.hold(STEP, 60);
  drift({ on: false }); await d.still(7, 20);
  drift({ on: true, capture: true, age: 0 }); await d.still(7, 20); return 1; })()""",
]
COST_FRAME = """(async () => { const { post, grab, drift } = window.__T;
  drift({ on: true, age: 0.1 }); post.setVj(null, {});
  const stage = post.stages.drift; const t = performance.now();
  for (let i = 0; i < EXTRA; i++) stage.render();
  post.render(); grab(8, 8);
  return [performance.now() - t, post.held[0].width, post.held[0].height]; })()"""
EXTRA_PASSES = 10


def steps(b, script, **names):
    """The last answer of the steps of `script`, run in order."""
    out = None
    for step in script:
        for name, value in names.items():
            step = step.replace(name, str(value))
        out = b.page(step)
    return out


def cell_of(cell):
    return common.Daemon('gungnir2-v2', host='fake'), vb.make(cell)


def ready(b, d, cell):
    # the shafts' light is an overlay fixed on the screen (the camera's turn does not move it): like the chain's other
    # effects it is no part of the drift's picture and is read away
    load(b, d, '?theme=voidgarden&vg-debug=atmo:none,shafts:off')
    tier = poll(lambda: b.page(f'{DRIVER}.tier()'), vb.START_S, 0.3)
    check(f'[{cell}] the scene is on the {cell} tier', tier == cell, tier)
    poll(lambda: b.page(f'{DRIVER}.perf().draws') > 2, vb.START_S)
    b.page(SETUP)


def drift_holds_the_old_world(b, cell):
    got = steps(b, HOLDS)
    check(f'[{cell}] the two worlds are not alike (correlation {got["oldToNew"]:.2f})', got['oldToNew'] < 0.5, got)
    check(f'[{cell}] half a second in, the frame is the old world (correlation {got["toOld"]:.2f} > 0.6)',
          got['toOld'] > 0.6, got)
    check(f'[{cell}] and not the new one (correlation {got["toNew"]:.2f} < 0.4)', got['toNew'] < 0.4, got)
    check(f'[{cell}] the drift drew its passes', got['passes'] >= 1, got)
    check(f'[{cell}] resolved, the frame is the live render (mean difference {got["resolved"]:.2f}/255)',
          got['resolved'] < 2.0, got)


def drift_follows_the_camera(b, cell):
    got = steps(b, TURN)
    check(f'[{cell}] a turn of the camera shifts the held content by the pixels predicted '
          f'({got["got"]:.1f} px, predicted {got["want"]:.1f}, within 2)', abs(got['got'] - got['want']) <= 2, got)
    check(f'[{cell}] the drift advected', got['passes'] >= 1, got)


def drift_follows_a_pitch(b, cell):
    got = steps(b, PITCH)
    check(f'[{cell}] a tip of the camera shifts the held content down by the pixels predicted '
          f'({got["got"]:.1f} px, predicted {got["want"]:.1f}, within 2)', abs(got['got'] - got['want']) <= 2, got)


def drift_moves_near_more_than_far(b, cell):
    got = steps(b, STRAFE)
    check(f'[{cell}] a strafe moves the held ground ({got["ground"]:.1f} px) more than the held sky '
          f'({got["sky"]:.1f} px)', abs(got['ground']) > 8 and abs(got['ground']) > abs(got['sky']) + 5, got)


def drift_survives_a_camera_jump(b, cell):
    got = steps(b, JUMP)
    check(f'[{cell}] a teleport leaves the old picture in the frame (correlation {got["kept"]:.2f} > 0.6)',
          got['kept'] > 0.6, got)
    check(f'[{cell}] the jump frame drew no advect, the next one did ({got["advects"]} in two)', got['advects'] == 1, got)
    check(f'[{cell}] and the next frame still holds it (correlation {got["next"]:.2f} > 0.6)', got['next'] > 0.6, got)


def drift_disposes_all_targets(b, cell):
    steps(b, DISPOSE)
    poll(lambda: b.page('__core.theme.id') == 'nightdrive', 20.0, 0.1)
    gone = b.page('window.__gone')
    check(f'[{cell}] leaving the theme disposes the held pair and the field target ({gone} of 3)', gone == 3, gone)


def drift_rung_off_draws_none(b, cell):
    got = {step: steps(b, RUNG, STEP=step) for step in (0, 3)}
    check(f'[{cell}] at step 0 the drift draws its passes', got[0]['passes'] >= 1, got)
    check(f'[{cell}] at the step where the drift rung is 0 no pass runs', got[3]['passes'] == 0, got)


def cost(b, cell):
    """One advect pass at each rung (ladder step 0: full size, step 2: half), the median of 5 pairs."""
    for step, rung in ((0, 1), (2, 0.5)):
        steps(b, COST, STEP=step)
        steps(b, [COST_FRAME], EXTRA=0)
        per = []
        for i in range(5):
            without = steps(b, [COST_FRAME], EXTRA=0)
            with_ = steps(b, [COST_FRAME], EXTRA=EXTRA_PASSES)
            per.append((with_[0] - without[0]) / EXTRA_PASSES)
        per.sort()
        print(f'drift cost [{vb.engine} {cell}] rung {rung}: one advect pass of {with_[1]}x{with_[2]} takes '
              f'{per[2]:.1f} ms (median of 5; a whole frame {without[0]:.0f} ms)')


def one_cell(cell):
    d, b = cell_of(cell)
    try:
        ready(b, d, cell)
        drift_holds_the_old_world(b, cell)
        drift_follows_the_camera(b, cell)
        drift_follows_a_pitch(b, cell)
        drift_moves_near_more_than_far(b, cell)
        drift_survives_a_camera_jump(b, cell)
        drift_rung_off_draws_none(b, cell)
        cost(b, cell)
        drift_disposes_all_targets(b, cell)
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
vb.done('voidgarden_drift.py')
