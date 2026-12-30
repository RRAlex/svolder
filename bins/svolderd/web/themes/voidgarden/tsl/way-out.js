/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The flight out of the tunnel, from the moment the worlds change places: the picture the chain drew last is held, and its wall goes on
// rushing past round an opening in which the new world stands, live. A wall that runs away from the eye to a point is the same all the way:
// what is seen at the distance `x` from that point is `1 / x` deep, so flying on by `s` shows at `x` what was held at `1 / (1 / x + s)`. The
// wall's end breaks: it is made of plates, those at the edge go first. A plate that is due comes loose (it tilts, and shows its thickness), draws
// together and is gone, and the light from outside comes through the cracks behind it.
// It is laid over the finished picture (tsl/post.js), so the new world is drawn once and read not at all.
//
//   WALL                 the numbers
//   flownOf(from, now)   how deep the flight has gone when the opening has grown from `from` to `now` (the rest of the growth is the wall breaking)
//   reachOf(at, aspect)  how far the picture's farthest corner is from the opening's middle `at` (a place on the screen, 0 to 1, y down), in the
//                        measure of the opening: screen heights, the width taken narrower by `WALL.wide` as the tube is wider than high
//   createWayOut(T, S)   the pass: `{ state, ready, warmSteps(renderer, picture), before(renderer, picture), draw(renderer, picture), dispose() }`.
//                        `state` is written by layers/journey-cover.js: `on`, `changed` (the new world is on show), `from` `{ x, y, r }` the
//                        opening as the tunnel's end last had it, `at` `{ x, y, r }` as it is now, `beat` (1 on a beat, dying away), `speed` (the
//                        depth flown in the time the picture smears over), `manner` how the wall goes (vj/way-out.js `MANNERS`), `over` how many
//                        plates the last throw has carried the edge further, `stay` (how much of what was held in the opening still shows), `time`,
//                        `seed`, and four colours of the screen: `oldA`, `oldB`, `newA`, `newB`

import { MANNERS } from '../vj/way-out.js';
import { layOver } from './quads.js';
import { wholeMod } from './lib.js';

export const WALL = Object.freeze({
  wide: 34 / 22, // the tube's width over its height
  flown: 0.72, // the share of the opening's growth that is flight; the rest the wall loses
  gone: 1.36, // plates past the wall's end where none stands any more (and the star's depth)
  clear: 1.8, // and units of depth past that where the edge's light has faded too: nothing is drawn
  taps: 5,
});

/** What the pass is to draw, before anything is written in it. */
export const stateOf = (on) => ({
  on, changed: false, from: { x: 0.5, y: 0.5, r: 0.2 }, at: { x: 0.5, y: 0.5, r: 0.2 }, beat: 0, speed: 0, stay: 0, time: 0, seed: 0,
  manner: MANNERS.plates, over: 0, oldA: null, oldB: null, newA: null, newB: null,
});

export const flownOf = (from, now) => WALL.flown * (1 / from - 1 / now);

export function reachOf(at, aspect) {
  const x = (Math.max(at.x, 1 - at.x) * aspect) / WALL.wide;
  return Math.hypot(x, Math.max(at.y, 1 - at.y));
}

const TAU = Math.PI * 2;

