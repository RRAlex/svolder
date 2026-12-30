/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cover as glass in TSL (layers/cover-glass-plan.js makes the panes). While it hangs it is one sheet that condenses
// behind the lights as they arrive: the picture stands out by its brightness, a light that goes round it draws the relief,
// and as the drop nears the cuts open and glow. On the drop each pane flies as a slab of cut glass: the picture lies inside
// it, with points of light at two depths, its bevels and walls carry the picture's light, it mirrors the scene's own sky and
// sun, and its outline is the true cut, with a soft rim about a pixel wide. The panes are drawn far to near and cover what is
// behind them; output is premultiplied, and the scene's alpha is left at how much of the world still shows (tsl/cover-glow.js
// lights only that).
//
//   createCoverGlassNodes(ctx, pose)   `pose`: tsl/cover-lights.js `poseUniforms`. -> `{ uni, material(), setCover(texture, relief) }`:
//                         the table read as the attributes `cg0`..`cg4` (`GLASS_ATTRIBUTES`), the cover and its relief
//                         (`reliefOf`) as two textures

import { LIGHTS } from '../layers/cover-lights-plan.js';
import { bendAt, flownBy, kickedBy, shardTurn } from './cover-lights.js';

/** Of the half height: half the slab's thickness, the bevel's width. */
const THICK = 0.034;
const BEVEL = 0.026;

