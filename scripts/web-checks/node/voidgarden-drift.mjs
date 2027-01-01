/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the theme Void Garden's motion image drift (themes/voidgarden/
// tsl/drift.js): the pure half of the stage. The vector the shader reprojects a block's centre by is
// checked against a pinhole camera worked out from scratch (a dolly and a yaw, 1280x800, the camera
// of the scene's near and far), far depth moves with a rotation only, every pixel of a 16 px block
// shares its centre's vector, and the envelope resolves on a snap or eases out over a second. The stage
// itself, on stand-ins, moves the held picture in a fast flight however few pictures a second there are.
// No DOM, no clock, no random. Run: node voidgarden-drift.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BLOCK, JUMP_M, JUMP_RAD, blockOf, blockVector, cameraJumped, createDriftStage, driftEnvelope, reproject,
} from '../../../bins/svolderd/web/themes/voidgarden/tsl/drift.js';
import { cases, n } from './tally.mjs';
import { quiet } from './fixtures/stand-ins.mjs';

const { ok } = cases(process.argv[2]);
const near = (got, want, eps, what) =>
  assert.ok(Math.abs(got - want) <= eps, `${what}: ${got} is not within ${eps} of ${want}`);

const W = 1280;
const H = 800;
const NEAR = 0.05;
const FAR = 400;
const FOV = 55 * Math.PI / 180;
const F = 1 / Math.tan(FOV / 2);
const ASPECT = W / H;

/** Row-major 4x4 -> the column-major array a three Matrix4 holds in `.elements`. */
const colMajor = (rows) => {
  const out = new Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[c * 4 + r] = rows[r][c];
  return out;
};
const mul = (a, b) => {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
};
/** The inverse by Gauss-Jordan (a column-major 4x4). */
const invert = (m) => {
  const a = [];
  for (let r = 0; r < 4; r++) {
    a.push([m[r], m[4 + r], m[8 + r], m[12 + r], r === 0 ? 1 : 0, r === 1 ? 1 : 0, r === 2 ? 1 : 0, r === 3 ? 1 : 0]);
  }
  for (let i = 0; i < 4; i++) {
    let p = i;
    for (let r = i + 1; r < 4; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
    [a[i], a[p]] = [a[p], a[i]];
    const d = a[i][i];
    for (let c = 0; c < 8; c++) a[i][c] /= d;
    for (let r = 0; r < 4; r++) {
      if (r === i) continue;
      const k = a[r][i];
      for (let c = 0; c < 8; c++) a[r][c] -= k * a[i][c];
    }
  }
  return colMajor(a.map((row) => row.slice(4)));
};

const A_GL = (FAR + NEAR) / (NEAR - FAR);
const B_GL = (2 * FAR * NEAR) / (NEAR - FAR);
const A_GPU = FAR / (NEAR - FAR);
const B_GPU = (FAR * NEAR) / (NEAR - FAR);
const proj = (webgpu) => colMajor([
  [F / ASPECT, 0, 0, 0],
  [0, F, 0, 0],
  [0, 0, webgpu ? A_GPU : A_GL, webgpu ? B_GPU : B_GL],
  [0, 0, -1, 0],
]);
/** The camera's rotation R = Ry(yaw) Rx(pitch) Rz(roll), rows. */
const rotation = (yaw, pitch, roll) => {
  const m3 = (a, b2) => a.map((row) => [0, 1, 2].map((j) => row[0] * b2[0][j] + row[1] * b2[1][j] + row[2] * b2[2][j]));
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  return m3(m3([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]], [[1, 0, 0], [0, cp, -sp], [0, sp, cp]]),
    [[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]]);
};
/** world -> view for a camera at `c` turned `yaw` about y, `pitch` about x, `roll` about its axis. */
const view = (c, yaw, pitch = 0, roll = 0) => {
  const r = rotation(yaw, pitch, roll);
  // the view's rotation is the transpose
  const t = [0, 1, 2].map((i) => -(r[0][i] * c[0] + r[1][i] * c[1] + r[2][i] * c[2]));
  return colMajor([
    [r[0][0], r[1][0], r[2][0], t[0]],
    [r[0][1], r[1][1], r[2][1], t[1]],
    [r[0][2], r[1][2], r[2][2], t[2]],
    [0, 0, 0, 1],
  ]);
};
const cam = (c, yaw, pitch, webgpu = false, roll = 0) => {
  const vp = mul(proj(webgpu), view(c, yaw, pitch, roll));
  return { vp, inv: invert(vp), c, yaw, pitch, roll };
};

