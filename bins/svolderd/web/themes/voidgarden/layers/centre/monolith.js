/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre kind `monolith`: the VU slab. The spectrum is a row of bars of light (36 of them) laid out as a form: a tall
// pane, a low wide strip, a curved ribbon, a ring round the flight line, a cluster of shards or bars standing out of the
// ground (slab-plan.js has the forms, the seeded picks and the timing). The body behind the light is glass (frosted,
// clear or tinted: with the budget's `wfx` it bends the frame behind it through three's viewport texture, one copy of the
// framebuffer a frame; without it, tinted opaque glass) or none (the bars are light in the haze and a thin glowing edge
// draws the form). The size runs from a person's height to a far monolith the air pass fogs (the slab writes depth);
// it stands off the flight line, enters and leaves on the 8-bar grid and morphs between forms while shown. Colours are
// the palette's roles (`u.colA`, `u.colB`, `u.colAccent`).
//
// The music: the bars rise fast and fall slowly (smoothed here from the spectrum's bins), the whole form leans back with
// the bass, a hat flashes glints at some bars' tips, a drop bursts the bars into particles that settle back over two
// bars. Calm, Still and reduced motion: bars with less swing, no lean, no glints, no burst. On water a dim mirrored copy
// hangs under the foot.
//
// The glass reads as glass in both tiers: the bars show through the body (frosted blurs them and scatters their light up
// through the frost, clear keeps them sharp inside a bright Fresnel rim, tinted takes the palette's colour), the body has
// fine detail (a grain, a bevel, a slanted sheen) and, without the frame copy, it is see-through too (blended). The
// reflection is a mirrored dim copy under the foot: in the water the copy below the surface, on dry ground a pool of light
// lying on the ground toward the camera; both fade from the foot.
//
// The frame copy is a texture made outside the material, so it is freed by `free()`, after the compile that reads it
// has settled, and only the glass variant makes one (and only while a body is shown: it is not made for body `none` or
// through the rest). Each variant is built when it is first wanted: the opaque one is never compiled while the glass
// shows. Nothing is hidden with `visible`: a slab at rest draws nothing (its draw range is empty) but stays compiled.
//
// `record(out)` is the centre record the other layers read (halo, land light, lens ring and focus, flash, beacons, the
// VJ's crash): the centre and foot of the form actually drawn and its half-size times the envelope, so 0 through the rest.
//
//   bendOf(nx, ny, x, out)            the screen-space bend of the glass (y down, as `screenUV`), see there
//   monolithKind(ctx)                 the kind `{ name, group, object, build, update, dispose, record, free, adopt }`

import { hashStr } from '../../rng.js';
import { ASKED } from '../../debug.js';
import { easeTo, spotAt } from './flight-spot.js';
import {
  BARS, PARTICLES, FORM_SCALE, burstOffset, burstStart, burstStep, createBurst, createSlab, easeOf, formNow, placeOn,
  slabBar, slabSection, slabStep,
} from './slab-plan.js';

/** The bend's strength: with the face's normal in the view, and with the place across the slab. */
const BEND_NORMAL = 0.045;
const BEND_ACROSS = 0.07;
/** How fast a plan change's offset fades (per second; about a second to nothing). */
const OFFSET_RATE = 3.5;

/** How far a slab's foot sinks into the ground (units). */
const SINK = 0.3;
/** Levels: the bars' floor, the spectrum's weight, and the attack and fall rates (per second). */
const FLOOR = 0.14;
const GAIN = 0.7;
const ATTACK = 28;
const FALL = 3.2;
/** A glint decays by this much per second; the lean is `LEAN` radians at full bass. */
const GLINT_FALL = 3.4;
const LEAN = 0.1;
/** The mirrored copy's strength: on water, and as a pool of light on dry ground. */
const MIRROR = 0.26;
const MIRROR_DRY = 0.16;
/** How fast the mirrored copy fades from the foot (per unit of the bar's height, 0 to 1). */
const MIRROR_FADE = 2.4;
/** The pool on dry ground: its length and its rise, against the form's size, and the lift above the ground (units). */
const POOL_LENGTH = 0.4;
const POOL_RISE = 0.15;
const POOL_LIFT = 0.05;
/** The share of the bars' swing Calm keeps. */
const MOTION_AMP = 0.6;
/** The glow radius the record offers is the form's half-size held to this range (units). */
const GLOW_MIN = 1.5;
const GLOW_MAX = 4.5;
/** The land light sinks this far under the ground as the envelope goes (a light under the ground lights nothing). */
const LIGHT_SINK = 20;

