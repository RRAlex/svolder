/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The space group's own draws (task 3.6), each a camera-facing quad per object with a procedural face, nothing
// uploaded but a few numbers per object and only while something shows:
//
//   createEclipseDraw(ctx)   the sun and the moon in front of it (up to two): the sun's limb-darkened disc,
//                            the moon's black disc whose limb is rough only inside the contact window, so the
//                            ring of fire breaks into Baily's beads there, the corona's streamers and the
//                            glare; premultiplied (the moon hides the sky, the light adds)
//   createPlanetDraw(ctx)    planets (up to two): a lit sphere with a real terminator, an atmosphere rim and
//                            glow on the lit side, bands, and a ring that shadows the planet and is shadowed
//                            by it; normal blended
//
// Each returns `{ object, set(k, ...), upload(n), dispose() }`; `ctx` carries `T`, `S`, `lib`, `u`.

/** The eclipse quad's half extent in sun radii (the corona reaches about 4). */
export const ECLIPSE_HALF = 5;
/** The planet quad's half extent in planet radii (the ring reaches 2.3). */
export const PLANET_HALF = 2.6;
export const RING = Object.freeze({ rin: 1.38, rout: 2.25 });

export function createEclipseDraw(ctx) {
  const {
    T, S, lib, u,
  } = ctx;
  const {
    float, vec2, vec3, vec4, mix, clamp, smoothstep, varying, instanceIndex, uv, sqrt, max, sin, cos,
    atan, exp, length, pow,
  } = S;
  const N = 2;
  const A = lib.cpuBuffer(N, 'vec4'); // place xyz, the quad's width
  const B = lib.cpuBuffer(N, 'vec4'); // the moon's radius, its signed place along its path, its offset across, the path's angle
  const C = lib.cpuBuffer(N, 'vec4'); // the corona, the beads, the whole's strength, a seed
  const D = lib.cpuBuffer(N, 'vec4'); // the sun's strength, the moon's, the glare, the age
  const a = new Float32Array(N * 4);
  const b = new Float32Array(N * 4);
  const c = new Float32Array(N * 4);
  const d = new Float32Array(N * 4);
  const material = new T.SpriteNodeMaterial();
  const i = instanceIndex;
  material.positionNode = A.element(i).xyz;
  material.scaleNode = vec2(A.element(i).w);
  const vB = varying(B.element(i), 'ecB');
  const vC = varying(C.element(i), 'ecC');
  const vD = varying(D.element(i), 'ecD');

  const shade = S.Fn(() => {
    const q0 = uv().mul(2).sub(1).mul(ECLIPSE_HALF);
    const ca = cos(vB.w);
    const sa = sin(vB.w);
    // the path's axis along local x
    const q = vec2(q0.x.mul(ca).add(q0.y.mul(sa)), q0.y.mul(ca).sub(q0.x.mul(sa)));
    const r = max(length(q), 1e-4);
    const mv = q.sub(vec2(vB.y, vB.z));
    const dm = max(length(mv), 1e-4);
    const th = atan(mv.y, mv.x);
    // the lunar limb's valleys: a rough edge only while the beads show
    const rough = lib.vn(vec3(cos(th).mul(5).add(vC.w), sin(th).mul(5), 1.7)).sub(0.5).mul(0.07).mul(vC.y);
    const rm = vB.x.mul(float(1).add(rough));
    const moon = float(1).sub(smoothstep(rm.sub(0.006), rm.add(0.006), dm));
    // the sun: limb-darkened, bright; the beads glint where a sliver is left
    const disc = float(1).sub(smoothstep(0.992, 1.004, r));
    const mu = sqrt(max(float(1).sub(r.mul(r)), 0));
    const limb = float(0.4).add(mu.mul(0.6));
    const glint = float(1).add(vC.y.mul(4.5).mul(smoothstep(0.7, 1, r)));
    const sunCol = vec3(1, 0.9, 0.74).mul(limb).mul(4.2).mul(glint).mul(disc);
    // the corona: streamers fading out from the limb, behind the moon
    const tc = atan(q.y, q.x);
    const stream = lib.vn(vec3(cos(tc).mul(2.2).add(vC.w), sin(tc).mul(2.2), r.mul(0.35).add(vD.w.mul(0.02))));
    const fine = lib.vn(vec3(cos(tc).mul(7), sin(tc).mul(7), r.mul(0.9).add(vC.w)));
    const cor = pow(float(1).div(max(r, 1)), float(2.6)).mul(float(0.35).add(stream.mul(1.1)).mul(float(0.7).add(fine.mul(0.5))))
      .add(exp(r.sub(1).max(0).mul(-5)).mul(0.22))
      .mul(float(1).sub(smoothstep(ECLIPSE_HALF * 0.55, ECLIPSE_HALF * 0.98, r)))
      .mul(float(1).sub(disc))
      .mul(vC.x);
    const corCol = vec3(0.86, 0.9, 1).mul(cor).mul(2.2);
    // the glare of the sun's light round it
    const glare = exp(r.sub(1).max(0).mul(-3)).mul(0.28).mul(vD.z).mul(float(1).sub(disc));
    const glareCol = vec3(1, 0.86, 0.66).mul(glare);
    const lit = sunCol.mul(vD.x).add(corCol).add(glareCol).mul(float(1).sub(moon));
    // the moon's dark face has a faint earthshine
    const dark = vec3(0.012, 0.016, 0.03).mul(moon).mul(vD.y);
    return vec4(lit.add(dark), moon.mul(vD.y));
  });

  const out = shade();
  material.colorNode = vec4(lib.finish(out.rgb.mul(vC.z), u), 1);
  material.opacityNode = out.a.mul(vC.z);
  material.transparent = true;
  material.depthWrite = false;
  material.blending = T.CustomBlending;
  material.blendSrc = T.OneFactor;
  material.blendDst = T.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = T.ZeroFactor;
  material.blendDstAlpha = T.OneFactor;
  const object = new T.Sprite(material);
  object.count = 0;
  object.frustumCulled = false;
  object.renderOrder = 1;
  return {
    object,
    /** Eclipse `k` (0 or 1): the place and the quad's width (world units), the moon's radius (sun radii), its
     * place along its path and across it, the path's angle, the corona, the beads, the strength, a seed, the
     * sun's strength, the moon's, the glare, the age. */
    set(k, x, y, z, width, moonR, mx, my, angle, corona, beads, vis, seed, sun, moon, glare, age) {
      const o = k * 4;
      a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = width;
      b[o] = moonR; b[o + 1] = mx; b[o + 2] = my; b[o + 3] = angle;
      c[o] = corona; c[o + 1] = beads; c[o + 2] = vis; c[o + 3] = seed;
      d[o] = sun; d[o + 1] = moon; d[o + 2] = glare; d[o + 3] = age;
    },
    upload(n) {
      object.count = n;
      if (n === 0) return;
      lib.upload(A, a);
      lib.upload(B, b);
      lib.upload(C, c);
      lib.upload(D, d);
    },
    dispose() { material.dispose(); },
  };
}

