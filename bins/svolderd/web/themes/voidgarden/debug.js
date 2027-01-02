/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's readout and its bisect switches, asked for on the address: `?vg-debug` shows the
// readout, `?vg-debug=nosky,nodash` also turns the named parts off, to find on a phone what costs
// the most. The query rides through the core's own routing; a fragment does not (the core drops it
// at once). `?vg-debug=scope-ring` (also `scope-above`, `-stereo`, `-under`, `-sides`) forces the
// scope's placement, for checks and look runs. `?vg-debug=fps` shows one short line in place of the readout, alone or with other
// words. Pure: nothing here touches the page.

import { PLACEMENTS } from './scope.js';

import { SHAPES, STYLES } from './layers/lens.js';
import { coverCardOf, coverEffectOf } from './layers/cover-effects.js';
import { ATMOS } from './layers/atmosphere-kinds.js';
import { centreWord } from './layers/centre.js';
import { FORMS as SLAB_FORMS, BODIES as SLAB_BODIES } from './layers/centre/slab-plan.js';
import { FIGURES as SLAB_MOVES } from './layers/centre/slab-dance.js';
import { FIGURES as SPHERE_MOVES, MUSIC as SPHERE_POSES } from './layers/centre/shell-dance.js';
import { FIGURES as RIBBON_MOVES, LOOKS as RIBBON_LOOKS, MUSIC as RIBBON_FORMS } from './layers/centre/ribbon-dance.js';
import { pieceWord, surfaceWord } from './worlds/fill.js';
import { patchWord } from './vj/patch.js';
import { STRENGTHS as RHYTHMS } from './vj/rhythm.js';
import { VEILS } from './layers/veil-kinds.js';
import { CUTS, SHOTS } from './motion.js';
import { PACES } from './flight-drive.js';
import { RUSHES } from './flight-gait.js';
import { turnWord } from './flight-acro.js';
import { rollWord } from './flight-roll.js';
import { PATTERNS as RIVER_PATTERNS } from './layers/river-pulse.js';
import { ACTIONS as LIGHT_ACTIONS } from './layers/light-rig.js';
import { NAMES as OBJECT_NAMES } from './layers/objects-plan.js';
import { isLandWord } from './layers/land-morph.js';
import { isFormWord } from './proto/forms.js';
import { isMoodWord } from './proto/mood.js';
import { isGuestWord } from './proto/guests.js';
import { isProtoWord } from './proto/index.js';
import { patternWord } from './tsl/pattern.js';
import { callWord } from './vj/ball-or-wheel.js';
import { mixWord } from './proto/mix.js';
import { isMeltWord } from './layers/melt-plan.js';
import { isLightsWord } from './layers/cover-lights-plan.js';
import { isFoldWord } from './layers/fold-plan.js';
import { KIND_WORDS, CRYSTAL_FORMS, CHIMNEY_FORMS } from './layers/beacon-kinds.js';
import { HITS, MOMENTS, PARTS, WARPS } from './vj/state.js';
import { hostOf, isKindWord } from './proto/kinds.js';
import { JOURNEY_KINDS, WORLD_KINDS } from './worlds/index.js';
import { isGridWord } from './worlds/grid.js';
import { isDataWord } from './worlds/data.js';
import { TUNNEL_STYLES, WATER_MOODS, isWord } from './worlds/looks.js';
import { FORMS as TUBE_FORMS } from './worlds/tunnel-shape.js';
import { isSkyWord, programAsked, skyAsked } from './layers/sky-kinds.js';
import { FLORA_WORDS, SPIRE_COVERS, SPIRE_FORMS, SPIRE_WORDS } from './layers/flora-kinds.js';
import { WATER_WORDS } from './layers/water-kinds.js';
import { PAL_WORDS } from './palette.js';
import { isSpongeWord } from './worlds/tunnel-sponge.js';
import { askedWords } from './address.js';
import { CHOICE_WORDS } from './states.js';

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

/** The word that shows the frame counter's one line and no readout; it asks nothing of the scene. */
const FPS_WORD = 'fps';

