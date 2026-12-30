/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The fire at the record's needle. It burns on the ridge that sings the loudest just now, as high as that voice is loud; a kick throws it up and it falls back
// under its own weight. What the voices sang rides away with the disc: first as lower flames, then as coals in the ridges themselves, that cool on the way to
// the flight and past it. Down in the canyon it burns on the floor of the groove, before the diamond. It takes the warmest hue the scene has just now: deep at
// its edges, pure in its body, pale in its heart.
//
//   FIRE                 the numbers
//   createFire()         the pure part: `step(dt, { P, song, cut, turn, headA, at, floorAt, canyon, level })` a frame of it; `power` how much of it is there, `foot` where it
//                        stands, `flames` rows of `[x, y, z, height, half width, heat, its number]`, the farthest first, `coals` rows of `[distance from the disc's middle, heat]` from the needle on, a
//                        step apart, `first` how far the needle is past the first of them, 0 to 1
//   warmOf(colours)      the warmest of `colours` (each `[r, g, b]`) with its grey taken out: the hue it leans to, as deep as light has it
//   fireOf(kit)          what draws it: `{ objects, on(at), write(fire) }`, `on({ r, cool, p, up, grain })` the light it and its coals put on the record there, a colour

import { hash2 } from './noise.js';
import { HEAD_R } from './grooves-bodies.js';
import { GAP, LABEL_R, RC } from './grooves-forms.js';
import { createVoice } from './grooves-play.js';
import { clamp, mod, smooth as ease } from '../num.js';
import { draws } from './loose.js';

export const FIRE = Object.freeze({
  /** On how many ridges each side of the needle's it may stand, and over how many steps it runs across to another. */
  side: 2, runs: 3,
  /** A step along the groove, units; how many are kept, how many of them still burn, and over how many the flames sink. */
  step: 1.9, coals: 34, flames: 11, sinks: 4.2,
  /** How high the loudest voice burns, units, how wide, and how deep its foot goes into the ground. */
  high: 50, wide: 6.6, sunk: 5,
  /** Its weight: how fast it answers a kick, how soon that is damped, and how far one throws it. */
  swing: 15, damp: 0.32, push: 0.5,
  sparks: 44,
});
const { abs, exp, floor, max, min } = Math;
/** What counts as warm: the hue of an ember, a turn's share; and over how many seconds the fire takes another colour. */
const EMBER = 0.05;
const TURNS_TO = 0.5;

export function warmOf(colours) {
  let best = null;
  let most = -Infinity;
  for (const c of colours) {
    const top = max(...c, 1e-3);
    const low = min(...c);
    const span = top - low;
    const [r, g, b] = c;
    const hue = span < 1e-4 ? 0.5 : mod(top === r ? (g - b) / span : top === g ? 2 + (b - r) / span : 4 + (r - g) / span, 6) / 6;
    const off = abs(mod(hue - EMBER + 0.5, 1) - 0.5);
    // (a pale colour leans to its hue less than a full one)
    const warm = 1 - 2 * off + 0.25 * min((span / top) * 2.5, 1);
    if (warm <= most) continue;
    most = warm;
    best = c.map((v) => 0.05 + (0.95 * (v - low)) / max(span, 0.02));
  }
  return best;
}
const STEP = FIRE.step / RC;
/** Half a flame's card, in half-widths of the flame: as far as its folds lean. */
const SIDE = 1.35;
const NEEDLE = floor((RC + HEAD_R - LABEL_R) / GAP);
export const ridgeAt = (q) => LABEL_R + (NEEDLE + q + 0.5) * GAP;

