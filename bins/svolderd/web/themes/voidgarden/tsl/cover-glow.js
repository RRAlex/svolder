/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The light the hanging cover and its shards throw on the world, in TSL: a full-screen pass drawn after the scene's depth
// exists, at half the canvas, into the target the air's shafts use (tsl/shafts.js: the composite adds it with the one read it
// has), so no material of the world pays for it. From the depth it finds the place and the way each surface looks, and adds
// the light of the few lamps the picture is reduced to (layers/cover-lights-plan.js `lampsAt`): soft on the ground and the
// walls, mirrored in glass fronts, and drawn out over the water as it is by ripples.
//
//   createCoverGlowNodes({ T, S, depth, scene, near, far, lamps })   `depth` the scene pass's depth texture, `scene` its
//                         colour (what stands there: its detail breaks the light up; read as tsl/post.js `soundColour` lets a
//                         pixel through, so one bad pixel throws no light), `lamps` how many.
//                         -> `{ material, uni }`; `uni`: `eye`, `ahead`, `across`, `over` (the camera's own directions, the
//                         last two times the tangent of half the view), `grid` (the size in pixels of what the land was drawn
//                         in: the scene, or the smaller backdrop), `level`, `water` (1 where the world has water at the height
//                         0), `t`, `fog` (per unit), the picture's `origin`, `right`, `up`, `out`, `half`, `wide`, `shown`
//                         (how much of it hangs there: the water mirrors it as it is), `setCover(texture)`, and `lamps`, the
//                         numbers of `lampsAt`, two vectors a lamp. The scene's alpha says how much of the world shows past
//                         the glass

import { soundColour } from './post.js';
import { linearDepth } from './shafts.js';

