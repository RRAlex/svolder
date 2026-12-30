/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The city's towers in TSL: the six forms' geometry, the facade's material (a grid of windows filtered over the
// pixel's footprint, so a far tower is a soft glow and never a shimmer), its reflection in the water, and the soft
// light at a tower's foot. Every colour is the palette's.
//
//   formGeometry(T, name)      a unit tower (1 wide and deep, 1 high; the needle's mast above) with `aQ` (share
//                              across the face, height, face; the roof's height is -1) and `aE` (the face's edge
//                              in the unit footprint)
//   createCityUniforms(ctx)    the music's numbers
//   createCityMaterials(ctx, uni, kind, mirrored, fold)
//                              -> `{ tower, reflection, apron, glow }` (`reflection` null unless `mirrored`, `apron`
//                              (the light and shade on the ground round a foot) null over cloud and with `fold`, `glow` null
//                              unless over cloud); `fold` (tsl/fold.js) bends the towers with the land: their windows go
//                              out before a drop, a wide tower's are larger and its roof carries more, being seen from above
//   apronGeometry(T)           the rings round a foot
//
// Instance attributes: `aDim` (width, height, depth, seed), `aInfo` (the ground's or the cloud's level, style, the
// tower's axis x and z). A tower in the camera's path sinks below the eye (layers/city-plan.js `sinkOf`, per vertex here).

import { behind } from './sky.js';
import { APRON, BURIED, MAST, SINK, SKY_DEEP } from '../layers/city-plan.js';
import { MIRROR_TURN } from '../layers/fold-plan.js';
import { geometryOf } from '../shapes.js';

const S2 = Math.SQRT1_2;

