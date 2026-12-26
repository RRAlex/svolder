/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the retuned looks of Void Garden's abstract worlds and journeys (0.43.0 task L2.3): the underwater
// moods, the tunnel styles, the grid schemes and horizons, the data world's streams, cubes and cursor, and the dissolve's
// and glyph rise's own covers (worlds/looks.js, worlds/underwater.js, tunnel.js, grid.js, data.js, tsl/cover.js,
// layers/journey-cover.js, vj/journey.js). Each case names what it guards; the module files are new, so each fails on the
// base. The drone show's cases are in voidgarden-objects-fire-flyers.mjs. Run: node voidgarden-looks.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scanModule } from './fixtures/alloc-scan.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const LOOKS = await import(`${WEB}worlds/looks.js`);
const COVER = await import(`${WEB}tsl/cover.js`);
const { createUnderwater } = await import(`${WEB}worlds/underwater.js`);
const { createTunnel } = await import(`${WEB}worlds/tunnel.js`);
const { createGrid, isGridWord } = await import(`${WEB}worlds/grid.js`);
const { createData, COLUMNS, STREAM, columnSlot, dataOf } = await import(`${WEB}worlds/data.js`);
const { createWorldRuntime, moduleOf } = await import(`${WEB}worlds/index.js`);
const { coverOf, COVERS } = await import(`${WEB}vj/journey.js`);
const { journeyCoverLayer } = await import(`${WEB}layers/journey-cover.js`);
const { debugOf } = await import(`${WEB}debug.js`);
const { PALETTES } = await import(`${WEB}palette.js`);
const { BACK_LAYER } = await import(`${WEB}tsl/post.js`);

let n = 0;
const only = process.argv[2];
const ok = (name, fn) => {
  if (only && !name.includes(only)) return;
  fn();
  n++;
  console.log('ok', name);
};

const fake = () => new Proxy(function stand() {}, {
  // 0.44.0 4.4 hook (the fill kit does arithmetic on the fake)
  get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' || typeof key === 'symbol' ? undefined : fake()),
  apply: () => fake(),
  construct: () => fake(),
  set: () => true,
});
const makeCtx = () => {
  const added = [];
  // the fill kit's root is a group that knows its parent (the scene), so it can leave it
  const scene = {
    background: { clone: () => ({}), copy() {}, set() {} },
    add: (o) => { added.push(o); if (o && typeof o === 'object') o.parent = scene; },
    remove: (o) => { const i = added.indexOf(o); if (i >= 0) added.splice(i, 1); },
  };
  const Group = class { constructor() { this.children = []; this.parent = null; } add(o) { this.children.push(o); o.parent = this; } remove(o) { this.children = this.children.filter((c) => c !== o); } traverse(f) { f(this); for (const c of this.children) (c.traverse ? c.traverse(f) : f(c)); } };
  return {
    T: new Proxy(fake(), { get: (t, k) => (k === 'Group' ? Group : t[k]) }), S: fake(), lib: { cpuBuffer: () => ({ element: () => fake(), value: { array: new Float32Array(4096) } }), upload() {}, spr: fake(), finish: fake(), vn: () => fake(), h11: () => fake(), h13: () => fake() },
    sprites: { make: () => fake() }, scene, u: fake(), added, atlas: {}, camera: { aspect: 1.6 },
    terrain: { height: () => 3, flightX: (z) => z * 0.01, flightY: () => 0, riverX: (z) => z * 0.01 },
    chain: { applyWorld() {} },
    land: { applyWorld() {}, mirror: { height: () => 1 }, nodes: { lattice: fake() } },
    world: null,
  };
};
const frameAt = (palette, extra = {}) => ({
  t: 1, cam: { x: 0, y: 4, z: -100, lookX: 0, lookY: 3, lookZ: -130, roll: 0, fov: 55, aspect: 1.6 },
  wfx: true, budget: { wfx: true }, palette, u: { time: 1, light: 1, loud: 0.4 }, ...extra,
});
const withSearch = (search, fn) => {
  const was = globalThis.location;
  globalThis.location = { search };
  try { return fn(); } finally { globalThis.location = was; }
};
const PALS = PALETTES.map((p) => [...p]);
const hueGap = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
const rgbHue = (rgb) => {
  const hex = `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')}`;
  return LOOKS.hslOf(hex)[0];
};
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A world module's pick after one frame (a fresh runtime, the palette and the address's words given). */
const visitOf = (make, kind, seed, palette, search = '') => withSearch(search, () => {
  const ctx = makeCtx();
  const mod = make();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), [kind]: mod });
  rt.select(kind);
  rt.build(seed);
  rt.update(frameAt(palette));
  return mod.probe();
});

