/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's palette engine (themes/voidgarden/palette.js, tsl/lib.js setUniforms): OKLab
// k-means clusters of a cover, the base / secondary / accent roles and their bounds, the harmony offsets, the
// seeded palette without a cover, covers of every bad kind (none, grey, one colour, a failed load, a 4000 px
// image: never NaN, never out of gamut), determinism, and the uniforms the layers read.
// Run: node voidgarden-palette.mjs
import assert from 'node:assert/strict';
import {
  ACCENT_L, BASE_L, HEX, PALETTES, SECONDARY_L, SPLIT_OFFSET, SECONDARY_OFFSET,
  PAL_WORDS, clustersOf, forcedPalette, fromCover, harmonyFor, hexesOf, oklchHex, palette, paletteOf, seeded,
} from '../../../bins/svolderd/web/themes/voidgarden/palette.js';
import { mulberry } from '../../../bins/svolderd/web/themes/voidgarden/rng.js';
import * as T from '../../../bins/svolderd/web/themes/voidgarden/vendor/three.core.js';
import { debugOf } from '../../../bins/svolderd/web/themes/voidgarden/debug.js';
import { createLib } from '../../../bins/svolderd/web/themes/voidgarden/tsl/lib.js';
import { createWave } from '../../../bins/svolderd/web/themes/voidgarden/wave.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);

/** An independent OKLCH of `#rrggbb` (the test's own matrices from the published OKLab definition). */
function oklchOf(text) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(text.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}
const hueGap = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const HEXRE = /^#[0-9a-f]{6}$/;

/** A 32x32 RGBA cover: `colourAt(x, y)` is `[r, g, b, a?]`. */
const cover = (colourAt, size = 32) => {
  const px = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a = 255] = colourAt(x, y);
      px.set([r, g, b, a], (y * size + x) * 4);
    }
  }
  return px;
};
const RED = [210, 40, 50];
const BLUE = [40, 70, 220];
const GREEN = [50, 200, 70];
const YELLOW = [235, 200, 30];

/** Every number of a roles object is finite and its colours are inside the sRGB gamut and the role ranges. */
function assertRoles(roles, label) {
  for (const role of ['base', 'secondary', 'accent']) {
    const [L, C, h] = roles[role];
    assert.ok(Number.isFinite(L) && Number.isFinite(C) && Number.isFinite(h), `${label} ${role} finite`);
    assert.ok(L >= 0 && L <= 1 && C >= 0 && C <= 0.4 && h >= 0 && h < 360, `${label} ${role} bounds ${L} ${C} ${h}`);
  }
  assert.ok(roles.base[0] >= BASE_L[0] - 1e-9 && roles.base[0] <= BASE_L[1] + 1e-9, `${label} base L ${roles.base[0]}`);
  assert.ok(Math.abs(roles.secondary[0] - SECONDARY_L) < 1e-9 && Math.abs(roles.accent[0] - ACCENT_L) < 1e-9, label);
}
function assertHexes(hexes, label) {
  assert.equal(hexes.length, 6, label);
  for (const h of hexes) assert.ok(HEXRE.test(h), `${label} ${h}`);
}

ok('a_two_colour_cover_has_those_clusters_by_weight_and_the_base_is_the_larger_hue_very_dark', () => {
  const clusters = clustersOf(cover((x) => (x < 20 ? RED : BLUE)));
  assert.ok(clusters.length >= 2 && clusters.length <= 5, `${clusters.length}`);
  const red = oklchOf('#d22832')[2];
  const blue = oklchOf('#2846dc')[2];
  assert.ok(hueGap(clusters[0].h, red) < 6, `first ${clusters[0].h}`);
  assert.ok(clusters.some((c) => hueGap(c.h, blue) < 6), 'the blue is a cluster');
  assert.ok(Math.abs(clusters.reduce((s, c) => s + c.w, 0) - 1) < 1e-6, 'shares sum to 1');
  const roles = paletteOf(clusters, 'x');
  assertRoles(roles, 'two colour');
  assert.ok(hueGap(roles.base[2], red) < 6, 'the base keeps the dominant hue');
  const flipped = clustersOf(cover((x) => (x < 12 ? RED : GREEN)));
  assert.ok(hueGap(flipped[0].h, oklchOf('#32c846')[2]) < 6, 'the bigger area comes first');
});