/** Where a pinhole camera (worked out from the formulas, not the matrices) sees the world point `p`:
 * [u, v] (v up, as a plain pinhole has it) and the depth value of the buffer, 0 to 1. */
const see = ({ c, yaw, pitch, roll = 0 }, p, webgpu = false) => {
  const r = rotation(yaw, pitch, roll);
  const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
  const [x1, y2, z2] = [0, 1, 2].map((j) => r[0][j] * d[0] + r[1][j] * d[1] + r[2][j] * d[2]);
  const nx = (F / ASPECT) * x1 / -z2;
  const ny = F * y2 / -z2;
  const nz = ((webgpu ? A_GPU : A_GL) * z2 + (webgpu ? B_GPU : B_GL)) / -z2;
  return { u: (nx + 1) / 2, v: (ny + 1) / 2, depth: webgpu ? nz : (nz + 1) / 2 };
};
/** The world point the camera sees at (u, v up) at `dist` metres along its view axis. */
const point = ({ c, yaw, pitch, roll = 0 }, u, v, dist) => {
  const r = rotation(yaw, pitch, roll);
  const q = [(u * 2 - 1) * dist * ASPECT / F, (v * 2 - 1) * dist / F, -dist];
  return [0, 1, 2].map((i) => c[i] + r[i][0] * q[0] + r[i][1] * q[1] + r[i][2] * q[2]);
};

const PREV = cam([0, 2, 0], 0, 0);
const GRID = [];
for (const u of [0.05, 0.3, 0.5, 0.8, 0.97]) for (const v of [0.05, 0.4, 0.5, 0.9]) GRID.push([u, v]);

// `reproject` takes and gives y-down uv (the shader's `screenUV`); the pinhole above is y up, so a pixel
// (u, v up) is handed over as (u, 1 - v) and its vector's y is the pinhole's, negated.
/** The analytic vector, in y-down pixels, of the pixel (u, v up) of `now` against `before` for a point
 * at `dist`. */
function analytic(before, now, u, v, dist, webgpu) {
  const p = point(now, u, v, dist);
  const was = see(before, p, webgpu);
  return [(was.u - u) * W, -(was.v - v) * H];
}
function worst(before, now, dist, webgpu) {
  let bad = 0;
  const out = [0, 0];
  for (const [u, v] of GRID) {
    const p = point(now, u, v, dist);
    const depth = see(now, p, webgpu).depth;
    reproject([u, 1 - v], depth, now.inv, before.vp, out, webgpu);
    const want = analytic(before, now, u, v, dist, webgpu);
    bad = Math.max(bad, Math.abs(out[0] * W - want[0]), Math.abs(out[1] * H - want[1]));
  }
  return bad;
}

