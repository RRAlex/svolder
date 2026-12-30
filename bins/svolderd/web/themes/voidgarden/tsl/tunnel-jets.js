/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tunnel's jets of cold smoke (../worlds/fill/tunnel.js `vents`): a column of vapour shot out of the wall that slows, widens and is torn apart. Each
// is one sheet that turns to the camera about its own axis; its shape is noise carried outward, worn away by its age, and lit from the side by the
// tunnel's lamps, so it has a light and a dark flank.
//
//   jetGeometry(T)    the sheet: `position` (across -1 to 1, along 0 to 1, 0)
//   jetMaterial(ctx)  reads the instance's matrix as numbers: column 0 the way out of the wall (x, y) and the age (seconds), column 1 the strength,
//                     its own number (0 to 1) and the music's clock, column 3 the nozzle's place

import { reliefOf } from '../proto/kind-kit.js';
import { rowOf } from './tunnel-row.js';

/** How far it shoots (units), how wide it is at the nozzle and at its end, and how long it hangs (seconds). */
export const JET = Object.freeze({ high: 27, foot: 0.8, head: 5.2, lasts: 1.6 });

export function jetGeometry(T) {
  const g = new T.PlaneGeometry(2, 1, 1, 6);
  g.translate(0, 0.5, 0);
  return g;
}

export function jetMaterial(ctx) {
  const { S, T, u } = ctx;
  const { float, vec2, vec3, vec4, mix, smoothstep, exp, max, min, abs, length, normalize, cross, dot, pow, cameraPosition, positionGeometry: g, varyingProperty, Fn } = S;
  const accent = u.colAccent ?? u.colB;
  const row = rowOf(ctx);
  const M = S.referenceAttribute('instanceMatrix', 'mat4');
  const carry = varyingProperty('vec4', 'jetA'); // (across, along in units, age, strength)
  const share = varyingProperty('float', 'jetC'); // how far along it, 0 to 1
  const other = varyingProperty('vec4', 'jetB'); // (its number, the clock, how far off, the kicks' light at its place)
  const m = new T.MeshBasicNodeMaterial();
  m.name = 'tunnel-jet';
  m.transparent = true;
  m.depthWrite = false;
  m.side = T.DoubleSide;
  m.forceSinglePass = true; // (one sheet: its two sides need no pass each)
  m.positionNode = Fn(() => {
    const way = normalize(vec3(M.element(0).xy, 0)).toVar();
    const at = M.element(3).xyz.toVar();
    const age = M.element(0).z.toVar();
    const amp = M.element(1).x.toVar();
    // it is out at once, slows, and between two hits is a wisp at the nozzle
    const shot = amp.mul(exp(age.mul(-9)).oneMinus()).toVar();
    const high = max(shot.mul(JET.high).mul(age.mul(0.12).add(0.82)), 3.2).toVar();
    const wide = mix(float(JET.foot), float(JET.head).mul(age.mul(0.55).add(0.75)), g.y).toVar();
    const see = normalize(at.add(way.mul(high.mul(0.5))).sub(cameraPosition));
    const across = normalize(cross(way, see)).toVar();
    const P = at.add(way.mul(g.y.mul(high))).add(across.mul(g.x.mul(wide))).add(vec3(0, age.mul(g.y).mul(1.2), 0)).toVar();
    carry.assign(vec4(g.x, g.y.mul(high), age, amp));
    share.assign(g.y);
    other.assign(vec4(M.element(1).y, M.element(1).z, length(P.sub(cameraPosition)), row.at(at.z, float(Math.PI / 2)).x));
    return P;
  })();
  m.colorNode = Fn(() => {
    const age = carry.z; const amp = carry.w; const dist = other.z;
    const x = carry.x.toVar(); const y = carry.y.toVar();
    const wisp = smoothstep(0.35, 0.1, amp.mul(exp(age.mul(-2.2)))).toVar();
    // the noise runs outward with it, and slower the older it is
    const gone = exp(age.mul(-1.7)).oneMinus().mul(16).add(other.y.mul(1.2)).toVar();
    const k = x.mul(y.mul(0.18).add(0.7));
    const lod = max(S.log2(dist.mul(0.022)), 0);
    const big = S.texture(reliefOf(T), vec2(k.mul(0.16).add(other.x.mul(7)), y.sub(gone).mul(0.045))).level(lod).toVar();
    const fine = S.texture(reliefOf(T), vec2(k.mul(0.42).add(big.y.mul(0.05)), y.sub(gone.mul(1.3)).mul(0.13)).add(other.x)).level(lod).toVar();
    const noise = big.x.mul(0.62).add(fine.x.mul(0.38)).toVar();
    // thick in the middle and at the foot, worn away from the flanks inward as it gets old
    const worn = x.mul(x).mul(0.62).add(age.mul(0.42)).add(y.div(JET.high).mul(0.16)).toVar();
    // (its head is torn off, never cut)
    worn.addAssign(smoothstep(0.35, 1, share).mul(0.75));
    const jet = smoothstep(worn, worn.add(0.5), noise.add(0.16)).mul(smoothstep(1, 0.5, abs(x))).mul(smoothstep(1, 0.8, share));
    const thin = smoothstep(0.4, 0.9, noise).mul(smoothstep(0.8, 0, abs(x))).mul(smoothstep(1, 0.1, share)).mul(0.22);
    const alpha = mix(jet.mul(smoothstep(JET.lasts, JET.lasts * 0.55, age)), thin, wisp).mul(smoothstep(7, 24, dist)).mul(smoothstep(190, 110, dist)).toVar();
    alpha.lessThan(0.004).discard();
    // light and shade: the flank to the tube's middle is lit in one colour, the other in the second, the foot by the nozzle's own lamp
    const n = normalize(vec3(x.mul(0.9).add(big.y.mul(0.9)).add(fine.y.mul(0.5)), big.z.mul(0.8).add(fine.z.mul(0.5)), 0.8)).toVar();
    const one = max(dot(n, vec3(0.75, 0.35, 0.55)), 0); const two = max(dot(n, vec3(-0.8, -0.2, 0.45)), 0);
    const hot = pow(max(y.div(JET.high).mul(-1.6).add(1), 0), 3).mul(exp(age.mul(-3.2))).mul(amp).toVar();
    const pale = (c, w) => mix(c, vec3(1), w);
    const ink = pale(u.colA, 0.22).mul(one).mul(0.95).add(pale(u.colB, 0.12).mul(two).mul(0.8)).add(pale(accent, 0.3).mul(hot).mul(1.7)).add(pale(accent, 0.1).mul(other.w).mul(0.35)).add(vec3(0.03)).toVar();
    return vec4(ink.mul(noise.mul(0.6).add(0.6)).mul(u.fade), min(alpha.mul(0.62), 1));
  })();
  return m;
}
