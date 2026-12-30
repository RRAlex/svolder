/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's seams (themes/voidgarden/tsl/seam.js): the VJ's `sweep` and the drop's colour front, worked out
// over plain numbers (fixtures/tsl-numbers.mjs) pixel by pixel. What crosses the picture is the picture, bent and in the colours of
// the two sides, never a white light over it; its edge is torn and lives; nothing is drawn at rest; the layer hands it the colours
// of the scene that was left and of the one on show, and copies the picture only while a seam is on the screen.
// Run: node voidgarden-seam.mjs [part of a case's name]. `VG_THEME` points it at another copy of the theme (an old one, to see a case red).
import assert from 'node:assert/strict';
import { read, words } from './fixtures/tsl-numbers.mjs';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const { okLater: ok } = cases(process.argv[2]);

const { FLASH_NAMES, BODIES, createFlashMaterial, levelOf } = await load('tsl/flash.js');
const seam = await load('tsl/seam.js').catch(() => null);
const { flashLayer } = await load('layers/flash.js');
const { createV } = await load('vj/state.js');
const T = await import(new URL('vendor/three.webgpu.js', THEME));
const S = await import(new URL('vendor/three.tsl.js', THEME));

const ASPECT = 16 / 9;
const OLD = [0.1, 0.35, 0.9];
const NEW = [0.95, 0.3, 0.1];
const fr = (x) => x - Math.floor(x);
const fields = seam?.createFields(T);
let written = '';
/** The rows of the line's shape worked out for this moment (once for all its pixels). */
function rows(name, rowsOf) {
  if (written === name) return;
  written = name;
  rowsOf();
}
/** A texture's four numbers at a place, between its texels as the card has them. */
function texel(texture, uv) {
  const { data, width, height } = texture.image;
  const [u, v] = read(uv);
  const number = texture.type === T.HalfFloatType ? T.DataUtils.fromHalfFloat : (x) => x / 255;
  const along = (i, n) => (texture.wrapS === T.RepeatWrapping ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i)));
  const [x, y] = [u * width - 0.5, v * height - 0.5];
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const at4 = (a, b, c) => number(data[(along(b, height) * width + along(a, width)) * 4 + c]);
  return [0, 1, 2, 3].map((c) => (at4(i, j, c) * (1 - x + i) + at4(i + 1, j, c) * (x - i)) * (1 - y + j)
    + (at4(i, j + 1, c) * (1 - x + i) + at4(i + 1, j + 1, c) * (x - i)) * (y - j));
}
/** The shader's words at one place of the screen. */
const at = (x, y) => ({
  ...words,
  screenUV: words.vec2(x, y),
  smoothstep: (a, b, v) => {
    const [p, q] = [read(a)[0], read(b)[0]];
    return words.vec4(...read(v).map((c) => { const t = Math.min(1, Math.max(0, (c - p) / (q - p))); return t * t * (3 - 2 * t); })).x;
  },
  clamp: (v, a, b) => words.max(words.min(v, b), a),
  texture: (texture, uv) => ({ level: () => words.vec4(...texel(texture, uv)) }),
});
const GREY = () => [0.3, 0.3, 0.3];
/** The picture `under` (a function of a place) with the sweep over it at the share `p` of its length, at one pixel. */
function swept(x, y, p, { under = GREY, time = 3, seed = 0.2, level = 1, beat = 0 } = {}) {
  const K = at(x, y);
  if (!seam) { // the sweep as a body of light
    const u = { colA: words.vec3(...NEW), colB: words.vec3(...OLD), time: words.float(time) };
    const { rgb, alpha } = BODIES.sweep({ S: K, u, uniforms: { phase: words.float(p), seed: words.float(seed), res: words.vec2(ASPECT, 1) } });
    const cover = read(alpha)[0] * level;
    return { rgb: under(x, y).map((v, i) => Math.min(1, v + read(rgb)[i] * cover)), cover };
  }
  rows(`sweep ${seed} ${time}`, () => fields.write(seam.ROWS.sweep, -0.5, 0.5, seed * 97, time));
  const kit = seam.seamKit({
    S: K, fields, time: words.float(time), res: words.vec2(ASPECT, 1), read: (uv) => words.vec3(...under(...read(uv))),
  });
  const { lean, bow } = seam.leanOf(seed);
  const { light, cover } = kit.sweep({
    at: words.float(seam.strideOf(p) * 1.36 - 0.18), dir: words.float(1), lean: words.float(lean), bow: words.float(bow),
    beat: words.float(beat), old: words.vec3(...OLD), fresh: words.vec3(...NEW), level: words.float(level),
  });
  const c = read(cover)[0];
  return { rgb: under(x, y).map((v, i) => Math.min(1, read(light)[i] + v * (1 - c))), cover: c };
}
/** The picture with the front over it, `r` from a horizon at the middle. */
function fronted(x, y, r, { under = GREY, time = 3, level = 1 } = {}) {
  const apart = seam.apartOf(r);
  rows(`front ${r} ${time}`, () => {
    fields.write(seam.ROWS.above, apart - ASPECT / 2, apart + ASPECT / 2, 23, time);
    fields.write(seam.ROWS.below, -apart - ASPECT / 2, -apart + ASPECT / 2, 23, time);
  });
  const kit = seam.seamKit({
    S: at(x, y), fields, time: words.float(time), res: words.vec2(ASPECT, 1), read: (uv) => words.vec3(...under(...read(uv))),
  });
  const { light, cover } = kit.front({
    horizon: words.float(0.5), r: words.float(r), squeeze: words.float(0.14), beat: words.float(0), old: words.vec3(...OLD), fresh: words.vec3(...NEW), level: words.float(level),
  });
  const c = read(cover)[0];
  return { rgb: under(x, y).map((v, i) => Math.min(1, read(light)[i] + v * (1 - c))), cover: c };
}
const across = (f, steps = 240) => Array.from({ length: steps + 1 }, (_, i) => f(i / steps));