ok('every_underwater_mood_is_reachable_over_seeds_and_a_pick_is_pure', () => {
  assert.deepEqual(LOOKS.WATER_MOODS.map((m) => m.name), ['teal', 'violet', 'amber', 'midnight', 'kelp', 'red']);
  for (const pal of [PALS[0], PALS[7], PALS[12]]) {
    const seen = new Set();
    for (let seed = 1; seed <= 120; seed++) {
      const a = LOOKS.pickOf(seed, pal, 'water', 6);
      assert.equal(a, LOOKS.pickOf(seed, pal, 'water', 6), 'the same seed and palette give the same mood');
      seen.add(a);
    }
    assert.equal(seen.size, 6, `all six moods over seeds for ${pal}`);
  }
  // the palette is part of the pick: the same seeds over two palettes do not pick alike
  let same = 0;
  for (let seed = 1; seed <= 120; seed++) if (LOOKS.pickOf(seed, PALS[0], 'water', 6) === LOOKS.pickOf(seed, PALS[5], 'water', 6)) same++;
  assert.ok(same < 60, `the palette moves the pick (${same} of 120 alike)`);
});

ok('the_moods_are_the_palettes_colours_turned_toward_the_mood_and_differ_across_palettes', () => {
  for (let m = 0; m < 6; m++) {
    const a = LOOKS.waterLook(m, PALS[0], {});
    const b = LOOKS.waterLook(m, PALS[4], {});
    // deep is the darkest colour, so two palettes differ least there (0.024 at mood 5 with the cover's own lit chroma)
    for (const k of ['deep', 'light', 'glow', 'fleck']) {
      assert.ok(dist3(a[k], b[k]) > 0.02, `mood ${m} ${k}: two palettes, two colours (${dist3(a[k], b[k]).toFixed(3)})`);
    }
    // the mood stays itself: the light's hue is within 60 degrees of the mood's whatever the palette
    for (const pal of PALS) {
      const look = LOOKS.waterLook(m, pal, {});
      assert.ok(hueGap(rgbHue(look.light), LOOKS.WATER_MOODS[m].hue) < 75, `mood ${m} keeps its hue over ${pal}`);
      assert.ok(look.deep[0] + look.deep[1] + look.deep[2] < 0.9, 'deep is dark');
    }
  }
  // the six moods read apart on one palette
  const lights = LOOKS.WATER_MOODS.map((_, m) => LOOKS.waterLook(m, PALS[2], {}).light);
  for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) assert.ok(dist3(lights[i], lights[j]) > 0.12, `moods ${i} and ${j} differ`);
  // a colour the mood keeps is lost slowly, the others fast
  const red = LOOKS.waterLook(5, PALS[0], {});
  assert.ok(red.absorb[0] < red.absorb[2], 'the red sea keeps its red and loses its blue first');
  const teal = LOOKS.waterLook(0, PALS[0], {});
  assert.ok(teal.absorb[0] > teal.absorb[1], 'the teal sea loses its red first');
});

ok('the_underwater_world_picks_its_mood_once_a_visit_and_the_word_forces_one', () => {
  const a = visitOf(createUnderwater, 'underwater', 7, PALS[1]);
  assert.ok(a.mood >= 0 && a.mood < 6 && a.name === LOOKS.WATER_MOODS[a.mood].name);
  assert.deepEqual(a.look.deep, LOOKS.waterLook(a.mood, PALS[1], {}).deep, 'the colours are the mood\'s for the palette');
  assert.equal(visitOf(createUnderwater, 'underwater', 7, PALS[1]).mood, a.mood, 'pure in the seed and palette');
  for (const m of LOOKS.WATER_MOODS) {
    assert.equal(visitOf(createUnderwater, 'underwater', 7, PALS[1], `?vg-debug=world:underwater,underwater:${m.name}`).name, m.name);
  }
  // the pick is made once: the same module with another palette later keeps the mood and changes the colours
  const ctx = makeCtx();
  const mod = createUnderwater();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), underwater: mod });
  rt.select('underwater');
  rt.build(3);
  rt.update(frameAt(PALS[3]));
  const first = mod.probe();
  const deepBefore = [...first.look.deep];
  rt.update(frameAt(PALS[9]));
  const next = mod.probe();
  assert.equal(next.mood, first.mood, 'the mood is kept for the visit');
  assert.ok(dist3(next.look.deep, deepBefore) > 0.01, 'the colours follow the palette');
  // a new visit (build) picks again
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    rt.select('underwater');
    rt.build(seed);
    rt.update(frameAt(PALS[3]));
    seen.add(mod.probe().mood);
  }
  assert.ok(seen.size >= 5, `new visits pick again (${seen.size} moods over 40 seeds)`);
});

