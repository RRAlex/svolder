/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover's landscape in TSL (layers/cover-land-plan.js has its numbers): glass columns in three forms, near, middle and
// far, each one instanced mesh whose vertex shader takes a column's outline, height and colour from four small tables, and the
// ground that goes under them. Near the camera a column is worn, clear glass: the ray bends into it, runs to its far wall and
// brings back the sky or the column behind, dyed by the way; thin sheets lie across it, a crack or two catch the sun, its edges
// are chipped and gather light. The far form keeps the colour, the light and the shade, so the picture is read from the air.
//
//   FORMS                          the forms' names, and how many columns each may draw
//   columnGeometry(T, form)        one column's corners: `position` (corner, end of its edge or 2 for the middle, how far in
//                                  in bevels), `aRow` (how far down in bevels, units under the top, foot, the normal's lift)
//   createCoverLandTables(T, field, dressed, outlines, heights)   `{ pixels, kinds, corners, heights, dispose }`
//   createCoverLandNodes(ctx, field, tables)
//                                  `{ uni, material(form), sink }`: `sink` `{ vertex, colour, ride }` is what the land's rings and
//                                  the flora wear while the field is up (land.js `warmMelt` takes it as it takes the liquid
//                                  ground)
// Instance attribute: `aCell` (the column's place in the picture).

import { shading } from '../layers/sky.js';
import {
  CORNERS, COVER_LAND, EDGE, LEAVE_SPREAD,
} from '../layers/cover-land-plan.js';
import { faceNormal } from './lib.js';
import { geometryOf } from '../shapes.js';

/** The back walls a column shows through its glass. */
const BACKS = 5;
/** How thick the haze lies on the picture, of the land's own: from the air it must still be read. */
const HAZE = 0.42;
export const FORMS = Object.freeze({ near: 420, middle: 3000, far: 9216 });

/** The rows of a form from the foot up: how far down (bevels), units under the top, how far in (bevels), the normal's lift. */
const ROWS = Object.freeze({
  near: Object.freeze([
    [1, 99, 0, 0], [1, 9.5, 0, 0], [1, 5.2, 0, 0], [1, 2.7, 0, 0], [1, 1.25, 0, 0], [1, 0.5, 0, 0], [1, 0, 0, 0], [0.293, 0, 0.293, 0.7071], [0, 0, 1, 1],
  ]),
  middle: Object.freeze([[1, 99, 0, 0], [1, 0, 0, 0], [0, 0, 1, 1]]),
  far: Object.freeze([[0, 99, 0, 0], [0, 0, 0, 0]]),
});

export function columnGeometry(T, form) {
  const rows = ROWS[form];
  const ends = form === 'far' ? 1 : 2;
  const around = CORNERS * ends;
  const position = [];
  const row = [];
  const index = [];
  for (const [down, under, into, lift] of rows) {
    for (let k = 0; k < CORNERS; k++) {
      for (let e = 0; e < ends; e++) {
        position.push(k, e, into);
        row.push(down, under, under > 90 ? 1 : 0, lift);
      }
    }
  }
  const heart = position.length / 3;
  position.push(0, 2, 0);
  row.push(0, 0, 0, 1);
  for (let k = 0; k < around; k++) {
    const n = (k + 1) % around;
    for (let r = 0; r < rows.length - 1; r++) {
      const a = r * around + k;
      const b = r * around + n;
      index.push(a, b, a + around, b, b + around, a + around);
    }
    index.push((rows.length - 1) * around + k, (rows.length - 1) * around + n, heart);
  }
  return geometryOf(T, { position, aRow: [row, 4] }, index, 1e5);
}

export function createCoverLandTables(T, field, dressed, outlines, heights) {
  const { cells } = field;
  const table = (data, w, h) => {
    const t = new T.DataTexture(data, w, h, T.RGBAFormat, T.FloatType);
    t.minFilter = T.NearestFilter;
    t.magFilter = T.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  };
  const out = {
    pixels: table(dressed.pixels, cells, cells),
    kinds: table(dressed.kinds, cells, cells),
    corners: table(outlines, cells * CORNERS, cells),
    heights: table(heights, cells, cells),
    dispose() { for (const k of ['pixels', 'kinds', 'corners', 'heights']) out[k].dispose(); },
  };
  return out;
}

