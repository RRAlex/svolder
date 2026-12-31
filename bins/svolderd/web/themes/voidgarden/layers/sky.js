/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's sky layer and the light every land layer shares: the mood (sun height and side, the
// haze, the fog, the cloud and the stars, each eased toward the next mood by a time constant), the
// palette programs that turn the two cover colours into the sky, the sun, the foliage and the
// water, the gradient sky with its sun, clouds and stars on a dome that follows the camera, and
// the shading functions the land, the river and the trees read the same light through (fog, mist,
// the sky's colour in a direction). The moods and palette are pure (`createMood`, `colourSpec`,
// node-tested); the layer writes them to uniforms in `ctx.env`.
//
//   createMood({ seed })       the mood's live numbers `M`, `step(sdt, section, loud)`
//   paletteProgram(name, hueA, hueB, t, hueC)   the program's hues and saturation: a way to share out the scene's three hues
//   colourSpec(M, program)     the colours as [hue, saturation, lightness, scale]
//   MOODS, MOOD_FOR, PROGRAMS  the tables
//   (the light rig's cues, light-rig.js, turn the hues, the sun and the fog on a downbeat)
//   shading(ctx)               the shared uniforms and TSL nodes (`ctx.env` holds the uniforms):
//                              `{ env, sst, hs2, nd2, rings, skyBase, fogCol, mistI, fog, fogAt, sync, reset }`;
//                              `sync(frame)` writes the light (every land layer's update calls it)
//   COVER, landCover(terrain, cam, dir, out)   how much of the sun the ground leaves to the camera, and how far away that ground is
// `coming` the light of the scene that is coming: `{ env, write(next, frame) }`, uniforms of its own that
//                              hold what `sync` will write on that scene's first frame, with its own `skyBase`, `fogCol`, `mistI` and `fog`
//   skyPainter(ctx, air, great, detail)   how a sky is drawn in a light, by direction: the dome's, and the tunnel's end's (tsl/outside.js)
//   skyLayer(ctx)              the layer factory

import { ASKED } from '../debug.js';
import {
  EFFECTS, MOODS, MOOD_FOR, NOT_AT_SEA, PROGRAMS, START_MOODS, aloneOf, depthOf, turnOf, effectShown, moodSlug, programOf, tripAt, tripOf,
  createWays,
} from './sky-kinds.js';
import { hashStr, mulberry, shuffle } from '../rng.js';
import { luma, oklchOf } from '../palette.js';
import { patternOn, plays, skyRings } from '../tsl/pattern.js';
import {
  createLightRig, litSpec, sunOf,
} from './light-rig.js';
import { clamp, frac as fr, lerp, smooth, sst as sstJs } from '../num.js';
import { noiseOf, sstOf } from '../tsl/lib.js';
import { domeMaterial } from '../backdrop.js';

export { MOODS, MOOD_FOR, PROGRAMS, START_MOODS };

const TAU = Math.PI * 2;

/** The mood's numbers that ease between moods. */
const NUMERIC = Object.keys(MOODS[0]).filter((k) => typeof MOODS[0][k] === 'number');

/** How fast the mood eases (per second) and how long a new section type must hold before the
 * mood follows it when the director names none. */
const MOOD_RATE = 0.3;
const SECTION_HOLD_S = 3.5;

/** The section type a loudness gives when the director names none. */
const sectionOfLoud = (loud) => (loud > 0.5 ? 'drop' : loud < 0.22 ? 'break' : 'build');

/**
 * The mood of a seed: `M` the live numbers (the first mood, one of `START_MOODS`, at once), `index` the
 * mood aimed at; `force` (a mood's word) keeps one mood for good, the mood named `without` is passed over.
 * `step(sdt, section, loud)` moves `sdt` scene seconds: the section's change (the director's, or
 * the loudness's after 3.5 s) brings the next mood of its bag, and the numbers ease toward it by
 * a time constant, so the same seconds give the same numbers at any step rate.
 */
export function createMood({ seed = 0, force = null, without = null } = {}) {
  const rng = mulberry(hashStr(`mood:${seed}`));
  const held = force ? MOODS.findIndex((m) => moodSlug(m.name) === force) : -1;
  const bags = {};
  let start = START_MOODS[Math.floor(rng() * START_MOODS.length)];
  if (MOODS[start].name === without) start = (start + 1) % MOODS.length;
  let index = held >= 0 ? held : start;
  let section = null;
  let candidate = null;
  let wait = 0;
  const M = { ...MOODS[index] };
  const nextMood = (type) => {
    if (held >= 0) return;
    const list = MOOD_FOR[type] ?? MOOD_FOR.build;
    const bag = (bags[type] ??= []);
    if (!bag.length) bag.push(...shuffle(list.slice(), rng));
    let m = bag.shift();
    while (m === index || MOODS[m].name === without) m = list[(list.indexOf(m) + 1) % list.length];
    index = m;
  };
  return {
    M,
    get index() { return index; },
    get section() { return section; },
    step(sdt, named, loud) {
      let type = named;
      if (!type) {
        const asked = sectionOfLoud(loud ?? 0.35);
        if (asked !== candidate) {
          candidate = asked;
          wait = 0;
        } else {
          wait += sdt;
        }
        type = section === null || (candidate !== section && wait >= SECTION_HOLD_S)
          ? candidate : section;
      }
      if (type !== section) {
        if (section !== null) nextMood(type);
        section = type;
      }
      const k = 1 - Math.exp(-sdt * MOOD_RATE);
      const target = MOODS[index];
      for (const key of NUMERIC) M[key] += (target[key] - M[key]) * k;
      M.name = target.name;
    },
  };
}

const warmth = (h) => Math.cos(TAU * (h - 0.07));

/** The signed way from the hue `h` to `other`, turns: the shorter way round, by way of 0 where both are as long, so a turning
 * palette never makes the sky jump. */
const wayTo = (h, other) => {
  const gap = fr(other - h + 0.5) - 0.5;
  return Math.abs(gap) * Math.tanh(12 * Math.sin(TAU * gap));
};
/** A gold fills the haze and all that stands in it, so a gold horizon's sky leaves it soon: its middle at least `GOLD_SPAN[0]` of a
 * turn away, its far side `GOLD_SPAN[1]` and its zenith `GOLD_SPAN[2]`, all by way of rose and violet or all by way of jade,
 * whichever the program's zenith lies toward. */
const GOLD_SPAN = Object.freeze([0.05, 0.24, 0.3]);
const offGold = (o) => {
  const g = goldOf(o.hor);
  if (g <= 0) return;
  const to = wayTo(o.hor, o.zen) >= 0 ? 1 : -1;
  ['mid', 'skyB', 'zen'].forEach((key, i) => {
    const way = wayTo(o.hor, o[key]) * to;
    o[key] = o.hor + to * lerp(way, Math.max(GOLD_SPAN[i], way), g);
  });
};
/** The hue `reach` or less from `h`, on the way to `other`. */
const toward = (h, other, reach) => h + clamp(wayTo(h, other), -reach, reach);
/** The sky's four hues from the horizon's `hor`: the zenith `other` or, farther than `span` of a turn, as far toward it; the
 * middle halfway; the far side of the horizon on the way to `third`. Neighbours are blended in light, and two hues half a
 * turn apart blend to grey. */
const arc = (hor, other, span, third) => {
  const zen = toward(hor, other, span);
  return { hor, mid: (hor + zen) / 2, zen, skyB: toward(hor, third, 0.2) };
};

/** The land's hue for the scene's hue `h` over the horizon `hor`: one within a sixth of a turn stands as much farther off, on its
 * own side, so a scene of neighbours has a land that parts from its sky. */
const landHue = (h, hor) => {
  const gap = fr(h - hor + 0.5) - 0.5;
  return Math.abs(gap) >= 1 / 6 ? h : hor + (gap < 0 ? -1 : 1) * (1 / 3 - Math.abs(gap));
};

