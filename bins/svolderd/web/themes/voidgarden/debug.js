/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's readout and its bisect switches, asked for on the address: `?vg-debug` shows the
// readout, `?vg-debug=nosky,nodash` also turns the named parts off, to find on a phone what costs
// the most. The query rides through the core's own routing; a fragment does not (the core drops it
// at once). `?vg-debug=scope-ring` (also `scope-above`, `-stereo`, `-under`, `-sides`) forces the
// scope's placement, for checks and look runs. Pure: nothing here touches the page.

import { PLACEMENTS } from './scope.js';

import { SHAPES, STYLES } from './layers/lens.js';
import { coverCardOf, coverEffectOf } from './layers/cover-effects.js'; // 0.44.0 1.5 hook, 0.46.0 5.1 hook
import { ATMOS } from './layers/atmosphere-kinds.js'; // 0.44.0 2.1 hook
import { centreWord } from './layers/centre.js'; // 0.44.0 3.1 hook
import { FORMS as SLAB_FORMS, BODIES as SLAB_BODIES } from './layers/centre/slab-plan.js'; // 0.46.0 3.6 hook
import { pieceWord, surfaceWord } from './worlds/fill.js'; // 0.44.0 4.1 hook
import { VEILS } from './layers/veil-kinds.js'; // 0.44.0 5.1 hook
import { CUTS, SHOTS } from './motion.js'; // 0.43.0 3.9 hook
import { PATTERNS as RIVER_PATTERNS } from './layers/river-pulse.js';
import { ACTIONS as LIGHT_ACTIONS } from './layers/light-rig.js'; // 0.41.0 4.2 hook
import { NAMES as OBJECT_NAMES } from './layers/objects-plan.js';
import { isLandWord } from './layers/land-morph.js';
import { KIND_WORDS, CRYSTAL_FORMS, CHIMNEY_FORMS } from './layers/beacon-kinds.js'; // 0.43.0 3.7 hook; 0.46.0 4.3 hook
import { HITS, MOMENTS, PARTS, WARPS } from './vj/state.js'; // 0.43.0 1.1 hook
import { JOURNEY_KINDS, WORLD_KINDS } from './worlds/index.js';
import { isGridWord } from './worlds/grid.js'; // 0.43.0 2.8 hook
import { isDataWord } from './worlds/data.js'; // 0.43.0 2.8 hook
import { TUNNEL_STYLES, WATER_MOODS, isWord } from './worlds/looks.js'; // 0.43.0 L2.3 hook
import { FORMS as TUBE_FORMS } from './worlds/tunnel-shape.js'; // 0.46.0 4.2 hook
import { isSkyWord, programAsked, skyAsked } from './layers/sky-kinds.js'; // 0.43.0 2.3 hook
import { FLORA_WORDS, SPIRE_COVERS, SPIRE_FORMS, SPIRE_WORDS } from './layers/flora-kinds.js'; // 0.43.0 2.4 hook; 0.46.0 4.4 hook
import { WATER_WORDS } from './layers/water-kinds.js'; // 0.43.0 2.4 hook
import { PAL_WORDS } from './palette.js'; // 0.46.0 2.2 hook
import { isSpongeWord } from './worlds/tunnel-sponge.js'; // 0.46.0 4.1 hook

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
/** `bands:thin|pair|sweep|beat` holds the barcode accent on in that form (one that keeps its shape; `-turn` after the form: one that turns from a column into a bar), its life looping over the accent's own 0.6 s of the frame's time; 0.46.0 3.4 hook. */
const bandsOf = (w) => ['thin', 'pair', 'sweep', 'beat'].indexOf(w.replace('-turn', '')) + (w.endsWith('-turn') ? 4 : 0); // 0.46.0 3.4 hook
const bandsWord = (w) => /^bands:(thin|pair|sweep|beat)(-turn)?$/.test(w);
/** `dof:<0 to 1>` holds the depth of field's strength (a still has no calm passage to bring it); 0.46.0 2.3 hook. */
const dofWord = (w) => /^dof:(0|1|0?\.\d+)$/.test(w);

/** `aa:<none|fxaa|smaa>` holds the edge smoothing's level, whatever the budget has shed (SMAA runs on a WebGPU tier only: on
 * another it is the edge pass); 0.46.0 2.3 hook. */