ok('reproject_matches_a_known_camera_move', () => {
  const dolly = cam([0, 2, -1.5], 0, 0);
  const yaw = cam([0, 2, 0], 0.04, 0);
  const both = cam([0.3, 2.2, -0.8], -0.03, 0.02);
  // the vertical moves, where the y sign shows: a pitch, a rise, a roll (a mirror-symmetric move hides it)
  const pitch = cam([0, 2, 0], 0, 0.03);
  const rise = cam([0, 2.3, 0], 0, 0);
  const roll = cam([0, 2, 0], 0, 0, false, 0.05);
  const shot = cam([1, 2.6, -0.5], 0.05, -0.04, false, 0.03);
  for (const webgpu of [false, true]) {
    const before = cam([0, 2, 0], 0, 0, webgpu);
    for (const dist of [2, 9, 60, 300]) {
      for (const [name, c] of [['dolly', dolly], ['yaw', yaw], ['both', both],
        ['pitch', pitch], ['rise', rise], ['roll', roll], ['shot', shot]]) {
        const now = cam(c.c, c.yaw, c.pitch, webgpu, c.roll);
        const bad = worst(before, now, dist, webgpu);
        near(bad, 0, 0.5, `${name} at ${dist} m (${webgpu ? 'webgpu' : 'webgl'} depth)`);
      }
    }
  }
  // a dolly moves near things more than far ones; a still camera moves nothing
  const out = [0, 0];
  reproject([0.9, 0.5], see(dolly, point(dolly, 0.9, 0.5, 3)).depth, dolly.inv, PREV.vp, out);
  const nearV = Math.hypot(out[0] * W, out[1] * H);
  reproject([0.9, 0.5], see(dolly, point(dolly, 0.9, 0.5, 80)).depth, dolly.inv, PREV.vp, out);
  assert.ok(nearV > 4 * Math.hypot(out[0] * W, out[1] * H), 'a near point moves more than a far one');
  reproject([0.3, 0.6], 0.97, PREV.inv, PREV.vp, out);
  near(Math.hypot(out[0] * W, out[1] * H), 0, 1e-2, 'a still camera');
});

ok('far_depth_moves_with_rotation_only', () => {
  const out = [0, 0];
  const dolly = cam([4, 3, -9], 0, 0);
  const yaw = cam([0, 2, 0], 0.05, -0.01);
  for (const [u, v] of GRID) {
    // the far plane: a dolly moves nothing, a rotation moves the picture as it would a point at infinity
    reproject([u, 1 - v], 1, dolly.inv, PREV.vp, out);
    near(Math.hypot(out[0] * W, out[1] * H), 0, 0.05, `a dolly at the far plane (${u}, ${v})`);
    reproject([u, 1 - v], 1, yaw.inv, PREV.vp, out);
    const want = analytic(PREV, yaw, u, v, 1e7, false);
    near(out[0] * W, want[0], 0.5, `a yaw at the far plane, x (${u}, ${v})`);
    near(out[1] * H, want[1], 0.5, `a yaw at the far plane, y (${u}, ${v})`);
  }
  // the rotation's smear is the same for every depth (nothing to parallax): the far plane's equals a
  // nearer point's
  const ahead = [0, 0];
  const mid = [0, 0];
  reproject([0.8, 0.3], 1, yaw.inv, PREV.vp, ahead);
  reproject([0.8, 0.3], see(yaw, point(yaw, 0.8, 0.7, 20)).depth, yaw.inv, PREV.vp, mid);
  near(ahead[0] * W, mid[0] * W, 0.6, 'a pure rotation moves every depth alike');
});

