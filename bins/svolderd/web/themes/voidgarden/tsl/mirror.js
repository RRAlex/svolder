/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The mirror world's maths and post hook (worlds/mirror.js builds the world from them): the finished picture is
// drawn twice about the horizon, the lower half as the scene gave it and the upper half as its reflection, so the
// land hangs over the land. Screen coordinates are y down (`screenUV`: 0 at the top, 1 at the bottom).
//
//   horizonY(cam)             where the true horizon is on the screen (y down, 0 to 1 and beyond) for the camera
//                             `{ x, y, z, lookX, lookY, lookZ, fov }`: a camera level with it looks at 0.5, looking
//                             up lowers it (y grows), looking down raises it
//   lineY(cam)                the line the mirror is drawn about: the horizon kept between LINE_MIN and LINE_MAX
//                             (a camera looking steeply down has its horizon above the picture: the line stays at
//                             the clamp, and the picture folds over itself there, the land through the land)
//   mirrorSide(x, y, h, roll, aspect)
//                             the mirror line, the horizon `h` at roll 0, turned by `roll` about the centre of
//                             the screen like the true horizon of a rolled camera (the picture is measured
//                             in aspect-corrected units, so a turn is a turn): `{ d, x, y }`, `d` the signed
//                             distance of the point from the line (positive on the lower side, the side that is
//                             drawn as it is), `x, y` the point reflected across it
//   FORMS                     the mirror's forms, in the order of the fill's surfaces: `horizon` (the picture about the
//                             horizon, as above), `side` (about a vertical line through the middle, the left half the
//                             right's reflection), `four` (about both lines, three reflected quarters) and `kaleido`
//                             (six slices round the middle, each the mirror of its neighbour, turning)
//   SLICES                    the kaleido's slices
//   foldPoint(form, x, y, h, roll, aspect, turn, into)
//                             the JS twin of a form's fold, for the tests: where the picture is read for the point (x, y)
//                             (`x`, `y` the screen's, y down): `{ x, y, dist, refl, read, line }`: the read point (screen
//                             coordinates), how far the point is into a reflected part (0 where the picture is as drawn),
//                             whether it is reflected (0 or 1: the shade of a reflection), whether the picture is read at the
//                             point (`read`: the reflected parts, and every part of the kaleido) and its distance from the nearest fold line. `roll` turns
//                             every form like the true horizon; `turn` turns the kaleido's slices
//   FOLDS                     the forms in TSL: `{ [form]: (S, p, parts) -> { x, y, dist, refl, line } }`, `p` the point's
//                             aspect-corrected, centred `{ x, y }` nodes (the same numbers as `foldPoint`'s)
//   foldIn(J)                 how far the fold is open (0 to 1) for the journey state `J` (vj/state.js `V.journey`): 1 with no flip; on the way
//                             in it opens while the flight's cloud tears, on the way out it closes before the cloud is whole
//   createMirrorHook(S, parts)
//                             `(texture) => node`; `parts` is `{ h, roll, aspect, time, tint, rich }` (uniform nodes);
//                             with `{ formA, formB, blend, turn }` too the hook draws the form `formA` (an index into
//                             `FORMS`) morphing into `formB` by `blend` (0 to 1), one texture read in all, and without
//                             them the horizon alone; `rich` (0 or 1) adds a ripple that grows away from the fold, a fade
//                             and a tint to the reflection and a glint along the fold lines; at 0 it is the reflection
//                             and a thin line; `there` (0 to 1, all without it) opens the fold: the reflected part unrolls out of the
//                             fold's line, which has no light of its own before

import { sst } from '../num.js';

const RAD = Math.PI / 180;

/** The mirror line stays on the screen: the horizon of a camera looking steeply down is above the top of the
 * picture, where a mirror would not show, so the line is kept between these. */
export const LINE_MIN = 0.28;
export const LINE_MAX = 0.72;

export const lineY = (cam) => Math.min(LINE_MAX, Math.max(LINE_MIN, horizonY(cam)));

export function horizonY(cam) {
  const run = Math.hypot(cam.lookX - cam.x, cam.lookZ - cam.z);
  const rise = cam.lookY - cam.y;
  return 0.5 + (rise / Math.max(run, 1e-6)) / (2 * Math.tan((cam.fov * RAD) / 2));
}


export function mirrorSide(x, y, h, roll, aspect, into = { d: 0, x: 0, y: 0 }) {
  const px = (x - 0.5) * aspect;
  const py = y - 0.5;
  const nx = -Math.sin(roll);
  const ny = Math.cos(roll);
  const d = px * nx + py * ny - (h - 0.5);
  into.d = d;
  into.x = (px - 2 * d * nx) / aspect + 0.5;
  into.y = py - 2 * d * ny + 0.5;
  return into;
}

export const FORMS = Object.freeze(['horizon', 'side', 'four', 'kaleido']);
export const SLICES = 6;

const PI = Math.PI;
const SLICE = (2 * PI) / SLICES;

