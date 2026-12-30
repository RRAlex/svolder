/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The endless zoom's pass (vj/zoom.js has the fall, vj/conductor.js its place in the music): the finished picture, in front of
// it a thick glass drop that holds the picture again, in that one another, and so on; nothing of the scene is drawn twice. It
// is a pass of its own over the post chain's picture, made while a fall is coming and let go after it.
//
// What it draws with, and why:
//   the picture is copied once with its mip levels; a copy in a drop is always smaller than the picture, so it is always
//   sharp, and the scene behind the drops, which comes at most 1.38 times nearer, is read with a sharpening filter (Catmull-Rom)
//   the copy's alpha is how far each pixel is: what stands near the camera hides the drop behind it
//   the glass: the picture bends in toward the rim (three colours apart there), the scene mirrored in the bevel, the light from
//   above on the shoulder and gathered at the foot, shade and coloured light on what is round it, slow air between two copies
//   the speed: two short passes of 4 reads along the way of the fall, 16 even steps together, so a thin line smears and never
//   doubles; they run only while it is fast
//
// Screen-space maths: `screenUV` is y down; `p` is in screen heights from the middle of the fall. A drop's own point is `p` turned
// and scaled back into the picture it shows.
//
//   createZoom(T, S, { camera, lite })   the pass: `{ state, ready(), warmSteps(renderer, picture, depth), warmed(), before(renderer),
//                               draw(renderer, picture, depth), dispose() }`; `state` is written by the caller (`{ on, Z, t, switched,
//                               colours }`: the fall `V.zoom`, the scene's seconds, whether the world has changed, three linear colours);
//                               `lite`: the form for a small budget (two copies, no split colours, no speed passes)
//   blurOf(speed)               the share of its way to the middle a pixel smears at `speed` falls a second (pure)
//   zoomCost(lite)              what a frame of it costs: `{ passes, reads, targets, uniforms }` (reads a pixel, at most)

import { horizonOf } from '../wave.js';
import { LEVELS, STEP, zoomPose } from '../vj/zoom.js';
import { clamp, near } from '../num.js';
import { createHeld } from './held.js';

/** How square a drop is: 2 an ellipse, 8 a screen. */
const SQUARE = 2.4;
/** The camera's distances the drops come through (a pixel's alpha is where it is between them): a drop this small is behind all but
 * the last quarter of them, one this large before them all: what is big enough to look at is whole, also between narrow walls. It
 * passes what stands there, it never shows through it. */
const NEAR = [6, 44];
const COMES = [0.1, 0.42];
const BEHIND = 0.75;
/** The fall goes for the horizon, this much over it (screen heights). */
const LIFT = 0.05;
/** The most a pixel smears, a share of its way to the middle, the falls a second it takes, and the least worth two passes. */
const BLUR = { most: 0.11, at: 4, least: 0.006 };
/** The share of that smear the scene behind the drops takes, and the drops themselves: they stay the subject at speed. */
const SMEARS = [0.4, 0.75];

export function blurOf(speed) {
  const x = clamp((Math.abs(speed) - 0.35) / (BLUR.at - 0.35));
  return BLUR.most * x * (2 - x);
}

export function zoomCost(lite = false) {
  const levels = lite ? 2 : LEVELS;
  return {
    // the copy (and its mip levels), the fall, and while it is fast the two of the speed
    passes: lite ? 2 : 4,
    // the scene behind: 5; a drop: its picture, its light, and in its bevel two colours and the mirror
    reads: { copy: 2, behind: 5, drop: lite ? 3 : 5, speed: lite ? 0 : 8 },
    levels,
    targets: lite ? 2 : 4,
    textures: 2,
  };
}

/** The fall's middle `dt` seconds on: from `at` toward the horizon `sky`, there at once with none yet. */
export const middle = (at, sky, dt) => (at === null ? sky : at + (sky - at) * near(dt, 2.45));

