/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's readout and its bisect switches, asked for on the address: `?vg-debug` shows the
// readout, `?vg-debug=nosky,nodash` also turns the named parts off, to find on a phone what costs
// the most. The query rides through the core's own routing; a fragment does not (the core drops it
// at once). `?vg-debug=scope-ring` (also `scope-above`, `-stereo`, `-under`, `-sides`) forces the
// scope's placement, for checks and look runs. Pure: nothing here touches the page.

import { PLACEMENTS } from './scope.js';

import { SHAPES, STYLES } from './layers/lens.js';
import { coverEffectOf } from './layers/cover-effects.js'; // 0.44.0 1.5 hook
import { ATMOS } from './layers/atmosphere-kinds.js'; // 0.44.0 2.1 hook
import { centreWord } from './layers/centre.js'; // 0.44.0 3.1 hook
import { pieceWord, surfaceWord } from './worlds/fill.js'; // 0.44.0 4.1 hook
import { VEILS } from './layers/veil-kinds.js'; // 0.44.0 5.1 hook
import { CUTS, SHOTS } from './motion.js'; // 0.43.0 3.9 hook
import { PATTERNS as RIVER_PATTERNS } from './layers/river-pulse.js';
import { ACTIONS as LIGHT_ACTIONS } from './layers/light-rig.js'; // 0.41.0 4.2 hook
import { NAMES as OBJECT_NAMES } from './layers/objects-plan.js';
import { isLandWord } from './layers/land-morph.js';
import { KIND_WORDS } from './layers/beacon-kinds.js'; // 0.43.0 3.7 hook
import { HITS, MOMENTS, PARTS, WARPS } from './vj/state.js'; // 0.43.0 1.1 hook
import { JOURNEY_KINDS, WORLD_KINDS } from './worlds/index.js';
import { isGridWord } from './worlds/grid.js'; // 0.43.0 2.8 hook
import { isDataWord } from './worlds/data.js'; // 0.43.0 2.8 hook
import { TUNNEL_STYLES, WATER_MOODS, isWord } from './worlds/looks.js'; // 0.43.0 L2.3 hook
import { isSkyWord, programAsked, skyAsked } from './layers/sky-kinds.js'; // 0.43.0 2.3 hook
import { FLORA_WORDS } from './layers/flora-kinds.js'; // 0.43.0 2.4 hook
import { WATER_WORDS } from './layers/water-kinds.js'; // 0.43.0 2.4 hook

/** The switches that turn off one layer of the scene (its name in layers.js). */
export const LAYER_SWITCHES = Object.freeze({
  nosky: 'sky',
  noland: 'land',
  noriver: 'river',
  noflora: 'flora',
  nobeacons: 'beacons',
  nohero: 'hero',
  noparticles: 'particles',
  nomarks: 'marks',
  noobjects: 'objects',
  nopost: 'post',
});

/** The switches: each turns off one layer or one part of the page, with what it takes away. */
export const SWITCHES = Object.freeze({
  nosky: 'the sky',
  noland: 'the land',
  noriver: 'the river',
  noflora: 'the plants',
  nobeacons: 'the beacons',
  nohero: 'the hero',
  noparticles: 'the particles',
  nomarks: 'the marks: the analysis drawn into the world',
  noobjects: 'the objects: moon, fire, flyers, art, the bike',
  nopost: 'the post chain: bloom, grain and the rest',
  nodash: 'the dash along the bottom',
  nohud: 'the HUD',
  nopanel: 'the audio panel',
});

/** The placement a word forces (`scope-ring` is `ring`), or null. */
const forced = (word) => PLACEMENTS.find((p) => word === `scope-${p}`) ?? null;

/** The lens words: `lens:<style>` and `shape:<shape>` keep one lens on (layers/lens.js names), for
 * the stills and the look runs; `?vg-debug=lens:ikeda,shape:ring`. A style alone takes the ring, and
 * `pure:1` makes the Ikeda the drop's pure black and white. */
const LENS_STYLES = STYLES;
const LENS_SHAPES = SHAPES;

/** The content word (0.43.0 3.1): `lenses:<n>` (1 to 3) keeps that many lenses on at once, where the budget's
 * rung allows them; `?vg-debug=lenses:3`. */
const lensesWord = (w) => /^lenses:[123]$/.test(w);

/** The camera's words: `shot:<name>` keeps one shot on (a name of motion.js's SHOTS, or `plain` for
 * the old flight); `cut:1` cuts on every shot change and every peak. For stills and look runs. */