/** How much a hue is an orange or a gold, whose dim shades are brown, 0 to 1. */
const goldOf = (h) => sstJs(0.012, 0.07, fr(h)) * sstJs(0.215, 0.185, fr(h));

/**
 * The hue a sky wears for the palette's hue `h` where it is `deep` (0 a bright horizon, 1 the dark zenith): a lime goes to
 * gold or to jade, whichever is nearer; the deeper the sky, the redder its golds, down to an ember overhead, and the sooner
 * they cross to green. A gold stays gold where the sky is bright (`colourSpec` keeps it light). One continuous rising map of
 * the wheel; the sun and the lights keep the palette's own hues.
 */
export function skyHue(h, deep = 0) {
  const x = fr(h);
  const turns = Math.floor(h);
  const v = x > 0.9 ? x - 1 : x;
  const base = x > 0.9 ? turns + 1 : turns;
  const from = lerp(0.04, -0.03, deep); // where the golds begin to bend
  const cross = lerp(0.21, 0.14, deep); // the middle of the crossing from gold to jade
  const top = lerp(0.14, 0.045, deep); // the last hue before it
  const jade = lerp(0.355, 0.375, deep); // the first after it
  let y = v;
  if (v > from && v <= cross - 0.02) y = lerp(from, top, (v - from) / (cross - 0.02 - from));
  else if (v > cross - 0.02 && v <= cross + 0.02) y = lerp(top, jade, (v - cross + 0.02) / 0.04);
  else if (v > cross + 0.02 && v < 0.44) y = lerp(jade, 0.44, (v - cross - 0.02) / (0.42 - cross));
  return y + base;
}

/** The areas a new part of the song recolours, in the order they pass, and their names in `colourSpec`. */
const AREAS = Object.freeze([['horC', 'hor'], ['midC', 'mid'], ['zenC', 'zen'], ['skyB', 'skyB'], ['wsC', 'ws'], ['wdC', 'wd'], ['grassC', 'grass'], ['folC', 'fol']]);

/** The least light of the shaded sides (linear). */
const SHADE_MIN = 0.045;
/** What a dark scene's shaded sides get on top of it. */
const SHADE_DARK = 0.05;
/** The light a slope beside the way gets, under which the scene is dark and its light goes to the side (`rakeOf`). */
const SLOPE_MIN = 0.62;

/** How far a dark scene's light goes to the side and up, 0 to 1: with the light of strength `sun` in front of the camera (at the
 * side `az` and the height `el`, radians) and `amb` in the shade, every slope toward the camera is in the shade and the land has no
 * shape. */
export function rakeOf(sun, amb, az, el) {
  const slope = Math.max(0, 0.75 * Math.abs(Math.sin(az)) * Math.cos(el) + 0.45 * Math.sin(el));
  const got = amb + sun * 1.5 * slope;
  return smooth(1 - got / SLOPE_MIN);
}

/** The light of the shaded side, written into the colour `out`: `amb` times as bright as the mean of the horizon and the
 * zenith, in the hue of the sky between them. All are linear `{ r, g, b }`. */
export function ambientOf(hor, mid, zen, out, amb = 1) {
  const k = (luma(hor) + luma(zen)) / 2 / Math.max(luma(mid), 1e-5);
  out.r = lerp((hor.r + zen.r) / 2, mid.r * k, 0.75) * amb;
  out.g = lerp((hor.g + zen.g) / 2, mid.g * k, 0.75) * amb;
  out.b = lerp((hor.b + zen.b) / 2, mid.b * k, 0.75) * amb;
  return out;
}

/**
 * The hues of a palette program from the two palette colours' hues `a` and `b` (0-1) at scene
 * time `t`: the sky's horizon, middle, zenith and far side, the sun, the three band hues, the
 * accents, the art pair, a saturation and a dimming.
 */
export function paletteProgram(name, a, b, t = 0, c = b + wayTo(b, a) / 2 + 0.5) {
  const w0 = warmth(a) >= warmth(b);
  const warm = w0 ? a : b;
  const c0 = w0 ? b : a;
  const cool = Math.abs(fr(c0 - warm + 0.5) - 0.5) < 0.25 ? warm + 0.5 : c0;
  let o;
  switch (name) {
    case 'triadic neon': // the second colour's horizon under the third's height, the first in the sun
      o = { ...arc(b, c, 1 / 3, a), sun: a, band: [a, b, c], sat: 1 };
      break;
    case 'iridescent': { // a run of hues that turns with the hour
      const s = t * 0.012;
      o = { ...arc(a + s, b + s, 0.3, c + s), sun: c + s,
        band: [a + s, a + s + 0.22, a + s + 0.45], sat: 0.9, fixed: 1 };
      break;
    }
    case 'spectral':
      o = { ...arc(b, a, 0.24, c), sun: c, band: [a, c, b], sat: 0.95, fixed: 1 };
      break;
    case 'warm/cool duotone':
      o = { hor: cool, mid: cool + 0.04, zen: cool - 0.03, skyB: toward(cool, c, 0.18), sun: warm, band: [warm,
        warm + 0.08, cool], sat: 0.85, fixed: 1 };
      break;
    case 'night neon': // a dim sky of one colour, the lights in the others
      o = { hor: b, mid: toward(b, c, 0.05), zen: 2 * b - toward(b, c, 0.04), skyB: toward(b, a, 0.18), sun: a, band: [a, c, b], sat: 1,
        dim: 0.62 };
      break;
    case 'analogous': // the sky in neighbours, the light on the land from across the wheel
      o = { hor: a, mid: a + 0.07, zen: a + 0.15, skyB: a - 0.08, sun: c,
        band: [a, a + 0.08, a - 0.08], sat: 0.9 };
      break;
    case 'monochrome': // a sky of one colour over a land of another
      o = { hor: a, mid: a + 0.01, zen: a - 0.01, skyB: a, sun: b,
        band: [a, a + 0.02, a - 0.02], sat: 0.6 };
      break;
    case 'vapor': // a long fade through neighbours, the sun in the horizon's colour, one light across the wheel
      o = { hor: a, mid: toward(a, b, 0.07), zen: toward(a, b, 0.2), skyB: toward(a, b, 0.22), sun: a + 0.03,
        band: [a, a + 0.58, toward(a, b, 0.17)], sat: 0.8, fixed: 1 };
      break;
    case 'sunset ramp': // the first colour at the horizon, its redder neighbour over it, the second overhead
      o = { hor: a, mid: a - 0.07, zen: toward(a - 0.07, b, 0.2), skyB: a + 0.05, sun: a + 0.04,
        band: [a, a - 0.07, b], sat: 0.95, fixed: 1 };
      break;
    case 'tetradic':
      o = { ...arc(a, c, 0.4, b), sun: a + 0.05, band: [a, b, c], sat: 0.9 };
      break;
    default:
      o = { ...arc(a, b, 0.42, c), sun: a + 0.03, band: [a, b, c], sat: 0.85 };
  }
  offGold(o);
  // the land takes the hue of the scene the horizon is farthest from
  const s = name === 'iridescent' ? t * 0.012 : 0;
  o.land = [a + s, b + s, c + s].reduce((best, h) => (Math.abs(fr(h - o.hor + 0.5) - 0.5) > Math.abs(fr(best - o.hor + 0.5) - 0.5) ? h : best));
  if (name !== 'analogous') o.land = landHue(o.land, o.hor);
  if (!o.fixed) o.band.sort((x, y) => warmth(y) - warmth(x));
  return o;
}

/** The colour `a` moved toward `b` by `k` (0 to 1), both `[hue, saturation, lightness, scale]`, the hue
 * the shorter way round. */
const mixSpec = (a, b, k) => {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const dh = fr(b[0] - a[0] + 0.5) - 0.5;
  return [a[0] + dh * k, lerp(a[1], b[1], k), lerp(a[2], b[2], k), lerp(a[3], b[3], k)];
};

