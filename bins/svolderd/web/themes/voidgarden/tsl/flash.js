/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The flash patterns in TSL (the hits `blinders`, `strobe-run`, `ring-burst`, `sweep`, `camflash`): one pass of its own, a
// full-screen quad drawn over what the post chain left on the canvas and added to it, made when the first flash hit
// shows (layers/flash.js) and let go after a quiet spell. Nothing of them is in the post composite or the hits stage.
// A pattern is two small pieces: a level over its length (`LEVELS`, pure) and a body of nodes (`BODIES`). The `sweep` has no
// body: it is a seam (tsl/seam.js), drawn from a copy of the picture, and so is the drop's colour front, which this pass draws too.
//
// Screen-space maths: a body that depends on a place reads `screenUV` (y down on both backends: 0 at the top, 1 at the
// bottom); `centre` is the centre record's place in the same convention.
//
//   FLASH_NAMES                the patterns, in order (their place in this list is the `kind` uniform)
//   LEVELS                     per pattern: `(p, seed) => 0..1`, its strength at `p`, the share of its length gone
//   levelOf(name, p, seed)     the strength of a pattern, 0 for one with no level (it draws nothing)
//   BODIES                     per pattern with a body: `({ S, u, uniforms }) => { rgb, alpha, hides }` nodes (the colour of the
//                              light and how strong it is over the picture, 0 to 1, before the level; `hides`, 0 to 1, how much of the
//                              picture gives way to it: 0, or left out, for a light that is added)
//   createFlashMaterial(parts) `{ material, uniforms }`: `parts` are `T`, `S`, `u`, `bodies` (the checks' fakes), `frozen` (the copy
//                              of the picture; without it no seam is drawn);
//                              `uniforms` carries `kind`, `level`, `phase` (the share of the length gone), `seed` (0 to 1,
//                              the hit's), `centre` (vec2, the centre piece's place), `res`, `dark` (0 to 1, the picture dimmed) and
//                              `seam`: the sweep's `line` (its place, direction, lean and bow), the `front` (its horizon, its
//                              distance from it), the `levels` and `beats` of the two, and the colours each goes from and to

import { clamp, smooth } from '../num.js';
import { FLASH_HITS, flashLight } from './hits.js';
import { FRONT_SQUEEZE } from './lib.js';
import { createFields, seamKit } from './seam.js';

export const FLASH_NAMES = FLASH_HITS;


/** The sweep's seam: a rise over the first 8 % of the length, a fall over the last 25 %. */
const sweepLevel = (p) => Math.min(smooth(p / 0.08), smooth((1 - p) / 0.25));

/** The blinders: one pulse a beat (the hit is `BLINDER_BEATS` of them), each lit at once and dying away, the whole hit
 * eased in over its first 3 % and out over its last 10 %. */
export const BLINDER_BEATS = 4;
const blindersLevel = (p) => {
  const b = p * BLINDER_BEATS;
  const f = b - Math.floor(b);
  const pulse = f < 0.08 ? smooth(f / 0.08) : (1 - (f - 0.08) / 0.92) ** 1.6;
  return pulse * Math.min(smooth(p / 0.03), smooth((1 - p) / 0.1));
};

/** The strobe run: 4, then 8, then 16 flashes a bar, so 1, 2, then 4 a beat: 2 flashes over the first half of the hit (a bar
 * into a drop at its length), 2 over the next quarter, 4 over the last quarter (8 Hz at 120 bpm, 9 at 140: a frame of 30 or
 * 60 a second shows each one), each lit at once and gone by `on` of its own cycle; the crest grows over the run. */
export const STROBE_RUN = Object.freeze({
  cuts: Object.freeze([0, 0.5, 0.75, 1]), counts: Object.freeze([2, 2, 4]), on: 0.45, dim: 0.6,
});
const strobeLevel = (p) => {
  const cuts = STROBE_RUN.cuts;
  const on = STROBE_RUN.on;
  const seg = p < cuts[1] ? 0 : p < cuts[2] ? 1 : 2;
  const c = ((p - cuts[seg]) / (cuts[seg + 1] - cuts[seg])) * STROBE_RUN.counts[seg];
  const f = c - Math.floor(c);
  const pulse = f < on ? (1 - f / on) ** 1.4 : 0;
  return pulse * (0.55 + 0.45 * p) * smooth(p / 0.02) * smooth((1 - p) / 0.005);
};

/** The ring burst: lit over the first 5 % of its beat, then dying away. */
const ringLevel = (p) => smooth(p / 0.05) * (1 - clamp(p)) ** 1.2;

/** The camera flash: white at once (4 % of the length), then a slow fade, over a copy of the finished picture where the hit holds (layers/flash.js; `createCapture`). */
const camflashLevel = (p) => (p < 0.04 ? smooth(p / 0.04) : (1 - clamp((p - 0.04) / 0.96)) ** 2.2);