const shotWord = (w) => w.startsWith('shot:') && (SHOTS.includes(w.slice(5)) || w === 'shot:plain');
/** `cut:<kind>` (a name of motion.js's CUTS) cuts of that kind alone, as `cut:1` does of any. */
const cutWord = (w) => w === 'cut:1' || (w.startsWith('cut:') && CUTS.includes(w.slice(4))); // 0.43.0 3.9 hook

/** The river word: `river:<pattern>` (layers/river-pulse.js names) keeps one pattern of the water's
 * pulses on, for the look runs; `?vg-debug=river:ripples`. */
const riverWord = (w) => w.startsWith('river:') && RIVER_PATTERNS.includes(w.slice(6));

/** The plant and water words: `flora:<word>` (layers/flora-kinds.js) plants that row in every world,
 * `water:<word>` (layers/water-kinds.js) gives every river that water; `?vg-debug=flora:cacti,water:lava`. */
const floraWord = (w) => w.startsWith('flora:') && FLORA_WORDS.includes(w.slice(6)); // 0.43.0 2.4 hook
const waterWord = (w) => w.startsWith('water:') && WATER_WORDS.includes(w.slice(6)); // 0.43.0 2.4 hook

/** The light word: `light:<action>` (layers/light-rig.js names: sky, sun, fog, palette) keeps one
 * light cue firing at the drop's cadence, `light:off` stops them, for the look runs;
 * `?vg-debug=light:sun`. */
const lightWord = (w) => w === 'light:off'
  || (w.startsWith('light:') && LIGHT_ACTIONS.includes(w.slice(6)));

/** The world word: `world:<kind>` (worlds/index.js `WORLD_KINDS`) shows that world for every seed, for the stills
 * and the look runs; `?vg-debug=world:tunnel`. */
const worldWord = (w) => w.startsWith('world:') && WORLD_KINDS.includes(w.slice(6));

/** The atmosphere word: `atmo:<name>` (layers/atmosphere-kinds.js `ATMOS`) shows that atmosphere over every world, `atmo:none`
 * none, for the stills and the look runs; `?vg-debug=atmo:storm`. */
const atmoWord = (w) => w === 'atmo:none' || (w.startsWith('atmo:') && ATMOS.includes(w.slice(5))); // 0.44.0 2.1 hook

/** The fill words: `<world>:<surface>` (a surface a world's fill registers, worlds/fill.js) shows that surface, `piece:<name>`
 * places that one set piece, `fill:off` builds no fill (the kit's neutrality check); an unknown name forces nothing:
 * `?vg-debug=world:tunnel,tunnel:carved`, `?vg-debug=world:tunnel,piece:fan`. */
const fillOffWord = (w) => w === 'fill:off'; // 0.44.0 4.1 hook
/** The veil word: `veil:<name>` (layers/veil-kinds.js `VEILS`) shows that veil for every section, `veil:none` none, for the
 * stills and the look runs; `?vg-debug=veil:grain`. */
const veilWord = (w) => w === 'veil:none' || (w.startsWith('veil:') && VEILS.includes(w.slice(5))); // 0.44.0 5.1 hook

/** The beacon word: `beacon:<kind>` (layers/beacon-kinds.js names) keeps one kind of beacon on;
 * `?vg-debug=beacon:lasers`. */
const beaconWord = (w) => w.startsWith('beacon:') && KIND_WORDS.includes(w.slice(7)); // 0.43.0 3.7 hook

/** The live VJ's words: `vj:off` keeps the VJ's state neutral, `part:<part>`, `moment:<name>`,
 * `hit:<name>` and `warp:<name>` (vj/state.js names) force one on the next downbeat and again 2 bars
 * after it ends, `journey:<kind>` (worlds/index.js `JOURNEY_KINDS`) does the same with a world change by that
 * journey, `title` asks for the title once, `memory:off` loads and saves nothing and starts with an empty
 * memory; `?vg-debug=moment:shatter,hit:white`. */
const vjWord = (w) => w === 'vj:off' || w === 'title' || w === 'memory:off'
  || (w.startsWith('part:') && PARTS.includes(w.slice(5)))
  || (w.startsWith('moment:') && MOMENTS.includes(w.slice(7)))
  || (w.startsWith('hit:') && HITS.includes(w.slice(4)))
  || (w.startsWith('warp:') && WARPS.includes(w.slice(5)))
  || (w.startsWith('journey:') && JOURNEY_KINDS.includes(w.slice(8)));