ok('blocks_share_one_vector', () => {
  assert.equal(BLOCK, 16);
  assert.equal(blockOf(0, 16), 8);
  assert.equal(blockOf(15.9, 16), 8);
  assert.equal(blockOf(16, 16), 24);
  assert.equal(blockOf(1279, 16), 1272);
  const now = cam([0, 2, -1], 0.02, 0);
  // a scene with an edge inside a block and a slope: the depth at a uv
  const depthAt = (u, v) => see(now, point(now, u, v, u < 0.5 ? 4 : 30 + 20 * v)).depth;
  const first = [0, 0];
  const got = [0, 0];
  for (const [bx, by] of [[0, 0], [10, 20], [39, 25], [79, 49]]) {
    blockVector(bx * 16 + 1, by * 16 + 1, W, H, 16, depthAt, now.inv, PREV.vp, first);
    for (const [dx, dy] of [[0, 0], [15, 0], [0, 15], [7, 9], [15, 15]]) {
      blockVector(bx * 16 + dx, by * 16 + dy, W, H, 16, depthAt, now.inv, PREV.vp, got);
      assert.deepEqual(got, first, `pixel (${bx * 16 + dx}, ${by * 16 + dy}) shares its block's vector`);
    }
  }
  // the vector is the one of the centre pixel, read at the centre
  const c = [0, 0];
  blockVector(100, 100, W, H, 16, depthAt, now.inv, PREV.vp, c);
  const u = blockOf(100, 16) / W;
  const v = blockOf(100, 16) / H;
  const want = [0, 0];
  reproject([u, v], depthAt(u, v), now.inv, PREV.vp, want);
  near(c[0], want[0], 1e-9, 'x');
  near(c[1], want[1], 1e-9, 'y');
  // two blocks with different depths differ
  const a = [0, 0];
  const b = [0, 0];
  blockVector(8 * 16, 400, W, H, 16, depthAt, cam([0, 2, -1.5], 0, 0).inv, PREV.vp, a);
  blockVector(60 * 16, 400, W, H, 16, depthAt, cam([0, 2, -1.5], 0, 0).inv, PREV.vp, b);
  assert.notDeepEqual(a, b);
});

ok('envelope_snap_and_ease', () => {
  const out = { hold: 0, bleed: 0 };
  const e = (age, dur, how) => ({ ...driftEnvelope(age, dur, how, out) });
  // snap: the old picture stays whole until its downbeat, then is gone in one frame
  near(e(0, 6, 'snap').hold, 1, 1e-9, 'snap at 0');
  near(e(5.99, 6, 'snap').hold, 1, 1e-9, 'snap just before');
  near(e(6, 6, 'snap').hold, 0, 1e-9, 'snap on its end');
  near(e(9, 6, 'snap').hold, 0, 1e-9, 'snap after');
  // ease: whole until the last second, then out over it
  near(e(5, 6, 'ease').hold, 1, 1e-9, 'ease a second before');
  near(e(5.5, 6, 'ease').hold, 0.5, 1e-6, 'ease half way');
  near(e(6, 6, 'ease').hold, 0, 1e-9, 'ease on its end');
  const e2 = e(0.3, 0.6, 'ease');
  assert.ok(e2.hold > 0 && e2.hold < 1, 'a drift under a second eases over all of it');
  // the new picture bleeds in as the drift ages, never goes back, and ends with it
  let last = -1;
  for (let age = 0; age < 6; age += 0.25) {
    const { bleed } = e(age, 6, 'snap');
    assert.ok(bleed >= last - 1e-12 && bleed >= 0 && bleed <= 1, `bleed ${bleed} at ${age}`);
    last = bleed;
  }
  near(e(0, 6, 'snap').bleed, 0, 1e-9, 'no bleed at the start');
  assert.ok(e(5.9, 6, 'snap').bleed > 0.1, 'bleed has risen by the end');
  near(e(6, 6, 'snap').bleed, 0, 1e-9, 'resolved: no bleed');
  // holds stay in range for any age and a nonsense length; the same object comes back (no allocation)
  for (const age of [-1, 0, 1e9, NaN]) for (const dur of [0, 0.2, 6]) {
    const r = driftEnvelope(age, dur, 'ease', out);
    assert.equal(r, out);
    assert.ok(r.hold >= 0 && r.hold <= 1 && r.bleed >= 0 && r.bleed <= 1, `${age} ${dur}`);
  }
  assert.ok(driftEnvelope(1, 6, 'snap').hold === 1, 'without `out` an object is made');
});

