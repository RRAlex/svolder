/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's readout and its bisect switches, asked for on the address: `?vg-debug` shows the
// readout, `?vg-debug=nosky,nodash` also turns the named parts off, to find on a phone what costs
// the most. The query rides through the core's own routing; a fragment does not (the core drops it
// at once). `?vg-debug=scope-ring` (also `scope-above`, `-stereo`, `-under`, `-sides`) forces the
// scope's placement, for checks and look runs. Pure: nothing here touches the page.

import { PLACEMENTS } from './scope.js';

import { SHAPES, STYLES } from './layers/lens.js';
import { SHOTS } from './motion.js';
import { PATTERNS as RIVER_PATTERNS } from './layers/river-pulse.js';
import { ACTIONS as LIGHT_ACTIONS } from './layers/light-rig.js'; // 0.41.0 4.2 hook
import { NAMES as OBJECT_NAMES } from './layers/objects-plan.js';
import { isLandWord } from './layers/land-morph.js';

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

/** The camera's words: `shot:<name>` keeps one shot on (a name of motion.js's SHOTS, or `plain` for
 * the old flight); `cut:1` cuts on every shot change and every peak. For stills and look runs. */
const shotWord = (w) => w.startsWith('shot:') && (SHOTS.includes(w.slice(5)) || w === 'shot:plain');

/** The river word: `river:<pattern>` (layers/river-pulse.js names) keeps one pattern of the water's
 * pulses on, for the look runs; `?vg-debug=river:ripples`. */
const riverWord = (w) => w.startsWith('river:') && RIVER_PATTERNS.includes(w.slice(6));

/** The light word: `light:<action>` (layers/light-rig.js names: sky, sun, fog, palette) keeps one
 * light cue firing at the drop's cadence, `light:off` stops them, for the look runs;
 * `?vg-debug=light:sun`. */
const lightWord = (w) => w === 'light:off'
  || (w.startsWith('light:') && LIGHT_ACTIONS.includes(w.slice(6)));

/** What a query string asks: `null` for no readout, else `{ scope: a forced placement or null, off:
 * Set of layer names, parts: Set of the page's parts (`dash`, `hud`, `panel`), switches: [the
 * switches in force], camera: `{ shot, cut }` or null, obj: a kept object's name or null, force:
 * `{ style, shape, pure }` of a lens kept on or null, river: a kept river pattern or null,
 * light: a kept light cue or `off` or null, unknown:
 * [words] }`. */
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
  const cut = words.includes('cut:1');
  return {
    camera: shot || cut ? { shot: shot ?? null, cut } : null,
    scope: words.map(forced).find(Boolean) ?? null,
    river: words.find(riverWord)?.slice(6) ?? null,
    light: words.find(lightWord)?.slice(6) ?? null, // 0.41.0 4.2 hook
    force,
    obj,
    off: new Set(known.filter((w) => Object.hasOwn(LAYER_SWITCHES, w))
      .map((w) => LAYER_SWITCHES[w])),
    parts: new Set(known.filter((w) => !Object.hasOwn(LAYER_SWITCHES, w)).map((w) => w.slice(2))),
    switches: known,
    unknown: words.filter((w) => !Object.hasOwn(SWITCHES, w) && !forced(w) && !lensWord(w)
      && !shotWord(w) && w !== 'cut:1' && !riverWord(w)
      && !lightWord(w) // 0.41.0 4.2 hook
      && !(w.startsWith('obj:') && OBJECT_NAMES.includes(w.slice(4)))
      && !isLandWord(w)),
  };
}

/** What this page was opened with (read once, so a step to another device, which drops the query
 * from the address, leaves the readout on). */
export const ASKED = debugOf(globalThis.location?.search);

/** `create` (layers.js `createLayers`) with the layers the address's `asked` switched off left
 * out: the maker the scene's wire is handed. */
export const withSwitches = (create, asked) => (gpu, options) => create(
  gpu, { ...options, off: asked?.off ?? new Set() },
);

/** `on` or `off` for a switch that is only `off` when it is false. */
const onOff = (value) => (value === false ? 'off' : 'on');

/** `value` to `digits` places, or `n/a` for no number. */
const num = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : 'n/a');

/**
 * The readout's lines from `read`: `{ perf, fps, canvas, dpr, switches }`. `perf` is the scene's
 * (`driver.perf()`, null before the scene is mounted), `fps` the draws in the last second, `canvas`
 * the backing size `[w, h]`. The first line names the tier as the picker's card does.
 */
export function readoutLines(read) {
  const {
    perf, fps, canvas, dpr, switches, force = null,
  } = read;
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
    `motion ${perf?.motion ?? 'n/a'}  detail ${perf?.detail ?? 'n/a'}`,
    ...(read.scope ? [`scope: ${read.scope} (forced)`] : []),
    switches.length ? `off: ${switches.join(' ')}` : 'off: nothing',
    ...(perf?.river ? [`river ${perf.river}${read.river ? ' (kept)' : ''}`] : []), // 0.41.0 3.3 hook
    ...(force ? [`lens kept: ${force.style}${force.pure ? ' (pure)' : ''} in ${force.shape}`] : []),
  ];
}