/** The budget's VJ rungs (budget.js) a forced word keeps on whatever the ladder has shed, so a look run
 * shows what it forces: `vjfx` for a forced moment or warp (the heavy kinds and the frame warps), `drift` for
 * the drift moment or warp, `wfx` for a forced world (`world:<kind>`). `asked`: `{ vj, world }` (`vjOf`'s,
 * the world word's kind). Null when no word forces one. */
export function forcedRungs(asked) {
  const vj = asked?.vj && !asked.vj.off ? asked.vj : null;
  const drift = vj?.moment === 'drift' || vj?.warp === 'drift';
  const vjfx = Boolean((vj?.moment && vj.moment !== 'drift') || (vj?.warp && vj.warp !== 'drift'));
  const wfx = Boolean(asked?.world);
  return drift || vjfx || wfx ? Object.freeze({ drift, vjfx, wfx }) : null;
}

/** The names of what the budget's levels `lv` (budget.js `levels`) have given up: the live VJ's rungs
 * (`drift/2` at half size), then the backdrop's, the particles', the post's, the effects' and the hero's.
 * `forced` (`forcedRungs`) marks a rung a word keeps on as `(<name> kept)`. */
export function shedOf(lv, forced = null) {
  if (!lv) return [];
  const out = [];
  const vj = (name, gone, keep) => { if (gone) out.push(keep ? `(${name} kept)` : name); };
  vj(lv.drift === 0 ? 'drift' : 'drift/2', lv.drift < 1, forced?.drift);
  vj('vjfx', lv.vjfx === false, forced?.vjfx);
  vj('wfx', lv.wfx === false, forced?.wfx);
  if (lv.lenses < 3) out.push(`lenses:${lv.lenses}`);
  for (const k of ['sky', 'water', 'det', 'rings', 'flora', 'back', 'q', 'post', 'hero']) {
    if (lv[k] < 1) out.push(k);
  }
  if (lv.bloom2 === false) out.push('bloom2');
  if (lv.grit === false) out.push('grit');
  return out;
}

/** What the VJ words ask: `{ off, part, moment, hit, warp, journey, title, memoryOff }`, or null for none. */
function vjOf(words) {
  if (!words.some(vjWord)) return null;
  const named = (prefix, list) => {
    const w = words.find((x) => x.startsWith(prefix) && list.includes(x.slice(prefix.length)));
    return w ? w.slice(prefix.length) : null;
  };
  return {
    off: words.includes('vj:off'),
    part: named('part:', PARTS),
    moment: named('moment:', MOMENTS),
    hit: named('hit:', HITS),
    warp: named('warp:', WARPS),
    journey: named('journey:', JOURNEY_KINDS),
    title: words.includes('title'),
    memoryOff: words.includes('memory:off'),
  };
}

/** What a query string asks: `null` for no readout, else `{ scope: a forced placement or null, off:
 * Set of layer names, parts: Set of the page's parts (`dash`, `hud`, `panel`), switches: [the
 * switches in force], camera: `{ shot, cut }` or null, obj: a kept object's name or null, force:
 * `{ style, shape, pure }` of a lens kept on or null, river: a kept river pattern or null,
 * light: a kept light cue or `off` or null, surface: `{ world, surface }` of a fill surface kept or null, piece: a fill piece kept or null, fillOff: whether `fill:off` is asked, lenses: the lenses kept at once (1 to 3) or null, vj: the VJ's words (`vjOf`) or null, world: the world
 * kind shown for every seed or null, atmo: the atmosphere shown over every world (`none` for none) or null, veil: the veil shown in every section (`none` for none) or null, flora, water: the forced plant and water words or null, unknown: [words] }`. */