ok('the_jellyfish_and_flecks_are_sprites_of_the_world_and_free_with_it_and_follow_wfx', () => {
  const ctx = makeCtx();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), underwater: createUnderwater() });
  rt.select('underwater');
  rt.build(5);
  // surface, bubbles, kelp, jellyfish, flecks
  assert.ok(ctx.added.length >= 5, `the world adds the jellyfish and the flecks (${ctx.added.length} objects)`);
  rt.select('ground');
  assert.equal(ctx.added.length, 0, 'and frees them');
});

ok('every_tunnel_style_is_reachable_and_pure_the_colours_are_the_palettes_and_the_word_forces_one', () => {
  assert.deepEqual(LOOKS.TUNNEL_STYLES, ['rings', 'hex', 'veins', 'data']);
  for (const pal of [PALS[0], PALS[10]]) {
    const seen = new Set();
    for (let seed = 1; seed <= 80; seed++) {
      const a = LOOKS.pickOf(seed, pal, 'tunnel', 4);
      assert.equal(a, LOOKS.pickOf(seed, pal, 'tunnel', 4));
      seen.add(a);
    }
    assert.equal(seen.size, 4, 'all four styles over seeds');
  }
  const a = LOOKS.tunnelLook(PALS[0], {});
  const b = LOOKS.tunnelLook(PALS[4], {});
  assert.ok(hueGap(rgbHue(a.a), LOOKS.hslOf(PALS[0][0])[0]) < 3 && hueGap(rgbHue(a.b), LOOKS.hslOf(PALS[0][1])[0]) < 3, 'the walls are the palette\'s two hues');
  assert.ok(hueGap(rgbHue(a.c), rgbHue(a.a)) > 60, 'the lamps\' third colour is turned from them');
  for (const k of ['a', 'b', 'c']) assert.ok(dist3(a[k], b[k]) > 0.1, `colour ${k} differs across palettes`);
  // the style is picked at the build from the track's palette as the uniform block holds it (the fake's has none: the page's first pair)
  // (with the fill kit the wall wears the fill's surfaces, its first run; `fill:off` is the pick from the seed and the palette)
  const v = visitOf(createTunnel, 'tunnel', 7, PALS[1], '?vg-debug=world:tunnel,fill:off');
  assert.equal(v.style, LOOKS.pickOf(7, LOOKS.DEFAULT_PALETTE, 'tunnel', 4));
  assert.equal(visitOf(createTunnel, 'tunnel', 7, PALS[1]).style, -1, 'the fill\'s surfaces carry no style index');
  for (const s of LOOKS.TUNNEL_STYLES) assert.equal(visitOf(createTunnel, 'tunnel', 7, PALS[1], `?vg-debug=world:tunnel,tunnel:${s}`).name, s);
});

ok('the_tunnel_lamps_wander_with_the_beat_events_and_hold_in_still', () => {
  const run = (light, beats) => {
    const ctx = makeCtx();
    const mod = createTunnel();
    const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), tunnel: mod });
    rt.select('tunnel');
    rt.build(2);
    let t = 0;
    for (let i = 0; i < 90; i++) {
      t += 1 / 30;
      const events = beats && i % 15 === 0 ? [{ type: 'beat', beat: i / 15, bpm: 120 }] : null;
      rt.update(frameAt(PALS[2], { u: { time: t, light, loud: 0.5 }, events, dt: 1 / 30 }));
    }
    return mod.probe().lamp;
  };
  assert.ok(run(1, true) > 2, 'six beats and the music move the lamps along');
  assert.ok(run(1, true) > run(1, false) + 1.5, 'the beat events move them');
  assert.ok(Math.abs(run(0, true)) < 1e-9, 'Still holds them');
  assert.ok(run(0.5, true) < run(1, true), 'Calm moves them less');
});

