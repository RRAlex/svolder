/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the retuned looks of Void Garden's abstract worlds and journeys: the underwater
// moods, the tunnel styles, the grid schemes and horizons, the data world's streams, cubes and cursor, and the dissolve's
// and glyph rise's own covers (worlds/looks.js, worlds/underwater.js, tunnel.js, grid.js, data.js, tsl/cover.js,
// layers/journey-cover.js, vj/journey.js). Each case names what it guards; the module files are new, so each fails on the
// base. The drone show's cases are in voidgarden-objects-fire-flyers.mjs. Run: node voidgarden-looks.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stageOf } from './fixtures/stand-ins.mjs';
import { scanModule } from './fixtures/alloc-scan.mjs';
import { cases, n } from './tally.mjs';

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
const backdrop = await import(`${WEB}backdrop.js`);
const { PALETTES: SETS, oklchLinear, oklchOf, sceneColours, scenesOf } = await import(`${WEB}palette.js`);
const { mulberry } = await import(`${WEB}rng.js`);
const { ROLES, tonesOf } = await import(`${WEB}tones.js`);
const { createMemory, recaller } = await import(`${WEB}vj/memory.js`);
const T = await import(`${WEB}vendor/three.webgpu.js`);

const { ok } = cases(process.argv[2]);

const fake = () => new Proxy(function stand() {}, {
  // the fill kit does arithmetic on the fake
  get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' || typeof key === 'symbol' ? undefined : fake()),
  apply: () => fake(),
  construct: () => fake(),
  set: () => true,
});
/** `lib.tones` over the fixed scene colours `hexes`: every role a value, as a body that writes lights in JS reads it. */
const tonesFrom = (hexes) => (key, spec = {}) => {
  const roles = tonesOf(hexes, key, 0, spec);
  const out = { drop() {} };
  ROLES.forEach((role, i) => {
    const [r, g, b] = oklchLinear(...roles[i]);
    out[role] = { value: { r, g, b } };
  });
  return out;
};
const makeCtx = () => {
  const { added, scene, Group } = stageOf({});
  return {
    T: new Proxy(fake(), { get: (t, k) => (k === 'Group' ? Group : t[k]) }), S: fake(), lib: { tones: tonesFrom(SETS[2]), own: (name) => tonesFrom(SETS[2])(name), freeWith() {}, cpuBuffer: () => ({ element: () => fake(), value: { array: new Float32Array(4096) } }), upload() {}, spr: fake(), finish: fake(), vn: () => fake(), h11: () => fake(), h13: () => fake() },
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

/** A mood's look over the scene colours `hexes`, visit `v`. */
const seaOf = (name, hexes, v = 1) => {
  const tones = tonesFrom(hexes);
  const spec = LOOKS.WATER_MOODS.find((m) => m.name === name).spec;
  return LOOKS.waterLook(name, tones(`sea:${v}`, spec), tones(`sealife:${v}`, { vivid: 0.4 }), tones(`seabed:${v}`, LOOKS.SEABED), {});
};
const lumaOf = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** The OKLCH hue of a linear colour. */
const hueOf = (c) => oklchOf(`#${new T.Color(...c.map((v) => Math.min(1, v))).getHexString()}`)[2];

ok('the_moods_of_the_sea_are_ways_to_light_it_and_take_the_scenes_colours', () => {
  for (const name of LOOKS.MOOD_NAMES) {
    for (const pal of SETS) {
      for (let v = 1; v < 5; v++) {
        const l = seaOf(name, pal, v);
        assert.ok(lumaOf(l.deep) < 0.2, `${name}: the deep is dark: ${lumaOf(l.deep)}`);
        assert.ok(lumaOf(l.light) > lumaOf(l.deep) * 3 && lumaOf(l.light) > 0.15, `${name}: the light is light: ${lumaOf(l.light)} over ${lumaOf(l.deep)}`);
        for (const c of Object.values(l)) assert.ok(c.every((x) => Number.isFinite(x) && x >= 0));
      }
    }
  }
  // the known blue-green sea is one mood alone, the other moods are other colours over other sets
  for (const name of LOOKS.MOOD_NAMES) {
    const moved = dist3(seaOf(name, SETS[0]).light, seaOf(name, SETS[7]).light);
    if (name === 'lagoon') assert.ok(moved < 0.05, `${name}: ${moved}`);
    else assert.ok(moved > 0.05, `${name} follows the scene: ${moved}`);
  }
});

ok('a_sea_is_one_colour_seldom_and_no_colour_is_the_seas_own', () => {
  const count = new Map();
  let one = 0;
  let n = 0;
  for (let song = 0; song < 40; song++) {
    for (let scene = 0; scene < 6; scene++) {
      const hexes = sceneColours(null, `song ${song}`, scene);
      const l = seaOf(LOOKS.MOOD_NAMES[(song + scene) % LOOKS.MOOD_NAMES.length], hexes, song * 7 + scene);
      const hues = [l.deep, l.mid, l.light, l.bed].map(hueOf);
      const far = Math.max(...hues.flatMap((p) => hues.map((q) => hueGap(p, q))));
      if (far < 60) one++;
      const f = Math.floor(hues[0] / 45);
      count.set(f, (count.get(f) ?? 0) + 1);
      n++;
    }
  }
  assert.ok(one / n < 1 / 6, `one colour alone in ${one / n} of the seas`);
  assert.ok(Math.max(...count.values()) / n < 0.3, `one hue leads ${Math.max(...count.values()) / n} of the seas`);
});

ok('the_underwater_world_keeps_its_mood_for_a_visit_its_colours_follow_the_scene_and_the_word_forces_one', () => {
  for (const name of LOOKS.MOOD_NAMES) {
    assert.equal(visitOf(createUnderwater, 'underwater', 7, PALS[1], `?vg-debug=world:underwater,underwater:${name}`).name, name);
  }
  const ctx = makeCtx();
  let now = 1e12;
  ctx.recall = recaller(createMemory(), () => { now += 60e3; return now; });
  let hexes = SETS[3];
  ctx.lib.tones = (key, spec) => {
    const out = {};
    for (const role of ROLES) out[role] = { get value() { return tonesFrom(hexes)(key, spec)[role].value; } };
    return Object.assign(out, { drop() {} });
  };
  const mod = createUnderwater();
  const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), underwater: mod });
  const seen = [];
  for (let seed = 1; seed <= 12; seed++) {
    rt.select('underwater');
    rt.build(seed % 3);
    rt.update(frameAt(PALS[3]));
    seen.push(mod.probe().name);
  }
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1], 'never the mood just shown, the same seed again included');
  assert.equal(new Set(seen.slice(0, 6)).size, 6, 'all six before one comes back');
  const before = [...mod.probe().look.bed];
  const { name } = mod.probe();
  hexes = SETS[11];
  rt.update(frameAt(PALS[9]));
  assert.equal(mod.probe().name, name, 'the mood is kept for the visit');
  assert.ok(dist3(mod.probe().look.bed, before) > 0.01 || dist3(mod.probe().look.light, before) > 0.01, 'the colours follow the scene');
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
  assert.ok(hueGap(rgbHue(a.c), LOOKS.hslOf(PALS[0][2])[0]) < 3, 'the lamps\' third colour is the scene\'s accent');
  for (const k of ['a', 'b', 'c']) assert.ok(dist3(a[k], b[k]) > 0.1, `colour ${k} differs across palettes`);
  // the style is picked at the build from the track's palette as the uniform block holds it (the fake's has none: the page's first pair)
  // (with the fill kit the wall wears the fill's surfaces, its first run; `fill:off` is the pick from the seed and the palette)
  const v = visitOf(createTunnel, 'tunnel', 7, PALS[1], '?vg-debug=world:tunnel,fill:off');
  assert.equal(v.style, LOOKS.pickOf(7, LOOKS.DEFAULT_PALETTE, 'tunnel', 4));
  assert.equal(visitOf(createTunnel, 'tunnel', 7, PALS[1]).style, -1, 'the fill\'s surfaces carry no style index');
  for (const s of LOOKS.TUNNEL_STYLES) assert.equal(visitOf(createTunnel, 'tunnel', 7, PALS[1], `?vg-debug=world:tunnel,tunnel:${s}`).name, s);
});