const AA_WORDS = Object.freeze(['none', 'fxaa', 'smaa']);
const aaWord = (w) => w.startsWith('aa:') && AA_WORDS.includes(w.slice(3));

/** The camera's words: `shot:<name>` keeps one shot on (a name of motion.js's SHOTS, or `plain` for
 * the old flight); `cut:1` cuts on every shot change and every peak. For stills and look runs. */
const shotWord = (w) => w.startsWith('shot:') && (SHOTS.includes(w.slice(5)) || w === 'shot:plain');
/** `part:<name>` (intro, build, drop or break) holds the camera in that song part, for stills (the drop's wide lens, the
 * break's telephoto, the build's dolly zoom and faster flight). */
const partWord = (w) => w.startsWith('part:') && ['intro', 'build', 'drop', 'break'].includes(w.slice(5)); // 0.46.0 2.1 hook
/** `cut:<kind>` (a name of motion.js's CUTS) cuts of that kind alone, as `cut:1` does of any. */
const cutWord = (w) => w === 'cut:1' || (w.startsWith('cut:') && CUTS.includes(w.slice(4))); // 0.43.0 3.9 hook

/** The river word: `river:<pattern>` (layers/river-pulse.js names) keeps one pattern of the water's
 * pulses on, for the look runs; `?vg-debug=river:ripples`. */
const riverWord = (w) => w.startsWith('river:') && RIVER_PATTERNS.includes(w.slice(6));

/** The plant and water words: `flora:<word>` (layers/flora-kinds.js) plants that row in every world,
 * `water:<word>` (layers/water-kinds.js) gives every river that water; `?vg-debug=flora:cacti,water:lava`. */
const floraWord = (w) => w.startsWith('flora:') && FLORA_WORDS.includes(w.slice(6)); // 0.43.0 2.4 hook
/** The spire word: `spire:<needles|slabs|columns>` forms and `spire:<bare|moss|frost>` covers every rock spire (both may be asked). */
const spireWord = (w) => w.startsWith('spire:') && SPIRE_WORDS.includes(w.slice(6)); // 0.46.0 4.4 hook
/** The asked spire form and cover (indices), or null for neither. */
const spireAsked = (words) => { // 0.46.0 4.4 hook
  const ask = words.filter(spireWord).map((w) => w.slice(6));
  const form = SPIRE_FORMS.findIndex((f) => ask.includes(f));
  const cover = SPIRE_COVERS.findIndex((f) => ask.includes(f));
  return form < 0 && cover < 0 ? null : { form: form < 0 ? null : form, cover: cover < 0 ? null : cover };
};
const waterWord = (w) => w.startsWith('water:') && WATER_WORDS.includes(w.slice(6)); // 0.43.0 2.4 hook

/** The light word: `light:<action>` (layers/light-rig.js names: sky, sun, fog, palette) keeps one
 * light cue firing at the drop's cadence, `light:off` stops them, for the look runs;
 * `?vg-debug=light:sun`. */
const lightWord = (w) => w === 'light:off'
  || (w.startsWith('light:') && LIGHT_ACTIONS.includes(w.slice(6)));

/** The world word: `world:<kind>` (worlds/index.js `WORLD_KINDS`) shows that world for every seed, for the stills
 * and the look runs; `?vg-debug=world:tunnel`. */
const worldWord = (w) => w.startsWith('world:') && WORLD_KINDS.includes(w.slice(6));