await ok('the_sweep_never_lays_white_over_the_picture', async () => {
  // between two beats, over a middling grey: no pixel of it goes near white, and what it covers has a colour
  let coloured = 0;
  let covered = 0;
  for (const p of [0.2, 0.45, 0.7]) {
    for (const y of [0.1, 0.35, 0.6, 0.9]) {
      for (const { rgb, cover } of across((x) => swept(x, y, p))) {
        assert.ok(Math.min(...rgb) < 0.6, `at ${p}, row ${y}: ${rgb.map((v) => v.toFixed(2))} is near white`);
        if (cover < 0.8) continue;
        covered++;
        if (Math.max(...rgb) - Math.min(...rgb) > 0.12) coloured++;
      }
    }
  }
  assert.ok(covered > 60 && coloured > covered * 0.75, `what it covers has the scenes' colours (${coloured} of ${covered})`);
});

await ok('in_a_white_flash_the_picture_stays_white_and_its_colours_come_back_with_the_picture', async () => {
  // the flash of a drop: where the picture under it is next to white the glass takes no colour, so no flat patch of it stands in the white
  const white = () => [1, 0.98, 0.96];
  const pale = (v) => () => [v, v, v];
  const spread = (rgb) => Math.max(...rgb) - Math.min(...rgb);
  for (const [draw, name] of [[(x, y, o) => swept(x, y, 0.45, o), 'sweep'], [(x, y, o) => fronted(y, 0.5 + x / 2, 0.22, o), 'front']]) {
    let covered = 0;
    let mid = 0;
    let least = 0;
    for (const y of across((v) => v, 8)) {
      for (const x of across((v) => v, 160)) {
        const lit = draw(x, y, { under: white });
        assert.ok(Math.min(...lit.rgb) > 0.86, `${name} at ${x}, ${y}: ${lit.rgb.map((v) => v.toFixed(2))} in the white`);
        if (lit.cover < 0.9) continue;
        covered++;
        mid += spread(draw(x, y, { under: pale(0.5) }).rgb);
        least += spread(draw(x, y, { under: pale(0.8) }).rgb);
      }
    }
    assert.ok(covered > 40, `${name}: it is there (${covered})`);
    assert.ok(mid / covered > 0.15, `${name}: over a middling picture it is as coloured as ever (${(mid / covered).toFixed(2)})`);
    assert.ok(least / covered > 0.05 && least < mid, `${name}: over a bright one it still has some (${(least / covered).toFixed(2)})`);
  }
});

await ok('it_shows_the_picture_under_it_bent_out_of_place', async () => {
  // stripes across the way it goes: inside the glass they are seen, and not where they stand
  const stripes = (x) => { const v = fr(x * 24) < 0.5 ? 0.1 : 0.7; return [v, v, v]; };
  let same = 0;
  let moved = 0;
  for (const y of [0.2, 0.5, 0.8]) {
    for (const [i, one] of across((x) => swept(x, y, 0.45, { under: stripes })).entries()) {
      if (one.cover < 0.9) continue;
      const bright = Math.max(...one.rgb) > 0.45;
      if (bright === stripes(i / 240)[0] > 0.45) same++; else moved++;
    }
  }
  assert.ok(moved > 12 && same > 12, `stripes seen through it: ${moved} out of place, ${same} in place`);
});