/** Lime hues (0.15 to 0.36) lose most of their saturation in the sky, the fog and the leaves, so no program washes the
 * frame lime. */
const yg = (h) => sstJs(0.14, 0.2, fr(h)) * sstJs(0.4, 0.33, fr(h));

/**
 * The colours of the light for mood numbers `M` and a palette program `p`, each as `[hue,
 * saturation, lightness, scale]` for `Color.setHSL(h, s, l, SRGBColorSpace)` times the scale.
 */
export function colourSpec(M, p) {
  const nn = p.dim || 1;
  const S = p.sat;
  // a gold is light and strong, for a dim one is brown (`lift` 0: the zenith, which has none)
  const sL = (v, h, lift = 1) => {
    const gold = goldOf(h) * lift;
    const l = Math.min(0.34, v);
    return clamp(l * (1 - 0.35 * yg(h)) + gold * (0.09 + 0.42 * l), 0, 0.6) * lerp(nn, 1, gold * 0.6);
  };
  const sS = (v, h) => lerp(Math.min(0.52, v) * (1 - 0.5 * yg(h)), clamp(v * 1.5, 0.5, 0.86), goldOf(h));
  const day = [p.sun, 0.8 * (1 - 0.55 * yg(p.sun)), 0.62 - 0.1 * yg(p.sun), 1];
  const moon = [p.zen, 0.2, 0.85, 1];
  // how deep a part of the sky is: a night's horizon is most of the way to a zenith
  const dim = clamp((0.3 - Math.min(0.34, M.hl) * nn) / 0.25);
  const hues = { hor: skyHue(p.hor, dim), mid: skyHue(p.mid, 0.35 + dim * 0.5), zen: skyHue(p.zen, 1), skyB: skyHue(p.skyB, dim) };
  return {
    hor: [hues.hor, sS(M.hs * 0.95, hues.hor), sL(M.hl, hues.hor), 1],
    mid: [hues.mid, sS(M.hs * 1.2 + 0.1, hues.mid), sL(M.hl * 0.75 + M.zl * 0.25, hues.mid), 1],
    zen: [hues.zen, sS(M.hs * 1.1 + 0.1, hues.zen), sL(M.zl * 1.3, hues.zen, 0), 1],
    skyB: [hues.skyB, sS(M.hs * 1.1, hues.skyB), sL(M.hl * 0.8, hues.skyB), 1],
    sun: mixSpec(mixSpec(day, moon, M.moon), [p.moon ?? 0.01, 0.85, 0.5, 1], M.blood),
    light: [(p.light ?? p.band)[0], S, 0.58, 2.4],
    light2: [(p.light ?? p.band)[2], 0.5 * S + 0.1, 0.72, 1.2],
    alb: [skyHue(p.land, 0.5), 0.75, 0.55, 1],
    grass: [p.band[1] + 0.02, 0.32 * S, 0.22, 1],
    fol: [p.band[0] + 0.04, 0.4 * S, 0.28, 1],
    ws: [p.band[2], 0.45 * S, 0.2, 0.45],
    wd: [p.hor, 0.5, 0.06, 0.5],
  };
}

/** The sun's direction for the heading `yaw`, the mood's side `az` and height `el`, written into
 * `out` (a new array when none is handed in) and returned. */
export function sunDirection(yaw, az, el, out = [0, 0, 0]) {
  const ya = yaw + az;
  out[0] = Math.cos(el) * Math.sin(ya);
  out[1] = Math.sin(el);
  out[2] = -Math.cos(el) * Math.cos(ya);
  return out;
}

/** The second sun's direction (a unit vector) for the first's `s`: 0.6 rad to the side and at 0.6 of
 * its height, never under 0.03 rad; written into `out` (a new array when none is handed in) and
 * returned. */
export function secondSunDirection(s, out = [0, 0, 0]) {
  const ya = Math.atan2(s[0], -s[2]) + 0.6;
  const el = Math.max(0.03, Math.asin(clamp(s[1], -1, 1)) * 0.6);
  return sunDirection(ya, 0, el, out);
}

/** The land before the sun (`landCover`): `steps` heights are read toward it, `gap` units apart and none nearer than `from`, `soft` is
 * the slope either side of the ridge over which the sun goes, `rate` how fast the light follows (per second). */
export const COVER = Object.freeze({ from: 2, gap: 12, steps: 27, soft: 0.03, rate: 3 });

/** How much of the sun in the direction `dir` (a unit vector) the ground of `terrain` leaves to a camera at `cam`: `out.show` (1 the
 * whole sun, 0 none) and `out.wall`, how far away the ground that stands highest before it is. The places read are fixed to the
 * ground, not to the camera: a flight does not sweep them over the ridges, so the light does not flicker. Allocates nothing. */
export function landCover(terrain, cam, dir, out) {
  let over = -Infinity;
  const along = (cam.x * dir[0] + cam.z * dir[2]) / Math.max(1e-3, Math.hypot(dir[0], dir[2]));
  const first = Math.ceil((along + COVER.from) / COVER.gap) * COVER.gap - along;
  for (let i = 0; i < COVER.steps; i++) {
    const s = first + i * COVER.gap;
    const k = (terrain.height(cam.x + dir[0] * s, cam.z + dir[2] * s, 3) - cam.y) / s - dir[1];
    if (k > over) {
      over = k;
      out.wall = s;
    }
  }
  out.show = 1 - sstJs(-COVER.soft, COVER.soft, over);
  return out;
}

/** The dome's radius (inside the camera's far plane) and its segments. */
const DOME = Object.freeze({ radius: 300, width: 40, height: 20 });

/**
 * The uniforms and TSL nodes every land layer shares, made once for `ctx` (`ctx.env` is the
 * uniforms; the layers read the light only through them and through these nodes).
 */