/** The shafts word: `shafts:on` or `shafts:off` keeps the air pass's light shafts shown or away in every world (`?vg-debug=shafts:on`). */
const shaftsWord = (w) => w === 'shafts:on' || w === 'shafts:off'; // 0.46.0 2.5 hook
/** The haze word: `haze:off` keeps the depth haze away in every world, for the A/B of its look and cost (`?vg-debug=haze:off`). */
const hazeWord = (w) => w === 'haze:off'; // 0.46.0 2.5 hook
const slabWord = (w) => (w.startsWith('slab:') && SLAB_FORMS.includes(w.slice(5))) || (w.startsWith('slabbody:') && SLAB_BODIES.includes(w.slice(9))); // 0.46.0 3.6 hook
/** The slab's asked form and body (`slab:<form>`, `slabbody:<body>`), or null for neither. */
const slabOf = (words) => {
  const form = words.find((w) => w.startsWith('slab:') && slabWord(w))?.slice(5) ?? null;
  const body = words.find((w) => w.startsWith('slabbody:') && slabWord(w))?.slice(9) ?? null;
  return form || body ? { form, body } : null;
}; // 0.46.0 3.6 hook
const ashWord = (w) => w === 'ash:light' || w === 'ash:dim'; // 0.46.0 2.16 hook
/** The land tube's words (worlds/tunnel-shape.js): `tubeform:<round|square|hex|flower>` holds that section form, `tubewin:on|off`
 * shows its windows always or never, `tubefork:on|off` a side bore (a fork) always about 150 units ahead or never;
 * `?vg-debug=world:tunnel,tubeform:hex`. Lists only: the tube reads them itself. */
const tubeWord = (w) => (w.startsWith('tubeform:') && TUBE_FORMS.includes(w.slice(9))) || w === 'tubewin:on' || w === 'tubewin:off' || w === 'tubefork:on' || w === 'tubefork:off'; // 0.46.0 4.2 hook
/** The atmosphere word: `atmo:<name>` (layers/atmosphere-kinds.js `ATMOS`) shows that atmosphere over every world, `atmo:none`
 * none, for the stills and the look runs; `?vg-debug=atmo:storm`. */
const atmoWord = (w) => w === 'atmo:none' || (w.startsWith('atmo:') && ATMOS.includes(w.slice(5))); // 0.44.0 2.1 hook

/** The fill words: `<world>:<surface>` (a surface a world's fill registers, worlds/fill.js) shows that surface, `piece:<name>`
 * places that one set piece, `fill:off` builds no fill (the kit's neutrality check); an unknown name forces nothing:
 * `?vg-debug=world:tunnel,tunnel:carved`, `?vg-debug=world:tunnel,piece:fan`. */
const fillOffWord = (w) => w === 'fill:off'; // 0.44.0 4.1 hook
/** `shoal:on` forces the sea's glints to flash whatever the budget says, `shoal:off` draws none (worlds/fill/underwater.js reads them). */
const shoalWord = (w) => w === 'shoal:on' || w === 'shoal:off'; // 0.46.0 4.5 hook
/** The veil word: `veil:<name>` (layers/veil-kinds.js `VEILS`) shows that veil for every section, `veil:none` none, for the
 * stills and the look runs; `?vg-debug=veil:grain`. */
const veilWord = (w) => w === 'veil:none' || (w.startsWith('veil:') && VEILS.includes(w.slice(5))); // 0.44.0 5.1 hook

/** The palette word: `pal:<kind>` (palette.js `PAL_WORDS`: dark, mono, colour, none) gives the scene the colours of a made-up
 * cover, for the stills and the look runs; `?vg-debug=pal:colour`. */
const palWord = (w) => w.startsWith('pal:') && PAL_WORDS.includes(w.slice(4)); // 0.46.0 2.2 hook

/** The beacon word: `beacon:<kind>` (layers/beacon-kinds.js names) keeps one kind of beacon on;
 * `?vg-debug=beacon:lasers`. */
const beaconWord = (w) => w.startsWith('beacon:') && KIND_WORDS.includes(w.slice(7)); // 0.43.0 3.7 hook
/** The crystal and chimney words: `crystalform:<cluster|spire|shards>` shows the pillars' crystals in that form, `chimney:<slim|stacked|twisted>`
 * the masts in that silhouette (each keeps that kind of beacon on): `?vg-debug=world:ground,crystalform:spire`. */
const crystalWord = (w) => w.startsWith('crystalform:') && CRYSTAL_FORMS.includes(w.slice(12)); // 0.46.0 4.3 hook
const chimneyWord = (w) => w.startsWith('chimney:') && CHIMNEY_FORMS.includes(w.slice(8)); // 0.46.0 4.3 hook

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

/** The slow-start word: `slowstart:<warm|full|off>` pins the slow-start pace (vj/slowstart.js) for cards and
 * checks: `warm` 0.55, `full` 1 with the option on, `off` forces 1; `?vg-debug=slowstart:warm`. */
