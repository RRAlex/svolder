/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The liquid ground in TSL, the twin of layers/melt-plan.js: the uniforms a melt writes, the weight and the height the
// land's rings and whatever stands on them move by, and the liquid's shading (a reflecting surface in the scene's palette,
// contour lines drawn out into flow lines, a lip at the front, a cracked crust where it sets). No new sampled texture, and
// one uniform array (the kicks' rings).
//
//   createMeltNodes(ctx)        `{ uni, write(u, look), weight(x, z, h), height(x, z, h, m), vertex(node),
//                               ride(x, z, foot), colour(args) }`

import { shading } from '../layers/sky.js';
import { MELT, FINISHES, FORMS } from '../layers/melt-plan.js';

const TAU = Math.PI * 2;

export function createMeltNodes(ctx) {
  const { T, S } = ctx;
  const u = ctx.u.to?.ground ?? ctx.u; // its cable's levels (layers.js)
  const sh = shading(ctx);
  const { env, fogCol, sst, nd2 } = sh;
  const {
    float, vec2, vec3, vec4, mix, sin, max, min, exp, abs, fract, length, atan, dot, pow, normalize, reflect, uniform,
    uniformArray, varying, fwidth, Fn,
  } = S;
  const spots = uniformArray(Array.from({ length: MELT.pulses }, () => new T.Vector4(-99, 0, 0, 0)), 'vec4');
  const uni = {
    at: uniform(new T.Vector4(0, 0, 0, -40)), // cx, cz, front, crust
    wave: uniform(new T.Vector4(26, 1.3, 0, 0)), // wavelength, height, phase, form
    dir: uniform(new T.Vector4(0, 1, 3, 2.2)), // the swells' direction, the spiral's arms, the flow lines' spacing
    fin: uniform(new T.Vector4(1, 0, 0, 0.5)), // the finish's weights (chrome, ink, magma), the hue
    soft: uniform(0), // 1: the patches, lines and lit edges drawn together (under the outline lens)
  };

  /** Write a melt's numbers (`n`: melt-plan.js's `meltUniforms`) and its look. */
  function write(n, look) {
    uni.at.value.set(n.cx, n.cz, n.front, n.crust);
    uni.wave.value.set(n.wave, n.amp, n.phase, FORMS.indexOf(n.form));
    uni.dir.value.set(n.dx, n.dz, n.arms, look.flow);
    const f = FINISHES.indexOf(look.finish);
    uni.fin.value.set(f === 0 ? 1 : 0, f === 1 ? 1 : 0, f === 2 ? 1 : 0, look.hue);
    for (let i = 0; i < MELT.pulses; i++) {
      const p = n.pulses[i];
      spots.array[i].set(p.radius, p.amp, 0, 0);
    }
  }

  const wave = Fn(([x, z]) => {
    const rx = x.sub(uni.at.x).toVar();
    const rz = z.sub(uni.at.y).toVar();
    const d = length(vec2(rx, rz)).toVar();
    const k = float(TAU).div(uni.wave.x).toVar();
    const form = uni.wave.w;
    const swell = rx.mul(uni.dir.x).add(rz.mul(uni.dir.y));
    const spiral = d.add(atan(rz, rx.add(1e-4)).mul(uni.dir.z).div(k));
    const q = S.select(form.lessThan(0.5), d, S.select(form.lessThan(1.5), swell, spiral));
    const q2 = rx.mul(uni.dir.y).sub(rz.mul(uni.dir.x));
    const phase = uni.wave.z;
    const w = sin(k.mul(q).sub(phase)).mul(0.65)
      .add(sin(k.mul(0.8).mul(q2).add(phase.mul(0.7)).add(sin(k.mul(0.45).mul(q)).mul(2))).mul(0.35))
      .mul(uni.wave.y).toVar();
    for (let i = 0; i < MELT.pulses; i++) {
      const p = spots.element(i);
      const e = d.sub(p.x).div(MELT.pulse.width);
      w.addAssign(p.y.mul(exp(e.mul(e).negate())));
    }
    return w;
  });

  const weight = Fn(([x, z, h]) => {
    const d = length(vec2(x.sub(uni.at.x), z.sub(uni.at.y))).toVar();
    const m = float(1).sub(sst(uni.at.z.sub(MELT.frontSoft), uni.at.z, d))
      .mul(sst(uni.at.w.sub(MELT.crustSoft), uni.at.w, d))
      .mul(sst(MELT.wet[0], MELT.wet[1], h));
    return m.mul(S.step(0.001, uni.at.z));
  });

  /** A height after the slump: tall walls come down further than low ground. */
  const low = (h) => h.mul(MELT.slump.keep).div(max(h, 0).div(MELT.slump.soft).add(1));
  /** The liquid's height over ground of height `h` at weight `m`. */
  const height = (x, z, h, m) => mix(h, max(MELT.floor, low(h).add(MELT.slump.base).add(wave(x, z))), m);

  /** A vertex of the land: `{ position, weight }`. */
  const vertex = (node) => {
    const m = weight(node.x, node.z, node.y);
    return { position: vec3(node.x, height(node.x, node.z, node.y, m), node.z), weight: varying(m, 'vMelt') };
  };

  /** How far something standing at (x, z) on ground of height `foot` moves. */
  const ride = (x, z, foot) => {
    const h = max(foot, 0);
    return height(x, z, h, weight(x, z, h)).sub(h);
  };

  /** The colour of the ground at weight `m` (`col`: the solid ground's own, `h` its height before the melt, `n` its
   * normal without the near detail, `p` the drawn place, `vd` the look, `dist` from the camera). */
  function colour({
    col, h, n, p, vd, dist, m,
  }) {
    const xz = p.xz;
    const e = float(0.6);
    const w0 = wave(xz.x, xz.y).toVar();
    const gx = wave(xz.x.add(e), xz.y).sub(w0).div(e);
    const gz = wave(xz.x, xz.y.add(e)).sub(w0).div(e);
    // the liquid's slope: the waves', and only what the slump leaves of the land's own
    const squash = max(h, 0).div(MELT.slump.soft).add(1);
    const left = float(MELT.slump.keep * 0.5).div(squash.mul(squash));
    const own = vec2(n.x, n.z).div(max(n.y, 0.25)).mul(mix(float(1), left, sst(0, 0.6, m)));
    const slope = own.sub(vec2(gx, gz).mul(m).mul(1.5)).toVar();
    const nl = normalize(vec3(slope.x, 1, slope.y)).toVar();
    const facing = max(dot(nl, vd.negate()), 0).toVar();
    const rf = reflect(vd, nl).toVar();
    const r = normalize(vec3(rf.x, abs(rf.y).add(0.03), rf.z));
    const fres = pow(float(1).sub(facing), 3).mul(0.85).add(0.15).toVar();
    const phase = uni.wave.z;
    const d = length(vec2(xz.x.sub(uni.at.x), xz.y.sub(uni.at.y))).toVar();
    // far off the patches draw together, so an outline pass does not trace each of them
    const far = max(sst(50, 190, dist), uni.soft).toVar();
    const hard = float(1).sub(uni.soft.mul(0.85)).toVar();
    // what it mirrors: the sky, and long streaks in the pair's two colours
    const sky = fogCol(r).toVar();
    const streak = sin(slope.x.mul(4.2).add(slope.y.mul(2.6)).add(w0.mul(0.9)).add(d.mul(0.045)).sub(phase.mul(0.25)))
      .mul(0.5).add(0.5).toVar();
    const shine = mix(pow(streak, 5), float(0.25), far);
    const pick = sst(0, 1, sin(d.mul(0.021).add(uni.fin.w.mul(TAU)).add(slope.x.mul(0.8))).mul(0.5).add(0.5)).toVar();
    const tint = mix(u.colA, u.colB, pick).toVar();
    const glint = pow(max(dot(r, env.sunDir), 0), 60).mul(1.6);
    const spec = env.sunC.mul(min(env.sunI.mul(glint), 1.6));
    const crest = sst(uni.wave.y.mul(0.45), uni.wave.y.mul(1.15), w0).toVar();
    // flow lines: the land's contours, drawn out and carried by the waves; none where they would pack together
    const drift = nd2(xz.mul(0.02).add(vec2(phase.mul(0.03), phase.mul(-0.02)))).x.toVar();
    const tall = max(h, 0).div(max(h, 0).div(MELT.slump.soft).add(1));
    const s = tall.mul(0.45).add(w0.mul(0.55)).add(drift.mul(3.5)).div(uni.dir.w).toVar();
    const wide = dist.mul(0.0007).add(0.04);
    const line = float(1).sub(sst(0, wide, abs(fract(s.add(0.5)).sub(0.5))))
      .mul(float(1).sub(sst(0.08, 0.25, fwidth(s)))).mul(sst(0.45, 0.85, n.y)).mul(hard).toVar();
    const near = S.smoothstep(200, 40, dist).toVar();

    // chrome: a dark mirror with bright streaks and thin lines
    const chrome = u.colBase.mul(0.35).add(sky.mul(fres.mul(1.3).add(0.25)))
      .add(tint.mul(shine).mul(fres.mul(0.8).add(0.3)))
      .add(tint.mul(line).mul(near).mul(0.45));
    // ink: the pair turning over the surface like oil, by the slope and the wave
    const turn = fract(facing.add(w0.mul(0.16)).add(drift.mul(0.5)).add(uni.fin.w)).toVar();
    const oil = mix(u.colA, u.colB, sst(0, 0.5, turn).sub(sst(0.5, 1, turn)));
    const band = mix(sin(turn.mul(TAU)).mul(0.5).add(0.5), float(0.5), far);
    const ink = u.colBase.mul(0.3).add(oil.mul(band.mul(0.26).add(0.08)))
      .add(sky.mul(fres)).add(mix(u.colB, u.colA, pick).mul(line).mul(near).mul(0.35));
    // magma: black skin parting over veins of light
    const vein = float(1).sub(sst(0.02, 0.2, abs(nd2(xz.mul(0.11).add(vec2(w0.mul(0.35), phase.mul(0.09)))).x.sub(0.5))));
    const glow = mix(vein.mul(vein), float(0.12), far);
    const magma = u.colBase.mul(0.25).add(sky.mul(fres).mul(0.6))
      .add(tint.mul(glow).mul(1.25)).add(tint.mul(line).mul(near).mul(0.3));

    const liquid = chrome.mul(uni.fin.x).add(ink.mul(uni.fin.y)).add(magma.mul(uni.fin.z))
      .add(spec).add(tint.mul(crest).mul(0.3).mul(float(1).sub(far.mul(0.6)))).mul(u.mid.mul(0.2).add(0.9));
    // (tall ground takes the liquid's colour only as it comes down, or the front would paint a hill as a flat sheet)
    const flat = sst(0.4, 0.85, n.y);
    const hill = sst(4, 14, h);
    const wet = sst(mix(float(0.03), float(0.6), hill), mix(float(0.45), float(0.99), hill), m);
    const even = u.colBase.mul(0.4).add(tint.mul(0.16)).add(sky.mul(0.18));
    let out = mix(col, min(mix(liquid, even, uni.soft.mul(0.75)), vec3(1.5)), wet);
    // the front's lip, and behind it the crust where the ground sets; the lip fades on a wall and on tall ground, whose
    // ledges and tops are drawn out into a ramp as the front passes: it would paint them as a flat sheet
    const shore = sst(MELT.wet[0], MELT.wet[1], h);
    const lip = d.sub(uni.at.z.sub(MELT.frontSoft * 0.6)).div(3);
    out = out.add(u.colAccent.mul(exp(lip.mul(lip).negate())).mul(shore).mul(S.step(0.001, uni.at.z))
      .mul(flat.mul(0.47).add(0.03)).mul(float(1).sub(hill)).mul(hard));
    const rim = d.sub(uni.at.w.sub(3)).div(9);
    const crust = exp(rim.mul(rim).negate()).mul(shore).mul(S.step(-8, uni.at.w)).mul(S.step(d, uni.at.z)).toVar();
    const crack = float(1).sub(sst(0.012, 0.09, abs(nd2(xz.mul(0.3)).x.sub(0.5))));
    out = mix(out, u.colBase.mul(0.2).add(u.colAccent.mul(crack).mul(1.7).mul(hard)), crust.mul(0.92));
    return out;
  }

  return {
    uni, spots, write, wave, weight, height, vertex, ride, colour,
  };
}