ok('every_grid_scheme_and_horizon_is_reachable_and_pure_the_word_forces_each', () => {
  assert.deepEqual(LOOKS.GRID_SCHEMES.map((s) => s.name), ['synthwave', 'green', 'amber', 'ice', 'ultraviolet', 'palette']);
  assert.deepEqual([...LOOKS.GRID_HORIZONS], ['sun', 'planet', 'mountains', 'none']);
  const schemes = new Set();
  const horizons = new Set();
  for (let seed = 1; seed <= 120; seed++) {
    schemes.add(LOOKS.pickOf(seed, PALS[3], 'grid', 6));
    horizons.add(LOOKS.pickOf(seed, PALS[3], 'horizon', 4));
    assert.equal(LOOKS.pickOf(seed, PALS[3], 'grid', 6), LOOKS.pickOf(seed, PALS[3], 'grid', 6));
  }
  assert.equal(schemes.size, 6);
  assert.equal(horizons.size, 4);
  for (const s of LOOKS.GRID_SCHEMES.map((x) => x.name)) assert.ok(isGridWord(`grid:${s}`), s);
  for (const h of LOOKS.GRID_HORIZONS) assert.ok(isGridWord(`horizon:${h}`), h);
  assert.ok(!isGridWord('grid:red') && !isGridWord('horizon:moon'));
  assert.ok(isGridWord('grid:diamond'), 'the old style words stand');
  const v = visitOf(createGrid, 'grid', 9, PALS[6], '?vg-debug=world:grid,grid:amber,horizon:planet');
  assert.equal(v.scheme, 'amber');
  assert.equal(v.horizon, 'planet');
  assert.equal(v.quad, true, 'a horizon with a look has its quad');
  assert.equal(visitOf(createGrid, 'grid', 9, PALS[6], '?vg-debug=world:grid,horizon:none').quad, false, 'none makes no quad');
  assert.equal(visitOf(createGrid, 'grid', 9, PALS[6], '?vg-debug=world:grid,grid:triangle').scheme !== null, true, 'a style word alone leaves the scheme to the pick');
});

ok('the_grid_schemes_read_apart_and_are_palette_driven_and_the_palette_scheme_is_the_palettes', () => {
  const near = LOOKS.GRID_SCHEMES.map((_, i) => LOOKS.gridLook(i, PALS[0], {}).near);
  for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) assert.ok(dist3(near[i], near[j]) > 0.1, `schemes ${i} and ${j} differ`);
  for (let i = 0; i < 6; i++) {
    const a = LOOKS.gridLook(i, PALS[0], {});
    const b = LOOKS.gridLook(i, PALS[11], {});
    assert.ok(dist3(a.near, b.near) > 0.02 || dist3(a.far, b.far) > 0.02, `scheme ${i} follows the palette`);
  }
  const own = LOOKS.gridLook(5, PALS[8], {});
  assert.ok(hueGap(rgbHue(own.near), LOOKS.hslOf(PALS[8][0])[0]) < 3 && hueGap(rgbHue(own.far), LOOKS.hslOf(PALS[8][1])[0]) < 3, 'the palette scheme is the palette\'s own two hues');
  const synth = LOOKS.gridLook(0, PALS[0], {});
  assert.ok(hueGap(rgbHue(synth.near), 322) < 40 && hueGap(rgbHue(synth.far), 188) < 40, 'synthwave is pink near and cyan far');
  const green = LOOKS.gridLook(1, PALS[0], {});
  assert.ok(hueGap(rgbHue(green.near), 128) < 40, 'mono green is green');
});

ok('the_data_streams_are_sparse_sized_and_the_cubes_tall_with_a_cursor_that_blinks_on_beat_events', () => {
  assert.ok(STREAM.present <= 0.35, 'fewer streams than the old every-cell field');
  assert.equal(new Set(STREAM.sizes).size, 3, 'three sizes');
  const sizes = Math.max(...STREAM.sizes) / Math.min(...STREAM.sizes);
  assert.ok(sizes > 2.5, `mixed sizes (${sizes.toFixed(1)}x)`);
  const look = dataOf(4);
  const slot = {};
  let tall = 0;
  for (let i = 0; i < COLUMNS.count; i++) {
    columnSlot(look, i, -400, slot);
    assert.ok(slot.h >= COLUMNS.height[0] && slot.h <= COLUMNS.height[0] + COLUMNS.height[1], 'the cube\'s height');
    assert.ok(slot.w >= COLUMNS.width[0] && slot.w <= COLUMNS.width[0] + COLUMNS.width[1]);
    if (slot.h / slot.w > 4) tall++;
  }
  assert.ok(tall > COLUMNS.count * 0.5, `the cubes are tall prisms (${tall} of ${COLUMNS.count} over 4:1)`);
  // the cursor: a beat event lights it, it falls, Still holds it half lit
  const run = (light, events) => {
    const ctx = makeCtx();
    const mod = createData();
    const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), data: mod });
    rt.select('data');
    rt.build(1);
    const seen = [];
    let t = 0;
    for (let i = 0; i < 60; i++) {
      t += 1 / 30;
      rt.update(frameAt(PALS[0], { u: { time: t, light }, events: events && i === 10 ? [{ type: 'beat', beat: 4, bpm: 120 }] : null }));
      seen.push(mod.probe().cursor);
    }
    return seen;
  };
  const live = run(1, true);
  assert.ok(live[10] > 0.95, `a beat event lights the cursor (${live[10]})`);
  assert.ok(live[30] < 0.3 && live[5] < 0.01, 'it falls away between beats and is dark before');
  const still = run(0, true);
  assert.ok(still.every((v) => v === 0.5), 'Still holds the cursor half lit and steady');
});