export function createPlanetDraw(ctx) {
  const {
    T, S, lib, u,
  } = ctx;
  const {
    float, vec2, vec3, vec4, mix, clamp, smoothstep, select, varying, instanceIndex, uv, dot, sqrt, max, sin,
    cos, exp, length, pow, normalize, abs,
  } = S;
  const N = 2;
  const A = lib.cpuBuffer(N, 'vec4'); // place xyz, the quad's width
  const B = lib.cpuBuffer(N, 'vec4'); // the ring's amount, its tilt (toward the camera), its roll, a seed
  const C = lib.cpuBuffer(N, 'vec4'); // the palette hue, the light's direction (view space) xyz
  const D = lib.cpuBuffer(N, 'vec4'); // the ambient, the atmosphere's amount, the bands' kind, the strength
  const a = new Float32Array(N * 4);
  const b = new Float32Array(N * 4);
  const c = new Float32Array(N * 4);
  const d = new Float32Array(N * 4);
  const material = new T.SpriteNodeMaterial();
  const i = instanceIndex;
  material.positionNode = A.element(i).xyz;
  material.scaleNode = vec2(A.element(i).w);
  const vB = varying(B.element(i), 'plB');
  const vC = varying(C.element(i), 'plC');
  const vD = varying(D.element(i), 'plD');

  const shade = S.Fn(() => {
    const p = uv().mul(2).sub(1).mul(PLANET_HALF);
    const r2 = dot(p, p);
    const r = sqrt(r2);
    const L = normalize(vec3(vC.y, vC.z, vC.w));
    // the ring's plane normal in view space: the ring's tilt toward the camera, rolled about the line of sight
    const tl = vB.y;
    const n = vec3(sin(vB.z).mul(cos(tl)), cos(vB.z).mul(cos(tl)), sin(tl));
    const seed = vB.w.mul(20);
    // the sphere
    const nz = sqrt(max(float(1).sub(r2), 0));
    const N3 = vec3(p.x, p.y, nz);
    const dl = dot(N3, L);
    const diffuse = smoothstep(-0.06, 0.34, dl);
    const bands = float(0.74).add(sin(p.y.mul(float(7).add(vD.z.mul(6))).add(lib.vn(vec3(p.mul(2.1), seed)).mul(3.6))).mul(0.26));
    const clouds = lib.vn(vec3(p.mul(3.4), seed.add(4))).mul(0.3);
    const tint = mix(u.colA, u.colB, clamp(vC.x, 0, 1));
    const albedo = mix(tint, vec3(0.92, 0.86, 0.8), 0.1).mul(bands.add(clouds.mul(0.5)));
    // the ring's shadow on the lit face: the ray toward the light crosses the ring's plane inside the ring
    const ln = dot(L, n);
    const tHit = dot(N3, n).negate().div(select(abs(ln).lessThan(1e-4), float(1e-4), ln));
    const qHit = N3.add(L.mul(tHit));
    const rq = length(qHit);
    const shadowed = smoothstep(RING.rin - 0.03, RING.rin + 0.03, rq).mul(float(1).sub(smoothstep(RING.rout - 0.03, RING.rout + 0.03, rq)))
      .mul(select(tHit.greaterThan(0), float(1), float(0))).mul(vB.x);
    const lightOn = diffuse.mul(float(1).sub(shadowed.mul(0.82)));
    const surface = albedo.mul(vD.x.add(float(1).sub(vD.x).mul(lightOn))).mul(0.9);
    // the atmosphere: a rim on the lit side, bluer than the surface, and a glow just past the limb
    const rim = pow(float(1).sub(nz), float(3.2)).mul(smoothstep(-0.25, 0.5, dl)).mul(vD.y);
    const atm = mix(vec3(0.5, 0.75, 1), tint, 0.3);
    const sphereCol = surface.add(atm.mul(rim).mul(1.5));
    const sphereA = float(1).sub(smoothstep(0.985, 1, r));
    const limbDir = p.div(max(r, 1e-4));
    const sideLit = smoothstep(-0.2, 0.55, dot(limbDir, vec2(L.x, L.y)).div(max(length(vec2(L.x, L.y)), 0.2)));
    const glowA = exp(max(r.sub(1), 0).mul(-26)).mul(0.5).mul(sideLit).mul(vD.y).mul(float(1).sub(sphereA));
    const baseA = max(sphereA, glowA);
    const baseCol = mix(atm.mul(1.1), sphereCol, sphereA);
    // the ring: where the view ray crosses the ring's plane; the far half hides behind the sphere
    const zr = dot(vec2(n.x, n.y), p).negate().div(select(abs(n.z).lessThan(0.05), float(0.05), n.z));
    const X = vec3(p.x, p.y, zr);
    const rr = length(X);
    const inRing = smoothstep(RING.rin - 0.02, RING.rin + 0.02, rr).mul(float(1).sub(smoothstep(RING.rout - 0.02, RING.rout + 0.02, rr)));
    const hidden = select(r.lessThan(1).and(zr.lessThan(nz)), float(0), float(1));
    const gap = float(0.5).add(lib.vn(vec3(rr.mul(26), seed, 2)).mul(0.9)).sub(smoothstep(1.78, 1.84, rr).mul(float(1).sub(smoothstep(1.84, 1.9, rr))).mul(0.8));
    const ringA = inRing.mul(clamp(gap, 0, 0.9)).mul(hidden).mul(vB.x);
    // the planet's shadow on the ring: the ray from the ring point toward the light meets the sphere
    const bq = dot(X, L);
    const cq = dot(X, X).sub(1);
    const disc = bq.mul(bq).sub(cq);
    const tq = bq.negate().sub(sqrt(max(disc, 0)));
    const inShadow = select(disc.greaterThan(0).and(tq.greaterThan(0)), float(1), float(0));
    const ringLit = float(0.3).add(float(0.7).mul(abs(ln)).add(0.25)).mul(float(1).sub(inShadow.mul(0.88)));
    const ringCol = mix(vec3(0.95, 0.88, 0.74), tint, 0.18).mul(ringLit).mul(1.05);
    // front ring over the base
    const alpha = ringA.add(baseA.mul(float(1).sub(ringA)));
    const rgb = ringCol.mul(ringA).add(baseCol.mul(baseA).mul(float(1).sub(ringA))).div(max(alpha, 1e-3));
    return vec4(rgb, alpha);
  });

  const out = shade();
  material.colorNode = vec4(lib.finish(out.rgb, u), 1);
  material.opacityNode = out.a.mul(vD.w);
  material.transparent = true;
  material.depthWrite = false;
  material.blending = T.NormalBlending;
  const object = new T.Sprite(material);
  object.count = 0;
  object.frustumCulled = false;
  object.renderOrder = 1;
  return {
    object,
    /** Planet `k`: the place and the quad's width (world), the ring's amount, tilt and roll, a seed, the hue, the
     * light's direction (view space), the ambient, the atmosphere, the bands' kind and the strength. */
    set(k, x, y, z, width, ring, tilt, roll, seed, hue, lx, ly, lz, amb, atmosphere, kind, vis) {
      const o = k * 4;
      a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = width;
      b[o] = ring; b[o + 1] = tilt; b[o + 2] = roll; b[o + 3] = seed;
      c[o] = hue; c[o + 1] = lx; c[o + 2] = ly; c[o + 3] = lz;
      d[o] = amb; d[o + 1] = atmosphere; d[o + 2] = kind; d[o + 3] = vis;
    },
    upload(n) {
      object.count = n;
      if (n === 0) return;
      lib.upload(A, a);
      lib.upload(B, b);
      lib.upload(C, c);
      lib.upload(D, d);
    },
    dispose() { material.dispose(); },
  };
}
