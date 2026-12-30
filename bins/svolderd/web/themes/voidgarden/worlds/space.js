/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The space world: depth-parallax stars and a nebula with the land off, reached by climbing further from the sky
// (the journey `climb-further`). The land, the river, the flora and the sky layer are hidden (the world writes the
// sky layer's light itself, so the sun, the palette and the mood still move). The stars are three wrapped fields
// of sprites (worlds/field.js) at different depths, so the near ones stream past the camera and the far ones hardly
// move; the nebula is a dome of noise coloured from the palette pair, whose sample point moves a little with the
// camera, and a pale band of the galaxy across it. The camera floats on a line of its own, seeded. Its extras (a
// rung of the budget's `wfx`): a second nebula layer, nearer, that moves faster against the first, and dust
// that streaks by close to the camera.
//
//   STARS                     the star layers, near to far: `{ box, count, size }` (units, sprites, pixels)
//   ranges()                  `{ total }` the stars drawn
//   CLIMB_FURTHER, climbFurtherMove(pose, k, reverse, t)
//                             the camera's move of the journey `climb-further` (vj/journey.js
//                             `MOVES['climb-further']`): a longer lift, the gaze up, the view widening
//   createSpace()             the module (worlds/index.js); `look()` says the numbers of this seed's sky
//
// The fill (worlds/fill/space.js): the nebula has four moods (the fill's surfaces: veil, ember, glacier, viridian). The
// dome mixes them by four weights (one uniform), so a change of mood is a change of numbers, never of the shader: the
// weights are the schedule's pair (`ctx.fill.surface`) eased over `MOOD_EASE` seconds. A world made ahead reads only the
// visit's first pair (the live kit's run is another world's), and `?vg-debug=fill:off` keeps the veil alone.

import { hashStr, mulberry } from '../rng.js';
import { bump } from './sky.js';
import { createField } from './field.js';
import fill from './fill/space.js';
import { askedWord } from './looks.js';
import { gasTones } from '../tsl/space.js';
import { gasPlay, playedBy } from '../tsl/pattern-things.js';
import { patternShare, plays } from '../tsl/pattern.js';
import { addBody, domeMaterial, removeBody } from '../backdrop.js';

export const STARS = Object.freeze([
  Object.freeze({ box: 56, count: 600, size: 5 }),
  Object.freeze({ box: 130, count: 1400, size: 3.4 }),
  Object.freeze({ box: 330, count: 2800, size: 2.4 }),
]);

export const ranges = () => ({ total: STARS.reduce((s, l) => s + l.count, 0) });

export const CLIMB_FURTHER = Object.freeze({
  lift: 50, pitch: 32, roll: 0.07, fov: 12,
});

export function climbFurtherMove(pose, k, reverse) {
  const b = bump(k);
  pose.y += CLIMB_FURTHER.lift * b;
  pose.lookY += (CLIMB_FURTHER.lift + CLIMB_FURTHER.pitch) * b;
  const lean = k < 0.5 ? bump(2 * k) : -bump(2 * k - 1);
  pose.roll += (reverse ? -1 : 1) * CLIMB_FURTHER.roll * lean;
  pose.fov += CLIMB_FURTHER.fov * b;
}

/** The seconds a change of mood takes (the time constant of the weights' ease). */
export const MOOD_EASE = 1.2;
/** A weight this close to its target lands on it, so a left mood's branch stops running. */
export const MOOD_EPS = 0.002;

/** The dome, the sky layer's own (sky.js). */
const DOME = Object.freeze({ radius: 300, width: 40, height: 20 });