/** How far to the side the slice that is read reaches, as a share of its length, under a camera turned by an angle of the sine `s` and the
 * cosine `c` (both without their sign): half of it level, all of it on edge. */
const REACH_S = Math.cos(SLICE / 2);
const REACH_C = Math.sin(SLICE / 2);
const sideways = (s, c) => (s >= REACH_S ? 1 : s * REACH_S + c * REACH_C);

export function foldPoint(form, x, y, h, roll, aspect, turn, into = {
  x: 0, y: 0, dist: 0, refl: 0, line: 0, read: 0,
}) {
  const px = (x - 0.5) * aspect;
  const py = y - 0.5;
  const s = Math.sin(roll);
  const c = Math.cos(roll);
  let qx = px;
  let qy = py;
  let dist = 0;
  let refl = 0;
  let line = 0;
  if (form === 'kaleido') {
    const r = Math.hypot(px, py);
    const a = Math.atan2(py, px) - (roll + turn);
    const m = a - 2 * SLICE * Math.floor(a / (2 * SLICE));
    const f = Math.abs(m - SLICE);
    const theta = PI / 2 + roll + (f - SLICE / 2); // the slice read is the ground's side of a turned picture too
    const rs = (r / Math.hypot(aspect / 2, 0.5)) * 0.5 * Math.min(1, aspect / sideways(Math.abs(s), Math.abs(c)));
    qx = rs * Math.cos(theta);
    qy = rs * Math.sin(theta);
    refl = m >= SLICE ? 1 : 0;
    dist = r * 0.4;
    line = Math.min(f, SLICE - f) * r;
  } else if (form === 'side') {
    const d = px * c + py * s;
    if (d <= 0) {
      qx = px - 2 * d * c;
      qy = py - 2 * d * s;
      refl = 1;
      dist = -d;
    }
    line = Math.abs(d);
  } else if (form === 'four') {
    const d1 = px * c + py * s;
    const d2 = -px * s + py * c - (h - 0.5);
    const m1 = Math.min(d1, 0);
    const m2 = Math.min(d2, 0);
    qx = px - 2 * m1 * c + 2 * m2 * s;
    qy = py - 2 * m1 * s - 2 * m2 * c;
    refl = d1 <= 0 || d2 <= 0 ? 1 : 0;
    dist = -m1 - m2;
    line = Math.min(Math.abs(d1), Math.abs(d2));
  } else {
    const d = -px * s + py * c - (h - 0.5);
    if (d <= 0) {
      qx = px + 2 * d * s;
      qy = py - 2 * d * c;
      refl = 1;
      dist = -d;
    }
    line = Math.abs(d);
  }
  into.x = qx / aspect + 0.5;
  into.y = qy + 0.5;
  into.dist = dist;
  into.refl = refl;
  into.read = form === 'kaleido' ? 1 : refl;
  into.line = line;
  return into;
}

/** The picture folded over one line, `nx`, `ny` the way across it and `off` how far from the middle it lies. */
function overLine(S, p, nx, ny, off = null) {
  const across = p.x.mul(nx).add(p.y.mul(ny));
  const d = off ? across.sub(off) : across;
  const m = S.min(d, 0);
  return {
    x: p.x.sub(m.mul(2).mul(nx)),
    y: p.y.sub(m.mul(2).mul(ny)),
    dist: m.negate(),
    refl: S.step(d, 0),
    line: S.abs(d),
  };
}

/** The forms in TSL, the same maths as `foldPoint`'s. `p` is `{ x, y }` (nodes: the point in aspect-corrected centred
 * coordinates); `parts` the hook's uniforms (`h`, `roll`, `aspect`, `turn`). Each form answers where the picture is
 * read (`x`, `y` in the same units as `p`), how far into a reflected part the point is, whether it is reflected and
 * its distance from the nearest fold line. */