/** The placement a word forces (`scope-ring` is `ring`), or null. */
const forced = (word) => PLACEMENTS.find((p) => word === `scope-${p}`) ?? null;

/** The lens words: `lens:<style>` and `shape:<shape>` keep one lens on (layers/lens.js names), for
 * the stills and the look runs; `?vg-debug=lens:ikeda,shape:ring`. A style alone takes the ring, and
 * `pure:1` makes the Ikeda the drop's pure black and white. */
const LENS_STYLES = STYLES;
const LENS_SHAPES = SHAPES;

/** The content word: `lenses:<n>` (1 to 3) keeps that many lenses on at once, where the budget's
 * rung allows them; `?vg-debug=lenses:3`. */
const lensesWord = (w) => /^lenses:[123]$/.test(w);
/** `bands:thin|pair|sweep|beat` holds the barcode accent on in that form (one that keeps its shape; `-turn` after the form: one that turns from a column into a bar), its life looping over the accent's own 0.6 s of the frame's time. */
const bandsOf = (w) => ['thin', 'pair', 'sweep', 'beat'].indexOf(w.replace('-turn', '')) + (w.endsWith('-turn') ? 4 : 0);
const bandsWord = (w) => /^bands:(thin|pair|sweep|beat)(-turn)?$/.test(w);
/** `dof:<0 to 1>` holds the depth of field's strength (a still has no calm passage to bring it). */
const dofWord = (w) => /^dof:(0|1|0?\.\d+)$/.test(w);

/** `aa:<none|fxaa|smaa>` holds the edge smoothing's level, whatever the budget has shed (SMAA runs on a WebGPU tier only: on
 * another it is the edge pass). */
const AA_WORDS = Object.freeze(['none', 'fxaa', 'smaa']);
const aaWord = (w) => w.startsWith('aa:') && AA_WORDS.includes(w.slice(3));

/** The camera's words: `shot:<name>` keeps one shot on (a name of motion.js's SHOTS, or `plain` for
 * the old flight); `cut:1` cuts on every shot change and every peak. For stills and look runs. */
const shotWord = (w) => w.startsWith('shot:') && (SHOTS.includes(w.slice(5)) || w === 'shot:plain');
/** `part:<name>` (intro, build, drop or break) holds the camera in that song part, for stills (the drop's wide lens, the
 * break's telephoto, the build's dolly zoom and faster flight). */
const partWord = (w) => w.startsWith('part:') && ['intro', 'build', 'drop', 'break'].includes(w.slice(5));
/** `fly:<now|fast|faster>` (flight-drive.js's PACES) flies at that setting: `now` the plain factor by the song's part, `fast` and `faster` by what
 * the music does. */
const flyWord = (w) => w.startsWith('fly:') && Object.hasOwn(PACES, w.slice(4));
/** `rush:<middle|short|long|off>` (flight-gait.js's RUSHES): when the flight rushes and for how long; `off` flies by the heat alone. */
const rushWord = (w) => w.startsWith('rush:') && Object.hasOwn(RUSHES, w.slice(5));
/** `turn:<figure>` (flight-acro.js's TURNS) turns the camera over that way again and again; `turn:more` shows its figures twice as often, `turn:off` none;
 * `turn:<degrees>` holds the view turned by so much, for stills. */
const turnAsked = (w) => w.startsWith('turn:') && turnWord(w.slice(5)) !== null;
/** `roll:on` (flight-roll.js) turns the view slowly in a place one flies through again and again, `roll:back` with a stop on its back, `roll:off` never. */
const rollAsked = (w) => w.startsWith('roll:') && rollWord(w.slice(5)) !== null;
/** `cut:<kind>` (a name of motion.js's CUTS) cuts of that kind alone, as `cut:1` does of any. */
const cutWord = (w) => w === 'cut:1' || (w.startsWith('cut:') && CUTS.includes(w.slice(4)));