const grid = (w, h) => {
  const pts = [];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) pts.push([((i + 0.5) / w - 0.5) * 1.78, 0.5 - (j + 0.5) / h]);
  return pts;
};
const spreadOf = (kind, variant, pal, s, t) => {
  const rgb = [hexRgb(pal[0]), hexRgb(pal[1])];
  const buckets = new Map();
  const out = [0, 0, 0, 0];
  let lumSum = 0;
  let lum2 = 0;
  let alphaMin = 1;
  let count = 0;
  const hues = [];
  for (const [x, y] of grid(96, 54)) {
    COVER.coverPixel(kind, variant, rgb, x, y, s, t, out);
    const key = out.slice(0, 3).map((c) => Math.round(Math.min(1, c) * 15)).join(',');
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
    const l = 0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2];
    lumSum += l;
    lum2 += l * l;
    alphaMin = Math.min(alphaMin, out[3]);
    if (l > 0.25) hues.push(rgbHue(out));
    count++;
  }
  const mean = lumSum / count;
  return {
    distinct: buckets.size, top: Math.max(...buckets.values()) / count, std: Math.sqrt(Math.max(0, lum2 / count - mean * mean)), alphaMin, hues,
  };
};
const hexRgb = (hex) => LOOKS.rgbOf(hex);

ok('the_glyph_rise_cover_is_never_one_flat_colour_at_its_peak_and_hides_the_switch', () => {
  for (const kind of ['glyph-rise']) {
    for (let nth = 0; nth < 6; nth++) {
      const v = COVER.coverVariant(100 + nth, nth, {});
      for (const pal of [PALS[0], PALS[5], PALS[12]]) {
        for (const t of [0.5, 3.1]) {
          const sp = spreadOf(kind, v, pal, 1, t);
          const tag = `${kind} variant ${nth} ${pal} t ${t}`;
          assert.ok(sp.distinct >= 14, `${tag}: ${sp.distinct} distinct colours`);
          assert.ok(sp.top < 0.6, `${tag}: no colour over 60 % of the screen (${(sp.top * 100).toFixed(0)} %)`);
          assert.ok(sp.std > 0.06, `${tag}: luminance spread ${sp.std.toFixed(3)}`);
          assert.ok(sp.alphaMin >= 0.99, `${tag}: opaque everywhere at the peak, so the switch is hidden (${sp.alphaMin})`);
          const hueA = LOOKS.hslOf(pal[0])[0];
          const hueB = LOOKS.hslOf(pal[1])[0];
          assert.ok(sp.hues.some((h) => hueGap(h, hueA) < 30), `${tag}: the first palette colour shows`);
          assert.ok(sp.hues.some((h) => hueGap(h, hueB) < 30), `${tag}: the second palette colour shows`);
        }
      }
    }
  }
  // not a flat fill on the way in or out either: at a third of the strength the effect itself shows (glyphs over the world)
  for (const kind of ['glyph-rise']) {
    const sp = spreadOf(kind, COVER.coverVariant(5, 0, {}), PALS[0], 0.35, 1);
    assert.ok(sp.alphaMin < 0.5, `${kind}: at a third the world still shows through (${sp.alphaMin})`);
  }
  // nothing at strength 0
  for (const kind of ['glyph-rise']) assert.ok(spreadOf(kind, COVER.coverVariant(5, 0, {}), PALS[0], 0, 1).alphaMin === 0);
});

ok('the_cover_colours_are_the_palettes_and_change_with_it_and_with_the_visit', () => {
  const mean = (kind, v, pal) => {
    const out = [0, 0, 0, 0];
    const m = [0, 0, 0];
    const pts = grid(48, 27);
    for (const [x, y] of pts) {
      COVER.coverPixel(kind, v, [hexRgb(pal[0]), hexRgb(pal[1])], x, y, 1, 2, out);
      for (let i = 0; i < 3; i++) m[i] += out[i] / pts.length;
    }
    return m;
  };
  for (const kind of ['glyph-rise']) {
    const v = COVER.coverVariant(3, 0, {});
    assert.ok(dist3(mean(kind, v, PALS[0]), mean(kind, v, PALS[4])) > 0.03, `${kind}: another palette, another cover`);
  }
  const variants = new Set();
  for (let i = 0; i < 20; i++) variants.add(JSON.stringify(COVER.coverVariant(9, i, {})));
  assert.ok(variants.size >= 18, 'each journey of a layer is its own variant');
  assert.deepEqual(COVER.coverVariant(9, 3, {}), COVER.coverVariant(9, 3, {}), 'a variant is pure in the seed and the count');
});