export function debugOf(search) {
  const params = new URLSearchParams(search ?? '');
  if (!params.has('vg-debug')) return null;
  const words = params.get('vg-debug').split(',')
    .map((w) => w.trim().toLowerCase()).filter(Boolean);
  const known = words.filter((w) => Object.hasOwn(SWITCHES, w));
  const style = words.find((w) => w.startsWith('lens:'))?.slice(5);
  const shape = words.find((w) => w.startsWith('shape:'))?.slice(6);
  const pure = words.includes('pure:1');
  // `obj:<name>` keeps one object of the objects layer in view (layers/objects-plan.js names)
  const objName = words.find((w) => w.startsWith('obj:'))?.slice(4);
  const obj = OBJECT_NAMES.includes(objName) ? objName : null;
  const force = LENS_STYLES.includes(style) || LENS_SHAPES.includes(shape) || pure
    ? {
      style: LENS_STYLES.includes(style) ? style : 'ikeda',
      shape: LENS_SHAPES.includes(shape) ? shape : 'ring',
      pure,
    }
    : null;
  const lensWord = (w) => (w.startsWith('lens:') && LENS_STYLES.includes(w.slice(5)))
    || (w.startsWith('shape:') && LENS_SHAPES.includes(w.slice(6))) || w === 'pure:1';
  const shot = words.find(shotWord)?.slice(5);
  const cutW = words.find(cutWord); // 0.43.0 3.9 hook
  const cut = cutW === undefined ? false : cutW === 'cut:1' || cutW.slice(4); // 0.43.0 3.9 hook
  return {
    camera: shot || cut ? { shot: shot ?? null, cut } : null,
    scope: words.map(forced).find(Boolean) ?? null,
    river: words.find(riverWord)?.slice(6) ?? null,
    light: words.find(lightWord)?.slice(6) ?? null, // 0.41.0 4.2 hook
    vj: vjOf(words), // 0.43.0 1.1 hook
    world: words.find(worldWord)?.slice(6) ?? null,
    atmo: words.find(atmoWord)?.slice(5) ?? null, // 0.44.0 2.1 hook
    veil: words.find(veilWord)?.slice(5) ?? null, // 0.44.0 5.1 hook
    beacon: words.find(beaconWord)?.slice(7) ?? null, // 0.43.0 3.7 hook
    lenses: Number(words.find(lensesWord)?.slice(7)) || null, // 0.43.0 3.1 hook
    coverLens: words.map(coverEffectOf).find(Boolean) ?? null, // 0.44.0 1.5 hook
    centre: words.map(centreWord).find(Boolean) ?? null, // 0.44.0 3.1 hook
    surface: words.map(surfaceWord).find(Boolean) ?? null, // 0.44.0 4.1 hook
    piece: words.map(pieceWord).find(Boolean) ?? null, // 0.44.0 4.1 hook
    fillOff: words.some(fillOffWord), // 0.44.0 4.1 hook
    sky: skyAsked(words), // 0.43.0 2.3 hook
    program: programAsked(words), // 0.43.0 2.3 hook
    flora: words.find(floraWord)?.slice(6) ?? null, // 0.43.0 2.4 hook
    water: words.find(waterWord)?.slice(6) ?? null, // 0.43.0 2.4 hook
    force,
    obj,
    off: new Set(known.filter((w) => Object.hasOwn(LAYER_SWITCHES, w))
      .map((w) => LAYER_SWITCHES[w])),
    parts: new Set(known.filter((w) => !Object.hasOwn(LAYER_SWITCHES, w)).map((w) => w.slice(2))),
    switches: known,
    unknown: words.filter((w) => !Object.hasOwn(SWITCHES, w) && !forced(w) && !lensWord(w)
      && !shotWord(w) && !cutWord(w) && !riverWord(w) // 0.43.0 3.9 hook
      && !lightWord(w) // 0.41.0 4.2 hook
      && !vjWord(w) // 0.43.0 1.1 hook
      && !worldWord(w)
      && !atmoWord(w) // 0.44.0 2.1 hook
      && !veilWord(w) // 0.44.0 5.1 hook
      && !isGridWord(w) && !isDataWord(w) // 0.43.0 2.8 hook
      && !isWord(w, 'underwater:', WATER_MOODS.map((m) => m.name)) && !isWord(w, 'tunnel:', TUNNEL_STYLES) // 0.43.0 L2.3 hook
      && !beaconWord(w) // 0.43.0 3.7 hook
      && !lensesWord(w) // 0.43.0 3.1 hook
      && !coverEffectOf(w) // 0.44.0 1.5 hook
      && !centreWord(w) // 0.44.0 3.1 hook
      && !surfaceWord(w) && !pieceWord(w) && !fillOffWord(w) // 0.44.0 4.1 hook
      && !isSkyWord(w) // 0.43.0 2.3 hook
      && !floraWord(w) && !waterWord(w) // 0.43.0 2.4 hook
      && !(w.startsWith('obj:') && OBJECT_NAMES.includes(w.slice(4)))
      && !isLandWord(w)),
  };
}