ok('weight_is_area_times_chroma_so_a_vivid_small_patch_beats_a_large_dull_one', () => {
  const dull = [120, 110, 112];
  const c = clustersOf(cover((x, y) => (x < 4 && y < 32 ? [255, 30, 30] : dull)));
  assert.ok(hueGap(c[0].h, oklchOf('#ff1e1e')[2]) < 8, `dominant hue ${c[0].h}`);
});

ok('the_base_is_dark_and_the_secondary_and_accent_sit_at_their_lightness_for_every_cover_kind', () => {
  const rng = mulberry(11);
  const covers = {
    two: cover((x) => (x < 16 ? RED : BLUE)),
    dark: cover((x, y) => [10 + (x % 3) * 4, 4, 30 + y]),
    pale: cover((x) => (x < 16 ? [250, 235, 240] : [235, 240, 255])),
    noise: cover(() => [rng() * 255, rng() * 255, rng() * 255]),
    three: cover((x) => (x < 10 ? RED : x < 22 ? GREEN : YELLOW)),
    none: null,
  };
  for (const [name, px] of Object.entries(covers)) {
    for (const harmony of ['analogous', 'split']) {
      const roles = paletteOf(clustersOf(px), `s-${name}`, harmony);
      assertRoles(roles, `${name}/${harmony}`);
    }
    assertHexes(hexesOf(clustersOf(px), name), name);
  }
});

ok('the_hue_offsets_the_secondary_20_to_40_degrees_or_150_on_a_drop_and_the_accent_a_split_complement_for_one_colour', () => {
  const one = clustersOf(cover(() => RED));
  assert.ok(one.length === 1, 'a one-colour cover is one cluster');
  for (let s = 0; s < 40; s++) {
    const a = paletteOf(one, `seed-${s}`, 'analogous');
    const gap = hueGap(a.secondary[2], a.base[2]);
    assert.ok(gap >= SECONDARY_OFFSET[0] - 1e-6 && gap <= SECONDARY_OFFSET[1] + 1e-6, `analogous gap ${gap}`);
    assert.ok(Math.abs(hueGap(a.accent[2], a.base[2]) - SPLIT_OFFSET) < 1e-6, 'one colour: the accent is a split-complement');
    const d = paletteOf(one, `seed-${s}`, 'split');
    assert.ok(Math.abs(hueGap(d.secondary[2], d.base[2]) - SPLIT_OFFSET) < 1e-6, 'drop: the secondary is 150 away');
    assert.ok(hueGap(d.secondary[2], d.accent[2]) > 40, 'the split pair sits on both sides');
  }
});

ok('the_accent_is_the_strongest_other_colour_of_a_colourful_cover', () => {
  const px = cover((x) => (x < 18 ? [60, 90, 140] : x < 26 ? [30, 190, 60] : [250, 40, 60]));
  const c = clustersOf(px);
  const roles = paletteOf(c, 'k');
  const strongest = c.slice(1).reduce((b, k) => (k.C > b.C ? k : b));
  assert.ok(hueGap(roles.accent[2], strongest.h) < 1e-6, `accent ${roles.accent[2]} vs ${strongest.h}`);
  assert.ok(hueGap(roles.accent[2], roles.base[2]) > 25, 'the accent is another hue than the base');
});

ok('harmony_follows_the_section_split_on_drops_analogous_otherwise', () => {
  assert.equal(harmonyFor('drop'), 'split');
  for (const s of ['intro', 'build', 'break', 'groove', '', undefined]) assert.equal(harmonyFor(s), 'analogous');
  const h = hexesOf(clustersOf(cover((x) => (x < 20 ? RED : BLUE))), 'a');
  assert.notEqual(h[HEX.secondary], h[HEX.split]);
});