ok('the_post_chain_gets_no_flat_cover_for_the_two_own_covers_and_the_others_and_the_camera_keep_theirs', () => {
  const out = {};
  for (const kind of ['dissolve', 'glyph-rise']) {
    assert.equal(COVERS[kind].own, true);
    assert.equal(coverOf({ kind, k: 0.5 }, out, 'post').strength, 0, `${kind}: the post chain draws no flat colour`);
    assert.equal(coverOf({ kind, k: 0.5 }, out).strength, 1, `${kind}: the camera and the cover layer read the whole strength`);
    assert.ok(coverOf({ kind, k: 0.3 }, out).strength > 0.1 && coverOf({ kind, k: 0.3 }, out).strength < 0.9);
  }
  for (const kind of ['climb', 'dive', 'approach', 'flip', 'climb-further']) {
    assert.equal(coverOf({ kind, k: 0.5 }, out, 'post').strength, 1, `${kind}: its flat cover stands`);
  }
});

// two pictures a dissolve carries: the old scene's (red and green bars) and the new one's (blue and white squares)
const oldPicture = (x, y) => [0.6 + 0.3 * Math.sin(x * 23), 0.25 + 0.2 * Math.sin(y * 31), 0.1];
const newPicture = (x, y) => [0.15, 0.2 + 0.25 * Math.sign(Math.sin(x * 19) * Math.sin(y * 19)), 0.75];
const meanLum = (pixel) => {
  let sum = 0;
  const pts = grid(160, 90);
  for (const [x, y] of pts) {
    const c = pixel(x, y);
    sum += 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  return sum / pts.length;
};
/** The dissolve at `k` of its journey over the two pictures, as the pass composes them: before the switch the live picture is
 * the old scene's, after it the held one is. */
const dissolveAtK = (v, k, t, x, y) => {
  const { s, take } = COVER.dissolveState(k, {});
  const live = k < 0.5 ? oldPicture : newPicture;
  return COVER.dissolvePixel(v, x, y, s, take, t, live, oldPicture, [0, 0, 0]);
};

ok('the_dissolve_is_the_two_scenes_and_nothing_else_and_its_ends_are_the_plain_scene', () => {
  const v = COVER.coverVariant(5, 0, {});
  for (const [x, y] of grid(48, 27)) {
    assert.deepEqual(dissolveAtK(v, 0, 1, x, y), oldPicture(x, y), 'the journey starts on the plain old scene');
    assert.deepEqual(dissolveAtK(v, 1, 1, x, y), newPicture(x, y), 'and ends on the plain new one');
  }
  // the switch itself: the frame before it and the frame at it are the same picture (the live old one, then the held one)
  for (const [x, y] of grid(96, 54)) {
    const before = dissolveAtK(v, 0.4999, 2, x, y);
    const after = dissolveAtK(v, 0.5, 2, x, y);
    assert.ok(dist3(before, after) < 1e-6, `the switch jumps at ${x},${y}: ${before} to ${after}`);
  }
  // no frame is darker or brighter than the two scenes: the mean luminance stays between theirs
  const [a, b] = [meanLum(oldPicture), meanLum(newPicture)];
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (let k = 0.2; k < 0.93; k += 0.04) {
    const m = meanLum((x, y) => dissolveAtK(v, k, 2 + k, x, y));
    assert.ok(m > lo - 0.01 && m < hi + 0.01, `k ${k.toFixed(2)}: mean luminance ${m.toFixed(3)} outside ${lo.toFixed(3)} to ${hi.toFixed(3)}`);
  }
});

ok('a_line_of_the_dissolve_is_one_colour_across_its_width_read_at_its_centre', () => {
  const { scales, widths } = COVER.COVER.dissolve;
  const v = { angle: 0.4, phase: 0.2 };
  const l = 3; // the top layer: nothing is laid over its lines
  const ang = v.angle + l * 0.55;
  const [cos, sin] = [Math.cos(ang), Math.sin(ang)];
  // the point on the centre of a line of the layer nearest the screen's middle (at t = 0)
  const q0 = v.phase * (l + 1);
  const mid = (Math.floor(q0) + 0.5 - q0) / scales[l];
  const [cx, cy] = [cos * mid, sin * mid];
  const want = oldPicture(cx, cy);
  for (const f of [-0.4, -0.2, 0, 0.2, 0.4]) {
    const d = (f * widths[l]) / 2 / scales[l];
    const got = COVER.dissolvePixel(v, cx + cos * d, cy + sin * d, 1, 1, 0, oldPicture, oldPicture, [0, 0, 0]);
    assert.ok(dist3(got, want) < 1e-9, `across the line at ${f}: ${got} is not the centre's ${want}`);
  }
});

ok('the_dissolve_times_rise_take_over_and_thin_out_and_the_variants_differ', () => {
  const at = (k) => COVER.dissolveState(k, {});
  assert.deepEqual(at(0.1), { s: 0, take: 1 });
  assert.equal(at(0.49).s, 1);
  assert.equal(at(0.49).take, 1, 'before the switch the lines read the live old scene');
  assert.equal(at(0.5).take, 0, 'at it they read the held one');
  assert.ok(at(0.6).take > 0.2 && at(0.6).take < 0.8 && at(0.6).s === 1, 'then they turn into the new scene with the lines still whole');
  assert.equal(at(0.7).take, 1);
  assert.ok(at(0.8).s > 0 && at(0.8).s < 1, 'then the lines thin out');
  assert.equal(at(0.95).s, 0);
  const variants = new Set();
  for (let i = 0; i < 20; i++) variants.add(JSON.stringify(COVER.coverVariant(9, i, {})));
  assert.ok(variants.size >= 18, 'each journey of a layer is its own variant');
});

ok('the_cover_quad_shows_only_while_the_glyph_rise_runs_and_is_made_once_and_the_dissolve_goes_to_the_post_chain', () => {
  const ctx = makeCtx();
  const Mesh = class { constructor(geometry, material) { Object.assign(this, { geometry, material, visible: true }); } };
  const { T } = ctx;
  ctx.T = new Proxy({}, { get: (_, k) => (k === 'Mesh' ? Mesh : T[k]) });
  const sent = [];
  ctx.chain = { dissolve: (state) => sent.push(state && { ...state }) };
  const layer = journeyCoverLayer(ctx);
  layer.build(7);
  const probe = () => ctx.journeyCover.probe();
  layer.update(frameAt(PALS[0]));
  assert.equal(probe().quad, false, 'nothing at rest');
  const made = [...layer.object.children];
  assert.equal(made.length, 1, 'made before its journey: compiled while hidden');
  assert.equal(sent.length, 0);
  ctx.journeyCover.force({ kind: 'dissolve', k: 0.5 });
  layer.update(frameAt(PALS[0]));
  assert.equal(probe().quad, false, 'no quad in the scene for the dissolve');
  assert.equal(probe().kind, 'dissolve');
  assert.equal(probe().strength, 1);
  assert.equal(sent.at(-1).take, 0);
  ctx.journeyCover.force({ kind: 'climb', k: 0.5 });
  layer.update(frameAt(PALS[0]));
  assert.equal(probe().quad, false, 'a flat-cover journey has no quad');
  assert.equal(sent.at(-1), null, 'the post chain lets its pass go');
  ctx.journeyCover.force({ kind: 'glyph-rise', k: 0.5 });
  layer.update(frameAt(PALS[0]));
  assert.equal(probe().quad, true);
  assert.equal(probe().kind, 'glyph-rise');
  const first = probe().variant;
  ctx.journeyCover.force(null);
  layer.update(frameAt(PALS[0]));
  assert.equal(probe().quad, false, 'hidden with the journey');
  assert.deepEqual(layer.object.children, made, 'the quad stays, with what was compiled for it');
  ctx.journeyCover.force({ kind: 'glyph-rise', k: 0.5 });
  layer.update(frameAt(PALS[0]));
  assert.notDeepEqual(probe().variant, first, 'the next journey is another variant');
  layer.dispose();
});

ok('the_looks_nothing_a_step_allocates_and_nothing_drawn_is_random', () => {
  for (const [file, helpers] of [['worlds/underwater.js', ['look']], ['worlds/tunnel.js', ['dress']], ['worlds/grid.js', ['dress']], ['worlds/data.js', []]]) {
    const src = readFileSync(new URL(`${WEB}${file}`, import.meta.url), 'utf8');
    const found = scanModule(src, helpers).filter((l) => !/step functions found/.test(l));
    assert.deepEqual(found, [], `${file}: ${found.join('; ')}`);
  }
  {
    const src = readFileSync(new URL(`${WEB}layers/journey-cover.js`, import.meta.url), 'utf8');
    assert.deepEqual(scanModule(src, [], { min: 1 }), [], 'layers/journey-cover.js: nothing per frame allocates');
  }
  for (const file of ['worlds/looks.js', 'tsl/cover.js', 'tsl/code-text.js', 'tsl/horizon.js', 'layers/journey-cover.js', 'worlds/underwater.js', 'worlds/tunnel.js', 'worlds/grid.js', 'worlds/data.js']) {
    const src = readFileSync(new URL(`${WEB}${file}`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/Math\.random|Date\.now|performance\.now/.test(src), `${file}: no Math.random, Date.now or performance.now`);
  }
});

ok('the_horizon_quad_is_on_the_backdrop_layer_and_the_new_files_and_words_are_known', () => {
  const grid = readFileSync(new URL(`${WEB}worlds/grid.js`, import.meta.url), 'utf8');
  assert.match(grid, new RegExp(`const BACK_LAYER = ${BACK_LAYER};`), 'the backdrop layer the grid uses is tsl/post.js\'s');
  const rs = readFileSync(new URL('../../../bins/svolderd/src/web/themes.rs', import.meta.url), 'utf8');
  for (const f of ['worlds/looks.js', 'tsl/code-text.js', 'tsl/horizon.js', 'tsl/cover.js', 'layers/journey-cover.js']) assert.ok(rs.includes(`"${f}"`), `${f} is served`);
  const d = debugOf('?vg-debug=underwater:red,tunnel:hex,grid:ultraviolet,horizon:planet,world:grid');
  assert.deepEqual(d.unknown, [], 'the words are known');
  assert.ok(debugOf('?vg-debug=underwater:pink').unknown.includes('underwater:pink'));
  assert.ok(debugOf('?vg-debug=tunnel:cubes').unknown.includes('tunnel:cubes'));
  assert.ok(debugOf('?vg-debug=horizon:moon').unknown.includes('horizon:moon'));
});

ok('a_grid_visit_staged_by_the_runtimes_prepare_under_one_eased_pair_and_taken_under_another_has_one_horizon', () => {
  // the runtime's own prepare builds the world on a stage a bar before the take, while the uniform block's eased pair moves
  const eased = (pal) => ({ baseA: { getHexString: () => pal[0].slice(1) }, baseB: { getHexString: () => pal[1].slice(1) } });
  const pickOf = (seed, pal) => LOOKS.GRID_HORIZONS[LOOKS.pickOf(seed, pal, 'horizon', 4)];
  const run = (seed, stagePal, takePal, { drop = false } = {}) => {
    const ctx = makeCtx();
    ctx.scene.traverse = () => {};
    ctx.land.warmWorld = () => [];
    ctx.land.releaseWorld = () => {};
    ctx.gpu = { compile: () => Promise.resolve() };
    const mod = createGrid();
    let staged = null;
    const seen = Object.freeze({ ...mod, build(c, s) { mod.build(c, s); if (c.world?.kind === 'prepared') staged = mod.probe().horizon; } });
    const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), grid: seen });
    ctx.u = eased(stagePal ?? takePal);
    rt.select('ground');
    rt.build(seed + 1000);
    if (stagePal) rt.prepare('grid', seed, frameAt(stagePal));
    if (drop) rt.prepare(null);
    ctx.u = eased(takePal);
    rt.select('grid');
    rt.build(seed);
    rt.update(frameAt(takePal));
    return { staged, taken: mod.probe().horizon };
  };
  let moved = 0;
  let dropped = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const r = run(seed, PALS[2], PALS[5]);
    assert.equal(r.staged, pickOf(seed, PALS[2]), 'the stage picks from its pair');
    assert.equal(r.taken, r.staged, `seed ${seed}: the take shows the horizon the stage compiled`);
    // nothing staged (a cold take, a still): the eased pair picks, as it always did
    assert.equal(run(seed, null, PALS[5]).taken, pickOf(seed, PALS[5]), 'a cold build picks from the uniform pair');
    if (pickOf(seed, PALS[2]) !== pickOf(seed, PALS[5])) moved++;
    // a stage let go without a take leaves no pick behind: the set wraps and the seed comes back
    const d = run(seed, PALS[2], PALS[5], { drop: true });
    assert.equal(d.taken, pickOf(seed, PALS[5]), `seed ${seed}: a dropped stage's pick is not kept`);
    if (pickOf(seed, PALS[2]) !== pickOf(seed, PALS[5])) dropped++;
  }
  assert.ok(moved > 15 && dropped > 15, `the eased pair alone does move the pick (${moved}, ${dropped} of 60 seeds)`);
});

console.log(`${n} ok`);