export const FOLDS = {
  horizon: (S, p, parts) => overLine(S, p, S.sin(parts.roll).negate(), S.cos(parts.roll), parts.h.sub(0.5)),
  side: (S, p, parts) => overLine(S, p, S.cos(parts.roll), S.sin(parts.roll)),
  four(S, p, parts) {
    const { sin, cos, step, min, max, abs } = S;
    const sr = sin(parts.roll);
    const cr = cos(parts.roll);
    const d1 = p.x.mul(cr).add(p.y.mul(sr));
    const d2 = p.y.mul(cr).sub(p.x.mul(sr)).sub(parts.h.sub(0.5));
    const m1 = min(d1, 0);
    const m2 = min(d2, 0);
    return {
      x: p.x.sub(m1.mul(2).mul(cr)).add(m2.mul(2).mul(sr)),
      y: p.y.sub(m1.mul(2).mul(sr)).sub(m2.mul(2).mul(cr)),
      dist: m1.add(m2).negate(),
      refl: max(step(d1, 0), step(d2, 0)),
      line: min(abs(d1), abs(d2)),
    };
  },
  kaleido(S, p, parts) {
    const {
      sin, cos, atan, floor, abs, min, sqrt, step, float,
    } = S;
    const r = sqrt(p.x.mul(p.x).add(p.y.mul(p.y)).add(1e-12));
    const a = atan(p.y, p.x).sub(parts.roll.add(parts.turn));
    const m = a.sub(floor(a.div(2 * SLICE)).mul(2 * SLICE));
    const f = abs(m.sub(SLICE));
    const across = abs(sin(parts.roll));
    const side = S.max(across.mul(REACH_S).add(abs(cos(parts.roll)).mul(REACH_C)), step(REACH_S, across)); // `sideways`
    const theta = f.add(PI / 2 - SLICE / 2).add(parts.roll);
    const rs = r.div(sqrt(parts.aspect.mul(parts.aspect).mul(0.25).add(0.25))).mul(0.5).mul(min(float(1), parts.aspect.div(side)));
    return {
      x: rs.mul(cos(theta)),
      y: rs.mul(sin(theta)),
      dist: r.mul(0.4),
      refl: step(float(SLICE), m),
      read: float(1),
      line: min(f, float(SLICE).sub(f)).mul(r),
    };
  },
};

/** A fold's `read` (1 where the picture is read at the fold's point, else as drawn): its `refl` unless it says. */
const withRead = (f) => (f.read ? f : { ...f, read: f.refl });

export function foldIn(J) {
  if (!J || J.kind !== 'flip') return 1;
  return J.reverse ? 1 - sst(0.18, 0.38, J.k) : sst(0.6, 0.82, J.k);
}

export function createMirrorHook(S, parts) {
  const {
    vec2, vec3, vec4, float, mix, sin, exp, abs, clamp, dot, max, smoothstep, screenUV,
  } = S;
  const { time, tint, rich, aspect } = parts;
  const forms = parts.formA !== undefined;
  const play = parts.play ?? null;
  const there = parts.there ?? null;
  return (tex) => {
    const uv = screenUV;
    const p = { x: uv.x.sub(0.5).mul(aspect), y: uv.y.sub(0.5) };
    let fold;
    if (forms) {
      // each form's fold, the pair on show picked by index (a uniform: a new form never compiles) and morphed by `blend`
      const folds = FORMS.map((name) => withRead(FOLDS[name](S, p, parts)));
      const pick = (index, key) => folds.reduce(
        (sum, f, i) => sum.add(f[key].mul(float(1).sub(clamp(abs(index.sub(i)), 0, 1)))),
        float(0),
      );
      fold = {};
      for (const key of ['x', 'y', 'dist', 'refl', 'read', 'line']) {
        fold[key] = mix(pick(parts.formA, key), pick(parts.formB, key), parts.blend);
      }
    } else {
      fold = withRead(FOLDS.horizon(S, p, parts));
    }
    if (there) for (const key of ['read', 'refl']) fold[key] = fold[key].mul(there);
    const away = clamp(fold.dist.mul(2.2), 0, 1);
    const ruv = vec2(
      fold.x.div(aspect).add(0.5).add(sin(fold.dist.mul(-70).add(time.mul(1.6))).mul(0.0045).mul(away).mul(rich)),
      fold.y.add(0.5),
    );
    const above = fold.refl;
    const at = mix(uv, clamp(ruv, 0.001, 0.999), fold.read);
    const seen = tex.sample(at).rgb;
    const fade = float(1).sub(clamp(fold.dist.mul(1.1), 0, 1).mul(0.3));
    // the reflection's shades go into the tint at their own brightness, its lights keep the picture's colours
    const weights = vec3(0.2126, 0.7152, 0.0722);
    const light = dot(seen, weights);
    // (while the song's own loop runs the seam and the shades play it: `parts.play`, tsl/pattern-things.js)
    const cells = play ? play(p, fold).toVar() : null;
    const shade = play ? mix(vec3(tint), play.of[1], cells.z.mul(play.on)) : vec3(tint);
    const ink = shade.div(max(dot(shade, weights), 0.12)).mul(light);
    const shades = float(1).sub(smoothstep(0.08, 0.85, light)).mul(0.9);
    const lit = mix(seen, ink, above.mul(shades)).mul(mix(float(1), fade, above));
    const dim = seen.mul(mix(float(1), float(0.9), above));
    const colour = mix(dim, lit, rich);
    const line = exp(abs(fold.line).mul(mix(float(-140), float(-70), rich))).mul(mix(float(0.25), float(0.5), rich)).mul(there ?? 1);
    if (!play) return vec4(colour.add(vec3(tint).mul(line)), 1);
    const struck = exp(abs(fold.line).mul(mix(float(-110), float(-34), cells.x))).mul(cells.x.mul(cells.y.mul(0.8).add(1.15)).add(0.08)).mul(there ?? 1);
    return vec4(colour.add(mix(vec3(tint).mul(line), play.of[0].mul(struck), play.on)), 1);
  };
}
