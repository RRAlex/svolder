/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre kind `monolith`: glass that dances with the spectrum in it. 32 thick strips of glass stand as one form or as several
// bodies: a pane, a low strip, a wavy ribbon, a ring round the flight line, six shards, a skyline out of the ground, a pair, a row of
// four, a circle of eight, a tower that wrings to an hourglass, a stair of blades (slab-shape.js). They bend, twist, fold, part and turn
// over on the drum hits, with weight (slab-dance.js); which form comes when, how big and in which glass, the music says
// (slab-plan.js). The glass is frosted, clear or tinted: with the budget's `wfx` it bends the frame behind it through three's viewport
// texture, one copy of the framebuffer a frame; without it, it is blended glass. With the body `none` the light stands alone in the haze.
//
// The light in it: each strip carries its part of the spectrum, drawn as bars from the foot, from the middle, as rising history, as one line,
// or in lamps. The kick's light climbs its body, the snare's opens from the middle, a hat is one strip. The colours are the palette's roles
// (`u.colA`, `u.colB`, `u.colAccent`), all three travelling through the glass. The cut edges carry the light out.
//
// A drop flings the strips and a cloud of splinters apart and slams the strips together as another form. Calm: a third of the movement and
// no flash. Still: a pose. A mirrored dim copy lies under the foot: in water the copy below the surface, on dry ground a pool of
// light toward the camera.
//
// The frame copy is a texture made outside the material, so it is freed by `free()`, after the compile that reads it
// has settled, and only the glass variant makes one (and only while a body is shown: it is not made for body `none` or
// through a rest). Each variant is built when it is first wanted: the opaque one is never compiled while the glass
// shows. Nothing is hidden with `visible`: a body at rest draws nothing (its draw range is empty) but stays compiled.
//
// `record(out)` is the centre record the other layers read (halo, land light, lens ring and focus, flash, beacons, the
// VJ's crash): the centre and foot of the form as it stands, whatever the dance does, and its half-size times the envelope, so 0 through a rest.
//
//   bendOf(nx, ny, x, out)            the screen-space bend of the glass (y down, as `screenUV`), see there
//   monolithKind(ctx)                 the kind `{ name, group, object, build, update, dispose, record, free, adopt }`

import { hashStr } from '../../rng.js';
import { ASKED } from '../../debug.js';
import { createVoices } from './voices.js';
import { recordAt, spotAt } from './flight-spot.js';
import {
  FORM_SCALE, PARTICLES, besideOf, burstOffset, burstStart, burstStep, createBurst, createSlab, easeOf, formNow, slabBar, slabDrop, slabSection, slabStep,
} from './slab-plan.js';
import {
  AT, CAST, COLS, LAGS, LATE, MOST, N, ROWS, blendShapes, bodyOf, createShape, layForm, restBounds,
} from './slab-shape.js';
import {
  FLIGHT, LOOKS, createDance, danceBar, danceDrop, danceStep, heatAt, resetDance,
} from './slab-dance.js';
import { clamp, lerp as easeTo } from '../../num.js';

/** The bend's strength: with the face's normal in the view, and with the place across the slab. */
const BEND_NORMAL = 0.06;
const BEND_ACROSS = 0.05;
/** How far red and blue part in the glass (of the screen). */
const PRISM = 0.0055;
/** How fast a plan change's offset fades (per second; about a second to nothing). */
const OFFSET_RATE = 3.5;

/** How far a foot sinks into the ground (units), and half the glass's thickness (canonical units). */
const SINK = 0.3;
const THICK = 0.013;
/** Levels: the bars' floor, the spectrum's weight, and the attack and fall rates (per second). */
const FLOOR = 0.1;
const GAIN = 0.86;
const ATTACK = 34;
const FALL = 4.6;
/** What a strip calls loud follows its own part of the sound: how fast it forgets (a second), and the least span it is drawn over. */
const FORGET = 0.11;
const LEAST = 0.16;
/** A peak mark falls by this much a second. */
const PEAK_FALL = 0.55;
/** The history that rises through the glass: how many moments, seconds between two, and the share of them a strip's height shows. */
const PAST = 40;
const PAST_S = 0.045;
/** The mirrored copy's strength: on water, and as a pool of light on dry ground. */
const MIRROR = 0.26;
const MIRROR_DRY = 0.16;
/** How fast the mirrored copy fades from the foot (per unit of the bar's height, 0 to 1). */
const MIRROR_FADE = 2.4;
/** The pool on dry ground: its length and its rise, against the form's size, and the lift above the ground (units). */
const POOL_LENGTH = 0.4;
const POOL_RISE = 0.15;
const POOL_LIFT = 0.05;
/** The share of the movement Calm keeps. */
const CALM = 0.33;
/** The glow radius the record offers is the form's half-size held to this range (units). */
const GLOW_MIN = 1.5;
const GLOW_MAX = 4.5;
/** The land light sinks this far under the ground as the envelope goes (a light under the ground lights nothing). */
const LIGHT_SINK = 20;
/** In a room the body is as big as the room lets it be: against the half height and the half width the camera roams. */
const ROOM_HIGH = 2;
const ROOM_WIDE = 2.4;

/** The height of the world's floor at (x, z): its own `floorAt` where it has one (underwater's seabed), else the land over the sea. */
const floorOf = (terrain, x, z) => (terrain.floorAt ? terrain.floorAt(x, z) : Math.max(terrain.height(x, z), 0));