export function createWayOut(T, S) {
  const {
    vec2, vec3, vec4, float, mix, smoothstep, exp, abs, floor, fract, length, max, min, sin, cos, atan, dot, clamp, select, step, screenUV, screenCoordinate, Discard, If, Fn,
  } = S;
  const vector = (n) => S.uniform(n === 2 ? new T.Vector2() : new T.Vector3());
  const U = {
    c0: vector(2), c: vector(2), size: vector(2), flown: S.uniform(0), speed: S.uniform(0), beat: S.uniform(0), stay: S.uniform(0), time: S.uniform(0), seed: S.uniform(0),
    aspect: S.uniform(1.6), plates: S.uniform(new T.Vector4(20, 1.7, 1.5, 1.1)), form: S.uniform(new T.Vector4(0.05, 0, 0, 0)), oldA: vector(3), oldB: vector(3), newA: vector(3), newB: vector(3),
  };
  const state = stateOf(false);
  const old = new T.RenderTarget(1, 1, { depthBuffer: false });
  let keep = null;
  let wall = null;
  let held = false;

  /** Two numbers of a plate, 0 to 1, from its place on the tube. */
  const two = (a, b) => {
    const q = fract(vec2(a, b).add(U.seed).mul(vec2(5.3983, 5.4427))).toVar();
    q.addAssign(dot(q.yx, q.add(vec2(21.5351, 14.3137))));
    return fract(q.x.mul(q.y).mul(vec2(95.4337, 97.597)));
  };

  const build = (picture) => {
    if (wall) return;
    const copy = new T.NodeMaterial();
    copy.name = 'vg-way-out-keep';
    copy.fragmentNode = S.texture(picture.texture, screenUV).level(0);
    keep = new T.QuadMesh(copy);
    const oldTex = S.texture(old.texture);
    const material = new T.NodeMaterial();
    material.name = 'vg-way-out';
    material.transparent = true;
    material.depthTest = false;
    material.depthWrite = false;
    // premultiplied: the fragment's light is added, the picture under it is dimmed by its alpha
    layOver(T, material);
    material.fragmentNode = Fn(() => {
      const { x: r0, y: r } = U.size;
      const { x: round, y: deep, z: torn, w: looseFor } = U.plates;
      const { x: tilt, y: arms, z: wave, w: over } = U.form;
      const p = screenUV.sub(U.c).mul(vec2(U.aspect, 1)).toVar();
      const e = vec2(p.x.div(WALL.wide), p.y).toVar();
      const x = max(length(e), 0.004).toVar();
      const turn = atan(e.y, e.x).div(TAU).toVar();
      // how deep the wall is here, and how deep it still goes
      const depth = float(1).div(x).add(U.flown).toVar();
      const end = float(1).div(r).add(U.flown).toVar();
      const before = end.sub(depth).toVar(); // units of depth before the end; below 0 outside
      const gone = float(WALL.gone).add(wave).div(deep).negate().toVar(); // where no plate stands any more
      Discard(before.lessThan(gone.sub(WALL.clear)).and(U.stay.lessThan(0.001))); // (the edge's light does not reach here)

      // the plates near the end: the nearest middle, and how far the border to the next one is
      const there = step(0, before).toVar();
      const crack = float(0).toVar();
      const side = float(0).toVar(); // its broken edge, seen from within
      const face = float(1).toVar(); // how it lies to the light
      const slip = vec2(0).toVar();
      // (further in than a plate reaches all of them are gone)
      If(before.lessThan(torn.add(looseFor).add(wave).add(over).add(1.4).div(deep)).and(before.greaterThan(gone)), () => {
        const g = vec2(turn.mul(round), depth.mul(deep)).toVar();
        const i = floor(g).toVar();
        const f = fract(g).toVar();
        const f1 = float(8).toVar();
        const f2 = float(8).toVar();
        const mine = vec2(0).toVar();
        // (the plates across the farther side of this one's column are hardly ever among the two nearest)
        for (const dx of [float(0), select(f.x.lessThan(0.5), float(-1), float(1)).toVar()]) {
          const cx = wholeMod(S, i.x.add(dx), round).toVar();
          for (let dy = -1; dy <= 1; dy++) {
            const cy = i.y.add(dy);
            const n = two(cx, cy).toVar();
            const way = vec2(dx, dy).add(n.mul(0.8).add(0.1)).sub(f).toVar();
            const d = dot(way, way).toVar();
            mine.assign(select(d.lessThan(f1), vec2(cy.add(n.y), n.x), mine));
            f2.assign(min(f2, max(f1, d)));
            f1.assign(min(f1, d));
          }
        }
        const border = f2.sqrt().sub(f1.sqrt()).toVar();
        // (a star's arms wind round the tube)
        const star = sin(turn.mul(TAU).mul(arms).add(depth.mul(1.4))).mul(wave).toVar();
        const left = end.mul(deep).sub(mine.x).sub(mine.y.mul(torn)).sub(over).add(star).toVar(); // plates before the end this one is; gone below 0
        const loose = float(1).sub(clamp(left.div(looseFor), 0, 1)).toVar();
        const gap = loose.mul(loose).mul(0.95).toVar(); // how much of it has drawn in from its border
        there.assign(smoothstep(gap.sub(0.03), gap.add(0.01), border).mul(step(0.001, left)));
        there.assign(select(loose.lessThan(0.02), float(1), there));
        const inner = border.sub(gap).toVar();
        side.assign(smoothstep(0.02, 0.05, inner).mul(smoothstep(0.17, 0.1, inner)).mul(loose));
        crack.assign(smoothstep(0.13, 0.02, inner).add(smoothstep(0.5, 0.05, inner).mul(0.28)).mul(exp(max(left, 0).mul(-0.95))).mul(there));
        const lie = vec2(mine.y, fract(mine.y.mul(7.3).add(mine.x.mul(0.37)))).sub(0.5).toVar();
        slip.assign(lie.mul(loose.mul(2).mul(tilt)));
        face.assign(lie.x.add(lie.y).mul(loose).mul(0.8).add(1));
      });

      const light = vec3(0).toVar();
      const cover = float(0).toVar();
      const day = mix(U.newA, vec3(1), 0.3).toVar();
      // shafts of the light from outside, round the tube
      const shaft = sin(turn.mul(TAU * 7).add(sin(turn.mul(TAU * 3).add(U.time.mul(0.9))).mul(2.2)).add(U.time.mul(0.6))).mul(0.5).add(0.5);
      const shafts = shaft.mul(shaft).mul(0.8).add(0.35).toVar();
      If(there.greaterThan(0.001), () => {
        // the wall as it was held, flown past: smeared along the way it goes, red first and blue last
        const sum = vec3(0).toVar();
        const all = vec3(0).toVar();
        const jit = fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189).fract().sub(0.5);
        for (let k = 0; k < WALL.taps; k++) {
          const q = (k + 0.5) / WALL.taps;
          const at = depth.add(jit.mul(0.7 / WALL.taps).add(q - 0.5).mul(U.speed.add(0.05)));
          const uv = U.c0.add(p.div(x).div(max(at, 0.4)).add(slip).div(vec2(U.aspect, 1)));
          const w = vec3(1.35 - q * 0.7, 1, 0.65 + q * 0.7);
          sum.addAssign(oldTex.sample(clamp(uv, 0.002, 0.998)).level(0).rgb.mul(w));
          all.addAssign(w);
        }
        const seen = sum.div(all).toVar();
        const near = exp(max(before, 0).mul(-1.1)).toVar();
        const lit = near.mul(shafts).mul(U.beat.mul(0.9).add(0.45)).toVar();
        // what stands in the light takes its colour; the wall far from the opening keeps its own
        const shade = float(1).sub(near.mul(0.5)).mul(face).mul(float(1).sub(side.mul(0.7)));
        const wallNow = seen.mul(shade).add(mix(U.oldB, day, near).mul(lit).mul(seen.mul(0.8).add(0.14)).mul(face).mul(float(1).sub(side.mul(0.5))));
        const glow = mix(U.oldA, day, smoothstep(0.1, 0.8, crack)).mul(crack).mul(U.beat.mul(0.6).add(0.75));
        const one = min(wallNow, vec3(1)).toVar();
        light.assign(float(1).sub(float(1).sub(one).mul(float(1).sub(clamp(glow, 0, 1)))).mul(there));
        cover.assign(there);
      });
      If(there.lessThan(0.999), () => {
        // outside: what the tunnel's end showed there gives way to the world itself, and the edge shines into it
        const out = float(1).sub(there).toVar();
        const uv = U.c0.add(p.div(x).div(depth).div(vec2(U.aspect, 1)));
        const was = oldTex.sample(clamp(uv, 0.002, 0.998)).level(0).rgb;
        const stay = U.stay.mul(out);
        const shine = exp(max(before.negate(), 0).mul(-2.4)).mul(U.beat.mul(0.5).add(0.12)).mul(shafts).mul(out);
        light.addAssign(was.mul(stay).add(day.mul(shine)));
        cover.addAssign(stay);
      });
      return vec4(light, clamp(cover, 0, 1));
    })();
    wall = new T.QuadMesh(material);
  };
  const draw = (renderer, quad, to) => {
    const { autoClear } = renderer;
    renderer.autoClear = false;
    renderer.setRenderTarget(to);
    quad.render(renderer);
    renderer.autoClear = autoClear;
  };
  const paint = (to, c) => { if (c) to.value.set(c.r, c.g, c.b); };

  return {
    state,
    uniforms: U,
    /** Set by the chain once `warmSteps` have compiled. */
    ready: false,
    get held() { return held; },
    /** The draws of the two materials, as `before` and `draw` make them, one a function: each run under a compile's renderer compiles one. */
    warmSteps(renderer, picture) {
      build(picture);
      return [[keep, old], [wall, picture]].map(([quad, to]) => () => draw(renderer, quad, to));
    },
    /** Before the chain draws over the last picture (`picture` still has it): hold it, once, when the worlds have changed places. */
    before(renderer, picture) {
      if (!state.on || !state.changed) {
        held = false;
        return;
      }
      if (held) return;
      if (old.width !== picture.width || old.height !== picture.height) old.setSize(picture.width, picture.height);
      draw(renderer, keep, old);
      renderer.setRenderTarget(null);
      held = true;
    },
    /** After the chain drew its picture into `picture`: the held wall over it, as long as any of it is in sight. */
    draw(renderer, picture) {
      const { from, at } = state;
      const aspect = picture.width / Math.max(1, picture.height);
      if (!state.on || !held || at.r > reachOf(at, aspect) * 2.5) return;
      U.c0.value.set(from.x, from.y);
      U.c.value.set(at.x, at.y);
      U.size.value.set(from.r, at.r);
      U.flown.value = flownOf(from.r, at.r);
      U.speed.value = state.speed;
      U.beat.value = state.beat;
      U.stay.value = state.stay;
      U.time.value = state.time;
      U.seed.value = state.seed;
      U.aspect.value = aspect;
      const { manner } = state;
      U.plates.value.set(manner.round, manner.deep, manner.torn, manner.loose);
      U.form.value.set(manner.tilt, manner.arms, manner.wave, state.over);
      paint(U.oldA, state.oldA);
      paint(U.oldB, state.oldB);
      paint(U.newA, state.newA);
      paint(U.newB, state.newB);
      draw(renderer, wall, picture);
      renderer.setRenderTarget(null);
    },
    dispose() {
      keep?.material.dispose();
      wall?.material.dispose();
      old.dispose();
    },
  };
}
