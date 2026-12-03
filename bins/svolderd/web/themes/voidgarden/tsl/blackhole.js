/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The black hole (task 3.6): the physics as plain numbers, the post chain's lens remap, and the hole's own draw.
//
// The physics, in units of the Schwarzschild radius (rs = 1; the shadow's radius is the critical impact
// parameter b_c = 1.5 sqrt 3 rs):
//   deflection(b, rs)     the light's bending at impact parameter b: the weak-field series of the exact bend,
//                         2 rs/b + (15 pi / 16) (rs/b)^2 + (16 / 3) (rs/b)^3: within 5 % of the exact bend from
//                         about 6 rs out, 7 % low at 4.5 rs (the plain 2 rs/b is 30 % low at 5 rs and
//                         15 % at 10 rs; it is only the limit far out)
//   sourceB(b)            where the picture at impact parameter b comes from: b - LEVER * deflection(b), identity
//                         inside KEEP_IN (the hole's own quad draws the lensed inside)
//   traceRay(b, path)     the ray as the draw's table integrates it (u = 1 / r over the angle psi in the ray's
//                         plane: u'' = -u + 1.5 u^2): captured or escaped, and the angle it leaves at; `path`
//                         (optional) receives u and du/dpsi at every step
//   buildTable()          the rays of every impact parameter of the quad, once on the CPU: the draw reads them
//   dopplerGain(beta, c, r)   the disk's Doppler and gravitational shift factor g
// The draw:
//   holeRemap(S, p, c, R, asp)    the post chain's lens: the picture's coordinate `p` (screenUV, y down; the
//                         remap is radial, so it is symmetric in y) for a hole at `c` with its shadow radius `R`
//                         in screen heights, `asp` the aspect (x, 1); the image of a point at screen radius rho
//                         shows the sky at the radius sourceB gives
//   createHoleDraw(ctx)   `{ object, set(i, ...), count, upload(), dispose() }`: up to two holes, each a
//                         camera-facing quad of its own draw (the picture is not touched here): the shadow,
//                         the accretion disk with its far side arched over and under the shadow, the photon
//                         ring, the approaching side brighter and bluer, and the background stars smeared into
//                         arcs. A pixel's ray depends on its impact parameter only, so a pixel does not
//                         integrate: the table gives the ray's u and du/dpsi at the angles where it crosses
//                         the disk's plane (known analytically) and where it leaves. It draws only while a
//                         hole shows (the plane's sprite count is 0 otherwise), so it costs nothing at rest.

export const RS_CRIT = 1.5 * Math.sqrt(3);
/** The geodesic integrator's step (radians of the ray's plane) and count: the table and `traceRay` share them. */
export const GEO = Object.freeze({ h: 0.075, steps: 96 });
/** The disk's inner (the last stable orbit) and outer radius (rs), and the quad's half extent (rs). */
export const DISK = Object.freeze({ rin: 3, rout: 12, half: 16 });
/** The lens model's lever arm (rs) and the impact parameters (rs) between which the post chain's remap blends in:
 * the hole's own quad (its disk, shadow and stars: `DISK.half` rs) lenses itself, so the picture is left alone
 * inside the quad and pulled beyond it. */
export const LEVER = 3;
export const KEEP_IN = DISK.half;
export const KEEP_OUT = 1.5 * DISK.half;
/** The distance of the observer from the hole (rs): the angle the quad's width spans for the stars. */
export const OBSERVER = 27;
/** The table: one column per impact parameter 0 to `bMax` rs, one row per integration step. */
export const TABLE = Object.freeze({ W: 256, bMax: DISK.half });

const SERIES = Object.freeze({ a1: 2, a2: (15 * Math.PI) / 16, a3: 16 / 3 });

/** The light's deflection (radians) at impact parameter `b` for a hole of radius `rs`. */
export const deflection = (b, rs = 1) => {
  const x = rs / b;
  return x * (SERIES.a1 + x * (SERIES.a2 + x * SERIES.a3));
};

