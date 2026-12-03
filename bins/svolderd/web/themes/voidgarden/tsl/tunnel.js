/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tunnel's shader nodes: the vertex hook that bends the land ring into the tube and the colour hook that dresses
// its walls. The vertex function is the twin of `bendOf` in worlds/tunnel.js (same constants, same order of
// operations; the checks read it back against that mirror).
//
//   createTunnelNodes(ctx, TUBE) -> { vertex(node), colour(node), setPhases({ p1, p2 }), axisY, axisX, extras, light, lamp, tri, colourOf(style) }
//     vertex   the ring's flat world position (vec3: x across, the land's height, z along) to its place on the wall
//     colour   the land's shaded colour (vec4) to the wall's: the land's own detail and art modes lit by the tube's
//              palette, a glow at each rib, a lane down the floor, a strip along the roof, the far end falling
//              into the dark. y is up in the world: the floor is the lowest point of the ellipse (the bend subtracts b cos phi)
//     axisY    the uniform of the axis' height, `axisX` the centre's offset across from the flight line; `extras` 0 or 1 (the budget's `wfx`: the beat's pulse in the lights),
//              `light` 0 to 1 (Motion: Still and reduced stop the pulse)
// The wall's look is one of four styles of the visit (`colourOf(style)`, 0 to 3, worlds/looks.js `TUNNEL_STYLES`): neon rings
// around the tube, hex panels, organic veins, a data wall of scrolling code. Each is a pattern in the wall's own
// coordinates (`zc` along the flight in units, `sc` round the wall in units), inked from the palette's two colours and
// `tri`, a third turned from them; the lamps (the ribs, the lane, the roof) take a colour that wanders between the three
// with `lamp`, a phase the world advances on the beat events. Each style is a colour hook of its own (only the picked one is
// wired into the land's material), so a pattern exists only while the tunnel shows it.
// The hooks are made once and stay the same functions for every build, so the land wires them once for a visit.

import { codeCell, colourUniform, hash21, inkOf } from './code-text.js';

const TAU = Math.PI * 2;

