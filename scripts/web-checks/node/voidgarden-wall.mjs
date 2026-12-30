/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The guard against one colour coming back: runs of 40 scenes as `S` and `N` give them (scene-pick.js through one memory), each
// with its scene's colours (palette.js), its world's own roles of them (tones.js, worlds/looks.js, layers/sky.js) and its weather
// (layers/atmosphere-kinds.js), summed up as the colours that fill its picture with their rough shares. It measures repetition
// only: pictures of one hue are few and never two in a row, no hue family leads the run, and a picture stands off the last ones.
// It estimates by arithmetic what the card draws; the shares are a picture's rough areas, not a pixel count.
// Run: node scripts/web-checks/node/voidgarden-wall.mjs [--json <run>] (the scenes of one run, to draw them)
import assert from 'node:assert/strict';
import { load, pressRuns } from '../../voidgarden-variety.mjs';
import { cases, n } from './tally.mjs';
import { COVERS } from './fixtures/covers.mjs';

const VG = '../../../bins/svolderd/web/themes/voidgarden/';
const { hueGap, oklchHex, oklchOf, sceneColours } = await import(`${VG}palette.js`);
const T = await import(`${VG}vendor/three.webgpu.js`);
const { ROLES, THINGS, TURNS, tonesOf } = await import(`${VG}tones.js`);
const { GAS_LEVELS, MOODS: GASES } = await import(`${VG}tsl/space.js`);
const { INKS } = await import(`${VG}tsl/atmo/blacklight.js`);
const LOOKS = await import(`${VG}worlds/looks.js`);
const { MOODS, colourSpec, paletteProgram } = await import(`${VG}layers/sky.js`);
const { openTo, pickAtmo } = await import(`${VG}layers/atmosphere-kinds.js`);
const { hashStr } = await import(`${VG}rng.js`);

const { ok } = cases(process.argv[2]);

const SCENES = 40;

/** The runs: a cover a run (one song shown for 40 scenes, the hardest case), the world and the seed of each press. */
const m = await load();
const RUNS = pressRuns(m, { tracks: COVERS.length, presses: SCENES - 1 }).map((run, i) => {
  const past = [];
  return run.map((scene, at) => {
    const loud = [0.25, 0.5, 0.8, 0.35, 0.65][(at + i) % 5];
    const atmo = pickAtmo(scene.seed, at + 1, scene.kind, loud, null, openTo(past));
    past.push(atmo);
    const part = ['groove', 'build', 'drop', 'break'][(at + i) % 4];
    return { ...scene, cover: i, at, loud, atmo, part, hexes: sceneColours(COVERS[i], `song ${i}`, at, (k) => ({ loud, land: k === at ? scene.kind : null })) };
  });
});
if (process.argv[2] === '--json') {
  console.log(JSON.stringify(RUNS[Number(process.argv[3] ?? 2)]));
  process.exit(0);
}

const lch = (colour) => oklchOf(`#${colour.getHexString()}`);
const linear = (v) => lch(new T.Color(...v.map((x) => Math.min(1, Math.max(0, x)))));
const hsl = ([h, s, l]) => lch(new T.Color().setHSL(((h % 1) + 1) % 1, Math.min(1, Math.max(0, s)), Math.min(1, Math.max(0, l)), T.SRGBColorSpace));
const hueOf = (hex) => new T.Color(hex).getHSL({}, T.SRGBColorSpace).h;