/** The impact parameter (rs units) whose light the picture at `b` shows: the lens equation of a point mass,
 * b - LEVER * deflection(b), blended in from the identity between `KEEP_IN` and `KEEP_OUT` rs. */
export const sourceB = (b) => {
  const t = Math.min(1, Math.max(0, (b - KEEP_IN) / (KEEP_OUT - KEEP_IN)));
  return b - LEVER * deflection(b) * (t * t * (3 - 2 * t));
};

/** The screen radius whose picture shows at `rho`, for a shadow of screen radius `R`. */
export const sourceRho = (rho, R) => {
  const b = (RS_CRIT * rho) / R;
  return (sourceB(b) / b) * rho;
};

/** The ray from the observer at impact parameter `b` (rs = 1), integrated as the table does. `captured`:
 * it fell into the hole (or wound round it for the whole integration); else `psi` the angle at which it left
 * the plane's origin and `deflection` the bending (psi - pi). `path` (a Float32Array of 2 * (steps + 1)) gets
 * `u` and `du/dpsi` at psi = j * h for each step j; after the ray ends `u` holds 1 (captured) or 0 (escaped). */
export function traceRay(b, path = null) {
  const { h, steps } = GEO;
  let u = 0;
  let v = 1 / b;
  let psi = 0;
  const fillFrom = (j, uEnd) => {
    if (!path) return;
    for (let k = j; k <= steps; k++) {
      path[2 * k] = uEnd;
      path[2 * k + 1] = 0;
    }
  };
  if (path) {
    path[0] = 0;
    path[1] = v;
  }
  for (let i = 0; i < steps; i++) {
    v += (-u + 1.5 * u * u) * h;
    const un = u + v * h;
    if (un >= 1) {
      fillFrom(i + 1, 1);
      return { captured: true, psi: psi + h, deflection: Infinity };
    }
    if (un <= 0) {
      fillFrom(i + 1, 0);
      const out = psi + (h * u) / (u - un);
      return { captured: false, psi: out, deflection: out - Math.PI };
    }
    u = un;
    psi += h;
    if (path) {
      path[2 * (i + 1)] = u;
      path[2 * (i + 1) + 1] = v;
    }
  }
  return { captured: true, psi, deflection: Infinity };
}

/** The table of rays the draw reads: `rays` (W x H texels, rgba half floats: u, du/dpsi) with the column of an
 * impact parameter b at b / bMax and the row of an angle psi at psi / h; `meta` (W texels: the angle a ray
 * leaves at, or 0 when captured; 1 when captured). Half floats filter linearly on every backend. */
export function buildTable(T) {
  const { W, bMax } = TABLE;
  const H = GEO.steps + 1;
  const toHalf = T.DataUtils.toHalfFloat;
  const rays = new Uint16Array(W * H * 4);
  const meta = new Uint16Array(W * 4);
  const path = new Float32Array(2 * H);
  for (let col = 0; col < W; col++) {
    const b = Math.max(0.05, (col / (W - 1)) * bMax);
    const ray = traceRay(b, path);
    for (let j = 0; j < H; j++) {
      rays[(j * W + col) * 4] = toHalf(path[2 * j]);
      rays[(j * W + col) * 4 + 1] = toHalf(path[2 * j + 1]);
    }
    meta[col * 4] = toHalf(ray.captured ? 0 : ray.psi);
    meta[col * 4 + 1] = toHalf(ray.captured ? 1 : 0);
  }
  return { W, H, bMax, rays, meta };
}

/** The shift factor of light from a disk element at radius `r` (rs) moving at speed `beta` (c) with the angle
 * whose cosine is `cosine` between its velocity and the light's direction to the observer. */
export const dopplerGain = (beta, cosine, r) => Math.sqrt(1 - 1 / r) * Math.sqrt(1 - beta * beta) / (1 - beta * cosine);

/** The post chain's lens remap: `p` (a node, the picture's coordinate), the hole's centre `c` and shadow radius
 * `R` (screen heights), `asp` (x aspect, 1): the new coordinate. */