await ok('ahead_of_its_middle_are_the_colours_that_go_and_behind_it_those_that_come', async () => {
  for (const [draw, name] of [[(x, y) => swept(x, y, 0.45), 'sweep'], [(x, y) => fronted(y, 0.5 + x / 2, 0.22), 'front']]) {
    let ahead = 0;
    let behind = 0;
    for (const y of across((v) => v, 16)) {
      const inside = across((x) => ({ x, ...draw(x, y) }), 480).filter((o) => o.cover > 0.85);
      assert.ok(inside.length > 4, `${name}: the row ${y} is crossed`);
      const third = Math.max(1, Math.floor(inside.length / 3));
      const blue = (list) => list.reduce((sum, { rgb }) => sum + rgb[2] - rgb[0], 0) / list.length;
      ahead += blue(inside.slice(-third));
      behind += blue(inside.slice(0, third));
    }
    assert.ok(ahead > 0 && behind < 0, `${name}: old ahead (${ahead.toFixed(2)}), new behind (${behind.toFixed(2)})`);
  }
});

await ok('its_edge_is_torn_and_lives', async () => {
  const edge = (y, time) => { let last = 0; for (const [i, o] of across((x) => swept(x, y, 0.45, { time }), 480).entries()) if (o.cover > 0.5) last = i / 480; return last * ASPECT; };
  const rows = across((y) => y, 40);
  const { lean, bow } = seam.leanOf(0.2);
  const straight = (y) => (y - 0.5) * lean + (y - 0.5) ** 2 * bow;
  const line = (time) => rows.map((y) => edge(y, time) - straight(y));
  const [now, later] = [line(3), line(4)];
  assert.ok(Math.max(...now) - Math.min(...now) > 0.05, 'it is no straight line');
  const steps = now.slice(1).map((v, i) => Math.abs(v - now[i]));
  assert.ok(steps.filter((s) => s > 0.004).length > 12, 'from hand to hand of it too');
  assert.ok(now.some((v, i) => Math.abs(v - later[i]) > 0.02), 'and a second later it has another shape');
});

await ok('at_rest_and_far_from_its_line_nothing_is_drawn', async () => {
  for (const y of [0.1, 0.5, 0.9]) {
    for (const o of across((x) => swept(x, y, 0.45, { level: 0 }), 60)) assert.deepEqual([o.cover, ...o.rgb], [0, ...GREY()]);
  }
  const far = swept(0.02, 0.5, 0.95);
  assert.equal(far.cover, 0, 'long passed, it covers nothing');
});

await ok('the_front_leaves_the_horizon_as_one_line_and_goes_both_ways', async () => {
  for (const r of [0.02, 0.1, 0.16, 0.22, 0.3]) {
    for (const x of across((v) => v, 24)) {
      const [over, under] = [fronted(x, 0.5 - 1e-4, r), fronted(x, 0.5 + 1e-4, r)];
      for (let i = 0; i < 3; i++) assert.ok(Math.abs(over.rgb[i] - under.rgb[i]) < 0.03, `${r} away: no cut on the horizon at ${x}`);
    }
  }
  for (const r of [0.15, 0.3]) {
    for (const side of [-1, 1]) {
      const rows = across((v) => v, 200).filter((v) => across((x) => x, 12).some((x) => fronted(x, 0.5 + side * v * 0.5, r).cover > 0.5)).map((v) => v * 0.5);
      const middle = rows.reduce((a, b) => a + b, 0) / rows.length;
      assert.ok(Math.abs(middle - r) < 0.12, `${side < 0 ? 'above' : 'below'} the horizon it stands near ${r} (${middle.toFixed(2)})`);
    }
  }
});

await ok('the_sweep_is_thrown_on_by_each_beat_and_the_front_is_gone_when_the_wave_is', async () => {
  const { strideOf, frontLevel, SEAM } = seam;
  assert.ok(strideOf(0) === 0 && Math.abs(strideOf(1) - 1) < 1e-9);
  let was = 0;
  for (const p of across((v) => v, 400)) { const now = strideOf(p); assert.ok(now >= was - 1e-12, 'it never goes back'); was = now; }
  for (let b = 0; b < SEAM.beats; b++) {
    const from = b / SEAM.beats;
    assert.ok(strideOf(from + 0.05) - strideOf(from) > 1.5 * (strideOf(from + 0.24) - strideOf(from + 0.19)), `beat ${b} throws it on`);
  }
  assert.equal(frontLevel(null), 0);
  assert.equal(frontLevel(0), 0);
  assert.equal(frontLevel(1), 0);
  assert.equal(frontLevel(0.5), 1);
  assert.ok(levelOf('sweep', 0.5) === 1 && !BODIES.sweep && FLASH_NAMES.includes('sweep'), 'the sweep is still a pattern, and lays no light of its own');
});