/** The river word: `river:<pattern>` (layers/river-pulse.js names) keeps one pattern of the water's
 * pulses on, for the look runs; `?vg-debug=river:ripples`. */
const riverWord = (w) => w.startsWith('river:') && RIVER_PATTERNS.includes(w.slice(6));

/** The plant and water words: `flora:<word>` (layers/flora-kinds.js) plants that row in every world,
 * `water:<word>` (layers/water-kinds.js) gives every river that water; `?vg-debug=flora:cacti,water:lava`. */
const floraWord = (w) => w.startsWith('flora:') && FLORA_WORDS.includes(w.slice(6));
/** The spire word: `spire:<needles|slabs|columns>` forms and `spire:<bare|moss|frost>` covers every rock spire (both may be asked). */
const spireWord = (w) => w.startsWith('spire:') && SPIRE_WORDS.includes(w.slice(6));
/** The asked spire form and cover (indices), or null for neither. */
const spireAsked = (words) => {
  const ask = words.filter(spireWord).map((w) => w.slice(6));
  const form = SPIRE_FORMS.findIndex((f) => ask.includes(f));
  const cover = SPIRE_COVERS.findIndex((f) => ask.includes(f));
  return form < 0 && cover < 0 ? null : { form: form < 0 ? null : form, cover: cover < 0 ? null : cover };
};
const waterWord = (w) => w.startsWith('water:') && WATER_WORDS.includes(w.slice(6));

/** The light word: `light:<action>` (layers/light-rig.js names: sky, sun, fog, palette) keeps one
 * light cue firing at the drop's cadence, `light:off` stops them, for the look runs;
 * `?vg-debug=light:sun`. */
const lightWord = (w) => w === 'light:off'
  || (w.startsWith('light:') && LIGHT_ACTIONS.includes(w.slice(6)));

/** The world word: `world:<kind>` (worlds/index.js `WORLD_KINDS`) shows that world for every seed, for the stills
 * and the look runs; `?vg-debug=world:tunnel`. */
const worldWord = (w) => w.startsWith('world:') && (WORLD_KINDS.includes(w.slice(6)) || isKindWord(w));

/** The visit's word: `visit:<n>` opens every track on that scene of its own, the number the readout shows (`<n>.<m>`: of
 * the track's set `m`, after `m` new seeds; 0 the track's first scene), `visit:new` on one picked for this load whatever the page was told;
 * `?vg-debug=visit:48213`. */
const VISIT = /^visit:(?:new|(\d{1,6})(?:\.(\d{1,3}))?)$/;
/** What the words ask of the opening: `{ at, set }`, `new`, or null. */
const visitAsked = (words) => {
  const m = words.map((w) => VISIT.exec(w)).find(Boolean);
  if (!m) return null;
  return m[1] === undefined ? 'new' : { at: Number(m[1]), set: Number(m[2] ?? 0) };
};
/** The number of the scene on show, as the word takes it. */
const visitWords = ({ at, set }) => (set > 0 ? `${at}.${set}` : String(at));

/** The contrast word: `contrast:off` leaves the picture as it came to the last step, `contrast:all` keeps every colour
 * and `contrast:one` one, whatever the song does (tsl/contrast.js); `?vg-debug=contrast:off`. */