/** The height of the world's floor at (x, z): its own `floorAt` where it has one (underwater's seabed), else the land over the sea. */
const floorOf = (terrain, x, z) => (terrain.floorAt ? terrain.floorAt(x, z) : Math.max(terrain.height(x, z), 0));

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

/** The bend the glass puts on the screen position it samples behind it: `nx`, `ny` the face's normal in view space
 * (y up), `x` the place across the slab (-0.5 to 0.5). The result is in `screenUV` units, whose y runs DOWN, so the
 * view's y is negated: a face tilted to look up samples from above it. Written into `out`. */
export function bendOf(nx, ny, x, out) {
  out.x = nx * BEND_NORMAL + x * BEND_ACROSS;
  out.y = -ny * BEND_NORMAL;
  return out;
}

export const monolithKind = (ctx) => {
  const { T, S, lib, u } = ctx;
  const {
    float, vec2, vec4, mix, exp, abs, pow, smoothstep, sin, fract, clamp: sclamp, dot, uniform, max,
  } = S;
  const object = new T.Group();
  const spot = { x: 0, y: 0, z: 0 };
  const pub = {
    t: 0, sdt: 0, x: 0, y: 0, z: 0, size: 4, bars: 0, last: 0, glints: 0, bursts: 0, scale: 1,
  };
  // what the shader reads
  const U = {
    amt: uniform(0), burst: uniform(0), glint: uniform(0), seed: uniform(0), frost: uniform(0), tint: uniform(0), body: uniform(1),
  };
  let slabs = [];
  let mirror = null;
  // never drawn: the copy below the water is mirrored, so its triangles wind the other way and WebGPU draws them with pipelines
  // of their own, which three lets go when the ground dries and would make again, holding a frame, at the next water. This
  // mesh is compiled wound that way and keeps them
  let turned = null;
  let geometry = null;
  let specks = null;
  const variants = { glass: null, opaque: null };
  // the frame copy's textures (the node's own, and one for each render target it was asked about)
  let copies = null;
  let seenNode = null;
  let state = null;
  let burst = null;
  let first = true;
  let lastTime = null;
  // which variant the slab wears
  let wears = null;
  // the frame copy is wanted this frame (a body is shown), and the draw range is whole
  let copying = true;
  let drawing = true;
  // the budget has been read once
  let budgetSeen = false;
  let ask = null;
  // the form's canonical bounds (written by `layout`), and the record's two points
  const bounds = { x0: 0, x1: 0, y0: 0, y1: 0, z0: 0, z1: 0 };
  const centre = new T.Vector3();
  const foot = new T.Vector3();
  const offset = new T.Vector3(); // a plan change's step carried as an offset that fades
  const placed = new T.Vector3(); // the centre last published
  let placedSet = false;
  let lastPlan = null;
  let glow = 0;
  const form = { a: 'pane', b: 'pane', k: 1 };
  const pa = { x: 0, y: 0, z: 0 };
  const pb = { x: 0, y: 0, z: 0 };
  const corner = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];
  const off = { x: 0, y: 0, z: 0 };
  const levels = new Float32Array(BARS);
  const dummy = new T.Object3D();
  let glint = 0;
  let lean = 0;

  const bandC = (x) => {
    const c = sclamp(x, 0, 1);
    return mix(u.colA, u.colB, c).mul(1.5);
  };
  const hash = (x) => fract(sin(x.mul(12.9898)).mul(43758.5453));
  /** A position or a direction as a node (never a colour: the colours are the palette's roles). */
  const v3 = (x, y, z) => vec4(x, y, z, 0).xyz;

  /** The shading: the bars' light (by the palette's roles), the body behind it and the thin glowing edge. `behind` is what
   * is seen through the slab (a node), null without the frame copy, where the body is blended instead. Returns
   * `{ rgb, a }`. */
  const shade = (behind) => {
    const uvn = S.uv();
    const cell = uvn.x;
    const up = uvn.y;
    const barId = S.attribute('bar', 'float');
    const lev = S.attribute('lev', 'float');
    const wu = S.attribute('wu', 'float');
    const e = smoothstep(0, 1, U.amt);
    const level = lev.mul(e);
    const soft = U.frost;
    const clear = U.body.mul(float(1).sub(U.frost)).mul(float(1).sub(U.tint));
    const across = wu.sub(0.5);
    // the bars: sharp through clear and tinted glass; through frosted glass their edges widen and their light scatters
    // up through the frost (an exponential above the tip)
    const gap = mix(float(0.2), float(0.07), U.body);
    const lo = gap.mul(0.4).mul(float(1).sub(soft));
    const hi = gap.mul(float(1).add(soft.mul(1.4)));
    const bar = smoothstep(lo, hi, cell).mul(smoothstep(lo, hi, float(1).sub(cell)));
    const reach = soft.mul(0.1);
    const fill = float(1).sub(smoothstep(level.sub(0.05).sub(reach), level.add(0.02).add(reach), up));
    const tip = exp(pow(up.sub(level).mul(float(18).div(float(1).add(soft.mul(1.5)))), 2).negate());
    const spark = S.step(0.72, hash(barId.mul(91.3).add(U.seed)));
    const glints = u.colAccent.mul(tip.mul(3.2).add(exp(pow(up.sub(level).mul(5), 2).negate()).mul(0.6))).mul(spark).mul(U.glint);
    const through = bandC(wu).mul(exp(abs(up.sub(level)).mul(-4))).mul(soft.mul(0.22));
    const lit = bandC(wu).mul(fill.mul(0.55).add(tip.mul(1.3))).mul(u.loud.mul(0.5).add(0.8)).add(glints).add(through)
      .mul(bar).mul(float(1).sub(U.burst.mul(0.92)));
    // the body's detail: a Fresnel rim from a normal tilted across the face (a flat quad has none of its own), a bevel
    // line inside the edge, a grain and a slanted sheen
    const n = S.normalView;
    const nf = S.normalize(vec4(n.x.add(across.mul(1.8)), n.y.add(up.sub(0.5).mul(0.9)), n.z, 0).xyz);
    const rim = pow(float(1).sub(abs(dot(nf, S.positionViewDirection))), 2.4);
    const sideD = S.min(wu, float(1).sub(wu));
    const topD = S.min(up, float(1).sub(up));
    const bevel = S.max(float(1).sub(smoothstep(0, 0.03, sideD)), float(1).sub(smoothstep(0, 0.05, topD)));
    const grain = lib.vn(v3(wu.mul(90), up.mul(30), float(0)));
    const streak = pow(max(sin(across.mul(2.2).add(up).mul(5.5).add(1)), 0), 6);
    const sheenCol = mix(u.colA, u.colAccent, 0.35);
    const gloss = sheenCol.mul(rim.mul(float(0.8).add(clear.mul(1.1)))
      .add(bevel.mul(0.5))
      .add(streak.mul(float(0.4).sub(soft.mul(0.25))))
      .add(grain.sub(0.5).mul(soft.mul(0.5).add(0.15))));
    const tintCol = mix(u.colA, u.colB, 0.3);
    const milky = mix(u.colA, u.colB, 0.5).mul(soft.mul(0.12));
    const edgeW = sideD;
    const edgeLine = float(1).sub(smoothstep(0, 0.006, edgeW)).add(float(1).sub(smoothstep(0, 0.012, up))).add(float(1).sub(smoothstep(0, 0.012, float(1).sub(up))).mul(0.6));
    const edge = mix(u.colA, u.colAccent, 0.5).mul(sclamp(edgeLine, 0, 1)).mul(0.9).mul(float(0.35).add(U.body.mul(0.65)));
    let solid;
    let bodyA;
    if (behind) {
      // frosted scatters the sample (the bend itself is in `behind`'s lookup) and whitens; tinted takes the palette's colour
      const frosted = behind.mul(float(1).sub(soft.mul(0.4))).add(milky);
      const toned = mix(frosted, frosted.mul(tintCol).mul(1.6).add(tintCol.mul(0.05)), U.tint);
      solid = toned.mul(0.85).add(gloss);
      bodyA = float(1);
    } else {
      // blended glass: clear a little, frosted more, tinted most of the colour
      solid = gloss.add(milky).add(mix(u.colA, u.colB, 0.5).mul(0.1)).add(tintCol.mul(U.tint.mul(0.22)));
      bodyA = sclamp(float(0.22).add(soft.mul(0.18)).add(U.tint.mul(0.14)).add(rim.mul(0.3)).add(bevel.mul(0.25)), 0, 1);
    }
    const rgb = solid.mul(U.body).add(lit).add(edge);
    const mirrorAmt = S.userData('mirror', 'float');
    const mirrorK = S.select(mirrorAmt.greaterThan(0), mirrorAmt.mul(exp(up.mul(-MIRROR_FADE))), float(1));
    const lum = max(rgb.x, max(rgb.y, rgb.z));
    const lightA = sclamp(lum.mul(1.4), 0, 1);
    const alpha = mix(lightA, S.max(lightA, bodyA), U.body).mul(e).mul(mirrorK);
    return { rgb: lib.finish(rgb, u), a: alpha };
  };

  const finishMaterial = (m, { rgb, a }) => {
    m.colorNode = vec4(rgb, a);
    m.transparent = true;
    m.depthWrite = true;
    m.alphaTest = 0.03;
    m.side = T.DoubleSide;
    return m;
  };

  const makeGlass = () => {
    const m = new T.MeshBasicNodeMaterial();
    // the bend of `bendOf`, in nodes (screenUV's y runs down, the view's up: the y is negated); frosted adds a scatter
    const n = S.normalView;
    const across = S.attribute('wu', 'float').sub(0.5);
    // one hash of both screen coordinates a pixel (a hash of each apart would show as a plaid)
    const sc = S.screenCoordinate;
    const scatter = vec2(lib.h13(v3(sc.x, sc.y, float(0))), lib.h13(v3(sc.x, sc.y, float(41)))).sub(0.5).mul(U.frost.mul(0.012));
    const at = S.screenUV.add(vec2(
      n.x.mul(BEND_NORMAL).add(across.mul(BEND_ACROSS)), n.y.negate().mul(BEND_NORMAL),
    )).add(scatter);
    const seen = S.viewportTexture(at);
    seenNode = seen;
    // this glass's own list: a compile still under way asks for its copy after the glass was let go
    const mine = [seen.defaultFramebuffer];
    copies = mine;
    // the copy of the framebuffer is made only while a body is shown (not for body `none`, not through the rest), and once
    // whatever the state, so the texture the program reads has been made
    const copyBefore = seen.updateBefore.bind(seen);
    let copied = false;
    seen.updateBefore = (frame) => {
      if (!copying && copied) return;
      copied = true;
      copyBefore(frame);
    };
    const original = seen.getTextureForReference.bind(seen);
    seen.getTextureForReference = (reference = null) => {
      const t = original(reference);
      if (!mine.includes(t)) mine.push(t);
      return t;
    };
    return finishMaterial(m, shade(seen.rgb));
  };

  const makeOpaque = () => finishMaterial(new T.MeshBasicNodeMaterial(), shade(null));

  /** Wear the glass variant (`fx` true) or the opaque one; the one let go is disposed, and the frame copy with it. */
  function wear(fx) {
    const name = fx ? 'glass' : 'opaque';
    if (wears === name) return;
    variants[name] ??= fx ? makeGlass() : makeOpaque();
    for (const s of slabs) s.material = variants[name];
    turned.material = variants[name];
    const other = fx ? 'opaque' : 'glass';
    if (variants[other]) {
      variants[other].dispose();
      variants[other] = null;
      if (!fx) free();
    }
    wears = name;
  }

  /** The frame copy's textures freed (nothing when the glass was not worn). */
  function free() {
    if (!copies) return;
    for (const t of copies) t.dispose();
    copies = null;
  }

  /** The point of the blended form at (`t`, `v`), canonical size, into `out`. */
  const at = (t, v, out) => {
    placeOn(form.a, t, v, pa);
    if (form.k >= 1) { out.x = pa.x; out.y = pa.y; out.z = pa.z; return out; }
    placeOn(form.b, t, v, pb);
    out.x = pa.x + (pb.x - pa.x) * form.k;
    out.y = pa.y + (pb.y - pa.y) * form.k;
    out.z = pa.z + (pb.z - pa.z) * form.k;
    return out;
  };

  /** The bars' corners and normals written into the geometry (canonical size). */
  function layout() {
    const P = geometry.attributes.position.array;
    const N = geometry.attributes.normal.array;
    const L = geometry.attributes.lev.array;
    bounds.x0 = bounds.y0 = bounds.z0 = Infinity;
    bounds.x1 = bounds.y1 = bounds.z1 = -Infinity;
    for (let i = 0; i < BARS; i++) {
      const t0 = i / BARS;
      const t1 = (i + 1) / BARS - 1e-5;
      at(t0, 0, corner[0]);
      at(t1, 0, corner[1]);
      at(t1, 1, corner[2]);
      at(t0, 1, corner[3]);
      const ex = corner[1].x - corner[0].x;
      const ey = corner[1].y - corner[0].y;
      const ez = corner[1].z - corner[0].z;
      const fx = corner[3].x - corner[0].x;
      const fy = corner[3].y - corner[0].y;
      const fz = corner[3].z - corner[0].z;
      let nx = ey * fz - ez * fy;
      let ny = ez * fx - ex * fz;
      let nz = ex * fy - ey * fx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      for (let c = 0; c < 4; c++) {
        const k = (i * 4 + c) * 3;
        P[k] = corner[c].x; P[k + 1] = corner[c].y; P[k + 2] = corner[c].z;
        bounds.x0 = Math.min(bounds.x0, corner[c].x); bounds.x1 = Math.max(bounds.x1, corner[c].x);
        bounds.y0 = Math.min(bounds.y0, corner[c].y); bounds.y1 = Math.max(bounds.y1, corner[c].y);
        bounds.z0 = Math.min(bounds.z0, corner[c].z); bounds.z1 = Math.max(bounds.z1, corner[c].z);
        N[k] = nx; N[k + 1] = ny; N[k + 2] = nz;
        L[i * 4 + c] = levels[i];
      }
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.normal.needsUpdate = true;
    geometry.attributes.lev.needsUpdate = true;
  }

  function makeGeometry() {
    const g = new T.BufferGeometry();
    const pos = new Float32Array(BARS * 12);
    const nor = new Float32Array(BARS * 12);
    const uv = new Float32Array(BARS * 8);
    const lev = new Float32Array(BARS * 4);
    const bar = new Float32Array(BARS * 4);
    const wu = new Float32Array(BARS * 4);
    const idx = new Uint16Array(BARS * 6);
    const cu = [0, 1, 1, 0];
    const cv = [0, 0, 1, 1];
    for (let i = 0; i < BARS; i++) {
      for (let c = 0; c < 4; c++) {
        uv[(i * 4 + c) * 2] = cu[c];
        uv[(i * 4 + c) * 2 + 1] = cv[c];
        bar[i * 4 + c] = i;
        wu[i * 4 + c] = (i + cu[c]) / BARS;
      }
      idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    }
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    g.setAttribute('normal', new T.BufferAttribute(nor, 3));
    g.setAttribute('uv', new T.BufferAttribute(uv, 2));
    g.setAttribute('lev', new T.BufferAttribute(lev, 1));
    g.setAttribute('bar', new T.BufferAttribute(bar, 1));
    g.setAttribute('wu', new T.BufferAttribute(wu, 1));
    g.setIndex(new T.BufferAttribute(idx, 1));
    return g;
  }

  /** The bars' smoothed levels from the spectrum's bins (zero bins without a live feed: the floor only). */
  function riseAndFall(bins, sdt, amp) {
    const up = 1 - Math.exp(-sdt * ATTACK);
    const down = 1 - Math.exp(-sdt * FALL);
    for (let i = 0; i < BARS; i++) {
      const f = i / (BARS - 1);
      const raw = bins ? bins[Math.min(63, Math.floor(f * 62.7 + 0.5))] ?? 0 : 0;
      const goal = clamp(FLOOR + 0.03 * Math.sin(f * 19) + raw * GAIN * amp, 0, 1);
      levels[i] += (goal - levels[i]) * (goal > levels[i] ? up : down);
    }
  }

  /** The particles of a burst: each at its bar's top plus its offset. */
  function moveSpecks() {
    if (!specks) return;
    specks.count = burst.on ? PARTICLES : 0;
    if (!burst.on) return;
    for (let i = 0; i < PARTICLES; i++) {
      const b = burst.bar[i];
      at((b + 0.5) / BARS, clamp(levels[b]), off);
      burstOffset(burst, i, pa);
      dummy.position.set(off.x + pa.x, off.y + pa.y, off.z + pa.z);
      const s = 0.012 + 0.016 * burst.hv[i];
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      specks.setMatrixAt(i, dummy.matrix);
    }
    specks.instanceMatrix.needsUpdate = true;
  }

  return {
    name: 'monolith',
    group: 'base',
    object,
    /** What a test reads: the live numbers. */
    probe: () => ({
      slabs, mirror, specks, pub, U, variants, burst, levels, geometry, bounds, get copying() { return copying; }, get seen() { return seenNode; }, get copies() { return copies; }, get state() { return state; }, get wears() { return wears; },
    }),
    build(_ctx, seed) {
      ask = ctx.slabAsk ?? ASKED?.slab ?? null; // `{ form, body }`
      state = createSlab(seed, 0, ask);
      burst = createBurst(hashStr(`slab:${seed}`));
      levels.fill(FLOOR);
      first = true;
      lastTime = null;
      budgetSeen = false;
      glint = 0;
      lean = 0;
      glow = 0;
      placedSet = false;
      lastPlan = null;
      if (!geometry) {
        geometry = makeGeometry();
        for (let i = 0; i < 2; i++) {
          const slab = new T.Mesh(geometry, null);
          slab.frustumCulled = false;
          slab.renderOrder = 5 - i;
          slabs.push(slab);
          object.add(slab);
        }
        turned = new T.Mesh(geometry, null);
        turned.frustumCulled = false;
        turned.scale.y = -1;
        turned.userData.mirror = MIRROR;
        object.add(turned);
        mirror = slabs[1];
        slabs[0].userData.mirror = 0;
        mirror.userData.mirror = MIRROR;
        const pm = new T.MeshBasicNodeMaterial();
        pm.colorNode = vec4(mix(u.colA, u.colAccent, 0.5).mul(2.4), 1);
        pm.opacityNode = U.burst.mul(0.9);
        pm.transparent = true;
        pm.depthWrite = false;
        pm.blending = T.AdditiveBlending;
        specks = new T.InstancedMesh(new T.OctahedronGeometry(1, 0), pm, PARTICLES);
        specks.frustumCulled = false;
        specks.count = 0;
        slabs[0].add(specks);
      }
      wear(ctx.atmo?.wfx !== false);
    },
    /** Resources outside the object's materials that a compile of it reads (the frame copy), for the host to hold. */
    held: () => copies ?? [],
    // the material follows the worlds' effects: a twin made for the other word is made again
    byEffects: true,
    /** Taken as built ahead: the variant is chosen again for the atmosphere the world on show has (the twin chose it for the one
     * then) and the budget now (`effects`). */
    adopt(_ctx, effects = true) {
      wear(effects && ctx.atmo?.wfx !== false);
    },
    update(_ctx, frame) {
      const uu = frame.u ?? {};
      const time = Number.isFinite(uu.time) ? uu.time : 0;
      const sdt = lastTime === null ? 0 : clamp(time - lastTime, 0, 0.25);
      lastTime = time;
      turned.visible = false;
      // the hero builds before the atmosphere, so `ctx.atmo.wfx` can still hold the last visit's value when the slab is
      // worn; the first frame that carries the budget sheds the glass for the opaque slab and never moves back
      if (!budgetSeen && frame.budget) {
        budgetSeen = true;
        if (frame.budget.wfx === false) wear(false);
      }
      // a still is a first frame with no live feed: it shows the slab whole. A live frame whose step is 0 (a bullet, a stutter
      // or a rewind holds the time) holds the slab as it is and still reads the events
      const still = first && !frame.live;
      const snap = first;
      const calm = uu.calm > 0.5 || (uu.light ?? 1) < 1;
      const quiet = calm || still;
      if (first) {
        // the section the run belongs to is known from the first frame
        state.sections = frame.director?.sections ?? 0;
        state.plan = createSlab(state.seed, state.sections, ask).plan;
      }
      first = false;
      const events = frame.events;
      // the sections first: the director pushes a bar's beat before its section, and the lens counts its grid from the
      // entry, so the slab's grid starts on the same bar
      for (let i = 0; events && i < events.length; i++) {
        if (events[i].type === 'section') slabSection(state);
      }
      for (let i = 0; events && i < events.length; i++) {
        const e = events[i];
        if (e.type === 'beat') {
          if (e.beat % 4 === 0) {
            pub.bars++;
            pub.last = slabBar(state);
          }
        } else if (e.type === 'hat') {
          if (!quiet) { glint = Math.min(1, glint + 0.55 + 0.45 * (e.amp ?? 1)); U.seed.value = (U.seed.value + 1.7) % 97; pub.glints++; }
        } else if (e.type === 'section') {
          if (e.section === 'drop' && !quiet && burstStart(burst, frame.director?.bpm ?? frame.bpm ?? 120)) pub.bursts++;
        } else if (e.type === 'vj-part' && e.part === 'drop') {
          if (!quiet && burstStart(burst, frame.director?.bpm ?? frame.bpm ?? 120)) pub.bursts++;
        }
      }
      if (still && state.target === 1) state.amt = 1;
      slabStep(state, sdt);
      burstStep(burst, sdt);
      if (quiet && burst.on) { burst.on = false; burst.env = 0; }
      glint = Math.max(0, glint - sdt * GLINT_FALL);
      if (quiet) glint = 0;
      const amp = calm ? MOTION_AMP : 1;
      if (snap) levels.fill(FLOOR);
      riseAndFall(frame.live?.bins ?? null, snap ? 1 : sdt, amp);
      const plan = state.plan;
      formNow(state, form);
      const size = plan.size * (FORM_SCALE[form.a] + (FORM_SCALE[form.b] - FORM_SCALE[form.a]) * form.k);
      layout();
      moveSpecks();
      const e = easeOf(state.amt);
      U.amt.value = state.amt;
      U.burst.value = burst.env;
      U.glint.value = glint;
      const body = plan.body;
      U.body.value = body === 'none' ? 0 : 1;
      U.frost.value = body === 'frosted' ? 1 : 0;
      U.tint.value = body === 'tinted' ? 1 : 0;
      // nothing is drawn through the rest; the frame copy is made only while a body shows
      const shown = state.amt > 0 || state.target > 0;
      copying = body !== 'none' && state.amt > 0;
      if (shown !== drawing) {
        drawing = shown;
        geometry.setDrawRange(0, shown ? Infinity : 0);
      }
      // the form's place: off the flight line, `ahead` units down it
      const anchorZ = frame.cam.anchorZ ?? frame.cam.z;
      const tube = Boolean(ctx.terrain?.tube);
      const z = anchorZ - plan.ahead;
      spotAt(z, frame.cam, ctx.terrain, spot);
      const x = spot.x + plan.side * (4 + size * 0.55);
      const ground = ctx.terrain && !tube ? floorOf(ctx.terrain, x, spot.z) : 0;
      if (!tube && ctx.terrain) spot.y += floorOf(ctx.terrain, spot.x, spot.z) - spot.ground;
      const ring = form.a === 'ring' || form.b === 'ring';
      let y = tube ? spot.y - size * 0.3 : ground - SINK;
      if (ring) y = Math.max(y, (frame.cam.anchorY ?? frame.cam.y) - size * 0.6 * (form.a === 'ring' ? 1 : form.k));
      pub.y = snap ? y : easeTo(pub.y, y, 1 - Math.exp(-sdt * 1.2));
      pub.x = x;
      pub.z = spot.z;
      pub.scale = size;
      const bass = quiet ? 0 : clamp(uu.bass ?? 0);
      lean += (bass * LEAN - lean) * (snap ? 1 : 1 - Math.exp(-sdt * 6));
      const sway = quiet ? 0 : Math.sin(time * 0.13) * 0.12;
      const main = slabs[0];
      main.scale.set(size, size, size);
      main.position.set(x, pub.y, spot.z);
      main.rotation.set(-lean, plan.yaw + sway, 0);
      // the reflection: on the sea's level a mirrored copy under the foot; on dry ground a pool of the light lying toward the
      // camera (the form laid flat on the ground, its height the pool's length); none where there is no ground
      const wet = !tube && ground <= 0.05 && Boolean(ctx.terrain);
      const dry = !tube && !wet && Boolean(ctx.terrain);
      mirror.userData.mirror = wet ? MIRROR : dry ? MIRROR_DRY : 0;
      mirror.rotation.order = dry ? 'YXZ' : 'XYZ';
      if (dry) {
        mirror.scale.set(size, size * POOL_LENGTH, size * POOL_RISE);
        mirror.position.set(x, ground + POOL_LIFT, spot.z);
        mirror.rotation.set(Math.PI / 2, Math.atan2(frame.cam.x - x, frame.cam.z - spot.z), 0);
      } else {
        mirror.scale.set(size, wet ? -size : 0, size);
        mirror.position.set(x, 2 * ground - pub.y, spot.z);
        mirror.rotation.set(lean, plan.yaw + sway, 0);
      }
      // the record: the centre and the foot of the form drawn (its bounds at this size and place), and its glow radius,
      // 0 through the rest
      main.updateMatrix();
      const cx = (bounds.x0 + bounds.x1) / 2;
      const cz = (bounds.z0 + bounds.z1) / 2;
      centre.set(cx, (bounds.y0 + bounds.y1) / 2, cz).applyMatrix4(main.matrix);
      foot.set(cx, bounds.y0, cz).applyMatrix4(main.matrix);
      // the place never steps: a new appearance's plan lands as an offset from where the record stood, fading over about a
      // second (a lens ring, the grid's rings or a crash under way follow it instead of jumping)
      if (snap || !placedSet) offset.set(0, 0, 0);
      else if (plan !== lastPlan) offset.copy(placed).sub(centre);
      lastPlan = plan;
      offset.multiplyScalar(Math.exp(-sdt * OFFSET_RATE));
      centre.add(offset);
      foot.add(offset);
      placed.copy(centre);
      placedSet = true;
      const half = 0.5 * size * Math.max(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0, bounds.z1 - bounds.z0);
      pub.size = clamp(half, GLOW_MIN, GLOW_MAX);
      glow = pub.size * e;
      foot.y += SINK - (1 - e) * LIGHT_SINK;
      pub.t = frame.t ?? 0;
      pub.sdt = sdt;
    },
    record(out) {
      out.t = pub.t;
      out.sdt = pub.sdt;
      out.at.x = centre.x;
      out.at.y = centre.y;
      out.at.z = centre.z;
      out.at.size = glow;
      out.pos[0] = foot.x;
      out.pos[1] = foot.y;
      out.pos[2] = foot.z;
      out.hs = glow;
      out.form = 0;
      out.swarm = 0;
      out.kick = 0;
      out.lift = 0;
      out.px = 1;
      out.foc = 1;
    },
    dispose(_ctx) {
      for (const s of slabs) object.remove(s);
      if (turned) object.remove(turned);
      turned = null;
      slabs.length = 0;
      slabs = [];
      mirror = null;
      specks?.geometry.dispose();
      specks?.material.dispose();
      specks = null;
      geometry?.dispose();
      geometry = null;
      for (const name of ['glass', 'opaque']) {
        variants[name]?.dispose();
        variants[name] = null;
      }
      wears = null;
    },
    free,
  };
};