/** The real layer on a stand-in renderer with a canvas, `log` its draws. */
function rig() {
  const log = [];
  const renderer = {
    autoClear: true, toneMapping: 0, outputColorSpace: 'srgb', getDrawingBufferSize: (v) => v.set(1280, 800), render() {}, getCanvasTarget: () => ({ isCanvasTarget: true, name: 'canvas' }),
  };
  const colour = (hex) => { const c = S.uniform(new T.Color(hex)); c.old = S.uniform(new T.Color('#204080')); return c; };
  const u = { time: S.uniform(0), colA: colour('#ff7a4d'), colB: colour('#4d7aff'), colAccent: colour('#ffd24d') };
  const ctx = {
    T, S, gpu: { renderer }, u, hero: null, front: { k: null, horizon: 0.5, r: 10 },
  };
  const layer = flashLayer(ctx);
  const was = T.QuadMesh.prototype.render;
  T.QuadMesh.prototype.render = function render() { log.push(this.material.name); };
  const V = createV();
  const frame = (dt = 0.05) => { layer.update({ dt, vj: V, camera: null, looping: true }); log.length = 0; layer.over(); return [...log]; };
  layer.build(1);
  Object.assign(V.hit, { kind: 'blinders', age: 0.9, dur: 2, k: 1, seed: 1 });
  frame();
  V.hit.kind = null;
  frame();
  return { ctx, layer, V, frame, done() { T.QuadMesh.prototype.render = was; } };
}

await ok('the_picture_is_copied_each_frame_of_a_seam_and_on_no_other', async () => {
  const r = rig();
  assert.deepEqual(r.frame(), [], 'at rest nothing is drawn');
  Object.assign(r.V.hit, { kind: 'sweep', age: 0.9, dur: 2, k: 1, seed: 300 });
  for (let i = 0; i < 3; i++) assert.deepEqual(r.frame(), ['vg-flash-capture', 'vg-flash'], 'the sweep: the copy, then the seam');
  assert.equal(r.layer.state.captured, 0, 'none of them is a held picture');
  Object.assign(r.V.hit, { kind: 'blinders', age: 0.05, seed: 301 });
  assert.deepEqual(r.frame(), ['vg-flash'], 'another pattern copies nothing');
  r.V.hit.kind = null;
  Object.assign(r.ctx.front, { k: 0.4, horizon: 0.45, r: 0.2 });
  assert.deepEqual(r.frame(), ['vg-flash-capture', 'vg-flash'], 'the drop\'s front alone is drawn');
  assert.ok(r.layer.state.seam > 0.9);
  r.ctx.env = { exposure: { value: 0 } };
  assert.deepEqual(r.frame(), [], 'where the picture is black before a drop the front is not seen');
  r.ctx.env = null;
  Object.assign(r.ctx.front, { k: null, r: 10 });
  assert.deepEqual(r.frame(), []);
  r.V.level = 0;
  Object.assign(r.ctx.front, { k: 0.4, r: 0.2 });
  assert.deepEqual(r.frame(), [], 'Still has none');
  r.done();
});

await ok('the_sweep_comes_from_the_scene_that_was_left_for_a_while_and_then_from_the_scenes_own_second_colour', async () => {
  const r = rig();
  const got = r.layer.uniforms.seam;
  const hex = (v) => new T.Color().setRGB(v.value.x, v.value.y, v.value.z, T.LinearSRGBColorSpace).convertSRGBToLinear().getHexString();
  Object.assign(r.V.warp, { kind: 'cut' });
  r.frame();
  r.ctx.u.colA.value.set('#33dd88');
  r.frame();
  r.V.warp.kind = null;
  r.frame();
  Object.assign(r.V.hit, { kind: 'sweep', age: 0.9, dur: 2, k: 1, seed: 300 });
  r.frame();
  assert.equal(hex(got.from), 'ff7a4d', 'from the old scene\'s colour');
  assert.equal(hex(got.to), '33dd88', 'to the new one\'s');
  r.V.hit.kind = null;
  for (let i = 0; i < 80; i++) r.frame(0.1);
  Object.assign(r.V.hit, { kind: 'sweep', age: 0.9, dur: 2, k: 1, seed: 301 });
  r.frame();
  assert.equal(hex(got.from), '4d7aff', 'long after it, between the scene\'s own two');
  r.V.hit.kind = null;
  Object.assign(r.ctx.front, { k: 0.4, r: 0.2 });
  r.frame();
  assert.equal(hex(got.frontFrom), '204080', 'the front comes from the colours before the drop');
  r.done();
});

await ok('the_material_builds_with_the_real_words_and_without_a_copy_draws_no_seam', async () => {
  const u = { time: S.uniform(0), colA: S.uniform(new T.Color()), colB: S.uniform(new T.Color()) };
  const frozen = new T.FramebufferTexture();
  const made = createFlashMaterial({ T, S, u, frozen });
  assert.ok(made.material.fragmentNode && made.uniforms.seam.levels);
  assert.ok(createFlashMaterial({ T, S, u }).material.fragmentNode);
});

console.log(`${n} cases`);