const contrastWord = (w) => w === 'contrast:off' || w === 'contrast:all' || w === 'contrast:one';
/** The shafts word: `shafts:on` or `shafts:off` keeps the air pass's light shafts shown or away in every world (`?vg-debug=shafts:on`). */
const shaftsWord = (w) => w === 'shafts:on' || w === 'shafts:off';
/** The liquid blobs' word: `blobs:on` or a finish keeps them in every ground and mirror world with a river, `blobs:near` holds one risen near the camera (the cost's worst case), `blobs:off` keeps them away. */
const blobsWord = (w) => ['blobs:on', 'blobs:off', 'blobs:near', 'blobs:chrome', 'blobs:oil', 'blobs:glass'].includes(w);
/** The haze word: `haze:off` keeps the depth haze away in every world, for the A/B of its look and cost (`?vg-debug=haze:off`). */
const hazeWord = (w) => w === 'haze:off';
const cityWord = (w) => w.startsWith('city:') && ['on', 'off', 'downtown', 'avenue', 'spires'].includes(w.slice(5));
/** The cover's landscape: `coverland:on` in every ground visit it can be in (a made-up cover for want of one), `coverland:off` never, `coverland:demo` over and over to a made-up track, `coverland:<seconds>` held there. */
const coverLandWord = (w) => /^coverland:(on|off|demo|\d+(\.\d+)?)$/.test(w);
const slabWord = (w) => (w.startsWith('slab:') && SLAB_FORMS.includes(w.slice(5))) || (w.startsWith('slabbody:') && SLAB_BODIES.includes(w.slice(9))) || (w.startsWith('slabmove:') && Object.hasOwn(SLAB_MOVES, w.slice(9)));
/** The slab's asked form, body and dance (`slab:<form>`, `slabbody:<body>`, `slabmove:<figure>`), or null for none. */
const slabOf = (words) => {
  const form = words.find((w) => w.startsWith('slab:') && slabWord(w))?.slice(5) ?? null;
  const body = words.find((w) => w.startsWith('slabbody:') && slabWord(w))?.slice(9) ?? null;
  const move = words.find((w) => w.startsWith('slabmove:') && slabWord(w))?.slice(9) ?? null;
  return form || body || move ? { form, body, ...(move && { move }) } : null;
};
/** The words that hold a dancing centre piece: `<start><name>` for a name of `table` (`ribbon:<form>`,
 * `ribbonmove:<figure>`, `ribbonlook:<look>`; `sphere:<pose>`, `spheremove:<figure>`). */
const RIBBON_WORDS = Object.freeze({ form: ['ribbon:', RIBBON_FORMS], move: ['ribbonmove:', RIBBON_MOVES], look: ['ribbonlook:', RIBBON_LOOKS] });
const SPHERE_WORDS = Object.freeze({ form: ['sphere:', SPHERE_POSES], move: ['spheremove:', SPHERE_MOVES] });
const holds = (kinds, w) => Object.values(kinds).some(([start, table]) => w.startsWith(start) && Object.hasOwn(table, w.slice(start.length)));
/** What such words hold, by what they name (`{ form, move, look }`, each a name or null), or null for none. */
const heldOf = (kinds, words) => {
  const out = {};
  for (const [what, [start, table]] of Object.entries(kinds)) out[what] = words.find((w) => holds({ what: [start, table] }, w))?.slice(start.length) ?? null;
  return Object.values(out).some(Boolean) ? out : null;
};
const ashWord = (w) => w === 'ash:light' || w === 'ash:dim';
/** The land tube's words (worlds/tunnel-shape.js): `tubeform:<round|square|hex|flower>` holds that section form, `tubewin:on|off`
 * shows its windows always or never, `tubefork:on|off` a side bore (a fork) always about 150 units ahead or never;
 * `?vg-debug=world:tunnel,tubeform:hex`. Lists only: the tube reads them itself. */
const tubeWord = (w) => (w.startsWith('tubeform:') && TUBE_FORMS.includes(w.slice(9))) || w === 'tubewin:on' || w === 'tubewin:off' || w === 'tubefork:on' || w === 'tubefork:off';
/** The atmosphere word: `atmo:<name>` (layers/atmosphere-kinds.js `ATMOS`) shows that atmosphere over every world, `atmo:none`
 * none, for the stills and the look runs; `?vg-debug=atmo:storm`. */
const atmoWord = (w) => w === 'atmo:none' || (w.startsWith('atmo:') && ATMOS.includes(w.slice(5)));

/** The fill words: `<world>:<surface>` (a surface a world's fill registers, worlds/fill.js) shows that surface, `piece:<name>`
 * places that one set piece, `fill:off` builds no fill (the kit's neutrality check); an unknown name forces nothing:
 * `?vg-debug=world:tunnel,tunnel:carved`, `?vg-debug=world:tunnel,piece:fan`. */
