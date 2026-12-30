/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Frozen waves (`land:waves`): a sea of huge waves stopped as they break, and the flight in the trough between two of
// them. Each wave is one sheet of glassy water: a hollow face, a lip thrown over it that thins to torn fingers, and a long
// back down to the next trough. How far a wave has broken changes along its crest, so a barrel closes into a shoulder and
// opens again. The sun stands behind the thin parts and lights them through. The bass moves every wave on a little, a push
// that travels along the crest and settles.
//
// The sea plays the song (./score.js, ./act-row.js). What it is at a moment is one row of numbers, its pose (`POSE`):
//   groove   each kick runs away from you along one crest as a bulge with light in it, the next kick along the crest across; a snare tears the lips
//   build    both seas rise and lean in until only a slot of sky is left, their light burning through
//   breath   all of it stands, the drops in the air too
//   drop     the waves fall on the hit and throw their water up on both sides; then act by act a tube of water round the way ahead, the sea
//            parted into two walls, arches that come one a beat, and peaks that change places on the beat
//   break    the sea lies flat and dark, and one far wave rises slowly with the light in it
// What an act raises begins `AHEAD` before the camera and is whole behind the centre piece: round the camera the sea is never higher than as it lies.
//
// The sea has four builds (./waves-forms.js): these waves; a tunnel inside one of them; the open sea under a low light; and ice with its broken plates
// standing. All are one sheet: `place` gives the wave's section, how far its lip is closed is the tunnel, and the open sea and the ice are laid over it
// by their share. ./waves-bodies.js draws what the last two have of their own. The acts are played by each in its own way; where a build has
// no way for one, the waves come for it (`roof`, `open`).
//
// The shape in a wave's own section (`f` across from its trough, y up): the face is a quarter of an ellipse, the lip an arc
// of `LEN` with the thickness `wide(s)` round its middle line, the back a power curve.

import { hazeOf } from './finish.js';
import { createPoses, stepped } from './act-row.js';
import { noise } from './noise.js';
import { createDyed, createIce, createSnow, held } from './shades.js';
import { eyeOf, ice, lampOf, lowOf, openSea, platesOf } from './waves-bodies.js';
import {
  AHEAD, BASE, BUILDS, EYE, HORN, LEAN, LINE, LIP, PERIOD, TUBE, eyeAt, floorAt, planOf, plateNear, platesAt, platesTurn, seaAt, sharesAt, sizeOf,
} from './waves-forms.js';
import { clamp, lerp, sst } from '../num.js';

export { PERIOD };
const THICK = LIP.wide[1];
const BACK_POW = 2.5;

/** Where a tube's mouth is, and where it is open again. */
const MOUTH = Object.freeze([27, 33]);
const END = Object.freeze([215, 175]);

/** What the sea is at a moment. `high` the waves' height; `lean` how far the lips close over the way into a tube, `gate` how much of that is arches
 * with gaps between; `near` how far the crests come in; `wall` the far side's back as a wall; `peak` crests drawn to points; `white` foam over all of
 * it; `burn` the light that comes through the water, `day` the light on it; `flow` how fast it moves; `one` the lone far wave; `look` the level the
 * view is measured from; `roof` how much of the tunnel stands, `open` how much of the open sea lies: at 0 the waves are there for it. */
export const POSE = Object.freeze(['high', 'lean', 'gate', 'near', 'wall', 'peak', 'white', 'burn', 'day', 'flow', 'one', 'look', 'roof', 'open']);
const TODAY = Object.freeze({ high: 1, lean: 0, gate: 0, near: 0, wall: 0, peak: 0, white: 0, burn: 1, day: 1, flow: 1, one: 0, look: 0, roof: 1, open: 1 });
const pose = (o) => Float64Array.from(POSE, (k) => ({ ...TODAY, ...o })[k]);
const K = Object.fromEntries(POSE.map((k, i) => [k, i]));
export const PARTS = Object.freeze({
  quiet: pose({}),
  groove: pose({ burn: 0.78, flow: 1.4 }),
  build: pose({ high: 1.8, near: 0.85, wall: 0.8, burn: 1.45, day: 0.4, flow: 2.4, look: 9 }),
  rest: pose({ high: 0.13, burn: 0.8, day: 0.6, flow: 0.35, one: 1, look: 2, roof: 0 }),
});
export const FORMS = Object.freeze({
  fall: pose({ high: 0.3, white: 1, burn: 1.5, day: 1.1, flow: 2, look: 7, roof: 0 }),
  tube: pose({ high: 1.2, lean: 1, burn: 1.5, day: 0.75, flow: 3, look: 9, open: 0 }),
  parted: pose({ high: 2.1, near: 0.8, wall: 1, burn: 1.5, day: 0.8, look: 15, roof: 0 }),
  arches: pose({ high: 1.1, lean: 1, gate: 1, burn: 1.5, day: 0.8, look: 9, open: 0 }),
  peaks: pose({ high: 1.45, near: 0.35, wall: 0.4, peak: 1, burn: 1.5, day: 0.9, look: 10, roof: 0 }),
});

/** The music that calls for each (./figures.js). */
export const CALLS = Object.freeze({
  fall: { kick: 1, loud: 1 }, // a loud, bare kick: both seas fall again
  tube: { hum: 1, bright: 0 }, // long, dark bass notes: closed round the way
  parted: { bass: 1, hats: 0 }, // heavy and without hats: two walls
  arches: { dense: 1, tempo: 1 }, // many hits, and quick: one arch after another
  peaks: { bright: 1, hats: 1 }, // bright and full of hats: many points
});

/** How many of the last kicks run along the crests, how fast (units a second). */
const RUNS = 3;
const RUN = 105;

/** What the sea plays: `{ pose, acts, time, hop, runs, step(song) }`: `time` the water's own seconds, `hop` the beats of the drop, stepped, `runs` the
 * last kicks as they run along a crest, four numbers each: how far ahead, how strong, on which side (even waves or odd), the light in it. */
export function createPlay(seed) {
  const poses = createPoses({ seed, name: 'waves', parts: PARTS, forms: FORMS, calls: CALLS, first: 'fall', clocks: 1 });
  const { pose: now, acts } = poses;
  const self = { pose: now, acts, time: 0, hop: 0, runs: new Float64Array(RUNS * 4), step: null };
  const run = (clock, dt, song) => { clock[0] += dt * now[K.flow] * (1 - song.breath); };
  self.step = (song) => {
    poses.step(song, run);
    now[K.day] *= 1 - 0.35 * song.breath;
    self.time = acts.clock[0];
    self.hop = stepped(acts.beat);
    const on = song.beat * song.level * (1 - song.rest);
    self.runs.fill(0);
    let i = 0;
    for (let k = 0; i < RUNS && k < song.kicks.length; k++) {
      const h = song.kicks[k];
      if (h.age < 0 || h.n < 0) continue;
      const amp = song.strength(h) * on * Math.exp(-h.age * 0.55);
      self.runs[i * 4] = 6 + h.age * RUN;
      self.runs[i * 4 + 1] = amp * sst(0, 0.09, h.age);
      self.runs[i * 4 + 2] = h.n & 1;
      self.runs[i * 4 + 3] = amp * 2.3;
      i++;
    }
    return self;
  };
  return self;
}