export const LEVELS = Object.freeze({
  blinders: blindersLevel,
  'strobe-run': strobeLevel,
  'ring-burst': ringLevel,
  sweep: sweepLevel,
  camflash: camflashLevel,
});

/** The strobe run's dark between its flashes: the picture dims to `STROBE_RUN.dim` where no flash is lit, the same easing
 * in and out as the run's light. */
const strobeDark = (p) => {
  const lit = Math.min(1, strobeLevel(p) * 3);
  return STROBE_RUN.dim * (1 - lit) * smooth(p / 0.02) * smooth((1 - p) / 0.02);
};

/** Per pattern with a dark phase: `(p, seed) => 0..1`, how far the picture is dimmed at `p`. */
export const DARKS = Object.freeze({
  'strobe-run': strobeDark,
});

/** The dimming of a pattern at `p`, 0 for one with none. */
export const darkOf = (name, p, seed = 0) => (Object.hasOwn(DARKS, name) ? DARKS[name](p, seed) : 0);

export const levelOf = (name, p, seed = 0) => (Object.hasOwn(LEVELS, name) ? LEVELS[name](p, seed) : 0);

/** The blinders: a lamp on one side of the picture that lights it across about 75 % of the width, the side swapping on
 * each beat (the first from the hit's seed), the palette's two colours one for each side, brightened and a little lifted toward white. Left to
 * right only (`screenUV.x`): no y convention. */
function blinders({ S, u, uniforms }) {
  const {
    vec3, float, smoothstep, mix, abs, screenUV, step, floor, fract,
  } = S;
  const beat = floor(uniforms.phase.mul(BLINDER_BEATS));
  const odd = step(0.5, fract(beat.mul(0.5)));
  const right = abs(odd.sub(step(0.5, uniforms.seed)));
  const away = mix(screenUV.x, float(1).sub(screenUV.x), right);
  const beam = float(1).sub(smoothstep(0, 0.75, away)).pow(1.2);
  const rgb = mix(mix(u.colA, u.colB, right), vec3(1), 0.4).mul(1.4);
  return { rgb, alpha: beam };
}

/** The strobe run's light: the whole picture, a touch less at the middle than at the edges, almost white. */
function strobeRun({ S, u }) {
  const {
    vec3, float, smoothstep, mix, length, screenUV,
  } = S;
  const edge = smoothstep(0.15, 0.75, length(screenUV.sub(0.5)));
  return { rgb: mix(vec3(1), u.colA, 0.15), alpha: float(0.82).add(edge.mul(0.18)) };
}

/** The ring burst: a ring of light growing from the centre record's place to past the screen's corners over the beat,
 * wider as it goes, a short core at the start. Distances are in screen heights (x scaled by the aspect); `centre` and
 * `screenUV` are y down (0 at the top). */
function ringBurst({ S, u, uniforms }) {
  const {
    vec3, float, smoothstep, mix, abs, length, vec2, screenUV, clamp,
  } = S;
  const aspect = uniforms.res.x.div(uniforms.res.y);
  const d = length(screenUV.sub(uniforms.centre).mul(vec2(aspect, 1)));
  const grown = float(1).sub(float(1).sub(uniforms.phase).pow(2.5));
  const radius = mix(float(0.02), float(1.6), grown);
  const width = mix(float(0.035), float(0.1), uniforms.phase);
  const ring = float(1).sub(smoothstep(0, width, abs(d.sub(radius))));
  const core = float(1).sub(smoothstep(0, 0.14, d)).mul(clamp(float(1).sub(uniforms.phase.mul(5)), 0, 1));
  const rgb = mix(mix(u.colA, u.colB, clamp(d.div(1.6), 0, 1)), vec3(1), 0.4);
  return { rgb, alpha: clamp(ring.add(core), 0, 1) };
}

/** The camera flash: the whole picture white at its crest, a warm touch off pure, and the scene's own light (tsl/hits.js `flashLight`) as it dies away, so
 * the long fade is a picture in the scene's colours and not a white one. */
function camflash({ S, u, uniforms }) {
  const crest = S.float(1).sub(S.smoothstep(0.04, 0.18, uniforms.phase));
  return { rgb: S.mix(flashLight({ S, u }, S.screenUV), S.vec3(1, 0.98, 0.95), crest), alpha: S.float(1), hides: S.float(1) };
}

export const BODIES = Object.freeze({
  blinders, 'strobe-run': strobeRun, 'ring-burst': ringBurst, camflash,
});

/** The blend the flash pass draws with: the light is added, the picture under it is dimmed by the fragment's alpha. */
function overBlend(T, material) {
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  material.blending = T.CustomBlending;
  material.blendSrc = T.OneFactor;
  material.blendDst = T.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = T.OneFactor;
  material.blendDstAlpha = T.OneMinusSrcAlphaFactor;
}

/**
 * The copy of the finished picture the camera flash holds: a material that adds nothing to the picture
 * and, as three draws it into the canvas, copies the canvas (three's `viewportTexture`: the copy is made during the draw,
 * where the canvas is the render target). `texture` is the copy of the canvas (the node keeps its own per target).
 */