const fillOffWord = (w) => w === 'fill:off';
/** `shoal:on` forces the sea's glints to flash whatever the budget says, `shoal:off` draws none (worlds/fill/underwater.js reads them). */
const shoalWord = (w) => w === 'shoal:on' || w === 'shoal:off';
/** The veil word: `veil:<name>` (layers/veil-kinds.js `VEILS`) shows that veil for every section, `veil:none` none, for the
 * stills and the look runs; `?vg-debug=veil:grain`. */
const veilWord = (w) => w === 'veil:none' || (w.startsWith('veil:') && VEILS.includes(w.slice(5)));

/** The palette word: `pal:<kind>` (palette.js `PAL_WORDS`: dark, mono, colour, none) gives the scene the colours of a made-up
 * cover, for the stills and the look runs; `?vg-debug=pal:colour`. */
const palWord = (w) => w.startsWith('pal:') && PAL_WORDS.includes(w.slice(4));

/** The patch bay's words: `patch:<source>><target>` (vj/patch.js names) keeps that cable in every scene that shows the
 * target, the last one the loud one; `patch:off` leaves every layer the sound it reads by itself; `patch:recable` changes the cables of the
 * running scene whenever a stretch of the song is back, however long the scene has run. */
function patchOf(words) {
  const asked = words.map(patchWord).filter(Boolean);
  if (!asked.length) return null;
  return { off: asked.some((a) => a.off), recable: asked.some((a) => a.recable), cables: asked.filter((a) => a.source) };
}

/** The beacon word: `beacon:<kind>` (layers/beacon-kinds.js names) keeps one kind of beacon on;
 * `?vg-debug=beacon:lasers`. */
const beaconWord = (w) => w.startsWith('beacon:') && KIND_WORDS.includes(w.slice(7));
/** The crystal and chimney words: `crystalform:<cluster|spire|shards>` shows the pillars' crystals in that form, `chimney:<slim|stacked|twisted>`
 * the masts in that silhouette (each keeps that kind of beacon on): `?vg-debug=world:ground,crystalform:spire`. */
const crystalWord = (w) => w.startsWith('crystalform:') && CRYSTAL_FORMS.includes(w.slice(12));
const chimneyWord = (w) => w.startsWith('chimney:') && CHIMNEY_FORMS.includes(w.slice(8));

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

/** The rhythm word: `rhythm:<gentle|middle|lively>` picks how much the overlays play the beat at a song's peaks (vj/rhythm.js),
 * `rhythm:off` leaves them as they are without it; `?vg-debug=rhythm:lively`. */
const rhythmWord = (w) => w === 'rhythm:off' || (w.startsWith('rhythm:') && Object.hasOwn(RHYTHMS, w.slice(7)));
/** The slow-start word: `slowstart:<warm|full|off>` pins the slow-start pace (vj/slowstart.js) for cards and
 * checks: `warm` 0.55, `full` 1 with the option on, `off` forces 1; `?vg-debug=slowstart:warm`. */
const slowStartWord = (w) => w.startsWith('slowstart:') && ['warm', 'full', 'off'].includes(w.slice(10));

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
  if (lv.fxaa === false) out.push('fxaa');
  if (lv.smaa === false) out.push('smaa');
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