/** A wave at `z`: the height its lip starts at, how far it has broken (0 a shoulder, 1 a barrel). */
const tall = (P, k, z) => 15 + 11 * noise(z * 0.011 + P.off, k * 3.7 + 1.5);
const horn = (P, k, z, y0) => (noise(z * HORN[0] + P.off, k * 3 + 21) - 0.45) * HORN[1] * sst(HORN[2], HORN[3], y0);
const broken = (P, k, z) => sst(0.22, 0.62, noise(z * 0.0085 + P.off + 40, k * 5.3 + 2.5));

const HERE = [0, 0, 0, 0];
/** How far across from the wave's trough the flight goes `gone` units ahead: in the tunnel its middle. */
const lineAt = (P, tunnel) => lerp(LINE, BASE - P.round * TUBE.middle - 1, tunnel);

/** Whether a place is within `room` of the tunnel's wall or of a plate of ice. */
function within(P, s, x, y, z, room) {
  const [, tunnel] = sharesAt(P, s, s.z - z, HERE);
  if (tunnel > 0.3 && y < 60) {
    const R = P.round - 1.5 - room;
    if (Math.hypot(x - P.line(z), y - (P.round * (TUBE.foot - Math.sin(LEAN)) + 0.4)) > R && y > 2) return true;
  }
  const plates = platesAt(P, s, s.z - z);
  return plates > 0 && plateNear(P, P.play.pose, K, plates, x - P.line(z), y, z, room);
}

/** How far on the camera's shots are told of what stands there. */
const SOON = Object.freeze([0, 7, 14, 21]);
/** How far beside the flight's own way they go where water rises beside it. */
const LANE = 7;
/** How far ahead they are told of a tunnel or of ice that comes. */
const FAR = 200;
/** That lane now. While a wave closes to a tunnel its foot moves across the flight's way: the lane is narrower until the roof is there. A tunnel that goes over
 * into flat water or ice sinks as it goes, and its wall leans in over the way: there it is narrower still, from before it begins to. */
const laneOf = (P, s) => {
  const far = sharesAt(P, s, FAR, HERE)[1];
  const here = sharesAt(P, s, 0, HERE)[1];
  if (P.forms?.[0] === 'tunnel' && P.forms[1] !== 'hang' && far < 0.98 && here > 0.02) return 1.5;
  return far > 0.02 && here < 0.6 ? 3.5 : LANE;
};