export function createCoverGlowNodes({
  T, S, depth, scene, near, far, lamps: count,
}) {
  const {
    Fn, If, Loop, float, vec2, vec3, uniform, uniformArray, screenUV, sin, exp, abs, min, max, mix, pow, select, step, smoothstep,
    vec4,
    normalize, cross, dot, length, reflect, clamp, atan,
  } = S;
  const lamps = Array.from({ length: count * 2 }, () => new T.Vector4(0, 0, 0, 1));
  const list = uniformArray(lamps, 'vec4');
  const v3 = (x = 0, y = 0, z = 0) => uniform(new T.Vector3(x, y, z));
  const uni = {
    eye: v3(), ahead: v3(0, 0, -1), across: v3(1), over: v3(0, 1), grid: uniform(new T.Vector2(2, 2)),
    level: uniform(0), water: uniform(0), t: uniform(0), fog: uniform(0.005),
    origin: v3(), right: v3(1), up: v3(0, 1), out: v3(0, 0, 1), half: uniform(10), wide: uniform(1), shown: uniform(0), gain: uniform(1),
  };
  const blank = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  // filtered as the pictures are: the program is made with this one in their place
  blank.minFilter = T.LinearFilter;
  blank.magFilter = T.LinearFilter;
  blank.needsUpdate = true;
  const picture = S.texture(blank);
  const depthAt = (uv) => linearDepth(S, S.texture(depth, uv).level(0).x, near, far);
  const rayAt = (uv) => uni.ahead.add(uni.across.mul(uv.x.mul(2).sub(1))).add(uni.over.mul(float(1).sub(uv.y.mul(2))));

  const material = new T.NodeMaterial();
  material.name = 'vg-cover-glow';
  material.fragmentNode = Fn(() => {
    // the middle of one of the pixels the land was drawn in: its depth holds there and nowhere else, and beside it the light
    // would come out in stripes. (Half the canvas has its middles on the border of two: the quarter takes a side.)
    const at = screenUV.mul(uni.grid).add(0.25).floor().add(0.5).div(uni.grid).toVar();
    const z = depthAt(at).toVar();
    const ray = rayAt(at).toVar();
    const light = vec3(0).toVar();
    // the sky takes none, nor what stands right before the eye
    If(z.lessThan(far * 0.93).and(z.greaterThan(3)), () => {
      const place = uni.eye.add(ray.mul(z)).toVar();
      // the way the surface looks, by the nearer neighbour of each pair, so an edge keeps its side
      const px = vec2(float(2).div(uni.grid.x), 0);
      const py = vec2(0, float(2).div(uni.grid.y));
      const l = depthAt(at.sub(px)).toVar();
      const r = depthAt(at.add(px)).toVar();
      const u = depthAt(at.sub(py)).toVar();
      const d = depthAt(at.add(py)).toVar();
      const dx = select(abs(l.sub(z)).lessThan(abs(r.sub(z))), place.sub(uni.eye.add(rayAt(at.sub(px)).mul(l))), uni.eye.add(rayAt(at.add(px)).mul(r)).sub(place));
      const dy = select(abs(u.sub(z)).lessThan(abs(d.sub(z))), uni.eye.add(rayAt(at.sub(py)).mul(u)).sub(place), place.sub(uni.eye.add(rayAt(at.add(py)).mul(d))));
      const n = normalize(cross(dx, dy).add(vec3(0, 1e-6, 0))).toVar();
      const view = normalize(ray).toVar();
      n.assign(select(dot(n, view).greaterThan(0), n.negate(), n));
      // the land is one soft ground: the flat pieces it is made of take no light of their own
      n.assign(normalize(mix(n, vec3(0, 1, 0), smoothstep(0.25, 0.7, n.y).mul(0.86))));
      // This pass draws in steps two of the canvas's pixels wide, which would show round a plant close to the eye: there all that
      // stands and lies takes one even, soft light. So does the outline of what is further off, which has no slope to read;
      // what is all outline, a stem or a wire, takes less.
      const lone = z.mul(0.05).add(0.15);
      const alone = step(lone, l.sub(z)).add(step(lone, r.sub(z))).add(step(lone, u.sub(z))).add(step(lone, d.sub(z)));
      const near1 = smoothstep(30, 16, z).toVar();
      const even = max(step(0.5, alone), near1).toVar();
      n.assign(normalize(mix(n, vec3(0, 1, 0), even)));
      const body = step(1.5, alone).mul(near1.oneMinus()).mul(0.5).oneMinus();

      // the water lies at 0 over a bed the depth shows
      const wet = uni.water.mul(smoothstep(0.06, -0.12, place.y)).mul(smoothstep(-0.002, -0.01, view.y)).toVar();
      const onWater = uni.eye.add(view.mul(uni.eye.y.div(max(view.y.negate(), 1e-3)))).toVar();
      const spot = place.add(onWater.sub(place).mul(wet)).toVar();
      const swell = sin(onWater.z.mul(2.1).add(uni.t.mul(1.9)).add(sin(onWater.x.mul(1.3)).mul(1.7))).add(sin(onWater.z.mul(5.7).sub(uni.t.mul(2.7)).add(onWater.x.mul(0.9))).mul(0.6)).toVar();
      const waterN = normalize(vec3(sin(onWater.x.mul(1.9).add(uni.t.mul(1.1)).add(onWater.z.mul(0.6))).mul(0.018), 1, swell.mul(0.035)));
      const mirror = reflect(view, select(wet.greaterThan(0.5), waterN, n)).toVar();
      const graze = pow(float(1).sub(clamp(dot(n, view.negate()), 0, 1)), 3);
      const wall = float(1).sub(clamp(n.y, 0, 1));
      const stands = S.texture(scene, at).level(0).toVar();
      const base = soundColour(S, stands.rgb).toVar();
      const past = soundColour(S, stands.aaa).x;
      // dark stuff takes a little of every colour, lit stuff more of its own
      const skin = min(base, vec3(0.7)).mul(0.7).add(0.13).toVar();

      const soft = vec3(0).toVar();
      const gloss = vec3(0).toVar();
      Loop(count, ({ i }) => {
        const head = list.element(i.mul(2));
        const hue = list.element(i.mul(2).add(1)).xyz;
        const to = head.xyz.sub(spot).toVar();
        const wide = head.w;
        const d2 = dot(to, to);
        const far1 = d2.sqrt().max(0.01);
        const dir = to.div(far1).toVar();
        const facing = clamp(dot(n, dir).add(wide.div(far1.add(wide)).mul(0.35)), 0, 1);
        soft.addAssign(hue.mul(facing.mul(float(560).div(d2.add(wide.mul(wide)).add(36)))));
        // the mirrored ray against the lamp: how far it passes to the side and over or under it, in the lamp's own size
        const flatD = max(length(dir.xz), 1e-3);
        const flatR = max(length(mirror.xz), 1e-3);
        const sideways = abs(dir.x.mul(mirror.z).sub(dir.z.mul(mirror.x))).div(flatD.mul(flatR));
        const same = smoothstep(0, 0.2, dir.x.mul(mirror.x).add(dir.z.mul(mirror.z)));
        const rise = abs(atan(dir.y, flatD).sub(atan(mirror.y, flatR)));
        const size = wide.div(far1);
        const sx = size.mul(0.75).add(0.02);
        const sy = size.mul(0.8).add(select(wet.greaterThan(0.5), float(0.16), float(0.1)));
        const hit = exp(sideways.div(sx).pow2().add(rise.div(sy).pow2()).negate()).mul(same);
        gloss.addAssign(hue.mul(hit.div(size.mul(size).mul(3.4).add(0.035))));
      });
      const ripple = swell.mul(0.24).add(0.72).clamp(0.12, 1.2);
      const dry = soft.mul(mix(skin, vec3(0.18), even)).add(gloss.mul(even.oneMinus()).mul(wall.mul(graze.mul(0.4).add(0.07))).mul(skin.mul(2).add(0.3)));
      // the hanging picture stands in the water, drawn out by the ripples
      const drop = dot(mirror, uni.out);
      const run = dot(uni.origin.sub(onWater), uni.out).div(select(abs(drop).lessThan(1e-3), float(-1e-3), drop));
      const hit = onWater.add(mirror.mul(run)).sub(uni.origin).toVar();
      const q = vec2(dot(hit, uni.right).div(uni.half.mul(uni.wide)), dot(hit, uni.up).div(uni.half)).toVar();
      const inside = smoothstep(1.12, 0.9, abs(q.x)).mul(smoothstep(1.2, 0.8, abs(q.y))).mul(step(0, run)).mul(uni.shown).toVar();
      const mirrored = vec3(0).toVar();
      for (const k of [-0.12, 0, 0.12]) mirrored.addAssign(picture.sample(vec2(q.x, q.y.add(k)).mul(0.5).add(0.5)).level(3.5).rgb);
      const image = mirrored.mul(uni.gain.mul(0.3)).mul(inside);
      const river = mix(gloss.mul(0.34), image.mul(1.15).add(gloss.mul(0.05)), uni.shown).mul(ripple).add(soft.mul(0.03));
      light.assign(dry.mul(wet.oneMinus()).add(river.mul(wet)));
      // the air takes some on the way to the eye
      light.mulAssign(exp(z.mul(uni.fog).negate()).mul(float(1).sub(smoothstep(170, 300, z))));
      light.mulAssign(min(past, 1).mul(uni.level).mul(body));
    });
    return vec4(min(light, vec3(1.4)), 1);
  })();
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  material.blending = T.CustomBlending;
  material.blendSrc = T.OneFactor;
  material.blendDst = T.OneFactor;
  material.blendSrcAlpha = T.OneFactor;
  material.blendDstAlpha = T.OneFactor;
  return {
    material,
    uni,
    lamps,
    setCover(texture) { picture.value = texture ?? blank; },
    dispose() { blank.dispose(); material.dispose(); },
  };
}
