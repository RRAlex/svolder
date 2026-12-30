/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre kind `ribbon`: a long band of satin that dances in the air ahead of the camera, like a gymnast's ribbon without the
// gymnast. It runs in waves, coils, loops round the way, ties itself in a knot and in a bow, rolls up like a rose, lies in folds,
// stands as a ring with half a turn in it, parts into five strands and joins again, and a drop throws it open as a fan
// (ribbon-shape.js). Which of these comes when and how it moves, the music says (ribbon-dance.js).
//
// It is cloth: a weave with a figure woven into it, folds that show in any light, two sewn hems, a soft shine across the bends, the scene's sun through it from behind and its own shade on
// itself. Its two sides wear different voices of the palette, which travel down it with the beat, so every turn shows another
// colour. The spectrum is drawn on it as bars, as a river of the last two seconds, as three embroidered threads (the sound's own
// wave), in sequins, in the hems, or as arrows. The kick's light runs from the head to the tail, a whip's cracks at the end.
//
// Calm: a third of the movement and no flash. Still: a pose.
//
//   ribbonKind(ctx)       the kind `{ name, group, object, build, update, dispose, record, probe }`
//   clothLight(S, day, crease)  how bright the cloth is under the light `day`, in a fold's valley (crease 0) or on its crest (1)
//   drawnLight(S, drawn, crease)  how bright what is drawn on the cloth is there: it lies in the folds too
//   waveOf(scope, out)    the sound's wave along the band, the newest at the head: `out` holds left and right a point

import { ASKED } from '../../debug.js';
import { hashStr, mulberry } from '../../rng.js';
import { shading } from '../sky.js';
import { recordAt, spotOf } from './flight-spot.js';
import { createLevels } from './music.js';
import {
  LOOK_NAMES, createRibbonDance, heatOf, ribbonBar, ribbonDrop, ribbonPose, ribbonStep,
} from './ribbon-dance.js';
import {
  SEG, STRANDS, boundsOf, createRibbon, layRibbon, shadeRibbon,
} from './ribbon-shape.js';
import { createVoices } from './voices.js';
import { clamp, lerp as easeTo } from '../../num.js';
import { geometryOf } from '../../shapes.js';

/**
 * How bright the cloth is under the light `day`. A strong light nears the top and never passes it, and the folds are laid on after
 * that: so a face that looks into the sun keeps them.
 */
export function clothLight(S, day, crease) {
  const { exp, float } = S;
  return float(1).sub(exp(float(day).mul(-1.15))).mul(0.98).mul(float(crease).mul(0.62).add(0.5));
}

/** How bright a light drawn on the cloth is: full sound over the whole width still leaves the folds to be seen. */
export function drawnLight(S, drawn, crease) {
  const { exp, float } = S;
  return float(1).sub(exp(float(drawn).mul(-1.35))).mul(1.2).mul(float(crease).mul(0.55).add(0.64));
}

/** How far beside the flight line its middle hangs, and over the spot. */
const SIDE = 2.3;
const OVER = 0.4;
/** How far over the ground it stays. */
const CLEAR = 0.25;
/** The points across one strand, and the rows of the texture its shape travels in: three a strand, one for the sound along it. */
const ACROSS = 9;
/** The steps drawn from one point along it to the next: the shader lays a smooth line through the points. */
const FINE = 3;
const ALONG = (SEG - 1) * FINE + 1;
const ROWS = STRANDS * 3 + 1;
/** The spectrum's bands and the moments of it that are kept, and the seconds between two. */
const BANDS = 32;
const PAST = 64;
const PAST_S = 1 / 30;
/** The share of the movement Calm keeps. */
const CALM = 0.33;
/** The radius the record gives, in world units. */
const LEAST = 3.4;
const MOST = 5.2;

/** How deep a fan's pleats are, against half a blade's width. */
const PLEAT = 0.12;

export function waveOf(scope, out) {
  const tr = scope?.traces?.[0];
  const gain = clamp(scope?.gain ?? 1, 1, 3);
  for (let i = 0; i < SEG; i++) {
    if (!tr?.l) { out[i * 2] = 0; out[i * 2 + 1] = 0; continue; }
    const n = tr.l.length;
    const from = Math.floor((i / SEG) * n);
    const to = Math.max(from + 1, Math.floor(((i + 1) / SEG) * n));
    let l = 0;
    let r = 0;
    for (let q = from; q < to; q++) { l += tr.l[q]; r += tr.r[q]; }
    out[i * 2] = clamp((l / (to - from)) * gain, -1, 1);
    out[i * 2 + 1] = clamp((r / (to - from)) * gain, -1, 1);
  }
  return out;
}