export function createCapture({ T, S, renderer }) {
  const frozen = new T.FramebufferTexture();
  frozen.minFilter = T.LinearFilter; // (a seam reads it between its pixels)
  frozen.magFilter = T.LinearFilter;
  const copy = S.viewportTexture(S.screenUV, null, frozen);
  const material = new T.NodeMaterial();
  material.name = 'vg-flash-capture';
  material.positionNode = S.positionGeometry.mul(0.01); // (the copy needs a draw, not its pixels)
  material.fragmentNode = S.vec4(copy.rgb.mul(0), 0);
  overBlend(T, material);
  const texture = copy.getTextureForReference(renderer.getCanvasTarget());
  const made = {
    material, texture, source: frozen, copying: true,
  };
  const copyBefore = copy.updateBefore.bind(copy);
  const size = new T.Vector2();
  copy.updateBefore = (frame) => {
    if (made.copying) {
      copyBefore(frame);
      return;
    }
    renderer.getDrawingBufferSize(size);
    if (texture.image.width === size.x && texture.image.height === size.y) return;
    texture.image.width = size.x;
    texture.image.height = size.y;
    texture.needsUpdate = true;
  };
  return made;
}

export function createFlashMaterial({
  T, S, u, bodies = BODIES, frozen = null,
}) {
  const {
    vec4, float, uniform, clamp, select, vec3, Fn,
  } = S;
  const kind = uniform(-1);
  const level = uniform(0);
  const phase = uniform(0);
  const seed = uniform(0);
  const centre = uniform(new T.Vector2(0.5, 0.5));
  const res = uniform(new T.Vector2(1, 1));
  const dark = uniform(0); // how far the picture is dimmed: the strobe run's dark between flashes
  const hold = uniform(0); // 1 while the camera flash shows the copy of the picture (`frozen`) instead of the live one
  const colour = () => uniform(new T.Vector3(1, 1, 1));
  const seam = {
    line: uniform(new T.Vector4(0, 1, 0, 0)),
    front: uniform(new T.Vector2(0.5, 10)),
    levels: uniform(new T.Vector2(0, 0)),
    beats: uniform(new T.Vector2(0, 0)),
    from: colour(),
    to: colour(),
    frontFrom: colour(),
    frontTo: colour(),
  };
  const uniforms = {
    kind, level, phase, seed, centre, res, dark, hold, seam,
  };
  let rgb = vec3(0);
  let alpha = float(0);
  let hides = float(0);
  for (const name of Object.keys(bodies)) {
    const body = bodies[name]({ T, S, u, uniforms });
    const on = kind.equal(FLASH_NAMES.indexOf(name));
    rgb = select(on, body.rgb, rgb);
    alpha = select(on, body.alpha, alpha);
    if (body.hides) hides = select(on, body.hides, hides);
  }
  const material = new T.NodeMaterial();
  material.name = 'vg-flash';
  // premultiplied over: the light is added, and the picture under it is dimmed by `dark` and by what the light hides of it
  const cover = clamp(alpha.mul(level), float(0), float(1));
  let lit = rgb.mul(cover);
  let back = clamp(S.max(dark, cover.mul(hides)), float(0), float(1));
  if (frozen) {
    // the held picture fades in with the flash and back out as it dies: mix(mix(live, copy, w), light, cover)
    const w = clamp(level.mul(4), float(0), float(1)).mul(hold);
    const rest = float(1).sub(cover);
    lit = lit.add(S.texture(frozen, S.screenUV).rgb.mul(w).mul(rest));
    back = select(hold.greaterThan(0.5), float(1).sub(float(1).sub(w).mul(rest)), back);
  }
  const fields = frozen ? createFields(T) : null;
  // the seams lie over the light: each covers the picture with what is seen through it
  material.fragmentNode = frozen ? Fn(() => { // the fragment and the blend
    const out = vec4(lit, back).toVar();
    const kit = seamKit({
      S, fields, time: u.time, res, read: (uv) => S.texture(frozen, uv).level(0).rgb,
    });
    const over = ({ light, cover }) => {
      const rest = float(1).sub(cover);
      out.assign(vec4(light.add(out.rgb.mul(rest)), float(1).sub(float(1).sub(out.a).mul(rest))));
    };
    over(kit.front({
      horizon: seam.front.x, r: seam.front.y, squeeze: FRONT_SQUEEZE, beat: seam.beats.y, old: seam.frontFrom, fresh: seam.frontTo, level: seam.levels.y,
    }));
    over(kit.sweep({
      at: seam.line.x, dir: seam.line.y, lean: seam.line.z, bow: seam.line.w, beat: seam.beats.x, old: seam.from, fresh: seam.to, level: seam.levels.x,
    }));
    return out;
  })() : vec4(lit, back);
  overBlend(T, material);
  return { material, uniforms, fields };
}