export function createFire() {
  const voice = createVoice({ middle: NEEDLE, side: FIRE.side, slow: 0.07 });
  const sung = new Map(); // by the step of the disc: how far from the middle it burnt there, and how hot
  const throws = { x: 1, v: 0 };
  let r = ridgeAt(0);
  const self = {
    power: 0, first: 0, foot: [0, 0, 0],
    flames: Array.from({ length: FIRE.flames }, () => [0, -99, 0, 0, 1, 0, 0]),
    coals: Array.from({ length: FIRE.coals }, () => [RC, 0]),
  };
  /** Where it burns as the disc has gone on a step, and how hot: on the ridge that sings, in the canyon on the floor of the groove. */
  function listen(cut, turn, canyon, on, pos) {
    voice.step(cut, turn, pos);
    const to = canyon ? RC : ridgeAt(voice.q);
    r += (to - r) * (abs(to - r) > 60 ? 1 : 1 - exp(-2.2 / FIRE.runs));
    if (abs(to - r) < 0.05) r = to;
    return [r, clamp(voice.loud * 1.25 + 0.06) * on];
  }
  self.step = (dt, { P, song, cut, turn, headA, at, floorAt, canyon = false, level = 1 }) => {
    const on = song.level * (1 - 0.7 * song.breath);
    const key = floor(turn / STEP);
    if (!song.held && !sung.has(key)) {
      const now = listen(cut, turn, canyon, on * ease(level), song.pos);
      // (a disc that jumped on has the same all the way)
      for (let k = key; k > key - 4 && !sung.has(k); k--) sung.set(k, now);
      for (const k of sung.keys()) if (k < key - FIRE.coals - 4 || k > key) sung.delete(k);
    }
    const kick = song.kicks[0];
    const push = kick && kick.age >= 0 ? kick.amp * exp(-kick.age * 7) : 0;
    for (let left = min(dt, 0.1); left > 1e-6; left -= 1 / 120) {
      const h = min(left, 1 / 120);
      throws.v += ((1 + FIRE.push * push - throws.x) * FIRE.swing ** 2 - throws.v * 2 * FIRE.damp * FIRE.swing) * h;
      throws.x += throws.v * h;
    }
    self.power = ease(level) * on * (sung.get(key)?.[1] ?? 0);
    self.first = turn / STEP - key;
    for (let k = 0; k < FIRE.coals; k++) {
      const c = sung.get(key - k);
      self.coals[k][0] = c?.[0] ?? self.coals[max(k - 1, 0)][0];
      // it cools: fast at first, then slowly, and the last of it goes out
      const gone = (k + self.first) / FIRE.coals;
      self.coals[k][1] = c ? c[1] * (0.35 + 0.65 * exp(-gone * 5)) * clamp((1 - gone) * 3) * on : 0;
    }
    for (let j = 0; j < FIRE.flames; j++) {
      const k = FIRE.flames - 1 - j;
      const c = sung.get(key - k);
      const f = self.flames[self.flames.length - 1 - j];
      const steps = k + self.first;
      const [cr, hot] = c ?? [RC, 0];
      const [x, z] = at(cr, headA - 0.006 - steps * STEP);
      // the needle lights it: it stands up within a step, and sinks as what fed it is burnt
      const lives = clamp((steps + 0.35) / 0.9) * exp(-max(steps - 0.8, 0) / FIRE.sinks) * clamp((FIRE.flames - steps) / 2.5);
      const own = hash2(mod(key - k, 4096), 77 + P.off);
      const tall = FIRE.high * hot * lives * (0.8 + 0.4 * own) * (1 + (throws.x - 1) * lives) * ease(level);
      f[0] = x; f[1] = floorAt(cr, hot); f[2] = z; f[3] = max(tall, 0);
      f[4] = FIRE.wide * (0.5 + 0.7 * hot) * (0.55 + 0.45 * lives) * (0.85 + 0.3 * own);
      f[5] = tall > 0.6 ? clamp(hot * 1.2) * clamp(lives * 2.5) : 0;
      f[6] = mod(key - k, 512);
    }
    const head = self.coals[0][0];
    [self.foot[0], self.foot[2]] = at(head, headA);
    self.foot[1] = floorAt(head, self.coals[0][1]);
  };
  return self;
}