ok('no_cover_grey_one_colour_failed_load_and_a_4000_px_image_never_give_nan_or_off_gamut', () => {
  const grey = cover((x, y) => { const v = (x * 8 + y * 3) % 256; return [v, v, v]; });
  const bad = {
    none: null,
    undef: undefined,
    empty: new Uint8ClampedArray(0),
    short: new Uint8ClampedArray(3),
    grey,
    black: cover(() => [0, 0, 0]),
    white: cover(() => [255, 255, 255]),
    transparent: cover(() => [200, 30, 30, 0]),
    faint: cover((x) => (x < 16 ? [128, 124, 124] : [124, 124, 128])),
    one: cover(() => RED),
    nan: new Float32Array(4096).fill(Number.NaN),
  };
  for (const [name, px] of Object.entries(bad)) {
    const clusters = clustersOf(px);
    const roles = paletteOf(clusters, 'T');
    assertRoles(roles, name);
    assertHexes(hexesOf(clusters, 'T'), name);
    assertHexes(palette(px, { title: 'a', artist: 'b' }), name);
  }
  for (const name of ['none', 'undef', 'empty', 'short', 'grey', 'black', 'white', 'transparent', 'faint']) {
    assert.equal(clustersOf(bad[name]), null, `${name} has no colour`);
    assert.equal(fromCover(bad[name]), null, `${name}: fromCover null`);
  }
  assert.equal(clustersOf(bad.one).length, 1);
  const big = cover((x, y) => (x < 2000 ? (y < 2000 ? RED : BLUE) : (y < 1000 ? GREEN : YELLOW)), 4000);
  const t0 = performance.now();
  const clusters = clustersOf(big);
  const ms = performance.now() - t0;
  assert.ok(clusters && clusters.length >= 3 && clusters.length <= 5, `4000 px clusters ${clusters?.length}`);
  assertRoles(paletteOf(clusters, 'big'), 'big');
  assertHexes(hexesOf(clusters, 'big'), 'big');
  assert.ok(ms < 1500, `a 4000 px cover took ${ms} ms`);
  console.log(`  4000x4000 cover: ${ms.toFixed(1)} ms, ${clusters.length} clusters`);
});

ok('the_lit_colour_keeps_the_covers_chroma_not_the_dark_bases', () => {
  for (const colour of [[230, 30, 50], [40, 60, 240], [230, 40, 200]]) {
    const clusters = clustersOf(cover(() => colour));
    const lit = hexesOf(clusters, 's')[HEX.lit];
    const want = oklchHex(0.76, Math.min(0.2, Math.max(0.11, clusters[0].C)), clusters[0].h);
    assert.equal(lit, want, `a cover of C ${clusters[0].C}: lit ${lit}, the cover's own chroma gives ${want}`);
  }
});

ok('a_large_cover_with_two_halves_gives_two_clusters_whatever_its_width', () => {
  for (const size of [2048, 4096]) {
    const px = cover((x) => (x < size / 2 ? RED : BLUE), size);
    const clusters = clustersOf(px);
    assert.ok(clusters.length === 2, `${size} px: ${clusters.length} clusters`);
    assert.ok(Math.min(clusters[0].w, clusters[1].w) > 0.2, `${size} px: both halves count (${clusters.map((c) => c.w.toFixed(2))})`);
  }
});

ok('the_seeded_palette_is_the_same_for_a_seed_follows_the_same_rules_and_spreads_over_the_hues', () => {
  const hues = new Set();
  for (let i = 0; i < 300; i++) {
    const roles = paletteOf(null, `Track ${i}`);
    assertRoles(roles, `seed ${i}`);
    assert.deepEqual(roles, paletteOf(null, `Track ${i}`));
    assert.deepEqual(seeded(`Track ${i}`, 'The Band'), seeded(`Track ${i}`, 'The Band'));
    hues.add(Math.floor(roles.base[2] / 30));
    assert.ok(Math.abs(hueGap(roles.accent[2], roles.base[2]) - SPLIT_OFFSET) < 1e-6, 'seeded accent is the split-complement');
  }
  assert.equal(hues.size, 12, 'the base hue covers the circle');
  assert.notDeepEqual(paletteOf(null, 'a'), paletteOf(null, 'b'));
  assert.deepEqual(seeded(undefined, undefined), seeded('', ''));
  assert.deepEqual(palette(null, { title: 'S', artist: 'A' }), seeded('S', 'A'));
  assert.deepEqual(palette(cover(() => [90, 90, 90]), { title: 'S', artist: 'A' }), seeded('S', 'A'), 'grey cover = seeded');
  assert.equal(PALETTES.length, 16);
  for (const p of PALETTES) assertHexes(p, 'PALETTES');
});