export function shading(ctx) {
  if (ctx.shading) return ctx.shading;
  const { T, S, lib, u } = ctx;
  const {
    Fn, float, vec2, vec3, uniform, fract, mix, clamp: clampNode, dot, max, normalize, exp,
    pow, cameraPosition,
  } = S;
  /** The uniforms of one light, its colours made by `colour`. */
  const envOf = (colour) => ({
    sunDir: uniform(new T.Vector3(0, 0.05, -1)),
    sunC: colour(),
    horC: colour(),
    midC: colour(),
    zenC: colour(),
    skyB: colour(),
    ambC: colour(),
    lightC: colour(),
    light2C: colour(),
    albT: uniform(new T.Color(1, 1, 1)),
    grassC: colour(),
    folC: colour(),
    wsC: colour(),
    wdC: colour(),
    sunI: uniform(1),
    sunShow: uniform(1), // how much of the sun the land leaves to the camera, and how far away the land before it stands
    sunWall: uniform(1e4),
    sunDisc: uniform(1), // an eclipse fades the sky's own sun disc: 1 at rest
    glowI: uniform(1),
    fogD: uniform(0.005),
    mist: uniform(0.3),
    mistY: uniform(4),
    cloud: uniform(0),
    stars: uniform(0),
    lit: uniform(0),
    exposure: uniform(1), // the blackout cue's multiplier on the post's exposure
    fogT: uniform(new T.Color(1, 1, 1)), // the fog cue's colour (unit luma) and how far it takes the fog
    fogK: uniform(0),
    // the air. `fogS` the fog's colour toward the sun (`fogT` is its colour away from it); `midT` the colour of
    // the middle distance (unit luma) and how far it takes the land there, from `midA` on; `farK` how much of the far land goes
    // to the sky; the mist's height (`mistH`) and where the wind has carried it (`mistAt`); `lay` what a weather has laid on the ground:
    // drifts of ash (x) and ripples of sand (y), 0 to 1, and the way the wind goes (z, w)
    fogS: uniform(new T.Color(1, 1, 1)),
    midT: uniform(new T.Color(1, 1, 1)),
    midK: uniform(0),
    midA: uniform(30),
    farK: uniform(0),
    rake: uniform(0),
    alone: uniform(0),
    mistH: uniform(2.6),
    lay: uniform(new T.Vector4(0, 0, 1, 0)),
    mistAt: uniform(new T.Vector2(0, 0)),
    moonOn: uniform(0), // the mood's own moon is up: objects skip theirs
    aur: uniform(0), // the mood's sky effect: aurora, nebula, second sun, eclipse, red moon (0 to 1)
    neb: uniform(0),
    sun2: uniform(0),
    ecl: uniform(0),
    blood: uniform(0),
    sun2Dir: uniform(new T.Vector3(0.5, 0.05, -1)),
  });
  const env = envOf(() => (ctx.lib?.waveColour ? ctx.lib.waveColour(new T.Color()) : uniform(new T.Color())));

  const sst = sstOf(S);
  const hs2 = Fn(([p]) => {
    const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
    p3.addAssign(dot(p3, p3.yzx.add(33.33)));
    return fract(p3.x.add(p3.y).mul(p3.z));
  });
  const nd2 = noiseOf(S, (x, y) => hs2(vec2(x, y)));

  const LUMA = vec3(0.2126, 0.7152, 0.0722);
  /** The nodes that read the light `env`: the sky, the fog and the mist in it. */
  const nodesOf = (env) => {
    /** The colour of the sky in direction `d` (unit), its sun's halo at the share `lit`. */
    const skyBase = (d, lit = null) => {
      const sd = max(dot(d, env.sunDir), 0);
      const side = normalize(vec3(env.sunDir.z.negate(), 0, env.sunDir.x).add(1e-4));
      const az = dot(normalize(vec3(d.x, 0, d.z).add(1e-4)), side);
      const hor = mix(env.horC, env.skyB, az.mul(0.35).add(0.35));
      let c = mix(hor, env.midC, sst(0.01, 0.1, d.y));
      c = mix(c, env.zenC, sst(0.07, 0.32, d.y));
      c = mix(c, hor.mul(0.5), sst(0, -0.2, d.y));
      const glow = pow(sd, 5).mul(0.3).add(pow(sd, 48).mul(0.6));
      return c.add(env.sunC.mul(env.sunI).mul(env.glowI).mul(lit ? glow.mul(lit) : glow));
    };
    /** The fog's own colour in direction `d`: one toward the sun (at the share `lit` of it), another away from it. */
    const airOf = (d, lit = null) => {
      const sunward = sst(0.55, 0.98, dot(d, env.sunDir).mul(0.5).add(0.5));
      return mix(env.fogT, env.fogS, lit ? sunward.mul(lit) : sunward);
    };
    /** The land's colour `c` at `dist`, stepped by depth: its own near the camera, the middle distance's colour at its own light,
     * then the sky's `fc`. */
    const stepped = (c, fc, dist) => {
      const middle = sst(env.midA, env.midA.add(45), dist).mul(env.midK);
      const l = dot(c, LUMA);
      return mix(mix(c, env.midT.mul(l.mul(1.15).add(0.012)), middle), fc, sst(90, 260, dist).mul(env.farK));
    };
    const fogCol = (d, lit = null) => {
      const c = skyBase(vec3(d.x, max(d.y, 0).mul(0.4).add(0.01), d.z), lit).mul(0.5);
      // the fog cue turns the fog to its own colour at the sky's brightness
      return mix(c, airOf(d, lit).mul(dot(c, LUMA)), env.fogK);
    };

    /** A height layer of mist, patchy, summed along the view ray `V` (length `dist`) in four
     * steps. */
    const mistI = (V, dist) => {
      let ms = float(0);
      for (let i = 0; i < 4; i++) {
        const p = cameraPosition.add(V.mul((i + 0.5) * 0.25));
        const band = exp(p.y.sub(env.mistY).div(env.mistH).pow2().negate());
        const patch = sst(0.3, 0.75, nd2(p.xz.mul(0.016).add(env.mistAt)).x);
        ms = ms.add(band.mul(patch));
      }
      return clampNode(float(1).sub(exp(ms.mul(dist).mul(0.0066).mul(env.mist).negate())), 0, 0.8);
    };

    /** Fog, height mist and the sun's haze over `col` seen along `V` (the camera to the point, length
     * `dist`, at height `y`); a changed path thickens the fog (`u.haze`). `mist` is the height mist
     * when it was summed already (a vertex's, its noise being tens of units across). The sun's halo in the fog stops at the land
     * that stands before it, as the light shafts do (tsl/shafts.js): what lies well past that land keeps it.
     * `fogAt` is the same as a function of the colour alone, for one that is fogged in two places of a shader: what does not hang on
     * the colour is worked out once, where `fogAt` is called (`hold` makes a variable of it there). */
    const fogAt = (V, dist, y, mist = null, hold = (node) => node) => {
      const vd = V.div(dist);
      const fh = exp(max(y, 0).mul(-0.04));
      const thick = float(1).add(u.haze.mul(1.5));
      let fa = float(1).sub(exp(dist.mul(env.fogD).mul(thick).mul(fh.mul(0.7).add(0.3)).negate()));
      fa = hold(max(fa, sst(1, 12, dist).mul(0.07)));
      const lit = mix(env.sunShow, 1, sst(env.sunWall.mul(1.4), env.sunWall.mul(2), dist));
      const fc = hold(fogCol(vd, lit));
      const low = hold(clampNode(
        env.mist.mul(exp(max(y, 0).mul(-0.6))).mul(float(1).sub(exp(dist.mul(-0.012)))), 0, 0.7,
      ));
      const halo = hold(env.sunC.mul(env.sunI).mul(pow(max(dot(vd, env.sunDir), 0), 7)).mul(fa).mul(0.22).mul(lit));
      const high = mist ?? hold(mistI(V, dist));
      return (col) => {
        let c = mix(stepped(col, fc, dist), fc, fa);
        c = mix(c, fc.mul(1.1), low);
        c = c.add(halo);
        return mix(c, fc.mul(1.3).add(env.sunC.mul(env.sunI).mul(0.03)), high);
      };
    };
    const fog = (col, V, dist, y, mist = null) => fogAt(V, dist, y, mist)(col);
    return { skyBase, fogCol, mistI, fog, fogAt };
  };
  const { skyBase, fogCol, mistI, fog, fogAt } = nodesOf(env);
  // the pattern's rings stand in the sky itself: what mirrors it shows it calm, for the ripple would tear them, and the ground has them too.
  // The sky of the scene that is coming has none
  const rings = plays('sky') ? skyRings(ctx) : null;

  const great = ctx.lib?.own?.('moon');
  // the light's numbers are written by one function every land layer's update calls, so a hidden
  // sky leaves the others with the palette, the mood and the heading. It writes the light `env` of the scene `from` tells of: the one on
  // show (`HERE`), or the one that is coming, which stands still on its first frame
  const HERE = {
    live: true, kind: () => ctx.world?.kind, terrain: () => ctx.terrain, field: () => ctx.lib?.field, moon: () => great?.main.value,
    lights: () => [ctx.u.colA.value, ctx.u.colB.value, (ctx.u.colAccent ?? ctx.u.colB).value],
  };
  const wayOf = createWays(ctx);
  const writerOf = (env, from) => {
    const light = {
      mood: createMood({ seed: 0 }), yaw: null, last: null, program: PROGRAMS[0], rig: createLightRig({ seed: 0 }),
      seed: 0, still: false, events: null, input: { section: 'build', events: null, loud: 0, level: 1, vj: null }, sun: [0, 0],
      dir: [0, 0, 0], dir2: [0, 0, 0], cover: { show: 1, wall: 1e4 },
      section: null, part: -1, into: 0, trip: tripOf(0, 0), at: [0, 0, 1, 1, 0, 0], goal: [0, 0, 1, 1, 0, 0], depth: depthOf(0),
    };
    const tint = new T.Color();
    const old = new T.Color();
    const hsl = { h: 0, s: 0, l: 0 };
    const paint = (target, [h, s, l, k]) => {
      target.setHSL(fr(h), clamp(s), clamp(l), T.SRGBColorSpace);
      if (k !== 1) target.multiplyScalar(k);
      return target;
    };
    /** Start the light over for `seed`: its first mood, a palette program, the mist's height. */
    const reset = (seed, still = false) => {
      light.seed = seed;
      light.still = still;
      light.mood = createMood({ seed, force: ASKED?.sky ?? null, without: from.kind() === 'underwater' ? NOT_AT_SEA : null });
      light.program = programOf(seed, ASKED?.program);
      env.mistY.value = 1.8 + mulberry(hashStr(`mist:${seed}`))() * 5;
      light.rig = createLightRig({ seed, force: ASKED?.light ?? null });
      // a held palette cue belongs to the old rig: a rebuilt frame starts on the cover's own pair
      if (from.live) ctx.u.palShift = 0;
      light.events = null;
      light.yaw = null;
      light.last = null;
      light.part = -1;
      light.section = null;
      light.depth = depthOf(seed);
    };
    /** The light's travel over the part of the song (sky-kinds.js `TRIPS`): `sdt` seconds on, eased at a new part. */
    const travel = (sdt, section, leans) => {
      light.into += sdt;
      if (section !== light.section) {
        light.section = section;
        light.part++;
        light.into = 0;
        light.trip = wayOf(light, from.live, leans);
      }
      tripAt(light.trip, light.into, light.goal);
      const k = light.part === 0 ? 1 : 1 - Math.exp(-sdt * 0.7);
      for (let i = 0; i < 6; i++) light.at[i] += (light.goal[i] - light.at[i]) * k;
      return light.at;
    };
    const deep = new T.Color();
    /** The air of the scene, before any weather: the sky's strength and the horizon's colour where the light has got to, the
     * middle distance in the scene's colour farthest from the horizon and the land, the far land in the sky's. */
    const hueHere = (c) => c.getHSL(hsl, T.SRGBColorSpace).h;
    const middle = new T.Color(1, 1, 1);
    const seen = [new T.Color(), new T.Color(), new T.Color(), new T.Color()];
    const hues = [0, 0, 0];
    const all = [0, 0, 0, 0];
    /** `c` taken `a` of the way to the middle distance's colour, at its own light times `gain`. */
    const across = (c, a, gain = 1) => c.lerp(old.copy(middle).multiplyScalar(luma(c) * gain), a);
    /** `c` lit in the middle distance's colour until it is as bright as `floor`. */
    const glowing = (c, floor) => {
      const short = floor - luma(c);
      if (short > 0) c.add(old.copy(middle).multiplyScalar(short));
    };
    /** A light and a land of opposite hues make black: such a land goes as far toward white as it takes to be lit. */
    const litLand = () => {
      const { sunC: { value: sun }, albT: { value: land } } = env;
      const got = luma(old.copy(sun).multiply(land)) / Math.max(luma(sun) * luma(land), 1e-4);
      const k = clamp((0.95 - got) / 0.5, 0, 1);
      if (k > 0) land.lerp(old.setScalar(luma(land)), 0.75 * k);
    };
    /** What the eye gets of the sky the sun stands in, of the land, of the leaves and of the sky away from the sun: how much of one
     * hue they are, 0 to 1 (`env.alone`). The far sky counts by its light: a black one shows no colour. */
    const oneHue = () => {
      const [sky, land, leaf, away] = seen;
      const front = clamp(-env.sunDir.value.z, 0, 1); // the sun's glow fills the sky it stands in
      away.copy(env.horC.value).multiplyScalar(0.6).add(old.copy(env.midC.value).multiplyScalar(0.4));
      sky.copy(away).add(old.copy(env.sunC.value).multiplyScalar(env.sunI.value * env.glowI.value * (0.04 + 0.8 * front * front * front)));
      const falls = deep.copy(env.sunC.value).multiplyScalar(env.sunI.value * 0.6).add(env.ambC.value).add(old.copy(env.horC.value).multiplyScalar(0.5));
      land.copy(env.albT.value).multiply(falls);
      leaf.copy(env.folC.value).multiply(falls);
      for (let i = 0; i < 4; i++) all[i] = hueHere(seen[i]);
      for (let i = 0; i < 3; i++) hues[i] = all[i];
      const near = aloneOf(hues);
      env.alone.value = near + (aloneOf(all) - near) * clamp((luma(away) - 0.02) / 0.06, 0, 1);
      return all;
    };
    /** A second colour where the sky, the land and the leaves are seen in one hue: by the visit's seed in the shade, in the sky (and
     * so in what is far) or in the light. */
    const secondHue = () => {
      const k = env.alone.value;
      if (!(k > 0)) return;
      const { way } = light.depth;
      const a = 0.85 * k;
      const { ambC: { value: shade }, albT: { value: land } } = env;
      // the land, the grass and the leaves show a light of another hue only as far as they are pale
      land.lerp(old.setScalar(luma(land)), 0.5 * k);
      env.grassC.value.lerp(old.setScalar(luma(env.grassC.value)), 0.5 * k);
      env.folC.value.lerp(old.setScalar(luma(env.folC.value)), 0.35 * k);
      if (way === 0) {
        across(shade, a, 1 + k);
        glowing(shade, 0.13 * k);
      } else if (way === 1) {
        across(env.horC.value, a * 0.75);
        across(env.midC.value, a);
        across(env.zenC.value, a * 0.6);
        across(env.skyB.value, a);
        // a sky near black shows no colour: it gets the light for it, low over the land
        glowing(env.horC.value, 0.12 * k);
        glowing(env.skyB.value, 0.07 * k);
        glowing(env.midC.value, 0.035 * k);
      } else {
        across(env.sunC.value, a);
        across(env.zenC.value, a * 0.4);
      }
      env.midK.value = Math.max(env.midK.value, 0.55 * k);
    };
    const writeAir = (at, field, time, sdt) => {
      const hor = env.horC.value;
      const mid = env.midC.value;
      hor.lerp(deep.copy(mid).multiplyScalar(luma(hor) / Math.max(luma(mid), 1e-4)), at[4]);
      hor.multiplyScalar(at[2]);
      mid.multiplyScalar(0.5 + 0.5 * at[2]);
      env.skyB.value.multiplyScalar(at[2]);
      env.ambC.value.multiplyScalar(0.4 + 0.6 * at[2]);
      env.sunI.value = Math.min(1.7, Math.max(env.sunI.value * at[3], 0.5));
      litLand();
      // the scene's colour farthest from what is seen; for a set all of one hue, one from across the wheel, more or less far by the visit
      const [h0, h1, h2, h3] = oneHue();
      let best = -1;
      for (const c of field?.colours ?? [from.lights()[1]]) {
        const h = hueHere(c);
        const far = Math.min(turnOf(h, h0), turnOf(h, h1), turnOf(h, h2), turnOf(h, h3));
        if (far > best) {
          best = far;
          deep.setHSL(h, 0.5, 0.5, T.SRGBColorSpace);
        }
      }
      if (best < 0.25) deep.setHSL(fr(h0 + Math.sign(light.depth.side) * (0.24 + 0.4 * light.depth.mid)), 0.5, 0.5, T.SRGBColorSpace);
      // which colour that is may change in the middle of a visit: it passes over slowly
      middle.lerp(deep.multiplyScalar(1 / Math.max(luma(deep), 0.05)), light.part === 0 && light.into === 0 ? 1 : 1 - Math.exp(-sdt * 0.5));
      env.midT.value.copy(middle);
      // a night keeps the land's shape: its shaded sides are never black, in the colour of the middle distance
      const short = SHADE_MIN - luma(env.ambC.value);
      if (short > 0) env.ambC.value.add(old.copy(env.midT.value).multiplyScalar(short * 0.5)).add(old.copy(env.albT.value).multiplyScalar(short * 0.5));
      env.midK.value = light.depth.mid;
      secondHue();
      env.midA.value = light.depth.from;
      env.farK.value = light.depth.far;
      env.fogS.value.copy(env.fogT.value);
      env.mistH.value = 2.6;
      env.lay.value.set(0, 0, 1, 0);
      env.mistAt.value.set(time * 0.015, 0);
    };
    /** Write the light for `frame`: the mood by the scene's seconds, the palette's colours, the sun.
     * A second call at the same time changes nothing. */
    const sync = (asked) => {
      const frame = asked.base ?? asked; // a cabled layer's frame: the light is the music's, once a step
      const { mood } = light;
      const { u: rig, cam } = frame;
      const sdt = light.last === null || !from.live ? 0 : Math.max(0, rig.time - light.last);
      light.last = rig.time;
      mood.step(sdt, frame.section ?? null, rig.loud);
      const M = mood.M;
      // the light rig: a downbeat's cue (each step's events once, whichever layer syncs first), the
      // Motion level (1 Full, 0.5 Calm, 0 Still: the scene's wire writes `rig.u.light`)
      const L = light.rig.L;
      const events = frame.events ?? null;
      const input = light.input;
      input.section = frame.section ?? 'build';
      input.events = events !== light.events ? events : null;
      input.loud = rig.loud;
      input.level = from.live && rings && ctx.score?.leads ? 0 : Number.isFinite(rig.light) ? rig.light : 1; // (no cue of the light falls beside the pattern)
      input.vj = frame.vj ?? null;
      if (frame.stillAt !== undefined) light.rig.hold(frame.stillAt); // a still of the held blackout word
      light.rig.step(sdt, input);
      light.events = events;
      // the palette cue turns u.colA and u.colB themselves (tsl/lib.js setUniforms, from this value the
      // next frame), so every layer follows and the hues read here are already turned: no second shift
      if (from.live) ctx.u.palShift = (L.pal + L.chase) * (1 - patternOn(ctx)); // the colour chase (the pattern holds its colours)
      // the colours: the scene's three hues through the seed's program. The lights (the sun and the two light colours) turn with
      // a chord; the sky, the leaves and the water keep their places until the part of the song changes, then pass one by one
      const hueOf = (c) => c.getHSL(hsl, T.SRGBColorSpace).h;
      const [one, two, three] = from.lights();
      const lights = paletteProgram(light.program, hueOf(one), hueOf(two), rig.time, hueOf(three));
      const field = from.field();
      const moon = from.moon();
      const specOf = (turn) => {
        const p = field ? paletteProgram(light.program, hueOf(field.colours[turn % 3]), hueOf(field.colours[(turn + 1) % 3]), rig.time, hueOf(field.colours[(turn + 2) % 3])) : lights;
        p.sun = lights.sun;
        p.light = lights.band;
        if (moon) p.moon = hueOf(moon); // the great moon's light is its own colour
        return litSpec(colourSpec(M, p), L);
      };
      const spec = specOf(field?.to ?? 0);
      const before = field && field.passed(AREAS.length - 1) < 1 ? specOf(field.from) : null;
      // the `i`-th area to pass: its old colour goes dark on its way to the new one, never through grey
      const pass = (out, key, i) => {
        paint(out, spec[key]);
        if (!before) return out;
        const w = field.passed(i);
        return out.lerp(paint(old, before[key]), 1 - w).multiplyScalar(1 - 1.6 * w * (1 - w));
      };
      for (let i = 0; i < AREAS.length; i++) pass(env[AREAS[i][0]].value, AREAS[i][1], i);
      paint(env.sunC.value, spec.sun);
      paint(env.lightC.value, spec.light);
      paint(env.light2C.value, spec.light2);
      ambientOf(env.horC.value, env.midC.value, env.zenC.value, env.ambC.value, M.amb);
      // the land stands off the sky: its shaded side and its stone lean to the program's own hue for it
      pass(tint, 'alb', 2);
      const shade = env.ambC.value;
      tint.multiplyScalar(1 / Math.max(luma(tint), 0.05));
      shade.lerp(old.copy(tint).multiplyScalar(luma(shade) * 1.3), 0.75);
      env.albT.value.copy(tint).lerp(WHITE(T), 0.5);
      if (from.live) ctx.world?.horizon?.(oklchOf(`#${paint(old, spec.hor).getHexString()}`)[2]); // the mirror's reflection stands off it
      env.sunI.value = Math.min(M.sun * (0.6 + 0.8 * rig.loud), 1.45);
      env.glowI.value = Math.min(M.glow * (0.7 + 0.7 * rig.loud + 0.4 * rig.mid), 1.35);
      // a click's light (`flood`, 0 to 1) thickens the fog the light travels through
      const flood = Number.isFinite(rig.flood) ? rig.flood : 0;
      env.fogD.value = M.fog * (1 + 0.5 * flood);
      env.fogK.value = L.fogK;
      if (L.fogK > 0.001) {
        tint.setHSL(fr(L.fog), 0.85, 0.5, T.SRGBColorSpace);
        const fogLuma = 0.2126 * tint.r + 0.7152 * tint.g + 0.0722 * tint.b;
        env.fogT.value.copy(tint).multiplyScalar(1 / Math.max(fogLuma, 0.05));
      }
      const trip = travel(sdt, mood.section, (frame.vj ?? frame.heardBy)?.leans?.() ?? 0);
      // the sun follows the river's heading, slowly (a coming scene's stands where it will stand if the change is now)
      const t = from.terrain();
      const target = t ? Math.atan2(t.riverX(cam.z - 150) - t.riverX(cam.z), 150) : 0;
      const follow = from.live ? 1 - Math.exp(-sdt * 0.1) : 1;
      const fresh = light.yaw === null;
      light.yaw = fresh ? target : light.yaw + (target - light.yaw) * follow;
      const at = sunOf(M.az, M.el, L, light.sun);
      const side = at[0] + trip[0];
      const up = Math.min(at[1] + trip[1], 0.7);
      // the far colour is chosen by where the sun stands: a visit's first frame has none yet but another scene's
      if (fresh) env.sunDir.value.fromArray(sunDirection(light.yaw, side, up, light.dir));
      writeAir(trip, field, rig.time, sdt);
      env.mist.value = M.mist;
      env.cloud.value = Math.min(1, M.cl + trip[5]);
      env.stars.value = M.st;
      env.lit.value = M.lit;
      env.moonOn.value = M.moon;
      env.aur.value = M.aur;
      env.neb.value = M.neb;
      env.sun2.value = M.sun2;
      env.ecl.value = from.live && rings ? M.ecl * (1 - patternOn(ctx)) : M.ecl; // (the sun is a body of the pattern)
      env.blood.value = M.blood;
      env.exposure.value = L.exp; // the blackout pop, read by the post layer
      const rake = rakeOf(luma(env.sunC.value) * env.sunI.value, luma(env.ambC.value), side, up);
      const dir = sunDirection(light.yaw, side + (light.depth.side - side) * rake, up + (Math.max(up, 0.42) - up) * rake, light.dir);
      const want = Math.min(1.9, Math.max(1.35, 0.5 / Math.max(luma(env.sunC.value), 0.05)));
      env.sunI.value += (Math.max(env.sunI.value, want) - env.sunI.value) * rake;
      env.rake.value = rake;
      const low = SHADE_MIN + SHADE_DARK * rake - luma(env.ambC.value);
      if (low > 0) env.ambC.value.add(old.copy(env.midT.value).multiplyScalar(low * 0.6)).add(old.copy(env.albT.value).multiplyScalar(low * 0.4 / Math.max(luma(env.albT.value), 0.2)));
      env.sunDir.value.set(dir[0], dir[1], dir[2]);
      if (from.live) rings?.set(light.yaw, side < 0 ? -1 : 1, sunDirection);
      // the land before the sun (only in the worlds that draw it), followed within a third of a second, at once at a visit's start
      const kind = from.kind() ?? 'ground';
      const landed = t?.height && (kind === 'ground' || kind === 'mirror');
      if (fresh || sdt > 0) { // once a frame: the other layers' calls find the time unchanged
        if (landed) landCover(t, cam, dir, light.cover);
        const k = fresh ? 1 : 1 - Math.exp(-sdt * COVER.rate);
        env.sunShow.value += ((landed ? light.cover.show : 1) - env.sunShow.value) * k;
        env.sunWall.value += ((landed ? light.cover.wall : 1e4) - env.sunWall.value) * k;
      }
      const dir2 = secondSunDirection(dir, light.dir2);
      env.sun2Dir.value.set(dir2[0], dir2[1], dir2[2]);
      // the sun's place and the far colour ask for each other: a visit begins where they agree
      if (fresh) for (let i = 0; i < SETTLES; i++) sync(asked);
    };
    return { light, reset, sync };
  };
  const { light, reset, sync } = writerOf(env, HERE);

  /** The light of the scene that is coming, beside the one on show and without a trace on it. `write({ seed, kind, hexes, river }, frame)`: the scene's
   * seed, its kind of world, its colours (palette.js) and its river (`{ riverX }`, which turns its sun; none: straight ahead), and the frame on show, whose music it is lit by. */
  let ahead = null;
  const comingLight = () => {
    const theirs = envOf(() => uniform(new T.Color()));
    const colours = [new T.Color(), new T.Color(), new T.Color()];
    const moonIs = new T.Color();
    const haloIs = new T.Color();
    const on = { seed: null, kind: null, hexes: null, river: null };
    const passed = () => 1;
    const writer = writerOf(theirs, {
      live: false, kind: () => on.kind, terrain: () => on.river, moon: () => (ctx.lib?.ownFor ? moonIs : undefined), lights: () => colours,
      field: () => ({ colours, from: ctx.lib?.field?.to ?? 0, to: ctx.lib?.field?.to ?? 0, passed }),
    });
    const view = { u: { time: 0, loud: 0, mid: 0, light: 1, flood: 0 }, cam: { x: 0, y: 0, z: 0 }, section: null, events: null, vj: null, heardBy: null };
    return {
      env: theirs,
      ...nodesOf(theirs),
      moon: { main: uniform(moonIs), accent: uniform(haloIs) },
      write(next, frame) {
        const hexes = next.hexes.join();
        const fresh = on.seed !== next.seed || on.kind !== next.kind || on.hexes !== hexes;
        if (fresh) {
          Object.assign(on, { seed: next.seed, kind: next.kind, hexes, river: next.river ?? null });
          for (let i = 0; i < 3; i++) colours[i].set(next.hexes[i] ?? next.hexes[1] ?? next.hexes[0]);
          const tones = ctx.lib?.ownFor?.(next.hexes, 'moon', next.seed);
          if (tones) {
            moonIs.copy(tones.main);
            haloIs.copy(tones.accent);
          }
          writer.reset(next.seed);
        }
        const { u: rig } = frame;
        Object.assign(view.u, { time: rig?.time ?? 0, loud: rig?.loud ?? 0, mid: rig?.mid ?? 0 });
        view.cam.z = frame.cam?.z ?? 0;
        view.section = frame.section ?? null;
        view.heardBy = frame.vj ?? null;
        writer.sync(view);
        return fresh;
      },
    };
  };

  const shared = {
    env, sst, hs2, nd2, rings, skyBase, fogCol, mistI, fog, fogAt, lib, sync, reset,
    get coming() { return (ahead ??= comingLight()); },
  };
  ctx.env = env;
  ctx.shading = shared;
  ctx.lightRig = () => light.rig; // the driver's readout of the light cues
  /** Hold the sky mood named by the word `slug`, and the palette program `program` when given, for
   * the seed built last (the checks'). */
  ctx.holdSky = (slug, program = null) => {
    light.mood = createMood({ seed: light.seed, force: slug });
    if (PROGRAMS.includes(program)) light.program = program;
    light.last = null;
  };
  return shared;
}

