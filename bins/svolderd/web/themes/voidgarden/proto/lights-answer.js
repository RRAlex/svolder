/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How a place answers the light that stands in it (./lights.js): the surfaces near it take its colour, and so does the haze behind it, so that what stands before
// the haze is dark against it. The same few lights serve both: each the middle and the length of a group of what burns.
// Nothing is reckoned where nothing burns.
//
//   GROUPS                      the lights a point of the place reads
//   createThrown(kit, loose)    the light thrown on a lit point, one for all the lights of a place: `{ P, X, C, burning, light, wash }`; `loose` for a shader with no buffer to spare
//     light(m)   what they add to a point of a drawn land (`kit.light` asks), `wash({ p, n, alb })` the same for a surface of which only the picture is known
//   answerOf(ctx)               the one of the page's own ground, walls and seabed, made at its first asking
//   answerRgb(ctx, rgb, p, n, rd)   `rgb` of such a surface at `p` (`n` its normal, either side, `rd` the way there from the eye) with that light on it, or `share` of it
//   createAirFlash(S, T)        the haze's part for the post composite (../tsl/shafts.js): `{ uniforms, add(out, uv, distance), of(uv, z) }`
//   tellAnswer(ctx, burns)      once a frame: what burns, `[{ p, c }]` (a place in the world, its light), or null

import { sstOf } from '../tsl/lib.js';

export const GROUPS = 4;
/** The places the haze lights up at: the strongest. */
const HAZES = 2;
/** The haze a flash shows: how thick it is per unit, how fast its light falls off to the sides on the screen, and how strong it is. */
export const HAZE = Object.freeze({ thick: 0.011, wide: 6, all: 0.05, power: 0.15 });
/** How many of its reaches a light goes. */
const FAR = 4;

/** A short list of plain numbers: a shader may read twelve buffers and no more, and the land's and the composite's have theirs already. */
function looseList(S, T, n) {
  const own = Array.from({ length: n }, () => S.uniform(new T.Vector4()));
  return { own, array: own.map((o) => o.value), element: (i) => own.slice(0, -1).reduceRight((rest, o, k) => S.select(i.equal(k), o, rest), own[n - 1]) };
}

export function createThrown({ S, T }, loose = false) {
  const { float, vec3, max, dot, sqrt, exp, uniform } = S;
  const sst = sstOf(S);
  const [gP, gX, gC] = [0, 0, 0].map(() => (loose ? looseList(S, T, GROUPS) : S.uniformArray(Array.from({ length: GROUPS }, () => new T.Vector4()), 'vec4')));
  const burning = uniform(0, 'int');
  /** For every light that reaches `p`: `on(e, l, c)` with its light there, the way to it and its own numbers. */
  const each = (p, on) => S.Loop({ start: 0, end: burning, type: 'int', condition: '<' }, ({ i }) => {
    const P = gP.element(i).toVar();
    const X = gX.element(i).toVar();
    const to = p.sub(P.xyz).toVar();
    const L = X.xyz.mul(S.clamp(dot(to, X.xyz).mul(X.w), -1, 1)).sub(to).toVar();
    const d2 = dot(L, L).toVar();
    const r2 = P.w.mul(P.w).toVar();
    const end = max(float(1).sub(d2.div(r2.mul(FAR * FAR))), 0).toVar();
    S.If(end.greaterThan(0), () => {
      const c = gC.element(i).toVar();
      on(c.xyz.mul(r2.div(d2.add(r2))).mul(end.mul(end)).toVar(), L.div(sqrt(d2.add(0.05))).toVar(), c);
    });
  });
  const light = ({ p, n, vd, alb, rough, gloss, ao, fres }) => {
    const sum = vec3(0).toVar();
    const gleam = vec3(0).toVar();
    const r = S.reflect(vd, n).toVar();
    const w = max(rough.mul(rough).mul(0.7).add(0.03), 0.02).toVar();
    each(p, (e, l, c) => {
      sum.addAssign(e.mul(max(dot(n, l), 0).mul(0.92).add(0.08)));
      const go = dot(l, r).toVar();
      gleam.addAssign(e.mul(exp(go.sub(1).div(w.mul(w).add(c.w)))).mul(sst(0, 0.3, go)));
    });
    return alb.mul(sum).mul(ao).mul(2.6).add(gleam.mul(fres.mul(0.9).add(0.05)).mul(gloss).mul(ao).mul(1.4));
  };
  const wash = ({ p, n, alb }) => {
    const sum = vec3(0).toVar();
    each(p, (e, l) => { sum.addAssign(e.mul(max(dot(n, l), 0).mul(0.6).add(0.3))); });
    return alb.mul(sum);
  };
  return { P: gP, X: gX, C: gC, burning, light, wash };
}

