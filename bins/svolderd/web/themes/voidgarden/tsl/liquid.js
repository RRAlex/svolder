/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The liquid blobs' shading. Three materials: the cluster is raymarched (smooth union of spheres) on the back of its own box
// into a target of its own at a fraction of the frame, with its own depth and a coverage in the alpha; a second box, the
// same size, lays that picture over the scene with that depth, so the hills hide it and the air's haze takes it; a flat
// sheet on the water carries the rings and the glow under the cluster.
//
//   createLiquidMaterials({ T, S, lib, sh, u, balls, steps, colour, depth })
//       -> `{ march, blit, rings, uniforms }`
//   `sh` is the sky's shading (layers/sky.js), `u` the scene's uniform block, `balls` how many balls the march reads,
//   `colour` and `depth` the textures the march is drawn into

/** The most a channel of the cluster's picture holds. */
const BRIGHTEST = 8;

export function createLiquidMaterials({
  T, S, lib, sh, u, balls: COUNT, steps: STEPS, colour, depth,
}) {
  const {
    float, vec2, vec3, vec4, mix, sin, cos, abs, max, min, length, normalize, dot, exp, pow, clamp, smoothstep, fract,
    reflect, refract, uniform, uniformArray, positionWorld, cameraPosition, cameraViewMatrix, cameraProjectionMatrix, screenUV,
    viewZToPerspectiveDepth, cameraNear, cameraFar, Fn, If, Loop, Break, Discard, atan,
  } = S;
  const env = sh.env;
  const uniforms = {
    balls: uniformArray(Array.from({ length: COUNT }, () => new T.Vector4(0, -999, 0, 0))),
    lo: uniform(new T.Vector3()),
    hi: uniform(new T.Vector3()),
    k: uniform(1),
    wobble: uniform(0.04),
    time: uniform(0),
    finish: uniform(0),
    glow: uniform(0),
    pix: uniform(new T.Vector2(1, 1)),
    px: uniform(0.002), // one target pixel's size at distance 1
    pool: uniform(new T.Vector4(0, 0, 1, 0)), // x, z of the cluster's foot, its size, the rise 0 to 1
    strength: uniform(1), // of what lies on the water
    rings: uniformArray(Array.from({ length: 4 }, () => new T.Vector4(0, 0, 0, 0))),
  };
  const {
    balls, lo, hi, k, wobble, time, finish, glow, pool, rings, px, strength,
  } = uniforms;
  const vn = lib.vn;

  const field = Fn(([p]) => {
    const d = float(1e3).toVar();
    Loop(COUNT, ({ i }) => {
      const b = balls.element(i);
      const e = length(p.sub(b.xyz)).sub(b.w);
      // a ball takes part with no more smoothing than its size carries (liquid-kinds.js `smoothingOf`)
      const ki = max(min(k, b.w.mul(2.5)), 1e-3);
      const h = clamp(float(0.5).sub(e.sub(d).mul(0.5).div(ki)), 0, 1);
      d.assign(mix(d, e, h).sub(ki.mul(h).mul(float(1).sub(h))));
    });
    // a slow swell over the surface
    const s = sin(p.x.mul(2.1).add(time.mul(1.7))).mul(sin(p.y.mul(2.6).sub(time.mul(1.3)))).mul(sin(p.z.mul(1.8).add(time)));
    return d.add(s.mul(wobble));
  });

  /** What the liquid mirrors in direction `d`: the scene's own sky above, its haze and dark ground below, with soft bands
   * of the palette's light across it so a mirror always has something to show. */
  const world = (d) => {
    const above = sh.skyBase(normalize(vec3(d.x, max(d.y, 0.01), d.z)));
    const below = mix(sh.fogCol(d).mul(0.55), u.colBase.mul(0.6), smoothstep(0, -0.55, d.y));
    const base = mix(below, above, smoothstep(-0.06, 0.04, d.y));
    const az = atan(d.z, d.x);
    const band = smoothstep(0.55, 0.98, sin(az.mul(3).add(d.y.mul(6)).add(time.mul(0.35))))
      .mul(smoothstep(-0.05, 0.3, d.y)).mul(smoothstep(0.95, 0.55, d.y));
    const strip = smoothstep(0.75, 1, sin(az.mul(2).sub(d.y.mul(9)).sub(time.mul(0.22)))).mul(smoothstep(0.15, -0.35, d.y));
    const line = exp(abs(d.y).mul(-16));
    return base.mul(1.15).add(u.colAccent.mul(band).mul(float(0.7).add(glow.mul(0.6))))
      .add(u.colB.mul(strip).mul(0.45)).add(u.colA.mul(line).mul(0.55));
  };

  /** The palette's three lit colours round a circle, `x` turns. */
  const wheel = (x) => {
    const a = fract(x).mul(3);
    return mix(mix(mix(u.colA, u.colB, clamp(a, 0, 1)), u.colAccent, clamp(a.sub(1), 0, 1)), u.colA, clamp(a.sub(2), 0, 1));
  };

  /** The colour (with the coverage in `w`) of the surface at `p`, its normal `n`, seen along `rd`. */
  const surface = Fn(([p, n, rd]) => {
    const facing = clamp(dot(n, rd.negate()), 0, 1).toVar();
    // the rim light falls off again over the last of the outline, so no bright line lies on the edge itself
    const fres = pow(float(1).sub(facing), 3).mul(mix(float(0.35), float(1), smoothstep(0, 0.3, facing))).toVar();
    const r = reflect(rd, n).toVar();
    const sunD = max(dot(r, env.sunDir), 0).toVar();
    const spec = env.sunC.mul(env.sunI).mul(pow(sunD, 90).mul(3)).add(vec3(pow(max(dot(r, normalize(vec3(-0.5, 0.8, 0.4))), 0), 60).mul(1.1))).toVar();
    const out = vec4(0, 0, 0, 1).toVar();
    If(finish.lessThan(0.5), () => { // chrome
      const sheen = wheel(facing.mul(0.5).add(time.mul(0.03)));
      // a mirror lifts the dim sky it reflects, and a second band of light runs down its flanks
      const flank = smoothstep(0.35, 0.95, sin(n.y.mul(5).add(n.x.mul(2.2)).add(time.mul(0.5)))).mul(smoothstep(0.75, 0.1, facing));
      const col = world(r).mul(mix(vec3(1.35), u.colA.add(0.8), 0.25)).add(u.colA.mul(flank).mul(0.45))
        .add(sheen.mul(fres).mul(1.0)).add(spec);
      out.assign(vec4(col, 1));
    }).ElseIf(finish.lessThan(1.5), () => { // oil film
      const film = facing.mul(1.5).add(vn(p.mul(0.55).add(vec3(0, time.mul(-0.18), time.mul(0.11)))).mul(1.7))
        .add(p.y.mul(0.11)).add(time.mul(0.045)).toVar();
      const hue = wheel(film);
      const shade = smoothstep(-0.4, 0.9, n.y.mul(0.5).add(dot(n, env.sunDir).mul(0.6)));
      const col = hue.mul(float(0.14).add(shade.mul(0.5)).add(fres.mul(0.9)).add(glow.mul(0.25)))
        .add(world(r).mul(fres.mul(0.7).add(0.22))).add(spec);
      out.assign(vec4(col, 1));
    }).Else(() => { // glass: the sky bent through it, a lit rim and the scene behind showing through the middle
      const through = world(refract(rd, n, float(0.72))).mul(mix(vec3(1), u.colA.mul(1.5), 0.5));
      const inner = smoothstep(0.35, 0.95, vn(p.mul(0.8).add(vec3(0, time.mul(0.35), 0))));
      const col = through.mul(0.5).add(world(r).mul(fres.add(0.12))).add(u.colA.mul(0.08))
        .add(u.colA.mul(fres).mul(1.1)).add(u.colB.mul(inner).mul(facing).mul(0.18).mul(float(1).add(glow))).add(spec);
      const a = clamp(float(0.68).add(fres.mul(0.6)).add(dot(spec, vec3(0.33))), 0, 1);
      out.assign(vec4(col, a));
    });
    return out;
  });

  const march = new T.MeshBasicNodeMaterial();
  march.side = T.BackSide;
  march.blending = T.NoBlending;
  march.fog = false;

  // one march gives the colour and the depth: the hit distance is carried out of the loop through a shared property
  const hitDepth = S.property('float', 'liquidDepth');
  const both = Fn(() => {
    const ro = cameraPosition;
    const rd = normalize(positionWorld.sub(ro)).toVar();
    const inv = vec3(1).div(rd);
    const a = lo.sub(ro).mul(inv);
    const b = hi.sub(ro).mul(inv);
    const near3 = min(a, b);
    const far3 = max(a, b);
    const t = max(max(max(near3.x, near3.y), near3.z), 0.1).toVar();
    const end = min(min(far3.x, far3.y), far3.z).toVar();
    // the outline is soft: the ray keeps its nearest pass, in target pixels at that distance, and a ray that misses by
    // less than a pixel (or runs out of steps beside the surface) covers that much of its pixel
    const hit = float(0).toVar();
    const best = float(1e3).toVar();
    const bestT = float(0).toVar();
    Loop(STEPS, () => {
      const d = field(ro.add(rd.mul(t)));
      const w = t.mul(px);
      If(d.div(w).lessThan(best), () => { best.assign(d.div(w)); bestT.assign(t); });
      If(d.lessThan(w.mul(0.15)), () => { hit.assign(1); Break(); });
      t.addAssign(max(d.mul(0.85), w.mul(0.35)));
      If(t.greaterThan(end), () => { Break(); });
    });
    const cover = mix(clamp(float(1.15).sub(best), 0, 1), float(1), hit).toVar();
    Discard(cover.lessThan(0.02));
    t.assign(mix(bestT, t, hit));
    const p = ro.add(rd.mul(t)).toVar();
    const e = vec2(1, -1).mul(0.03);
    const n = normalize(e.xyy.mul(field(p.add(e.xyy))).add(e.yyx.mul(field(p.add(e.yyx))))
      .add(e.yxy.mul(field(p.add(e.yxy)))).add(e.xxx.mul(field(p.add(e.xxx))))).toVar();
    const s = surface(p, n, rd).toVar();
    // the water under it darkens its underside and lends it its own light
    const low = smoothstep(2.2, 0, p.y).toVar();
    const lit = s.xyz.mul(float(1).sub(low.mul(0.35))).add(u.colB.mul(low.mul(low)).mul(0.25));
    const V = p.sub(ro);
    // the air takes it like the land at that distance
    const dist = length(V);
    // held in range: a highlight run away (seen in red on one software GL) would streak across the picture in the post chain
    const col = clamp(mix(sh.fog(lit, V, dist, p.y), sh.fogCol(V.div(dist)), smoothstep(10, 42, dist).mul(0.38)), 0, BRIGHTEST);
    const view = cameraViewMatrix.mul(vec4(p, 1));
    hitDepth.assign(viewZToPerspectiveDepth(view.z, cameraNear, cameraFar));
    const alpha = s.w.mul(cover).mul(u.fade);
    return vec4(col.mul(alpha), alpha);
  });
  // (the depth is set up before the colour, so it asks for the march itself)
  const result = both().toVar();
  march.colorNode = result;
  march.depthNode = hitDepth.add(result.w.mul(0));

  const blit = new T.MeshBasicNodeMaterial();
  blit.side = T.BackSide;
  blit.transparent = true;
  blit.blending = T.CustomBlending;
  blit.blendSrc = T.OneFactor;
  blit.blendDst = T.OneMinusSrcAlphaFactor;
  blit.fog = false;
  blit.depthWrite = true;
  const picture = S.texture(colour, screenUV).level(0);
  blit.colorNode = Fn(() => {
    const c = picture.toVar();
    Discard(c.a.lessThan(0.004));
    return c;
  })();
  // an edge pixel takes the nearest of its neighbours' depths: the miss beside it holds the far plane
  const tap = (x, y) => S.texture(depth, screenUV.add(uniforms.pix.mul(vec2(x, y)))).level(0).x;
  blit.depthNode = min(min(tap(-0.5, -0.5), tap(0.5, -0.5)), min(tap(-0.5, 0.5), tap(0.5, 0.5)));

  // what lies on the water: the rings, a dim patch where the body stands over it, a little of its light around that,
  // and the body mirrored in the river (its own picture, read where the reflected view ray would meet it)
  const ringsMaterial = new T.MeshBasicNodeMaterial();
  ringsMaterial.transparent = true;
  ringsMaterial.blending = T.CustomBlending;
  ringsMaterial.blendSrc = T.OneFactor;
  ringsMaterial.blendDst = T.OneMinusSrcAlphaFactor;
  ringsMaterial.depthWrite = false;
  ringsMaterial.fog = false;
  ringsMaterial.colorNode = Fn(() => {
    const at = positionWorld.xz;
    const sum = vec3(0).toVar();
    Loop(4, ({ i }) => {
      const r = rings.element(i);
      const d = length(at.sub(r.xy));
      const front = d.sub(r.z.mul(3.6).add(0.6));
      const wave = smoothstep(0.55, 1, cos(front.mul(2.8))).mul(exp(front.mul(front).mul(-0.3)));
      const hue = mix(u.colA, u.colAccent, fract(r.z.mul(0.4)));
      sum.addAssign(hue.mul(wave.mul(exp(r.z.mul(-0.9))).mul(r.w).mul(1.5)));
    });
    const off = at.sub(pool.xy);
    const q = dot(off, off).div(pool.z.mul(pool.z));
    const ripple = vn(vec3(at.x.mul(0.7), at.y.mul(2.3), time.mul(0.9))).toVar();
    const contact = exp(q.mul(-1.6)).mul(pool.w).mul(0.45);
    const halo = exp(q.mul(-0.7)).mul(float(1).sub(exp(q.mul(-2)))).mul(pool.w).mul(ripple.add(0.4));
    sum.addAssign(mix(u.colB, u.colA, 0.4).mul(halo.mul(0.2).mul(float(1).add(glow))));
    // the mirrored body: the view ray goes on under the water to the body's own distance, and what stands as far above
    // the water there is what is seen
    const ray = positionWorld.sub(cameraPosition).toVar();
    const reach = pool.y.sub(cameraPosition.z).div(min(ray.z, -0.001));
    const under = cameraPosition.add(ray.mul(reach)).toVar();
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(under.x, under.y.negate(), under.z, 1))).toVar();
    const ndc = clip.xy.div(clip.w);
    const uv = vec2(ndc.x.mul(0.5).add(0.5).add(ripple.sub(0.5).mul(0.018)), float(0.5).sub(ndc.y.mul(0.5)));
    const mirrored = S.texture(colour, uv).level(0).mul(smoothstep(1, 1.15, reach))
      .mul(smoothstep(-9, -0.5, under.y)).mul(ripple.mul(0.5).add(0.25));
    const dist = length(ray);
    const far = exp(dist.mul(-0.012)).mul(u.fade).mul(strength);
    return vec4(sum.add(mirrored.xyz).mul(far), mirrored.w.add(contact).mul(far));
  })();

  return {
    march, blit, rings: ringsMaterial, uniforms,
  };
}