/** What this page was opened with (read once, so a step to another device, which drops the query
 * from the address, leaves the readout on). */
export const ASKED = debugOf(globalThis.location?.search);

/** `create` (layers.js `createLayers`) with the layers the address's `asked` switched off left
 * out and the world it forced: the maker the scene's wire is handed. */
export const withSwitches = (create, asked) => (gpu, options) => create(gpu, { ...options, off: asked?.off ?? new Set(), world: asked?.world ?? null, centre: asked?.centre ?? null }); // 0.44.0 3.1 hook

/** `on` or `off` for a switch that is only `off` when it is false. */
const onOff = (value) => (value === false ? 'off' : 'on');

/** `value` to `digits` places, or `n/a` for no number. */
const num = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : 'n/a');

/** The live VJ's line: `vj <part> t<tension> · moment <kind|-> · hit <kind|-> · drift <on|off> ·
 * tokens <n>`, with `held by Still` when a forced word meets a level of 0, or `vj off`. `state` is the
 * driver's (`perf.vj`: `{ part, tension, moment, hit, drift, tokens, level }`), `asked` the address's. */
function vjLines(state, asked) {
  if (asked?.off) return ['vj off'];
  if (!state) return [];
  const forced = asked && (asked.part || asked.moment || asked.hit || asked.warp || asked.journey || asked.title);
  const held = forced && state.level <= 0 ? ' · held by Still' : '';
  return [
    `vj ${state.part ?? '-'} t${num(state.tension, 2)} · moment ${state.moment ?? '-'} · `
      + `hit ${state.hit ?? '-'} · drift ${state.drift ? 'on' : 'off'} · tokens ${num(state.tokens, 1)}${held}`,
  ];
}

/**
 * The readout's lines from `read`: `{ perf, fps, canvas, dpr, switches }`. `perf` is the scene's
 * (`driver.perf()`, null before the scene is mounted), `fps` the draws in the last second, `canvas`
 * the backing size `[w, h]`, `vj` the address's VJ words. The first line names the tier as the picker's card does.
 */
export function readoutLines(read) {
  const {
    perf, fps, canvas, dpr, switches, force = null, vj = null, world = null,
  } = read;
  const shed = shedOf(perf, forcedRungs({ vj, world }));
  const gpu = Number.isFinite(perf?.gpuMs) ? `${num(perf.gpuMs)} ms` : 'n/a';
  const tier = perf?.words ?? (perf?.tier === 'none' ? 'no GPU scene' : 'starting');
  return [
    tier,
    `${num(fps, 0)} draws/s  asked ${perf?.asked ? `${num(perf.asked, 0)} ms` : 'every frame'}`,
    `draw ${num(perf?.ms)} ms  gpu ${gpu}`,
    `canvas ${canvas[0]}x${canvas[1]}  dpr ${dpr}`,
    `scale ${num(perf?.scale, 2)}  back ${num(perf?.back, 2)}  capped ${perf?.capped ? 'yes' : 'no'}  `
      + `step ${perf?.step ?? 0}/${perf?.rungs ?? 0}`,
    `sky ${num(perf?.sky, 1)}  water ${num(perf?.water, 1)}  det ${num(perf?.det, 1)}  `
      + `rings ${num(perf?.rings, 2)}  flora ${num(perf?.flora, 2)}`,
    `q ${num(perf?.q, 2)}  post ${num(perf?.post, 1)}  grit ${onOff(perf?.grit)}  `
      + `bloom2 ${onOff(perf?.bloom2)}  hero ${num(perf?.hero, 2)}`,
    `shed: ${shed.length ? shed.join(' ') : 'none'}`,
    `motion ${perf?.motion ?? 'n/a'}  detail ${perf?.detail ?? 'n/a'}`,
    ...(read.scope ? [`scope: ${read.scope} (forced)`] : []),
    switches.length ? `off: ${switches.join(' ')}` : 'off: nothing',
    ...(perf?.river ? [`river ${perf.river}${read.river ? ' (kept)' : ''}`] : []), // 0.41.0 3.3 hook
    ...(perf?.world ? [`world ${perf.world.kind}${perf.world.off.length ? ` (hides ${perf.world.off.join(' ')})` : ''}`] : []),
    ...vjLines(perf?.vj ?? null, vj),
    ...(force ? [`lens kept: ${force.style}${force.pure ? ' (pure)' : ''} in ${force.shape}`] : []),
  ];
}