export function holeRemap(S, p, c, R, asp) {
  const { float } = S;
  const d = p.sub(c).mul(asp);
  const rho = S.length(d).max(1e-4);
  const b = rho.mul(RS_CRIT).div(R).max(RS_CRIT * 0.5);
  const x = float(1).div(b);
  const alpha = x.mul(x.mul(x.mul(SERIES.a3).add(SERIES.a2)).add(SERIES.a1));
  const sb = b.sub(alpha.mul(LEVER).mul(S.smoothstep(KEEP_IN, KEEP_OUT, b)));
  const rhoSrc = sb.div(b).mul(rho);
  return c.add(d.mul(rhoSrc.div(rho)).div(asp));
}

/** The hole's draw. `ctx` carries `T`, `S`, `lib`, `u` (the scene's uniforms). */
export function createHoleDraw(ctx) {
  const {
    T, S, lib, u,
  } = ctx;
  const {
    float, vec2, vec3, vec4, mix, clamp, smoothstep, varying, instanceIndex, uv, dot, sqrt, max,
    sin, cos, atan, exp, floor, If, Loop, length, pow,
  } = S;
  const N = 2;
  const A = lib.cpuBuffer(N, 'vec4'); // x, y, z, the quad's width in world units
  const B = lib.cpuBuffer(N, 'vec4'); // the whole's strength, the disk's, the tilt (the disk's elevation), the roll
  const C = lib.cpuBuffer(N, 'vec4'); // a seed, the age, the shadow's strength, the stars'
  const D = lib.cpuBuffer(N, 'vec4'); // the photon ring's strength (the beat's pulse in it), the spin's sign
  const a = new Float32Array(N * 4);
  const b = new Float32Array(N * 4);
  const c = new Float32Array(N * 4);
  const d = new Float32Array(N * 4);
  const table = buildTable(T);
  const rayTex = new T.DataTexture(table.rays, table.W, table.H, T.RGBAFormat, T.HalfFloatType);
  const metaTex = new T.DataTexture(table.meta, table.W, 1, T.RGBAFormat, T.HalfFloatType);
  for (const tx of [rayTex, metaTex]) {
    tx.minFilter = T.LinearFilter;
    tx.magFilter = T.LinearFilter;
    tx.generateMipmaps = false;
    tx.needsUpdate = true;
  }
  const material = new T.SpriteNodeMaterial();
  const i = instanceIndex;
  material.positionNode = A.element(i).xyz;
  material.scaleNode = vec2(A.element(i).w);
  const vB = varying(B.element(i), 'bhB');
  const vC = varying(C.element(i), 'bhC');
  const vD = varying(D.element(i), 'bhD');

  const shade = S.Fn(() => {
    const q0 = uv().mul(2).sub(1);
    const cr = cos(vB.w);
    const sr = sin(vB.w);
    // the roll turns the disk's plane about the line of sight; the maths below has the plane's axes on the screen's
    const q = vec2(q0.x.mul(cr).add(q0.y.mul(sr)), q0.y.mul(cr).sub(q0.x.mul(sr)));
    const ql = max(length(q), 1e-4);
    const edge = float(1).sub(smoothstep(0.86, 1, ql));
    const bb = ql.mul(DISK.half);
    const er = q.div(ql);
    const ci = cos(vB.z);
    const si = sin(vB.z);
    const spin = vD.y;
    const t = vC.y;
    const trans = float(1).toVar();
    const col = vec3(0, 0, 0).toVar();
    // the pixel's ray is the table's column of its impact parameter: where it leaves, whether it was captured
    const bx = clamp(bb, 0.05, TABLE.bMax).div(TABLE.bMax).mul(TABLE.W - 1).add(0.5).div(TABLE.W);
    const meta = S.textureLevel(metaTex, vec2(bx, 0.5), float(0));
    const outAngle = meta.x;
    const capt = smoothstep(0.4, 0.6, meta.y);
    // the disk's plane is crossed where the ray's position r (sin psi e + cos psi z) is normal to (0, cos i, sin i):
    // the crossings below assume a positive disk tilt i (the callers pass 0.14 to 0.34)
    // tan psi = -sin i / (e_y cos i), so psi = pi - atan(sin i, e_y cos i) + n pi (the first crossing, then each
    // half turn); the table gives u and du/dpsi there, and zero beyond where the ray ended
    const psi0 = float(Math.PI).sub(atan(si, er.y.mul(ci)));
    Loop(3, ({ i: n }) => {
      const pc = psi0.add(float(n).mul(Math.PI));
      const ty = clamp(pc.div(GEO.h), 0, GEO.steps).add(0.5).div(GEO.steps + 1);
      const tex = S.textureLevel(rayTex, vec2(bx, ty), float(0));
      const uc = max(tex.x, 1e-3);
      const vc = tex.y;
      const r = float(1).div(uc);
      const reach = mix(float(4.5), float(DISK.rout), vB.y);
      If(trans.greaterThan(0.04).and(r.greaterThan(DISK.rin)).and(r.lessThan(reach)), () => {
        const sp = sin(pc);
        const cp = cos(pc);
        // the point in the disk's own axes: a = x, c = (0, sin i, -cos i); Q = r (sp e, cp z)
        const qa = r.mul(sp).mul(er.x);
        const qc = r.mul(sp.mul(er.y).mul(si).sub(cp.mul(ci)));
        const theta = atan(qc, qa);
        // the orbit's velocity direction: n x Q / r, n = (0, cos i, sin i); sign = the spin
        const qz = r.mul(cp);
        const qy = r.mul(sp).mul(er.y);
        const qx = r.mul(sp).mul(er.x);
        const vel = vec3(ci.mul(qz).sub(si.mul(qy)), si.mul(qx), ci.mul(qx).negate()).div(r).mul(spin);
        // the light's direction to the observer: minus the position's derivative along the ray
        const rp = vc.negate().div(uc.mul(uc));
        const e3 = vec3(er.x, er.y, 0);
        const dP = e3.mul(rp.mul(sp).add(r.mul(cp))).add(vec3(0, 0, 1).mul(rp.mul(cp).sub(r.mul(sp))));
        const nph = dP.div(max(length(dP), 1e-4)).negate();
        const beta = sqrt(float(0.5).div(r.sub(1)));
        const gain = sqrt(float(1).sub(float(1).div(r))).mul(sqrt(float(1).sub(beta.mul(beta))))
          .div(max(float(1).sub(beta.mul(dot(vel, nph))), 0.08));
        // swirling filaments, the inner ring turning faster (Keplerian)
        const om = t.mul(1.1).mul(pow(r, float(-1.5))).mul(8);
        const ang = theta.sub(om);
        const turb = lib.vn(vec3(r.mul(1.7), cos(ang).mul(2.4), sin(ang).mul(2.4).add(vC.x.mul(9))));
        const fil = float(0.55).add(turb.mul(0.9));
        const prof = pow(float(DISK.rin).div(r), float(2.1)).mul(smoothstep(DISK.rin, DISK.rin + 0.7, r))
          .mul(float(1).sub(smoothstep(reach.mul(0.72), reach, r)));
        const beam = float(0.3).add(pow(clamp(gain, 0.05, 3), float(3)).mul(0.7));
        const heat = clamp(pow(float(3.4).div(r), float(1.1)).mul(pow(gain, float(0.8))), 0, 1.4);
        const hue = mix(vec3(1, 0.36, 0.09), vec3(1, 0.93, 0.82), clamp(heat, 0, 1))
          .add(vec3(-0.05, 0.05, 0.3).mul(clamp(heat.sub(1), 0, 0.4)));
        const lum = prof.mul(fil).mul(beam).mul(1.7);
        const cover = clamp(prof.mul(1.8), 0, 0.85).mul(vB.y);
        col.addAssign(hue.mul(lum).mul(vB.y).mul(trans));
        trans.assign(trans.mul(float(1).sub(cover)));
      });
    });
    // the shadow: captured rays (and rays still winding round the hole when the table ends)
    const bc = RS_CRIT;
    const shadow = max(capt, float(1).sub(smoothstep(bc * 0.985, bc, bb))).mul(vC.z);
    // the background stars, seen through the lens: the ray's direction at the end plus the pixel's own angle
    const se = sin(outAngle);
    const sc = cos(outAngle);
    const dir = vec3(
      se.mul(er.x).add(er.x.mul(bb).div(OBSERVER)),
      se.mul(er.y).add(er.y.mul(bb).div(OBSERVER)),
      sc,
    );
    const cell = dir.mul(26);
    const ci3 = floor(cell);
    const fc = cell.sub(ci3);
    const hsh = lib.h13(ci3.add(vC.x.mul(13)));
    const has = step05(hsh);
    const at = vec3(lib.h13(ci3.add(7.3)), lib.h13(ci3.add(19.1)), lib.h13(ci3.add(3.7))).mul(0.4).add(0.3);
    const sd = length(fc.sub(at));
    const star = float(1).sub(smoothstep(0.05, 0.3, sd)).mul(has).mul(float(0.55).add(hsh.mul(1.2)));
    const tintS = mix(vec3(0.7, 0.8, 1), vec3(1, 0.88, 0.7), lib.h13(ci3.add(11.1)));
    const stars = tintS.mul(star).mul(2.2).mul(float(1).sub(capt)).mul(trans).mul(vC.w);
    // the photon ring: light that has grazed the unstable orbit, a thin glow just outside the shadow
    const ringD = bb.sub(bc * 1.012).div(0.16);
    const ring = exp(ringD.mul(ringD).negate()).mul(vD.x).mul(vC.z);
    const ringCol = vec3(1, 0.88, 0.7).mul(ring).mul(1.0);
    const emission = col.add(stars).add(ringCol).mul(edge);
    const alpha = max(shadow, float(1).sub(trans)).mul(edge);
    return vec4(emission, alpha);
  });

  const out = shade();
  material.colorNode = vec4(lib.finish(out.rgb.mul(vB.x), u), 1);
  material.opacityNode = out.a.mul(vB.x);
  material.transparent = true;
  material.depthWrite = false;
  // premultiplied: the emission adds, the shadow and the disk's body hide what is behind
  material.blending = T.CustomBlending;
  material.blendSrc = T.OneFactor;
  material.blendDst = T.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = T.ZeroFactor;
  material.blendDstAlpha = T.OneFactor;
  const object = new T.Sprite(material);
  object.count = 0;
  object.frustumCulled = false;
  object.renderOrder = 2;
  object.name = 'blackhole-quad';

  return {
    object,
    /** Hole `k` (0 or 1): world place and the quad's width, the strengths, the disk's elevation, roll, seed,
     * age, spin sign, the photon ring's strength. */
    set(k, x, y, z, width, vis, disk, tilt, roll, seed, age, shadow, stars, ring, spin) {
      a[k * 4] = x;
      a[k * 4 + 1] = y;
      a[k * 4 + 2] = z;
      a[k * 4 + 3] = width;
      b[k * 4] = vis;
      b[k * 4 + 1] = disk;
      b[k * 4 + 2] = tilt;
      b[k * 4 + 3] = roll;
      c[k * 4] = seed;
      c[k * 4 + 1] = age;
      c[k * 4 + 2] = shadow;
      c[k * 4 + 3] = stars;
      d[k * 4] = ring;
      d[k * 4 + 1] = spin;
    },
    upload(n) {
      object.count = n;
      if (n === 0) return;
      lib.upload(A, a);
      lib.upload(B, b);
      lib.upload(C, c);
      lib.upload(D, d);
    },
    dispose() {
      material.dispose();
      rayTex.dispose();
      metaTex.dispose();
    },
  };

  function step05(x) { return S.step(0.78, x); }
}