export function fireOf(kit) {
  const { S, T, U, sh, u } = kit;
  const { Fn, If, float, vec2, vec3, vec4, mix, max: maxN, min: minN, exp: expN, abs: absN, dot, floor: floorN, length, normalize, sin, uniform, varying } = S;
  const { sst } = sh;
  const vectors = (n) => S.uniformArray(Array.from({ length: n }, () => new T.Vector4()), 'vec4');
  const place = vectors(FIRE.flames);
  const own = vectors(FIRE.flames);
  const coals = vectors(FIRE.coals + 1);
  const foot = uniform(new T.Vector4(0, 0, 0, 0)); // where it stands, and its power
  const first = uniform(0);
  const tint = uniform(new T.Vector3());
  const shades = () => [mix(tint.mul(tint).mul(tint), u.colB, 0.12).mul(0.5), tint.mul(0.8), mix(tint, u.colA, 0.45).mul(1.1)];
  const [edge, body, heart] = shades().map((c, k) => varying(c, `fireTone${k}`));
  const ramp = (hot) => mix(mix(edge, body, sst(0, 0.4, hot)), heart, sst(0.36, 0.86, hot));

  // the flames: upright, turned to the camera, each eaten away by what rises through it
  const g = new T.PlaneGeometry(2, 1);
  g.translate(0, 0.5, 0);
  const m = kit.material('fire', { transparent: true });
  const i = S.instanceIndex;
  const a = place.element(i);
  const b = own.element(i);
  const q = S.positionGeometry;
  const right = normalize(vec3(U.camR.x, 0, U.camR.z));
  // (it goes down into the ground a little: the ground itself cuts its foot)
  const sunk = minN(float(FIRE.sunk).div(maxN(a.w, 0.1)), 0.8);
  const high = q.y.mul(sunk.add(1.2)).sub(sunk);
  const at0 = a.xyz.add(right.mul(q.x.mul(b.x).mul(SIDE))).add(vec3(0, high.mul(a.w), 0));
  const at = varying(at0, 'fireAt');
  const vq = varying(vec4(q.x.mul(SIDE), high, b.x, a.w), 'fireQ');
  const vo = varying(vec2(b.y, b.z), 'fireO');
  m.positionNode = at0;
  m.colorNode = Fn(() => {
    const V = at.sub(S.cameraPosition).toVar();
    const dist = length(V).toVar();
    const y = maxN(vq.y, 0).toVar();
    const seed = vo.y.mul(0.617).toVar();
    const rise = U.t.mul(1.7);
    // the gas goes up: broad folds that push it aside, and licks that tear off where it thins out
    const wide = vq.x.mul(vq.z);
    const p = vec2(wide.mul(0.16).add(seed.mul(13)), y.mul(vq.w).mul(0.07).sub(rise.mul(0.6)).add(seed.mul(3.7))).toVar();
    const broad = kit.fbm(p, 2).x.sub(0.5).mul(2.2).toVar();
    const x = vq.x.add(broad.mul(y).mul(0.95)).add(sin(U.t.mul(4.1).add(seed.mul(40)).sub(y.mul(5))).mul(0.16).mul(y)).toVar();
    // broad where it stands, then drawn in
    const half = mix(float(1.02), float(0.27), sst(0.02, 1.05, y)).toVar();
    const full = float(1).sub(absN(x).div(half)).toVar();
    // (the licks reach out so far at most: outside of that there is nothing to work out)
    const reach = y.mul(1.1).add(0.22).toVar();
    const bare = full.mul(1.05).sub(y.mul(y.mul(0.5).add(0.45))).toVar();
    const lick = float(0).toVar();
    If(bare.add(reach).greaterThan(0), () => { lick.assign(kit.fbm(vec2(wide.mul(0.34).add(broad.mul(0.7)).add(seed.mul(29)), y.mul(vq.w).mul(0.105).sub(rise)), 3).x.sub(0.5).mul(2.6)); });
    const left = bare.add(lick.mul(reach)).toVar();
    const there = sst(0, 0.42, left).mul(sst(1.2, 0.95, y)).mul(sst(-0.05, 0.11, vq.y.mul(maxN(vq.w, 6).div(22)).sub(vq.x.mul(vq.x).mul(0.13)))).mul(sst(SIDE, SIDE - 0.2, absN(vq.x))).toVar();
    const hot = S.clamp(left.mul(1.1).mul(float(1.1).sub(y.mul(0.7))), 0, 1).mul(vo.x.mul(0.4).add(0.6)).toVar();
    // (the licks that go through it are seen inside it too)
    const col = ramp(S.clamp(hot.add(lick.mul(0.24)), 0, 1)).mul(lick.mul(0.35).add(1)).toVar();
    // (its light goes through the haze: a third of the way counts)
    return kit.finish(col, at, V.mul(0.35), dist.mul(0.35), float(0), there.mul(0.95).mul(sst(0, 0.12, vo.x)));
  })();
  const flames = kit.mesh(g, m, FIRE.flames, 24);

  // sparks: thrown up out of it, they swing in the heat and go out
  const sparks = kit.cards('firesparks', FIRE.sparks, (n) => {
    const [h, h2, h3] = [kit.lib.h11(n.mul(1.71)), kit.lib.h11(n.mul(2.93).add(5)), kit.lib.h11(n.mul(4.37).add(11))];
    const age = S.fract(U.t.mul(h.mul(0.3).add(0.35)).add(h2)).toVar();
    const up = age.mul(float(1.6).sub(age.mul(0.6))).mul(h3.mul(20).add(14)).mul(foot.w.mul(0.8).add(0.3));
    const swing = vec2(sin(age.mul(7).add(h.mul(40))), sin(age.mul(5.3).add(h2.mul(50)))).mul(age.mul(3.2).add(0.5));
    return foot.xyz.add(vec3(h.sub(0.5).mul(4).add(swing.x), up.add(1), h3.sub(0.5).mul(4).add(swing.y)));
  }, (n) => kit.lib.h11(n.mul(7.7)).pow2().mul(0.2).add(0.07), (n, c, dist) => {
    const age = S.fract(U.t.mul(kit.lib.h11(n.mul(1.71)).mul(0.3).add(0.35)).add(kit.lib.h11(n.mul(2.93).add(5))));
    return vec4(mix(heart, body, age).mul(1.6), kit.disc(c).mul(float(1).sub(age)).mul(sst(0, 0.08, age)).mul(foot.w).mul(sst(260, 120, dist)));
  }, { order: 25 });

  /** Its light on the record: the coals in the ridge where it burnt, what they throw beside them, and the light of the fire itself. `cool` units behind the needle,
   * `up` how far the face looks up, `grain` the vinyl's own noise there, 0 to 1. */
  const on = ({ r, cool, p, up, grain }) => {
    const sum = vec3(0).toVar();
    const tones = shades().map((c) => c.toVar());
    If(foot.w.greaterThan(0.002), () => {
      const k = cool.div(FIRE.step).add(first).toVar();
      If(k.greaterThan(0).and(k.lessThan(FIRE.coals)), () => {
        const n = floorN(k).toVar();
        const c = mix(coals.element(S.int(n)).xy, coals.element(S.int(n.add(1))).xy, k.sub(n)).toVar();
        const d = absN(r.sub(c.x)).toVar();
        const bed = sst(2.7, 1.5, d).toVar();
        // a crust with the glow in its cracks: the hotter, the less of it is dark
        const crack = sst(0.62, 0.3, grain.add(c.y.mul(-0.3)).add(sin(U.t.mul(2.3).add(r.mul(1.7)).add(k.mul(0.9))).mul(0.05))).toVar();
        const glow = mix(tones[1].mul(0.5), tones[2], crack.mul(c.y).mul(0.8));
        sum.addAssign(glow.mul(bed).mul(crack.mul(1.7).add(0.5)).mul(c.y));
        sum.addAssign(tones[1].mul(expN(d.mul(d).mul(-0.022))).mul(c.y).mul(up.mul(0.42).add(0.1)));
      });
      const v = p.sub(foot.xyz).toVar();
      const far = dot(v.xz, v.xz).toVar();
      sum.addAssign(tones[1].mul(foot.w).mul(float(1).div(far.mul(0.0035).add(1)).pow(1.6)).mul(up.mul(0.4).add(0.08)).mul(grain.mul(0.5).add(0.7)));
    });
    return sum;
  };

  return {
    objects: [flames, sparks],
    on,
    write(fire, dt = Infinity) {
      const to = warmOf([u.colA, u.colB, u.colAccent].map(({ value: c }) => [c.r ?? c.x, c.g ?? c.y, c.b ?? c.z]));
      const k = tint.value.lengthSq() > 0 ? 1 - exp(-dt / TURNS_TO) : 1;
      ['x', 'y', 'z'].forEach((axis, n) => { tint.value[axis] += (to[n] - tint.value[axis]) * k; });
      const lit = fire.power > 0.002 || fire.coals.some((c) => c[1] > 0.004);
      draws(flames, fire.flames.some((f) => f[5] > 0));
      draws(sparks, fire.power > 0.02);
      foot.value.set(...fire.foot, lit ? max(fire.power, 0.0021) : 0);
      first.value = fire.first;
      fire.flames.forEach((f, j) => { place.array[j].set(f[0], f[1], f[2], f[3]); own.array[j].set(f[4], f[5], f[6], 0); });
      fire.coals.forEach((c, k) => coals.array[k].set(c[0], c[1], 0, 0));
      const end = fire.coals.at(-1);
      coals.array[FIRE.coals].set(end[0], 0, 0, 0);
    },
  };
}