/** What a query string asks: `null` for no readout, else `{ fps: whether one line stands for the readout, scope: a forced placement or null, off:
 * Set of layer names, parts: Set of the page's parts (`dash`, `hud`, `panel`), switches: [the
 * switches in force], camera: `{ shot, cut }` (and `part`, `fly`, `rush` and `turn` when asked) or null, obj: a kept object's name or null, force:
 * `{ style, shape, pure }` of a lens kept on or null, river: a kept river pattern or null,
 * bands: the form (0 to 3, plus 4 when a turning one is asked) the barcode is held in or null, light: a kept light cue or `off` or null, surface: `{ world, surface }` of a fill surface kept or null, piece: a fill piece kept or null, fillOff: whether `fill:off` is asked, lenses: the lenses kept at once (1 to 3) or null, dof: the depth of field's held strength or null, aa: the edge smoothing held (`none`, `fxaa`, `smaa`) or null, vj: the VJ's words (`vjOf`) or null, world: the world
 * kind shown for every seed or null, visit: the scene each track opens on (`{ at, set }` or `new`) or null, atmo: the atmosphere shown over every world (`none` for none) or null, ash: the ash look kept (`light` or `dim`) or null, veil: the veil shown in every section (`none` for none) or null, contrast: the contrast held (`off`, `all`, `one`) or null, flora, water: the forced plant and water words or null, patch: `{ off, recable, cables }` of the patch bay's words or null, rhythm: the strength of the rhythm's passages, `off` or null, unknown: [words] }`. */