export const answerOf = (ctx) => (ctx.lightAnswer ??= createThrown(ctx, true));

export function answerRgb(ctx, rgb, p, n, rd, share = null) {
  const { S } = ctx;
  const thrown = answerOf(ctx);
  return S.Fn(() => {
    const out = rgb.toVar();
    S.If(share ? thrown.burning.greaterThan(0).and(share.greaterThan(0)) : thrown.burning.greaterThan(0), () => {
      const nn = n.mul(S.select(S.dot(n, rd).greaterThan(0), S.float(-1), S.float(1))).toVar();
      // (its own colour under its own light is not told apart here: what is bright of it answers more, and nothing stays black)
      out.addAssign(thrown.wash({ p, n: nn, alb: S.min(out.mul(1.5), 0.7).add(0.07) }).mul(share ? share.mul(1.7) : 1.7));
    });
    return out;
  })();
}

export function createAirFlash(S, T) {
  const uniforms = { flashOn: S.uniform(0, 'int'), flashAt: looseList(S, T, HAZES), flashC: looseList(S, T, HAZES) };
  return {
    uniforms,
    add(out, uv, distance) {
      S.If(uniforms.flashOn.greaterThan(0), () => {
        const sum = S.vec3(0).toVar();
        S.Loop({ start: 0, end: uniforms.flashOn, type: 'int', condition: '<' }, ({ i }) => {
          const at = uniforms.flashAt.element(i).toVar();
          const d = uv.sub(at.xy).mul(S.vec2(at.w, 1)).toVar();
          sum.addAssign(uniforms.flashC.element(i).xyz.mul(S.exp(S.dot(d, d).mul(at.z).negate()).add(HAZE.all)));
        });
        out.addAssign(sum.mul(S.float(1).sub(S.exp(distance().mul(-HAZE.thick)))));
      });
    },
    /** What `add` adds, with no branch and no loop (a `select` is written as a branch): for a colour that a program reads at dozens of places. */
    of(uv, z) {
      const lit = uniforms.flashAt.own.map((at, i) => {
        const d = uv.sub(at.xy).mul(S.vec2(at.w, 1));
        const on = S.clamp(S.float(uniforms.flashOn).sub(i), 0, 1);
        return uniforms.flashC.own[i].xyz.mul(S.exp(S.dot(d, d).mul(at.z).negate()).add(HAZE.all)).mul(on);
      });
      return lit.reduce((a, b) => a.add(b)).mul(S.float(1).sub(S.exp(z.mul(-HAZE.thick))));
    },
  };
}

let spot = null;
export function tellAnswer(ctx, burns) {
  const un = ctx.air?.uniforms;
  if (!un?.flashAt) return;
  let n = 0;
  if (burns && ctx.camera) {
    spot ??= new ctx.T.Vector3();
    for (const { p, c } of burns) {
      if (n >= HAZES) break;
      if (!Number.isFinite(c[0] + c[1] + c[2])) continue;
      spot.set(p[0], p[1], p[2]).project(ctx.camera);
      if (!(spot.z < 1) || Math.abs(spot.x) > 2.5 || Math.abs(spot.y) > 2.5) continue;
      un.flashAt.array[n].set(spot.x * 0.5 + 0.5, 0.5 - spot.y * 0.5, HAZE.wide, ctx.camera.aspect ?? 1.6);
      un.flashC.array[n].set(c[0] * HAZE.power, c[1] * HAZE.power, c[2] * HAZE.power, 0);
      n++;
    }
  }
  un.flashOn.value = n;
}
