/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's marks layer: the track's analysis as small pieces of the world (what and when:
// marks-plan.js). This module draws them: every light (the river's beat lights, the beacons'
// beads, the constellation's stars, the fireflies, the loudness ribbon) is a round sprite of
// world size in one instanced draw, every letter (the bar numeral, the genre's mist, the horizon's
// type) a quad of one instanced mesh that reads a signed-distance atlas made once, when the layer
// is first built: a letter's edge is a threshold of the distance, so the mist is the same
// glyph with a wider threshold and nothing is uploaded per frame but the two small instance
// tables.
//
// The layer sheds as a whole at the effects rung of the budget (the grit's step: `budget.grit`
// false), and the fireflies' count follows the particles' rung (`budget.q`). It takes the
// conductor's events and the feed's step through the frame (`frame.events`, `frame.director`,
// `frame.live`); with no `live` (a still) the pieces that read the music show nothing.
//
//   marksLayer(ctx)          the layer factory
//   frameLevel(frame)   the Motion level of a frame (the VJ's and the rig's, the lower)
//   heardIn(input, frame)   puts into `input` what a layer's plan reads of a frame: the time, the camera, the events, the director, the feed, the budget's rung, calm
//   groundOf(ctx)       what a layer's plan reads of the ground, over the land's mirror when there is one: `{ world, read }`, `world` `{ riverX(z), half(z),
//                       ground(x, z), lift(x, z, h) }`; `read()` once a frame takes the mirror, or keeps the last, `read(true)` at a build only the one of now
//   sdfOf(alpha, w, h, spread)   the signed-distance bytes of an alpha image (0.5 = the edge)
//   sdfOfScaled(alpha, w, h, scale, spread)   the same from an image `scale` times larger each way (a w by h result)

import { createMarkPlan, ATLAS, CHARS, MARKS } from './marks-plan.js';

export function heardIn(input, frame) {
  input.t = frame.t;
  input.dt = frame.dt ?? 0;
  input.cam = frame.cam;
  input.events = frame.events ?? null;
  input.director = frame.director ?? null;
  input.live = frame.live ?? null;
  input.q = frame.budget?.q ?? 1;
  input.calm = (frame.u?.calm ?? 0) > 0.5;
}

export function groundOf(ctx) {
  let terrain = null;
  const world = {
    riverX: (z) => (terrain ? (terrain.flightX ?? terrain.riverX)(z) : 0), // the flight line
    half: (z) => (terrain ? terrain.riverS(z) + terrain.params.ter[3] * 1.05 : 6),
    ground: (x, z) => (terrain ? Math.max(0, terrain.height(x, z, 5)) : 0),
    lift: (x, z, h) => ctx.melt?.lift(x, z, h) ?? h, // a molten ground, what stands on it rides
  };
  return { world, read: (anew = false) => { terrain = ctx.land?.mirror ?? (anew ? null : terrain); } };
}

/** The Motion level a frame asks of the marks: the lower of the VJ's and the rig's. */
export const frameLevel = (frame) => Math.min(frame.vj?.level ?? 1, frame.u?.light ?? 1);

/**
 * The signed distance of an alpha image (`alpha`: one byte per pixel, `w` by `h`), as bytes: 128
 * at the edge, up to 255 `spread` pixels inside and down to 0 `spread` pixels outside. Brute force
 * over the window: it is made once.
 */
export function sdfOf(alpha, w, h, spread = 6) {
  const out = new Uint8Array(w * h);
  // a summed-area table of the inside pixels: a window that is all inside or all outside has no
  // edge in reach, and its pixel is the far end of the range with no search
  const sat = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      sat[(y + 1) * (w + 1) + x + 1] = (alpha[y * w + x] > 127 ? 1 : 0) + sat[y * (w + 1) + x + 1]
        + sat[(y + 1) * (w + 1) + x] - sat[y * (w + 1) + x];
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = alpha[y * w + x] > 127;
      const x0 = Math.max(0, x - spread);
      const x1 = Math.min(w, x + spread + 1);
      const y0 = Math.max(0, y - spread);
      const y1 = Math.min(h, y + spread + 1);
      const count = sat[y1 * (w + 1) + x1] - sat[y0 * (w + 1) + x1] - sat[y1 * (w + 1) + x0]
        + sat[y0 * (w + 1) + x0];
      if (count === (inside ? (x1 - x0) * (y1 - y0) : 0)) {
        out[y * w + x] = inside ? 255 : 0;
        continue;
      }
      let best = spread;
      for (let dy = -spread; dy <= spread; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -spread; dx <= spread; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          if ((alpha[yy * w + xx] > 127) === inside) continue;
          const d = Math.hypot(dx, dy);
          if (d < best) best = d;
        }
      }
      const signed = inside ? best : -best;
      out[y * w + x] = Math.round(128 + (signed / spread) * 127);
    }
  }
  return out;
}