export function debugOf(search) {
  if (!new URLSearchParams(search ?? '').has('vg-debug')) return null;
  const words = askedWords(search);
  const known = words.filter((w) => Object.hasOwn(SWITCHES, w));
  const style = words.find((w) => w.startsWith('lens:'))?.slice(5);
  const shape = words.find((w) => w.startsWith('shape:'))?.slice(6);
  const pure = words.includes('pure:1');
  const formMorph = words.includes('formmorph:1');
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
    || (w.startsWith('shape:') && LENS_SHAPES.includes(w.slice(6))) || w === 'pure:1' || w === 'formmorph:1'; // formmorph:1
  const shot = words.find(shotWord)?.slice(5);
  const cutW = words.find(cutWord);
  const cut = cutW === undefined ? false : cutW === 'cut:1' || cutW.slice(4);
  const part = words.find(partWord)?.slice(5) ?? null;
  const fly = words.find(flyWord)?.slice(4) ?? null;
  const rush = words.find(rushWord)?.slice(5) ?? null;
  const turn = turnWord(words.find(turnAsked)?.slice(5));
  const roll = rollWord(words.find(rollAsked)?.slice(5));
  return {
    fps: words.includes(FPS_WORD),
    camera: shot || cut || part || fly || rush || turn !== null || roll ? { shot: shot ?? null, cut, ...(part ? { part } : {}), ...(fly ? { fly } : {}), ...(rush ? { rush } : {}), ...(turn !== null ? { turn } : {}), ...(roll ? { roll } : {}) } : null,
    scope: words.map(forced).find(Boolean) ?? null,
    river: words.find(riverWord)?.slice(6) ?? null,
    light: words.find(lightWord)?.slice(6) ?? null,
    vj: vjOf(words),
    slowstart: words.find(slowStartWord)?.slice(10) ?? null,
    rhythm: words.find(rhythmWord)?.slice(7) ?? null,
    world: hostOf(words.find(worldWord)?.slice(6) ?? null), // a drawn kind stands in a world's place
    visit: visitAsked(words),
    atmo: words.find(atmoWord)?.slice(5) ?? null,
    veil: words.find(veilWord)?.slice(5) ?? null,
    contrast: words.find(contrastWord)?.slice(9) ?? null,
    shafts: words.find(shaftsWord)?.slice(7) ?? null,
    blobs: words.find(blobsWord)?.slice(6) ?? null,
    haze: words.find(hazeWord)?.slice(5) ?? null,
    city: words.find(cityWord)?.slice(5) ?? null,
    coverland: words.find(coverLandWord)?.slice(10) ?? null,
    ash: words.find(ashWord)?.slice(4) ?? null,
    slab: slabOf(words),
    ribbon: heldOf(RIBBON_WORDS, words),
    sphere: heldOf(SPHERE_WORDS, words),
    beacon: words.find(beaconWord)?.slice(7) ?? null,
    crystalform: words.find(crystalWord)?.slice(12) ?? null,
    chimney: words.find(chimneyWord)?.slice(8) ?? null,
    lenses: Number(words.find(lensesWord)?.slice(7)) || null,
    aa: words.find(aaWord)?.slice(3) ?? null,
    bands: words.some(bandsWord) ? bandsOf(words.find(bandsWord).slice(6)) : null,
    dof: words.some(dofWord) ? Number(words.find(dofWord).slice(4)) : null,
    coverLens: words.map(coverEffectOf).find(Boolean) ?? null,
    coverCard: words.map(coverCardOf).find(Boolean) ?? null,
    centre: words.map(centreWord).find(Boolean) ?? null,
    surface: words.map(surfaceWord).find(Boolean) ?? null,
    piece: words.map(pieceWord).find(Boolean) ?? null,
    fillOff: words.some(fillOffWord),
    sky: skyAsked(words),
    program: programAsked(words),
    flora: words.find(floraWord)?.slice(6) ?? null,
    water: words.find(waterWord)?.slice(6) ?? null,
    spire: spireAsked(words),
    pal: words.find(palWord)?.slice(4) ?? null,
    patch: patchOf(words),
    force,
    formMorph,
    obj,
    off: new Set(known.filter((w) => Object.hasOwn(LAYER_SWITCHES, w))
      .map((w) => LAYER_SWITCHES[w])),
    parts: new Set(known.filter((w) => !Object.hasOwn(LAYER_SWITCHES, w)).map((w) => w.slice(2))),
    switches: known,
    unknown: words.filter((w) => !Object.hasOwn(SWITCHES, w) && w !== FPS_WORD && !forced(w) && !lensWord(w)
      && !shotWord(w) && !cutWord(w) && !riverWord(w) && !partWord(w)
      && !flyWord(w)
      && !rushWord(w)
      && !turnAsked(w)
      && !rollAsked(w)
      && !(w.startsWith('pattern:') && patternWord(w.slice(8))) // (`pattern:on`: everything that can plays the song's own loop, `pattern:sky+place` those alone)
      && !(w.startsWith('call:') && callWord(w.slice(5))) // (`call:ball`: the ball of mirrors is there for good, `call:wheel` the wheel of drops, `call:off` neither)
      && !(w.startsWith('mix:') && mixWord(w.slice(4))) // (`mix:on`: what of the rest of the show has something to do in a drawn place comes there, `mix:city+beacons` those alone)
      && !lightWord(w)
      && !vjWord(w)
      && !slowStartWord(w)
      && !worldWord(w)
      && !VISIT.test(w)
      && !atmoWord(w)
      && !veilWord(w)
      && !shaftsWord(w) && !hazeWord(w) && !contrastWord(w)
      && !cityWord(w)
      && !isFoldWord(w) // `fold:on|off` folds the ground at every build or never, `fold:<0..1>` holds that share of it
      && !coverLandWord(w)
      && !blobsWord(w)
      && !ashWord(w)
      && !tubeWord(w)
      && !slabWord(w)
      && !holds(RIBBON_WORDS, w) && !holds(SPHERE_WORDS, w)
      && !isGridWord(w) && !isDataWord(w)
      && !isWord(w, 'underwater:', WATER_MOODS.map((m) => m.name)) && !isWord(w, 'tunnel:', TUNNEL_STYLES)
      && !shoalWord(w)
      && !beaconWord(w)
      && !crystalWord(w) && !chimneyWord(w)
      && !lensesWord(w)
      && !dofWord(w) && !aaWord(w)
      && !bandsWord(w)
      && !coverEffectOf(w)
      && !coverCardOf(w)
      && !centreWord(w)
      && !surfaceWord(w) && !pieceWord(w) && !fillOffWord(w)
      && !isSkyWord(w)
      && !floraWord(w) && !waterWord(w)
      && !spireWord(w)
      && !isMeltWord(w)
      && !isLightsWord(w)
      && !palWord(w)
      && !patchWord(w)
      && !rhythmWord(w)
      && !isSpongeWord(w)
      && !(w.startsWith('obj:') && OBJECT_NAMES.includes(w.slice(4)))
      && !isFormWord(w) && !isMoodWord(w) && !isGuestWord(w)
      && !isLandWord(w) && !isProtoWord(w)),
  };
}

