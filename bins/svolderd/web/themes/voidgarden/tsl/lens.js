/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The lenses in TSL: one style (layers/lens.js STYLES) drawn inside one shape (SHAPES, as signed
// distance fields written here the way `shapeSdf` there writes them), in the post chain's composite
// and nowhere else: no target of its own. The style and the shape are uniforms, so a lens costs
// nothing at rest (the composite's branch is skipped) and one lens at a time costs one style's taps.
// The Ikeda style is a field of barcode columns scrolling at their own speeds with rows of data bits
// that change many times a second, half of each column white and half black on average so the
// mean brightness stays steady; blended it is tinted to the palette with the land through it, and pure
// black and white on a drop of a noisy track. The old barcode accent is the same field in the side
// strips, drawn on its own after the lens.
//
//   createLensUniforms(T, S)       the lens's uniforms: `{ style, shape, pure, r, c, rot, ph, pulse,
//                                  seed }`
//   createLens(parts)              `apply(toned, amount)` (the lens) and `strips(toned, amount)` (the
//                                  barcode accent): the nodes the composite calls with its
//                                  display-referred colour variable; `parts` are the composite's own
//                                  helpers (see there)

import { IKEDA_PURE_ALPHA, STRIPS_ALPHA } from '../layers/lens.js';

/** Whether the picture's y is down (screenUV starts at the top on this renderer): the lens works
 * with y up, as the layer's numbers do. */
const FLIP_Y = true;

/** The accent's strips: the width, in screen heights, of the side strips of the old barcode. */
const STRIP_W = 0.058;

export function createLensUniforms(T, S) {
  const { uniform } = S;
  return {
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
 * `parts`: `S`, `lib`, `u`, `L` (the uniforms), `st` (the strengths), `sceneTex`, `prevTex`, `bloomTex`,
 * `res`, `px`, `tone`, `encode`, `lum`, `bayer4`, `at`, `barSeed` (the accent's pattern seed).
 */
export function createLens(parts) {
  const {
    S, lib, u, L, st, sceneTex, prevTex, bloomTex, res, px, tone, encode, lum, bayer4, at, barSeed,
  } = parts;
  const {
    vec2, vec3, float, mix, clamp, abs, floor, fract, step, smoothstep, sin, cos, mod, select, If,
    Loop, screenUV, min, max, sign, sqrt, length, dot,
  } = S;
  const TAU = 6.28318530718;
  const white = vec3(1, 1, 1);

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
    const bar = step(0.5, lib.h11(col.mul(0.613).add(cell.mul(0.31)).add(sdv.mul(7))));
    const band = floor(sp.y.div(px.mul(26)));
    const isData = step(lib.h11(band.mul(0.91).add(sdv.mul(5))), 0.34);
    const bw = px.mul(4);
    const bit = step(0.5, lib.h13(vec3(floor(sp.x.div(bw)), band, floor(u.gt.mul(45)))))
      .mul(step(fract(sp.x.div(bw)), 0.7))
      .mul(step(fract(sp.y.div(px.mul(26))), 0.55));
    return mix(bar, bit, isData);
  }

  function apply(toned, amount) {
    const asp = res.x.div(res.y);
    const aa = float(1.5).div(res.y);
    const style = L.style;
    const shape = L.shape;
    const pure = L.pure;
    const r = L.r;
    const sdv = L.seed;
    const yy = FLIP_Y ? float(1).sub(screenUV.y) : screenUV.y;
    const sgn = FLIP_Y ? -1 : 1;
    const cUV = vec2(L.c.x, FLIP_Y ? float(1).sub(L.c.y) : L.c.y);
    // the point in the shape's frame (heights, y up), turned by the lens's own angle
    const d = vec2(screenUV.x.sub(L.c.x).mul(asp), yy.sub(L.c.y));
    const cr = cos(L.rot);
    const sr = sin(L.rot);
    const q = vec2(cr.mul(d.x).add(sr.mul(d.y)), cr.mul(d.y).sub(sr.mul(d.x)));
    const toUV = (dx, dy) => vec2(cUV.x.add(dx.div(asp)), cUV.y.add(dy.mul(sgn)));
    const sp = screenUV.mul(res);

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
      sd.assign(abs(q.y).sub(r.mul(0.45)));
    });
    If(shape.equal(5), () => {
      const a = S.atan(q.y, q.x);
      sd.assign(length(q).sub(r.mul(float(1)
        .add(sin(a.mul(5).add(L.ph)).mul(0.18))
        .add(sin(a.mul(3).sub(L.ph.mul(1.7))).mul(0.1)))));
    });
    If(shape.equal(7), () => {
      sd.assign(min(screenUV.x, float(1).sub(screenUV.x)).mul(asp).sub(r));
    });
    If(shape.equal(8), () => {
      sd.assign(-1);
    });
    const mask = float(1).sub(smoothstep(aa.negate(), aa, sd));

    // the picture as the chain shows it (the bloom with it), at another point
    // (a point outside the picture is mirrored back in, so no edge streaks into the corners)
    const wrap = (p) => float(1).sub(abs(mod(p, 2).sub(1)));
    const tcb = (p0) => {
      const p = vec2(wrap(p0.x), wrap(p0.y));
      return encode(tone(at(sceneTex, p).rgb.add(at(bloomTex, p).rgb.mul(st.bloom))));
    };
    const lc = toned.toVar();
    const sa = float(1).toVar();
    const light = mix(u.colA, white, 0.55);
    const ink = u.colB.mul(0.06);
    const t = u.time;

    // the styles run only inside the shape
    If(sd.lessThan(aa), () => {
    // the Ikeda inside: the field, tinted with the land through it, or pure black and white
    If(style.equal(0), () => {
      const v = ikedaField(sdv, sp);
      const pulse = float(1).add(L.pulse.mul(0.25));
      If(pure.greaterThan(0.5), () => {
        lc.assign(vec3(v));
        sa.assign(IKEDA_PURE_ALPHA);
      }).Else(() => {
        lc.assign(mix(toned.mul(0.4), mix(toned, light.mul(pulse), 0.8), v));
        sa.assign(0.88);
      });
    });

    // thermal: the lightness through a heat ramp, tinted a little to the palette
    If(style.equal(1), () => {
      const l = clamp(lum(toned).mul(1.25), 0, 1);
      const s0 = vec3(0.02, 0, 0.12);
      const s1 = vec3(0.5, 0.05, 0.55);
      const s2 = vec3(0.95, 0.25, 0.1);
      const s3 = vec3(1, 0.85, 0.2);
      const s4 = vec3(1, 1, 0.85);
      const ramp = mix(
        mix(mix(mix(s0, s1, smoothstep(0, 0.3, l)), s2, smoothstep(0.3, 0.6, l)), s3,
          smoothstep(0.6, 0.85, l)),
        s4, smoothstep(0.85, 1, l),
      );
      lc.assign(ramp.mul(mix(vec3(1, 1, 1), u.colA.mul(1.6).add(0.2), 0.3)));
    });

    // the 1-bit dither: ink and paper from the palette
    If(style.equal(2), () => {
      const paper = mix(u.colA, white, 0.7);
      lc.assign(mix(ink, paper, step(bayer4(sp.div(px.mul(2))), lum(toned).mul(1.15).add(0.03))));
    });

    // glyphs: a cell is a mark that gets denser with the light of the picture under it
    If(style.equal(3), () => {
      const cs = vec2(px.mul(8), px.mul(14));
      const cell = floor(sp.div(cs));
      const cuv = cell.add(0.5).mul(cs).div(res);
      const src = tcb(cuv);
      const lvl = clamp(lum(src).mul(1.4), 0, 0.999);
      const g = fract(sp.div(cs)).sub(0.5);
      const box = (hx, hy) => step(abs(g.x), hx).mul(step(abs(g.y), hy));
      const n = floor(lvl.mul(6));
      const gly = float(0).toVar();
      If(n.equal(1), () => {
        gly.assign(step(length(g.mul(vec2(1, 0.57))), 0.13));
      });
      If(n.equal(2), () => {
        gly.assign(box(0.3, 0.06));
      });
      If(n.equal(3), () => {
        gly.assign(max(box(0.07, 0.38), box(0.3, 0.06)));
      });
      If(n.equal(4), () => {
        const hx = step(abs(abs(g.x).sub(0.17)), 0.05).mul(step(abs(g.y), 0.38));
        const hy = step(abs(abs(g.y).sub(0.17)), 0.05).mul(step(abs(g.x), 0.32));
        gly.assign(max(hx, hy));
      });
      If(n.greaterThan(4.5), () => {
        gly.assign(box(0.38, 0.4));
      });
      const fg = mix(mix(u.colB, white, 0.35), src, 0.4).mul(1.3);
      lc.assign(mix(toned.mul(0.1).add(ink), fg, gly));
      sa.assign(0.96);
    });

    // the kaleidoscope: the picture folded into the sectors of a wheel
    If(style.equal(4), () => {
      const n = floor(float(5).add(L.seed.mul(4)));
      const sec = float(TAU).div(n);
      const a = S.atan(q.y, q.x);
      const a2 = abs(mod(a, sec).sub(sec.mul(0.5))).add(L.ph.mul(0.15));
      const rad = length(q);
      lc.assign(tcb(toUV(rad.mul(cos(a2)), rad.mul(sin(a2)))));
    });

    // the mirror: one side of a line laid over the other
    If(style.equal(5), () => {
      const ang = L.rot.mul(0.3);
      const nrm = vec2(cos(ang), sin(ang));
      const tt = min(dot(d, nrm), 0);
      const dd = d.sub(nrm.mul(tt.mul(2)));
      lc.assign(tcb(toUV(dd.x, dd.y)));
    });

    // the chromatic split: the three channels apart along a line, wider on a hit
    If(style.equal(6), () => {
      const off = vec2(cos(L.rot).div(asp), cos(L.rot.sub(1.5707963)).mul(sgn))
        .mul(float(0.012).add(L.pulse.mul(0.02)));
      lc.assign(vec3(
        tcb(screenUV.add(off)).r,
        toned.g,
        tcb(screenUV.sub(off)).b,
      ));
    });

    // the CRT: curved glass, scanlines, a phosphor triad and a slow bright roll
    If(style.equal(7), () => {
      const pp = screenUV.sub(0.5);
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

    // the pixel sort: bright pixels smear along their column
    If(style.equal(8), () => {
      const cx = floor(sp.x.div(px.mul(3)));
      const act = step(0.45, lib.h11(cx.mul(0.37).add(L.seed.mul(9))));
      const reach = float(0.2).mul(lib.h11(cx.add(L.seed)).mul(0.6).add(0.4)).mul(float(0.5).add(L.pulse));
      const best = toned.toVar();
      const bestL = lum(toned).toVar();
      Loop(10, ({ i }) => {
        const f = float(i).add(1).div(10);
        const s = tcb(vec2(screenUV.x, screenUV.y.add(f.mul(reach).mul(sgn))));
        const sl = lum(s).mul(float(1).sub(f.mul(0.5)));
        If(sl.greaterThan(bestL), () => {
          bestL.assign(sl);
          best.assign(s.mul(float(1).sub(f.mul(0.35))));
        });
      });
      lc.assign(mix(toned, best, act.mul(smoothstep(0.05, 0.25, bestL))));
    });

    // the slit-scan: rows slide sideways and stretch about the lens's centre, with the last picture
    // dragged under them
    If(style.equal(9), () => {
      const wob = sin(yy.mul(14).add(L.ph.mul(2)));
      const sx = float(1).add(sin(yy.mul(7).add(L.ph)).mul(0.35));
      const p = vec2(
        cUV.x.add(screenUV.x.sub(cUV.x).mul(sx)).add(wob.mul(0.02)),
        screenUV.y,
      );
      const now = tcb(p);
      const old = encode(tone(at(prevTex, vec2(wrap(p.x), wrap(p.y))).rgb));
      lc.assign(mix(now, old, 0.4));
    });

    // posterize: a few flat levels per channel, a little more saturated
    If(style.equal(10), () => {
      const q4 = floor(toned.mul(3.5).add(0.5)).div(3.5);
      lc.assign(mix(vec3(lum(q4)), q4, 1.3));
    });

    // toon outlines: flat levels and an ink line along every edge
    If(style.equal(11), () => {
      const e = vec2(px.mul(1.5).div(res.x), px.mul(1.5).div(res.y));
      const ll = (p) => sqrt(lum(at(sceneTex, p).rgb));
      const gx = ll(screenUV.add(vec2(e.x, 0))).sub(ll(screenUV.sub(vec2(e.x, 0))));
      const gy = ll(screenUV.add(vec2(0, e.y))).sub(ll(screenUV.sub(vec2(0, e.y))));
      const line = smoothstep(0.12, 0.3, abs(gx).add(abs(gy)).mul(1.5));
      lc.assign(mix(floor(toned.mul(4).add(0.5)).div(4), vec3(0.02, 0.02, 0.03), line));
    });

    // halftone: dots of the palette's light on a turned grid, sized by the picture's light
    If(style.equal(12), () => {
      const cz = px.mul(7);
      const ang = 0.785398;
      const ca = cos(ang);
      const sb = sin(ang);
      const rp = vec2(ca.mul(sp.x).add(sb.mul(sp.y)), ca.mul(sp.y).sub(sb.mul(sp.x))).div(cz);
      const cid = floor(rp).add(0.5);
      const loc = rp.sub(cid);
      const centre = vec2(ca.mul(cid.x).sub(sb.mul(cid.y)), sb.mul(cid.x).add(ca.mul(cid.y)))
        .mul(cz).div(res);
      const l = lum(tcb(centre));
      const rad = sqrt(clamp(l, 0, 1)).mul(0.78);
      const dot0 = float(1).sub(smoothstep(rad.sub(0.1), rad.add(0.1), length(loc)));
      lc.assign(mix(toned.mul(0.06).add(ink), mix(u.colA, white, 0.3), dot0));
      sa.assign(0.96);
    });

    // the fisheye: a bubble that magnifies the middle of the lens
    If(style.equal(13), () => {
      const rb = max(L.r.mul(1.7), 0.15);
      const rr = dl.div(rb);
      const f = select(rr.lessThan(1), float(0.35).add(rr.mul(rr).mul(0.65)), float(1));
      const src = toUV(d.x.mul(f), d.y.mul(f));
      const rim = smoothstep(0.82, 1, rr).mul(float(1).sub(smoothstep(1, 1.06, rr)));
      lc.assign(tcb(src).mul(float(1).sub(rim.mul(0.35))).add(light.mul(rim.mul(0.12))));
    });

    // shattered glass: shards, each sliding its own way, with dark cracks between them
    If(style.equal(14), () => {
      const g = d.div(0.11);
      const id = floor(g);
      const best = float(9).toVar();
      const second = float(9).toVar();
      const shard = vec2(0, 0).toVar();
      const tint = float(1).toVar();
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const pt = id.add(vec2(ox, oy));
          const hx = lib.h13(vec3(pt, L.seed.mul(31)));
          const hy = lib.h13(vec3(pt.yx, L.seed.mul(31).add(7)));
          const cen = pt.add(vec2(hx, hy).mul(0.7).add(0.15));
          const dist = length(g.sub(cen));
          If(dist.lessThan(best), () => {
            second.assign(best);
            best.assign(dist);
            shard.assign(vec2(hx.sub(0.5), hy.sub(0.5)).mul(float(0.05).add(L.pulse.mul(0.04))));
            tint.assign(float(0.85).add(hx.mul(0.3)));
          }).ElseIf(dist.lessThan(second), () => {
            second.assign(dist);
          });
        }
      }
      const edge = float(1).sub(smoothstep(0.015, 0.07, second.sub(best)));
      const src = tcb(toUV(d.x.add(shard.x), d.y.add(shard.y)));
      lc.assign(src.mul(tint).mul(float(1).sub(edge.mul(0.85))).add(white.mul(edge.mul(0.06))));
    });

    });

    // a thin rim in the palette's light shows the shape (not for the Ikeda, the strips, or all)
    const rimOn = select(style.equal(0).or(shape.greaterThan(6.5)), float(0), float(1));
    const rim = float(1).sub(smoothstep(aa.mul(1.5), aa.mul(3.5), abs(sd))).mul(rimOn);
    const k = mask.mul(amount).mul(sa);
    toned.assign(mix(toned, lc, k));
    toned.addAssign(light.mul(rim.mul(amount).mul(0.22)));
  }

  /** The strips accent (the old barcode): the Ikeda field, pure black and white, at the two sides,
   * drawn on its own after the lens, so a lens and an accent play together. */
  function strips(toned, amount) {
    const asp = res.x.div(res.y);
    const aa = float(1.5).div(res.y);
    const sd = min(screenUV.x, float(1).sub(screenUV.x)).mul(asp).sub(STRIP_W);
    const mask = float(1).sub(smoothstep(aa.negate(), aa, sd));
    const v = ikedaField(barSeed, screenUV.mul(res));
    toned.assign(mix(toned, vec3(v), mask.mul(amount.min(1)).mul(STRIPS_ALPHA)));
  }

  return { apply, strips };
}
