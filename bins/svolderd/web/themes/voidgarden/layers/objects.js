/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's objects layer: things in the world that come and go at the music's moments (what and
// when: objects-plan.js). This module draws them in four small instanced draws whose tables the
// plan fills (nothing is uploaded but the tables, and only while something is alive):
//
//   bodies   normal-blended shaded discs (the moon, the planet, the black hole's black shadow): a
//            lit face and a terminator from the light's direction (the plan's phase turned toward
//            the sun's side), a hard edge, drawn first and writing depth, so a body hides what is
//            behind it (the far half of a ring, the back of an accretion disc)
//   lights   additive round sprites (most objects), tinted from the palette; a hue of 4 to 5 is a
//            warm fire colour whatever the cover
//   puffs    normal-blended soft grey sprites of the fog's colour (smoke covers what is behind it)
//   glyphs   the tower's text: instanced quads over the marks layer's signed-distance atlas
//
// The black hole's lens: the layer projects its place and radius to the screen and hands them to
// the post chain (`ctx.lensHole`), which pulls the picture in around the shadow, apart from the
// one-lens director. The layer sheds as a whole at the effects rung of the budget (the grit's step:
// `budget.grit` false; the song's place in the plan is kept), and the count of lights an object has
// follows the particles' rung (`budget.q`). It takes the conductor's events and the feed's step
// through the frame. `?vg-debug=obj:<name>` keeps one object in view (a name of objects-plan.js).
//
// The six groups' own kinds are drawn by modules (objects/<group>.js: `{ kinds, build(ctx), update(frame,
// out) }`): `build` runs with the layer's context and may return a three object for the layer's group;
// `update` runs after the plan's step and writes into the plan's tables through `plan.draw`, so the four
// instanced draws below show them with the old kinds. A group with `step` runs that in the update and its `late(frame,
// out)` in the layer's late step, after every layer's update (the light show's beams read this frame's air). `lightCueOf(ctx)` (light-cue.js) is the light rig's running cue.
//
//   objectsLayer(ctx)   the layer factory

import { createObjectPlan, OBJECTS } from './objects-plan.js';
import { ATLAS } from './marks-plan.js';
import { ASKED } from '../debug.js';
import { createSpace } from './objects/space.js';
import { createFire } from './objects/fire.js';
import { createFlyers } from './objects/flyers.js';
import { createArt } from './objects/art.js';
import { createFilm } from './objects/film.js';
import { createLightshow } from './objects/lightshow.js';

/** The factory of the layer. */
export const objectsLayer = (ctx) => {
  const {
    T, lib, sprites, u, S,
  } = ctx;
  const plan = createObjectPlan();
  const groups = [createSpace(), createFire(), createFlyers(), createArt(), createFilm(), createLightshow()];
  const {
    lights, puffs, bodies, glyphs, hole,
  } = plan.out;
  const object = new T.Group();
  const {
    float, vec2, vec3, vec4, mix, clamp, smoothstep, select, varying, instanceIndex, uv, dot, sqrt,
    max, normalize, sin,
  } = S;

  /** The palette's colour of a hue value: 0 to 1 from the first colour to the second, 1 to 2
   * toward white; 4 to 5 is a warm ramp from red-orange to a hot yellow-white. */
  const tint = (hue) => {
    const base = mix(u.colA, u.colB, S.min(hue, 1));
    const cover = mix(base, vec3(1, 1, 1), clamp(hue.sub(1), 0, 1).mul(0.8));
    const warm = mix(vec3(1, 0.26, 0.05), vec3(1, 0.86, 0.5), clamp(hue.sub(4), 0, 1));
    return select(hue.greaterThan(3.5), warm, cover);
  };

  // the bodies
  const bPos = lib.cpuBuffer(OBJECTS.bodies, 'vec4');
  const bLight = lib.cpuBuffer(OBJECTS.bodies, 'vec4');
  const bCol = lib.cpuBuffer(OBJECTS.bodies, 'vec4');
  const bMat = new T.SpriteNodeMaterial();
  {
    const i = instanceIndex;
    bMat.positionNode = bPos.element(i).xyz;
    bMat.scaleNode = vec2(bPos.element(i).w.mul(2));
    const L = varying(bLight.element(i), 'obLight');
    const C = varying(bCol.element(i), 'obCol');
    const p = uv().mul(2).sub(1);
    const r2 = dot(p, p);
    const nz = sqrt(max(float(1).sub(r2), 0));
    const d = dot(vec3(p.x, p.y, nz), normalize(L.xyz));
    const face = smoothstep(-0.04, 0.3, d);
    const seed = C.z.mul(20);
    // the moon: a pale face with maria and a few darker craters
    const moonTex = float(0.84).add(lib.vn(vec3(p.mul(3.2), seed)).mul(0.3).sub(0.15))
      .mul(float(1).sub(smoothstep(0.55, 0.8, lib.vn(vec3(p.mul(4), seed.add(3)))).mul(0.3)));
    const moon = vec3(0.86, 0.85, 0.8).mul(moonTex);
    // the planet: bands that wander, tinted from the palette
    const bands = float(0.78).add(sin(p.y.mul(float(9).add(C.z.mul(9)))
      .add(lib.vn(vec3(p.mul(2.4), seed)).mul(3.4))).mul(0.22));
    const planet = mix(tint(C.x), vec3(0.9, 0.85, 0.8), 0.25).mul(bands);
    const albedo = select(L.w.lessThan(0.5), moon, select(L.w.lessThan(1.5), planet, vec3(0, 0, 0)));
    const shade = C.y.add(float(1).sub(C.y).mul(face));
    bMat.colorNode = vec4(lib.finish(albedo.mul(shade).mul(1.15), u), 1);
    bMat.opacityNode = C.w.mul(float(1).sub(smoothstep(0.93, 1, sqrt(r2))));
    bMat.alphaTest = 0.02;
    bMat.transparent = true;
    bMat.depthWrite = true;
    bMat.blending = T.NormalBlending;
  }
  const bodiesDraw = new T.Sprite(bMat);
  bodiesDraw.count = 0;
  bodiesDraw.frustumCulled = false;
  bodiesDraw.renderOrder = 1;
  object.add(bodiesDraw);

  // the lights
  const lPos = lib.cpuBuffer(OBJECTS.lights, 'vec4');
  const lSize = lib.cpuBuffer(OBJECTS.lights, 'float');
  const lLit = lib.cpuBuffer(OBJECTS.lights, 'float');
  const hue = varying(lPos.element(instanceIndex).w, 'obHue');
  const level = varying(lLit.element(instanceIndex), 'obLit');
  const dots = sprites.make({
    count: 0,
    position: lPos,
    size: lSize,
    mode: 'world',
    colour: lib.finish(tint(hue).mul(level.mul(1.4).add(0.5)), u),
    opacity: level,
    round: true,
  });
  dots.count = 0;
  dots.renderOrder = 2;
  object.add(dots);

  // the smoke: grey from the fog's colour, normal-blended so it covers
  const pPos = lib.cpuBuffer(OBJECTS.puffs, 'vec4');
  const pSize = lib.cpuBuffer(OBJECTS.puffs, 'float');
  const pLit = lib.cpuBuffer(OBJECTS.puffs, 'float');
  const fog = ctx.env?.horC ? ctx.env.horC : vec3(0.3, 0.3, 0.32);
  const grey = vec3(S.dot(fog, vec3(0.3, 0.55, 0.15)));
  const smoke = sprites.make({
    count: 0,
    position: pPos,
    size: pSize,
    mode: 'world',
    colour: lib.finish(mix(grey, fog, 0.3).mul(1.0), u),
    opacity: varying(pLit.element(instanceIndex), 'obPuff'),
    round: true,
    additive: false,
  });
  smoke.count = 0;
  smoke.renderOrder = 3;
  object.add(smoke);

  // the text: quads over the marks layer's atlas (shared, so nothing is made twice)
  const g0 = lib.cpuBuffer(OBJECTS.glyphs, 'vec4');
  const g1 = lib.cpuBuffer(OBJECTS.glyphs, 'vec4');
  const g2 = lib.cpuBuffer(OBJECTS.glyphs, 'vec4');
  const gMat = new T.MeshBasicNodeMaterial();
  gMat.transparent = true;
  gMat.depthWrite = false;
  gMat.side = T.DoubleSide;
  gMat.blending = T.AdditiveBlending;
  {
    const i = instanceIndex;
    const a = g0.element(i);
    gMat.positionNode = a.xyz
      .add(vec3(1, 0, 0).mul(S.positionGeometry.x.mul(a.w)))
      .add(vec3(0, 1, 0).mul(S.positionGeometry.y.mul(a.w)));
    const cell = varying(g1.element(i), 'obCell');
    const look = varying(g2.element(i), 'obLook');
    const at = vec2(
      cell.x.add(uv().x.mul(1 / ATLAS.cols)), cell.y.add(uv().y.mul(1 / ATLAS.rows)),
    );
    const dist = ctx.atlas ? S.texture(ctx.atlas, at).r : float(0);
    const cover = smoothstep(float(0.5).sub(0.04), float(0.5).add(0.04), dist);
    gMat.colorNode = vec4(lib.finish(tint(look.x).mul(cover).mul(look.y).mul(1.6), u), 1);
  }
  const quads = new T.Mesh(new T.PlaneGeometry(1, 1), gMat);
  quads.frustumCulled = false;
  quads.count = 0;
  quads.renderOrder = 2;
  object.add(quads);

  for (const g of groups) {
    const extra = g.build(ctx);
    if (extra) object.add(extra);
  }

  let terrain = null;
  let pendingFrame = null; // the frame whose update ran and whose late step is due
  const world = {
    riverX: (z) => (terrain ? (terrain.flightX ?? terrain.riverX)(z) : 0), // 0.43.0 2.2a hook: the flight line
    half: (z) => (terrain ? terrain.riverS(z) + terrain.params.ter[3] * 1.05 : 6),
    ground: (x, z) => (terrain ? Math.max(0, terrain.height(x, z, 5)) : 0),
  };
  const input = {
    t: 0, dt: 0, cam: null, events: null, director: null, live: null, world, q: 1, calm: false,
    moonUp: false, eclUp: false, worldKind: null, vj: null, light: 1,
  };
  const shown = {
    lights: 0, puffs: 0, bodies: 0, glyphs: 0, shed: false,
  };
  // the black hole's place on the screen for the post chain's lens (y as `screenUV`: down)
  const lensHole = {
    on: false, x: 0.5, y: 0.5, r: 0,
  };
  ctx.lensHole = lensHole; // 0.41.0 3.4 fix 1 hook (read by layers/post.js)
  ctx.objectLights = lights; // 0.43.0 L2.1 hook (the bullet's subjects)
  const spot = new T.Vector3();
  const sun = new T.Vector3();

  /** The black hole's centre and radius on the screen, or off. */
  function aimHole(camera) {
    lensHole.on = false;
    if (!hole.on || !camera) return;
    spot.set(hole.x, hole.y, hole.z);
    const dist = spot.distanceTo(camera.position);
    // ahead of the camera (the projection here has no far plane to test against)
    spot.applyMatrix4(camera.matrixWorldInverse);
    if (spot.z > -0.5) return;
    spot.applyMatrix4(camera.projectionMatrix);
    lensHole.on = true;
    lensHole.x = spot.x * 0.5 + 0.5;
    lensHole.y = 0.5 - spot.y * 0.5;
    lensHole.r = hole.r / (2 * dist * Math.tan((camera.fov * Math.PI) / 360));
  }

  /** Turn each lit body's light toward the sun's side (in the view's space) and keep the lit side
   * facing the camera enough to read. */
  function aimLight(camera) {
    const { env } = ctx;
    if (!env?.sunDir || !camera || bodies.n === 0) return;
    sun.copy(env.sunDir.value).transformDirection(camera.matrixWorldInverse);
    for (let i = 0; i < bodies.n; i++) {
      if (bodies.light[i * 4 + 3] > 1.5) continue;
      let x = bodies.light[i * 4] + sun.x * 0.8;
      let y = bodies.light[i * 4 + 1] + sun.y * 0.4;
      let z = Math.max(bodies.light[i * 4 + 2], 0.3);
      const len = Math.hypot(x, y, z) || 1;
      x /= len;
      y /= len;
      z /= len;
      bodies.light[i * 4] = x;
      bodies.light[i * 4 + 1] = y;
      bodies.light[i * 4 + 2] = z;
    }
  }

  return {
    name: 'objects',
    group: 'effects',
    object,
    /** The layer is switched off: the groups let go of what they published to other layers. */
    hide() {
      for (const g of groups) g.shed?.();
    },
    probe: () => ({ plan, shown, lensHole, groups }), // 0.43.0 3.5 hook (the checks read the film group's probe)
    build(seed) {
      plan.reset(seed);
      plan.force(ASKED?.obj ?? null, true);
      terrain = ctx.land?.mirror ?? null;
      lensHole.on = false;
      for (const d of [bodiesDraw, dots, smoke, quads]) d.count = 0;
    },
    update(frame) {
      const shed = frame.budget?.grit === false;
      object.visible = !shed;
      if (shed) {
        // the moments go; the song's place in the plan stays
        if (!shown.shed) plan.quiet();
        Object.assign(shown, {
          lights: 0, puffs: 0, bodies: 0, glyphs: 0, shed: true,
        });
        lensHole.on = false;
        for (const d of [bodiesDraw, dots, smoke, quads]) d.count = 0;
        for (const g of groups) g.shed?.(); // 0.43.0 3.6 hook (the eclipse's dimming goes with the layer)
        pendingFrame = null;
        return;
      }
      terrain = ctx.land?.mirror ?? terrain;
      input.t = frame.t;
      input.dt = frame.dt ?? 0;
      input.cam = frame.cam;
      input.events = frame.events ?? null;
      input.director = frame.director ?? null;
      input.live = frame.live ?? null;
      input.vj = frame.vj ?? null; // 0.43.0 1.1 hook
      input.q = frame.budget?.q ?? 1;
      input.calm = (frame.u?.calm ?? 0) > 0.5;
      input.light = frame.u?.light ?? 1; // 0.43.0 3.11 hook
      // the sky's own moon (and the blood moon's red disc) and its eclipse disc are up: the moon and the eclipse kinds wait
      // (a world that hides the sky still runs the sky's light update: its eclipse and blood values count only where the sky shows)
      const skyShown = !(ctx.world?.off ?? []).includes('sky');
      input.moonUp = (ctx.env?.moonOn?.value ?? 0) > 0.5 || (skyShown && (ctx.env?.blood?.value ?? 0) > 0.5);
      input.eclUp = skyShown && (ctx.env?.ecl?.value ?? 0) > 0.5;
      input.worldKind = ctx.world?.kind ?? null;
      plan.step(input);
      for (const g of groups) (g.step ?? g.update).call(g, frame, plan.draw);
      aimLight(frame.camera);
      aimHole(frame.camera);
      pendingFrame = frame;
    },
    /** After every layer's update: a group that reads another layer's number of this frame (the light show's air) draws now, then the
     * tables go to the GPU. */
    late() {
      const frame = pendingFrame;
      if (!frame) return;
      pendingFrame = null;
      for (const g of groups) g.late?.(frame, plan.draw);
      if (lights.n > 0 || shown.lights > 0) {
        lib.upload(lPos, lights.pos);
        lib.upload(lSize, lights.size);
        lib.upload(lLit, lights.lit);
      }
      if (puffs.n > 0 || shown.puffs > 0) {
        lib.upload(pPos, puffs.pos);
        lib.upload(pSize, puffs.size);
        lib.upload(pLit, puffs.lit);
      }
      if (bodies.n > 0 || shown.bodies > 0) {
        lib.upload(bPos, bodies.pos);
        lib.upload(bLight, bodies.light);
        lib.upload(bCol, bodies.col);
      }
      if (glyphs.n > 0 || shown.glyphs > 0) {
        lib.upload(g0, glyphs.g0);
        lib.upload(g1, glyphs.g1);
        lib.upload(g2, glyphs.g2);
      }
      dots.count = lights.n;
      smoke.count = puffs.n;
      bodiesDraw.count = bodies.n;
      quads.count = glyphs.n;
      shown.lights = lights.n;
      shown.puffs = puffs.n;
      shown.bodies = bodies.n;
      shown.glyphs = glyphs.n;
      shown.shed = false;
    },
    dispose() {
      dots.material.dispose();
      smoke.material.dispose();
      bMat.dispose();
      gMat.dispose();
      quads.geometry.dispose();
      for (const g of groups) g.dispose?.();
    },
  };
};