/** The bend the glass puts on the screen position it samples behind it: `nx`, `ny` the face's normal in view space
 * (y up), `x` the place across the slab (-0.5 to 0.5). The result is in `screenUV` units, whose y runs DOWN, so the
 * view's y is negated: a face tilted to look up samples from above it. Written into `out`. */
export function bendOf(nx, ny, x, out) {
  out.x = nx * BEND_NORMAL + x * BEND_ACROSS;
  out.y = -ny * BEND_NORMAL;
  return out;
}

const nothing = () => {};
const SIDES = Object.freeze(['x0', 'x1', 'y0', 'y1', 'z0', 'z1']);

export const monolithKind = (ctx) => {
  const { T, S, lib } = ctx;
  const u = ctx.u.to?.hero ?? ctx.u; // its cable's levels (layers.js)
  const {
    float, vec2, vec4, mix, exp, abs, pow, smoothstep, fract, floor, clamp: sclamp, dot, uniform, max, min,
  } = S;
  const object = new T.Group();
  const spot = { x: 0, y: 0, z: 0 };
  const pub = {
    t: 0, sdt: 0, x: 0, y: 0, z: 0, size: 4, bars: 0, last: 0, glints: 0, bursts: 0, scale: 1, figure: '', look: '', form: '',
  };
  // what the shader reads
  const U = {
    amt: uniform(0), burst: uniform(0), glow: uniform(1), flow: uniform(0), look: uniform(new T.Vector4(1, 0, 0, 0)), lamps: uniform(0), frost: uniform(0), tint: uniform(0), body: uniform(1),
  };
  let slabs = [];
  // the copy on the ground: mirrored in one axis always (by its height on water, by its depth laid on dry ground), so its triangles
  // wind the same way throughout. A mesh whose winding changes takes other pipelines on WebGPU, made while the frame waits
  let mirror = null;
  let geometry = null;
  let specks = null;
  const variants = { glass: null, opaque: null };
  // the frame copy's textures (the node's own, and one for each render target it was asked about)
  let copies = null;
  let seenNode = null;
  let state = null;
  let burst = null;
  let dance = null;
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
  // the box of the form as it stands (canonical size), and the record's two points
  const bounds = { x0: 0, x1: 0, y0: 0, y1: 0, z0: 0, z1: 0 };
  const centre = new T.Vector3();
  const foot = new T.Vector3();
  const offset = new T.Vector3(); // a plan change's step carried as an offset that fades
  const placed = new T.Vector3(); // the centre last published
  let placedSet = false;
  let lastPlan = null;
  let glow = 0;
  const form = { a: 'pane', b: 'pane', k: 1 };
  const shapeA = createShape();
  const shapeB = createShape();
  const shapeM = createShape();
  let shape = shapeB;
  const pa = { x: 0, y: 0, z: 0 };
  const heat = [0, 0, 0];
  const levels = new Float32Array(COLS);
  const most = new Float32Array(COLS).fill(LEAST);
  const least = new Float32Array(COLS);
  const peaks = new Float32Array(COLS);
  const past = new Float32Array(PAST * COLS);
  let pastAt = 0;
  let pastOn = 0;
  const lift = new Float32Array(COLS); // how far a strip stands over the ground under the middle
  const look = new Float32Array(5).fill(0);
  const dummy = new T.Object3D();
  const heard = { mood: null, part: 'quiet' };
  let dropNo = -1;

  /** A position or a direction as a node (never a colour: the colours are the palette's roles). */
  const v3 = (x, y, z) => vec4(x, y, z, 0).xyz;
  // the lights in the glass
  const { lights, tune, hue } = createVoices(T, S, u);

  /** The shading: the spectrum's light, the glass behind it and its lit edges. `look2` samples the frame behind at an offset from
   * where it is looked through (a function), null without the frame copy, where the body is blended instead. Returns `{ rgb, a }`. */
  const shade = (look2) => {
    const uvn = S.uv();
    const cell = uvn.x;
    const up = uvn.y;
    const aB = S.attribute('aB', 'vec4');
    const aL = S.attribute('aL', 'vec4');
    const aH = S.attribute('aH', 'vec4').xyz;
    const wu = aB.x;
    const cut = aB.z; // a cut edge, not a face
    const free = aB.w;
    const e = smoothstep(0, 0.35, U.amt);
    const soft = U.frost;
    const clear = U.body.mul(float(1).sub(U.frost)).mul(float(1).sub(U.tint));
    const [, litB, litC] = lights;

    const n = S.normalView;
    const v = S.positionViewDirection;
    // hand-made glass: never quite flat
    const wob = lib.vn(v3(wu.mul(7), up.mul(5), aB.y.mul(free).mul(40))).sub(0.5);
    const nf = S.normalize(n.add(v3(wob.mul(0.09), wob.mul(0.07), float(0)))).toVar();
    const facing = abs(dot(nf, v)).toVar();
    const fres = pow(float(1).sub(facing), 3).mul(0.9).add(0.05).toVar();

    // the light sits inside the glass: seen at a slant it shifts across the strip
    const deep = cell.sub(0.5).add(n.x.mul(0.22).mul(float(1).sub(cut))).toVar();
    const blur = soft.mul(0.05).toVar();
    // lamps: the height in steps, dark lines between them
    const steps = float(18);
    const inLamp = fract(up.mul(steps));
    const lampLine = mix(float(1), smoothstep(0.04, 0.2, inLamp).mul(float(1).sub(smoothstep(0.8, 0.96, inLamp))), U.lamps);
    const y = mix(up, floor(up.mul(steps)).add(0.5).div(steps), U.lamps).toVar();
    const lev = aL.x;
    const out = abs(y.sub(0.5)).mul(2);
    const fillOf = (at, to) => float(1).sub(smoothstep(to.sub(0.012).sub(blur), to.add(0.012).add(blur), at));
    const tipOf = (at, to, w) => exp(at.sub(to).mul(float(w).div(float(1).add(soft.mul(1.5)))).pow2().negate());
    const bars = fillOf(y, lev).mul(pow(sclamp(y.div(max(lev, 0.05)), 0, 1), 1.8).mul(0.68).add(0.05)).add(tipOf(up, lev, 34).mul(0.75));
    const middle = fillOf(out, lev).mul(pow(sclamp(out.div(max(lev, 0.05)), 0, 1), 1.8).mul(0.66).add(0.06)).add(tipOf(out, lev, 26).mul(0.7));
    const rising = pow(sclamp(aL.w, 0, 1), 2.6).mul(1.25);
    const line = tipOf(up, aL.y, 60).mul(1.5).add(tipOf(up, aL.y, 8).mul(0.22)).add(fillOf(up, aL.y).mul(0.05));
    const peak = tipOf(up, aL.z, 80).mul(U.look.x).mul(0.55);
    const drawn = bars.mul(U.look.x).add(middle.mul(U.look.y)).add(rising.mul(U.look.z)).add(line.mul(U.look.w)).add(peak).mul(lampLine).toVar();
    // a strip's light has a hot core; a line runs through all of them without a gap
    const gapW = mix(float(0.42), float(0.5), max(soft, U.look.w));
    const inside = float(1).sub(smoothstep(gapW.sub(0.1), gapW.add(0.02), abs(deep)));
    const core = mix(exp(deep.mul(deep).mul(-9)).mul(0.9).add(0.3), float(1), U.look.w).mul(mix(inside, float(1), U.look.w));
    // three colours, on their way up and through it
    const where = aB.y.mul(0.9).add(up.mul(0.22)).sub(U.flow).toVar();
    const tone = hue(where).toVar();
    const next = hue(where.add(0.34)).toVar();
    const kick = aH.x; const snare = aH.y; const hat = aH.z;
    const flash = next.mul(kick.mul(1.1)).add(litC.mul(snare.mul(1))).add(mix(tone, litC, 0.5).mul(hat.mul(0.9))).toVar();
    const loud = u.loud.mul(0.4).add(0.8);
    const lit = tone.mul(drawn).mul(0.88).mul(loud).add(flash.mul(exp(deep.mul(deep).mul(-5)).mul(0.75).add(0.15))).mul(core).mul(U.glow).toVar();

    // the studio round it: soft boxes of light in the palette's colours, that sweep over the faces as they turn
    const r = S.reflect(v.negate(), nf).toVar();
    const box = (x, lo, hi, s) => smoothstep(float(lo - s), float(lo + s), x).mul(float(1).sub(smoothstep(float(hi - s), float(hi + s), x)));
    const over = box(r.y, 0.38, 0.72, 0.05).mul(box(r.x, -0.55, 0.62, 0.12));
    const left = box(r.x, -0.78, -0.62, 0.03).mul(box(r.y, -0.5, 0.75, 0.15));
    const right = box(r.x, 0.5, 0.86, 0.05).mul(box(r.y, -0.3, 0.3, 0.1));
    const studio = mix(u.colA, u.colAccent, 0.4).mul(over).add(litB.mul(left.mul(1.3))).add(litC.mul(right.mul(0.7))).mul(loud.mul(0.4)).mul(U.glow.mul(0.7).add(0.3));
    const gloss = studio.mul(float(1).sub(soft.mul(0.55))).mul(fres.mul(1.6).add(0.32)).toVar();

    // the edges: bright where a strip stands free, along its ends, and through the cut sides
    const side = min(cell, float(1).sub(cell));
    const end = min(up, float(1).sub(up));
    const bevel = float(1).sub(smoothstep(0.02, 0.1, side)).mul(free).mul(float(1).sub(cut));
    const rim = float(1).sub(smoothstep(0, 0.008, end));
    const edge = tone.mul(max(bevel.mul(0.5), rim.mul(0.7))).mul(float(0.3).add(drawn.mul(0.5))).add(flash.mul(bevel.add(rim).mul(0.35)));
    const side2 = tone.mul(float(0.1).add(drawn.mul(0.85))).add(flash.mul(0.7)).mul(U.glow);

    const grain = lib.vn(v3(wu.mul(90), up.mul(60), float(0))).sub(0.5).mul(soft.mul(0.16));
    const tintCol = mix(u.colA, u.colB, smoothstep(0.1, 0.9, up));
    let solid;
    let bodyA;
    if (look2) {
      // red and blue bend apart; what is met at a slant is mirrored
      const part = nf.xy.mul(PRISM).add(vec2(PRISM * 0.6, 0)).toVar();
      const bent = vec4(look2(part).x, look2(null).y, look2(part.negate()).z, 1).xyz.toVar();
      const mirrored = look2(vec2(r.x.mul(0.22), r.y.mul(-0.22)));
      const dim = bent.mul(float(0.4).sub(soft.mul(0.06))).add(mix(u.colA, u.colB, 0.5).mul(soft.mul(0.07).add(grain.mul(0.3))));
      const toned = mix(dim, dim.mul(tintCol).mul(1.7).add(tintCol.mul(0.04)), U.tint);
      solid = mix(toned, mirrored.mul(1.1), sclamp(fres, 0, 0.7)).add(gloss);
      bodyA = float(1);
    } else {
      // blended glass: clear a little, frosted more, tinted most of the colour
      solid = gloss.add(mix(u.colA, u.colB, 0.5).mul(soft.mul(0.1).add(0.05).add(grain.mul(0.4)))).add(tintCol.mul(U.tint.mul(0.14)));
      bodyA = sclamp(float(0.24).add(soft.mul(0.2)).add(U.tint.mul(0.14)).add(fres.mul(0.5)).add(clear.mul(0.02)), 0, 1);
    }
    const face = solid.mul(U.body).add(lit).add(edge);
    const rgb = mix(face, solid.mul(U.body.mul(0.5)).add(side2), cut);
    const mirrorAmt = S.userData('mirror', 'float');
    const mirrorK = S.select(mirrorAmt.greaterThan(0), mirrorAmt.mul(exp(up.mul(-MIRROR_FADE))), float(1));
    const lum = max(rgb.x, max(rgb.y, rgb.z));
    const lightA = sclamp(lum.mul(1.4), 0, 1);
    const alpha = mix(lightA, max(lightA, bodyA), U.body).mul(e).mul(mirrorK);
    return { rgb: lib.finish(rgb, u), a: alpha };
  };

  const finishMaterial = (m, { rgb, a }) => {
    m.colorNode = vec4(rgb, a);
    m.transparent = true;
    m.depthWrite = true;
    m.alphaTest = 0.03;
    m.side = T.FrontSide;
    return m;
  };

  const makeGlass = () => {
    const m = new T.MeshBasicNodeMaterial();
    // the bend of `bendOf`, in nodes (screenUV's y runs down, the view's up: the y is negated); frosted adds a scatter
    const n = S.normalView;
    const across = S.attribute('aB', 'vec4').x.sub(0.5);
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
    // the same copy looked at a little beside: it is made once, and its textures are the first one's
    const beside = (by) => {
      if (by === null) return seen.rgb;
      const other = seen.sample(at.add(by));
      other.updateBeforeType = 'none';
      other.updateBefore = nothing;
      other.getTextureForReference = seen.getTextureForReference;
      return other.rgb;
    };
    return finishMaterial(m, shade(beside));
  };

  const makeOpaque = () => finishMaterial(new T.MeshBasicNodeMaterial(), shade(null));

  /** Wear the glass variant (`fx` true) or the opaque one; the one let go is disposed, and the frame copy with it. */
  function wear(fx) {
    const name = fx ? 'glass' : 'opaque';
    if (wears === name) return;
    variants[name] ??= fx ? makeGlass() : makeOpaque();
    for (const s of slabs) s.material = variants[name];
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

  const RING = 8; // the corners of a strip's cross-section, two for each of its four sides
  const CAPS = 8; // and those of its two ends
  const STRIP = (ROWS + 1) * RING + CAPS;

  function makeGeometry() {
    const g = new T.BufferGeometry();
    const count = COLS * STRIP;
    const uv = new Float32Array(count * 2);
    const idx = [];
    const cells = [0, 1, 0, 1, 1, 0, 1, 0]; // front left, front right; right front, right back; back right, back left; left back, left front
    for (let j = 0; j < COLS; j++) {
      const at = j * STRIP;
      for (let i = 0; i <= ROWS; i++) {
        for (let c = 0; c < RING; c++) {
          uv[(at + i * RING + c) * 2] = cells[c];
          uv[(at + i * RING + c) * 2 + 1] = i / ROWS;
          if (i < ROWS && c % 2 === 0) {
            const a = at + i * RING + c;
            idx.push(a, a + 1, a + 1 + RING, a, a + 1 + RING, a + RING);
          }
        }
      }
      const cap = at + (ROWS + 1) * RING;
      for (let c = 0; c < CAPS; c++) { uv[(cap + c) * 2] = c % 4 === 1 || c % 4 === 2 ? 1 : 0; uv[(cap + c) * 2 + 1] = c < 4 ? 1 : 0; }
      idx.push(cap, cap + 1, cap + 2, cap, cap + 2, cap + 3, cap + 4, cap + 6, cap + 5, cap + 4, cap + 7, cap + 6);
    }
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('normal', new T.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('uv', new T.BufferAttribute(uv, 2));
    g.setAttribute('aB', new T.BufferAttribute(new Float32Array(count * 4), 4));
    g.setAttribute('aL', new T.BufferAttribute(new Float32Array(count * 4), 4));
    g.setAttribute('aH', new T.BufferAttribute(new Float32Array(count * 4), 4));
    g.setIndex(new T.BufferAttribute(new Uint16Array(idx), 1));
    return g;
  }

  /** The history's value of strip `j` at the height `v`. */
  const pastOf = (j, v) => {
    const f = v * (PAST - 3) + pastOn / PAST_S;
    const i = Math.floor(f);
    const a = past[((pastAt - i + PAST * 2) % PAST) * COLS + j];
    return a + (past[((pastAt - i - 1 + PAST * 2) % PAST) * COLS + j] - a) * (f - i);
  };

  /** The strips' surfaces written into the geometry (canonical size): faces, cut sides and ends, their normals and what the light needs. */
  function layout() {
    const P = geometry.attributes.position.array;
    const Q = geometry.attributes.normal.array;
    const B = geometry.attributes.aB.array;
    const L = geometry.attributes.aL.array;
    const H = geometry.attributes.aH.array;
    const { p, r, w, wu, open, wd } = shape;
    const name = form.k < 0.5 ? form.a : form.b;
    for (let j = 0; j < COLS; j++) {
      const own = open[j];
      const mine = bodyOf(name, j);
      const hasLeft = j > 0 && bodyOf(name, j - 1) === mine;
      const hasRight = j < COLS - 1 && bodyOf(name, j + 1) === mine;
      // a side is drawn where it can be seen: at the body's edge, or where the strips stand apart
      const cutLeft = hasLeft && own < 0.03 ? 0 : 1;
      const cutRight = hasRight && own < 0.03 ? 0 : 1;
      const lev = levels[j];
      const levLeft = hasLeft ? (lev + levels[j - 1]) / 2 : lev;
      const levRight = hasRight ? (lev + levels[j + 1]) / 2 : lev;
      const half = w[j];
      const thick = THICK * (0.6 + 0.4 * own);
      const at = j * STRIP;
      for (let i = 0; i <= ROWS; i++) {
        const k = (j * (ROWS + 1) + i) * 3;
        const ka = i > 0 ? k - 3 : k;
        const kb = i < ROWS ? k + 3 : k;
        let tx = p[kb] - p[ka]; let ty = p[kb + 1] - p[ka + 1]; let tz = p[kb + 2] - p[ka + 2];
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl; ty /= tl; tz /= tl;
        const rx = r[k]; const ry = r[k + 1]; const rz = r[k + 2];
        let nx = ry * tz - rz * ty; let ny = rz * tx - rx * tz; let nz = rx * ty - ry * tx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        const v = i / ROWS;
        const was = pastOf(j, v);
        heatAt(dance, name, j, v, heat);
        const y = p[k + 1] + lift[j];
        for (let c = 0; c < RING; c++) {
          const o = at + i * RING + c;
          // which corner: across -1 or 1, through -1 or 1
          const isSide = c === 2 || c === 3 || c > 5;
          let ax = c === 1 || c === 2 || c === 3 || c === 4 ? half : -half;
          let az = c < 3 || c === 7 ? thick : -thick;
          if (isSide && !(c < 4 ? cutRight : cutLeft)) az = 0;
          const o3 = o * 3;
          P[o3] = p[k] + rx * ax + nx * az; P[o3 + 1] = y + ry * ax + ny * az; P[o3 + 2] = p[k + 2] + rz * ax + nz * az;
          if (isSide) { ax = c < 4 ? 1 : -1; Q[o3] = rx * ax; Q[o3 + 1] = ry * ax; Q[o3 + 2] = rz * ax; } else { az = c < 2 ? 1 : -1; Q[o3] = nx * az; Q[o3 + 1] = ny * az; Q[o3 + 2] = nz * az; }
          const right = c === 1 || c === 2 || c === 3 || c === 4;
          const o4 = o * 4;
          B[o4] = wu[j] + (right ? 0.5 : -0.5) * wd[j]; B[o4 + 1] = j / COLS; B[o4 + 2] = isSide ? 1 : 0; B[o4 + 3] = own;
          L[o4] = lev; L[o4 + 1] = right ? levRight : levLeft; L[o4 + 2] = peaks[j]; L[o4 + 3] = was;
          H[o4] = heat[0]; H[o4 + 1] = heat[1]; H[o4 + 2] = heat[2];
        }
        if (i === 0 || i === ROWS) {
          const cap = at + (ROWS + 1) * RING + (i === ROWS ? 0 : 4);
          const s = i === ROWS ? 1 : -1;
          for (let c = 0; c < 4; c++) {
            const o = cap + c;
            const ax = c === 1 || c === 2 ? half : -half;
            const az = c < 2 ? thick : -thick;
            const o3 = o * 3; const o4 = o * 4;
            P[o3] = p[k] + rx * ax + nx * az; P[o3 + 1] = y + ry * ax + ny * az; P[o3 + 2] = p[k + 2] + rz * ax + nz * az;
            Q[o3] = tx * s; Q[o3 + 1] = ty * s; Q[o3 + 2] = tz * s;
            B[o4] = wu[j]; B[o4 + 1] = j / COLS; B[o4 + 2] = 1; B[o4 + 3] = own;
            L[o4] = lev; L[o4 + 1] = lev; L[o4 + 2] = peaks[j]; L[o4 + 3] = was;
            H[o4] = heat[0]; H[o4 + 1] = heat[1]; H[o4 + 2] = heat[2];
          }
        }
      }
    }
    for (const a of ['position', 'normal', 'aB', 'aL', 'aH']) geometry.attributes[a].needsUpdate = true;
  }

  /** The strips' levels from the spectrum's bins: each against what its own part of the sound has been lately, so quiet highs dance as the
   * bass does (zero bins without a live feed: the floor only). */
  function riseAndFall(bins, sdt, amp, sure) {
    const up = 1 - Math.exp(-sdt * ATTACK);
    const down = 1 - Math.exp(-sdt * FALL);
    for (let i = 0; i < COLS; i++) {
      const f = i / (COLS - 1);
      const raw = bins ? bins[Math.min(63, Math.floor(f * 58 + 1.5))] ?? 0 : 0;
      most[i] = Math.max(raw, most[i] + (LEAST - most[i]) * Math.min(1, FORGET * sdt));
      least[i] = Math.min(raw, least[i] + (raw - least[i]) * Math.min(1, FORGET * 1.5 * sdt));
      const span = Math.max(LEAST, most[i] - least[i] * 0.8);
      const x = clamp((raw - least[i] * 0.8) / span);
      const goal = clamp(FLOOR + 0.02 * Math.sin(f * 19) + x ** 1.35 * GAIN * sure * amp, 0, 1);
      levels[i] += (goal - levels[i]) * (goal > levels[i] ? up : down);
      peaks[i] = Math.max(levels[i], peaks[i] - sdt * PEAK_FALL);
    }
    pastOn += sdt;
    while (pastOn >= PAST_S) {
      pastOn -= PAST_S;
      pastAt = (pastAt + 1) % PAST;
      past.set(levels, pastAt * COLS);
    }
    dance.level.set(levels);
  }

  /** The splinters of a burst: each at its strip plus its offset, turning as it flies. */
  function moveSpecks() {
    if (!specks) return;
    specks.count = burst.on ? PARTICLES : 0;
    if (!burst.on) return;
    for (let i = 0; i < PARTICLES; i++) {
      const at = (burst.bar[i] * (ROWS + 1) + (i % (ROWS + 1))) * 3;
      burstOffset(burst, i, pa);
      dummy.position.set(shape.p[at] + pa.x, shape.p[at + 1] + pa.y, shape.p[at + 2] + pa.z);
      const s = 0.4 + 0.9 * burst.hv[i];
      dummy.scale.set(0.006 * s, 0.05 * s, 0.0025);
      dummy.rotation.set(i + burst.t * 5 * burst.hv[i], i * 2.4 + burst.t * 3, i * 1.7 + burst.t * 4);
      dummy.updateMatrix();
      specks.setMatrixAt(i, dummy.matrix);
    }
    specks.instanceMatrix.needsUpdate = true;
  }

  /** The form in the pose of the moment, and between two forms the way from one to the other. */
  function pose() {
    shape = layForm(form.b, dance, shapeB);
    if (form.k < 1) shape = blendShapes(layForm(form.a, dance, shapeA), shapeB, form.k, shapeM);
    const a = restBounds(form.a);
    const b = restBounds(form.b);
    const k = easeOf(form.k);
    for (const side of SIDES) bounds[side] = a[side] + (b[side] - a[side]) * k;
  }

  /** A pose for a picture that does not move: a little turned, wrung and open. */
  function sit(seed) {
    resetDance(dance);
    const s = hashStr(`slab-still:${seed}`) % 2 ? 1 : -1;
    const n = CAST[form.b];
    for (let b = 0; b < n; b++) {
      const at = b * N;
      const way = b % 2 ? -s : s;
      dance.x[at + AT.turn] = 0.35 * way; dance.x[at + AT.twist] = 0.7 * way; dance.x[at + AT.bend] = 0.3 * way; dance.x[at + AT.louvre] = 0.3;
      for (let f = 0; f < LATE.length; f++) dance.lag.fill(dance.x[at + LATE[f]], (f * MOST + b) * LAGS, (f * MOST + b + 1) * LAGS);
    }
    dance.louvre.fill(0.3);
    for (let j = 0; j < COLS; j++) dance.level[j] = levels[j] = peaks[j] = 0.3 + 0.35 * Math.abs(Math.sin(j * 0.7 + seed)) * (1 - 0.4 * (j / COLS));
    for (let i = 0; i < PAST; i++) for (let j = 0; j < COLS; j++) past[i * COLS + j] = levels[(j + i * 3) % COLS];
  }

  /** How far each strip's ground lies over or under the middle's: a wide form, or one of many bodies, stands on the land as it is. */
  function stand(size, main, ground, sdt, snap) {
    const wide = bounds.x1 - bounds.x0 > 1.3 && ground !== null;
    const c = Math.cos(main.rotation.y);
    const s = Math.sin(main.rotation.y);
    const n = CAST[form.b];
    const step = COLS / Math.max(n, 8);
    const ease3 = snap ? 1 : 1 - Math.exp(-sdt * 3);
    let from = 0;
    let to = 0;
    let gone = -1;
    for (let j = 0; j < COLS; j++) {
      let goal = 0;
      if (wide) {
        const group = Math.floor(j / step);
        if (group !== gone) {
          gone = group;
          from = gone > 0 ? to : under(Math.floor((group + 0.5) * step), size, main, c, s, ground);
          to = n > 1 ? under(Math.floor((group + 0.5) * step), size, main, c, s, ground) : under(Math.min(COLS - 1, Math.floor((group + 1.5) * step)), size, main, c, s, ground);
          if (n > 1) from = to;
        }
        goal = from + (to - from) * ((j % step) / step);
      }
      lift[j] += (goal - lift[j]) * ease3;
    }
  }
  function under(j, size, main, c, s, ground) {
    const at = j * (ROWS + 1) * 3;
    const x = shape.p[at] * size;
    const z = shape.p[at + 2] * size;
    let y = floorOf(ctx.terrain, main.position.x + x * c + z * s, main.position.z + z * c - x * s);
    if (ctx.melt?.lifting) y = ctx.melt.lift(main.position.x + x * c + z * s, main.position.z + z * c - x * s, y);
    return clamp((y - ground) / size, -0.35, 0.35);
  }

  /** What the drawing and the shape show of the dance: the look, the colours' way, the breath's dark. */
  function wearDance(score, body) {
    const k = easeOf(dance.lookAt);
    const a = LOOKS[dance.lookWas].w;
    const b = LOOKS[dance.look].w;
    for (let i = 0; i < 5; i++) look[i] = a[i] + (b[i] - a[i]) * k;
    U.look.value.set(look[0], look[1], look[2], look[3]);
    U.lamps.value = look[4];
    U.flow.value = dance.flow;
    U.glow.value = 1 - 0.9 * clamp(score?.breath ?? 0);
    U.body.value = body === 'none' ? 0 : 1;
    U.frost.value = body === 'frosted' ? 1 : 0;
    U.tint.value = body === 'tinted' ? 1 : 0;
  }

  /** What the song is like now, for the choices. */
  function hearSong(score) {
    heard.mood = score?.mood ?? null;
    heard.part = score?.part ?? 'quiet';
    return heard;
  }

  return {
    name: 'monolith',
    group: 'base',
    object,
    /** What a test reads: the live numbers. */
    probe: () => ({
      slabs, mirror, specks, pub, U, variants, burst, levels, geometry, bounds, dance, form, get shape() { return shape; }, get copying() { return copying; }, get seen() { return seenNode; }, get copies() { return copies; }, get state() { return state; }, get wears() { return wears; },
    }),
    build(_ctx, seed) {
      ask = ctx.slabAsk ?? ASKED?.slab ?? null; // `{ form, body, move }`
      state = createSlab(seed, 0, ask, hearSong(ctx.score));
      burst = createBurst(hashStr(`slab:${seed}`));
      dance = createDance(seed);
      levels.fill(FLOOR);
      peaks.fill(FLOOR);
      past.fill(FLOOR);
      most.fill(LEAST);
      least.fill(0);
      lift.fill(0);
      first = true;
      lastTime = null;
      budgetSeen = false;
      dropNo = -1;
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
        mirror = slabs[1];
        mirror.scale.y = -1;
        slabs[0].userData.mirror = 0;
        mirror.userData.mirror = MIRROR;
        const pm = new T.MeshBasicNodeMaterial();
        // (a splinter flashes as it turns)
        const glance = pow(abs(dot(S.normalView, S.positionViewDirection)), 6);
        pm.colorNode = vec4(mix(u.colB, u.colAccent, glance).mul(glance.mul(3.2).add(0.35)), 1);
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
      // the hero builds before the atmosphere, so `ctx.atmo.wfx` can still hold the last visit's value when the slab is
      // worn; the first frame that carries the budget sheds the glass for the opaque slab and never moves back
      if (!budgetSeen && frame.budget) {
        budgetSeen = true;
        if (frame.budget.wfx === false) wear(false);
      }
      // a still is a first frame with no live feed: it shows the body whole, in a pose. A live frame whose step is 0 (a bullet, a stutter
      // or a rewind holds the time) holds the body as it is and still reads the events
      const still = first && !frame.live;
      const snap = first;
      const calm = uu.calm > 0.5 || (uu.light ?? 1) < 1;
      const score = ctx.score ?? null;
      hearSong(score);
      if (first) {
        // the section the run belongs to is known from the first frame
        state = createSlab(state.seed, frame.director?.sections ?? 0, ask, heard);
        dance.form = state.form;
        dance.part = heard.part;
        dropNo = score?.drop.no ?? 0;
      }
      first = false;
      const events = frame.events;
      // the sections first: the director pushes a bar's beat before its section, and the lens counts its grid from the
      // entry, so the slab's grid starts on the same bar
      let hit = score !== null && score.drop.no !== dropNo;
      if (hit) dropNo = score.drop.no;
      for (let i = 0; events && i < events.length; i++) {
        if (events[i].type === 'section') { slabSection(state); if (score === null && events[i].section === 'drop') hit = true; }
        if (events[i].type === 'vj-part' && events[i].part === 'drop') hit = true;
      }
      for (let i = 0; events && i < events.length; i++) {
        if (events[i].type === 'beat' && events[i].beat % 4 === 0) {
          pub.bars++;
          pub.last = slabBar(state, heard);
          danceBar(dance, state.form, score);
        } else if (events[i].type === 'hat' && !calm) pub.glints++;
      }
      if (hit) {
        pub.last = slabDrop(state, heard, FLIGHT / dance.bps);
        danceDrop(dance, state.form, score);
        if (!calm && !still && burstStart(burst, frame.director?.bpm ?? frame.bpm ?? 120)) pub.bursts++;
      }
      if (ask?.move) dance.figure = ask.move;
      if (still && state.target === 1) state.amt = 1;
      slabStep(state, sdt);
      burstStep(burst, sdt);
      if (calm && burst.on) { burst.on = false; burst.env = 0; }
      formNow(state, form);
      if (still) sit(state.seed);
      else {
        if (snap) resetDance(dance);
        dance.open = easeOf(state.amt);
        if (state.amt === 0) for (let b = 0; b < MOST; b++) dance.x[b * N + AT.tall] = 0.04;
        riseAndFall(frame.live?.bins ?? null, sdt, calm ? 0.6 : 1, clamp(0.35 + (uu.loud ?? 0) * 1.3));
        danceStep(dance, sdt, form.b, score, calm ? CALM : 1, !calm);
      }
      const plan = state.plan;
      const e = easeOf(state.amt);
      pose();
      tune();
      U.amt.value = state.amt;
      U.burst.value = burst.env;
      const body = plan.body;
      wearDance(score, body);
      // nothing is drawn through a rest; the frame copy is made only while a body shows
      const shown = state.amt > 0 || state.target > 0;
      copying = body !== 'none' && state.amt > 0;
      if (shown !== drawing) {
        drawing = shown;
        geometry.setDrawRange(0, shown ? Infinity : 0);
      }
      // the form's place: beside the flight line or on it, `ahead` units down it
      const k = easeOf(form.k);
      const room = ctx.terrain?.tube ?? null;
      const tube = Boolean(room);
      let size = plan.size * (FORM_SCALE[form.a] + (FORM_SCALE[form.b] - FORM_SCALE[form.a]) * k);
      if (room?.b > 0) size = Math.min(size, (ROOM_HIGH * room.b) / (bounds.y1 - bounds.y0), (ROOM_WIDE * room.a) / (bounds.x1 - bounds.x0));
      const anchorZ = frame.cam.anchorZ ?? frame.cam.z;
      const z = anchorZ - plan.ahead;
      spotAt(z, frame.cam, ctx.terrain, spot);
      const beside = besideOf(form.a) + (besideOf(form.b) - besideOf(form.a)) * k;
      let out = beside * (3 + size * 0.6);
      if (room?.a > 0) out = Math.min(out, room.a * 0.6);
      const x = spot.x + plan.side * out;
      // (on a molten ground it rides the wave: the floors are the lifted ones)
      let ground = ctx.terrain && !tube ? floorOf(ctx.terrain, x, spot.z) : 0;
      let line = !tube && ctx.terrain ? floorOf(ctx.terrain, spot.x, spot.z) : 0;
      if (ctx.melt?.lifting) {
        ground = ctx.melt.lift(x, spot.z, ground);
        line = ctx.melt.lift(spot.x, spot.z, line);
      }
      if (!tube && ctx.terrain) spot.y += line - spot.ground;
      // it stands on the ground; what is seen through hangs at the flight's height; in a room everything hangs about the axis
      let y = tube ? spot.y - size * 0.5 * (bounds.y0 + bounds.y1) : ground - SINK;
      const ring = (form.a === 'ring' ? 1 - k : 0) + (form.b === 'ring' ? k : 0);
      if (!tube && ring > 0) y = Math.max(y, y + ((frame.cam.anchorY ?? frame.cam.y) - size * 0.86 - y) * ring);
      pub.y = snap ? y : easeTo(pub.y, y, 1 - Math.exp(-sdt * 1.6));
      pub.x = x;
      pub.z = spot.z;
      pub.scale = size;
      pub.figure = dance.figure;
      pub.look = dance.look;
      pub.form = form.b;
      const yaw = plan.yaw * (beside > 0 ? 1 : 0.4) + Math.atan2(spot.x - x, plan.ahead) * 0.8;
      const main = slabs[0];
      main.scale.set(size, size, size);
      main.position.set(x, pub.y, spot.z);
      main.rotation.set(0, yaw, 0);
      if (shown) {
        stand(size, main, tube || !ctx.terrain ? null : ground, sdt, snap);
        layout();
      }
      moveSpecks();
      // the reflection: on the sea's level a mirrored copy under the foot; on dry ground a pool of the light lying toward the
      // camera (the form laid flat on the ground, its height the pool's length); none where there is no ground
      const wet = !tube && ground <= 0.05 && Boolean(ctx.terrain);
      const dry = !tube && !wet && Boolean(ctx.terrain);
      mirror.userData.mirror = wet ? MIRROR : dry ? MIRROR_DRY : 0;
      mirror.rotation.order = dry ? 'YXZ' : 'XYZ';
      if (dry) {
        mirror.scale.set(size, size * POOL_LENGTH, -size * POOL_RISE);
        mirror.position.set(x, ground + POOL_LIFT, spot.z);
        mirror.rotation.set(Math.PI / 2, Math.atan2(frame.cam.x - x, frame.cam.z - spot.z), 0);
      } else {
        mirror.scale.set(size, wet ? -size : -size * 1e-6, size);
        mirror.position.set(x, 2 * ground - pub.y, spot.z);
        mirror.rotation.set(0, yaw, 0);
      }
      // the record: the centre and the foot of the form as it stands (its box at this size and place), and its glow radius,
      // 0 through a rest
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
      // (the glass itself glides to its new place with the record)
      main.position.add(offset);
      mirror.position.x += offset.x;
      mirror.position.z += offset.z;
      const half = 0.5 * size * Math.max(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0, bounds.z1 - bounds.z0);
      pub.size = clamp(half, GLOW_MIN, GLOW_MAX);
      glow = pub.size * e;
      foot.y += SINK - (1 - e) * LIGHT_SINK;
      pub.t = frame.t ?? 0;
      pub.sdt = sdt;
    },
    record(out) { recordAt(out, pub, glow, centre, foot); },
    dispose(_ctx) {
      for (const s of slabs) object.remove(s);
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