ok('a_pitch_and_a_rise_have_the_sign_of_the_screen', () => {
  // the camera tips up (or rises): the old picture's place is higher on the screen, a negative y-down vector
  const out = [0, 0];
  const up = cam([0, 2, 0], 0, 0.03);
  const p = point(up, 0.5, 0.5, 9);
  reproject([0.5, 0.5], see(up, p).depth, up.inv, PREV.vp, out);
  assert.ok(out[1] * H < -20, `a pitch up: the old picture comes from above (${out[1] * H} px)`);
  const high = cam([0, 2.3, 0], 0, 0);
  reproject([0.5, 0.5], see(high, point(high, 0.5, 0.5, 9)).depth, high.inv, PREV.vp, out);
  assert.ok(out[1] * H < -20, `a rise: the old picture comes from above (${out[1] * H} px)`);
});

ok('a_camera_jump_is_told_from_a_move', () => {
  assert.equal(cameraJumped(0.2, 0.04), false, 'a frame of ordinary motion');
  assert.equal(cameraJumped(JUMP_M, JUMP_RAD), false, 'the threshold itself');
  assert.equal(cameraJumped(40, 0), true, 'a teleport');
  assert.equal(cameraJumped(0, Math.PI / 2), true, 'a cut to another heading');
  assert.equal(cameraJumped(NaN, 0), true, 'a nonsense move is not trusted');
  // a fast flight, 84 metres a second, at 15 and at 10 pictures a second (a step is a tenth of a second at most)
  for (const seconds of [1 / 15, 0.1]) {
    assert.equal(cameraJumped(84 * seconds, 0, seconds), false, `a flight on a slow page, ${seconds}`);
  }
  assert.equal(cameraJumped(8.4, 0, 1 / 30), true, 'as far in one picture of a page that keeps up is a cut');
  assert.equal(cameraJumped(40, 0, 0.1), true, 'a teleport on a slow page');
  assert.equal(cameraJumped(JUMP_M, 0, -3), false, 'a drift that begins anew: the age runs back');
});

ok('a_fast_flight_moves_the_held_picture_at_any_rate_of_pictures', () => {
  for (const rate of [60, 15, 10]) {
    const held = Object.assign([0, 1].map(() => ({ width: W, height: H })), { capture: () => true, swap() {} });
    const camera = { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 5, 0, 1] } };
    const S = new Proxy({ uniform: (value) => ({ value }) }, { get: (t, k) => t[k] ?? quiet() });
    const stage = createDriftStage({
      T: quiet(), S, renderer: quiet(), held, uniforms: quiet(), sceneAt: quiet(), depthTex: quiet(), camera,
    });
    const V = { drift: { on: true, age: 0, dur: 4, k: 1, resolve: 'snap', capture: true } };
    const fly = (metres) => {
      camera.matrixWorld.elements[14] -= metres;
      stage.update(V);
      stage.render();
      V.drift.capture = false;
      V.drift.age += 1 / rate;
    };
    fly(0);
    assert.equal(stage.passes, 0, 'the first picture is kept, not moved');
    for (let i = 0; i < 6; i++) fly(84 / rate);
    assert.equal(stage.passes, 6, `84 metres a second at ${rate} pictures a second`);
    fly(40);
    assert.equal(stage.passes, 6, `a cut at ${rate} pictures a second leaves it where it is`);
    fly(84 / rate);
    assert.equal(stage.passes, 7, 'and the next one moves it again');
  }
});

ok('a_stage_with_held_but_no_depth_throws', () => {
  const S = { uniform: (value) => ({ value }) };
  assert.equal(createDriftStage({ S }).passes, 0, 'no held: the neutral stage');
  assert.throws(() => createDriftStage({ S, held: [] }), /depth/, 'held without depth is a wiring break');
});

ok('the_stage_is_pure', () => {
  const src = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/tsl/drift.js', import.meta.url), 'utf8');
  for (const word of ['Math.random', 'Date.now', 'performance.now']) assert.ok(!src.includes(word), word);
});

console.log(`voidgarden-drift: ${n} cases ok`);