ok('a_cover_gives_the_same_clusters_and_colours_twice_and_the_scratch_leaks_nothing_between_covers', () => {
  const a = cover((x) => (x < 20 ? RED : BLUE));
  const b = cover((x, y) => ((x + y) % 7 < 3 ? GREEN : YELLOW));
  const first = [clustersOf(a), palette(a, { title: 'q' })];
  clustersOf(b);
  clustersOf(cover(() => RED));
  assert.deepEqual([clustersOf(a), palette(a, { title: 'q' })], first);
  const rng = mulberry(3);
  const noisy = cover(() => [rng() * 255, rng() * 255, rng() * 255]);
  assert.deepEqual(clustersOf(noisy), clustersOf(noisy));
});

ok('oklch_hex_fits_chroma_into_the_gamut_and_survives_garbage', () => {
  for (const hue of [0, 60, 120, 200, 260, 330]) {
    for (const L of [0.12, 0.5, 0.8, 0.95]) {
      const hex = oklchHex(L, 0.4, hue);
      assert.ok(HEXRE.test(hex), hex);
      const [l2] = oklchOf(hex);
      assert.ok(Math.abs(l2 - L) < 0.03, `${hex} L ${l2} vs ${L}`);
    }
  }
  assert.ok(HEXRE.test(oklchHex(Number.NaN, Infinity, undefined)));
  assert.equal(oklchHex(0, 0, 0), '#000000');
  assert.equal(oklchHex(1, 0, 0), '#ffffff');
  const [, c0] = oklchOf(oklchHex(0.7, 0.15, 25));
  assert.ok(Math.abs(c0 - 0.15) < 0.01, 'an in-gamut colour keeps its chroma');
});

/** A lib over three's colours with a stub of the TSL namespace: only the uniform block and `setUniforms`. */
const lib = () => createLib(T, new Proxy({}, {
  get: (_, k) => (k === 'uniform' ? (value) => ({ value }) : () => ({})),
}), 'webgl2');

ok('set_uniforms_writes_cola_colb_and_the_accent_and_base_and_a_drop_turns_the_light_to_the_split_secondary', () => {
  const l = lib();
  const u = l.uniformBlock();
  const hexes = hexesOf(clustersOf(cover((x) => (x < 20 ? RED : BLUE))), 'a');
  l.setUniforms(u, { colRate: 1 }, hexes, 'build');
  const same = (c, hex) => Math.abs(c.r - new T.Color(hex).r) < 1e-9 && Math.abs(c.g - new T.Color(hex).g) < 1e-9;
  assert.ok(same(u.colA.value, hexes[HEX.lit]) && same(u.colB.value, hexes[HEX.secondary]));
  assert.ok(same(u.colAccent.value, hexes[HEX.accent]) && same(u.colBase.value, hexes[HEX.base]));
  l.setUniforms(u, { colRate: 1 }, hexes, 'drop');
  assert.ok(same(u.colA.value, hexes[HEX.split]) && same(u.colB.value, hexes[HEX.lit]), 'the drop turns the light to the split secondary');
  l.setUniforms(u, { colRate: 1 }, hexes, 'break');
  assert.ok(same(u.colB.value, hexes[HEX.secondary]), 'a break goes back');
  // the ease: half a step moves half way
  l.setUniforms(u, { colRate: 0.5 }, hexes, 'drop');
  assert.ok(!same(u.colB.value, hexes[HEX.split]) && !same(u.colB.value, hexes[HEX.secondary]), 'eased');
  // an old two-colour pair still works and the accent and base fall back
  const old = lib().uniformBlock();
  l.setUniforms(old, { colRate: 1 }, ['#ff0000', '#00ff00']);
  assert.ok(same(old.colA.value, '#ff0000') && same(old.colB.value, '#00ff00') && same(old.colAccent.value, '#00ff00'));
  assert.ok(Number.isFinite(old.colBase.value.r));
});

ok('the_pal_debug_word_forces_the_colours_of_a_made_up_cover_for_the_stills', () => {
  for (const kind of PAL_WORDS) {
    assert.equal(debugOf(`?vg-debug=pal:${kind}`).pal, kind);
    assert.deepEqual(debugOf(`?vg-debug=pal:${kind}`).unknown, []);
    assertHexes(forcedPalette(kind, 'seed 7'), kind);
    assert.deepEqual(forcedPalette(kind, 'seed 7'), forcedPalette(kind, 'seed 7'));
  }
  assert.equal(debugOf('?vg-debug=pal:bogus').pal, null);
  assert.equal(forcedPalette('bogus'), null);
  assert.equal(forcedPalette(undefined), null);
  const [dark, mono, colour, none] = PAL_WORDS.map((k) => forcedPalette(k, 'seed 7'));
  assert.equal(new Set([dark[0], mono[0], colour[0], none[0]]).size, 4, 'four different looks');
  assert.ok(hueGap(oklchOf(mono[HEX.accent])[2], oklchOf(mono[HEX.lit])[2]) > 120, 'one colour: split-complement accent');
});