export const land = {
  name: 'waves',
  forms: BUILDS,
  roof: (P) => (P.forms?.includes('tunnel') ? 11 : null),
  plan: (seed, line, r, forms = null, mood = null) => ({
    off: Math.floor(r() * 400), side: r() < 0.5 ? -1 : 1, foam: 0.35 + 0.5 * Math.min(1, Math.max(0, (mood?.dense ?? 0.5) + 0.3 * (r() - 0.5))), play: createPlay(seed), forms, ...planOf(r, forms, mood),
  }),
  /** (0.4 is the trough the flight goes along) */
  level(P, s) {
    const p = P.play.pose;
    const [hang, tunnel, swell, frozen] = sharesAt(P, s, 34, HERE);
    const roof = tunnel * p[K.roof];
    return 0.4 + p[K.look] * (hang + (tunnel - roof) + 0.25 * roof + 0.5 * swell + 0.6 * frozen) + 7 * roof + 3.5 * swell + 4 * frozen;
  },
  /** What the flight keeps clear of: the back's own height, and over the hollow the height of the crest. */
  height(P, s, x, z, detail) {
    const p = P.play.pose;
    const gone = s.z - z;
    // (where a tunnel comes the flight reads the water of its lane alone: beside it no shot may be, and a flight that keeps over the crest there would
    // come down through the roof)
    if (detail === undefined) {
      const beside = x - P.line(z);
      const lane = laneOf(P, s);
      const comes = Math.abs(beside) > lane ? sst(0.02, 0.2, sharesAt(P, s, FAR, HERE)[1]) : 0;
      if (comes > 0) x -= (beside - Math.sign(beside) * lane) * comes;
    }
    const [, tunnel, swell, frozen] = sharesAt(P, s, gone, HERE);
    const lies = Math.min(1, swell * p[K.open] + frozen);
    let h = 0;
    if (lies < 1) {
      const d = (x - P.line(z)) * P.side + lineAt(P, tunnel);
      const k = Math.floor(d / PERIOD);
      const f = d - k * PERIOD;
      const y = tall(P, k, z) * Math.min(1, p[K.high]);
      const top = y + Math.max(0, horn(P, k, z, y)) + 9 * Math.min(1, broken(P, k, z) + 0.1) + 5; // (a push breaks them a little further)
      const back = BASE + THICK * 0.45;
      if (f > back) h = Math.max(lerp(top, 0, sst(0, 12, f - back)), y * (1 - (f - back) / (PERIOD - back)) ** BACK_POW) + 0.6;
      else h = lerp(0.4, top, sst(8, 15, f));
      // in the tunnel the floor rises to its wall; what is over it and beside it holds the camera back (`blocked`)
      if (tunnel > 0) h = lerp(h, 0.4 + P.round * TUBE.foot * (1 - Math.sqrt(1 - clamp(f / (BASE - 3), 0, 0.92) ** 2)), sst(0, 0.5, tunnel) * (Math.abs(x - P.line(z)) < P.round * 1.4 ? 1 : 0));
    }
    if (lies > 0 || swell > 0) {
      const whole = swell > 0 ? seaAt(P, x, z, P.play.time) : 0;
      const sea = whole * Math.min(1, p[K.high]);
      h = lerp(h, frozen > 0 ? lerp(sea, floorAt(P, x, z), frozen / Math.max(swell * p[K.open] + frozen, 0.001)) : sea, lies);
      // (an act that lays the swells low has them back in a beat: the flight keeps over them all the while)
      if (detail === undefined && P.play.acts.drop > 0) h = Math.max(h, whole * Math.min(1, swell));
    }
    return h;
  },
  /** Where the camera's shots may not go. Water that an act raises and a tunnel that comes leave a lane by the flight's own way, and there the shots are before it is
   * there. (A shot gives way slowly: it is told what will stand where it is a little further on.) */
  blocked: (P, s, x, y, z) => (y < 48 && Math.abs(x - P.line(z)) > laneOf(P, s) && (P.play.acts.drop > 0 || sharesAt(P, s, FAR, HERE)[1] + HERE[3] > 0.02)) || SOON.some((d) => within(P, s, x + P.line(z - d) - P.line(z), y, z - d, 2.5)),
  solid: (P, s, x, y, z) => within(P, s, x, y, z, 0.4),
  /** How far the wave is closed round the flight, here and a little ahead (0 to 1). */
  hollow: (P, s) => Math.min(sharesAt(P, s, 0, HERE)[1], sharesAt(P, s, 40, HERE)[1]),
  build(kit, P) {
    const {
      S, T, U, sh, sst: sstN,
    } = kit;
    const TAU = Math.PI * 2;
    const {
      Fn, float, vec2, vec3, attribute, positionGeometry, varying, instanceIndex, mix, max, min, sin, cos, pow, sqrt, exp, dot, normalize, length, floor, abs, If, cameraPosition,
    } = S;
    const n1 = (z, f, off, row) => kit.exact(vec2(z.mul(f).add(off), row)).x;
    const off = U.seed;
    const side = float(P.side);
    // the pose; the nearer of the flight's place and the camera's (a shot may go round the centre piece); the water's own seconds; the arches' count
    const A0 = S.uniform(new T.Vector4(1, 0, 0, 0)); // high, lean, gate, near
    const A1 = S.uniform(new T.Vector4(0, 0, 0, 1)); // wall, peak, white, burn
    const A2 = S.uniform(new T.Vector4(1, 0, 0, 99)); // day, one, the arches' count, the age of a drop
    const from = S.uniform(0);
    const now = S.uniform(0);
    // the builds of the visit: how much of each there is where it begins and where it ends (tunnel, open sea, ice), and how far it has gone over
    const has = (name) => P.forms?.includes(name) ?? false;
    const [HOLLOW, OPEN, FROZEN] = [has('tunnel'), has('swell'), has('ice')];
    const LIES = OPEN || FROZEN;
    const B0 = S.uniform(new T.Vector4(0, 0, 0, 0)); // the share of the tunnel, the open sea and the ice at the beginning, how far it has gone over
    const B1 = S.uniform(new T.Vector4(0, 0, 0, 1)); // the same at the end, how big the build that comes is
    const plates = S.uniform(0); // how far the ice's plates have (./waves-forms.js `platesTurn`)
    const turned = (k, gone) => sstN(0, 1, k.mul(1.5).sub(float(1).sub(gone.div(210).clamp(0, 1)).mul(0.5)));
    const sharesOf = (gone) => mix(B0.xyz, B1.xyz, turned(B0.w, gone));
    // the last kicks as they run along a crest: where, how strong, on which side (even waves or odd), the light in it
    const runs = S.uniformArray(Array.from({ length: RUNS }, () => new T.Vector4(0, 0, 0, 0)), 'vec4');
    const even = (k) => S.step(1, S.fract(k.mul(0.5).add(0.25)).mul(2)); // 0 for even, 1 for odd
    const runAt = (z, k) => {
      let sum = vec2(0);
      for (let i = 0; i < RUNS; i++) {
        const e = runs.element(i);
        const d = z.sub(e.x).div(13).toVar();
        sum = sum.add(exp(d.mul(d).negate()).mul(e.yw).mul(float(1).sub(abs(e.z.sub(even(k))))));
      }
      return sum;
    };
    /** How far the lip at `z` is closed over the way: 0 as the wave has it, 1 a tube's roof. */
    const leanAt = (z) => {
      const gone = from.sub(z).toVar();
      const arch = mix(float(1), sstN(0.44, 0.58, S.cos(z.mul(TAU / 46).sub(A2.z.mul(TAU))).mul(0.5).add(0.5)), A0.z);
      return min(A0.y, 1.04).mul(sstN(MOUTH[0], MOUTH[1], gone)).mul(sstN(END[0], END[1], gone)).mul(arch);
    };
    const low = OPEN ? lowOf(kit, P) : null;
    /** The colours of the snow on the ice, and of what a fall throws up there. */
    const tones = FROZEN ? createSnow(kit, () => sh.env.sunC.value, () => [kit.u.colAccent.value, kit.u.colB.value, kit.u.colA.value, sh.env.zenC.value]) : null;
    const [colA, colB, accent] = ['colA', 'colB', 'colAccent'].map((n) => () => kit.u[n].value);
    const dyes = FROZEN ? { hues: createIce(kit, colB, accent), dyed: createDyed(kit, colA, accent) } : null;
    const known = { A0, A1, A2, from, now, runAt, tones, ...dyes, nodes: kit.nodes };
    const sea = OPEN ? openSea(kit, P, known, low) : null;
    const floe = FROZEN ? ice(kit, P, known) : null;
    /** The surface: `c` the place along the section (0-1 face, 1-2 under the lip, 2-3 over it, 3-4 the back), `k` the wave. */
    const place = Fn(([c, z, k]) => {
      const gone = from.sub(z).toVar();
      const share = P.forms ? sharesOf(gone).toVar() : null;
      const at = vec3(0).toVar();
      const wave = () => {
        const y0 = n1(z, 0.011, off, k.mul(3.7).add(1.5)).mul(11).add(15).toVar();
        const push = U.swing.mul(sin(z.mul(0.045).add(k.mul(2.1)).add(now.mul(0.9))).mul(0.5).add(0.5)).toVar();
        const run = runAt(z, k).x.toVar();
        const q = min(sstN(0.22, 0.62, n1(z, 0.0085, off.add(40), k.mul(5.3).add(2.5))).add(push.mul(0.1)).add(run.mul(0.55)), 1.08).toVar();
        // the acts: what they raise begins before the camera, a tube is open again far out
        const ahead = sstN(AHEAD[0], AHEAD[1], gone).toVar();
        const hollow = HOLLOW ? sstN(0.3, 1, share.x).toVar() : float(0);
        const pull = A0.w.mul(ahead).mul(15).mul(float(1).sub(hollow)).toVar();
        const spire = pow(sin(z.mul(TAU / 64).add(k.mul(2.4)).add(A2.z.mul(Math.PI))).mul(0.5).add(0.5), 3).mul(1.5).sub(0.4);
        const lone = gone.sub(105).div(48).toVar();
        y0.mulAssign(mix(min(A0.x, 1), A0.x, ahead).mul(spire.mul(A1.y).mul(ahead).add(1)).add(run.mul(0.22)));
        y0.addAssign(exp(lone.mul(lone).negate()).mul(A2.y).mul(24).mul(S.step(abs(k), 0.5)));
        const L = leanAt(z).toVar();
        // the tunnel: the wave by the way (its middle one) is closed all along, round and even; in a build it narrows ahead, a kick runs through it as a ring
        const inside = HOLLOW ? hollow.mul(S.step(abs(k), 0.5)).toVar() : float(0);
        const Rbase = float(P.round).mul(float(1).sub(A0.w.mul(ahead).mul(0.3))).toVar();
        const swells = run.max(HOLLOW ? runAt(z, float(1)).x : 0).mul(1.6).add(push.mul(0.6)).toVar();
        const R = Rbase.add(swells).toVar();
        if (HOLLOW) {
          y0.assign(mix(y0, R.mul(TUBE.foot).add(n1(z, 0.03, off, float(5)).sub(0.5).mul(2)), inside));
          L.assign(max(L, inside));
        }
        // (a crest is no straight line: it rises to horns and dips between them)
        y0.addAssign(n1(z, HORN[0], off, k.mul(3).add(21)).sub(0.45).mul(HORN[1]).mul(sstN(HORN[2], HORN[3], y0)).mul(float(1).sub(L)));
        q.assign(mix(q, float(1), L));
        // an open lip (./waves-forms.js `LIP`): small on a low wave, never closed to a roll
        const size = mix(y0.div(LIP.whole).clamp(LIP.least, 1), float(1), L).toVar();
        const len = mix(mix(float(LIP.long[0]), float(LIP.long[1]), q).mul(size), float(74), L).toVar();
        const tear = n1(z, 0.19, off, k.mul(7).add(9)).sub(0.4).mul(3.2).add(n1(z, 0.31, off, k.mul(9).add(3)).sub(0.5).mul(2.6)).add(n1(z, 0.27, off, k.mul(5).add(6)).pow(3).mul(2.4)).mul(q.mul(0.75).add(0.25)).mul(size).toVar();
        const turn = mix(q.mul(LIP.turn).add(0.12), float(3.05), L).toVar();
        if (HOLLOW) {
          turn.assign(mix(turn, float(TUBE.turn), inside));
          len.assign(mix(len, R.mul(TUBE.turn), inside));
          tear.mulAssign(float(1).sub(inside.mul(0.6)));
        }
        const kap = turn.div(len).toVar();
        const wide = mix(mix(float(LIP.wide[0]), float(LIP.wide[1]), q).mul(size), float(9), L).toVar();
        const x = float(0).toVar();
        const y = float(0).toVar();
        If(c.lessThan(1), () => {
          const a = c.mul(Math.PI / 2);
          x.assign(sin(a).mul(float(BASE).sub(wide.mul(0.45))));
          y.assign(y0.mul(float(1).sub(cos(a))));
        }).ElseIf(c.lessThan(3), () => {
          const out = c.greaterThan(2);
          const s = S.select(out, float(3).sub(c), c.sub(1)).toVar();
          const a = s.mul(len.add(tear)).mul(kap).add(LEAN).toVar();
          // past the top the sheet falls: its circle opens
          const fall = max(a.sub(2.2), 0).mul(float(1).sub(inside)).toVar();
          const w = wide.mul(0.45).mul(pow(max(float(1).sub(s), 0), 1.5)).add(s.mul(0.16)).toVar();
          const h = S.select(out, w, w.negate());
          x.assign(float(BASE).sub(float(Math.cos(LEAN)).sub(cos(a)).div(kap)).add(cos(a).mul(h)).sub(fall.mul(size).mul(0.9)));
          y.assign(y0.add(sin(a).sub(Math.sin(LEAN)).div(kap)).add(sin(a).mul(h)).sub(fall.mul(fall).mul(size).mul(2.6)));
          // the foot of the arc meets the face and the back where they end (over half of its length: over less the face would fold down there)
          const foot = max(float(1).sub(s.mul(2)), 0).toVar();
          foot.mulAssign(foot.mul(S.select(out, wide.mul(0.45), wide.mul(-0.45))));
          x.addAssign(foot.mul(1 - Math.cos(LEAN)));
          y.subAssign(foot.mul(Math.sin(LEAN)));
        }).Else(() => {
          const t = c.sub(3).toVar();
          const from = wide.mul(0.45).add(BASE);
          x.assign(mix(from, float(PERIOD), t));
          y.assign(y0.mul(mix(pow(float(1).sub(t), BACK_POW), float(1).sub(pow(t, 6)).mul(sstN(1, 0.74, t)), A1.x.mul(ahead))));
        });
        // the water's own swell on it, drawn up the face in long ribs
        const e = float(1).sub(c.sub(2).abs().mul(0.5)).toVar();
        y.addAssign(n1(z, 0.09, off, x.mul(0.07).add(k.mul(11))).sub(0.5).mul(2.2).mul(float(1).sub(e.mul(0.6))).mul(sstN(0, 0.5, c)).mul(sstN(4, 3.4, c)));
        // (the ribs of the tunnel wind round it)
        if (HOLLOW) {
          const wind = sin(z.mul(0.42).add(c.mul(5 * P.wind))).mul(0.32).add(n1(z.add(c.mul(9 * P.wind)), 0.31, off, c.mul(0.7)).sub(0.5).mul(1.1)).mul(inside).mul(sstN(0.5, 1, c)).mul(sstN(3, 2.2, c)).toVar();
          x.addAssign(cos(c.sub(1).mul(TUBE.turn).add(LEAN)).mul(wind));
          y.addAssign(sin(c.sub(1).mul(TUBE.turn).add(LEAN)).mul(wind));
        }
        const alone = sstN(0, 1, c).mul(sstN(4, 3.2, c)).toVar(); // (0 in the troughs: what one wave does alone there would tear it off the next)
        x.subAssign(pull.mul(alone).add(HOLLOW ? mix(float(LINE), float(BASE - 1).sub(Rbase.mul(TUBE.middle)).sub(swells.mul(TUBE.middle).mul(alone)), hollow) : LINE));
        x.addAssign(n1(z, 0.23, off, k.mul(13).add(c.mul(1.7))).sub(0.5).mul(1.6).mul(sstN(0.2, 0.7, c)).mul(sstN(3.4, 2.4, c)));
        at.assign(vec3(kit.line(z).add(x.add(k.mul(PERIOD)).mul(side)), y, z));
      };
      if (!LIES) wave();
      else {
        // the open sea and the ice: the same corners laid out evenly, far off wide apart
        const sw = OPEN ? share.y : float(0);
        const fr = FROZEN ? share.z : float(0);
        const lies = min(sw.add(fr), 1).toVar();
        // (where all of it lies open no wave is worked out)
        If(lies.lessThan(0.9995), wave);
        If(lies.greaterThan(0.0005), () => {
          const far = max(gone.sub(170), 0).toVar();
          const zz = z.sub(far.mul(3.2)).toVar();
          const xx = c.mul(PERIOD / 4).add(k.mul(PERIOD)).sub(LINE).mul(far.mul(0.016).add(1)).mul(side).add(kit.line(z)).toVar();
          const hs = OPEN ? sea.height(xx, zz, gone) : float(0);
          const hf = FROZEN ? floe.height(xx, zz) : float(0);
          const h = OPEN && FROZEN ? mix(hs, hf, fr.div(max(sw.add(fr), 0.001))) : hs.add(hf);
          at.assign(mix(at, vec3(xx, h, zz), lies));
        });
      }
      return at;
    });
    // the section's points, closer where it bends; the rows of the world the mesh has under the camera
    const seg = (n, a, b, e = 1) => Array.from({ length: n }, (_, i) => a + (b - a) * (i / n) ** e);
    // (the walls are seen along their length: rows that stand close far off are slivers, and each point of the picture under one is worked out twice)
    const us = Float32Array.from([...seg(14, 0, 1), ...seg(22, 1, 2, 0.9), ...seg(20, 2, 3, 1.1), ...seg(14, 3, 4), 4]);
    const vs = kit.rows([[-25.6, -6.4, 3.2], [-6.4, 38.4, 0.8], [38.4, 102.4, 1.6], [102.4, 185.6, 3.2], [185.6, 300.8, 6.4]]);
    const m = kit.material('waves');
    // (the waves beside the way first, 0 1 -1 2 -2: they hide the most of the others, which are not lit for nothing then)
    const nth = float(instanceIndex).toVar();
    const k = floor(nth.add(1).div(2)).mul(S.select(nth.mod(2).greaterThan(0.5), float(1), float(-1)));
    const c = positionGeometry.x;
    const z = kit.rowZ(positionGeometry.y, 6.4);
    const at0 = place(c, z, k);
    const at = varying(at0, 'wAt');
    // the light of the kicks that run by, and how far its lip is closed
    const share0 = P.forms ? varying(sharesOf(from.sub(z)), 'wShare') : null;
    const closed = HOLLOW ? sstN(0.3, 1, share0.x).mul(S.step(abs(k), 0.5)) : null;
    const more = varying(vec2(HOLLOW ? runAt(z, k).y.add(runAt(z, float(1)).y.mul(closed)) : runAt(z, k).y, HOLLOW ? max(leanAt(z), closed) : leanAt(z)), 'wMore');
    const tube = HOLLOW ? varying(closed, 'wTube') : null;
    const night = varying(sstN(0.3, 0.08, dot(sh.env.horC.add(sh.env.zenC), vec3(0.3, 0.45, 0.25))), 'wNight');
    const haze = hazeOf(kit, 'w').of(at0); // (the haze is worked out at the corners)
    const dz = float(0.5);
    const nrm = varying(Fn(() => {
      const to = S.select(S.fract(c.mul(0.9999)).lessThan(0.5), float(0.04), float(-0.04)).toVar(); // (never across a join of the section: the lip's other side lies there)
      const across = place(c.add(to), z, k).sub(at0).mul(S.sign(to));
      const along = place(c, z.add(dz), k).sub(at0);
      return normalize(S.cross(across, along)).mul(side);
    })(), 'wN');
    const cv = varying(c, 'wC');
    const kv = varying(k, 'wK');
    m.positionNode = at0;
    // (inside a tunnel all of the picture is water: there each of its noises has an octave less)
    m.colorNode = Fn(() => {
      const V = at.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const n0 = normalize(nrm).toVar();
      const lies = LIES ? S.saturate((OPEN ? share0.y : float(0)).add(FROZEN ? share0.z : float(0))).toVar() : null;
      const laid0 = vec3(0).toVar();
      if (LIES) {
        const up = n0.mul(S.select(n0.y.lessThan(0), float(-1), float(1))).toVar();
        const all = { at, n0: up, vd, dist, gone: from.sub(at.z) };
        if (OPEN && FROZEN) {
          const part = share0.z.div(max(share0.y.add(share0.z), 0.001)).toVar();
          If(part.lessThan(0.999), () => { laid0.assign(sea.colour(all)); });
          If(part.greaterThan(0.001), () => { laid0.assign(mix(laid0, floe.colour(all), part)); });
        } else If(lies.greaterThan(0.001), () => { laid0.assign((OPEN ? sea : floe).colour(all)); });
      }
      const out = vec3(0).toVar();
      const inside = HOLLOW ? float(0).toVar() : null;
      const wave = () => {
        const near = sstN(95, 14, dist).toVar();
        // the lip ends in fingers finer than the mesh: what lies past a finger's end is not there
        const rough0 = kit.fbm(vec2(at.z.mul(2.3), kv.mul(3)), 2).x.toVar();
        const tipS = S.select(cv.greaterThan(2), float(3).sub(cv), cv.sub(1)).toVar();
        // (and close by it goes over into drops: the sheet is eaten away in specks before it ends)
        const frays = float(0).toVar();
        const film = float(0).toVar(); // how thin the sheet is by its end: what is behind it is seen through it
        const speck = float(0.5).toVar();
        const byEye = sstN(46, 16, dist).toVar();
        // (it tears into strings the way it falls, and those into drops)
        const torn = (gone) => {
          const fell = tipS.mul(float(1).div(0.026)).toVar();
          const strings = kit.fbm(vec2(at.z.mul(3.4).add(fell.mul(0.12)), fell.mul(0.42)), 3).x;
          const beads = kit.fbm(vec2(at.z.mul(7.7), fell.mul(3.1).add(at.z)), 2).x;
          return mix(strings, beads, sstN(0.25, 0.75, gone).mul(0.75));
        };
        If(tipS.greaterThan(0.6), () => {
          const end = kit.fbm(vec2(at.z.mul(0.95), kv.mul(5).add(cv.mul(0.2))), 4).x.mul(0.42).add(0.775).toVar();
          end.assign(mix(end, min(end, rough0.mul(0.12).add(0.9)), byEye));
          // (as it sinks into the open sea it closes, so no hole is torn into that)
          if (LIES) end.addAssign(lies.mul(1.7));
          frays.assign(sstN(end.sub(byEye.mul(0.2).add(0.004)), end, tipS));
          If(byEye.mul(frays).greaterThan(0.001), () => { speck.assign(torn(frays)); });
          film.assign(sstN(end.sub(0.3), end.sub(0.02), tipS).mul(byEye));
          S.Discard(tipS.greaterThan(end).or(frays.greaterThan(speck.mul(1.5).add(0.12))));
        });
        // windows torn into the tunnel: the same in both of its skins, their rims thin and white
        const pane = float(0).toVar();
        if (HOLLOW) {
          If(tube.greaterThan(0.6).and(tipS.greaterThan(0.16)), () => {
            const w = kit.fbm(vec2(at.z.mul(0.038).add(tipS.mul(0.9 * P.wind)), tipS.mul(1.9)).add(off), 3).x.add(kit.fbm(vec2(at.z.mul(0.5), tipS.mul(9)), 2).x.sub(0.5).mul(0.07)).sub(0.44 + 0.16 * P.torn).add(sstN(0.34, 0.16, tipS).mul(0.3)).toVar();
            if (LIES) w.addAssign(lies.mul(0.7));
            // (a rim is thinner and thinner, then specks, then drops)
            const eaten = sstN(byEye.mul(0.03).sub(0.035), -0.075, w).toVar();
            film.assign(max(film, sstN(0.09, -0.04, w).mul(byEye)));
            If(eaten.greaterThan(0.001).and(byEye.greaterThan(0.01)), () => { speck.assign(torn(eaten)); });
            S.Discard(w.lessThan(-0.075).or(eaten.greaterThan(speck.mul(1.5).add(0.1))));
            pane.assign(sstN(0.06, -0.05, w));
            frays.assign(max(frays, eaten));
          });
        }
        // where a lip goes over into a tube's roof it would hang across the way: there it is torn off, and the mouth is open
        If(A0.y.greaterThan(0.01), () => {
          const L = more.y;
          If(L.greaterThan(0.02).and(L.lessThan(0.97)).and(tipS.greaterThan(0.1)), () => {
            S.Discard(tipS.greaterThan(kit.fbm(vec2(at.z.mul(0.8), kv.mul(7)), 3).x.mul(0.3).add(0.1).add(L.sub(0.5).abs().mul(0.3))));
          });
        });
        const over = sstN(2.0, 2.3, cv).toVar();
        // 0 in the trough, where one wave's back meets the next one's face
        const off0 = sstN(0, 0.4, cv).mul(sstN(4, 3.6, cv)).toVar();
        // ribs drawn up the face and small ripple between them, each leaning the normal
        const rib = kit.fbm(vec2(at.z.mul(0.33), cv.mul(2.2).add(kv.mul(7))), 3, 0.25).toVar();
        rib.assign(mix(vec3(0.5, 0, 0), rib, off0));
        // (far out it is finer than a pixel)
        const fine = vec3(0.5, 0, 0).toVar();
        const seen = sstN(150, 105, dist).toVar();
        If(seen.greaterThan(0.01), () => { fine.assign(mix(fine, kit.fbm(vec2(at.z.mul(1.7).add(at.y), at.y.mul(1.1).sub(at.x.mul(0.8))), HOLLOW ? 2 : 3), seen)); });
        const n = normalize(n0.add(vec3(rib.z.mul(0.06), fine.z.mul(0.12).mul(near), rib.y.mul(over.mul(0.4).add(0.15)).add(fine.y.mul(0.17).mul(near))))).toVar();
        const facing = dot(n, vd).toVar();
        n.assign(S.select(facing.greaterThan(0), n.sub(vd.mul(facing.mul(1.02))), n));
        n.assign(normalize(n));
        // how much water the light crosses: thin at the lip, deep at the foot
        const lip = sstN(1.05, 1.95, cv).mul(sstN(3.15, 2.05, cv)).toVar();
        const deep = float(1).sub(lip).toVar();
        const thick = mix(float(0.25), float(5), deep.mul(deep)).add(rib.x.mul(0.5).mul(deep.add(0.2))).mul(float(1).sub(max(pane, frays).mul(0.8))).toVar();
        const sun = sh.env.sunC.mul(sh.env.sunI);
        const water = mix(kit.u.colB, kit.u.colA, sstN(0, 26, at.y.add(rib.x.mul(12)))).toVar();
        const ink = kit.u.colBase.mul(0.3).add(water.mul(0.03)).toVar();
        const through = pow(max(dot(vd, sh.env.sunDir).mul(0.5).add(0.5), 0), 2.5).toVar();
        const clear = exp(thick.mul(-0.62)).toVar();
        // the grain of any light in it: the ribs and the ripple; seen from above it comes up only between the ribs and by the thin edge
        const grain = rib.x.mul(0.6).add(0.62).mul(mix(float(1), fine.x.mul(0.9).add(rib.x.mul(0.9)).add(0.02), lip.mul(0.8)))
          .mul(mix(float(1), pow(rib.x.mul(1.75), 2.6).mul(0.75).add(sstN(0.55, 0.98, tipS).mul(0.65)).add(0.12), over.mul(0.9))).toVar();
        const thru = water.mul(water.add(0.25)).mul(sun).mul(clear).mul(through.mul(1.5).add(0.28)).mul(grain).toVar();
        thru.addAssign(water.mul(sh.env.zenC.add(sh.env.horC)).mul(clear.mul(0.6).add(0.035)));
        // under a dark sky the water has a light of its own: it lies in the trough in long veils, brighter with the bass
        If(night.greaterThan(0.01), () => {
          const veil = kit.fbm(vec2(at.z.mul(0.021).add(off0.mul(rib.x).mul(0.3)), at.x.mul(0.027).add(now.mul(0.02))), 3).x.toVar();
          const glow = sstN(0.36, 0.72, veil).mul(sstN(1.9, 0.7, cv).add(sstN(3.05, 3.7, cv)).min(1)).toVar();
          thru.addAssign(mix(kit.u.colB, mix(kit.u.colA, kit.u.colAccent, 0.35), sstN(0.45, 0.75, veil)).mul(glow).mul(rib.x.mul(rib.x).mul(1.5).add(fine.x.mul(0.5)).add(0.05)).mul(U.bass.mul(0.35).add(0.28)).mul(HOLLOW ? night.mul(share0.x.mul(-0.6).add(1)) : night));
        });
        const lit0 = more.x;
        // (what an act or a kick adds is for the water ahead: a lip beside the camera has light enough, and more would drown its lines)
        const ahead = sstN(12, 60, dist).toVar();
        thru.mulAssign(mix(min(A1.w, 1), A1.w, ahead));
        // (water that is bright already takes less of a kick's light)
        If(lit0.greaterThan(0.003), () => {
          thru.addAssign(mix(water, kit.u.colAccent, lit0.mul(0.2).min(0.35)).mul(lit0).mul(clear.mul(grain).mul(1.3).add(rib.x.mul(rib.x).mul(over.mul(-0.7).add(0.7)))).mul(off0).mul(ahead.mul(0.6).add(0.4)).div(max(thru.x, max(thru.y, thru.z)).mul(1.6).add(1)));
        });
        // light held inside: bright threads and trapped air at two depths, seen past each other as the flight moves
        const wave = sin(at.z.mul(0.045).add(kv.add(cv.mul(0.25)).mul(2.1)).add(now.mul(0.9))).mul(0.5).add(0.5).toVar();
        const held = sstN(2, 2.4, cv).mul(sstN(4, 3.3, cv)).mul(-0.7).add(1).mul(sstN(150, 40, dist)).toVar();
        If(held.greaterThan(0.01), () => {
          const ray = S.refract(vd, n, 0.75).toVar();
          const inA = at.add(ray.mul(2.4)).toVar();
          const inB = at.add(ray.mul(6)).toVar();
          const ta = kit.fbm(vec2(inA.z.mul(0.42), inA.y.mul(0.24)), HOLLOW ? 2 : 3).x;
          const tb = kit.fbm(vec2(inB.z.mul(0.2).add(50), inB.y.mul(0.13)), 2).x.toVar();
          const veinA = pow(max(float(1).sub(abs(ta.sub(0.5)).mul(9)), 0), 2);
          const veinB = pow(max(float(1).sub(abs(tb.sub(0.5)).mul(7)), 0), 2);
          const lit = U.bass.mul(wave.mul(1.1).add(0.25)).add(0.22);
          thru.addAssign(mix(kit.u.colA, kit.u.colAccent, tb).mul(veinA.mul(0.24).add(veinB.mul(0.4))).mul(lit).mul(deep.mul(0.7).add(0.3)).mul(held));
        });
        // foam: a lace of cells the water has drawn out up its face, thick at the foot and torn over the crest, threads down the
        // back, a frosted edge at the tip
        const net = kit.fbm(vec2(at.z.mul(0.52), at.x.mul(0.24).add(at.y.mul(0.3))), HOLLOW ? 3 : 4, 0.5).toVar();
        const bed = float(1).sub(off0).toVar();
        const lace = float(0).toVar();
        const laid = sstN(240, 90, dist).mul(float(1).sub(over)).toVar();
        If(laid.greaterThan(0.01), () => {
          const run = cv.mul(5.5).sub(now.mul(0.05)).toVar();
          const warp = kit.fbm(vec2(at.z.mul(0.11), run.mul(0.5)), 2).toVar();
          const cells = kit.heap(vec2(at.z.mul(0.21).add(warp.x.mul(2.6)), run.mul(0.62).add(warp.y.mul(0.5))), HOLLOW ? 2 : 3).x;
          const small = kit.heap(vec2(at.z.mul(0.74).add(warp.x.mul(4)), run.mul(1.9)), 2).x;
          const low = sstN(1.35, 0.1, cv).max(sstN(3.2, 3.9, cv)).toVar();
          const patch = kit.fbm(vec2(at.z.mul(0.035).add(kv.mul(9)), run.mul(0.22)), HOLLOW ? 1 : 2).x;
          lace.assign(sstN(0.25, 0.09, cells).mul(sstN(0.5, 0.16, small).mul(0.6).add(0.4)).mul(sstN(0.38, 0.62, patch.add(low.mul(0.16)))).mul(low.mul(0.75).add(0.25)).mul(laid));
        });
        const crest = sstN(3.35, 2.1, cv).mul(over);
        // (water that has just fallen is white all over, torn where it runs off; round the camera it did not fall)
        const fallen = float(0).toVar();
        If(A1.z.greaterThan(0.01), () => { fallen.assign(A1.z.mul(sstN(AHEAD[0], AHEAD[1], from.sub(at.z))).mul(sstN(0.3, 0.62, net.x.add(bed.mul(0.18)).add(rib.x.mul(0.2)).sub(0.06))).mul(sstN(260, 60, dist)).mul(0.92)); });
        const threads = pow(max(float(1).sub(abs(net.x.sub(0.5)).mul(8)), 0), 2).mul(sstN(4, 3, cv)).mul(over);
        const tip = sstN(1.8, 1.98, cv).mul(sstN(2.24, 2.02, cv));
        const foam = S.saturate(sstN(0.62, 0.36, net.x.add(float(1).sub(crest).mul(0.5))).mul(crest).mul(P.foam + 0.45).add(threads.mul(0.5)).add(lace).add(bed.mul(sstN(0.5, 0.72, net.x)).mul(0.4)).add(tip.mul(sstN(0.25, 0.6, net.x).mul(0.6).add(0.45)))
          .add(fallen).add(pane.mul(net.x.mul(1.2)).mul(0.8))).toVar();
        const alb = mix(ink, mix(vec3(0.95), water, 0.1), foam);
        const ao = mix(sstN(-3, 16, at.y).mul(0.55).add(0.45), float(1), over.mul(sstN(4, 3.3, cv))).toVar();
        // (a tunnel's wall has the other wall before it, not the horizon: what it mirrors is the sky's middle, no band of it)
        const r = S.reflect(vd, n).toVar();
        const mirror = HOLLOW ? sh.skyBase(normalize(vec3(r.x, mix(abs(r.y).add(0.02), abs(r.y).mul(0.3).add(0.42), tube.mul(0.92)), r.z))).mul(mix(float(1), rib.x.mul(0.9).add(0.25), tube)) : null;
        const col = kit.light({
          p: at, n, vd, alb, rough: mix(float(0.09), float(0.85), foam), f0: float(0.03), ao, gloss: float(1).sub(foam.mul(0.85)).mul(1.35), mirror, rim: HOLLOW ? tube.mul(-0.1).add(0.12) : 0.12,
          thru: thru.div(A2.x).mul(float(1).sub(foam.mul(0.55))).add(foam.mul(sh.env.horC.mul(0.42).add(sh.env.zenC.mul(0.3)).add(sun.mul(through.mul(0.1).add(0.06)))).mul(ao)),
        }).mul(A2.x).toVar();
        If(film.greaterThan(0.01), () => {
          const behind = sh.skyBase(normalize(vec3(vd.x, abs(vd.y).add(0.02), vd.z))).mul(0.8).add(water.mul(sun.mul(0.12).add(0.05)));
          col.assign(mix(col, behind, film.mul(sstN(-0.12, 0.08, vd.y)).mul(net.x.mul(-0.5).add(0.95)).mul(0.8)));
        });
        // down the tunnel no haze stands: the bend that closes the view is dark water. The light at the bottom of the eye comes round it, and the last kicks run
        // away into it, a ring each
        if (HOLLOW) {
          If(tube.greaterThan(0.01), () => {
            // (it comes in from the trough on: there the next wave begins, which is no tunnel)
            const within = tube.mul(sstN(0, 0.6, cv)).mul(sstN(4, 3.4, cv)).toVar();
            const far = within.mul(sstN(45, 170, dist)).toVar();
            const ridge = rib.x.mul(rib.x).mul(2.2).add(0.12).toVar();
            col.mulAssign(far.mul(-0.5).add(1));
            const glow = mix(sh.env.sunC, kit.u.colAccent, 0.4).mul(sstN(90, EYE.tunnel, from.sub(at.z))).mul(U.bass.mul(0.8).add(0.25)).toVar();
            for (let i = 0; i < RUNS; i++) {
              const e = runs.element(i);
              const d = at.z.sub(e.x).div(far.mul(4).add(3)).toVar();
              glow.addAssign(mix(kit.u.colAccent, kit.u.colA, e.z).mul(exp(d.mul(d).negate())).mul(e.w).mul(far.mul(0.8).add(0.1)));
            }
            col.addAssign(glow.mul(ridge).mul(within));
            inside.assign(within.mul(0.75));
          });
        }
        out.assign(col);
      };
      if (LIES) If(lies.lessThan(0.999), wave);
      else wave();
      return haze.over(LIES ? mix(out, laid0, lies) : out, at, HOLLOW && LIES ? inside.mul(lies.oneMinus()) : inside);
    })();
    const sheet = kit.mesh(kit.grid(us, vs), m, 5);
    sheet.userData.plays = P.play;

    // (what hangs from a lip is gone where the sea lies open)
    const hangs = P.forms ? float(1).sub(mix(B0.y.add(B0.z), B1.y.add(B1.z), sstN(0, 1, B0.w.mul(1.5).sub(0.3)))) : float(1);
    // drops thrown off the lip and stopped in the air: they hang where they left it and drift with the push
    const lipAt = (i) => {
      const h = kit.lib.h11(i.mul(1.37));
      const h2 = kit.lib.h11(i.mul(2.11).add(7));
      const zz = floor(U.cam.z.sub(h.mul(150)).add(20).div(150).add(1)).mul(150).add(h.mul(150)).sub(150).toVar();
      return place(float(2.04), zz, S.select(h2.lessThan(0.7), float(0), float(-1)));
    };
    const drip = HOLLOW ? mix(B0.x, B1.x, B0.w) : float(0);
    const drops = kit.cards('spray', 900, (i) => {
      const h2 = kit.lib.h11(i.mul(3.71).add(3));
      const h3 = kit.lib.h11(i.mul(5.13).add(11)).toVar();
      const { snare, beat } = U.play;
      // a snare tears them off the lip: they are flung in over the way, fall, and new ones hang there
      const t = max(snare.x, 0).toVar();
      const torn = snare.y.mul(beat.w).mul(S.step(0, snare.x)).mul(exp(t.mul(-2.2))).toVar();
      const out = vec3(h2.add(0.4).mul(-15).mul(side), kit.lib.h11(i.mul(4.7)).mul(13).add(3).sub(t.mul(16)), kit.lib.h11(i.mul(2.9)).sub(0.5).mul(9)).mul(float(1).sub(exp(t.mul(-6)))).mul(torn);
      // (in the tunnel they fall from its torn edges, and new ones gather there)
      const life = S.fract(h2.add(U.t.mul(h3.mul(0.2).add(0.28)))).toVar();
      const falls = drip.mul(S.step(0.35, h3)).toVar();
      const go = h3.mul(h3).mul(11).add(0.3).mul(falls.mul(-0.8).add(1)).toVar();
      const fall = vec3(0, life.mul(life).mul(-24).mul(falls), 0);
      return lipAt(i).add(fall).add(vec3(h2.sub(0.72).mul(go).mul(side), kit.lib.h11(i.mul(8.9)).sub(0.6).mul(go), 0)).add(out);
    }, (i) => pow(kit.lib.h11(i.mul(6.3)), 4).mul(0.11).add(0.018).mul(U.play.snare.y.mul(U.play.beat.w).mul(exp(max(U.play.snare.x, 0).mul(-2))).mul(1.6).add(1)).mul(drip.mul(1.1).add(1)), (i, q, dist) => {
      const r = kit.disc(q);
      const glint = pow(max(dot(normalize(vec3(q, 0.5)), normalize(vec3(0.4, 0.5, 0.8))), 0), 12);
      return S.vec4(mix(kit.u.colA, sh.env.sunC, 0.6).mul(glint.mul(2.6).add(0.5)), r.mul(sstN(120, 60, dist)).mul(sstN(1.5, 5, dist)).mul(0.8).mul(hangs));
    });
    // the finest of it: a veil that hangs along the lip and takes the sun
    const veil = kit.cards('lipmist', 40, (i) => lipAt(i.mul(3.3)).add(vec3(kit.lib.h11(i.mul(4.1)).sub(0.4).mul(-6 * P.side), kit.lib.h11(i.mul(7.7)).mul(5).sub(1), 0)), (i) => kit.lib.h11(i.mul(2.3)).mul(5).add(4).mul(drip.mul(-0.35).add(1)), (i, q, dist, at) => {
      const n = kit.fbm(vec2(q.x.mul(1.6).add(i.mul(3.7)).add(now.mul(0.03)), q.y.mul(1.9).add(i)), 3).x;
      const to = pow(max(dot(normalize(at.sub(cameraPosition)), sh.env.sunDir), 0), 4);
      return S.vec4(mix(sh.env.horC, sh.env.sunC, 0.6).mul(to.mul(1.5).add(0.35)), pow(kit.disc(q), 1.5).mul(sstN(0.36, 0.75, n)).mul(sstN(170, 80, dist)).mul(mix(sstN(8, 26, dist), sstN(3, 10, dist), drip)).mul(drip.mul(0.34).add(0.16)).mul(hangs));
    }, { order: 31 });
    // what the fall throws up: heavy water out of both troughs, that rises over the crests, hangs and comes down
    const THROWN = 520;
    const SHEETS = 130;
    const SHEET_S = 2.3; // (a sheet has thinned out after so many seconds, and has no size from then on)
    const age = A2.w;
    const thrown = kit.cards('thrown', THROWN, (i) => {
      const own = kit.lib.h11(i.mul(1.71).add(2)).toVar();
      const to = S.select(i.mod(2).lessThan(0.5), float(1), float(-1));
      const far = kit.lib.h11(i.mul(3.19).add(5)).toVar();
      const z = from.sub(far.mul(far).mul(125)).sub(11);
      const late = z.sub(from).mul(-0.0022).add(kit.lib.h11(i.mul(9.7)).mul(0.1)).toVar(); // (it runs away from you along the crests)
      const t = max(age.sub(late), 0).toVar();
      const x = to.mul(own.mul(own).mul(17).add(9.5).add(t.mul(own.sub(0.45)).mul(14)));
      const up = kit.lib.h11(i.mul(7.3).add(1)).mul(34).add(38).mul(float(1.2).sub(own.mul(0.5)));
      return vec3(kit.line(z).add(x), up.mul(t).sub(t.mul(t).mul(34)).add(3), z);
    }, (i) => mix(pow(kit.lib.h11(i.mul(6.3)), 4).mul(0.75).add(0.1), kit.lib.h11(i.mul(4.4)).mul(3.5).add(3).add(age.mul(5.5)).mul(S.step(age, SHEET_S)), S.step(i, SHEETS)).mul(S.step(0.001, age)), (i, q, dist, at) => {
      const torn = S.step(i, SHEETS + 0.5);
      const n = kit.fbm(q.mul(1.7).add(i.mul(3.7)).add(vec2(0, age.mul(-0.9))), 3).x;
      const body = mix(kit.disc(q), kit.disc(q).mul(sstN(0.36, 0.64, n)), torn);
      const glint = pow(max(dot(normalize(vec3(q, 0.5)), normalize(vec3(0.4, 0.5, 0.8))), 0), 9);
      const to = pow(max(dot(normalize(at.sub(cameraPosition)), sh.env.sunDir), 0), 3);
      // (thin over the way itself: what stands there is seen through it)
      const beside = sstN(4, 15, abs(at.x.sub(kit.line(at.z)))).mul(0.8).add(0.2);
      const water = mix(kit.u.colB, kit.u.colA, sstN(0, 40, at.y));
      const tint = mix(mix(water.mul(1.5), vec3(1), 0.45), sh.env.sunC.mul(1.3), to.mul(0.6).add(0.2)).add(sh.env.horC.mul(0.35)).toVar();
      // (off the ice it is snow, in the snow's colours: lit toward the sun and high up, in its shade low down)
      if (FROZEN) tint.assign(mix(tint, held(S, tones.ramp(to.mul(0.5).add(n.mul(0.7)).add(sstN(0, 34, at.y).mul(0.4)).sub(0.2)).mul(dot(tint, vec3(0.2126, 0.7152, 0.0722)).mul(1.6)), 2.4), mix(B0.z, B1.z, B0.w)));
      return S.vec4(mix(tint.mul(glint.mul(3).add(0.9)), tint.mul(0.8), torn), body.mul(sstN(mix(float(3.4), float(SHEET_S), torn), float(0.9), age)).mul(sstN(5, 14, dist)).mul(mix(float(0.95), beside.mul(0.42), torn)));
    }, { order: 32 });

    const bodies = [];
    if (OPEN) bodies.push(['swell', lampOf(kit, P, low, mix(B0.y, B1.y, B0.w))]);
    if (FROZEN) bodies.push(['ice', platesOf(kit, P, { ...known, share: (gone) => mix(B0.z, B1.z, turned(plates, gone)), size: mix(float(1), B1.w, S.step(0.001, B1.z)) })]);

    // where the way through the water ends stands no bare sky
    const eye = eyeOf(kit, P, now);
    const eyeNow = { high: 1, lean: 0, gate: 0, roof: 1 };
    const eyePlace = [0, 0, 0, 0, 0];

    return {
      objects: [sheet, ...bodies.map(([, mesh]) => mesh), eye.mesh, drops, veil, thrown], place, parts: { sheet, eye: eye.mesh },
      update(frame, s, pulse, song) {
        const { play } = P;
        play.step(song);
        tones?.step(frame.dt ?? 0);
        dyes?.hues.step(frame.dt ?? 0);
        const { pose: p, acts } = play;
        if (P.forms) {
          const [a, b] = [0, 1].map((form) => sharesAt(P, { form }, 0));
          B0.value.set(a[1] * p[K.roof], a[2] * p[K.open], a[3], s.form ?? 0);
          // (what is not there draws no corners: its material is made with the others all the same)
          plates.value = platesTurn(P, s.form ?? 0);
          for (const [name, mesh] of bodies) {
            const k = name === 'ice' ? plates.value : s.form ?? 0;
            mesh.geometry.setDrawRange(0, (P.forms[0] === name && k < 1) || (P.forms[1] === name && k > 0) ? Infinity : 0);
          }
          if (OPEN) low.follow(s.z, frame.dt ?? 0);
          // (from within the tunnel the next waves are all that is seen of the others)
          sheet.count = P.forms[(s.form ?? 0) >= 1 ? 1 : 0] === 'tunnel' && ((s.form ?? 0) >= 1 || !(s.form > 0)) && p[K.roof] > 0.99 ? 3 : 5;
          B1.value.set(b[1] * p[K.roof], b[2] * p[K.open], b[3], sizeOf(P, s));
        }
        // (a shot that goes round the centre piece has the camera itself further on)
        from.value = Math.min(s.z, Number.isFinite(frame.cam?.z) ? frame.cam.z : s.z);
        now.value = play.time;
        A0.value.set(p[K.high], p[K.lean], p[K.gate], p[K.near]);
        for (const name of Object.keys(eyeNow)) eyeNow[name] = p[K[name]];
        eye.step(eyeAt(P, s, from.value, eyeNow, tall(P, 0, from.value - EYE.tube), eyePlace), from.value, song);
        A1.value.set(p[K.wall], p[K.peak], p[K.white], p[K.burn]);
        const falls = acts.drop > 0 && acts.first ? acts.stood : acts.drop > 0 && acts.on === 'fall' ? acts.stood : 99;
        // (the light in the water leaps with the hit)
        if (falls < 2) A1.value.w += 1.3 * Math.exp(-falls / 0.3) * acts.drop;
        A2.value.set(p[K.day], p[K.one], play.hop, falls);
        thrown.count = falls < 3.4 && song.level > 0 ? THROWN : 0;
        for (let i = 0; i < RUNS; i++) runs.array[i].set(from.value - play.runs[i * 4], play.runs[i * 4 + 1], play.runs[i * 4 + 2], play.runs[i * 4 + 3]);
      },
    };
  },
};
export default land;