/** What this page was opened with (read once, so a step to another device, which drops the query
 * from the address, leaves the readout on). */
export const ASKED = debugOf(globalThis.location?.search);

/** `create` (layers.js `createLayers`) with the layers the address's `asked` switched off left
 * out and the world it forced: the maker the scene's wire is handed. */
export const withSwitches = (create, asked) => (gpu, options) => create(gpu, { ...options, off: asked?.off ?? new Set(), world: asked?.world ?? null, centre: asked?.centre ?? null });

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

/** The flight's lines: the speed flown and the speed asked for, what holds it when it is lower, the heat; then the gait, with the bars a
 * rush has still to go or the bars since the last. */
function flyLines(fly) {
  const held = fly.hold ? `  held by the ${fly.hold}` : '';
  const gait = fly.gait === 'rush' ? `rush (${fly.why}, ${fly.how}), ${fly.left} of ${fly.length} bars left`
    : `${fly.gait}${fly.gait === 'cruise' ? `, ${fly.since} bars since a rush` : ''}`;
  // the camera's figure and its bars left, or the one this rush will show
  const turn = fly.turn ? `${fly.turn}, ${fly.turnLeft} of ${fly.turnBars} bars left` : fly.turnNext ? `${fly.turnNext} to come` : typeof fly.turnWord === 'number' ? `held at ${fly.turnWord} degrees` : '';
  return [
    `fly ${fly.name}  ${num(fly.v, 0)} units/s${fly.asked > 0 ? ` of ${num(fly.asked, 0)} asked` : ''}${held}  heat ${num(fly.heat, 2)}`,
    ...(fly.gait && fly.rush !== 'off' ? [`rush:${fly.rush}  ${gait}`] : []),
    ...(turn ? [`turn: ${turn}`] : []),
    ...(fly.roll ? [`slow roll: ${fly.roll}, ${fly.rollLeft} of ${fly.rollBars} bars left`] : []),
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
    ...(perf?.river ? [`river ${perf.river}${read.river ? ' (kept)' : ''}`] : []),
    ...(perf?.fly ? flyLines(perf.fly) : []),
    ...(perf?.world ? [`world ${perf.world.kind}${perf.world.off.length ? ` (hides ${perf.world.off.join(' ')})` : ''}`] : []),
    ...(perf?.visit ? [`visit ${visitWords(perf.visit)}`] : []),
    ...vjLines(perf?.vj ?? null, vj),
    ...(perf?.rhythm ? [`rhythm: ${perf.rhythm}`] : []),
    ...(perf?.patch ? [`cables: ${perf.patch.join(', ')}`] : []), // the loud one first
    ...(force ? [`lens kept: ${force.style}${force.pure ? ' (pure)' : ''} in ${force.shape}`] : []),
  ];
}

/** The frame counter's line: the draws a second (`fps`, null before a second has been counted), what a frame costs (the GPU's own ms
 * where the browser tells them, else the draw's), how many of the budget's steps are given up and the size drawn (`canvas`: its width and
 * height), and what is on the picture (`perf.seen`, ./seen.js). `perf` is the scene's, null for none. */
export function fpsLine({ perf, fps, canvas }) {
  const rate = `${Number.isFinite(fps) ? num(fps, 0) : '-'} fps`;
  if (!perf) return rate;
  const cost = Number.isFinite(perf.gpuMs) ? `gpu ${num(perf.gpuMs)} ms` : `draw ${num(perf.ms)} ms`;
  const size = canvas ? ` · ${canvas[0]}×${canvas[1]}` : '';
  // with Detail on High or Low the steps are not Auto's
  const pinned = CHOICE_WORDS.detail[perf.detail] && perf.detail !== 'auto' ? ` · Detail ${CHOICE_WORDS.detail[perf.detail]}` : '';
  return `${rate} · ${cost} · step ${perf.step ?? 0}/${perf.rungs ?? 0}${size}${pinned}${(perf.seen ?? []).map((name) => ` · ${name}`).join('')}`;
}