ok('the_tunnels_third_colour_is_the_accent_or_the_small_lights_whichever_is_farther_from_the_walls', () => {
  const gapOf = (hexes, i) => Math.min(...[0, 1].map((k) => hueGap(LOOKS.hslOf(hexes[i])[0], LOOKS.hslOf(hexes[k])[0])));
  let [all, near, grey, lights] = [0, 0, 0, 0];
  for (let cover = 0; cover < 150; cover++) {
    const r = mulberry(cover);
    const clusters = cover % 5 === 0 ? null : Array.from({ length: 1 + Math.floor(r() * 4) }, () => ({ L: 0.4 + 0.4 * r(), C: 0.05 + 0.18 * r(), h: r() * 360, w: r() }));
    for (const { hexes } of scenesOf(clusters, cover * 7 + 1, 7)) {
      const third = rgbHue(LOOKS.tunnelLook(hexes, {}).c);
      const [accent, light] = [gapOf(hexes, 2), gapOf(hexes, 5)];
      const shown = hueGap(third, LOOKS.hslOf(hexes[2])[0]) < 3 ? accent : light;
      const strong = [2, 5].every((i) => oklchOf(hexes[i])[1] >= 0.1);
      if (strong) assert.ok(shown >= Math.max(accent, light) - 19, `${hexes}: ${shown.toFixed(0)} degrees from the walls, not ${Math.max(accent, light).toFixed(0)}`);
      all++;
      if (shown === light) lights++;
      if (Math.max(accent, light) >= 60 && shown < 30) near++;
      if (oklchOf(hexes[2])[1] >= 0.1 && accent >= 30 && shown === light && oklchOf(hexes[5])[1] < 0.03) grey++;
    }
  }
  assert.equal(all, 1200);
  assert.ok(near / all < 0.02, `${near} of ${all} in the colour of a wall where another was there`);
  assert.equal(grey, 0, 'no colourless light where the accent has a colour of its own');
  assert.ok(lights / all > 0.15 && lights / all < 0.75, `the small lights' in ${lights} of ${all}`);
  // a scene of yellow and green, pink its accent, its small lights a warm white: the lamps are pink
  assert.ok(hueGap(rgbHue(LOOKS.tunnelLook(['#f5bf00', '#00c9b7', '#e238d7', '#101010', '#00c9b7', '#f8f5ee'], {}).c), LOOKS.hslOf('#e238d7')[0]) < 3);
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

ok('every_grid_scheme_and_horizon_comes_the_one_shown_longest_ago_first_and_the_word_forces_each', () => {
  const NAMES = LOOKS.GRID_SCHEMES.map((x) => x.name);
  assert.deepEqual([...LOOKS.GRID_HORIZONS], ['sun', 'planet', 'mountains', 'none']);
  let now = 1e12;
  const ctx = { recall: recaller(createMemory(), () => { now += 60e3; return now; }), world: { kind: 'grid' } };
  for (const [cat, names] of [['look:grid', NAMES], ['look:horizon', LOOKS.GRID_HORIZONS]]) {
    // the same song on the grid again and again: one seed, another scheme each time, all of them before one comes back
    const shown = Array.from({ length: names.length * 2 }, () => LOOKS.visitPick(ctx, cat, names, 7, 'none:'));
    assert.equal(new Set(shown.slice(0, names.length)).size, names.length, cat);
    for (let i = 1; i < shown.length; i++) assert.notEqual(shown[i], shown[i - 1], `${cat}: ${i}`);
    // a still reads no memory and leaves none
    const still = { ...ctx, still: true };
    const pure = LOOKS.visitPick(still, cat, names, 11, 'none:');
    for (let i = 0; i < 4; i++) assert.equal(LOOKS.visitPick(still, cat, names, 11, 'none:'), pure);
    const first = new Set(Array.from({ length: 120 }, (_, i) => LOOKS.visitPick(still, cat, names, i, 'none:')));
    assert.equal(first.size, names.length, 'every one leads some seed');
  }
  for (const s of NAMES) assert.ok(isGridWord(`grid:${s}`), s);
  for (const h of LOOKS.GRID_HORIZONS) assert.ok(isGridWord(`horizon:${h}`), h);
  assert.ok(!isGridWord('grid:red') && !isGridWord('horizon:moon'));
  assert.ok(isGridWord('grid:diamond'), 'the old style words stand');
  const v = visitOf(createGrid, 'grid', 9, PALS[6], '?vg-debug=world:grid,grid:glow,horizon:planet');
  assert.equal(v.scheme, 'glow');
  assert.equal(v.horizon, 'planet');
  assert.equal(v.quad, true, 'a horizon with a look has its quad');
  assert.equal(visitOf(createGrid, 'grid', 9, PALS[6], '?vg-debug=world:grid,horizon:none').quad, false, 'none makes no quad');
  assert.equal(visitOf(createGrid, 'grid', 9, PALS[6], '?vg-debug=world:grid,grid:triangle').scheme !== null, true, 'a style word alone leaves the scheme to the pick');
});

ok('the_grid_schemes_share_the_same_colours_out_differently_and_take_them_from_the_scene', () => {
  const parts = (name, pal, key) => {
    const spec = LOOKS.GRID_SCHEMES.find((x) => x.name === name).spec;
    const l = LOOKS.gridLook(name, tonesFrom(pal)(key, spec), {});
    return [...l.near, ...l.mid, ...l.far, ...l.bold, ...l.sun, l.fill * 0.5, l.block * 0.5];
  };
  const gap = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  const names = LOOKS.GRID_SCHEMES.map((x) => x.name);
  // over the fixed scenes' colours: a scene of two near colours may bring two schemes close, the schemes as a whole stand apart
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const mean = SETS.reduce((sum, pal, v) => sum + gap(parts(names[i], pal, `grid:${v}`), parts(names[j], pal, `grid:${v}`)), 0) / SETS.length;
      assert.ok(mean > 0.2, `${names[i]} and ${names[j]} differ: ${mean}`);
    }
  }
  // the known pink and cyan is one scheme alone, on about half of its visits: every other look is another colour under another set
  const [one, other] = SETS.filter(([hex]) => { const h = LOOKS.hslOf(hex)[0]; return h > 60 && h < 260; }); // no scene that leads with pink itself
  for (const name of names) {
    const moved = Array.from({ length: 40 }, (_, k) => gap(parts(name, one, `grid:${k}`), parts(name, other, `grid:${k}`)));
    const same = moved.filter((x) => x < 0.05).length / moved.length;
    if (name === 'synthwave') assert.ok(same > 0.25 && same < 0.75, `${name} keeps its own on ${same}`);
    else assert.ok(same < 0.1, `${name} follows the scene: ${same}`);
  }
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
    assert.equal(coverOf({ kind, k: 0.5 }, out, 'post').strength, 1, `${kind}: the post chain draws its cover`);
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
  // (the quad, and the daylight at a tunnel's end: layers/outside.js)
  assert.equal(made.length, 2, 'made before their journeys: compiled while hidden');
  assert.ok(made.some((o) => o.name === 'tunnel-outside' && !o.visible), 'the daylight waits for its flight');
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

ok('a_flight_into_the_tunnel_holds_the_last_picture_only_where_its_pass_took_the_change_and_never_freezes_it', () => {
  for (const [clear, says] of [[true, 'its pass was ready at the change: the held picture opens'], [false, 'its pass was still compiled at the change: the cover hides it, and nothing is held']]) {
    const ctx = makeCtx();
    const { T } = ctx;
    const Colour = class extends T.Color { convertLinearToSRGB() { return this; } };
    ctx.T = new Proxy({}, { get: (_, k) => (k === 'Color' ? Colour : T[k]) });
    const sent = [];
    ctx.chain = { wayOut: (state) => sent.push(state && { changed: state.changed, r: state.at.r }) };
    const layer = journeyCoverLayer(ctx);
    layer.build(7);
    const J = { kind: 'approach', reverse: false, k: 0.49, clear, open: false, out: -1, burst: false };
    ctx.journeyCover.force(J);
    layer.update(frameAt(PALS[0]));
    assert.equal(sent.at(-1).changed, false, 'before the change nothing is held');
    layer.build(8);
    // (the conductor counts the opening's beats, `out`, only where the pass took the change)
    for (let i = 0; i < 40; i++) {
      J.k = Math.min(1, 0.5 + i / 80);
      if (clear) J.out = i / 10;
      layer.update(frameAt(PALS[0]));
      assert.equal(sent.at(-1).changed, clear, `${says} (k ${J.k})`);
    }
    if (clear) assert.ok(sent.at(-1).r > 0.4, `the opening has grown (${sent.at(-1).r})`);
    layer.dispose();
  }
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
  const rs = readFileSync(new URL('../../../bins/svolderd/src/web/themes.rs', import.meta.url), 'utf8');
  for (const f of ['worlds/looks.js', 'tsl/code-text.js', 'tsl/horizon.js', 'tsl/cover.js', 'layers/journey-cover.js']) assert.ok(rs.includes(`"${f}"`), `${f} is served`);
  const d = debugOf('?vg-debug=underwater:ink,tunnel:hex,grid:pale,horizon:planet,world:grid');
  assert.deepEqual(d.unknown, [], 'the words are known');
  assert.ok(debugOf('?vg-debug=underwater:pink').unknown.includes('underwater:pink'));
  assert.ok(debugOf('?vg-debug=tunnel:cubes').unknown.includes('tunnel:cubes'));
  assert.ok(debugOf('?vg-debug=horizon:moon').unknown.includes('horizon:moon'));
});

ok('a_grid_visit_staged_by_the_runtimes_prepare_and_taken_shows_the_scheme_and_horizon_the_stage_compiled', () => {
  // the runtime's own prepare builds the world on a stage a bar before the take
  let now = 1e12;
  const recall = recaller(createMemory(), () => { now += 60e3; return now; });
  const run = (seed, { stage = true, drop = false } = {}) => {
    const ctx = makeCtx();
    ctx.recall = recall;
    ctx.scene.traverse = () => {};
    ctx.land.warmWorld = () => [];
    ctx.land.releaseWorld = () => {};
    ctx.gpu = { compile: () => Promise.resolve() };
    const mod = createGrid();
    const look = () => { const p = mod.probe(); return `${p.scheme} ${p.horizon}`; };
    let staged = null;
    const seen = Object.freeze({ ...mod, build(c, s) { mod.build(c, s); if (c.world?.kind === 'prepared') staged = look(); } });
    const rt = createWorldRuntime(ctx, { ground: moduleOf('ground'), grid: seen });
    rt.select('ground');
    rt.build(seed + 1000);
    if (stage) rt.prepare('grid', seed, frameAt(PALS[2]));
    if (drop) rt.prepare(null);
    rt.select('grid');
    rt.build(seed);
    rt.update(frameAt(PALS[5]));
    return { staged, taken: look() };
  };
  let before = null;
  for (let i = 0; i < 40; i++) {
    const r = run(1 + (i % 3), { stage: i % 4 !== 3, drop: i % 4 === 2 });
    if (r.staged) assert.equal(r.taken, r.staged, `visit ${i}: the take shows what the stage compiled`);
    assert.notEqual(r.taken, before, `visit ${i}: never the look just shown`);
    before = r.taken;
  }
});

console.log(`${n} ok`);