export const createSpace = () => {
  let bodies = [];
  let fields = [];
  let extras = [];
  let read = false;
  let look = null;
  let domes = [];
  let nebulaOf = null;
  // the colours of each mood on this visit (tsl/space.js `gasTones`)
  let gas = null;
  // the domes, the stars and the dust of the twin made ahead, for the build that follows
  let kept = null;
  // the moods' weights: the uniform the dome reads, the weights now and wanted, the visit's first pair, whether the first update has run
  let weights = null;
  const have = [1, 0, 0, 0];
  const want = [1, 0, 0, 0];
  const first = { a: 0, b: 0, snap: true, off: false };
  /** Ease the weights to the schedule's pair (the live fill's run), or hold the visit's first pair. */
  const easeMoods = (ctx, f) => {
    if (!weights) return;
    let a = first.a;
    let b = first.b;
    let m = 0;
    if (!first.off && ctx.live !== true && ctx.fill?.live) {
      a = ctx.fill.surface.a;
      b = ctx.fill.surface.b;
      m = ctx.fill.surface.mix;
    }
    want[0] = 0; want[1] = 0; want[2] = 0; want[3] = 0;
    want[a] += 1 - m;
    want[b] += m;
    const k = first.snap ? 1 : 1 - Math.exp(-(f.dt || 0) / MOOD_EASE);
    first.snap = false;
    for (let i = 0; i < 4; i++) {
      const d = want[i] - have[i];
      // the exponential ease ends: within a small epsilon of its target a weight lands on it
      have[i] = Math.abs(d) < MOOD_EPS ? want[i] : have[i] + d * k;
    }
    const sum = have[0] + have[1] + have[2] + have[3];
    for (let i = 0; i < 4; i++) have[i] /= sum;
    weights.value.set(have[0], have[1], have[2], have[3]);
  };
  /** The second nebula layer and the dust (once, at the world's first frame, with `wfx` on). */
  const makeExtras = (ctx, c) => {
    const { S, u } = ctx;
    const second = nebulaOf({ scale: 2.9, par: 0.0022, octaves: 3, strength: 0.25, shift: 2, additive: true });
    second.position.set(c.x, c.y, c.z);
    domes.push(second);
    const dust = createField(ctx, {
      count: 480, box: [24, 24, 24], salt: 9, mode: 'px', size: [1, 2.4],
      colour: (h) => S.mix(S.vec3(0.8, 0.85, 1), S.mix(u.colA, u.colB, h), 0.4), alpha: 0.7, twinkle: 0, near: [1.2, 4], additive: true,
    });
    dust.seed(look.glow * 7);
    extras = [second, dust.object];
    for (const e of extras) addBody(ctx, e);
  };
  /** Let go of a twin's extras (a visit without the effects). */
  const dropExtras = (ctx) => {
    for (const e of extras) removeBody(ctx, e);
    extras = [];
    domes.length = 1;
  };
  return Object.freeze({
    name: 'space',
    off: Object.freeze(['sky', 'land', 'river', 'flora']),
    journey: Object.freeze({ from: 'sky', kind: 'climb-further' }),
    fill,
    // a slow wander of its own, seeded by the terrain it is handed (the phases come from the river's places)
    flight: (terrain) => {
      const a = terrain.riverX(-137.3) * 0.31 + 1.7;
      const b = terrain.riverX(-911.7) * 0.27 + 4.1;
      return {
        flightX: (z) => 9 * Math.sin(z * 0.0037 + a) + 4 * Math.sin(z * 0.0121 + b),
        flightY: (z) => 24 + 5 * Math.sin(z * 0.0061 + b) + 2 * Math.sin(z * 0.017 + a),
      };
    },

    /** The numbers of the seed's sky (for the checks and the readout). */
    look: () => look,

    /** The nebula moods' weights now (veil, ember, glacier, viridian; for the checks and the readout). */
    mood: () => have,

    build(ctx, seed) {
      const { T, S, lib } = ctx;
      const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
      const { env } = ctx.shading;
      const rng = mulberry(hashStr(`space:${seed}`));
      const axis = [rng() - 0.5, rng() * 0.7 - 0.2, rng() - 0.5];
      const norm = Math.hypot(...axis);
      look = {
        scale: 1.5 + rng() * 1.2, hue: rng(), glow: 0.7 + rng() * 0.5,
        axis: axis.map((v) => v / norm), off: [rng() * 40, rng() * 40, rng() * 40],
      };
      const {
        Fn, float, vec3, vec4, normalize, dot, exp, uniform, positionLocal,
        cameraPosition,
      } = S;
      const uAxis = uniform(new T.Vector3(...look.axis));
      const sst = (a, b, x) => ctx.shading.sst(a, b, x);
      // the moods: the visit's first pair, the weights' uniform
      first.off = askedWord(globalThis.location?.search, 'fill:', ['off']) !== null;
      const start = first.off || !ctx.fill?.initialPair ? first : ctx.fill.initialPair('space', seed);
      first.a = first.off ? 0 : start.a;
      first.b = first.off ? 0 : start.b;
      first.snap = true;
      have.fill(0);
      read = false;
      if (kept) {
        ({
          bodies, fields, extras, domes, weights, nebulaOf, gas,
        } = kept);
        kept = null;
        for (const b of [...bodies, ...extras]) addBody(ctx, b);
        return;
      }
      gas = gasTones(ctx, seed);
      weights = uniform(new T.Vector4());
      const wU = weights;
      const surfaceFns = Object.values(fill.surfaces);
      const wAt = ['x', 'y', 'z', 'w'];
      const fbm = (p, octaves) => {
        let sum = float(0);
        let q = p;
        let a = 0.5;
        let total = 0;
        for (let i = 0; i < octaves; i++) {
          sum = sum.add(lib.vn(q).mul(a));
          total += a;
          q = q.mul(2.03).add(vec3(17.3, 9.1, 4.7));
          a *= 0.5;
        }
        return sum.div(total);
      };
      /** A nebula dome: `layer` the sample's scale, `par` how far the camera moves the sample, `octaves`, `strength`. */
      const nebula = ({ scale, par, octaves, strength, shift, additive }) => {
        // the shader is built at the compile, which may come after the world is let go: it reads the run's own look and colours
        const [own, tones] = [look, gas];
        const material = domeMaterial(T, S);
        if (additive) {
          material.transparent = true;
          material.blending = T.AdditiveBlending;
        }
        material.colorNode = Fn(() => {
          const d = normalize(positionLocal).toVar();
          const drift = vec3(0, 0, u.time.mul(0.004));
          const q = d.mul(scale * own.scale).add(vec3(...own.off).mul(shift)).add(cameraPosition.mul(par)).add(drift);
          const n = fbm(q, octaves).toVar();
          const patch = sst(0.3, 0.7, lib.vn(d.mul(1.3).add(vec3(own.off[1], own.off[2], own.off[0]).mul(shift)))).toVar();
          const dens = sst(0.46, 0.9, n).mul(patch.mul(0.7).add(0.3)).toVar();
          // the field that parts the gas's colours drifts on its own, so they pass through each other
          const flow = vec3(u.time.mul(0.011), u.time.mul(-0.007), u.time.mul(0.009));
          const torn = vec3(n, patch.negate(), n.negate()).mul(0.8);
          const hue = sst(0.12, 0.88, lib.vn(d.mul(1.9).add(vec3(own.off[2], own.off[0], 3).mul(shift)).add(flow).add(torn))).toVar();
          const band = exp(dot(d, uAxis).pow2().negate().div(0.02)).toVar();
          const bandN = lib.vn(d.mul(5).add(vec3(...own.off).mul(shift))).toVar();
          const music = u.loud.mul(0.4).add(u.bass.mul(0.6)).add(1);
          // the moods the weights ask for (each is evaluated only where its weight is above zero)
          const uvw = {
            d, n, dens, patch, hue, band, bandN, hueBias: own.hue * 0.2 - 0.1, tones,
          };
          const mood = vec3(0).toVar();
          surfaceFns.forEach((surface, m) => {
            const wm = wU[wAt[m]];
            S.If(wm.greaterThan(0.001), () => { mood.addAssign(surface(ctx, uvw).mul(wm)); });
          });
          let col = mood.mul(own.glow * strength).mul(music);
          if (!additive) col = col.add(env.zenC.mul(0.16)).add(vec3(0.004, 0.005, 0.011));
          // (the first dome's gas plays the song's own loop, the nearer one thins out before it)
          if (plays('space')) col = additive ? col.mul(float(1).sub(patternShare(ctx).on.mul(0.7))) : gasPlay(ctx)(col, d, uvw);
          return vec4(lib.frost(col, u.frost).mul(u.fade), 1);
        })();
        const geometry = new T.SphereGeometry(DOME.radius, DOME.width, DOME.height);
        const mesh = new T.Mesh(geometry, material);
        mesh.renderOrder = additive ? 11 : 10;
        return mesh;
      };
      const starColour = (h) => S.mix(S.vec3(0.9, 0.93, 1), S.mix(u.colA, u.colB, h), 0.5).mul(1.6);
      domes = [nebula({ scale: 1.6, par: 0.0007, octaves: 4, strength: 0.42, shift: 1, additive: false })];
      fields = STARS.map((layer, i) => createField(ctx, {
        count: layer.count, box: [layer.box, layer.box, layer.box], salt: i, mode: 'px', size: [layer.size * 0.55, layer.size],
        colour: starColour, alpha: 1.6 + 0.5 * (STARS.length - 1 - i), twinkle: 0.6, near: null, additive: true, play: playedBy(ctx, 'space'),
      }));
      for (const [i, f] of fields.entries()) f.seed(look.hue * 10 + i);
      bodies = [...domes, ...fields.map((f) => f.object)];
      for (const b of bodies) addBody(ctx, b);
      extras = [];
      nebulaOf = nebula;
    },

    /** The world made ahead on `stage` is about to be built for real: what it compiled leaves the stage for that build. */
    handOver(stage) {
      if (!bodies.length) return;
      kept = {
        bodies, fields, extras, domes, weights, nebulaOf, gas,
      };
      for (const b of [...bodies, ...extras]) stage.scene.remove(b);
      bodies = [];
      extras = [];
      gas = null;
    },

    update(ctx, f) {
      ctx.shading.sync(f);
      const c = f.cam;
      for (let i = 0; i < domes.length; i++) domes[i].position.set(c.x, c.y, c.z);
      easeMoods(ctx, f);
      if (read) return;
      read = true;
      if (!f.wfx) dropExtras(ctx);
      else if (!extras.length) makeExtras(ctx, c);
    },

    dispose(ctx) {
      for (const b of [...bodies, ...extras]) removeBody(ctx, b);
      bodies = [];
      fields = [];
      extras = [];
      domes = [];
      weights = null;
      for (const name in gas) gas[name].drop();
      gas = null;
    },
  });
};