const hueOfLit = (hexes) => oklchOf(hexes[HEX.lit])[2];
/** How far two sets' three bright colours are apart, weighted 60-30-10 (the test's own OKLab). */
const setGap = (p, q) => [0.6, 0.3, 0.1].reduce((sum, w, i) => {
  const [a, b] = [p[i], q[i]].map((hex) => {
    const [L, C, h] = oklchOf(hex);
    return [L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)];
  });
  return sum + w * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}, 0);

const COVERS = {
  one: cover(() => RED),
  two: cover((x) => (x < 20 ? RED : BLUE)),
  three: cover((x) => (x < 14 ? RED : x < 24 ? BLUE : GREEN)),
  neon: cover((x, y) => (y < 24 ? [8, 6, 14] : x < 16 ? [255, 0, 200] : [0, 255, 230])),
  grey: cover(() => [90, 90, 90]),
  black: cover(() => [0, 0, 0]),
  none: null,
};

ok('every_cover_has_five_clearly_different_colourings_and_no_two_scenes_in_a_row_lead_alike', () => {
  for (const [name, px] of Object.entries(COVERS)) {
    for (let t = 0; t < 20; t++) {
      const text = { title: `t${t}`, artist: 'b' };
      const scenes = Array.from({ length: 30 }, (_, n) => palette(px, text, n));
      const looks = [];
      for (const s of scenes) {
        assertHexes(s, name);
        if (looks.every((o) => setGap(s, o) >= 0.05)) looks.push(s);
      }
      assert.ok(looks.length >= 5, `${name} ${t}: ${looks.length} colourings`);
      for (let n = 1; n < scenes.length; n++) {
        const gap = hueGap(hueOfLit(scenes[n]), hueOfLit(scenes[n - 1]));
        assert.ok(gap > 38, `${name} ${t}: scene ${n} leads ${gap} from the one before`);
      }
      assert.deepEqual(palette(px, text, 7), scenes[7], 'pure');
    }
  }
});

ok('a_still_is_the_cover_as_it_is_a_song_starts_with_its_colour_and_the_covers_other_colours_take_the_lead', () => {
  const px = COVERS.three;
  const text = { title: 'a', artist: 'b' };
  assert.deepEqual(palette(px, text), hexesOf(clustersOf(px), 'a\u0000b'));
  assert.ok(hueGap(hueOfLit(palette(px, text, 0)), hueOfLit(palette(px, text))) < 16);
  const hues = Array.from({ length: 40 }, (_, n) => hueOfLit(palette(px, text, n)));
  for (const c of [RED, BLUE, GREEN]) {
    const want = oklchOf(`#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`)[2];
    assert.ok(hues.some((h) => hueGap(h, want) < 20), `${c} leads a scene`);
  }
});

ok('the_drop_wave_waits_for_a_transition_runs_a_bar_and_ends', () => {
  const w = createWave();
  const at = (drop, busy, full = true) => ({ drop, busy, full, bpm: 120 });
  assert.equal(w.step(0.1, at(false, false)).k, null);
  let r = w.step(0.1, at(true, true));
  assert.deepEqual([r.split, r.start, r.k], [false, false, null], 'held behind the transition');
  r = w.step(0.1, at(true, false));
  assert.deepEqual([r.split, r.start, r.k], [true, true, 0]);
  r = w.step(1, at(true, false));
  assert.ok(r.k > 0.49 && r.k < 0.51, `a bar at 120 bpm is 2 s: ${r.k}`);
  r = w.step(1.1, at(true, false));
  assert.deepEqual([r.split, r.k], [true, null]);
  assert.equal(w.step(0.1, at(false, false)).split, false);
  r = w.step(0.1, at(true, false, false));
  assert.deepEqual([r.split, r.start, r.k], [true, false, null], 'Calm and Still ease as before');
  w.step(0.1, at(false, false));
  w.step(0.1, at(true, false));
  w.switched();
  assert.equal(w.step(0.1, at(true, false)).k, null, 'a switch ends a running front');
});

console.log(`${n} ok`);