export function createCoverLandNodes(ctx, field, tables) {
  const { T, S, lib, u } = ctx;
  const {
    Fn, float, int, vec2, vec3, vec4, ivec2, uniform, attribute, varying, positionGeometry, floor, fract, abs, min, max, mix, exp, sin, cos,
    pow, dot, cross, length, normalize, reflect, refract, sign, step, select, smoothstep, clamp, textureLoad, cameraPosition, dFdx, dFdy, fwidth,
  } = S;
  const sh = shading(ctx);
  const { env, sst } = sh;
  const {
    cells, cols, rows, pitch, halfX, halfZ,
  } = field;
  const uni = {
    at: uniform(new T.Vector3(0, 0, -1e4)), // the field's middle and foot
    front: uniform(-9), // seconds since the ring left the middle, and since the one back began
    leave: uniform(-9),
    glow: uniform(0.7), // the light inside the columns
    wake: uniform(0), // the light the drop leaves
    reach: uniform(new T.Vector2(26, 74)), // how far the near and the middle form go, units
    soft: uniform(0), // 1: a lens or an air traces every edge, so the fine relief stays away
  };
  const LUMA = vec3(0.2126, 0.7152, 0.0722);

  const spot = (ix, iz) => ivec2(int(clamp(ix, 0, cols - 1)), int(clamp(iz, 0, rows - 1)));
  const inside = (ix, iz) => step(-0.5, ix).mul(step(ix, cols - 0.5)).mul(step(-0.5, iz)).mul(step(iz, rows - 0.5));
  const pixelAt = (ix, iz) => textureLoad(tables.pixels, spot(ix, iz));
  const kindAt = (ix, iz) => textureLoad(tables.kinds, spot(ix, iz));
  /** The column's height over the foot, its light and how far it is up; the ground's own depth outside the picture. */
  const heightAt = (ix, iz) => mix(vec4(-COVER_LAND.sunk, 0, 0, 0), textureLoad(tables.heights, spot(ix, iz)), inside(ix, iz));
  /** The column over a place in the world. */
  const cellAt = (p) => vec2(floor(p.x.sub(uni.at.x).div(pitch).add(cols / 2)), floor(uni.at.z.sub(p.z).div(pitch).add(rows / 2)));

  /** A column's dye: the picture's colour; what is grey in it takes the scene's pair, at its own light, and nothing is quite black. */
  const dyeOf = (pixel, grey) => {
    const lum = dot(pixel.rgb, LUMA);
    const pair = mix(u.colA, u.colB, smoothstep(0.2, 0.8, pixel.a));
    const hue = pair.div(max(dot(pair, LUMA), 0.07)).toVar();
    const own = mix(pixel.rgb, mix(vec3(1), min(hue, vec3(3.2)), smoothstep(0.12, 0.6, lum).mul(-0.36).add(0.62)).mul(lum), grey); // (white is clear glass, with a breath of the pair)
    // a bright colour is a strong one in glass, not a pale one
    const most = max(max(own.r, own.g), max(own.b, 1e-3)).toVar();
    return max(pow(own.div(most), vec3(1.12)).mul(most).div(most.mul(0.7).add(1)), hue.mul(0.011));
  };

  /** No two columns are dyed as strongly, nor carry the same lamp (`light`: the kicks' rings and the lanterns). */
  const shadeOf = (r) => r.mul(0.55).add(0.58);
  const distantShade = (r) => r.mul(0.24).add(0.74); // from far off less so: there the picture is what is seen
  const lampOf = (r, light) => uni.glow.mul(r.mul(r).mul(0.8).add(0.45)).add(light.mul(1.8)).add(uni.wake.mul(0.5));

  /** The column's corner of this vertex, in the world, with all that rides it. */
  function vertexOf(form) {
    const cell = attribute('aCell', 'vec2');
    const g = positionGeometry;
    const row = attribute('aRow', 'vec4');
    const base = cell.x.mul(CORNERS);
    const corner = (k) => textureLoad(tables.corners, ivec2(int(base.add(k)), int(cell.y)));
    const c0 = corner(g.x).toVar();
    const middle = vec2(corner(float(0)).w, corner(float(1)).w).toVar();
    const heart = step(1.5, g.y);
    const own = heightAt(cell.x, cell.y).toVar();
    const kind = kindAt(cell.x, cell.y).toVar();
    const r1 = lib.h13(vec3(cell, 3)).toVar();
    const r2 = lib.h13(vec3(cell, 7)).toVar();
    let place;
    let out;
    const bevel = r1.mul(0.06).add(0.03).toVar(); // cells
    if (form === 'far') {
      place = mix(c0.xy, middle, heart);
      out = normalize(c0.xy.sub(middle).add(1e-5));
    } else {
      const c1 = corner(g.x.add(1).mod(CORNERS)).toVar();
      const edge = c1.xy.sub(c0.xy).toVar();
      const len = max(length(edge), 1e-4).toVar();
      out = vec2(edge.y, edge.x.negate()).div(len).toVar();
      // the corners between two sides are rounded: each side stops a little short of them
      const r = min(float(0.3), float(0.075).div(len));
      let into = g.z.mul(bevel);
      if (form === 'near') {
        // and the sides are not planed: they are worn in here and there on the way down
        const chip = lib.h13(vec3(cell.x.mul(1.7).add(g.x.add(g.y).mod(CORNERS)), cell.y, row.y.mul(3.1)));
        into = into.add(chip.mul(chip).mul(0.085).mul(step(0.01, row.y)).mul(row.z.oneMinus()));
      }
      place = mix(c0.xy.add(edge.mul(mix(r, r.oneMinus(), min(g.y, 1)))).sub(out.mul(into)), middle, heart);
    }
    const off = place.sub(middle).mul(pitch).toVar();
    // the top leans, and three in ten have lost a corner of it
    const angle = r2.mul(Math.PI * 2);
    const lost = max(dot(off, vec2(cos(angle), sin(angle))).sub(r1.mul(0.4)), 0).mul(r2.mul(1.9).add(0.9)).mul(step(0.7, lib.h13(vec3(cell, 19))));
    const tip = uni.at.y.add(own.x).toVar();
    const top = tip.add(dot(off, kind.zw)).sub(lost).toVar();
    const cap = top.sub(row.x.mul(bevel).mul(pitch));
    const y = mix(select(row.y.greaterThan(0.01), min(tip.sub(row.y), cap), cap), uni.at.y.sub(COVER_LAND.sunk), row.z);
    const world = vec3(
      uni.at.x.add(cell.x.sub((cols - 1) / 2).add(place.x).mul(pitch)), y, uni.at.z.sub(cell.y.sub((rows - 1) / 2).add(place.y).mul(pitch)),
    );
    const flat = max(row.w.mul(row.w).oneMinus(), 0).sqrt();
    const normal = vec3(out.x.mul(flat), row.w, out.y.negate().mul(flat));
    // the neighbour this side faces
    const n = c0.z;
    const across = vec2(n.mod(5).sub(2), floor(n.div(5)).sub(2));
    const beside = heightAt(cell.x.add(across.x), cell.y.add(across.y));
    const pixel = pixelAt(cell.x, cell.y).toVar();
    const next = cell.add(across);
    const dye = dyeOf(pixel, kind.x);
    // from far off a column's own shade and lamp come with it
    const distant = form === 'far';
    const r3 = distant ? lib.h13(vec3(cell, 11)) : null;
    return {
      cell, world, own, kind,
      vP: varying(world, 'clP'),
      vE: varying(world.sub(cameraPosition), 'clFrom'), // (the slopes are taken from it: far out the world's own numbers are too coarse)
      vN: varying(normal, 'clN'),
      // under the top's edge, less than nothing on the top itself; the neighbour's top; the column's light; how far it is up
      vA: varying(vec4(mix(max(top.sub(y), 0), float(-1), heart), uni.at.y.add(beside.x), distant ? lampOf(r3, own.y) : own.y, own.z), 'clA'),
      vC: varying(vec4(distant ? dye.mul(distantShade(r2)) : dye, tip), 'clC'),
      vNear: varying(dyeOf(pixelAt(next.x, next.y), kindAt(next.x, next.y).x).mul(uni.glow.mul(0.5).add(beside.y.mul(1.4))), 'clNear'),
      vId: varying(vec4(cell, uni.at.x.add(cell.x.sub((cols - 1) / 2).add(middle.x).mul(pitch)),
        uni.at.z.sub(cell.y.sub((rows - 1) / 2).add(middle.y).mul(pitch))), 'clId'),
    };
  }

  /** How much of the sun reaches `p`: the columns that stand between them, each softer the further it is. */
  const sunOn = (p, sun, steps) => {
    const flat = normalize(sun.xz.add(1e-5));
    const climb = sun.y.div(max(length(sun.xz), 1e-3));
    let open = float(1);
    for (const s of steps) {
      const far = s * pitch;
      const at = p.add(vec3(flat.x.mul(far), 0, flat.y.mul(far)));
      const c = cellAt(at);
      const over = uni.at.y.add(heightAt(c.x, c.y).x).sub(p.y.add(climb.mul(far)));
      open = open.mul(smoothstep(-0.35 - s * 0.12, 1.2 + s * 0.25, over).mul(0.66).oneMinus());
    }
    return open;
  };
  const sunNode = () => normalize(vec3(env.sunDir.x, max(env.sunDir.y, 0.2), env.sunDir.z));

  /** What the air, the frost and the page's fade make of a colour at `p`. */
  const inAir = (col, p, V, dist, thick = 0.8) => {
    // toward a bright colour's own hue, never to white
    const peak = max(max(col.r, col.g), max(col.b, 1e-3));
    const held = col.mul(min(float(1.25).add(peak.mul(0.08)).div(peak), 1));
    return vec4(lib.frost(sh.fog(held, V.mul(thick), dist.mul(thick), max(p.y, 0), float(0)), u.frost).mul(u.fade), 1);
  };

  /**
   * A column's face from far off, of what is known there: its dye `c`, the face `n`, whether it is the top (`cap`), how far
   * `under` the top's edge (on the top 0 at its edge to -1 at its middle), its `lamp`, and the sky the face and its mirror
   * see. The far form is this alone, and the middle form becomes it before it hands over.
   */
  const faceAt = ({ c, n, cap, under, lamp, direct, open, skyUp, skyIn, vd, sun, sunL }) => {
    const wall = cap.oneMinus();
    const down = max(under, 0).toVar();
    const most = max(max(c.r, c.g), max(c.b, 1e-3));
    // looking into it the dye is deeper; where the glass is thin, at the edge, it is light
    const thin = mix(exp(down.mul(-1.1)), smoothstep(-0.7, 0, under), cap).toVar();
    const deep = c.mul(mix(pow(c.div(most), vec3(0.4)), vec3(1.1), thin));
    const within = deep.mul(lamp).mul(mix(exp(down.mul(-0.4)).mul(0.62).add(0.05), thin.mul(0.24).add(0.56), cap)).mul(open.mul(0.6).add(0.4));
    const against = pow(max(dot(vd, sun), 0), 2.5).mul(exp(down.mul(-0.4)));
    const skin = deep.mul(sunL.mul(max(dot(n, sun), 0).mul(0.55).add(against.mul(0.5))).mul(direct).add(skyUp.mul(open).mul(0.45)));
    const rim = c.mul(exp(down.mul(-3)).mul(wall)).mul(skyUp.add(sunL.mul(0.3))).mul(0.55);
    const fres = pow(max(dot(n, vd.negate()), 0).oneMinus(), 5).mul(0.75).add(0.04);
    const glint = pow(max(dot(reflect(vd, n), sun), 0), 42).mul(direct).mul(0.9);
    const wide = max(wideOf(n, vd), cap);
    return within.mul(1.55).add(skin).add(rim.add(skyIn.mul(fres).mul(open)).add(sunL.mul(glint)).mul(wide));
  };
  /** 0 for a side seen edge on: thinner than a pixel, its mirror would crawl along the edge in dots. */
  const wideOf = (n, vd) => smoothstep(0.03, 0.2, abs(dot(n, vd)));
  /** The top's own plane, leaning a little more than it does, so that each catches another piece of the sky. */
  const topOf = (from, vd) => {
    const plane = faceNormal(S, from).toVar();
    return normalize(plane.mul(sign(dot(plane, vd)).negate()).mul(vec3(1.7, 1, 1.7)).add(vec3(0, 1e-6, 0)));
  };

  function farMaterial() {
    const m = new T.MeshBasicNodeMaterial(); // (front sides only: neighbours share a wall, and one of the two faces away)
    const v = vertexOf('far');
    m.positionNode = v.world;
    const sunV = varying(sunOn(v.world.add(vec3(0, 0.1, 0)), sunNode(), [1.2, 2.6, 5]), 'clSun');
    m.colorNode = Fn(() => {
      const cap = step(v.vA.x, 0).toVar();
      const V = v.vP.sub(cameraPosition);
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      // the top is worn round toward its edge
      const round = v.vN.mul(smoothstep(-0.5, 0, v.vA.x)).mul(0.55);
      const n = normalize(mix(v.vN, topOf(v.vE, vd).add(round), cap)).toVar();
      const c = max(v.vC.rgb, vec3(0)).toVar();
      // a side stands in its neighbour's shade below the neighbour's top
      const open = mix(float(1), smoothstep(-1, 5, v.vP.y.sub(v.vA.y)).mul(0.88).add(0.12), cap.oneMinus()).toVar();
      const bounce = reflect(vd, n).toVar();
      const face = faceAt({
        c, n, cap, under: v.vA.x, lamp: v.vA.z, direct: sunV, open, vd, sun: sunNode().toVar(), sunL: env.sunC.mul(env.sunI).toVar(),
        skyUp: sh.skyBase(vec3(n.x, abs(n.y).mul(0.7).add(0.2), n.z)).toVar(), skyIn: sh.skyBase(vec3(bounce.x, abs(bounce.y).add(0.04), bounce.z)),
      });
      const spill = v.vNear.mul(cap.oneMinus()).mul(exp(abs(v.vP.y.sub(v.vA.y)).mul(-0.6))).mul(0.16);
      return inAir(face.add(spill), v.vP, V, dist, HAZE);
    })();
    return m;
  }

  function glassMaterial(form) {
    const near = form === 'near';
    const m = new T.MeshBasicNodeMaterial();
    const v = vertexOf(form);
    m.positionNode = v.world;
    m.colorNode = Fn(() => {
      const p = v.vP;
      const V = p.sub(cameraPosition);
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const id = floor(v.vId.xy.add(0.5)).toVar();
      const r1 = lib.h13(vec3(id, 3)).toVar();
      const r2 = lib.h13(vec3(id, 7)).toVar();
      const r3 = lib.h13(vec3(id, 11)).toVar();
      const under = max(v.vA.x, 0).toVar();
      const cap = step(v.vA.x, 0).toVar();
      const fine = smoothstep(62, 18, dist).mul(uni.soft.oneMinus()).toVar(); // the small relief leaves before it could shimmer
      const lum = dot(v.vC.rgb, LUMA);
      const c = max(mix(vec3(lum), v.vC.rgb, r1.mul(0.22).add(1.08)), vec3(0)).mul(shadeOf(r2)).toVar();
      const most = max(max(c.r, c.g), max(c.b, 1e-3)).toVar();
      const hue = c.div(most).toVar(); // the dye at full strength
      const dark = smoothstep(0.14, 0.02, most).toVar(); // dark glass is a black mirror: little of its own colour, much of what is round it
      const sun = sunNode().toVar();
      const sunL = env.sunC.mul(env.sunI).toVar();

      // the face: a broken top has planes of its own; the sides are cast glass, a little uneven, with a fine wear on them
      const raw = normalize(v.vN);
      const plane = faceNormal(S, v.vE);
      const n0 = normalize(mix(raw, plane.mul(sign(dot(plane, vd)).negate()), cap.mul(0.9))).toVar();
      const wall = smoothstep(0.4, 0.1, abs(n0.y)).toVar();
      const swim = lib.vn(p.mul(vec3(1.3, 0.55, 1.3)).add(r1.mul(40))).toVar();
      const grain = lib.vn(p.mul(vec3(7, 6, 7)).add(r2.mul(9))).toVar();
      const relief = swim.mul(0.035).mul(fine); // (no finer: a polished face mirrors the sun whole, not in crumbs)
      const px = dFdx(v.vE);
      const py = dFdy(v.vE);
      const t1 = cross(py, n0);
      const t2 = cross(n0, px);
      const det = dot(px, t1);
      const n = normalize(n0.mul(abs(det).add(1e-12)).sub(t1.mul(dFdx(relief)).add(t2.mul(dFdy(relief))).mul(sign(det)))).toVar();
      const bevel = smoothstep(0.05, 0.4, raw.y).mul(smoothstep(0.999, 0.9, raw.y)).toVar();
      const chip = smoothstep(0.42, 0.75, grain.mul(0.65).add(swim.mul(0.35))).mul(max(bevel, exp(under.mul(-7)).mul(wall))).mul(fine).toVar();
      const rough = clamp(chip.mul(0.6).add(swim.mul(0.1)), 0.05, 0.9).toVar();

      const direct = sunOn(p, sun, near ? [1.1, 2.1, 3.6, 5.8] : [1.2, 2.6, 5]).toVar();
      const open = mix(float(1), smoothstep(-0.6, 5, p.y.sub(v.vA.y)).mul(0.92).add(0.08), wall).toVar();

      // the way through: the ray bends in and crosses to the far side. The glass is an uneven prism: the ray leaves by the
      // first of its back walls it meets, or by the top, and where two of them meet their edge is seen
      const bent = refract(vd, n, float(1 / 1.42)).toVar();
      const off = p.xz.sub(v.vId.zw).toVar();
      const way = select(bent.y.greaterThan(0.02), max(v.vC.w.sub(p.y), 0.05).div(max(bent.y, 0.02)), float(9)).toVar();
      const second = float(9).toVar();
      const back = vec3(0, 1, 0).toVar();
      for (let k = 0; k < BACKS; k++) {
        const a = fract(r2.mul(k * 7.13 + 3.7).add(r3.mul(k + 1))).mul(0.6).add(k).mul((Math.PI * 2) / BACKS).add(r1.mul(Math.PI * 2));
        const w = vec3(cos(a), 0, sin(a)).toVar();
        const toward = dot(w, bent).toVar();
        const room = fract(r3.mul(k * 5.3 + 1.9)).mul(0.14).add(0.4).mul(pitch).sub(dot(w.xz, off));
        const t = select(toward.greaterThan(0.02), max(room, 0.06).div(max(toward, 0.02)), float(9)).toVar();
        const first = step(t, way).toVar();
        second.assign(mix(min(second, t), way, first));
        back.assign(mix(back, w, first));
        way.assign(min(way, t));
      }
      const wayOut = min(way, pitch * 2.4).toVar();
      const end = p.add(bent.mul(wayOut)).toVar();
      const heading = normalize(bent.xz.add(1e-5));
      const behind = cellAt(end.add(vec3(heading.x, 0, heading.y).mul(pitch * 0.35))).toVar();
      const wallBehind = heightAt(behind.x, behind.y).toVar();
      const clear = smoothstep(-0.12, 0.2, end.y.sub(uni.at.y.add(wallBehind.x))).toVar();
      const beyond = pixelAt(behind.x, behind.y).toVar();
      const skyIn = sh.skyBase(vec3(bent.x, abs(bent.y).mul(0.55).add(0.07), bent.z)).mul(1.25).add(sunL.mul(pow(max(dot(bent, sun), 0), 7)).mul(0.9));
      const depthIn = uni.at.y.add(wallBehind.x).sub(end.y);
      const glassIn = dyeOf(beyond, kindAt(behind.x, behind.y).x)
        .mul(sunL.mul(0.24).add(sh.skyBase(vec3(heading.x, 0.4, heading.y)).mul(0.3)).add(uni.glow.mul(0.42)).add(wallBehind.y))
        .mul(exp(max(depthIn, 0).mul(-0.24)));
      // a wall met at too flat an angle lets nothing out: it mirrors the inside, bright toward the light and dark away from it
      const lean = dot(back, bent);
      const shut = smoothstep(0.1, -0.1, lean.mul(lean).oneMinus().mul(-2.016).add(1)).toVar();
      const turned = reflect(bent, back).toVar();
      const toSun = dot(back.xz, normalize(sun.xz.add(1e-5))).toVar();
      const mirrored = sh.skyBase(vec3(turned.x, abs(turned.y).add(0.25), turned.z)).mul(0.45)
        .add(sunL.mul(pow(max(dot(turned, sun), 0), 3)).mul(direct).mul(0.6)).add(hue.mul(uni.glow).mul(toSun.mul(0.16).add(0.2)));
      // and the light that comes in by the back
      const through = sunL.mul(max(toSun, 0)).mul(direct.mul(0.75).add(0.25)).mul(0.3);
      // the dye drinks more the longer the way, of its own colour too; dark glass drinks nearly all of it
      const body = clamp(most.mul(1.7).add(0.2), 0, 1).mul(dark.mul(0.62).oneMinus());
      const passed = pow(mix(hue, vec3(1), 0.07).mul(0.55), vec3(wayOut.div(pitch).mul(r1.mul(1.1).add(0.4)).add(0.05))).mul(body).mul(1.15).toVar();
      const ridge = second.sub(way).toVar();
      const line = max(fwidth(ridge).mul(1.3), 0.035).toVar();
      const crease = smoothstep(line, line.mul(0.2), ridge).mul(min(float(0.07).div(line), 1)).mul(step(way, 8)).toVar();
      const inner = mix(mix(glassIn, skyIn, clear), mirrored, shut).add(through).mul(crease.mul(0.55).oneMinus()).mul(passed).toVar();
      const facet = shut.mul(0.35).add(toSun.mul(0.3)).add(0.72).toVar(); // how much of the lamp each back wall gives back

      // what lies in the glass: thin sheets across it at uneven heights, tilted, some bright and most hardly there
      const tilt = vec2(r1.sub(0.5), r3.sub(0.5)).mul(0.9).toVar();
      const beds = r2.mul(0.55).add(0.5).toVar(); // sheets a unit
      let sheets = float(0);
      for (const [depth, strength] of near ? [[0.22, 1], [0.62, 0.65]] : [[0.3, 1]]) {
        const q = p.add(bent.mul(pitch * depth));
        const f = q.y.add(dot(q.xz.sub(v.vId.zw), tilt)).add(swim.mul(0.1)).mul(beds).add(r3.mul(9)).add(depth * 3.7).toVar();
        const luck = lib.h13(vec3(id.x.add(floor(f).mul(3.3)), id.y, 23 + depth * 10)).toVar();
        const half = max(fwidth(f).mul(1.1), luck.mul(0.02).add(0.006)).toVar();
        const thin = min(float(0.03).div(half), 1); // a sheet thinner than a pixel is as faint as it is thin
        sheets = sheets.add(smoothstep(half, half.mul(0.25), abs(fract(f).sub(luck.mul(0.6).add(0.2)))).mul(smoothstep(0.42, 0.95, luck)).mul(thin).mul(strength));
      }
      sheets = sheets.mul(fine).toVar();
      let cracks = float(0);
      if (near) {
        // a crack's plane inside the column: seen where the ray meets it before the far wall, bright where it mirrors the sun
        for (const k of [1, 2]) {
          const a = lib.h13(vec3(id, 31 * k)).mul(Math.PI * 2);
          const face = normalize(vec3(cos(a), lib.h13(vec3(id, 37 * k)).sub(0.5).mul(1.5), sin(a))).toVar();
          const every = 4.2 + 1.7 * k; // it comes again down the column, not at even steps
          const local = vec3(p.x.sub(v.vId.z), fract(p.y.sub(v.vC.w).div(every).add(r3)).sub(0.5).mul(every), p.z.sub(v.vId.w));
          const slant = dot(face, bent).toVar(); // (a ray along the plane meets it nowhere: far off, but at a number)
          const reach = float(0.12 * pitch).sub(dot(face, local)).div(select(abs(slant).lessThan(1e-3), float(1e-3), slant));
          const hit = smoothstep(0, 0.12, reach).mul(smoothstep(wayOut, wayOut.mul(0.8), reach));
          const at = local.add(bent.mul(reach));
          const from = length(at.sub(vec3(Math.cos(k * 2.1) * 0.5, 0.4 * k - 0.6, Math.sin(k * 2.1) * 0.5))).toVar();
          const torn = smoothstep(0.5, 0.54, lib.vn(at.mul(1.5).add(r1.mul(17 * k)))).mul(smoothstep(pitch * 0.62, pitch * 0.4, length(at.xz)));
          // it broke in a few soft rings about the blow
          const rings = sin(from.mul(7.5).add(r2.mul(6))).mul(0.5).add(0.5);
          const flashOf = pow(abs(dot(face, normalize(sun.sub(bent)))), 40);
          cracks = cracks.add(hit.mul(torn).mul(rings.mul(rings).mul(0.6).add(0.4)).mul(flashOf.mul(1.6).add(0.045)));
        }
        cracks = cracks.mul(fine).mul(smoothstep(uni.reach.x, uni.reach.x.mul(0.6), dist)).toVar(); // the next form has none
      }

      // the light the column carries: a lamp at its heart that thins downward, the kicks' rings, the drop's wake
      const lampK = lampOf(r3, v.vA.z).toVar();
      const fall = mix(exp(under.mul(-0.32)).mul(0.5).add(exp(under.mul(-0.08)).mul(0.06)), float(0.55), cap);
      const lit = mix(hue, vec3(1), 0.04).mul(passed).mul(most.mul(0.9).add(0.03)).mul(facet).mul(lampK).mul(fall);

      // the skin: the sky and the sun in the polish, frost where it is worn
      const skyUp = sh.skyBase(vec3(n.x, abs(n.y).mul(0.8).add(0.15), n.z)).toVar();
      const skin = c.mul(sunL.mul(max(dot(n, sun), 0)).mul(direct).mul(0.15).add(skyUp.mul(open).mul(0.14)));
      const bounce = reflect(vd, n).toVar();
      const fres = pow(max(dot(n, vd.negate()), 0).oneMinus(), 5).mul(0.85).add(0.07).add(dark.mul(0.2));
      const skyBack = sh.skyBase(vec3(bounce.x, abs(bounce.y).add(0.03), bounce.z)).toVar();
      if (near) {
        // the polish shows the column across the way, where one stands higher than the ray
        const far = p.add(bounce.mul(pitch * 2.4)).toVar();
        const there = cellAt(far).toVar();
        const stands = heightAt(there.x, there.y).toVar();
        const facing = dyeOf(pixelAt(there.x, there.y), float(0)).mul(uni.glow.mul(0.75).add(stands.y).add(sunL.mul(0.2)));
        skyBack.assign(mix(skyBack, facing, smoothstep(-0.4, 0.7, uni.at.y.add(stands.x).sub(far.y))));
      }
      const mirror = skyBack.mul(fres).mul(rough.oneMinus()).mul(open);
      const glint = pow(max(dot(bounce, sun), 0), mix(float(170), float(12), rough)).mul(mix(float(2.1), float(0.25), rough)).mul(direct);
      const frosted = mix(hue, vec3(1), 0.35).mul(chip).mul(skyUp.mul(0.5).add(sunL.mul(direct).mul(0.32))).mul(open);
      // an edge gathers what runs along the glass
      const gather = exp(under.mul(-3.2)).mul(wall).mul(0.45).add(bevel.mul(0.55)).mul(swim.mul(1.1).add(0.35)).mul(open);
      const edge = mix(hue, vec3(1), dark.mul(0.6).add(0.18)).mul(gather).mul(most.mul(0.6).add(0.25)).mul(skyUp.mul(0.55).add(sunL.mul(direct).mul(0.3)).add(uni.glow.mul(0.22)));
      const seams = mix(hue, vec3(1), dark.mul(0.5).add(0.3)).mul(sheets.mul(0.5).add(cracks)).mul(most.mul(0.7).add(0.2))
        .mul(sunL.mul(direct.mul(0.7).add(0.3)).mul(0.75).add(skyUp.mul(0.5)).add(lampK.mul(0.35)));
      const spill = v.vNear.mul(exp(abs(p.y.sub(v.vA.y)).mul(-0.6))).mul(wall).mul(0.2);
      // the foot stands in its neighbours' shade, whatever glows inside
      const foot = mix(float(1), smoothstep(-2.2, 3.4, p.y.sub(v.vA.y)).mul(0.84).add(0.16), wall);
      // the top is the cast skin: worn and lit as a surface, so that the glass is seen to be full
      const crust = mix(c, hue.mul(most.sqrt()), dark.oneMinus().mul(0.25)).mul(swim.mul(0.55).add(grain.mul(0.25)).add(0.55))
        .mul(sunL.mul(max(dot(n, sun), 0).mul(direct).mul(0.7).add(0.08)).add(skyUp.mul(0.6)).add(lampK.mul(0.34)));
      const deepIn = inner.mul(mix(float(0.95), float(0.75), cap)).add(lit).add(seams).mul(foot).toVar();
      const shine = mirror.add(sunL.mul(glint)).add(frosted).add(edge).add(skyBack.mul(bevel).mul(open).mul(0.35));
      const col = mix(deepIn, crust, cap.mul(0.62)).add(skin).add(shine.mul(max(wideOf(raw, vd), cap))).add(spill);
      if (near) return inAir(col, p, V, dist, HAZE);
      const face = faceAt({ c: c.mul(distantShade(r2).div(shadeOf(r2))).toVar(), n: n0, cap, under: v.vA.x, lamp: lampK, direct, open, skyUp, skyIn: skyBack, vd, sun, sunL });
      return inAir(mix(col, face.add(spill), smoothstep(uni.reach.y.mul(0.5), uni.reach.y.mul(0.92), dist)), p, V, dist, HAZE);
    })();
    return m;
  }

  // the land under the field
  const goneNode = Fn(([p]) => {
    const d = p.xz.sub(uni.at.xz);
    const shore = float(1).sub(sst(EDGE[0], EDGE[1], max(abs(d.x).sub(halfX), abs(d.y).sub(halfZ))));
    const r = length(d.div(vec2(halfX, halfZ)));
    const a = uni.front.sub(r.mul(COVER_LAND.rise.spread)).add(0.22);
    const b = uni.leave.sub(r.oneMinus().mul(LEAVE_SPREAD)).sub(0.25);
    return shore.mul(sst(0, 0.45, a)).mul(float(1).sub(sst(0, 0.7, b)));
  });
  const lowered = (y, k) => mix(y, min(y, uni.at.y.sub(COVER_LAND.sunk + 2)), k);
  const sink = {
    vertex(node) {
      const k = goneNode(node).toVar();
      return { position: vec3(node.x, lowered(node.y, k), node.z), weight: varying(k, 'vGone') };
    },
    /** How far something standing at (x, z) on ground of height `foot` moves. */
    ride: (x, z, foot) => lowered(foot, goneNode(vec3(x, foot, z))).sub(foot),
    /** The ground breaks up in light where the ring passes, and is dark once it is under. */
    colour({ col, m }) {
      const edge = m.mul(m.oneMinus()).mul(4);
      return col.mul(m.mul(0.8).oneMinus()).add(mix(u.colA, u.colAccent, 0.5).mul(edge.mul(edge)).mul(0.55));
    },
  };

  return {
    uni,
    sink,
    dyeOf,
    heightAt,
    pixelAt,
    kindAt,
    sunOn,
    sunNode,
    inAir,
    material: (form) => (form === 'far' ? farMaterial() : glassMaterial(form)),
  };
}