export function createCoverGlassNodes(ctx, pose) {
  const { T, S } = ctx;
  const {
    Fn, float, vec2, vec3, vec4, uniform, varying, cameraPosition, sin, cos, exp, abs, min, max, mix, pow, floor, fract,
    length, normalize, dot, reflect, step, smoothstep, select, clamp, fwidth,
  } = S;
  // one placeholder for each picture, since two that share a texture are made into one slot; filtered as the pictures are, for
  // the program is made with these in their place
  const blanks = [0, 1].map(() => {
    const x = new T.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    x.minFilter = T.LinearFilter;
    x.magFilter = T.LinearFilter;
    x.needsUpdate = true;
    return x;
  });
  const cover = S.texture(blanks[0]);
  const relief = S.texture(blanks[1]);
  const uni = {
    ...pose,
    gain: uniform(1),
    pixel: uniform(0.001), // a pixel's size at the distance 1
    sunDir: uniform(new T.Vector3(0, 0.3, -1)), sunC: uniform(new T.Color(1, 1, 1)),
    horC: uniform(new T.Color(0.2, 0.2, 0.2)), zenC: uniform(new T.Color(0.02, 0.02, 0.02)),
  };

  const material = () => {
    const read = (i) => S.attribute(`cg${i}`, 'vec4');
    const P = read(0);
    const K = read(1);
    const L = read(2);
    const M = read(3);
    const F = read(4);
    const { t, since, half, right, up, out, origin } = uni;
    const after = since.greaterThanEqual(0);
    const s = max(since, 0);
    const tt = after.select(t.sub(since), t);
    const inPlane = (p) => right.mul(p.x).add(up.mul(p.y)).add(out.mul(p.z));
    const ring = K.x;
    const front = K.y;
    const isRim = step(2.5, K.z);
    const free = after.select(smoothstep(0, 0.1, since), float(0));
    // how far the cuts stand open: a hairline as the drop nears, the whole bevel once it is torn
    const open = max(uni.draw.mul(uni.draw).mul(0.3), free);

    const q = P.xy.sub(P.zw.mul(ring.mul(BEVEL).mul(open)));
    // one thin sheet while it hangs, slabs once torn
    const thick = front.mul(free.mul(THICK).add(ring.sub(free).mul(BEVEL * 0.62).mul(open)));
    const bow = bendAt(S, uni, q, tt).sub(bendAt(S, uni, M.xy, tt).mul(free));
    const spun = shardTurn(S, M);
    const a = M.w.mul(uni.tear).mul(kickedBy(S, s));
    const turned = spun(vec3(q.sub(M.xy).mul(half), thick.mul(half).add(bow)), a);
    const gone = vec3(F.xy.mul(half), M.z).mul(uni.tear).mul(flownBy(S, s));
    const middle = vec3(M.xy.mul(half), 0);
    const flying = origin.add(inPlane(middle.add(turned).add(gone))).sub(vec3(0, s.mul(s).mul(1.3), 0));
    const hanging = origin.add(inPlane(vec3(q.mul(half), thick.mul(half).add(bow))));
    const place = select(after, flying, hanging).toVar();
    const seen = cameraPosition.sub(place);
    const away = length(seen);
    // the soft rim: out of the shape as the eye sees it, and only where one of the two sides that meet there is turned away
    const isCorner = step(3.5, K.z);
    const toward = (n3) => step(0, dot(inPlane(spun(n3, a)), seen));
    const oneSide = toward(select(isCorner.greaterThan(0.5), vec3(cos(L.x), sin(L.x), 0), vec3(L.xy, 0)));
    const otherSide = toward(select(isCorner.greaterThan(0.5), vec3(cos(L.y), sin(L.y), 0), vec3(L.xy, front)));
    const outline = abs(oneSide.sub(otherSide)).mul(max(L.w, step(1e-3, free)));
    const outward = inPlane(spun(vec3(P.zw, 0), a));
    const flat = outward.sub(seen.mul(dot(outward, seen).div(away.mul(away))));
    const rimOut = flat.div(max(length(flat), 1e-3)).mul(length(P.zw)).mul(away.mul(uni.pixel).mul(1.35)).mul(K.w).mul(isRim).mul(outline);
    const world = place.add(rimOut);

    const mat = new T.MeshBasicNodeMaterial();
    // drawn close to the eye, along the same line of sight: nothing of the land cuts it
    mat.positionNode = cameraPosition.add(world.sub(cameraPosition).mul(0.09));

    // everything the glass mirrors is told in the pane's own directions
    const X = inPlane(spun(vec3(1, 0, 0), a));
    const Y = inPlane(spun(vec3(0, 1, 0), a));
    const Z = inPlane(spun(vec3(0, 0, 1), a));
    const own3 = (v) => vec3(dot(v, X), dot(v, Y), dot(v, Z));
    const vP = varying(q, 'cgP');
    // a bevel lies flat in the sheet until its cut opens: no line crosses the picture before that
    const isBevel = step(0.5, K.z).mul(step(K.z, 1.5));
    const vN = varying(mix(L.xyz, vec3(0, 0, front), isBevel.mul(smoothstep(0, 0.1, open).oneMinus())), 'cgN');
    const vV = varying(own3(seen), 'cgV');
    const vUp = varying(own3(vec3(0, 1, 0)), 'cgU');
    const vSun = varying(own3(uni.sunDir), 'cgS');
    // the light that goes round the picture with the ring, in front of it
    const lampA = t.mul(0.75).add(1.9);
    const vLamp = varying(own3(origin.add(inPlane(vec3(cos(lampA).mul(half).mul(1.5), sin(lampA).mul(half).mul(1.2), half.mul(0.9)))).sub(place)), 'cgL');
    const vKind = varying(vec4(isBevel, step(1.5, K.z).mul(step(K.z, 2.5)), isRim, isRim.greaterThan(0.5).select(K.w, ring)), 'cgK');
    const vSide = varying(vec4(front, F.w, open, F.z), 'cgT');
    const vClose = varying(smoothstep(1.6, 4.5, away), 'cgA');

    const uvOf = (p) => vec2(p.x.div(uni.wide), p.y).mul(0.5).add(0.5);
    const luma = (c) => dot(c, vec3(0.3, 0.6, 0.1));
    mat.colorNode = Fn(() => {
      const p = vP;
      const v = normalize(vV).toVar();
      const side = vSide.x;
      const own = vSide.y;
      // the bevel runs into the face without a line, and shows only once the cuts are open
      const bevel = vKind.x.mul(smoothstep(1, 0.55, vKind.w)).mul(smoothstep(0, 0.1, vSide.z)).toVar();
      const face = float(1).sub(bevel).sub(vKind.y).sub(vKind.z).max(0).toVar();
      const map = relief.sample(uvOf(p)).toVar();
      const breath = mix(uni.bands.x, uni.bands.z, smoothstep(0.15, 0.7, map.y));

      // the relief: the picture's bright parts stand out of the sheet
      const e = float(1.6).div(uni.rows);
      const hx = relief.sample(uvOf(p.add(vec2(e, 0)))).y.sub(relief.sample(uvOf(p.sub(vec2(e, 0)))).y);
      const hy = relief.sample(uvOf(p.add(vec2(0, e)))).y.sub(relief.sample(uvOf(p.sub(vec2(0, e)))).y);
      const steep = mix(float(5.5), float(0.9), free).mul(breath.mul(0.8).add(1));
      const n = normalize(vN.add(vec3(hx.negate(), hy.negate(), 0).mul(steep.mul(side)).mul(face))).toVar();
      const nv = clamp(dot(n, v), 0, 1).toVar();
      // looking through the front into the slab: what lies deeper slides against the cut
      const slope = v.xy.div(max(abs(v.z), 0.34)).toVar();
      const inside = p.sub(slope.mul(map.y.oneMinus().mul(0.05).add(0.012)).mul(face));
      const body = cover.sample(uvOf(inside)).rgb.mul(uni.gain).toVar();
      const deep = cover.sample(uvOf(p.sub(slope.mul(THICK)))).bias(3.5).rgb.mul(uni.gain).toVar();

      // the light that goes round
      const toLamp = normalize(vLamp);
      const lampD = length(vLamp).div(uni.half);
      const lampK = exp(lampD.mul(lampD).mul(-0.34)).mul(mix(float(1.3), float(1.9), free));
      const facing = max(dot(n, toLamp), 0);
      const skyLit = dot(n, vUp).mul(0.18).add(0.5);
      const shape = skyLit.add(facing.mul(lampK));
      // low parts lie in the shade of the high ones beside them
      const shade = clamp(map.y.sub(map.z).mul(mix(float(3.4), float(2.4), free)).add(1), 0.5, 1.3);
      const sheet = body.mul(shape.mul(shade)).mul(mix(float(1.02), float(0.9), free));

      // points of light inside the slab, at two depths
      const points = (depth, salt) => {
        const c = p.sub(slope.mul(depth)).mul(uni.rows.mul(0.5)).add(salt).toVar();
        const cell = floor(c);
        const h = fract(sin(dot(cell, vec2(12.9898, 78.233)).add(salt)).mul(43758.5453)).toVar();
        const h2 = fract(h.mul(97.31));
        const w = max(fwidth(p.x), fwidth(p.y)).mul(uni.rows.mul(0.5)).toVar();
        const at = c.sub(cell).sub(0.5).sub(vec2(fract(h.mul(31.7)), fract(h2.mul(57.3))).sub(0.5).mul(0.62));
        const r = h2.mul(h2).mul(h2).mul(0.2).add(0.07);
        const d = length(at);
        const k = d.div(r.add(w.mul(0.5)));
        const sharp = exp(k.mul(k).mul(-1.5)).add(exp(d.mul(d).mul(-16)).mul(0.16));
        // where a pixel holds more than a point, their mean
        const mean = float(0.12);
        const twinkle = sin(t.mul(h.mul(6).add(2)).add(h2.mul(50))).mul(0.3).add(0.8);
        return mix(sharp, mean, smoothstep(0.45, 1.1, w)).mul(step(0.5, h)).mul(twinkle).mul(h2.mul(1.2).add(0.5));
      };
      const lights = points(float(THICK * 0.9), float(3)).add(points(float(THICK * 2.1), float(11)).mul(0.6)).mul(free).mul(face);

      // what the glass mirrors: the scene's sky, the lit city along the horizon, its sun, and the lamp
      const r = reflect(v.negate(), n).toVar();
      const high = dot(r, normalize(vUp));
      const sky = mix(uni.horC, uni.zenC, smoothstep(0, 0.5, abs(high))).add(uni.tint.mul(exp(high.mul(high).mul(-90)).mul(0.5)));
      const fres = pow(nv.oneMinus(), 4).mul(0.85).add(0.05).toVar();
      const sun = pow(max(dot(r, normalize(vSun)), 0), 60).mul(1.6);
      const spark = pow(max(dot(r, toLamp), 0), mix(float(26), float(70), free)).mul(lampK);
      // two long windows of light that slide over a turning pane
      const bar = r.x.mul(0.8).add(r.y.mul(0.6)).add(own.mul(0.3).sub(0.15)).toVar();
      const bars = smoothstep(0.1, 0.13, bar).mul(smoothstep(0.24, 0.21, bar)).add(smoothstep(0.28, 0.3, bar).mul(smoothstep(0.34, 0.32, bar)).mul(0.6)).mul(free);

      // near its cut a pane is brighter: the light inside runs to the edge
      const rimD = map.x.oneMinus();
      const edgeGlow = rimD.mul(rimD).mul(free.mul(0.5).add(uni.draw.mul(0.25)));
      // the slab's far edge, seen through it, slides along the cut as the pane turns
      const farD = relief.sample(uvOf(p.sub(slope.mul(THICK * 2)))).x;
      const farEdge = smoothstep(0.02, 0.2, farD).mul(smoothstep(0.62, 0.24, farD)).mul(free);
      const flatC = sheet.add(body.mul(edgeGlow)).add(deep.mul(farEdge).mul(0.3)).add(body.max(0.05).mul(lights).mul(1.7))
        .add(sky.mul(fres.mul(free.mul(0.8).add(0.2))))
        .add(uni.sunC.mul(sun).mul(free.mul(0.9).add(0.1)))
        .add(mix(body, vec3(1), 0.35).mul(spark).mul(mix(float(0.07), float(0.7), free)))
        .add(mix(body, uni.tint, 0.4).add(0.05).mul(bars).mul(0.3));

      // the bevel and the wall: the light of the whole pane leaves through them
      const live = deep.max(body.mul(0.6)).add(uni.tint.mul(0.03)).add(0.015);
      const bevelC = live.mul(facing.mul(lampK).mul(0.9).add(0.85).add(uni.draw.mul(1.1).mul(free.oneMinus())))
        .add(sky.mul(fres.mul(1.4).add(0.08))).add(uni.sunC.mul(sun).mul(1.2)).add(mix(live, vec3(1), 0.55).mul(spark).mul(1.3));
      const wallC = live.mul(nv.mul(0.55).add(0.28)).add(sky.mul(fres)).add(mix(live, vec3(1), 0.4).mul(spark).mul(0.6));
      const rimC = live.mul(1.15).add(sky.mul(0.08));
      const c = flatC.mul(face).add(bevelC.mul(bevel)).add(wallC.mul(vKind.y)).add(rimC.mul(vKind.z)).toVar();

      // the sheet condenses behind the lights, from the middle outward; a flying pane melts from its cut inward as they leave
      const reach = length(p).div(1.42);
      // (its bright parts a little before the dark ones)
      const first = map.z.mul(0.3);
      const came = smoothstep(0, 0.75, tt.sub(reach.mul(LIGHTS.spread * 0.6).add(LIGHTS.spread * 0.2 + LIGHTS.fly * 0.8)).add(first));
      const melt = since.sub(vSide.w).sub(0.2).sub(map.x.mul(0.4)).toVar();
      const left = smoothstep(0, 0.42, melt).oneMinus();
      // what melts glows once more along the line
      c.addAssign(live.mul(smoothstep(0, 0.12, melt).mul(left)).mul(0.9).mul(free));
      // glass: where the picture is dark the world shows through it
      const clear = mix(float(0.7), float(0.97), smoothstep(0.1, 0.6, map.y)).max(fres);
      const alpha = came.mul(select(after, left, float(1))).mul(vClose).mul(mix(float(1), clear, face.mul(free)))
        .mul(mix(float(1), vKind.w.oneMinus(), vKind.z));
      return vec4(min(c, vec3(1.7)).mul(uni.fade).mul(alpha), alpha);
    })();
    mat.transparent = true;
    mat.depthWrite = false;
    mat.depthTest = false;
    mat.side = T.FrontSide;
    mat.blending = T.CustomBlending;
    mat.blendSrc = T.OneFactor;
    mat.blendDst = T.OneMinusSrcAlphaFactor;
    mat.blendSrcAlpha = T.ZeroFactor;
    mat.blendDstAlpha = T.OneMinusSrcAlphaFactor;
    return mat;
  };

  return {
    uni,
    material,
    setCover(texture, map) {
      cover.value = texture ?? blanks[0];
      relief.value = map ?? blanks[1];
    },
    dispose() { for (const x of blanks) x.dispose(); },
  };
}
