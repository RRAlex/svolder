/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The shaders of the four look lenses (layers/lens-looks.js: colour split, datamosh, VHS, prism), written into the
// lens of tsl/lens.js one style at a time (each a constant in a lens composite, a branch in the full one).
//
//   createLooksUniforms(S)   `{ fx }`: 1 while the chain keeps the previous picture (datamosh reads it), else 0
//   createLooks(parts)       `{ colorsplit, datamosh, vhs, prism }`, each `(c) => void` writing the lens's colour
//                            `c.lc` from the lens frame `c`
//
// `c`: `toned` (the picture here), `lc` (the lens's colour variable), `suv` (the picture's uv, y down: 0 at the top),
// `sp` (it in pixels), `P` (the slot's uniforms), `sdv` (its seed), `asp`, `sgn` (-1: an angle's y is up, the uv's down),
// `yy` (y up: 0 at the bottom), `d` and `dl` (the point from the lens's centre in picture heights, y up, and its length),
// `tcb(uv)` (the picture at a point) and `wrap(p)`.

import {
  SPLIT, MOSH, VHS, PRISM,
} from '../layers/lens-looks.js';

const TAU = 6.28318530718;

export function createLooksUniforms(S) {
  return { fx: S.uniform(1) };
}

/** `parts`: the lens's own (`S`, `lib`, `u`, `L`, `st`, `sceneTex`, `prevTex`, `bloomTex`, `res`, `px`, `tone`, `encode`, `lum`, `at`). */
export function createLooks(parts) {
  const {
    S, lib, u, L, st, sceneTex, prevTex, bloomTex, res, px, tone, encode, lum, at,
  } = parts;
  const {
    vec2, vec3, float, mix, clamp, abs, floor, fract, step, smoothstep, sin, cos, If, atan,
  } = S;
  const white = vec3(1, 1, 1);

  /** The scene pass (raw) at a point, mirrored back in as `tcb` does. */
  const wrapped = (wrap, p0) => vec2(wrap(p0.x), wrap(p0.y));
  /** The previous picture as the chain shows it, at a point. */
  const prevAt = (wrap, p0) => encode(tone(at(prevTex, wrapped(wrap, p0)).rgb));
  /** The previous picture with the bloom of the frame under it, at a point: what a held block shows. */
  const prevLit = (wrap, p0) => {
    const q = wrapped(wrap, p0);
    return encode(tone(at(prevTex, q).rgb.add(at(bloomTex, q).rgb.mul(st.bloom))));
  };

  function colorsplit({
    lc, suv, P, asp, sgn, d, dl, tcb,
  }) {
    // the directions start on the ray out from the lens's centre, 120 degrees apart, turned by the beat; the reach grows with the distance
    const a0 = atan(d.y, d.x).add(P.pulse.mul(SPLIT.turn)).add(P.ph.mul(SPLIT.drift));
    const mag = float(SPLIT.base).add(P.pulse.mul(SPLIT.beat)).mul(float(0.5).add(smoothstep(0, 0.5, dl).mul(SPLIT.radial)));
    const chan = (k) => {
      const a = a0.add(k * TAU / 3);
      return vec2(cos(a).div(asp), sin(a).mul(sgn)).mul(mag);
    };
    lc.assign(vec3(
      tcb(suv.add(chan(0))).r,
      tcb(suv.add(chan(1))).g,
      tcb(suv.add(chan(2))).b,
    ));
  }

  function datamosh({
    toned, lc, suv, sp, P, sdv, sgn, wrap, glassShift,
  }) {
    const blkPx = px.mul(MOSH.block);
    const blk = floor(sp.div(blkPx));
    const centre = blk.add(0.5).mul(blkPx).div(res).toVar();
    const tick = floor(u.gt.mul(MOSH.hz));
    const h = lib.h13(vec3(blk, tick.add(sdv.mul(17)))).toVar();
    const holdShare = float(MOSH.hold).add(P.pulse.mul(MOSH.holdKick));
    const held = step(float(1).sub(holdShare), h).toVar();
    const ang = sdv.mul(TAU).add(P.ph.mul(0.2));
    const dir = vec2(cos(ang), sin(ang).mul(sgn)).toVar();
    // where this pixel reads the scene: moved by the cover's glass kaleidoscope while it shows (tsl/lens.js), else the pixel itself
    const from = suv.add(glassShift).toVar();
    If(L.looks.fx.greaterThan(0.5), () => {
      // the kept previous picture: smeared along the direction where the scene changed (scene against scene, both raw),
      // frozen with its bloom in the held blocks
      const act = clamp(abs(lum(at(sceneTex, from).rgb).sub(lum(at(prevTex, from).rgb))).mul(MOSH.act), 0, 1);
      const smear = prevAt(wrap, from.sub(dir.mul(act.mul(MOSH.smear).add(MOSH.smearBase))));
      lc.assign(mix(mix(toned, smear, act.mul(0.85)), prevLit(wrap, centre.add(glassShift)), held));
    }).Else(() => {
      // no kept picture: one tap of this frame, displaced, or the block's centre where it holds
      const at1 = mix(suv.sub(dir.mul(h.mul(MOSH.cheap))), centre, held);
      const tap = encode(tone(at(sceneTex, wrapped(wrap, at1.add(glassShift))).rgb));
      lc.assign(mix(toned, tap, mix(float(0.6), float(1), held)));
    });
  }

  function vhs({
    lc, suv, sp, P, sdv, yy, d, tcb,
  }) {
    const t = u.time;
    const row = floor(sp.y.div(px.mul(2)));
    const tick = floor(t.mul(VHS.hz));
    const jit = lib.h13(vec3(row, tick, sdv.mul(9))).sub(0.5).mul(VHS.jitter);
    const wob = sin(yy.mul(VHS.wobF).add(t.mul(VHS.wobS))).mul(VHS.wob);
    // the band rolls up through the lens: its position is a share of the lens's height, so it is in the lens wherever that is
    const yb = d.y.div(P.r.mul(2)).add(0.5);
    const bandAt = fract(t.mul(VHS.roll).add(sdv));
    const band = float(1).sub(smoothstep(0, VHS.bandH, abs(fract(yb.sub(bandAt).add(0.5)).sub(0.5))));
    const head = float(1).sub(smoothstep(0, VHS.head, yy));
    const shiftX = wob
      .add(jit.mul(float(0.5).add(band.mul(3))))
      .add(band.mul(VHS.tear).mul(sin(yy.mul(180).add(t.mul(20)))))
      .add(head.mul(VHS.headShift).mul(lib.h11(row.add(tick))))
      .add(P.pulse.mul(0.003));
    const p0 = vec2(suv.x.add(shiftX), suv.y);
    const c0 = tcb(p0);
    const col = vec3(
      tcb(p0.add(vec2(VHS.bleed, 0))).r,
      c0.g,
      tcb(p0.sub(vec2(VHS.bleed * 0.8, 0))).b,
    );
    const noise = lib.h13(vec3(floor(sp.div(vec2(px.mul(2), px))), tick));
    lc.assign(mix(vec3(lum(c0)), col, VHS.soft).mul(1.04)
      .add(white.mul(noise.mul(band).mul(VHS.static)))
      .add(noise.sub(0.5).mul(0.05)));
  }

  function prism({
    toned, lc, suv, P, sdv, asp, sgn, tcb,
  }) {
    const n = float(PRISM.min).add(floor(fract(sdv.mul(PRISM.seedMul)).mul(PRISM.max - PRISM.min + 1))).min(PRISM.max).toVar();
    const a0 = P.rot.mul(0.5).add(P.ph.mul(0.2)).toVar();
    const widen = float(1).add(P.pulse.mul(PRISM.beat)).toVar();
    const acc = vec3(0, 0, 0).toVar();
    for (let k = 0; k < PRISM.max; k++) {
      // a copy: its angle, its reach, its rainbow weight; the first PRISM.min always, the rest only while the use draws them
      const tap = () => {
        const a = a0.add(float(k).mul(TAU).div(n));
        const rad = widen.mul(PRISM.reach * (0.6 + k * PRISM.spread));
        const off = vec2(cos(a).div(asp), sin(a).mul(sgn)).mul(rad);
        const w = cos(vec3(float(k).div(n)).sub(vec3(0, 1 / 3, 2 / 3)).mul(TAU)).mul(0.5).add(0.5);
        acc.addAssign(tcb(suv.add(off)).mul(w));
      };
      if (k < PRISM.min) tap();
      else If(n.greaterThan(k + 0.5), tap);
    }
    lc.assign(mix(acc.div(n.mul(0.5)).mul(1.1), toned, PRISM.keep));
  }

  return {
    colorsplit, datamosh, vhs, prism,
  };
}