function prism(out, n, y0, y1, r0, r1, a0 = Math.PI / 4, a1 = a0, segs = 1, cx = 0) {
  const at = (i, y, r, a) => {
    const t = a + (i / n) * Math.PI * 2;
    return [cx + Math.cos(t) * r, y, Math.sin(t) * r];
  };
  const tri = (pts, uvs, face, edge) => {
    const [p, q, s] = pts;
    const e = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const f = [s[0] - p[0], s[1] - p[1], s[2] - p[2]];
    const nx = e[1] * f[2] - e[2] * f[1];
    const ny = e[2] * f[0] - e[0] * f[2];
    const nz = e[0] * f[1] - e[1] * f[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    pts.forEach((v, k) => {
      out.pos.push(...v);
      out.nor.push(nx / l, ny / l, nz / l);
      out.q.push(uvs[k][0], uvs[k][1], face);
      out.e.push(edge[0], edge[1]);
    });
  };
  // one width a face for the whole height: the columns of windows run on through every segment
  const mid = segs > 1 ? (r0 + r1) / 2 : r0;
  const edges = Array.from({ length: n }, (_, i) => {
    const A = at(i, y0, mid, a0);
    const B = at(i + 1, y0, mid, a0);
    return [Math.abs(B[0] - A[0]), Math.abs(B[2] - A[2])];
  });
  for (let s = 0; s < segs; s++) {
    const k0 = s / segs;
    const k1 = (s + 1) / segs;
    const ya = y0 + (y1 - y0) * k0;
    const yb = y0 + (y1 - y0) * k1;
    const ra = r0 + (r1 - r0) * k0;
    const rb = r0 + (r1 - r0) * k1;
    const aa = a0 + (a1 - a0) * k0;
    const ab = a0 + (a1 - a0) * k1;
    for (let i = 0; i < n; i++) {
      const A = at(i, ya, ra, aa);
      const B = at(i + 1, ya, ra, aa);
      const C = at(i + 1, yb, rb, ab);
      const D = at(i, yb, rb, ab);
      const edge = edges[i];
      tri([A, C, B], [[0, ya], [1, yb], [1, ya]], i, edge);
      tri([A, D, C], [[0, ya], [0, yb], [1, yb]], i, edge);
    }
  }
  // the roof's `aQ.x` is 0 in the middle and 1 at the rim
  for (let i = 0; i < n; i++) {
    tri([[cx, y1, 0], at(i + 1, y1, r1, a1), at(i, y1, r1, a1)], [[0, -1], [1, -1], [1, -1]], i, [1, 0]);
  }
}

const SHAPES = {
  slab: (o) => prism(o, 4, 0, 1, S2, S2 * 0.94),
  stepped: (o) => {
    prism(o, 4, 0, 0.52, S2, S2);
    prism(o, 4, 0.52, 0.8, 0.55, 0.55);
    prism(o, 4, 0.8, 1, 0.36, 0.34);
  },
  twisted: (o) => prism(o, 4, 0, 1, S2, 0.52, Math.PI / 4, Math.PI / 4 + 1.6, 14),
  needle: (o) => {
    prism(o, 8, 0, 0.82, 0.58, 0.24, 0, 0, 1);
    prism(o, 8, 0.82, 0.86, 0.38, 0.38);
    prism(o, 4, 0.86, 1.3, 0.06, 0.008);
  },
  gate: (o) => {
    prism(o, 4, 0, 0.86, 0.24, 0.22, Math.PI / 4, Math.PI / 4, 1, -0.3);
    prism(o, 4, 0, 1, 0.24, 0.22, Math.PI / 4, Math.PI / 4, 1, 0.3);
    prism(o, 4, 0.66, 0.74, 0.5, 0.5);
  },
  drum: (o) => {
    prism(o, 18, 0, 0.9, 0.52, 0.5);
    prism(o, 18, 0.9, 0.93, 0.56, 0.56);
    prism(o, 18, 0.93, 1, 0.4, 0.28);
  },
};

export function formGeometry(T, name) {
  const out = { pos: [], nor: [], q: [], e: [] };
  SHAPES[name](out);
  return geometryOf(T, { position: out.pos, normal: out.nor, aQ: [out.q, 3], aE: [out.e, 2] });
}

/** The flat rings round a tower's feet (layers/city-plan.js `APRON`): `position` is the footprint's point (x, z) and the
 * ring (y); the vertex's height is the ground's there. */
export function apronGeometry(T) {
  const { pads, round } = APRON;
  const pos = [];
  const index = [];
  pads.forEach((_, r) => round.forEach(([u, v]) => pos.push(u, r, v)));
  const n = round.length;
  for (let r = 0; r + 1 < pads.length; r++) {
    for (let i = 0; i < n; i++) {
      const [a, b] = [r * n + i, r * n + ((i + 1) % n)];
      index.push(a, b + n, a + n, a, b, b + n);
    }
  }
  return geometryOf(T, { position: pos }, index);
}

export function createCityUniforms(ctx) {
  const { T, S } = ctx;
  return {
    // age, mode, strength, side
    wave0: S.uniform(new T.Vector4(99, 0, 0, 1)),
    wave1: S.uniform(new T.Vector4(99, 0, 0, 1)),
    hat: S.uniform(0),
    flip: S.uniform(0),
    drop: S.uniform(0),
    bass: S.uniform(0),
    camX: S.uniform(0),
    camZ: S.uniform(0),
    traced: S.uniform(0), // 1: a lens traces the picture's edges
  };
}

export function createCityMaterials(ctx, uni, kind, mirrored, fold = null) {
  const { T, S, u, lib } = ctx;
  const {
    float, vec2, vec3, vec4, floor, fract, step, smoothstep, abs, max, min, mix, sin, exp, clamp, length, dot, pow,
    normalize, attribute, positionWorld, positionLocal, positionGeometry, vertexIndex, normalGeometry, cameraPosition, cameraViewMatrix, cameraNear,
    cameraFar, viewZToPerspectiveDepth, fwidth, select, Fn, varying,
  } = S;
  const sh = ctx.shading;
  const { env } = sh;
  const sky = kind === 'sky';
  const hash = (a, b) => fract(sin(a.mul(12.9898).add(b.mul(78.233))).mul(43758.5453));
  /** The share of the interval of width `f` about `x` that lies in the pulses (a, b) of each whole unit. */
  const pulse = (x, a, b, f) => {
    const sum = (t) => floor(t).mul(b - a).add(clamp(fract(t).sub(a), 0, b - a));
    return clamp(sum(x.add(f.mul(0.5))).sub(sum(x.sub(f.mul(0.5)))).div(f), 0, 1);
  };

  /** A wave's light at a point: `R` its distance from the eye's column, `up` its height over the base. */
  const waveAt = (w, R, up, sx) => {
    const age = w.x;
    const out = R.sub(age.mul(110).add(8)).div(9);
    const rise = up.sub(age.mul(34)).div(2.2);
    const side = positionWorld.x.sub(uni.camX).mul(w.w).add(70).sub(age.mul(190)).div(9);
    const d = select(w.y.lessThan(0.5), out, select(w.y.lessThan(1.5), rise, side));
    return exp(d.mul(d).negate()).mul(w.z).mul(exp(age.mul(-1.3)));
  };

  /** The share of its height a tower keeps (`sinkOf`'s sum): read in the vertex stage. */
  const sinkNode = () => {
    const dim = attribute('aDim', 'vec4');
    const info = attribute('aInfo', 'vec4');
    const base = info.x.sub(sky ? 0 : BURIED);
    const low = clamp(cameraPosition.y.sub(SINK.under).sub(base).div(max(dim.y.mul(MAST), 1e-3)), 0, 1);
    const inner = length(dim.xz).mul(0.5).add(SINK.gap);
    const on = cameraPosition.z.sub(info.w);
    const across = abs(info.z.sub(cameraPosition.x)).sub(inner).div(SINK.side);
    const along = abs(on).sub(inner).div(select(on.greaterThan(0), float(SINK.ahead), float(SINK.side)));
    const k = smoothstep(0, 1, max(across, along));
    return mix(low, float(1), k);
  };
  /** The vertex after the sinking: `side` is -1 for the reflection, which is the tower upside down. */
  const sunk = (side) => {
    const base = attribute('aInfo', 'vec4').x.sub(sky ? 0 : BURIED);
    const y = base.add(positionLocal.y.mul(side).sub(base).mul(sinkNode())).mul(side);
    return vec3(positionLocal.x, y, positionLocal.z);
  };

  const facade = (mirror) => Fn(() => {
    const q = attribute('aQ', 'vec3');
    const dim = attribute('aDim', 'vec4');
    const info = attribute('aInfo', 'vec4');
    const edge = attribute('aE', 'vec2');
    // interpolation gives these back a rounding error off, which a hash would turn into a new number per pixel
    const seed = floor(dim.w.mul(4096).add(0.5)).div(4096).toVar();
    const face = floor(q.z.add(0.5)).toVar();
    const kept = varying(sinkNode());
    const style = info.y;
    const p = mirror ? vec3(positionWorld.x, positionWorld.y.negate(), positionWorld.z) : positionWorld;
    const eye = cameraPosition;
    const V = p.sub(eye);
    const dist = length(V);
    const vd = V.div(dist);
    const up = p.y.sub(info.x);
    const faceW = length(edge.mul(vec2(dim.x, dim.z)));
    const v = q.y;
    const roof = step(v, -0.5);
    // the grid: glass is fine and tall, masonry sparse, ribbon long bands of glass floor by floor
    const grain = fold ? clamp(min(dim.x, dim.z).div(2.1), 1, 2.3) : float(1);
    const cw = select(style.lessThan(0.5), float(0.36), select(style.lessThan(1.5), float(0.5), float(1.15))).mul(grain);
    const ch = select(style.lessThan(0.5), float(0.5), select(style.lessThan(1.5), float(0.68), float(0.56))).mul(grain);
    const cols = max(1, floor(faceW.div(cw).add(0.5)));
    const rows = max(3, floor(dim.y.mul(kept).div(ch)));
    const gx = q.x.mul(cols).toVar();
    const gy = max(v, 0).mul(rows).toVar();
    const fx = max(fwidth(gx), 1e-3).toVar();
    const fy = max(fwidth(gy), 1e-3).toVar();
    const xa = select(style.lessThan(1.5), float(0.16), float(0.03));
    const xb = xa.oneMinus();
    const sumX = (t) => floor(t).mul(xb.sub(xa)).add(clamp(fract(t).sub(xa), 0, xb.sub(xa)));
    const px = clamp(sumX(gx.add(fx.mul(0.5))).sub(sumX(gx.sub(fx.mul(0.5)))).div(fx), 0, 1);
    const win = px.mul(pulse(gy, 0.2, 0.78, fy)).mul(roof.oneMinus()).toVar();
    // how far the pixel holds more than a window: the windows' own luck gives way to their mean
    const far = smoothstep(0.22, 0.75, max(fx, fy)).toVar();
    const cell = floor(vec2(gx, gy));
    const id = cell.x.add(face.mul(41)).add(seed.mul(977));
    // a room's light changes now and then, each on its own slow clock
    const epoch = floor(u.time.mul(0.06).add(hash(id, cell.y.add(3.1)).mul(9)));
    const r = hash(id.add(epoch.mul(0.37)), cell.y).toVar();
    const occ = float(0.12).add(hash(seed, float(5.1)).mul(0.34));
    // whole floors dark, whole floors lit
    const floorR = hash(cell.y.add(seed.mul(63)), float(8.3));
    const lit = step(r, occ.add(step(0.84, floorR).mul(0.5))).mul(step(0.1, floorR));
    const r2 = hash(id.add(17.3), cell.y);
    const r3 = hash(id.add(5.9), cell.y.add(11));
    const tone = hash(seed, float(2.7));
    const main = select(tone.lessThan(0.4), u.colAccent, select(tone.lessThan(0.75), u.colA, u.colB));
    const other = select(tone.lessThan(0.4), u.colA, u.colAccent);
    const warm = select(r2.lessThan(0.72), main, other);
    const roomHue = mix(warm, vec3(dot(warm, vec3(0.3, 0.6, 0.1))), r3.mul(0.2));
    const flick = select(r3.greaterThan(0.975), step(0.35, hash(floor(u.time.mul(7)), id)).mul(0.8).add(0.2), float(1));
    // the lamp: brighter at the ceiling, some rooms with a blind half down
    const lamp = fract(gy).mul(0.7).add(0.55).mul(select(r2.greaterThan(0.86), step(fract(gy), 0.5), float(1)));
    const bright = r3.mul(r3).mul(1.5).add(0.35);
    const roomLight = roomHue.mul(lit.mul(bright).mul(flick).mul(lamp));
    const meanLight = mix(main, other, 0.25).mul(occ.add(0.07).mul(0.8));
    const rooms = mix(roomLight, meanLight, far).toVar();
    // the beat's waves wake rooms that are dark
    const R = length(p.xz.sub(vec2(uni.camX, uni.camZ)));
    const wave = waveAt(uni.wave0, R, up, seed).add(waveAt(uni.wave1, R, up, seed)).toVar();
    const woke = mix(step(hash(id.add(31), cell.y), 0.7), float(0.7), far);
    rooms.addAssign(mix(u.colAccent, main, 0.35).mul(wave.mul(woke).mul(1.7)));
    // the bass: one column a face climbs
    const column = floor(hash(seed.add(face), float(9.4)).mul(cols));
    const inCol = step(abs(cell.x.sub(column)), 0.4).mul(far.oneMinus());
    const reach = uni.bass.mul(hash(seed, face.add(1.7)).mul(0.6).add(0.55));
    rooms.addAssign(u.colB.mul(inCol.mul(step(v, reach)).mul(step(0.02, uni.bass)).mul(1.5)));
    // a drop lights the whole skyline
    rooms.addAssign(main.mul(uni.drop.mul(mix(r3.mul(0.6).add(0.55), float(0.75), far))));

    const lights = fold ? fold.lit().toVar() : null;
    if (fold) rooms.mulAssign(lights);

    const nrm = normalize(normalGeometry);
    const sun = max(dot(nrm, env.sunDir), 0);
    const rim = pow(clamp(float(1).add(dot(vd, nrm)), 0, 1), 3);
    const mirrorV = vd.sub(nrm.mul(dot(vd, nrm).mul(2)));
    const gloss = select(style.lessThan(0.5), float(0.16), float(0.05));
    const body = u.colBase.mul(0.45)
      .add(sh.skyBase(vec3(mirrorV.x, abs(mirrorV.y), mirrorV.z)).mul(rim.mul(gloss).add(gloss.mul(0.22))))
      .add(env.sunC.mul(env.sunI).mul(sun).mul(0.045))
      .add(u.colAccent.mul(exp(max(up, 0).mul(-0.55))).mul(sky ? 0.02 : 0.16))
      .toVar();
    const horizon = sh.skyBase(vec3(nrm.x, 0.06, nrm.z));
    if (sky) {
      // the cloud below and the sky around light the walls, most near the foot
      const lowly = exp(max(up.sub(SKY_DEEP), 0).mul(-0.16));
      body.addAssign(mix(horizon, env.horC, 0.5).mul(lowly.mul(0.3).add(0.13)));
    }
    // the street's light on the foot, which the beat and the drop raise
    const street = sky ? float(0) : exp(max(up.sub(0.2), 0).mul(-0.75)).mul(roof.oneMinus()).toVar();
    if (fold) street.mulAssign(lights);
    // glass sheen on unlit panes, mullions dark
    body.addAssign(sh.skyBase(vec3(mirrorV.x, abs(mirrorV.y).add(0.05), mirrorV.z)).mul(win.mul(gloss).mul(0.3)));
    // under the edge lens every pane would be outlined: a few lit bands of floors stand for the windows
    const storey = gy.div(4);
    const bands = pulse(storey, 0.3, 0.62, fy.div(4)).mul(step(0.55, hash(floor(storey), seed.mul(19)))).mul(roof.oneMinus());
    const glow = mix(rooms, main.mul(wave.mul(1.2).add(uni.drop).add(0.42)), uni.traced).toVar();
    const pane = mix(win, bands, uni.traced);
    const col = mix(body, glow.mul(0.7), pane.mul(clamp(dot(glow, vec3(0.5, 0.9, 0.3)).mul(3), 0, 1))).toVar();
    if (!sky) col.addAssign(mix(main, u.colAccent, 0.35).mul(street.mul(float(0.22).add(wave.mul(0.12)).add(uni.drop.mul(0.3)))));
    // the lowest part goes dark toward the ground, so a tower stands in it and does not end on a hard line
    if (!sky && !fold) col.mulAssign(mix(float(0.16), float(1), smoothstep(-0.3, 2.6, p.y.sub(attribute('aGround', 'float')))));
    // lit edges: the corners, faint, and the crown
    const corner = smoothstep(0, max(fwidth(q.x).mul(1.6), 1e-3), min(q.x, q.x.oneMinus())).oneMinus().mul(roof.oneMinus());
    col.addAssign(main.mul(corner.mul(fold ? 0.05 : 0.13).mul(far.oneMinus())));
    const vw = max(fwidth(v), 1e-4);
    const band = (at, half) => clamp(float(half).sub(abs(v.sub(at))).div(vw).add(0.5), 0, 1).mul(min(1, float(half * 2).div(vw)));
    // the crown, one of four to a tower: a band, two, a dashed one, short lit teeth
    const crown = floor(hash(seed, float(4.4)).mul(4));
    const dashes = step(fract(q.x.mul(cols).mul(0.5)), 0.55);
    const top = band(0.988, 0.007);
    const crownBand = select(crown.lessThan(0.5), top, select(crown.lessThan(1.5), top.add(band(0.93, 0.004)),
      select(crown.lessThan(2.5), band(0.975, 0.012).mul(dashes), band(0.955, 0.028).mul(step(fract(q.x.mul(cols)), 0.18))))).mul(roof.oneMinus());
    const blink = uni.hat.mul(step(0.5, fract(seed.mul(13.7).add(uni.flip.mul(0.5)))));
    const crowned = fold ? crownBand.mul(lights).mul(abs(vd.y).mul(-0.85).add(1)) : crownBand;
    col.addAssign(mix(u.colAccent, main, 0.3).mul(crowned.mul(float(0.32).add(blink.mul(3)).add(uni.drop.mul(1.6)).add(wave))));
    // the beacon on a tall mast
    col.addAssign(u.colAccent.mul(step(1.22, v).mul(float(1.2).add(blink.mul(3)))));
    // the roof: a parapet's line round the rim, dark plant boxes and now and then a lamp
    const lot = floor(p.xz.sub(info.zw).mul(2.6));
    const luck = hash(lot.x.add(seed.mul(331)), lot.y);
    const rimLine = clamp(q.x.sub(0.86).div(max(fwidth(q.x), 1e-3)).add(0.5), 0, 1);
    const deck = u.colBase.mul(0.55).add(env.horC.mul(0.05)).mul(float(1).sub(step(luck, 0.22).mul(0.7)));
    const lamp2 = u.colAccent.mul(step(0.965, luck).mul(0.9).mul(far.oneMinus()));
    if (fold) col.assign(mix(col, fold.roof({ at: p.xz.sub(info.zw), size: dim.xz, seed, main, rim: rimLine }), roof));
    else col.assign(mix(col, deck.add(lamp2).add(main.mul(rimLine.mul(0.22).add(uni.drop.mul(rimLine)))), roof));
    col.assign(min(col, vec3(1.9)));

    const beyond = behind(ctx, vd);
    if (sky) {
      // the light of the rooms stains the foot where the cloud swallows it
      col.addAssign(main.mul(exp(abs(up.sub(SKY_DEEP + 1.5)).mul(-0.5)).mul(0.14).add(wave.mul(0.08))));
      const hazy = float(0.0048).add(exp(max(up.sub(SKY_DEEP), 0).mul(-0.2)).mul(0.004));
      col.assign(mix(col, beyond, clamp(float(1).sub(exp(dist.mul(hazy).negate())), 0, 1)));
    } else {
      col.assign(sh.fog(col, V, dist, p.y, float(0)));
    }
    if (fold) col.assign(fold.haze(col, dist, p.z));
    col.assign(mix(col, beyond, smoothstep(165, 232, dist)));
    return lib.frost(col, u.frost).mul(u.fade);
  })();

  const tower = new T.MeshBasicNodeMaterial();
  tower.side = T.DoubleSide;
  tower.positionNode = sunk(1);
  if (sky) {
    // the cloud takes the foot: the tower thins away into it, ragged and drifting, and the sea shows through
    const n = lib.vn(positionWorld.mul(0.33).add(vec3(0, u.time.mul(0.12), 0)));
    const up = positionWorld.y.sub(attribute('aInfo', 'vec2').x);
    tower.transparent = true;
    tower.colorNode = vec4(facade(false), 1);
    tower.opacityNode = smoothstep(float(0.2), float(6.5), up.sub(SKY_DEEP).add(n.mul(4.5).sub(2.2)));
  } else {
    tower.colorNode = vec4(facade(false), 1);
  }
  if (fold) {
    const info = attribute('aInfo', 'vec4');
    fold.dress(tower, () => vec3(info.z, info.x, info.w));
  }

  let reflection = null;
  if (mirrored) {
    // the tower upside down, drawn at the depth of the water point it is seen through: land in front of that point
    // hides it, so it lies on water only
    reflection = new T.MeshBasicNodeMaterial();
    reflection.side = T.DoubleSide;
    reflection.transparent = true;
    reflection.blending = T.AdditiveBlending;
    reflection.depthWrite = false;
    const t = cameraPosition.y.div(max(cameraPosition.y.sub(positionWorld.y), 0.01));
    const onWater = cameraPosition.add(positionWorld.sub(cameraPosition).mul(clamp(t, 0, 1)));
    const depth = positionWorld.y.negate();
    const ripple = sin(onWater.z.mul(3.3).add(u.time.mul(2.4)).add(sin(onWater.x.mul(1.7)).mul(2)));
    const slick = ripple.mul(0.35).add(0.65).mul(sin(onWater.z.mul(9.1).sub(u.time.mul(3.7)).add(onWater.x.mul(0.8))).mul(0.2).add(0.8));
    const kept = fold ? clamp(abs(fold.uni.eye.w).div(MIRROR_TURN).oneMinus(), 0, 1) : float(1);
    reflection.colorNode = vec4(facade(true).mul(slick).mul(1.1).mul(exp(max(depth, 0).mul(-0.022))).mul(kept), 1);
    const down = sunk(-1);
    const wob = sin(positionLocal.y.mul(2.7).add(u.time.mul(3.1))).add(sin(positionLocal.y.mul(6.3).sub(u.time.mul(2))).mul(0.5));
    reflection.positionNode = down.add(vec3(wob.mul(min(positionLocal.y.negate().mul(0.05), 0.22)), 0, 0));
    const view = cameraViewMatrix.mul(vec4(onWater.x, 0.12, onWater.z, 1));
    reflection.depthNode = viewZToPerspectiveDepth(view.z, cameraNear, cameraFar);
  }

  // on land, round each foot: a soft shade where the wall meets the ground and the windows' light lying on it (one blend:
  // the light adds, the shade takes away)
  let apron = null;
  if (!sky && !fold) {
    apron = new T.MeshBasicNodeMaterial();
    apron.transparent = true;
    apron.depthWrite = false;
    apron.side = T.DoubleSide;
    apron.blending = T.CustomBlending;
    apron.blendSrc = T.OneFactor;
    apron.blendDst = T.OneMinusSrcAlphaFactor;
    apron.polygonOffset = true;
    apron.polygonOffsetFactor = -2;
    apron.polygonOffsetUnits = -2;
    const ring = positionGeometry.y;
    const vertex = () => {
      const info = attribute('aInfo', 'vec4');
      const out = positionLocal.xz.sub(info.zw);
      const pad = select(ring.lessThan(0.5), float(APRON.pads[0]), select(ring.lessThan(1.5), float(APRON.pads[1]), float(APRON.pads[2])));
      // a tower that gives way to the camera takes its light with it
      const p = info.zw.add(out.mul(float(1).add(pad.mul(sinkNode()).div(max(length(out), 0.1)))));
      const at = vertexIndex.toInt();
      let h = float(0);
      for (let i = 0; i < APRON.pads.length * APRON.round.length; i++) {
        h = select(at.equal(i), attribute(`aH${Math.floor(i / 4)}`, 'vec4').element(i % 4), h);
      }
      return vec3(p.x, h.add(0.1), p.y);
    };
    apron.positionNode = vertex();
    apron.colorNode = Fn(() => {
      const dim = attribute('aDim', 'vec4');
      const kept = varying(sinkNode());
      const r = varying(ring);
      const soft = clamp(float(1).sub(r.div(2)), 0, 1);
      const tone = hash(dim.w, float(2.7));
      const main = select(tone.lessThan(0.4), u.colAccent, select(tone.lessThan(0.75), u.colA, u.colB));
      const away = length(positionWorld.sub(cameraPosition));
      const R = length(positionWorld.xz.sub(vec2(uni.camX, uni.camZ)));
      const wave = waveAt(uni.wave0, R, float(0), float(0)).add(waveAt(uni.wave1, R, float(0), float(0)));
      // pools and gaps, as light through separate windows falls
      const patch = lib.vn(positionWorld.mul(1.1)).mul(0.9).add(0.55);
      const near = exp(away.mul(-0.012)).mul(u.fade).mul(kept);
      const k = soft.mul(soft).mul(float(0.2).add(wave.mul(0.12)).add(uni.drop.mul(0.18))).mul(patch).mul(near);
      const shade = smoothstep(0, 1, clamp(float(1).sub(r), 0, 1)).mul(0.6).add(soft.mul(0.12)).mul(near);
      return vec4(mix(main, u.colAccent, 0.3).mul(k), shade);
    })();
  }

  // over cloud, the light of a tower's foot spilled into it (on land the walls take it)
  let glow = null;
  if (sky) {
    glow = new T.MeshBasicNodeMaterial();
    glow.transparent = true;
    glow.blending = T.AdditiveBlending;
    glow.depthWrite = false;
    glow.side = T.DoubleSide;
    glow.colorNode = Fn(() => {
      const dim = attribute('aDim', 'vec4');
      const d = S.uv().sub(0.5).mul(2);
      const soft = max(float(1).sub(dot(d, d)), 0).pow(2.5);
      const tone = hash(dim.w, float(2.7));
      const main = select(tone.lessThan(0.4), u.colAccent, select(tone.lessThan(0.75), u.colA, u.colB));
      const wave = uni.wave0.z.mul(exp(uni.wave0.x.mul(-4))).add(uni.wave1.z.mul(exp(uni.wave1.x.mul(-4))));
      const away = length(positionWorld.sub(cameraPosition));
      const k = float(0.06).add(wave.mul(0.05)).add(uni.drop.mul(0.12));
      return vec4(main.mul(soft.mul(k).mul(exp(away.mul(-0.012))).mul(u.fade)), 1);
    })();
  }

  return { tower, reflection, apron, glow };
}