export function createZoom(T, S, { camera, lite = false }) {
  const {
    vec2, vec3, vec4, float, uniform, screenUV, smoothstep, mix, length, exp, log, atan, sin, cos, abs, pow, max, texture, fract, dot,
    If,
  } = S;
  const count = lite ? 2 : LEVELS;
  const state = {
    on: false, Z: null, t: 0, dt: 0, switched: false, colours: null,
  };
  const pose = zoomPose({ phase: 0, stage: null, turn: 0, last: 0, rest: 0, over: 0, speed: 0, fresh: false });
  const mips = () => new T.RenderTarget(1, 1, {
    depthBuffer: false, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter,
  });
  const live = mips();
  const old = mips();
  for (const t of [live, old]) {
    t.texture.wrapS = T.MirroredRepeatWrapping;
    t.texture.wrapT = T.MirroredRepeatWrapping;
  }
  // the speed's two: the fall as drawn (its alpha how much of the smear a pixel takes), and the first smear
  const fast = lite ? [] : [0, 1].map(() => new T.RenderTarget(1, 1, { depthBuffer: false }));
  const sized = [live, ...fast]; // (the held picture keeps the size it was held at)
  const U = {
    c: uniform(new T.Vector2(0.5, 0.5)), asp: uniform(new T.Vector2(1.78, 1)), size: uniform(new T.Vector2(1, 1)), t: uniform(0),
    swirl: uniform(0), kick: uniform(0), light: uniform(0), blur: uniform(0), twist: uniform(0), fast: uniform(0),
    // the light at the heart: how strong, and how far the fall has come; how much darker the scene behind is
    heat: uniform(0), way: uniform(0), dim: uniform(0),
    // the scene behind: the turn and scale back into the picture, and whether it is the held one
    behind: uniform(new T.Vector4(1, 0, 0, 1)),
    ink: [0, 1, 2].map(() => uniform(new T.Color())),
  };
  // each drop: the turn and scale back into its picture and its rim; then whether it shows the held picture, its mip level, how far
  // in it is and how much of a glass it is; then its half height in pixels, its depth among the near things, how
  // much of it there is yet and the width of its line
  const L = Array.from({ length: count }, () => ({
    a: uniform(new T.Vector4(1, 0, 1, 0)), b: uniform(new T.Vector4(0, 0, 1, 1)), d: uniform(new T.Vector4(1, 1, 0, 0)),
  }));
  const made = [];
  const quads = {};
  let built = false;
  let warm = false;
  const kept = createHeld(live, old, (renderer) => pass(renderer, 'keep', old));
  let centre = null;
  const ahead = new T.Vector3();

  const quadOf = (name, node) => {
    const material = new T.NodeMaterial();
    material.name = `vg-zoom-${name}`;
    material.fragmentNode = node;
    material.depthTest = false;
    material.depthWrite = false;
    made.push(material);
    quads[name] = new T.QuadMesh(material);
  };
  const lum = (c) => dot(c, vec3(0.2126, 0.7152, 0.0722));

  function build(picture, depth) {
    if (built) return;
    built = true;
    const picTex = texture(picture.texture);
    const liveTex = texture(live.texture);
    const oldTex = texture(old.texture);
    const far = depth
      ? smoothstep(NEAR[0], NEAR[1], S.perspectiveDepthToViewZ(texture(depth, screenUV).level(0).x, float(camera.near), float(camera.far)).negate())
      : float(1);
    quadOf('copy', vec4(picTex.sample(screenUV).level(0).rgb, far));
    quadOf('keep', liveTex.sample(screenUV).level(0));
    // (the world changed before the pass was compiled: the held picture stands)
    quadOf('show', vec4(oldTex.sample(screenUV).level(0).rgb, 1));

    /** The held picture or the live one, by `which` (1: the held). */
    const pick = (uv, l, which) => {
      const c = vec4(0).toVar();
      const at = uv.toVar(); // (both branches read there: a node first met inside one is not set in the other)
      const level = l.toVar();
      If(which.greaterThan(0.5), () => { c.assign(oldTex.sample(at).level(level)); })
        .Else(() => { c.assign(liveTex.sample(at).level(level)); });
      return c;
    };
    /** The picture a little larger than it is, kept crisp: Catmull-Rom in 5 reads. */
    const crisp = (uv, which) => {
      const at = uv.mul(U.size).toVar();
      const mid = S.floor(at.sub(0.5)).add(0.5).toVar();
      const f = at.sub(mid).toVar();
      const w0 = f.mul(f.mul(float(1).sub(f.mul(0.5))).sub(0.5)).toVar();
      const w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1).toVar();
      const w3 = f.mul(f).mul(f.mul(0.5).sub(0.5)).toVar();
      const w2 = float(1).sub(w0).sub(w1).sub(w3).toVar();
      const w12 = w1.add(w2).toVar();
      const p0 = mid.sub(1).div(U.size).toVar();
      const p12 = mid.add(w2.div(w12)).div(U.size).toVar();
      const p3 = mid.add(2).div(U.size).toVar();
      const sum = vec4(0).toVar();
      const all = float(0).toVar();
      for (const [x, y, w] of [[p12.x, p12.y, w12.x.mul(w12.y)], [p0.x, p12.y, w0.x.mul(w12.y)], [p3.x, p12.y, w3.x.mul(w12.y)],
        [p12.x, p0.y, w12.x.mul(w0.y)], [p12.x, p3.y, w12.x.mul(w3.y)]]) {
        sum.addAssign(pick(vec2(x, y), float(0), which).mul(w));
        all.addAssign(w);
      }
      return sum.div(all).clamp(0, 1);
    };

    quadOf('fall', S.Fn(() => {
      const flat = screenUV.sub(U.c).mul(U.asp).toVar();
      const r = length(flat).add(1e-5).toVar();
      // the twist grows toward the middle, on a log scale, and is nothing at the picture's edge
      const deep = max(float(0), log(float(0.9).div(r))).mul(U.swirl).toVar();
      const p = vec2(flat.x.mul(cos(deep)).sub(flat.y.mul(sin(deep))), flat.x.mul(sin(deep)).add(flat.y.mul(cos(deep)))).toVar();
      const turned = (m) => vec2(p.x.mul(m.x).sub(p.y.mul(m.y)), p.x.mul(m.y).add(p.y.mul(m.x)));

      const c0 = crisp(turned(U.behind).div(U.asp).add(U.c), U.behind.z).toVar();
      const col = c0.rgb.mul(float(1).sub(U.dim)).toVar();
      const farOf = c0.a.toVar();
      const smear = float(SMEARS[0]).toVar();

      for (let j = 0; j < count; j++) {
        const { a, b, d } = L[j];
        If(a.z.greaterThan(0), () => {
          const own = turned(a).toVar();
          const an = atan(own.y, own.x).toVar();
          // the drop is not quite still: two slow waves round it, rung by the kick
          const wob = sin(an.mul(3).add(U.t.mul(1.1))).mul(0.6).add(sin(an.mul(2).sub(U.t.mul(1.7)).add(j)).mul(0.4)).mul(U.kick.mul(0.022).add(0.008)).add(1);
          const box = abs(own.div(U.asp).add(U.c).sub(0.5)).mul(2).div(a.z.mul(wob)).toVar();
          const e = pow(pow(box.x, float(SQUARE)).add(pow(box.y, float(SQUARE))), float(1 / SQUARE)).toVar();
          If(e.lessThan(2.4), () => {
            // the near things of the picture it hangs in hide it, until it has come past them
            const past = smoothstep(d.y.sub(0.05), d.y.add(0.05), farOf).toVar();
            const seen = past.mul(d.z).toVar();
            const glass = b.w;
            const edge = e.sub(1).mul(d.x).toVar(); // (pixels from the rim)
            const w = smoothstep(0.9, -0.9, edge).mul(seen).toVar();
            const out = max(e.sub(1), 0).toVar();
            const to = own.div(length(own).add(1e-4)).toVar();
            // the way out of the drop as the screen sees it: the light comes from above, a little from the left
            const face = vec2(to.x.mul(a.x).add(to.y.mul(a.y)), to.y.mul(a.x).sub(to.x.mul(a.y))).div(length(a.xy).add(1e-5));
            const up = dot(face, vec2(-0.42, -0.9)).toVar();
            // the air in the drop: its own picture, blurred, in slow wisps
            const airC = pick(own.mul(float(0.8).div(max(e, 0.8))).div(U.asp).add(U.c), float(5), b.x).rgb.toVar();

            // what is round it: shade close under it, then its light
            const under = exp(out.mul(-11)).mul(float(0.3).sub(up.mul(0.28))).mul(seen).mul(glass);
            col.mulAssign(float(1).sub(under));
            const spill = exp(out.mul(-3.4)).mul(U.kick.mul(0.3).add(0.34)).mul(seen).mul(glass);
            col.addAssign(airC.mul(spill).mul(vec3(1).sub(col)).mul(lum(col).mul(0.9).add(0.25)));

            // where it dips into the ground, the light it gathers lies along the line
            const dips = past.mul(float(1).sub(past)).mul(4).mul(smoothstep(1.03, 0.95, e)).mul(d.z).mul(glass);
            col.addAssign(mix(U.ink[0], vec3(1), 0.3).mul(dips.mul(0.4)).mul(vec3(1).sub(col)));

            If(w.greaterThan(0.002), () => {
              // the picture in thick glass: a dome that bends it in more and more toward the rim
              const dome = smoothstep(0.55, 1.02, e).toVar();
              const bevel = smoothstep(0.84, 0.99, e).mul(glass).toVar();
              const bend = dome.mul(dome).mul(0.1).mul(glass).add(bevel.mul(bevel).mul(0.26)).toVar();
              const uvOf = (k) => own.mul(float(1).sub(bend.mul(k))).div(U.asp).add(U.c);
              const c = pick(uvOf(1), b.y, b.x).toVar();
              const pic = c.rgb.toVar();
              if (!lite) {
                // the rim takes the colours apart
                If(bevel.greaterThan(0.01), () => {
                  pic.assign(vec3(pick(uvOf(0.84), b.y, b.x).r, pic.g, pick(uvOf(1.18), b.y, b.x).b));
                });
              }
              // the deeper a copy, the more of the next scene's colour is in its light, and the more air before it
              const lit = mix(U.ink[0], U.ink[1], smoothstep(0.4, 3, b.z)).toVar();
              pic.assign(mix(pic, lit.mul(lum(pic).mul(1.25)), smoothstep(0.4, 3.4, b.z).mul(0.16)));
              const wisp = sin(own.x.mul(9).add(sin(own.y.mul(7).add(U.t.mul(0.4))).mul(1.6)).add(U.t.mul(0.25)).add(j * 2.4)).mul(sin(own.y.mul(11).sub(sin(own.x.mul(5).sub(U.t.mul(0.3))).mul(1.9)))).mul(0.5).add(0.5).toVar();
              pic.assign(mix(pic, airC, smoothstep(0.3, 3.4, b.z).mul(wisp.mul(0.3).add(0.12)).mul(glass)));
              If(bevel.greaterThan(0.01), () => {
                // the bevel: the scene mirrored in it, most of it where the glass is seen along its face; shade at its foot
                const mirror = pick(own.mul(-0.78).div(U.asp).add(U.c), b.y.add(1.5), b.x).rgb;
                const along = pow(bevel, 3).toVar();
                pic.mulAssign(float(1).sub(bevel.mul(smoothstep(0.35, -0.9, up)).mul(0.5)));
                pic.assign(mix(pic, mirror.mul(up.mul(0.35).add(0.85)), along.mul(0.55)));
              });
              // the light on it: a long soft window on the shoulder, and what the glass gathers at the foot
              const shoulder = smoothstep(0.79, 0.86, e).mul(smoothstep(0.94, 0.89, e)).mul(smoothstep(0.62, 0.97, up));
              const foot = smoothstep(0.72, 0.95, e).mul(smoothstep(1.01, 0.95, e)).mul(smoothstep(0.35, 0.98, up.negate()));
              const shine = vec3(1).mul(shoulder.mul(0.55)).add(airC.mul(1.5).add(lit.mul(0.25)).mul(foot.mul(0.9))).mul(glass);
              pic.addAssign(shine.mul(vec3(1).sub(pic)));
              // its body, lit from the heart of the fall
              const body = smoothstep(0.5, 0.98, e).mul(smoothstep(1.02, 0.96, e)).mul(U.heat.mul(0.3)).mul(glass);
              pic.addAssign(lit.mul(body).mul(vec3(1).sub(pic)));
              col.assign(mix(col, pic, w));
              farOf.assign(mix(farOf, c.a, w));
              smear.assign(mix(smear, float(SMEARS[1]), w));
            });

            // the rim itself: a line of light a pixel or two wide, bright above and nearly gone below, and its soft glow
            const facing = pow(up.mul(0.5).add(0.5), 2.2).toVar();
            const hue = mix(mix(U.ink[0], U.ink[1], smoothstep(0, 3, b.z)), U.ink[2], sin(an.add(U.t.mul(0.7)).add(j * 1.7)).mul(0.5).add(0.5));
            const line = smoothstep(d.w, 0, abs(edge)).mul(facing.mul(0.75).add(0.17));
            const glow = exp(abs(e.sub(1)).mul(-12)).mul(facing.mul(0.24).add(0.03));
            const rim = mix(hue, vec3(1), line.mul(0.55)).mul(line.add(glow)).mul(U.kick.mul(0.55).add(0.7)).mul(seen).mul(glass);
            col.addAssign(rim.mul(vec3(1).sub(col)));
          });
        });
      }
      // the light at the heart of the fall and the air it lights: its shafts lie along the way of the fall and come with the copies,
      // and what stands near is dark before them
      If(U.heat.greaterThan(0.002), () => {
        const lr = log(r).toVar();
        const w = atan(p.y, p.x).sub(lr.mul(U.twist)).toVar();
        const q = lr.div(STEP).sub(U.way).toVar();
        const rays = sin(w.mul(5).add(sin(w.mul(3).add(q.mul(0.6))).mul(1.3)).add(U.t.mul(0.15))).mul(0.5)
          .add(sin(w.mul(11).sub(q.mul(1.1)).sub(U.t.mul(0.2))).mul(0.3)).add(sin(w.mul(19).add(q.mul(1.7)).add(U.t.mul(0.11))).mul(0.2));
        const beam = smoothstep(-0.1, 0.9, rays).mul(exp(r.mul(-2.3))).mul(0.55);
        const core = exp(r.mul(-34)).mul(0.9).add(exp(r.mul(-8)).mul(0.55));
        const amount = core.add(beam).mul(U.heat).mul(U.kick.mul(0.35).add(0.75)).mul(smoothstep(0.15, 0.6, farOf));
        col.addAssign(mix(U.ink[1], vec3(1), exp(r.mul(-12)).mul(0.7)).mul(amount).mul(vec3(1).sub(col)));
      });
      // the new scene's light, out of the deepest drop as the world changes
      const burst = exp(r.mul(-5)).mul(U.light);
      col.addAssign(mix(U.ink[1], vec3(1), 0.35).mul(burst).mul(vec3(1).sub(col)));
      // half a step of noise, so the glows do not band
      const grain = fract(float(52.9829189).mul(fract(dot(S.screenCoordinate.xy, vec2(0.06711056, 0.00583715))))).sub(0.5).div(255);
      return vec4(col.add(grain), mix(float(1), smear, U.fast));
    })());

    if (lite) return;
    // along the way of the fall: toward the middle, and round it by as much as the fall turns
    const smearOf = (from, k, last) => S.Fn(() => {
      const c = from.sample(screenUV).level(0).toVar();
      const flat = screenUV.sub(U.c).mul(U.asp).toVar();
      const amount = U.blur.mul(k).mul(c.a).toVar();
      const sum = vec4(0).toVar();
      for (let i = 0; i < 4; i++) {
        const s = amount.mul((i - 1.5) / 4);
        const turn = s.mul(U.twist);
        const q = vec2(flat.x.sub(flat.y.mul(turn)), flat.y.add(flat.x.mul(turn))).mul(s.add(1));
        sum.addAssign(from.sample(q.div(U.asp).add(U.c)).level(0));
      }
      return vec4(sum.rgb.div(4), last ? 1 : c.a);
    })();
    quadOf('smearA', smearOf(texture(fast[0].texture), 1, false));
    quadOf('smearB', smearOf(texture(fast[1].texture), 0.25, true));
  }

  const pass = (renderer, name, to) => {
    renderer.setRenderTarget(to);
    quads[name].render(renderer);
  };

  /** 1 for a copy that shows the held picture (with none held, after a gap, every copy is the live one). */
  const heldOf = (isFresh) => (kept.on && state.Z.fresh && !isFresh ? 1 : 0);

  /** This frame's numbers into the uniforms. */
  function update(picture) {
    const Z = state.Z;
    zoomPose(Z, pose);
    const aspect = picture.width / Math.max(1, picture.height);
    U.asp.value.set(aspect, 1);
    U.size.value.set(picture.width, picture.height);
    U.t.value = state.t;
    U.swirl.value = Z.swirl;
    U.kick.value = Z.kick;
    U.heat.value = Z.heat;
    U.way.value = Z.phase;
    U.dim.value = 0.36 * Z.heat * pose.dim;
    U.light.value = kept.on ? Z.light : 0;
    U.blur.value = blurOf(pose.speed) * STEP;
    U.twist.value = -Z.turn / STEP;
    if (state.colours) for (let i = 0; i < 3; i++) U.ink[i].value.copy(state.colours[i]).convertLinearToSRGB();
    // the fall's middle follows the horizon while nothing has changed, and goes to the picture's own as the new scene comes out
    const sky = clamp(horizonOf(camera, ahead) - LIFT, 0.3, 0.6);
    if (centre === null || !Z.fresh) centre = middle(centre, sky, state.dt);
    U.c.value.set(0.5, centre);
    const s0 = Math.exp(-pose.base.log);
    U.behind.value.set(Math.cos(pose.base.angle) * s0, -Math.sin(pose.base.angle) * s0, heldOf(pose.fresh), 0);
    for (let j = 0; j < count; j++) {
      const l = pose.levels[j];
      const u = L[j];
      const s = 1 / Math.max(l.scale, 1e-4);
      u.a.value.set(Math.cos(l.angle) * s, -Math.sin(l.angle) * s, l.on ? l.reach : 0, 0);
      const depth = (BEHIND + 0.06) * (1 - clamp((l.scale - COMES[0]) / (COMES[1] - COMES[0]))) - 0.06
        - (Z.stage === 'throw' ? 1.2 * (1 - Z.rest) : 0); // (a throw comes out in front of everything)
      u.b.value.set(heldOf(l.fresh), Math.max(0, Math.log2(s) - 0.35), l.away, l.glass);
      const half = 0.5 * l.reach * l.scale * picture.height;
      // (a drop of a few pixels is faint; its line is at most a tenth of it)
      u.d.value.set(half, depth, clamp((half - 1) / 5), Math.min(2 * (picture.height / 1080) + 0.6, half * 0.1 + 0.4));
    }
  }

  return {
    state,
    lite,
    ready: () => warm,
    /** The draws that compile the pass's materials, one a function: each run under a compile's renderer. */
    warmSteps(renderer, picture, depth) {
      build(picture, depth);
      const steps = [() => pass(renderer, 'copy', live), () => pass(renderer, 'keep', old), () => pass(renderer, 'show', picture),
        () => pass(renderer, 'fall', picture)];
      if (!lite) steps.push(() => pass(renderer, 'fall', fast[0]), () => pass(renderer, 'smearA', fast[1]), () => pass(renderer, 'smearB', picture));
      return steps;
    },
    warmed() { warm = true; },
    /** Before the chain draws over the last picture: at the change of world, hold it. */
    before(renderer) {
      kept.before(renderer, state.on && state.switched);
    },
    /** After the chain drew its picture into `picture`: the nest over it. Until the pass is compiled the picture stands. */
    draw(renderer, picture) {
      if (!state.on || !warm) {
        kept.fresh = false;
        centre = null;
        return;
      }
      for (const to of sized) if (to.width !== picture.width || to.height !== picture.height) to.setSize(picture.width, picture.height);
      pass(renderer, 'copy', live);
      kept.fresh = true;
      update(picture);
      U.fast.value = lite || U.blur.value < BLUR.least ? 0 : 1;
      if (U.fast.value === 0) pass(renderer, 'fall', picture);
      else {
        pass(renderer, 'fall', fast[0]);
        pass(renderer, 'smearA', fast[1]);
        pass(renderer, 'smearB', picture);
      }
      renderer.setRenderTarget(null);
    },
    /** For the checks: whether the old picture is held, and the numbers drawn. */
    probe: () => ({
      ready: warm, held: kept.on, fresh: kept.fresh, lite, blur: U.blur.value, scales: pose.levels.map((l) => (l.on ? l.scale : 0)), size: [live.width, live.height],
    }),
    dispose() {
      for (const material of made) material.dispose();
      live.dispose();
      old.dispose();
      for (const t of fast) t.dispose();
    },
  };
}