/** Squared distance of every pixel of a `w` by `h` grid to the nearest pixel where `seed` is 1 (an exact
 * Euclidean transform, two passes of a lower envelope of parabolas); `INF` where no pixel is seeded. */
const INF = 1e12;
function edt2(seed, w, h) {
  const out = new Float64Array(w * h);
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const pass = (len, get, put) => {
    for (let i = 0; i < len; i++) f[i] = get(i);
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      put(q, (q - v[k]) * (q - v[k]) + f[v[k]]);
    }
  };
  for (let i = 0; i < w * h; i++) out[i] = seed[i] ? 0 : INF;
  for (let x = 0; x < w; x++) pass(h, (y) => out[y * w + x], (y, d) => { out[y * w + x] = d; });
  for (let y = 0; y < h; y++) pass(w, (x) => out[y * w + x], (x, d) => { out[y * w + x] = d; });
  return out;
}

/**
 * The signed distance of an alpha image `scale` times larger each way than the result (`alpha`: `w * scale` by
 * `h * scale` bytes), as the bytes of a `w` by `h` image: the same range as `sdfOf` (128 at the edge, `spread`
 * result pixels to the ends), the distance measured in the large raster and read at each result pixel's centre,
 * so the raster's steps are 1/`scale` of a result pixel.
 */
export function sdfOfScaled(alpha, w, h, scale, spread = 6) {
  const W = w * scale;
  const H = h * scale;
  const inside = new Uint8Array(W * H);
  const outside = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const on = alpha[i] > 127;
    inside[i] = on ? 1 : 0;
    outside[i] = on ? 0 : 1;
  }
  const toOut = edt2(inside, W, H); // outside pixels: the distance to the nearest inside pixel
  const toIn = edt2(outside, W, H);
  const signedAt = (i) => (inside[i] ? Math.sqrt(toIn[i]) - 0.5 : -(Math.sqrt(toOut[i]) - 0.5)) / scale;
  const out = new Uint8Array(w * h);
  const a = scale >> 1;
  const b = a - 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i0 = (y * scale + b) * W + x * scale + b;
      const d = (signedAt(i0) + signedAt(i0 + 1) + signedAt(i0 + W) + signedAt(i0 + W + 1)) / 4;
      out[y * w + x] = Math.max(0, Math.min(255, Math.round(128 + (Math.max(-spread, Math.min(spread, d)) / spread) * 127)));
    }
  }
  return out;
}

/** The weight of the atlas's face (the frame's page font, Regular). */
const FONT_WEIGHT = 400;

/** How many times larger each way the glyphs are drawn than the atlas's cell, for the distance to be taken from. */
const RASTER = 4;

/** The atlas's pixels (RGBA bytes, the distance in every channel, rows from the bottom as a
 * texture wants them) from `doc`'s canvas, one glyph a cell. */
function atlasPixels(doc) {
  const { cols, rows, cell } = ATLAS;
  const w = cols * cell;
  const h = rows * cell;
  const canvas = doc.createElement('canvas');
  canvas.width = w * RASTER;
  canvas.height = h * RASTER;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  g.font = `${FONT_WEIGHT} ${Math.round(cell * RASTER * 0.62)}px "IBM Plex Mono", ui-monospace, monospace`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  [...CHARS].forEach((ch, i) => {
    g.fillText(ch, ((i % cols) * cell + cell / 2) * RASTER, (Math.floor(i / cols) * cell + cell / 2 + 2) * RASTER);
  });
  const rgba = g.getImageData(0, 0, w * RASTER, h * RASTER).data;
  const alpha = new Uint8Array(w * h * RASTER * RASTER);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
  // each cell on its own (a glyph's distance never reads the next cell's)
  const out = new Uint8Array(w * h * 4);
  const big = cell * RASTER;
  const one = new Uint8Array(big * big);
  for (let c = 0; c < cols * rows; c++) {
    const x0 = (c % cols) * cell;
    const y0 = Math.floor(c / cols) * cell;
    for (let y = 0; y < big; y++) {
      const row = (y0 * RASTER + y) * w * RASTER + x0 * RASTER;
      for (let x = 0; x < big; x++) one[y * big + x] = alpha[row + x];
    }
    const sdf = sdfOfScaled(one, cell, cell, RASTER, 6);
    for (let y = 0; y < cell; y++) {
      for (let x = 0; x < cell; x++) {
        const v = sdf[y * cell + x];
        const o = ((h - 1 - (y0 + y)) * w + x0 + x) * 4;
        out[o] = v;
        out[o + 1] = v;
        out[o + 2] = v;
        out[o + 3] = 255;
      }
    }
  }
  return out;
}