/**
 * How a sky is drawn in the light `air` (`shading`'s nodes and `env`: the scene's own, or `coming`'s), by the direction `d` (unit): `plain(d)` the
 * sky with its sun, clouds and stars; `effects` one `(d) => [colour, alpha]` for each of EFFECTS. `great` is the great moon's set, `detail` the
 * budget's sky detail (1, 0.5, 0): the clouds' noise takes four, three or two octaves, a dropped octave standing in at its mean.
 */
export function skyPainter(ctx, air, great, detail) {
  const { S, lib, u } = ctx;
  const { sst, hs2, nd2 } = shading(ctx);
  const { env, rings, skyBase, fogCol, mistI } = air;
  const sh = { sst, hs2, nd2, skyBase, fogCol, mistI };
  const {
    If, float, vec2, vec3, normalize, dot, max, mix, sin, atan, asin, length, step, floor, fract, exp, pow, clamp: clampNode,
  } = S;
  const clouds = (p0) => {
    const sum = float(0).toVar();
    let p = p0;
    let a = 0.5;
    for (let i = 0; i < 4; i++) {
      const at = p;
      const k = a;
      if (i < 2) sum.addAssign(lib.vn(at).mul(k));
      else {
        If(detail.greaterThan(i === 2 ? 0.25 : 0.75), () => {
          sum.addAssign(lib.vn(at).mul(k));
        }).Else(() => {
          sum.addAssign(k * 0.5);
        });
      }
      p = p.mul(2.02).add(vec3(17.3, 9.1, 4.7));
      a *= 0.5;
    }
    return sum.div(0.9375);
  };
  const plain = (d) => {
    const sd = dot(d, env.sunDir);
    const bare = sh.skyBase(d);
    const own = env.sunC.mul(env.sunI).mul(sh.sst(0.9993, 0.99965, sd)).mul(4).mul(env.sunDisc);
    const c = (rings ? rings.sun(rings(bare, d).add(own), d, env.sunDir) : bare.add(own)).toVar();
    // clouds drift over the sky, lit from the horizon and the sun (none below the horizon, none
    // in a clear mood: the noise is not drawn where it would be multiplied by nothing)
    const cloudy = float(0).toVar();
    If(d.y.greaterThan(0).and(env.cloud.greaterThan(0)), () => {
      const cp = d.xz.div(d.y.add(0.06)).mul(0.7).add(vec2(0, u.time.mul(-0.012)));
      const cn = clouds(vec3(cp.x, cp.y, u.time.mul(0.01)));
      cloudy.assign(sh.sst(float(0.62).sub(env.cloud.mul(0.3)), float(0.95), cn)
        .mul(env.cloud).mul(sh.sst(0, 0.12, d.y)));
      const cc = env.horC.mul(0.55)
        .add(env.sunC.mul(env.sunI).mul(S.pow(max(sd, 0), 3)).mul(0.5))
        .add(vec3(0.55, 0.62, 0.8).mul(env.lit).mul(0.9));
      c.assign(mix(c, cc, cloudy.mul(0.85)));
    });
    // stars on an angular grid, twinkling, hidden by cloud (only above 0.04 of the horizon, only in
    // a starry mood)
    If(d.y.greaterThan(0.04).and(env.stars.greaterThan(0)), () => {
      const grid = vec2(atan(d.z, d.x), asin(d.y)).mul(220);
      const cell = sh.hs2(floor(grid).add(7));
      const dot2 = sh.sst(0.3, 0.05, length(fract(grid).sub(0.5)));
      const twinkle = sin(u.time.mul(2).add(cell.mul(90))).mul(0.5).add(0.5);
      const star = env.stars.mul(step(0.996, cell)).mul(dot2).mul(twinkle)
        .mul(sh.sst(0.04, 0.25, d.y)).mul(float(1).sub(cloudy));
      c.addAssign(vec3(0.8, 0.86, 1).mul(star));
    });
    // the height mist low over the horizon (none from 0.25 up)
    If(d.y.lessThan(0.25), () => {
      c.assign(mix(c, sh.fogCol(d).mul(1.3).add(env.sunC.mul(env.sunI).mul(0.03)),
        sh.mistI(d.mul(500), float(500)).mul(sh.sst(0.25, 0, d.y))));
    });
    c.addAssign(vec3(0.5, 0.56, 0.75).mul(env.lit).mul(0.05));
    return c;
  };
  // The sky effects: in the scene's own sky one dome each (aurora, nebula, second sun, eclipse, red moon), blended over the
  // first and over each other, every one drawn while its own number is up, so a change from one
  // effect mood to another shows both through the change. A dome's material compiles when it is
  // first shown (or at the scene's first compile, `ctx.skyWarm`) and none is drawn in a plain mood.
  const effects = {
    // aurora: curtains swaying over the horizon, streaked with rays, in the palette's two light
    // colours (the noise runs on the unit circle of the heading, so it has no seam behind)
    aur: (d) => {
      const dir = normalize(d.xz.add(1e-4));
      const slow = u.time.mul(0.04);
      const sway = sh.nd2(dir.mul(3).add(vec2(slow, 0))).x;
      const yc = sway.mul(0.22).add(0.26);
      const dy = d.y.sub(yc);
      const body = exp(dy.mul(dy).mul(-130));
      const rays = sh.sst(0.3, 0.8, sh.nd2(dir.mul(24).add(vec2(u.time.mul(0.12), 3))).x);
      const hue = sh.nd2(dir.mul(0.9).add(vec2(5, slow))).x;
      const k = body.mul(rays.mul(0.7).add(0.3)).mul(sh.sst(0.02, 0.2, d.y)).mul(env.aur);
      return [mix(env.lightC.mul(0.45), env.light2C.mul(0.9), hue).mul(1.7),
        clampNode(k.mul(0.9), 0, 0.8).mul(step(0.02, d.y))];
    },
    // nebula: two octaves of slow gas, tinted between the two light colours, over the stars
    neb: (d) => {
      const p = d.mul(5).add(vec3(0, 0, u.time.mul(0.004)));
      const n1 = lib.vn(p);
      const n2 = lib.vn(p.mul(2.3).add(vec3(7.1, 3.3, 1.7)));
      const dens = sh.sst(0.42, 0.85, n1.mul(0.65).add(n2.mul(0.35)));
      const hue = lib.vn(p.mul(0.8).add(vec3(3.7, 9.2, 5.1)));
      return [mix(env.lightC.mul(0.5), env.light2C, hue).mul(n2.mul(0.8).add(0.7)),
        clampNode(dens.mul(env.neb).mul(0.6).mul(sh.sst(-0.1, 0.12, d.y)), 0, 0.7)];
    },
    // a second sun: a disc and its glow in another of the scene's colours than the first, lower and to its side
    sun2: (d) => {
      const sd = max(dot(d, env.sun2Dir), 0);
      const disc = sh.sst(0.9993, 0.99965, sd);
      const glow = pow(sd, 5).mul(0.22).add(pow(sd, 48).mul(0.5));
      return [mix(env.sunC, env.light2C.mul(1.2).add(0.1), 0.7).mul(env.sunI).mul(disc.mul(3).add(1)),
        clampNode(disc.add(glow.mul(env.glowI).mul(0.8)), 0, 1).mul(env.sun2)];
    },
    // an eclipse: a dark disc over the sun's, ringed by its corona
    ecl: (d) => {
      const sd = max(dot(d, env.sunDir), 0);
      const dark = sh.sst(0.9991, 0.99925, sd);
      const corona = pow(sd, 700).mul(0.9).add(pow(sd, 90).mul(0.3));
      return [mix(vec3(1.3), env.sunC.mul(1.5), 0.45).mul(float(1).sub(dark)),
        clampNode(dark.add(corona.mul(float(1).sub(dark))), 0, 1).mul(env.ecl)];
    },
    // a great moon: a wide mottled disc and a faint halo at the sun's place, red or a colour of the scene's
    blood: (d) => {
      const sd = max(dot(d, env.sunDir), 0);
      const disc = sh.sst(0.9965, 0.997, sd);
      const face = great.main.mul(lib.vn(d.mul(26)).mul(0.5).add(0.7));
      return [mix(great.accent, face, disc),
        clampNode(disc.mul(0.95).add(pow(sd, 24).mul(0.35)), 0, 1).mul(env.blood)];
    },
  };
  return { plain, effects };
}