export function createTunnelNodes(ctx, TUBE) {
  const { S, u } = ctx;
  const {
    float, vec3, vec4, uniform, sin, cos, clamp, smoothstep, mix, atan, abs, length, exp, dot,
    cameraPosition, positionWorld,
  } = S;
  const axisY = uniform(0);
  const axisX = uniform(0);
  const p1 = uniform(0);
  const p2 = uniform(0);
  const extras = uniform(1);
  const light = uniform(1);
  const lamp = uniform(0);
  const tri = colourUniform(S, [0.5, 1, 0.5]);

  const pathAt = (z) => sin(z.mul(TAU / TUBE.len1).add(p1)).mul(TUBE.wave1)
    .add(sin(z.mul(TAU / TUBE.len2).add(p2)).mul(TUBE.wave2));
  const ribAt = (z) => {
    const c = cos(z.mul(TAU / TUBE.ribEvery)).mul(0.5).add(0.5);
    return c.mul(c).mul(c);
  };


  const { vec2, floor, fract, mod, select, step, min, pow, max, texture } = S;
  const sq = (x) => x.mul(x);

  /** Neon rings round the tube every 5 units (a thick one every fourth), a pulse running down them, faint spokes. */
  const rings = (zc, ang, pulse) => {
    const fz = abs(fract(zc.div(5).add(0.5)).sub(0.5));
    const k = floor(zc.div(5).add(0.5));
    const big = step(3.5, mod(k, 4));
    const line = exp(sq(fz.mul(5).div(float(0.14).add(big.mul(0.12)))).negate());
    const run = pow(max(sin(zc.mul(0.09).sub(u.time.mul(2.4))), 0), 2).mul(0.55).add(0.45);
    const fs = abs(fract(ang.div(TAU).mul(28).add(0.5)).sub(0.5));
    const spoke = exp(sq(fs.div(0.06)).negate()).mul(0.2);
    return line.mul(big.mul(0.6).add(0.7)).mul(run.add(pulse.mul(0.5))).add(spoke);
  };

  /** Hex panels (6 units): bright edges, panels that light on their own count, the beat in them. */
  const hexes = (zc, sc, pulse) => {
    const p = vec2(zc, sc).div(6);
    const s2 = vec2(1, 1.7320508);
    const a = mod(p, s2).sub(s2.mul(0.5));
    const b = mod(p.sub(s2.mul(0.5)), s2).sub(s2.mul(0.5));
    const gv = select(a.dot(a).lessThan(b.dot(b)), a, b);
    // the cell's centre in half units, a whole number (a float difference would make the hash noise)
    const id = floor(p.sub(gv).mul(2).add(0.5));
    const q = abs(gv);
    const edge = float(0.5).sub(max(q.dot(vec2(0.5, 0.8660254)), q.x));
    const line = float(1).sub(S.smoothstep(0.02, 0.07, edge));
    const h = hash21(S, id.x, id.y);
    const on = step(0.8, fract(h.add(floor(u.time.mul(0.35).add(h.mul(5))).mul(0.37))));
    return line.mul(0.85).add(on.mul(pulse.mul(0.5).add(0.45))).add(h.mul(0.06));
  };

  /** Organic veins: the edges of a drifting cellular field (where the two nearest points are near equal). */
  const veins = (zc, sc, pulse) => {
    const p0 = vec2(zc, sc).div(9);
    const p = p0.add(sin(p0.yx.mul(1.3).add(u.time.mul(0.2))).mul(0.35));
    const i = floor(p);
    const f = fract(p);
    let f1 = float(8);
    let f2 = float(8);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = i.add(vec2(dx, dy));
        const jit = vec2(hash21(S, c.x, c.y), hash21(S, c.y.add(17.3), c.x.add(5.1)));
        const at = vec2(dx, dy).add(jit.mul(0.5).add(sin(u.time.mul(0.3).add(jit.mul(TAU))).mul(0.25).add(0.25))).sub(f);
        const d = length(at);
        f2 = min(f2, S.max(d, f1));
        f1 = min(f1, d);
      }
    }
    const vein = float(1).sub(S.smoothstep(0, 0.12, f2.sub(f1)));
    return vein.mul(pulse.mul(0.6).add(0.6));
  };

  /** A data wall: streams of code running along the tube (each round-the-wall column its own speed and way). */
  const data = (zc, sc, pulse) => {
    if (!ctx.atlas) return { value: float(0), kind: float(3) };
    const q = sc.div(1.7);
    const col = floor(q);
    const speed = hash21(S, col, float(4.4)).mul(1.6).add(0.6);
    const way = select(hash21(S, col, float(9.1)).lessThan(0.5), float(1), float(-1));
    const run = zc.div(1.7).add(u.time.mul(speed).mul(way));
    const cell = floor(run);
    const f = vec2(fract(run), float(1).sub(fract(q)));
    // a line is 40 cells along the tube, then another line of the column (the cell counts from the line's start)
    const g = codeCell(S, ctx.atlas, vec2(mod(cell, 40), col.add(floor(cell.div(40)).mul(131))), f, floor(u.time.mul(0.6)), float(0.05),
      { min: 5, max: 26 });
    const live = step(0.4, hash21(S, col, float(2.9)));
    return { value: g.cover.mul(live).mul(pulse.mul(0.5).add(0.85)), kind: g.kind };
  };

  const vertex = (p) => {
    const path = pathAt(p.z).add(axisX);
    const phi = clamp(p.x.sub(path).div(TUBE.arc), -Math.PI, Math.PI);
    const d = smoothstep(0, TUBE.reliefAt, p.y).mul(TUBE.relief).add(ribAt(p.z).mul(TUBE.ribDepth));
    return vec3(
      path.add(sin(phi).mul(d.negate().add(TUBE.a))),
      axisY.sub(cos(phi).mul(d.negate().add(TUBE.b))),
      p.z,
    );
  };

  const makeColour = (which) => (node) => {
    const P = positionWorld;
    const ex = P.x.sub(pathAt(P.z)).sub(axisX).div(TUBE.a);
    const ey = axisY.sub(P.y).div(TUBE.b);
    // 0 on the floor to pi at the roof, whichever side
    const ang = atan(ex, ey);
    const round = abs(ang).div(Math.PI);
    const pulse = extras.mul(light).mul(u.bass.mul(0.8).add(u.loud.mul(0.5)));
    const lum = clamp(dot(node.rgb, vec3(0.3333)), 0, 0.6);
    const tint = mix(u.colA, u.colB, smoothstep(0.35, 1, round));
    // the lamps' colour wanders between the palette's two and the third with the music
    const wander = sin(lamp).mul(0.5).add(0.5);
    const lampCol = mix(mix(u.colA, u.colB, wander), tri.node, sin(lamp.mul(0.63).add(1.3)).mul(0.5).add(0.5).mul(0.7));
    // lit from the floor: the lamps are the lane and the ribs, the roof is dark
    const lit0 = mix(float(1), float(0.04), smoothstep(0.08, 0.65, round));
    // the land's detail (its brightness, capped, so the land's sun is not the tube's) in the tube's own two colours
    const wall = mix(node.rgb.mul(0.1), tint.mul(lum.mul(0.7).add(0.05)), 0.8).mul(lit0).mul(0.5);
    const dist = length(P.sub(cameraPosition));
    // a rib seen from close by fills the view: the ribs fade out as they come near
    const rib = ribAt(P.z).mul(smoothstep(4, 22, dist));
    const rib2 = rib.mul(rib);
    const rib4 = rib2.mul(rib2);
    const ribGlow = lampCol.mul(rib4.mul(rib4).mul(float(0.4).add(pulse.mul(0.8))));
    const lane = exp(abs(P.x.sub(pathAt(P.z)).sub(axisX)).div(0.7).pow(2).negate())
      .mul(smoothstep(0.55, 0.95, ey)).mul(float(0.3).add(pulse.mul(0.6)));
    const roof = exp(abs(ex).div(0.045).pow(2).negate()).mul(smoothstep(-0.55, -0.95, ey)).mul(0.3);
    // the wall's pattern (the four styles), faded out toward the dark far end and near the camera, brighter near the lamps' side
    const sc = ang.mul(26);
    const near = smoothstep(2, 10, dist);
    // only the visit's style is in this graph: each style has a hook of its own, made when first asked for
    const style = which === 3 && !ctx.atlas ? 0 : which;
    let pat;
    let patInk = mix(lampCol, tint, float(0.35));
    if (style === 0) pat = rings(P.z, ang, pulse);
    else if (style === 1) pat = hexes(P.z, sc, pulse);
    else if (style === 2) pat = veins(P.z, sc, pulse);
    else {
      const dg = data(P.z, sc, pulse);
      pat = dg.value;
      patInk = inkOf(S, dg.kind, { a: u.colA, b: u.colB, c: tri.node });
    }
    const ink = patInk.mul(pat).mul(near).mul(float(0.55).add(round.mul(0.25)));
    const lit = wall.add(ribGlow).add(lampCol.mul(lane.mul(0.8))).add(u.colA.mul(roof)).add(ink);
    const far = smoothstep(40, 330, dist);
    const out = mix(lit, u.colA.mul(0.035), far);
    return vec4(out.mul(u.fade), 1);
  };

  const hooks = [];
  /** The colour hook of wall style `which` (0 to 3, worlds/looks.js `TUNNEL_STYLES`): one function for each, made once. */
  const colourOf = (which) => (hooks[which] ??= makeColour(which));

  // the uniforms the vertex function reads, for the checks
  vertex.uniforms = { axisY, axisX, p1, p2 };

  return {
    vertex,
    colour: colourOf(0),
    colourOf,
    axisY,
    axisX,
    extras,
    light,
    lamp,
    tri,
    setPhases(ph) {
      p1.value = ph.p1;
      p2.value = ph.p2;
    },
  };
}
