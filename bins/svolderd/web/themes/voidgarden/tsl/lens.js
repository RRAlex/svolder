/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lenses in TSL: one style (layers/lens.js STYLES) drawn inside one shape (SHAPES, as signed
// distance fields written here the way `shapeSdf` there writes them), in the post chain's composite
// and nowhere else: no target of its own. The shape is a uniform. The style is a uniform in the full
// composite (a chain of branches over every style, in a loop over the slots), where a lens costs the
// chain's size; the lens composite (tsl/post.js) is built for the styles in force and writes each
// slot's lens with its style a constant, one style's code and no branch, so a lens costs one style's taps
// over the lean composite. A big graph costs even where its branches are skipped, so a lens costs
// nothing only where the lean composite draws (at rest).
// The Ikeda style is a field of barcode columns scrolling at their own speeds with rows of data bits
// that change many times a second, half of each column white and half black on average so the
// mean brightness stays steady; blended it is tinted to the palette with the land through it, and pure
// black and white on a drop of a noisy track. In the side strips it is threads of light (tsl/bands.js), and so
// is the barcode accent, drawn on its own after the lens.
//
//   createLensUniforms(T, S, atlas) the lens's uniforms (`atlas`: the marks layer's glyph atlas for the text style; its
//                                  `glyph` field is tsl/lens-type.js's): `{ style, shape, pure, r, c, rot, ph, pulse,
//                                  seed }` (slot 1's, today's lens) and `slots`, the same fields as arrays of
//                                  `LENS_SLOTS` (index 0 unused: slot 1 reads the scalars) with `amt` (each
//                                  slot's strength) and `more` (the largest of slots 2 and 3, 0 at rest)
//   LENS_SLOTS                     the lenses drawn at once, at most (3)
//   createLens(parts)              `apply(toned, amount, reads, uv, slot, style)` (`reads`: how the program that is written reads
//                                  the picture, `readsOf` in tsl/post.js; the lens in slot `slot`: a loop index
//                                  node, a plain slot number, or none for slot 1; `style` a style's number to
//                                  write that style alone, none for the chain over every style) and `strips(toned, amount, uv)`
//                                  (the barcode accent) and `hides(style)` (whether slot 1's lens now covers all of the picture, so what
//                                  lies under it need not be drawn; null for a style that shows any of it): the nodes the composite calls with its
//                                  display-referred colour variable and the picture's uv (`screenUV`
//                                  unless the VJ's stages warp it); `parts` are the composite's own
//                                  helpers (see there)

import { IKEDA_PURE_ALPHA } from '../layers/lens.js';
import { SHAPES, STYLES } from '../layers/lens.js';
import { LOOKS } from '../layers/lens-looks.js';
import { createLooks, createLooksUniforms } from './lens-looks.js';
import { createGlyphUniforms, typeStyle } from './lens-type.js';
import { asciiStyle } from './lens-ascii.js';
import { createMosaicUniforms, mosaicReader, mosaicStyle } from './lens-mosaic.js';
import { panesStyle } from './lens-panes.js';
import { bandsEnd, bandsSd, createBandsUniforms, createStrips, createThreads } from './bands.js';
import { barNode, createPrints } from './lens-print.js';
import {
  FORM_VEC4, GLASS_ON, createFormUniforms, formReader, outlineNode,
} from './lens-forms.js';

/** Whether the picture's y is down (screenUV starts at the top on this renderer): the lens works
 * with y up, as the layer's numbers do. */
const FLIP_Y = true;

/** The lenses at once, at most. Slot 1 is the one lens the director has always run; slots 2 and 3 read their
 * own uniform arrays and draw only while their strength is above 0 (the Ikeda is never pure in them, so the
 * black-and-white Ikeda and the barcodes stay at most half opaque together). */
export const LENS_SLOTS = 3;

/** The liquid lens: its style's number; the width of its bent edge (in its size) and how far that bends (in that width); its
 * waves' reach (heights) and what a full beat adds; how far the red and the blue part; how much of the scene's colours it takes. */
const LIQUID = Object.freeze({ style: STYLES.indexOf('liquid'), edge: 0.34, lift: 1.15, wave: 0.017, beat: 0.022, part: 0.14, tint: 0.2 });
/** The mosaic's number, and the strength from which a lens over the whole picture that shows none of it itself leaves nothing of it to see. */
const MOSAIC = STYLES.indexOf('mosaic');
const HIDES = 0.995;
/** How far a lens's colour is from the picture's where its rim begins to show, and where it stands whole. */
const RIM = Object.freeze([0.06, 0.3]);

export function createLensUniforms(T, S, atlas = null) {
  const { uniform, uniformArray } = S;
  const filled = (v) => uniformArray(new Array(LENS_SLOTS).fill(v), 'float');
  const floats = () => filled(0);
  const c = uniformArray(Array.from({ length: LENS_SLOTS }, () => new T.Vector2(0.5, 0.5)), 'vec2');
  return {
    slots: {
      style: floats(), shape: filled(8), r: filled(0.2),
      c, rot: floats(), ph: floats(), pulse: floats(), seed: floats(), amt: floats(),
    },
    more: uniform(0),
    looks: createLooksUniforms(S),
    glyph: createGlyphUniforms(T, S, atlas),
    form: createFormUniforms(T, S, LENS_SLOTS),
    mosaic: createMosaicUniforms(T, S, LENS_SLOTS),
    bands: createBandsUniforms(T, S),
    style: uniform(1),
    shape: uniform(8),
    pure: uniform(0),
    r: uniform(0.2),
    c: uniform(new T.Vector2(0.5, 0.5)),
    rot: uniform(0),
    ph: uniform(0),
    pulse: uniform(0),
    seed: uniform(0),
  };
}

/**
 * `parts`: `S`, `lib`, `u`, `L` (the uniforms), `st` (the strengths), `sceneTex`, `prevTex`, `res`, `px`, `encode`, `lum`,
 * `bayer4`, `at`, `barSeed` (the accent's pattern seed).
 */
export function createLens(parts) {
  const {
    S, lib, u, L, st, sceneTex, res, px, encode, lum, at, barSeed,
  } = parts;
  const {
    vec2, vec3, float, mix, clamp, abs, floor, fract, step, smoothstep, sin, cos, mod, select, If,
    Loop, screenUV, min, max, sign, sqrt, length, dot,
  } = S;
  const TAU = 6.28318530718;
  const white = vec3(1, 1, 1);
  const thermal = lib.own('thermal');
  const looks = createLooks(parts);
  const prints = createPrints(parts);

  /** The Ikeda field (0 or 1) at `sp` (pixels): columns of data scrolling at their own speeds, rows
   * of bits that change 45 times a second; half white on average. `sdv` varies the pattern. */
  function ikedaField(sdv, sp) {
    const t = u.time;
    const grp = floor(sp.x.div(px.mul(8)));
    const wd = float(1).add(floor(lib.h11(grp.add(sdv.mul(11))).mul(3)));
    const col = floor(sp.x.div(wd.mul(px))).add(grp.mul(13));
    const hh = lib.h11(col.mul(1.7).add(sdv.mul(13)));
    const dir = step(0.5, lib.h11(col.mul(0.61).add(3))).mul(2).sub(1);
    const ch = px.mul(float(6).add(floor(lib.h11(col.mul(0.37).add(7.3)).mul(24))));
    const y = sp.y.add(dir.mul(t).mul(hh.mul(900).add(120)).mul(px));
    const cell = floor(y.div(ch));
    // the columns scroll by fractions of a pixel: a bar's top and bottom edges are filtered one device pixel wide, each pixel
    // taking its neighbour cell's bar by the share of it that edge covers; the 0.7 and 0.55 edges of a bit are filtered the
    // same way, and the columns' and bands' own edges lie on whole pixels while `px` is a whole number
    const barOf = (c) => step(0.5, lib.h11(col.mul(0.613).add(c.mul(0.31)).add(sdv.mul(7))));
    const rowPx = y.sub(cell.mul(ch));
    const topPx = ch.sub(rowPx);
    const bar = barOf(cell)
      .add(barOf(cell.sub(1)).sub(barOf(cell)).mul(clamp(float(0.5).sub(rowPx), 0, 0.5)))
      .add(barOf(cell.add(1)).sub(barOf(cell)).mul(clamp(float(0.5).sub(topPx), 0, 0.5)));
    const band = floor(sp.y.div(px.mul(26)));
    const isData = step(lib.h11(band.mul(0.91).add(sdv.mul(5))), 0.34);
    const bw = px.mul(4);
    const bx = sp.x.div(bw);
    const by = sp.y.div(px.mul(26));
    const bit = step(0.5, lib.h13(vec3(floor(bx), band, floor(u.gt.mul(45)))))
      .mul(float(1).sub(clamp(fract(bx).sub(0.7).mul(bw).add(0.5), 0, 1)))
      .mul(float(1).sub(clamp(fract(by).sub(0.55).mul(px.mul(26)).add(0.5), 0, 1)));
    return mix(bar, bit, isData);
  }

  const threads = createThreads({ S, lib, u, px, res });

  /**
   * The lens of slot `slot` drawn over `toned`. `slot` is a loop index node (the generic chain over every style:
   * the style is read from a uniform), a plain number (that slot's uniforms, no loop), or null (slot 1). `style`,
   * a style's number, makes it a compile-time constant: only that style's code is written, with no branch.
   */
  function apply(toned, amount, reads, suv = screenUV, slot = null, style0 = null) {
    // the picture the styles read (`picture`): the lens's own copy, folded by the cover's glass kaleidoscope while it shows
    const picture = toned.toVar();
    // slot 1 reads the scalars; the loop's other slots their arrays (a slot's Ikeda is never pure)
    const fixedSlot = typeof slot === 'number';
    const arr = (scalar, a) => {
      if (slot === null) return scalar;
      return fixedSlot ? (slot === 0 ? scalar : a.element(slot)) : select(slot.equal(0), scalar, a.element(slot));
    };
    const A = L.slots;
    const P = {
      style: style0 === null ? arr(L.style, A.style) : float(style0),
      shape: arr(L.shape, A.shape),
      pure: slot === null || slot === 0 ? L.pure : fixedSlot ? float(0) : select(slot.equal(0), L.pure, float(0)),
      r: arr(L.r, A.r),
      c: arr(L.c, A.c),
      rot: arr(L.rot, A.rot),
      ph: arr(L.ph, A.ph),
      pulse: arr(L.pulse, A.pulse),
      seed: arr(L.seed, A.seed),
    };
    const asp = res.x.div(res.y);
    const aa = float(1.5).div(res.y);
    const style = P.style;
    // one style's code: behind its own branch in the generic chain, written bare for a style fixed at build
    const styleIf = (n, body) => {
      if (style0 === null) If(style.equal(n), body);
      else if (style0 === n) body();
    };
    const shape = P.shape;
    const pure = P.pure;
    const r = P.r;
    const sdv = P.seed;
    const yy = FLIP_Y ? float(1).sub(suv.y) : suv.y;
    const sgn = FLIP_Y ? -1 : 1;
    const cUV = vec2(P.c.x, FLIP_Y ? float(1).sub(P.c.y) : P.c.y);
    // the point in the shape's frame (heights, y up), turned by the lens's own angle
    const d = vec2(suv.x.sub(P.c.x).mul(asp), yy.sub(P.c.y));
    const cr = cos(P.rot);
    const sr = sin(P.rot);
    const q = vec2(cr.mul(d.x).add(sr.mul(d.y)), cr.mul(d.y).sub(sr.mul(d.x)));
    const toUV = (dx, dy) => vec2(cUV.x.add(dx.div(asp)), cUV.y.add(dy.mul(sgn)));
    const sp = suv.mul(res);

    // the outline's two ends and the morph between them, and the kaleidoscope's axes, of this slot
    const F = L.form;
    const formAt = formReader(S, F, slot);
    const outlineAt = (base) => (k) => formAt(base + k);
    const morph = formAt(2 * FORM_VEC4).x;
    const axes = formAt(2 * FORM_VEC4).y;
    const fold = formAt(2 * FORM_VEC4).z;

    // the shapes' signed distances (negative inside)
    const sd = float(1).toVar();
    const dl = length(d);
    If(shape.equal(0), () => {
      sd.assign(abs(dl.sub(r)).sub(r.mul(0.3)));
    });
    If(shape.equal(1).or(shape.equal(6)), () => {
      sd.assign(dl.sub(r));
    });
    If(shape.equal(2), () => {
      const k = 1.7320508;
      const px0 = abs(q.x).sub(r).toVar();
      const py0 = q.y.add(r.div(k)).toVar();
      If(px0.add(py0.mul(k)).greaterThan(0), () => {
        const nx = px0.sub(py0.mul(k)).div(2).toVar();
        const ny = px0.mul(-k).sub(py0).div(2).toVar();
        px0.assign(nx);
        py0.assign(ny);
      });
      px0.assign(px0.sub(clamp(px0, r.mul(-2), 0)));
      sd.assign(length(vec2(px0, py0)).negate().mul(select(py0.lessThan(0), float(-1), float(1))));
    });
    If(shape.equal(3), () => {
      const kx = -0.866025404;
      const ky = 0.5;
      const kz = 0.577350269;
      const px0 = abs(q.x).toVar();
      const py0 = abs(q.y).toVar();
      const m = min(px0.mul(kx).add(py0.mul(ky)), 0).mul(2).toVar();
      px0.assign(px0.sub(m.mul(kx)));
      py0.assign(py0.sub(m.mul(ky)));
      px0.assign(px0.sub(clamp(px0, r.mul(-kz), r.mul(kz))));
      py0.assign(py0.sub(r));
      sd.assign(length(vec2(px0, py0)).mul(select(py0.lessThan(0), float(-1), float(1))));
    });
    If(shape.equal(4), () => {
      sd.assign(barNode(S, q, r, P.seed, P.ph));
    });
    // the forms (the blob, the flower, the ink, the drop, the shards, the smoke, the star): one outline, two ends mixed
    const soft = float(0).toVar();
    If(shape.equal(5).or(shape.equal(10)).or(shape.greaterThan(13.5)), () => {
      const a = S.atan(q.y, q.x);
      // the second outline only while a morph runs
      const out = outlineNode(S, a, outlineAt(0)).toVar();
      soft.assign(outlineAt(0)(3).y);
      If(morph.greaterThan(0.0005), () => {
        out.assign(mix(out, outlineNode(S, a, outlineAt(FORM_VEC4)), morph));
        soft.assign(mix(soft, outlineAt(FORM_VEC4)(3).y, morph));
      });
      sd.assign(length(q).sub(r.mul(out)));
    });
    If(shape.equal(7), () => {
      sd.assign(bandsSd(S, suv, asp, L.bands.lens, slot === null ? 0 : slot));
    });
    If(shape.equal(8), () => {
      sd.assign(-1);
    });
    If(shape.equal(9), () => {
      // the spiral: `shapeSdf`'s arms, turn and hub (layers/lens.js, the same arithmetic)
      const pitch = r.mul(0.9);
      const arms = float(1).add(floor(P.seed.mul(6)));
      const dir = float(1).sub(step(0.5, fract(P.seed.mul(7.31))).mul(2));
      const tw = float(0.8).add(fract(P.seed.mul(13.7)).mul(0.5));
      const sw = float(0.11).add(fract(P.seed.mul(29.1)).mul(0.13));
      const speed = float(0.42).add(fract(P.seed.mul(53.3)).mul(0.12));
      const om = float(Math.PI).div(float(3.8).add(fract(P.seed.mul(97.1)).mul(0.8)));
      const psi = fract(P.seed.mul(71.9)).mul(TAU);
      const lag = tw.div(speed);
      const x = P.ph.sub(lag.mul(dl).div(pitch));
      const a1 = om.mul(x);
      const a2 = a1.mul(1.7).add(psi);
      const amp = dir.mul(speed).div(1.15);
      const turned = amp.negate().mul(cos(a1).div(om).add(cos(a2).mul(0.15).div(om.mul(1.7))));
      const rate = amp.mul(sin(a1).add(sin(a2).mul(0.15)));
      const f = fract(arms.mul(S.atan(q.y, q.x)).div(TAU).sub(turned));
      const reach = max(dl, 1e-4);
      const per = lag.div(pitch);
      const out = rate.mul(per);
      const round = arms.div(reach.mul(TAU));
      const wide = sw.mul(pitch).div(tw);
      const drate = amp.mul(om).mul(cos(a1).add(cos(a2).mul(0.15 * 1.7)));
      const ddrate = amp.negate().mul(om).mul(om).mul(sin(a1).add(sin(a2).mul(0.15 * 1.7 * 1.7)));
      const over = wide.mul(per).mul(0.8);
      const grad = length(vec3(out, drate.mul(over).mul(per), round)).toVar();
      const thin = step(wide.mul(grad), sw);
      const dgrad = rate.add(ddrate.mul(over).mul(over)).negate().mul(drate).mul(per.mul(per).mul(per))
        .sub(round.mul(round).div(reach)).div(grad);
      const radial = out.mul(step(0.5, f).mul(2).sub(1)).sub(thin.mul(wide).mul(dgrad));
      const arm = abs(f.sub(0.5)).sub(min(sw, wide.mul(grad))).div(length(vec2(radial, round)));
      sd.assign(max(min(arm, dl.sub(r.mul(arms).mul(0.04))), dl.sub(r.mul(2.2))));
    });
    If(shape.equal(11), () => {
      // diagonal bars across the lens's reach
      const w = r.mul(0.9);
      const dg = q.x.add(q.y).mul(0.70710678);
      sd.assign(max(abs(dg.sub(w.mul(floor(dg.div(w)))).sub(w.mul(0.5))).sub(w.mul(0.22)), dl.sub(r.mul(4))));
    });
    If(shape.equal(12), () => {
      // concentric rings
      const w = r.mul(0.9);
      sd.assign(max(abs(dl.sub(w.mul(floor(dl.div(w)))).sub(w.mul(0.5))).sub(w.mul(0.2)), dl.sub(r.mul(2.7))));
    });
    If(shape.equal(13), () => {
      // the letterbox: bars along the top and the bottom of the picture
      sd.assign(min(yy, float(1).sub(yy)).sub(r.mul(1.4)));
    });
    // a soft form (the smoke, the ink) has an edge wider than a pixel
    const reach = max(aa, soft);
    const mask = float(1).sub(smoothstep(reach.negate(), reach, sd));

    // the picture as the chain shows it (the bloom with it), at another point
    // (a point outside the picture is mirrored back in, so no edge streaks into the corners)
    const wrap = (p) => float(1).sub(abs(mod(p, 2).sub(1)));
    // the cover's glass kaleidoscope (slot 1: `w` of the mix vec4 is GLASS_ON plus the turn, `axes` and `fold` its wedges' count and
    // share): this pixel is folded once into the cover's turning wedges about the lens's centre, mirrored the way tsl/cover-lens.js
    // folds the cover (so the scene and the cover's pieces lie in the same wedges), and every read of the picture below is moved
    // by the same shift; with no glass the shift is 0
    const glassW = formAt(2 * FORM_VEC4).w;
    const glassOn = step(GLASS_ON - 0.5, glassW);
    const glassTurn = glassW.sub(GLASS_ON);
    const glassSec = float(TAU).div(max(axes, 1));
    // the shift of the read at the point `p` (a point of the picture, as `suv` is)
    const glassAt = (p) => {
      const shift = vec2(0, 0).toVar();
      If(glassOn.greaterThan(0.5), () => {
        const gx = p.x.sub(cUV.x).mul(asp);
        const gy = p.y.sub(cUV.y).mul(sgn);
        const ga = abs(mod(S.atan(gy, gx).add(glassTurn), glassSec).sub(glassSec.mul(0.5))).sub(glassTurn);
        const gr = length(vec2(gx, gy));
        shift.assign(vec2(cUV.x.add(cos(ga).mul(gr).div(asp)), cUV.y.add(sin(ga).mul(gr).mul(sgn))).sub(p).mul(fold));
      });
      return shift;
    };
    const glassShift = glassAt(suv);
    const moved = (p) => vec2(wrap(p.x.add(glassShift.x)), wrap(p.y.add(glassShift.y)));
    const tcb = (p) => reads.now(moved(p));
    // the last picture at a point, moved by the same shift (`lit`: with its bloom)
    const prevAt = (p, lit = 0) => reads.was(moved(p), float(lit));
    // the folded picture inside the shape, eased in with the fold's share
    If(glassOn.greaterThan(0.5).and(sd.lessThan(reach)), () => {
      picture.assign(mix(toned, tcb(suv), smoothstep(0, 0.15, fold)));
    });
    const lc = picture.toVar();
    const sa = float(1).toVar();
    // the way out of the shape (y up), for the lens whose edge bends the picture
    const facing = vec2(0, 0).toVar();
    if (style0 === null || style0 === LIQUID.style) {
      const g = vec2(S.dFdx(sd), S.dFdy(sd)).toVar();
      facing.assign(g.div(max(length(g), 1e-6)));
    }
    const light = mix(u.colA, white, 0.55);
    const ink = u.colB.mul(0.06);
    const t = u.time;

    // the styles run only inside the shape
    If(sd.lessThan(reach), () => {
    // the Ikeda inside: the field, tinted with the land through it, or pure black and white
    // (in the side strips there is no field: threads of light over the picture, which stays whole behind them)
    styleIf(0, () => {
      const pulse = float(1).add(P.pulse.mul(0.25));
      const strip = shape.equal(7).and(pure.lessThan(0.5));
      const v = float(0).toVar();
      If(strip, () => {
        const [glow, share] = threads(sdv, sp, bandsEnd(S, suv, asp, L.bands.lens, slot === null ? 0 : slot), sd.negate(), P.pulse);
        lc.assign(mix(picture, glow, share));
      }).Else(() => { v.assign(ikedaField(sdv, sp)); });
      If(pure.greaterThan(0.5), () => {
        lc.assign(vec3(v));
        sa.assign(IKEDA_PURE_ALPHA);
      }).ElseIf(strip.not(), () => {
        lc.assign(mix(picture.mul(0.4), mix(picture, light.mul(pulse), 0.8), v));
        sa.assign(0.88);
      });
    });

    // thermal: the lightness through a heat ramp in the visit's own colours
    styleIf(1, () => {
      const l = clamp(lum(picture).mul(1.25), 0, 1);
      const s0 = thermal.dark;
      const s1 = thermal.second;
      const s2 = thermal.main;
      const s3 = thermal.accent;
      const s4 = mix(thermal.accent, vec3(1), 0.7);
      const ramp = mix(
        mix(mix(mix(s0, s1, smoothstep(0, 0.3, l)), s2, smoothstep(0.3, 0.6, l)), s3,
          smoothstep(0.6, 0.85, l)),
        s4, smoothstep(0.85, 1, l),
      );
      lc.assign(ramp);
    });

    // the printed looks (tsl/lens-print.js): the dither, the poster, the halftone and the toon's levels
    const print = { suv, sp, sdv, dl, glassShift, picture, lc, sa, centre: cUV, r: P.r };
    // they share the levels, the light and the inks, so these stand once in the program, not once a look
    const printed = [2, 10, 11, 12];
    const printsIf = (body) => {
      if (style0 === null) If(printed.map((n) => style.equal(n)).reduce((any, is) => any.or(is)), body);
      else if (printed.includes(style0)) body();
    };
    /** How strongly the picture changes across this pixel, over `wide` of them. */
    const outline = (wide) => {
      const e = vec2(px.mul(wide).div(res.x), px.mul(wide).div(res.y));
      const ll = (p) => sqrt(lum(at(sceneTex, p.add(glassShift)).rgb));
      const gx = ll(suv.add(vec2(e.x, 0))).sub(ll(suv.sub(vec2(e.x, 0))));
      const gy = ll(suv.add(vec2(0, e.y))).sub(ll(suv.sub(vec2(0, e.y))));
      return abs(gx).add(abs(gy));
    };
    /** The cells of a jittered grid `size` apart: how far off the nearest middle and the next one are, `near(middle, hx, hy)` told of each nearer one. */
    const shards = (size, salt, [share, rim], near) => {
      const g = d.div(size);
      const id = floor(g);
      const best = float(9).toVar();
      const second = float(9).toVar();
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const pt = id.add(vec2(ox, oy));
          const hx = lib.h13(vec3(pt, P.seed.mul(salt[0])));
          const hy = lib.h13(vec3(pt.yx, P.seed.mul(salt[0]).add(salt[1])));
          const cen = pt.add(vec2(hx, hy).mul(share).add(rim));
          const dist = length(g.sub(cen));
          If(dist.lessThan(best), () => {
            second.assign(best);
            best.assign(dist);
            near(cen, hx, hy);
          }).ElseIf(dist.lessThan(second), () => {
            second.assign(dist);
          });
        }
      }
      return second.sub(best);
    };
    printsIf(() => {
      prints.begin(print);
      styleIf(2, () => prints.dither(print));
      styleIf(10, () => prints.posterize(print));
      // toon outlines: flat levels and an ink line along every edge
      styleIf(11, () => {
        const line = smoothstep(0.12, 0.3, outline(1.5).mul(1.5));
        lc.assign(mix(prints.toon(print), vec3(0.02, 0.02, 0.03), line));
      });
      styleIf(12, () => prints.halftone(print));
    });

    // type: the track's words set large (tsl/lens-type.js)
    styleIf(3, () => {
      typeStyle({
        S, lib, u, G: L.glyph, sp, res, toned: picture, lc, sa, ink, white,
      });
    });

    // the kaleidoscope: the picture folded into the sectors of a wheel
    styleIf(4, () => {
      const n = axes;
      const sec = float(TAU).div(n);
      const a = S.atan(q.y, q.x);
      const a2 = abs(mod(a, sec).sub(sec.mul(0.5))).add(P.ph.mul(0.15));
      const rad = length(q);
      // the fold eases in and out when the axes change (a = the picture unfolded)
      const a3 = mix(a, a2, fold);
      lc.assign(tcb(toUV(rad.mul(cos(a3)), rad.mul(sin(a3)))));
    });

    // the mirror: one side of a line laid over the other
    styleIf(5, () => {
      const ang = P.rot.mul(0.3);
      const nrm = vec2(cos(ang), sin(ang));
      const tt = min(dot(d, nrm), 0);
      const dd = d.sub(nrm.mul(tt.mul(2)));
      lc.assign(tcb(toUV(dd.x, dd.y)));
    });

    // the chromatic split: the three channels apart along a line, wider on a hit
    styleIf(6, () => {
      const off = vec2(cos(P.rot).div(asp), cos(P.rot.sub(1.5707963)).mul(sgn))
        .mul(float(0.012).add(P.pulse.mul(0.02)));
      lc.assign(vec3(
        tcb(suv.add(off)).r,
        picture.g,
        tcb(suv.sub(off)).b,
      ));
    });

    // the CRT: curved glass, scanlines, a phosphor triad and a slow bright roll
    styleIf(7, () => {
      const pp = suv.sub(0.5);
      const bent = pp.mul(float(1).add(dot(pp, pp).mul(0.12))).add(0.5);
      const src = tcb(bent);
      const scan = float(0.62).add(sin(sp.y.mul(2.0944).div(px)).mul(0.38));
      const tri = mod(floor(sp.x.div(px)), 3);
      const mk = vec3(
        select(tri.lessThan(0.5), float(1.25), float(0.78)),
        select(tri.greaterThan(0.5).and(tri.lessThan(1.5)), float(1.25), float(0.78)),
        select(tri.greaterThan(1.5), float(1.25), float(0.78)),
      );
      const roll = float(1).add(sin(yy.mul(5).sub(t.mul(1.3))).mul(0.08));
      const inFrame = step(0, bent.x).mul(step(bent.x, 1)).mul(step(0, bent.y)).mul(step(bent.y, 1));
      lc.assign(src.mul(scan).mul(mk).mul(roll).mul(1.2).mul(inFrame));
    });

    // the pixel sort: bright pixels smear along their column. The brightest of ten is looked for in the bare scene, and it alone is read as
    // the picture shows it
    styleIf(8, () => {
      const cx = floor(sp.x.div(px.mul(3)));
      const act = step(0.45, lib.h11(cx.mul(0.37).add(P.seed.mul(9))));
      const reach = float(0.2).mul(lib.h11(cx.add(P.seed)).mul(0.6).add(0.4)).mul(float(0.5).add(P.pulse));
      const along = (f) => vec2(suv.x, suv.y.add(f.mul(reach).mul(sgn)));
      const bestL = lum(picture).toVar();
      const far = float(0).toVar();
      Loop(10, ({ i }) => {
        const f = float(i).add(1).div(10);
        const sl = lum(reads.bare(moved(along(f)))).mul(float(1).sub(f.mul(0.5)));
        If(sl.greaterThan(bestL), () => {
          bestL.assign(sl);
          far.assign(f);
        });
      });
      const best = picture.toVar();
      If(far.greaterThan(0), () => { best.assign(tcb(along(far)).mul(float(1).sub(far.mul(0.35)))); });
      lc.assign(mix(picture, best, act.mul(smoothstep(0.05, 0.25, bestL))));
    });

    // the slit-scan: rows slide sideways and stretch about the lens's centre, with the last picture
    // dragged under them
    styleIf(9, () => {
      const wob = sin(yy.mul(14).add(P.ph.mul(2)));
      const sx = float(1).add(sin(yy.mul(7).add(P.ph)).mul(0.35));
      const p = vec2(
        cUV.x.add(suv.x.sub(cUV.x).mul(sx)).add(wob.mul(0.02)),
        suv.y,
      );
      const now = tcb(p);
      const old = prevAt(p);
      lc.assign(mix(now, old, 0.4));
    });

    // the fisheye: a bubble that magnifies the middle of the lens
    styleIf(13, () => {
      const rb = max(P.r.mul(1.7), 0.15);
      const rr = dl.div(rb);
      const f = select(rr.lessThan(1), float(0.35).add(rr.mul(rr).mul(0.65)), float(1));
      const src = toUV(d.x.mul(f), d.y.mul(f));
      const rim = smoothstep(0.82, 1, rr).mul(float(1).sub(smoothstep(1, 1.06, rr)));
      lc.assign(tcb(src).mul(float(1).sub(rim.mul(0.35))).add(light.mul(rim.mul(0.12))));
    });

    // shattered glass: shards, each sliding its own way, with dark cracks between them
    styleIf(14, () => {
      const shard = vec2(0, 0).toVar();
      const tint = float(1).toVar();
      const gap = shards(0.11, [31, 7], [0.7, 0.15], (cen, hx, hy) => {
        shard.assign(vec2(hx.sub(0.5), hy.sub(0.5)).mul(float(0.05).add(P.pulse.mul(0.04))));
        tint.assign(float(0.85).add(hx.mul(0.3)));
      });
      const edge = float(1).sub(smoothstep(0.015, 0.07, gap));
      const src = tcb(toUV(d.x.add(shard.x), d.y.add(shard.y)));
      lc.assign(src.mul(tint).mul(float(1).sub(edge.mul(0.85))).add(white.mul(edge.mul(0.06))));
    });

    // feedback trails: the last picture dragged toward the lens's centre, streaking what is bright
    styleIf(15, () => {
      const toward = suv.sub(cUV).mul(float(0.035).add(P.pulse.mul(0.02)));
      const old1 = prevAt(suv.sub(toward));
      const old2 = prevAt(suv.sub(toward.mul(2.4)));
      lc.assign(max(picture, max(old1.mul(0.92), old2.mul(0.8))).add(light.mul(0.03)));
    });

    // liquid: a thick drop on the picture. Its bent edge shows what lies far inside it, waves run through its body, wider on a
    // beat, and part the colours; where a wave gathers the light it shines, in the scene's two colours
    styleIf(16, () => {
      const wide = r.mul(LIQUID.edge);
      const deep = clamp(sd.negate().div(wide), 0, 1);
      const slope = float(1).sub(deep).mul(float(1).sub(deep)).toVar();
      const a1 = d.x.mul(9).add(d.y.mul(5)).add(P.ph.mul(2.1)).toVar();
      const a2 = d.y.mul(12).sub(d.x.mul(7)).sub(P.ph.mul(1.7)).add(sin(a1).mul(0.7)).toVar();
      const a3 = d.x.mul(17).sub(d.y.mul(8)).add(P.ph.mul(2.9)).add(sin(a2).mul(0.9)).toVar();
      const wave = vec2(0.87, 0.49).mul(cos(a1)).add(vec2(-0.5, 0.86).mul(cos(a2)).mul(0.8)).add(vec2(0.9, -0.43).mul(cos(a3)).mul(0.45));
      const bend = wave.mul(float(LIQUID.wave).add(P.pulse.mul(LIQUID.beat))).sub(facing.mul(slope).mul(wide).mul(LIQUID.lift)).toVar();
      const through = (k) => tcb(toUV(d.x.add(bend.x.mul(k)), d.y.add(bend.y.mul(k))));
      const c1 = through(1).toVar();
      const seen = vec3(through(1 - LIQUID.part).r, c1.g, through(1 + LIQUID.part).b).toVar();
      // where the waves' crests meet the light gathers
      const crest = sin(a1).add(sin(a2).mul(0.8)).add(sin(a3).mul(0.45)).div(2.25).toVar();
      const hue = mix(u.colB, u.colA, smoothstep(-0.5, 0.5, crest));
      const own = encode(max(hue, 0)).toVar();
      const tint = own.div(max(lum(own), 0.12)).min(2.4);
      const bright = smoothstep(0.35, 0.95, crest);
      const glint = max(dot(facing, vec2(cos(P.ph.mul(0.31).add(2.1)), sin(P.ph.mul(0.31).add(2.1)))), 0);
      const lip = slope.mul(float(1).sub(slope)).mul(4);
      lc.assign(seen.mul(mix(white, tint, LIQUID.tint)).mul(float(1).add(bright.mul(float(0.32).add(P.pulse.mul(0.6))))).mul(float(1).sub(slope.mul(0.25)))
        .add(own.mul(bright.mul(0.1)))
        .add(light.mul(glint.mul(glint).mul(glint).mul(lip)).mul(float(0.16).add(P.pulse.mul(0.2)))));
    });

    // pixel melt: blocks of the picture drip down their columns, each at its own length
    styleIf(17, () => {
      const cxm = floor(sp.x.div(px.mul(6)));
      const hh = lib.h11(cxm.mul(0.73).add(P.seed.mul(9)));
      const off = hh.mul(float(0.12).add(P.pulse.mul(0.08)))
        .mul(float(0.6).add(sin(P.ph.add(hh.mul(6))).mul(0.4)));
      const sy = floor(sp.y.div(px.mul(5))).add(0.5).mul(px.mul(5)).div(res.y);
      lc.assign(tcb(vec2(suv.x, sy.add(off.mul(sgn)))));
    });

    // ascii: the scene as a grid of atlas characters (tsl/lens-ascii.js)
    styleIf(18, () => {
      asciiStyle({
        S, lib, u, G: L.glyph, P, seed: sdv, sp, res, px, tcb, lc, sa,
      });
    });

    // scanline tear: bands of rows slide sideways in bursts, their colours parting
    styleIf(19, () => {
      const band = floor(sp.y.div(px.mul(9)));
      const tk = floor(t.mul(9));
      const hh = lib.h13(vec3(band, tk, P.seed.mul(13)));
      const act = step(float(0.86).sub(P.pulse.mul(0.15)), hh);
      const sh = lib.h13(vec3(band, tk.add(3), 5)).sub(0.5).mul(0.2).mul(act);
      lc.assign(vec3(
        tcb(suv.add(vec2(sh.mul(1.15), 0))).r,
        tcb(suv.add(vec2(sh, 0))).g,
        tcb(suv.add(vec2(sh.mul(0.85), 0))).b,
      ));
    });

    // voronoi: the picture behind a window of irregular coloured panes that the music moves and lights (tsl/lens-panes.js)
    styleIf(20, () => {
      panesStyle({
        S, U: L.mosaic, slot, d, suv, asp, toUV, lc, folded: (p) => p.add(glassAt(p)).sub(glassShift), read: tcb,
      });
    });

    // neon edge: the picture's outlines glowing in the palette's two colours over a dark ground
    styleIf(21, () => {
      const edge = clamp(outline(2).mul(float(3.2).add(P.pulse.mul(1.5))), 0, 1);
      const glow = mix(u.colA, u.colB, sin(yy.mul(6).add(t)).mul(0.5).add(0.5)).mul(2.2).add(0.1);
      lc.assign(picture.mul(0.12).add(glow.mul(edge)));
      sa.assign(0.95);
    });

    // infrared: the channels crossed so greens turn pale, the brights bloom white
    styleIf(22, () => {
      const l = lum(picture);
      const ir = vec3(
        picture.g.mul(1.1).add(picture.r.mul(0.2)),
        picture.g.mul(0.55).add(picture.r.mul(0.35)).add(picture.b.mul(0.1)),
        picture.r.mul(0.6).add(picture.b.mul(0.5)),
      );
      lc.assign(mix(ir, vec3(l), 0.35).add(white.mul(smoothstep(0.7, 1, l).mul(0.25))));
    });

    // tunnel zoom: the picture pulled in toward the lens's centre along every ray
    styleIf(23, () => {
      const acc = vec3(0, 0, 0).toVar();
      const pull = float(0.22).add(P.pulse.mul(0.12));
      Loop(6, ({ i }) => {
        const f = float(1).sub(float(i).div(6).mul(pull));
        acc.addAssign(tcb(toUV(d.x.mul(f), d.y.mul(f))));
      });
      lc.assign(acc.div(6).mul(1.1));
    });

    // echo copies: the picture again, three times, each further along a line and fainter
    styleIf(24, () => {
      const o = vec2(cos(P.rot.mul(0.3)), sin(P.rot.mul(0.3))).mul(float(0.03).add(P.pulse.mul(0.02)));
      const e1 = tcb(toUV(d.x.add(o.x), d.y.add(o.y)));
      const e2 = tcb(toUV(d.x.add(o.x.mul(2)), d.y.add(o.y.mul(2))));
      const e3 = tcb(toUV(d.x.add(o.x.mul(3)), d.y.add(o.y.mul(3))));
      lc.assign(max(picture, max(e1.mul(0.75), max(e2.mul(0.55), e3.mul(0.38)))));
    });

    // mosaic: the picture in square tiles that the music splits, turns over and lifts (tsl/lens-mosaic.js)
    styleIf(MOSAIC, () => {
      mosaicStyle({
        S, at: mosaicReader(S, L.mosaic, slot), all: L.mosaic.all, sp, lc, folded: (p) => p.add(glassAt(p)).sub(glassShift), read: tcb,
      });
    });

    // ripple: rings spreading from the lens's centre bend the picture
    styleIf(26, () => {
      const w = sin(dl.mul(40).sub(P.ph.mul(6))).mul(float(0.006).add(P.pulse.mul(0.006)));
      const dir = d.div(max(dl, 0.001));
      lc.assign(tcb(toUV(d.x.add(dir.x.mul(w)), d.y.add(dir.y.mul(w)))).mul(float(1).add(w.mul(20))));
    });

    // emboss: the picture as a relief, lit from a corner, in the palette's light
    styleIf(27, () => {
      const e = vec2(px.mul(1.5).div(res.x), px.mul(1.5).div(res.y));
      const rel = lum(at(sceneTex, suv.add(glassShift).add(e)).rgb).sub(lum(at(sceneTex, suv.add(glassShift).sub(e)).rgb));
      const v = clamp(rel.mul(6).add(0.5), 0, 1);
      lc.assign(mix(picture.mul(0.25), vec3(v).mul(mix(white, u.colA.mul(1.4), 0.35)), 0.85));
    });

    // duotone: the picture in two inks, the palette's dark and light
    styleIf(28, () => {
      const l = smoothstep(0.1, 0.9, lum(picture).mul(1.2));
      lc.assign(mix(u.colB.mul(0.15), mix(u.colA, white, 0.5), l));
    });

    // swirl: the picture wound around the lens's centre, tightest in the middle
    styleIf(29, () => {
      const ang = float(1).sub(smoothstep(0, max(r.mul(1.8), 0.1), dl)).mul(float(2.5).add(P.pulse));
      const ca = cos(ang);
      const sa2 = sin(ang);
      lc.assign(tcb(toUV(ca.mul(d.x).sub(sa2.mul(d.y)), sa2.mul(d.x).add(ca.mul(d.y)))));
    });

    // the look lenses (tsl/lens-looks.js): colour split, datamosh, VHS and prism
    const lookFrame = { toned: picture, lc, suv, sp, P, sdv, asp, sgn, yy, d, dl, tcb, prevAt, glassShift };
    for (const name of LOOKS) styleIf(STYLES.indexOf(name), () => looks[name](lookFrame));

    });

    // a thin rim in the palette's light, as strong as the lens changes the picture under it: a lens that shows the picture as it
    // is has no outline (nor have the Ikeda, the liquid, whose edge is its own, the strips, all, and a soft form: a cloud's edge has no line)
    const told = lc.sub(picture);
    const rimOn = select(style.equal(0).or(style.equal(LIQUID.style)).or(shape.equal(7)).or(shape.equal(8)).or(shape.greaterThan(10.5).and(shape.lessThan(13.5))), float(0), float(1))
      .mul(float(1).sub(smoothstep(0.02, 0.04, soft)))
      .mul(smoothstep(RIM[0], RIM[1], length(told)));
    const rim = float(1).sub(smoothstep(aa.mul(1.5), aa.mul(3.5), abs(sd))).mul(rimOn);
    const k = mask.mul(amount).mul(sa);
    toned.assign(mix(toned, lc, k));
    toned.addAssign(light.mul(rim.mul(amount).mul(0.22)));
  }

  const strips = createStrips({ S, res, threads, barSeed, U: L.bands });

  const hides = (style) => (style === MOSAIC ? st.lens.greaterThan(HIDES).and(L.shape.equal(SHAPES.indexOf('full'))) : null);

  return { apply, strips, hides };
}