/** The factory of the layer. */
export const skyLayer = (ctx) => {
  const { T, S, lib, u } = ctx;
  const great = lib.own('moon');
  const sh = shading(ctx);
  const { env } = sh;
  const { Fn, vec4, normalize, positionLocal } = S;

  const object = new T.Group();
  const detail = S.uniform(1);
  const { plain, effects } = skyPainter(ctx, sh, great, detail);
  const material = domeMaterial(T, S);
  material.colorNode = Fn(() => {
    const c = plain(normalize(positionLocal).toVar());
    return vec4(lib.frost(c, u.frost).mul(u.fade).mul(lib.dimSky(u)), 1); // the eclipse's dimming
  })();
  const geometry = new T.SphereGeometry(DOME.radius, DOME.width, DOME.height);
  const dome = new T.Mesh(geometry, material);
  dome.frustumCulled = false;
  // after the land, the trees and the bodies (the opaque list's order), before anything blended
  dome.renderOrder = 10;
  object.add(dome);

  const fxDomes = EFFECTS.map((key) => {
    const fxMaterial = new T.MeshBasicNodeMaterial();
    fxMaterial.side = T.BackSide;
    fxMaterial.transparent = true;
    fxMaterial.depthTest = true;
    fxMaterial.depthWrite = false;
    fxMaterial.vertexNode = material.vertexNode;
    fxMaterial.colorNode = Fn(() => {
      const [rgb, alpha] = effects[key](normalize(positionLocal).toVar());
      return vec4(lib.frost(rgb, u.frost).mul(lib.dimSky(u)), alpha.mul(u.fade)); // the eclipse dims the effect skies too
    })();
    const fxDome = new T.Mesh(geometry, fxMaterial);
    fxDome.frustumCulled = false;
    fxDome.renderOrder = 11;
    fxDome.visible = false;
    object.add(fxDome);
    return fxDome;
  });
  // the first compile draws every effect once (shown for it), so the first effect mood of a session
  // does not compile mid-song; after it each is as the last update asked (a still may have been made meanwhile)
  const asked = EFFECTS.map(() => false);
  ctx.sky = { get shows() { return object.visible ? EFFECTS.filter((_, i) => asked[i]) : []; } }; // the effects on the picture now
  const skyWarm = ctx.skyWarm;
  ctx.skyWarm = (on) => {
    skyWarm?.(on);
    for (let i = 0; i < fxDomes.length; i++) fxDomes[i].visible = on || asked[i];
  };

  return {
    name: 'sky',
    group: 'base',
    object,
    build(seed, still = false) {
      sh.reset(seed, still);
    },
    update(frame) {
      sh.sync(frame);
      detail.value = frame.budget?.sky ?? 1;
      // an effect's dome shows while its own number is up and the budget has the sky's detail
      for (let i = 0; i < EFFECTS.length; i++) {
        asked[i] = effectShown(env[EFFECTS[i]].value, detail.value);
        fxDomes[i].visible = asked[i];
      }
      object.position.set(frame.cam.x, frame.cam.y, frame.cam.z);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      for (const fxDome of fxDomes) fxDome.material.dispose();
    },
  };
};

/** How often a visit's first light is worked out again: after this many, one more changes nothing a picture shows. */
const SETTLES = 8;
/** A white colour (the albedo tint is pulled toward it). */
const WHITE = (T) => new T.Color(1, 1, 1);