/** The colours that fill a scene's picture, `[OKLCH, share]` each. */
function areasOf(scene) {
  const { hexes, seed, kind } = scene;
  const turn = TURNS[scene.part];
  const tones = (key, spec = {}) => tonesOf(hexes, key, turn, spec);
  const live = (key, spec) => Object.fromEntries(tones(key, spec).map((t, i) => [ROLES[i], { value: new T.Color(oklchHex(...t)) }]));
  const own = hexes.map(oklchOf);
  const sky = () => {
    const mood = MOODS.find((x) => x.name === scene.sky) ?? MOODS[0];
    const [a, b, d] = [0, 1, 2].map((i) => hueOf(hexes[(i + turn) % 3]));
    const program = paletteProgram(scene.colours, a, b, 0, d);
    program.moon = hueOf(oklchHex(...tones(`moon:${seed}`, THINGS.moon)[0]));
    const spec = colourSpec(mood, program);
    return [[hsl(spec.hor), 0.22], [hsl(spec.mid), 0.14], [hsl(spec.zen), 0.14], [hsl(spec.skyB), 0.08], [hsl(spec.alb), 0.16]];
  };
  const pick = (names) => names[hashStr(`wall:${kind}:${seed}:${scene.at}`) % names.length];
  let areas;
  if (kind === 'space') {
    const [main, second, accent, dark] = tones(`gas:${pick(GASES)}:${seed}`, { levels: GAS_LEVELS, vivid: 0.7 });
    areas = [[main, 0.34], [second, 0.2], [accent, 0.08], [dark, 0.3], [own[0], 0.05]];
  } else if (kind === 'underwater') {
    const name = pick(LOOKS.MOOD_NAMES);
    const spec = LOOKS.WATER_MOODS.find((x) => x.name === name).spec;
    const l = LOOKS.waterLook(name, live(`sea:${seed}`, spec), live(`sealife:${seed}`, { vivid: 0.4 }), live(`seabed:${seed}`, { ...LOOKS.SEABED, beside: () => tones(`sea:${seed}`, spec)[0][2] }), {});
    areas = [[linear(l.deep), 0.3], [linear(l.mid), 0.22], [linear(l.light), 0.12], [linear(l.bed.map((v) => v * 0.5)), 0.22], [linear(l.glow), 0.06], [linear(l.weed), 0.06]];
  } else if (kind === 'grid') {
    const { name, spec } = LOOKS.GRID_SCHEMES[hashStr(`wall:${seed}:${scene.at}`) % LOOKS.GRID_SCHEMES.length];
    const l = LOOKS.gridLook(name, live(`grid:${seed}`, spec), {});
    areas = [[linear(l.near), 0.2], [linear(l.mid), 0.14], [linear(l.far), 0.14], [linear(l.bold), 0.08], [linear(l.sun), 0.1], [own[3], 0.34]];
  } else if (kind === 'tunnel') {
    const [main, second, accent, dark] = tones(`wall:${seed}`, THINGS.wall);
    areas = [[main, 0.32], [second, 0.26], [accent, 0.08], [own[0], 0.06], [dark, 0.28]];
  } else if (kind === 'data') {
    areas = [[own[0], 0.24], [own[1], 0.2], [own[2], 0.2], [own[3], 0.36]];
  } else if (kind === 'mirror') { // the half on show twice, the second time in the reflection's own colour
    const half = sky();
    const [main] = tones(`mirror:${seed}`, { off: 2, vivid: 0.7, dim: true, beside: () => half[0][0][2] });
    areas = [...half, [own[3], 0.1], [own[0], 0.04], [[0.45, main[1], main[2]], 0.34]];
  } else {
    areas = [...sky(), [own[3], 0.12], [own[0], 0.06], [own[1], 0.05], [own[2], 0.03]];
  }
  if (scene.atmo === 'blacklight') {
    const [main, second, accent, dark] = tones(`blacklight:${seed}`, INKS);
    areas = [[main, 0.22], [second, 0.22], [accent, 0.08], [dark, 0.4]];
  } else if (scene.atmo === 'sandstorm') areas = [[[0.72, 0.1, 75], 0.8], ...areas.map(([t, w]) => [t, w * 0.15])];
  else if (scene.atmo === 'neonrain') areas = [...areas.map(([t, w]) => [t, w * 0.6]), [[0.65, 0.2, 350], 0.12], [[0.7, 0.13, 220], 0.14], [[0.25, 0.1, 280], 0.3]];
  else if (scene.atmo === 'noir') areas = [[[0.5, 0, 0], 0.5], [own[hashStr(`noir:${seed}`) % 2], 0.12]];
  return areas;
}
/** How much of a picture's colour stands within 60 degrees, and the middle of that part. Dim and grey areas count little. */
function leadOf(areas) {
  const lit = areas.map(([[L, C, h], share]) => ({ h, w: share * Math.min(1, C / 0.1) * Math.min(1, L / 0.3) }));
  const all = lit.reduce((s, x) => s + x.w, 0);
  let best = { share: 0, hue: 0 };
  for (let from = 0; from < 360; from += 5) {
    const w = lit.reduce((s, x) => s + (hueGap(x.h, from + 30) <= 30 ? x.w : 0), 0) / all;
    if (w > best.share) best = { share: w, hue: (from + 30) % 360 };
  }
  return best;
}
/** How far two pictures stand from each other: each colour of the one against the nearest of the other, by share. */
const labOf = ([L, C, h]) => [L, C * Math.cos((h * Math.PI) / 180) * 2, C * Math.sin((h * Math.PI) / 180) * 2];
function gapOf(p, q) {
  const one = (x, y) => x.reduce((s, [t, w]) => s + w * Math.min(...y.map(([u]) => Math.hypot(...labOf(t).map((v, i) => v - labOf(u)[i])))), 0);
  return (one(p, q) + one(q, p)) / 2;
}
const WALL = RUNS.map((run) => run.map((scene) => {
  const areas = areasOf(scene);
  return { ...scene, areas, lead: leadOf(areas) };
}));
const MONO = 0.85;
/** The weathers that are one colour: black and white, and a storm of sand. They are printed and left out of the bounds. */
const ONE = Object.freeze(['noir', 'sandstorm']);