/** The factory of the layer. */
export const marksLayer = (ctx) => {
  const { T, S, lib, sprites, u } = ctx;
  const plan = createMarkPlan();
  const { lights, glyphs } = plan.out;
  // the sky layer's shading (built before this layer; the sky module is not imported here, a cycle through the worlds)
  const sh = ctx.shading ?? null;
  const object = new T.Group();
  const {
    float, vec2, vec3, vec4, mix, clamp, smoothstep, select, varying, positionGeometry, uv,
    instanceIndex,
  } = S;

  /** The palette's colour of a hue value: 0 to 1 from the first colour to the second, 1 to 2
   * toward white. */
  const tint = (hue) => {
    const base = mix(u.colA, u.colB, S.min(hue, 1));
    return mix(base, vec3(1, 1, 1), clamp(hue.sub(1), 0, 1).mul(0.8));
  };

  // the lights
  const lightPos = lib.cpuBuffer(MARKS.lights, 'vec4');
  const lightSize = lib.cpuBuffer(MARKS.lights, 'float');
  const lightLit = lib.cpuBuffer(MARKS.lights, 'float');
  // the fragment reads its light's hue and level through varyings (a storage buffer is read at an
  // instance's index in the vertex stage only)
  const hue = varying(lightPos.element(instanceIndex).w, 'mkHue');
  const lit = varying(lightLit.element(instanceIndex), 'mkLit');
  const dots = sprites.make({
    count: 0,
    position: lightPos,
    size: lightSize,
    mode: 'world',
    colour: lib.finish(tint(hue).mul(lit.mul(1.4).add(0.5)), u),
    opacity: lit,
    round: true,
  });
  dots.count = 0;
  object.add(dots);

  // the letters
  const g0 = lib.cpuBuffer(MARKS.glyphs, 'vec4');
  const g1 = lib.cpuBuffer(MARKS.glyphs, 'vec4');
  const g2 = lib.cpuBuffer(MARKS.glyphs, 'vec4');
  const atlasSize = [ATLAS.cols * ATLAS.cell, ATLAS.rows * ATLAS.cell];
  const atlas = new T.DataTexture(
    new Uint8Array(atlasSize[0] * atlasSize[1] * 4), atlasSize[0], atlasSize[1], T.RGBAFormat,
    T.UnsignedByteType,
  );
  atlas.minFilter = T.LinearFilter;
  atlas.magFilter = T.LinearFilter;
  atlas.generateMipmaps = false;
  atlas.needsUpdate = true;
  ctx.atlas = atlas; // the objects layer's tower text reads it
  let atlasMade = false;
  let disposed = false;
  const material = new T.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.side = T.DoubleSide;
  material.blending = T.AdditiveBlending;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -4;
  material.polygonOffsetUnits = -4;
  {
    const i = instanceIndex;
    const a = g0.element(i);
    const b = g1.element(i);
    // mode 0 lies on the ground (the text's up is away from the camera), mode 1 stands upright
    const up = select(b.z.lessThan(0.5), vec3(0, 0, -1), vec3(0, 1, 0));
    material.positionNode = a.xyz
      .add(vec3(1, 0, 0).mul(positionGeometry.x.mul(a.w)))
      .add(up.mul(positionGeometry.y.mul(a.w)));
    const cell = varying(b, 'mkCell');
    const look = varying(g2.element(i), 'mkLook');
    const at = vec2(
      cell.x.add(uv().x.mul(1 / ATLAS.cols)), cell.y.add(uv().y.mul(1 / ATLAS.rows)),
    );
    const d = S.texture(atlas, at).r;
    const soft = cell.w;
    const cover = smoothstep(
      float(0.5).sub(soft.mul(0.45)).sub(0.04), float(0.5).add(0.04).add(soft.mul(0.1)), d,
    );
    // `look.z` 1 (the track's title) blends the letters into the world: lit by the sky's light and drawn through its fog
    const base = tint(look.x).mul(cover).mul(look.y).mul(1.6);
    const V = S.positionWorld.sub(S.cameraPosition);
    const dist = S.max(S.length(V), float(1));
    let shown = base;
    if (sh) {
      const sun = S.max(sh.env.sunDir.y, 0).mul(0.6).add(0.35).add(sh.env.sunI.mul(0.3));
      const lightF = mix(float(0.6), float(1.1), clamp(sun, 0, 1));
      shown = mix(base, sh.fog(base.mul(lightF), V, dist, S.positionWorld.y), look.z);
    }
    material.colorNode = vec4(lib.finish(shown, u), 1);
  }
  const quads = new T.Mesh(new T.PlaneGeometry(1, 1), material);
  quads.frustumCulled = false;
  quads.count = 0;
  object.add(quads);
  (ctx.standing ??= []).push({ mesh: dots }, { mesh: quads, at: () => g0.element(instanceIndex).xyz });

  const { world, read } = groundOf(ctx);
  const input = {
    t: 0, dt: 0, cam: null, events: null, director: null, live: null, track: null, world, q: 1,
    calm: false, level: 1, towerTitle: false,
  };
  const shown = { lights: 0, glyphs: 0, shed: false };

  /** Make the atlas, once, when the layer is first built (the load's own cost, never a hitch in
   * the flight): once the page's mono face is in, so the letters are its own. Until then, and
   * where there is no document, the atlas is empty and the letters show nothing. */
  const ensureAtlas = () => {
    if (atlasMade) return;
    atlasMade = true;
    const doc = ctx.gpu?.canvas?.ownerDocument ?? globalThis.document;
    if (!doc?.createElement) return;
    const make = () => {
      if (disposed) return;
      atlas.image.data.set(atlasPixels(doc));
      atlas.needsUpdate = true;
    };
    // at once when the face is already in (the usual case: the frame's page font), else when it
    // lands; the scene's first frame compiles for a while, so a cold load is made before it draws
    const face = `${FONT_WEIGHT} 30px "IBM Plex Mono"`;
    if (doc.fonts?.check?.(face)) make();
    else {
      const loading = doc.fonts?.load?.(face);
      if (loading?.then) loading.then(make, make);
      else make();
    }
  };

  return {
    name: 'marks',
    group: 'effects',
    object,
    probe: () => ({ plan, shown }),
    build(seed) {
      plan.reset(seed);
      ensureAtlas();
      read(true);
      dots.count = 0;
      quads.count = 0;
    },
    update(frame) {
      const shed = frame.budget?.grit === false;
      object.visible = !shed;
      if (shed) {
        if (!shown.shed) plan.reset(plan.state.seed);
        shown.lights = 0;
        shown.glyphs = 0;
        shown.shed = true;
        dots.count = 0;
        quads.count = 0;
        return;
      }
      read();
      heardIn(input, frame);
      input.track = frame.track ?? null;
      input.level = frameLevel(frame);
      input.towerTitle = ctx.towerTitle === true; // the film tower shows the title
      plan.step(input);
      if (lights.n > 0 || shown.lights > 0) {
        lib.upload(lightPos, lights.pos);
        lib.upload(lightSize, lights.size);
        lib.upload(lightLit, lights.lit);
      }
      if (glyphs.n > 0 || shown.glyphs > 0) {
        lib.upload(g0, glyphs.g0);
        lib.upload(g1, glyphs.g1);
        lib.upload(g2, glyphs.g2);
      }
      dots.count = lights.n;
      quads.count = glyphs.n;
      shown.lights = lights.n;
      shown.glyphs = glyphs.n;
      shown.shed = false;
    },
    dispose() {
      disposed = true;
      dots.material.dispose();
      quads.geometry.dispose();
      material.dispose();
      atlas.dispose();
    },
  };
};