const slowStartWord = (w) => w.startsWith('slowstart:') && ['warm', 'full', 'off'].includes(w.slice(10)); // 0.46.0 5.2 hook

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
  if (lv.fxaa === false) out.push('fxaa'); // 0.46.0 2.3 hook
  if (lv.smaa === false) out.push('smaa'); // 0.46.0 2.3 hook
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
 * switches in force], camera: `{ shot, cut }` (and `part` when asked) or null, obj: a kept object's name or null, force:
 * `{ style, shape, pure }` of a lens kept on or null, river: a kept river pattern or null,
 * bands: the form (0 to 3, plus 4 when a turning one is asked) the barcode is held in or null, light: a kept light cue or `off` or null, surface: `{ world, surface }` of a fill surface kept or null, piece: a fill piece kept or null, fillOff: whether `fill:off` is asked, lenses: the lenses kept at once (1 to 3) or null, dof: the depth of field's held strength or null, aa: the edge smoothing held (`none`, `fxaa`, `smaa`) or null, vj: the VJ's words (`vjOf`) or null, world: the world
 * kind shown for every seed or null, atmo: the atmosphere shown over every world (`none` for none) or null, ash: the ash look kept (`light` or `dim`) or null, veil: the veil shown in every section (`none` for none) or null, flora, water: the forced plant and water words or null, unknown: [words] }`. */
export function debugOf(search) {
  const params = new URLSearchParams(search ?? '');
  if (!params.has('vg-debug')) return null;
  const words = params.get('vg-debug').split(',')
    .map((w) => w.trim().toLowerCase()).filter(Boolean);
  const known = words.filter((w) => Object.hasOwn(SWITCHES, w));
  const style = words.find((w) => w.startsWith('lens:'))?.slice(5);
  const shape = words.find((w) => w.startsWith('shape:'))?.slice(6);
  const pure = words.includes('pure:1');
  const formMorph = words.includes('formmorph:1'); // 0.46.0 3.1 hook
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
    || (w.startsWith('shape:') && LENS_SHAPES.includes(w.slice(6))) || w === 'pure:1' || w === 'formmorph:1'; // 0.46.0 3.1 hook (formmorph:1)
  const shot = words.find(shotWord)?.slice(5);
  const cutW = words.find(cutWord); // 0.43.0 3.9 hook
  const cut = cutW === undefined ? false : cutW === 'cut:1' || cutW.slice(4); // 0.43.0 3.9 hook
  const part = words.find(partWord)?.slice(5) ?? null; // 0.46.0 2.1 hook
  return {
    camera: shot || cut || part ? { shot: shot ?? null, cut, ...(part ? { part } : {}) } : null, // 0.46.0 2.1 hook
    scope: words.map(forced).find(Boolean) ?? null,
    river: words.find(riverWord)?.slice(6) ?? null,
    light: words.find(lightWord)?.slice(6) ?? null, // 0.41.0 4.2 hook
    vj: vjOf(words), // 0.43.0 1.1 hook
    slowstart: words.find(slowStartWord)?.slice(10) ?? null, // 0.46.0 5.2 hook
    world: words.find(worldWord)?.slice(6) ?? null,
    atmo: words.find(atmoWord)?.slice(5) ?? null, // 0.44.0 2.1 hook
    veil: words.find(veilWord)?.slice(5) ?? null, // 0.44.0 5.1 hook
    shafts: words.find(shaftsWord)?.slice(7) ?? null, // 0.46.0 2.5 hook
    haze: words.find(hazeWord)?.slice(5) ?? null, // 0.46.0 2.5 hook
    ash: words.find(ashWord)?.slice(4) ?? null, // 0.46.0 2.16 hook
    slab: slabOf(words), // 0.46.0 3.6 hook
    beacon: words.find(beaconWord)?.slice(7) ?? null, // 0.43.0 3.7 hook
    crystalform: words.find(crystalWord)?.slice(12) ?? null, // 0.46.0 4.3 hook
    chimney: words.find(chimneyWord)?.slice(8) ?? null, // 0.46.0 4.3 hook
    lenses: Number(words.find(lensesWord)?.slice(7)) || null, // 0.43.0 3.1 hook
    aa: words.find(aaWord)?.slice(3) ?? null, // 0.46.0 2.3 hook
    bands: words.some(bandsWord) ? bandsOf(words.find(bandsWord).slice(6)) : null, // 0.46.0 3.4 hook
    dof: words.some(dofWord) ? Number(words.find(dofWord).slice(4)) : null, // 0.46.0 2.3 hook
    coverLens: words.map(coverEffectOf).find(Boolean) ?? null, // 0.44.0 1.5 hook
    coverCard: words.map(coverCardOf).find(Boolean) ?? null, // 0.46.0 5.1 hook
    centre: words.map(centreWord).find(Boolean) ?? null, // 0.44.0 3.1 hook
    surface: words.map(surfaceWord).find(Boolean) ?? null, // 0.44.0 4.1 hook
    piece: words.map(pieceWord).find(Boolean) ?? null, // 0.44.0 4.1 hook
    fillOff: words.some(fillOffWord), // 0.44.0 4.1 hook
    sky: skyAsked(words), // 0.43.0 2.3 hook
    program: programAsked(words), // 0.43.0 2.3 hook
    flora: words.find(floraWord)?.slice(6) ?? null, // 0.43.0 2.4 hook
    water: words.find(waterWord)?.slice(6) ?? null, // 0.43.0 2.4 hook
    spire: spireAsked(words), // 0.46.0 4.4 hook
    pal: words.find(palWord)?.slice(4) ?? null, // 0.46.0 2.2 hook
    force,
    formMorph, // 0.46.0 3.1 hook
    obj,
    off: new Set(known.filter((w) => Object.hasOwn(LAYER_SWITCHES, w))
      .map((w) => LAYER_SWITCHES[w])),
    parts: new Set(known.filter((w) => !Object.hasOwn(LAYER_SWITCHES, w)).map((w) => w.slice(2))),
    switches: known,
    unknown: words.filter((w) => !Object.hasOwn(SWITCHES, w) && !forced(w) && !lensWord(w)
      && !shotWord(w) && !cutWord(w) && !riverWord(w) && !partWord(w) // 0.43.0 3.9 hook; 0.46.0 2.1 hook
      && !lightWord(w) // 0.41.0 4.2 hook
      && !vjWord(w) // 0.43.0 1.1 hook
      && !slowStartWord(w) // 0.46.0 5.2 hook
      && !worldWord(w)
      && !atmoWord(w) // 0.44.0 2.1 hook
      && !veilWord(w) // 0.44.0 5.1 hook
      && !shaftsWord(w) && !hazeWord(w) // 0.46.0 2.5 hook
      && !ashWord(w) // 0.46.0 2.16 hook
      && !tubeWord(w) // 0.46.0 4.2 hook
      && !slabWord(w) // 0.46.0 3.6 hook
      && !isGridWord(w) && !isDataWord(w) // 0.43.0 2.8 hook
      && !isWord(w, 'underwater:', WATER_MOODS.map((m) => m.name)) && !isWord(w, 'tunnel:', TUNNEL_STYLES) // 0.43.0 L2.3 hook
      && !shoalWord(w) // 0.46.0 4.5 hook
      && !beaconWord(w) // 0.43.0 3.7 hook
      && !crystalWord(w) && !chimneyWord(w) // 0.46.0 4.3 hook
      && !lensesWord(w) // 0.43.0 3.1 hook
      && !dofWord(w) && !aaWord(w) // 0.46.0 2.3 hook
      && !bandsWord(w) // 0.46.0 3.4 hook
      && !coverEffectOf(w) // 0.44.0 1.5 hook
      && !coverCardOf(w) // 0.46.0 5.1 hook
      && !centreWord(w) // 0.44.0 3.1 hook
      && !surfaceWord(w) && !pieceWord(w) && !fillOffWord(w) // 0.44.0 4.1 hook
      && !isSkyWord(w) // 0.43.0 2.3 hook
      && !floraWord(w) && !waterWord(w) // 0.43.0 2.4 hook
      && !spireWord(w) // 0.46.0 4.4 hook
      && !palWord(w) // 0.46.0 2.2 hook
      && !isSpongeWord(w) // 0.46.0 4.1 hook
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