ok('pictures_of_one_hue_are_few_and_hardly_ever_two_in_a_row', () => {
  let all = 0;
  let pairs = 0;
  let rest = 0;
  let others = 0;
  const by = {};
  WALL.forEach((run, i) => {
    const mono = run.map((s) => s.lead.share > MONO);
    const count = mono.filter(Boolean).length;
    all += count;
    run.forEach((s, k) => { const key = s.atmo ?? s.kind; by[key] ??= [0, 0]; by[key][0] += mono[k] ? 1 : 0; by[key][1]++; });
    pairs += mono.filter((x, k) => x && mono[k - 1]).length;
    const free = run.filter((s, k) => mono[k] && !ONE.includes(s.atmo)).length;
    rest += free;
    others += run.filter((s) => !ONE.includes(s.atmo)).length;
    assert.ok(free / SCENES <= 0.3, `run ${i}: ${free} of ${SCENES} pictures are one hue`);
  });
  console.log(`   ${Object.entries(by).map(([k, [a, b]]) => `${k} ${a}/${b}`).join(', ')}`);
  console.log(`   one hue ${((100 * all) / (SCENES * WALL.length)).toFixed(1)} %, two in a row ${((100 * pairs) / (SCENES * WALL.length)).toFixed(1)} %; without ${ONE.join(' and ')} ${((100 * rest) / others).toFixed(1)} %`);
  assert.ok(rest / others <= 1 / 6, `${rest} of ${others} pictures are one hue`);
  assert.ok(pairs / (SCENES * WALL.length) < 0.03, `${pairs} times two in a row`);
});

ok('no_hue_family_leads_a_run', () => {
  const total = new Map();
  WALL.forEach((run, i) => {
    const count = new Map();
    for (const s of run) {
      const f = Math.floor(s.lead.hue / 45);
      count.set(f, (count.get(f) ?? 0) + 1);
      total.set(f, (total.get(f) ?? 0) + 1);
    }
    assert.ok(Math.max(...count.values()) / SCENES <= 0.4, `run ${i}: ${JSON.stringify([...count])}`);
  });
  const most = Math.max(...total.values()) / (SCENES * WALL.length);
  console.log(`   the leading family of 45 degrees over all runs: ${(100 * most).toFixed(1)} %; ${JSON.stringify([...total].sort((a, b) => a[0] - b[0]))}`);
  assert.ok(most <= 0.25, `one family leads ${most}`);
});

ok('a_picture_stands_off_the_last_ten', () => {
  const gaps = [];
  WALL.forEach((run) => run.forEach((s, k) => {
    if (k > 0) gaps.push(Math.min(...run.slice(Math.max(0, k - 10), k).map((p) => gapOf(s.areas, p.areas))));
  }));
  gaps.sort((a, b) => a - b);
  const at = (q) => gaps[Math.floor(q * (gaps.length - 1))];
  console.log(`   the nearest of the last ten: ${[0, 0.05, 0.25, 0.5].map((q) => at(q).toFixed(3)).join(', ')} (least, 5 %, 25 %, middle)`);
  assert.ok(at(0.05) > 0.03 && at(0.5) > 0.06, `too near: ${at(0.05)}, ${at(0.5)}`);
});

ok('the_weathers_that_repaint_are_few_and_apart', () => {
  let seen = 0;
  for (const run of WALL) {
    let last = { noir: -99, blacklight: -99 };
    run.forEach((s, k) => {
      if (!(s.atmo in last)) return;
      seen++;
      assert.ok(k - last[s.atmo] > 10 && k - Math.max(...Object.values(last)) > 1, `${s.atmo} at ${k} after ${JSON.stringify(last)}`);
      last = { ...last, [s.atmo]: k };
    });
  }
  assert.ok(seen / (SCENES * WALL.length) < 0.14, `${seen} of ${SCENES * WALL.length}`);
});

console.log(`${n} ok`);
