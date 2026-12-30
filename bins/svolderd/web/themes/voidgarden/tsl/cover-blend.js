/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover as a small image in one uniform array, and the cover's reflection in the ground and the tunnel walls (the
// cover lens effect `reflect`): a mirror image of the cover, laid over the far ground where a surface is seen at a grazing
// angle, mixed into the surface's colour by a fresnel weight and roughened by noise. The mix is a plain uniform, 0 when the
// effect is not shown, behind a branch that is skipped then.
//
// The cover is not a texture of the surface's material: every ring of the land and every wall wears the reflection, so it would
// take one of the 16 textures a shader stage is sure of from all of them (the land reads three, the walls up to three more:
// node/voidgarden-textures.mjs counts them). It is IMG_W x IMG_H colours in linear light, one `uniformArray` of vec4 (a uniform buffer of 8 KB), read with a few taps.
//
//   reflectOf(ctx)                          `{ amt, rough, ph, off, img, group }`: the uniforms every surface shares (made once per
//                                           context); `img` the array node (`img.array` its Vector4s, row by row from the top),
//                                           `group` the uniform group `writeImage` bumps so the array is uploaded on a change only
//   imageOfCover(image)                     the image's numbers (a flat array of linear r, g, b, IMG_W x IMG_H of them) for a
//                                           drawable (a canvas or bitmap), or null where there is no canvas to read it with
//   writeImage(R, numbers)                  puts them into the uniforms (a grey image for null)
//   readImage(S, R, x, y)                   the colour (vec3 node) at the cell column `x`, row `y` (float nodes, whole cells)
//   readImageAt(S, R, u, v)                 the colour at the picture's `u` and `v` (0 to 1, y down), the four cells round it blended
//   reflectRgb(ctx, rgb, p, n, rd)          `rgb` (a vec3 node) with the cover mirrored into it: `p` the surface's world
//                                           position, `n` its normal (either side), `rd` the unit direction from the camera
//   coverFixture(doc)                       a canvas with a picture drawn by code (sky, sun, hills, a few shapes), the cover a
//                                           review card's still shows
//   REFLECT_MAX                             the most of the surface's colour the reflection takes, at grazing angles
//   REFLECT_ELEVATION, REFLECT_AZIMUTH      the picture's reach in the reflected ray, radians: the full height, the full width

export const REFLECT_MAX = 0.5;
export const REFLECT_ELEVATION = 0.4;
export const REFLECT_AZIMUTH = 1.2;
export const IMG_W = 32;
export const IMG_H = 16;

/** The reflection's uniforms, made on the first call and kept on the context. */
export function reflectOf(ctx) {
  if (ctx.coverReflect) return ctx.coverReflect;
  const { T, S } = ctx;
  ctx.coverReflect = {
    amt: S.uniform(0),
    rough: S.uniform(0.3),
    ph: S.uniform(0),
    off: S.uniform(0),
    img: S.uniformArray(Array.from({ length: IMG_W * IMG_H }, () => new T.Vector4(0.2, 0.2, 0.2, 0)), 'vec4'),
    // the image's own group: a bind group of the object's name (no bind group or uniform buffer more) that is not updated per object
    group: S.uniformGroup('object', 1, null),
  };
  // the array's buffer is uploaded when a material is made and when `writeImage` changes it, not on every draw
  ctx.coverReflect.img.updateType = 'none';
  ctx.coverReflect.img.setGroup(ctx.coverReflect.group);
  return ctx.coverReflect;
}