export const ribbonKind = (ctx) => {
  const { T, S, lib } = ctx;
  const u = ctx.u.to?.hero ?? ctx.u; // its cable's levels (layers.js)
  const {
    float, vec2, vec3, vec4, mix, exp, abs, pow, sin, cos, fract, floor, max, min, dot, cross, normalize, smoothstep, uniform, sqrt, clamp: sclamp, ivec2, int,
  } = S;
  const object = new T.Group();
  const spot = { x: 0, y: 0, z: 0 };
  const pub = {
    t: 0, sdt: 0, x: 0, y: 0, z: 0, size: LEAST, form: '', figure: '', look: '',
  };
  const U = {
    ruffle: uniform(0), pleat: uniform(0), flow: uniform(0), run: uniform(0), row: uniform(0), spark: uniform(0), dark: uniform(0), parted: uniform(0), lookA: uniform(new T.Vector3()), lookB: uniform(new T.Vector3()),
  };
  const voices = createVoices(T, S, u);
  const levels = createLevels(BANDS);
  const ribbon = createRibbon();
  const wave = new Float32Array(SEG * 2);
  const box = {
    x0: 0, x1: 0, y0: 0, y1: 0, z0: 0, z1: 0,
  };
  const looks = new Float32Array(LOOK_NAMES.length);
  let shape = null; // the texture the shape travels in
  let sound = null; // the last moments of the spectrum
  let geometry = null;
  let material = null;
  let mesh = null;
  let dance = null;
  let state = null;
  let first = true;
  let placed = false;
  let lastTime = null;
  let dropNo = -1;
  let pastOn = 0;
  let pastAt = 0;

  const makeGeometry = () => {
    const position = new Float32Array(ALONG * STRANDS * ACROSS * 3);
    const index = new Uint16Array((ALONG - 1) * STRANDS * (ACROSS - 1) * 6);
    let q = 0;
    for (let k = 0; k < STRANDS; k++) {
      for (let i = 0; i < ALONG; i++) {
        for (let c = 0; c < ACROSS; c++) {
          const v = (k * ALONG + i) * ACROSS + c;
          position.set([i / FINE, k, (c / (ACROSS - 1)) * 2 - 1], v * 3);
          if (i < ALONG - 1 && c < ACROSS - 1) { index.set([v, v + 1, v + ACROSS, v + 1, v + ACROSS + 1, v + ACROSS], q); q += 6; }
        }
      }
    }
    return geometryOf(T, { position }, index);
  };
  const makeTexture = (w, h, format, type, data) => {
    const t = new T.DataTexture(data, w, h, format, type);
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  };

  const makeMaterial = () => {
    const { env, fog } = shading(ctx);
    const m = new T.MeshBasicNodeMaterial();
    m.side = T.DoubleSide;
    const at = S.positionGeometry;
    // between two points of the band: a cubic through four of them for the place, an even way for the rest
    const base = floor(at.x.add(0.01)).toVar();
    const q = max(at.x.sub(base), 0).toVar();
    const row = int(at.y.add(0.5)).mul(3);
    const read = (by, r) => S.textureLoad(shape, ivec2(int(sclamp(base.add(by), 0, SEG - 1).add(0.5)), r));
    const between = (r) => mix(read(0, r), read(1, r), q);
    const p0 = read(-1, row).toVar(); const p1 = read(0, row).toVar(); const p2 = read(1, row).toVar(); const p3 = read(2, row).toVar();
    const P = p1.add(p2.sub(p0).mul(q).add(p0.mul(2).sub(p1.mul(5)).add(p2.mul(4)).sub(p3).mul(q.mul(q))).add(p1.mul(3).sub(p0).sub(p2.mul(3)).add(p3).mul(q.mul(q).mul(q))).mul(0.5)).toVar();
    const A = between(row.add(1)).toVar();
    const F = between(row.add(2)).toVar();
    const W = between(int(STRANDS * 3));
    const v = at.z;
    // the place along it (0 the head) and across the whole of it (-1 to 1)
    const along = at.x.div(SEG - 1).toVar();
    const wide = at.y.mul(2).add(1).add(v).div(STRANDS).sub(1).toVar();
    // (the strands lie a hair over each other, so no gap shows between two)
    const T3 = cross(A.xyz, F.xyz).toVar();
    // the hems ruffle: a wave that grows toward them, one hem after the other
    const hem = wide.mul(wide).mul(wide).mul(wide).mul(U.ruffle).mul(float(1).sub(U.pleat)).toVar();
    const w1 = at.x.mul(0.86).sub(U.run.mul(5)).add(wide.sign().mul(1.3)).toVar();
    // a strand is hollow like a leaf, a fan's blade is pleated
    const tri = abs(fract(v.mul(2)).sub(0.5)).mul(4).sub(1);
    const hollow = v.mul(v).sub(0.4).mul(P.w).mul(0.22).mul(U.parted);
    const out = sin(w1).mul(hem).mul(0.3).add(tri.mul(U.pleat).mul(P.w).mul(PLEAT)).add(hollow);
    // the tails are cut to a swallow's
    const notch = smoothstep(0.965, 1, along).mul(abs(wide).sub(0.5)).mul(1.1).mul(float(1).sub(U.pleat));
    // (a blade ends in a round)
    const round = smoothstep(0.95, 1, along).mul(float(1).sub(v.mul(v))).mul(P.w).mul(0.45).mul(U.pleat);
    const place = P.xyz.add(A.xyz.mul(P.w.mul(1.012)).mul(v)).add(F.xyz.mul(out)).add(T3.mul(notch.add(round)));
    m.positionNode = place;
    const slope = cos(w1).mul(hem).mul(0.3 * 0.86 / 0.27);
    const nV = S.varying(F.xyz.sub(T3.mul(slope)).sub(A.xyz.mul(v.mul(0.44).mul(U.parted))), 'rbN');
    const tV = S.varying(T3, 'rbT');
    const uv = S.varying(vec4(along, wide, v, F.w), 'rbU'); // F.w the hits' light
    const wV = S.varying(vec4(W.xyz, A.w), 'rbW'); // the sound's wave left and right, the level here, the light that reaches it

    const s = uv.x;
    const x = uv.y;
    const heat = uv.w;
    const world = S.positionWorld;
    const eye = S.cameraPosition.sub(world).toVar();
    const dist = S.length(eye).toVar();
    const V = eye.div(dist).toVar();
    const smooth = normalize(nV).toVar();
    // (a pleat's two faces, each of its own lean)
    const n0 = normalize(smooth.add(cross(normalize(tV), smooth).mul(fract(uv.z.mul(2)).sub(0.5).sign().mul(PLEAT * 8).mul(U.pleat)))).toVar();
    const front = smoothstep(-0.02, 0.02, dot(n0, V)).toVar();
    // the weave: fine floats across the length, gone where they would crawl
    const threads = x.mul(150);
    const fine = float(1).sub(smoothstep(0.35, 0.9, S.fwidth(threads))).toVar();
    const picks = s.mul(1500).add(floor(threads.div(Math.PI)).mul(2.1));
    const weave = sin(threads).mul(0.6).add(sin(picks).mul(0.4).mul(float(1).sub(smoothstep(0.35, 0.9, S.fwidth(picks))))).mul(fine).toVar();
    // a figure woven into it: a herringbone, the threads lying the other way in every second row, so it is seen by its shine
    const bone = s.mul(300).add(abs(fract(x.mul(3)).sub(0.5)).mul(7)).toVar();
    const figure = sin(bone).mul(1.7).clamp(-1, 1).mul(float(1).sub(smoothstep(0.5, 1.5, S.fwidth(bone)))).toVar();
    const T1 = normalize(tV).toVar();
    // folds: cloth is never quite even; they run with it, long and shallow, and wander from hem to hem (two waves, whose slopes are known)
    const f1 = x.mul(5.5).add(s.mul(6)).add(sin(s.mul(9)).mul(1.7)).toVar();
    const f2 = x.mul(11).sub(s.mul(23)).sub(sin(s.mul(14).add(1)).mul(1.3)).toVar();
    const deepest = sin(s.mul(31)).mul(0.08).add(0.18).toVar();
    const crease = sin(f1).mul(0.27).add(sin(f2).mul(deepest)).add(0.5).toVar();
    const [c1, c2] = [cos(f1).mul(0.27).toVar(), cos(f2).mul(deepest).toVar()];
    const slopeS = c1.mul(0.13).sub(c2.mul(0.3)).toVar();
    const slopeX = c1.mul(0.22).add(c2.mul(0.42));
    const B1 = cross(T1, n0).toVar();
    const N = normalize(mix(n0.negate(), n0, front).add(T1.mul(slopeS.mul(2.1))).add(B1.mul(slopeX.mul(2.4).add(weave.mul(0.06))))).toVar();

    // what lights it: the scene's sun, mostly from behind; the sky; and the show's own lamp from over the camera's shoulder
    const grey = (c) => vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)));
    const sunC = env.sunC.mul(env.sunI);
    const sun = mix(sunC, grey(sunC), 0.45).toVar();
    const sky = mix(env.ambC.add(env.horC.mul(0.35)), grey(env.ambC.add(env.horC.mul(0.35))), 0.4).add(0.05).toVar();
    const L = env.sunDir;
    const K = normalize(vec3(-0.45, 0.72, 0.55));
    const lit = wV.w;
    const nl = dot(N, L);
    const nk = dot(N, K);
    // (a fan wears its colours blade by blade)
    const turnOf = mix(s.mul(0.7), uv.y.mul(0.75).add(s.mul(0.22)), U.pleat).sub(U.flow).toVar();
    const wear = mix(voices.hue(turnOf.add(0.36)), voices.hue(turnOf), front).toVar();
    const other = mix(voices.hue(turnOf.add(0.72)), voices.hue(turnOf.add(0.36)), front).toVar();
    const deep = wear.mul(wear).mul(0.8).add(wear.mul(0.12)).toVar(); // (the cloth's own colour, fuller than its light)
    const lamp = pow(sclamp(nk.mul(0.62).add(0.38), 0, 1), 2.2).toVar();
    const day = sky.mul(N.y.mul(0.35).add(0.5)).add(sun.mul(sclamp(nl, 0, 1)).mul(0.9)).add(lamp.mul(1.25)).toVar();
    // the sun through the cloth: it glows in its own colour where the light stands behind it
    const through = sun.add(0.1).mul(pow(sclamp(nl.negate(), 0, 1), 1.4)).mul(0.8);
    // satin shines across its bends, where the threads stand square to the light
    const shineOf = (l) => {
      const h = normalize(l.add(V));
      const t = dot(T1.add(N.mul(slopeS.mul(1.6))), h);
      const q = sqrt(max(float(1).sub(t.mul(t)), 0));
      const over = max(dot(N, h), 0);
      return pow(q, 60).mul(pow(over, 6)).mul(0.9).add(pow(q, 10).mul(pow(over, 2)).mul(0.16)).mul(sclamp(dot(N, l).mul(1.6).add(0.3), 0, 1));
    };
    const shine = shineOf(K).add(shineOf(L).mul(min(grey(sun).x, 1.2))).mul(weave.mul(0.4).add(figure.mul(0.4)).add(0.8)).toVar();
    const edge = pow(float(1).sub(abs(dot(N, V))), 3).toVar();
    const threaded = weave.mul(0.18).add(figure.mul(0.09)).add(1).toVar();
    const cloth = deep.mul(clothLight(S, day.mul(lit), crease)).mul(threaded).add(deep.mul(through).mul(lit.mul(0.5).add(0.5)))
      .add(mix(wear, vec3(1), 0.35).mul(shine).mul(lit)).add(other.mul(edge).mul(0.3).mul(sky.add(0.3))).toVar();

    // the hems: sewn, a cord at the edge and a seam inside it; each strand has its own when they part
    const strand = float(1).sub(abs(uv.z)).div(STRANDS);
    const rim = mix(float(1).sub(abs(x)), strand, step01(U.parted)).toVar();
    const px = S.fwidth(x).toVar();
    const line = (d, w) => float(1).sub(smoothstep(w, px.mul(1.2).add(w), abs(d)));
    const stitch = smoothstep(0.25, 0.4, abs(fract(s.mul(260)).sub(0.5))).mul(float(1).sub(smoothstep(0.1, 0.3, S.fwidth(s).mul(260)))).add(0.35);
    const cord = line(rim.sub(0.012), 0.022).toVar();
    const seam = line(rim.sub(0.085), 0.008).mul(stitch);
    const body = cloth.mul(float(1).sub(seam.mul(0.5))).mul(float(1).sub(smoothstep(0.05, 0.035, rim).mul(0.25))).add(mix(other, vec3(1), 0.15).mul(cord).mul(day.mul(0.4).add(0.12))).toVar();

    // the spectrum on it
    const tone = (band, back) => S.texture(sound, vec2(sclamp(band, 0, 1).mul(BANDS - 1).add(0.5).div(BANDS), U.row.sub(back.mul(PAST - 2)).add(0.5).div(PAST))).x;
    const inside = smoothstep(0.1, 0.16, rim).toVar();
    const across = x.mul(0.5).add(0.5);
    // bars that stand on one hem, the lows at the head
    const cell = s.mul(44);
    const bar = fract(cell).sub(0.5);
    const barPx = S.fwidth(cell);
    const post = float(1).sub(smoothstep(0.34, float(0.34).add(barPx), abs(bar)));
    const high = tone(floor(cell).div(43), float(0)).mul(0.86).toVar();
    const bars = post.mul(float(1).sub(smoothstep(high, high.add(0.03), across))).mul(across.mul(0.8).add(0.35)).add(post.mul(line(across.sub(high).mul(2), 0.045)).mul(0.9));
    // a river: what sounded runs from the head to the tail, the lows in the middle
    const river = pow(tone(abs(x), s), 1.7).mul(1.5);
    // three threads, the sound's own wave
    const thread = (y, w) => { const d = abs(x.sub(y)); return exp(d.mul(d).mul(-w)).add(exp(d.mul(-9)).mul(0.16)); };
    const threadsOn = thread(wV.x.mul(0.72), 900).add(thread(wV.y.mul(-0.6).add(0.12), 1300).mul(0.7)).add(thread(wV.x.sub(wV.y).mul(0.5).sub(0.12), 1300).mul(0.6)).mul(1.25);
    // sequins: each a small mirror of its own lean, lit by its band
    const grid = vec2(s.mul(110).add(floor(across.mul(11)).mod(2).mul(0.5)), across.mul(11)).toVar();
    const id = floor(grid);
    const off = fract(grid).sub(0.5);
    const lean = lib.h13(vec3(id, 1)).toVar();
    const disc = float(1).sub(smoothstep(0.36, float(0.4).add(S.fwidth(grid.y).mul(0.7)), S.length(off)));
    const sees = pow(sclamp(dot(normalize(N.add(vec3(lean.sub(0.5), fract(lean.mul(7)).sub(0.5), fract(lean.mul(13)).sub(0.5)).mul(0.55))), normalize(K.add(V))), 0, 1), 26);
    const band = tone(id.y.div(10), s.mul(0.35)).toVar();
    const sequins = disc.mul(pow(band, 1.4).mul(0.95).add(sees.mul(0.8).add(U.spark.mul(smoothstep(0.86, 0.9, lib.h13(vec3(id, floor(U.run.mul(3)))))))));
    // the hems glow as loud as the sound is there
    const hems = exp(rim.mul(mix(float(-13), float(-30), U.parted))).mul(wV.z).mul(1.35);
    // arrows run down it, the lows in the middle
    const chevron = fract(s.mul(15).add(abs(x).mul(0.9)).sub(U.run.mul(0.9)));
    const arrows = smoothstep(0.08, 0.2, chevron).mul(float(1).sub(smoothstep(0.42, 0.56, chevron))).mul(pow(tone(abs(x), s.mul(0.25)), 1.3)).mul(1.2);
    const drawn = bars.mul(U.lookA.x).add(river.mul(U.lookA.y)).add(threadsOn.mul(U.lookA.z)).add(sequins.mul(U.lookB.x)).add(hems.mul(U.lookB.y)).add(arrows.mul(U.lookB.z)).mul(mix(inside, 1, U.lookB.y)).toVar();
    // (the light is of another voice than the cloth: where the two meet it goes dark, never grey)
    const over = smoothstep(0.12, 0.6, drawn).toVar();
    // (and every light is deeper than its own hue, so it stays that colour where it is bright)
    const glow = other.mul(other.mul(0.75).add(0.25)).toVar();
    const light = glow.mul(drawnLight(S, drawn, crease)).mul(threaded).mul(over).mul(heat.mul(0.45).add(1.05)).mul(front.mul(0.35).add(0.65))
      .add(deep.mul(clothLight(S, heat.mul(lit.mul(0.6).add(0.45)), crease)).mul(threaded)).add(glow.mul(cord).mul(heat).mul(0.8));
    const rgb = body.mul(float(1).sub(over.mul(0.92))).mul(float(1).sub(over.mul(over.oneMinus()).mul(1.6))).add(light).mul(float(1).sub(U.dark.mul(0.82))).toVar();
    m.colorNode = vec4(lib.finish(fog(rgb, V.negate().mul(dist), dist, world.y, float(0)), u), 1);
    return m;
  };
  const step01 = (n) => smoothstep(0.05, 0.4, n);

  /** The shape, the light on it and the sound along it into the texture. */
  function send() {
    const a = shape.image.data;
    for (let k = 0; k < STRANDS; k++) {
      for (let i = 0; i < SEG; i++) {
        const from = (k * SEG + i) * 3;
        const to = (k * 3 * SEG + i) * 4;
        a[to] = ribbon.p[from]; a[to + 1] = ribbon.p[from + 1]; a[to + 2] = ribbon.p[from + 2]; a[to + 3] = ribbon.w[k * SEG + i];
        const t2 = to + SEG * 4;
        a[t2] = ribbon.s[from]; a[t2 + 1] = ribbon.s[from + 1]; a[t2 + 2] = ribbon.s[from + 2]; a[t2 + 3] = ribbon.lit[i];
        const t3 = t2 + SEG * 4;
        a[t3] = ribbon.n[from]; a[t3 + 1] = ribbon.n[from + 1]; a[t3 + 2] = ribbon.n[from + 2]; a[t3 + 3] = k === 0 ? heatOf(dance, i / (SEG - 1)) : a[(2 * SEG + i) * 4 + 3];
      }
    }
    for (let i = 0; i < SEG; i++) {
      const to = (STRANDS * 3 * SEG + i) * 4;
      a[to] = wave[i * 2]; a[to + 1] = wave[i * 2 + 1]; a[to + 2] = dance.level[Math.floor((i / (SEG - 1)) * (BANDS - 1))]; a[to + 3] = 0;
    }
    shape.needsUpdate = true;
  }

  /** The height of the world's floor: its own where it has one (the seabed), else the land over the sea. */
  const floorAt = (x, z) => (ctx.terrain.floorAt ? ctx.terrain.floorAt(x, z) : Math.max(ctx.terrain.height(x, z), 0));

  /** The spectrum now and the moments before it. */
  function keep(sdt) {
    pastOn += sdt;
    let wrote = false;
    while (pastOn >= PAST_S) { pastOn -= PAST_S; pastAt = (pastAt + 1) % PAST; wrote = true; }
    const a = sound.image.data;
    for (let i = 0; i < BANDS; i++) a[pastAt * BANDS + i] = Math.round(clamp(dance.level[i]) * 255);
    U.row.value = pastAt;
    return wrote;
  }

  function wearDance() {
    looks.fill(0);
    const k = dance.lookAt;
    looks[LOOK_NAMES.indexOf(dance.lookWas)] += 1 - k;
    looks[LOOK_NAMES.indexOf(dance.look)] += k;
    U.lookA.value.set(looks[0], looks[1], looks[2]);
    U.lookB.value.set(looks[3], looks[4], looks[5]);
    U.ruffle.value = clamp(dance.ruffle, 0, 1.4);
    const { a, b, k: way } = dance.form;
    U.pleat.value = (a === 'fan' ? 1 - way : 0) + (b === 'fan' ? way : 0);
    U.parted.value = clamp(Math.max(dance.split, (a === 'cage' ? 1 - way : 0) + (b === 'cage' ? way : 0)));
    U.flow.value = dance.flow;
    U.run.value = dance.phi * 0.5;
    U.spark.value = dance.spark;
    U.dark.value = dance.dark;
  }

  return {
    name: 'ribbon',
    group: 'base',
    object,
    /** What a test reads: the live numbers. */
    probe: () => ({
      spot, pub, mesh, geometry, material, U, dance, ribbon, box, wave, shape, sound, get state() { return state; },
    }),
    build(_ctx, seed) {
      const rng = mulberry(hashStr(`ribbon:${seed}`));
      state = { seed, side: rng() < 0.5 ? -1 : 1 };
      dance = createRibbonDance(seed);
      dance.ask = ctx.ribbonAsk ?? ASKED?.ribbon ?? null; // `{ form, move, look }`
      first = true;
      placed = false;
      lastTime = null;
      dropNo = -1;
      pastOn = 0;
      if (!mesh) {
        shape = makeTexture(SEG, ROWS, T.RGBAFormat, T.FloatType, new Float32Array(SEG * ROWS * 4));
        shape.minFilter = shape.magFilter = T.NearestFilter;
        sound = makeTexture(BANDS, PAST, T.RedFormat, T.UnsignedByteType, new Uint8Array(BANDS * PAST));
        sound.minFilter = sound.magFilter = T.LinearFilter;
        sound.wrapT = T.RepeatWrapping;
        geometry = makeGeometry();
        material = makeMaterial();
        mesh = new T.Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.renderOrder = 2;
        object.add(mesh);
      }
    },
    update(_ctx, frame) {
      const uu = frame.u ?? {};
      const time = Number.isFinite(uu.time) ? uu.time : 0;
      const sdt = lastTime === null ? 0 : clamp(time - lastTime, 0, 0.25);
      lastTime = time;
      const still = first && !frame.live;
      const snap = first;
      const calm = uu.calm > 0.5 || (uu.light ?? 1) < 1;
      const score = ctx.score ?? null;
      if (first) dropNo = score?.drop.no ?? 0;
      first = false;
      const events = frame.events;
      let hit = score !== null && score.drop.no !== dropNo;
      if (hit) dropNo = score.drop.no;
      if (still) {
        ribbonPose(dance, state.seed);
        for (let i = 0; i < PAST; i++) for (let b = 0; b < BANDS; b++) sound.image.data[i * BANDS + b] = Math.round(dance.level[(b + i * 3) % BANDS] * 255);
        sound.needsUpdate = true;
      } else {
        for (let i = 0; events && i < events.length; i++) {
          if (events[i].type === 'section' && score === null && events[i].section === 'drop') hit = true;
          if (events[i].type === 'beat' && events[i].beat % 4 === 0) ribbonBar(dance, score);
        }
        if (hit) ribbonDrop(dance, score);
        levels.step(frame.live?.bins ?? null, sdt, (calm ? 0.6 : 1) * clamp(0.4 + (uu.loud ?? 0) * 1.3));
        dance.level.set(levels.now);
        ribbonStep(dance, sdt, score, calm ? CALM : 1, !calm);
        keep(sdt);
        sound.needsUpdate = true;
      }
      waveOf(frame.scope, wave);
      spotOf(frame.cam, ctx.terrain, spot);
      // the spot's height eases like the sphere's, a still takes it at once
      pub.y = snap || !placed ? spot.y : easeTo(pub.y, spot.y, 1 - Math.exp(-Math.max(0, frame.dt || 0) * 1.2));
      placed = true;
      pub.x = spot.x + state.side * SIDE;
      pub.z = spot.z;
      // a wide lens makes all that is ahead small: it grows with it, slowly, so a zoom is still a zoom
      const wide = Math.tan((clamp(frame.cam.fov ?? 55, 30, 100) * Math.PI) / 360) / Math.tan((55 * Math.PI) / 360);
      dance.near = easeTo(dance.near, clamp(wide, 0.85, 1.7), snap ? 1 : 1 - Math.exp(-sdt * 1.5));
      dance.floor = ctx.terrain && !ctx.terrain.tube ? Math.min(-2, floorAt(pub.x, pub.z) + CLEAR - pub.y - OVER) : -9;
      layRibbon(ribbon, dance, dance.form, sdt, snap);
      shadeRibbon(ribbon, ctx.env?.sunDir.value ?? UP);
      voices.tune();
      wearDance();
      send();
      mesh.position.set(pub.x, pub.y + OVER, pub.z);
      boundsOf(ribbon, box);
      const size = clamp(0.5 * Math.max(box.y1 - box.y0, (box.x1 - box.x0) * 0.5), LEAST, MOST);
      pub.size = snap ? size : easeTo(pub.size, size, 1 - Math.exp(-sdt * 2));
      pub.form = dance.form.b;
      pub.figure = dance.figure;
      pub.look = dance.look;
      pub.t = frame.t ?? 0;
      pub.sdt = sdt;
    },
    record(out) { recordAt(out, pub, pub.size, pub); },
    dispose(_ctx) {
      if (mesh) object.remove(mesh);
      geometry?.dispose();
      material?.dispose();
      shape?.dispose();
      sound?.dispose();
      mesh = null;
      geometry = null;
      material = null;
      shape = null;
      sound = null;
    },
  };
};
const UP = Object.freeze({ x: 0, y: 1, z: 0 });