/** The cover's colours in linear light: the image drawn down in halves (a box filter) to the array's size. */
export function imageOfCover(image, doc = globalThis.document) {
  if (!doc || !image) return null;
  const make = (w, h) => {
    const c = doc.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  let src = image;
  let w = Math.max(1, image.width || image.videoWidth || 1);
  let h = Math.max(1, image.height || image.videoHeight || 1);
  while (w > IMG_W * 2 || h > IMG_H * 2) {
    const nw = Math.max(IMG_W, Math.ceil(w / 2));
    const nh = Math.max(IMG_H, Math.ceil(h / 2));
    const c = make(nw, nh);
    c.getContext('2d').drawImage(src, 0, 0, nw, nh);
    src = c;
    w = nw;
    h = nh;
  }
  const last = make(IMG_W, IMG_H);
  const x = last.getContext('2d');
  x.drawImage(src, 0, 0, IMG_W, IMG_H);
  const px = x.getImageData(0, 0, IMG_W, IMG_H).data;
  const out = [];
  for (let i = 0; i < IMG_W * IMG_H; i++) {
    for (let k = 0; k < 3; k++) out.push((px[i * 4 + k] / 255) ** 2.2);
  }
  return out;
}

/** Put the image's numbers into the uniforms; grey for none. */
export function writeImage(R, numbers) {
  const cells = R.img.array;
  for (let i = 0; i < cells.length; i++) {
    if (numbers) cells[i].set(numbers[3 * i], numbers[3 * i + 1], numbers[3 * i + 2], 0);
    else cells[i].set(0.2, 0.2, 0.2, 0);
  }
  if (R.img.value) R.img.updateBuffer();
  R.group.needsUpdate = true;
}

/** The colour of the cell at column `x`, row `y` (float nodes holding whole numbers in range). */
export function readImage(S, R, x, y) {
  return R.img.element(S.int(y.mul(IMG_W).add(x))).xyz;
}

/** The picture at `u`, `v` (0 to 1, the picture's top at 0): the four cells round the point blended. */
export function readImageAt(S, R, u, v) {
  const { float, floor, fract, mix, clamp } = S;
  const gx = clamp(u, 0, 1).mul(IMG_W - 1);
  const gy = clamp(v, 0, 1).mul(IMG_H - 1);
  const x0 = floor(gx);
  const y0 = floor(gy);
  const fx = fract(gx);
  const fy = fract(gy);
  const x1 = S.min(x0.add(1), float(IMG_W - 1));
  const y1 = S.min(y0.add(1), float(IMG_H - 1));
  const top = mix(readImage(S, R, x0, y0), readImage(S, R, x1, y0), fx);
  const bottom = mix(readImage(S, R, x0, y1), readImage(S, R, x1, y1), fx);
  return mix(top, bottom, fy);
}

export function reflectRgb(ctx, rgb, p, n, rd) {
  const { S } = ctx;
  const {
    Fn, If, float, vec2, vec3, mix, normalize, dot, abs, pow, sin, atan, clamp, select, reflect, min, mod, floor, fract,
  } = S;
  const R = reflectOf(ctx);
  return Fn(() => {
    const out = rgb.toVar();
    If(R.amt.greaterThan(0.002), () => {
      const facing = dot(n, rd);
      // the normal on the camera's side
      const nn = n.mul(select(facing.greaterThan(0), float(-1), float(1)));
      const grazing = float(1).sub(clamp(abs(facing), 0, 1));
      const fres = pow(grazing, 3);
      const r = reflect(rd, nn);
      // the mirror's roughness: a slow wave in the direction with the position and the clock, and a fine ripple
      const slow = vec3(
        sin(p.x.mul(0.9).add(p.z.mul(1.3)).add(R.ph)),
        float(0),
        sin(p.x.mul(2.1).add(p.z.mul(1.7)).add(R.ph.mul(0.7))),
      ).mul(R.rough.mul(0.22));
      const fine = vec3(
        sin(p.x.mul(7.3).add(p.z.mul(5.1)).sub(R.ph.mul(2.3))),
        float(0),
        sin(p.z.mul(8.9).sub(p.x.mul(6.1)).add(R.ph.mul(1.9))),
      ).mul(R.rough.mul(0.05));
      // mirrored at the horizon: a ray that goes down reads the picture as one that goes up
      const dir = normalize(vec3(r.x, abs(r.y), r.z).add(slow).add(fine));
      // the picture fills the band the fresnel shows (the elevation 0 to REFLECT_ELEVATION, the horizon at its foot)
      const rise = clamp(dir.y.div(Math.sin(REFLECT_ELEVATION)), 0, 1);
      const row = float(1).sub(rise).mul(IMG_H - 1);
      const azimuth = atan(dir.x, dir.z).div(REFLECT_AZIMUTH).add(0.5).add(R.off);
      // the picture mirrored past its edge
      const col = float(1).sub(abs(float(1).sub(mod(azimuth, 2)))).mul(IMG_W - 1);
      const x0 = floor(col);
      const fx = fract(col);
      const x1 = min(x0.add(1), float(IMG_W - 1));
      const y0 = floor(row);
      // a short vertical smear toward the horizon, the streak a wet ground draws: this row and the two below it
      const strip = (dy, w) => {
        const y = min(y0.add(dy), float(IMG_H - 1));
        return mix(readImage(S, R, x0, y), readImage(S, R, x1, y), fx).mul(w);
      };
      const seen = strip(0, 0.5).add(strip(1, 0.3)).add(strip(2, 0.2));
      out.assign(mix(rgb, seen, R.amt.mul(REFLECT_MAX).mul(fres)));
    });
    return out;
  })();
}

/** A picture drawn by code, `w` x `h`: a sky from dusk to day, a sun, two ranges of hills, a lake with the sun's path, a
 * few bright shapes. Soft gradients and edges to read a mirror by; no part of it is anybody's picture. */
export function coverFixture(doc = globalThis.document, w = 256, h = 256) {
  const c = doc.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, h * 0.62);
  sky.addColorStop(0, '#1d2a6b');
  sky.addColorStop(0.55, '#c0568a');
  sky.addColorStop(1, '#ffc27a');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  const sun = g.createRadialGradient(w * 0.68, h * 0.5, 0, w * 0.68, h * 0.5, h * 0.2);
  sun.addColorStop(0, '#fff6d8');
  sun.addColorStop(0.35, '#ffd27a');
  sun.addColorStop(1, 'rgba(255,170,90,0)');
  g.fillStyle = sun;
  g.fillRect(0, 0, w, h);
  const hills = (base, amp, colour, phase) => {
    g.fillStyle = colour;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 4) {
      g.lineTo(x, base + amp * Math.sin(x * 0.024 + phase) + amp * 0.5 * Math.sin(x * 0.07 + phase * 2));
    }
    g.lineTo(w, h);
    g.closePath();
    g.fill();
  };
  hills(h * 0.58, h * 0.05, '#5b3a73', 0.5);
  hills(h * 0.66, h * 0.04, '#2a2150', 2.1);
  const lake = g.createLinearGradient(0, h * 0.72, 0, h);
  lake.addColorStop(0, '#f09a64');
  lake.addColorStop(1, '#14193c');
  g.fillStyle = lake;
  g.fillRect(0, h * 0.72, w, h * 0.28);
  g.fillStyle = 'rgba(255,230,170,0.5)';
  g.fillRect(w * 0.6, h * 0.72, w * 0.16, h * 0.28);
  const blob = (x, y, rad, colour) => {
    g.fillStyle = colour;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  };
  blob(w * 0.2, h * 0.3, h * 0.07, '#6fe3d0');
  blob(w * 0.3, h * 0.2, h * 0.04, '#ff6b9d');
  g.fillStyle = '#35d0ba';
  g.fillRect(w * 0.08, h * 0.45, w * 0.1, h * 0.03);
  return c;
}
