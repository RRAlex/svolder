/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What a song puts on top of the scene as it goes on (../proto/arc-plan.js says what, when and how it plays; this file has it drawn, in every place). Everything is made of
// four things, made with the page's first build and never again: threads (whatever is long: light, glass, water, sparks; ../proto/arc-threads.js), pieces (whatever is solid: stone,
// crystal, metal; ../proto/arc-pieces.js), far or small ones with a coarser body, the few great ones that are looked at closely, and the light on the place itself, which the post composite throws
// (../proto/arc-ground.js). ../proto/arc-build.js lays the three great ones, the arches, the columns and the stones; what they are made of the place says, and the music.
//
//   arcLayer(ctx)   the factory; reads `ctx.world` and `ctx.terrain` (where), `ctx.score` (the song), `ctx.hero` (the centre piece), `frame.live` (what is heard), `frame.place` (how far the song is), `frame.known` (what is remembered of it)
//   ctx.arc         the plan, for the checks; `tell()` what is on top now
//   ctx.ballFocus   where the depth of field is to lie while the ball of mirrors is near the eye (./post.js), `{ far, k }`: how far off, and how much of the way; else null
//   THREADS, POINTS, PIECES, GREAT   how much there is of each

import { hashStr, mulberry } from '../rng.js';
import { ASKED } from '../debug.js';
import { crystalSource, growsCrystals } from '../crystals.js';
import { worldKinds } from './beacons.js';
import { createKnown } from '../proto/arc-known.js';
import { ARC, GUEST, NAMES, WAYSIDE, createArc } from '../proto/arc-plan.js';
import { FEET, LAMPS, WAVES, noLamps, setLamp } from '../proto/arc-ground.js';
import { arcAsked } from '../proto/index.js';
import { voicesOf } from '../proto/lights.js';
import { SEA } from '../worlds/sky.js';
import { RADIUS, SPONGE_TUBE } from '../worlds/tunnel-sponge.js';
import { TURN, fitOf, sized } from '../proto/forms.js';
import { amongSongs, moodOf } from '../proto/mood.js';
import { ARCHES, WILD, buildsOf, createBuild } from '../proto/arc-build.js';
import { KIND, PIECE, createPieces } from '../proto/arc-pieces.js';
import { GAS, POINTS, SWARM, THREADS, createThreads } from '../proto/arc-threads.js';
import { createBall } from '../proto/arc-ball-draw.js';
import { clamp, lerp, mod, smooth } from '../num.js';

export { POINTS, THREADS };
export const PIECES = 460;
export const GREAT = 16;

const TAU = Math.PI * 2;

/** The places with nothing under the way that light could fall on. */
const AIRY = new Set(['space', 'sky', 'clouds', 'whirl']);
/** How high the water of a place lies in its own heights, or the lowest it tells of a hole in its clouds, where it is not at nothing; none where all of it is water, or nothing is under it, and
 * there is no shore to choose. */
const WATER = Object.freeze({ arches: 1.25, clouds: 0.35, waves: -Infinity, space: -Infinity, whirl: -Infinity });
/** How much higher than its ground a drawn land says it is, so that the flight keeps clear of it. */
const OVER = Object.freeze({ arches: 1.2, clouds: 1.6, waves: 0.6 });
/** The music that calls for what a thing is made of, and for a form of it (../proto/arc-plan.js `VOICES` has the measures): among several the one that fits it best comes first. */
const FITS = Object.freeze({
  stone: { bass: 1, minor: 0.7 }, metal: { tempo: 0.9, loud: 1 }, book: { tune: 1, bright: 0.3 }, crystal: { bright: 0.9, minor: 0.1 }, rock: { bass: 1, loud: 0.8, dense: 0.2, tempo: 0.4 }, glass: { hum: 0.8, dense: 0.2, tempo: 0.2 }, gyro: { tempo: 0.6, bright: 0.7, tune: 0.6 },
  gas: { hum: 1, dense: 0.6 }, water: { tune: 1, dense: 0.3 }, swarm: { bright: 1, dense: 1 }, stack: { loud: 1 }, fork: { tempo: 0.7 }, rib: { bass: 0.8 }, cluster: { dense: 0.8 },
  round: { hum: 1, minor: 0 }, pointed: { bright: 1, minor: 1 }, horseshoe: { bass: 1, loud: 1 },
  four: { bass: 1, loud: 1 }, six: { bright: 1, dense: 1 }, eight: { tune: 1, hum: 1 },
  rings: { bass: 1, hum: 1 }, along: { tempo: 1, loud: 1 }, tiles: { dense: 1, bright: 1 }, far: { hum: 1, tempo: 0 }, near: { tempo: 1, dense: 1 },
});
/** The shapes of an arch, in the order ../proto/arc-build.js counts them. */
const SHAPES = Object.freeze(['round', 'pointed', 'horseshoe']);
/** The sides a drum of stone or crystal can have. */
const SIDES = Object.freeze(['four', 'six', 'eight']);
/** How a wave runs, as ../proto/arc-ground.js counts it, and the line of the melody: an arc far round in the sky, or near along the way. */
const RUNS = Object.freeze(['rings', 'along', 'tiles']);
const LINES = Object.freeze(['far', 'near']);
/** How far back the bass is kept, seconds, and in how many steps: an arch hears it later the farther it stands. */
const PAST = Object.freeze({ long: 1, many: 90 });
/** The one ball of mirrors in the picture, in half pictures: how much round its middle is left free, how far beside it the ball is at the most, and how large (its radius) at the most. */
const SEEN = Object.freeze({ middle: 0.345, wide: 0.57, most: 0.29 });
/** How far beside the middle it goes at the most to stand clear of the centre piece in a room. */
const ASIDE = 0.62;
/** How much of their light the arches and the columns give up while the wheel of drops (./drops.js) stands in their
 * midst. */
const STEPS_BACK = 0.65;
/** The stones' ring (../proto/arc-build.js `MOONS`), metres: `near` how far off it begins where no centre piece stands, else `behind` of its radii behind its middle (`beside` in a room), `far` how far off that may be,
 * `least` how near it comes in a room; `over` how high its middle is over the ground at the least. `off` how far of the half picture it is drawn to the centre piece at the most, `turn` the
 * seconds it takes to follow the view, `lag` how far behind it stays at the most (a radian); the view is cut when it turns further than `cut` (a cosine) from one picture to the next. */
const RING = Object.freeze({ near: 24, least: 18, behind: 1.05, beside: 0.75, far: 52, off: 0.1, over: 6, turn: 0.35, lag: 0.12, cut: 0.94 });

export const arcLayer = (ctx) => {
  const { T, S, lib, u } = ctx;
  const { uniform } = S;
  const object = new T.Group();
  const word = arcAsked(globalThis.location?.search);
  let known = null;
  const arc = createArc();
  const PX = uniform(0.0015);
  const THICK = uniform(0.006);
  const OPEN = uniform(1);
  const size = new T.Vector2();
  const colours = [0, 1, 2].map(() => new T.Color());
  const sets = [0, 1, 2].map(() => [0, 0, 0]);
  const at = { place: 'ground', seed: 0, still: false, shown: false };
  const st = {
    bass: 0, top: 0.2, low: 0, wave: [], waveN: null, t: 0, dt: 0, held: 0, form: {}, first: new Map(), swing: 0, speed: 0, heard: 0, past: new Float32Array(PAST.many), head: 0, since: 0,
    pic: 0, // the number of the picture
    back: 1, // what the thing that is being drawn keeps of its light
    close: 0, lit: 0, key: 1, lit0: 0, // the ball of mirrors: how near the eye has come to it, the side its light is on, and how far it is over there; the side of the sun as it came
    side: 0, clear: 0, // in a room: which side of the centre piece it keeps to, and how far beside it (half pictures across)
  };
  let made = null;
  let nl = 0;

  // ------------------------------------------------------------------ what draws it
  function make() {
    const share = { PX, THICK, OPEN };
    const threads = createThreads(ctx, share);
    const pieces = createPieces(ctx, { name: 'arc-pieces', most: PIECES, ...share });
    const far = createPieces(ctx, { name: 'arc-far', most: PIECES, around: 12, rings: 2, ...share });
    const great = createPieces(ctx, { name: 'arc-great', most: GREAT, around: 48, rings: 25, ...share });
    const ball = createBall(ctx, share);
    made = { threads, pieces, far, great, ball };
    for (const { mesh } of [threads, pieces, far, great]) object.add(mesh);
    for (const mesh of ball.meshes) object.add(mesh);
  }

  // ------------------------------------------------------------------ how it is put there
  const thread = (...args) => made.threads.thread(...args);
  const hang = (...args) => made.threads.hang(...args);
  /** A small or a far piece has a coarser body (which has no eight sides, and no middle to six). */
  const put = (p) => {
    const { x, y, z } = ctx.camera.position;
    const coarse = p.sides !== 8 && !(p.sides === 6 && p.kind === KIND.metal) && p.kind !== KIND.drop && p.kind !== KIND.rock && p.kind < KIND.mirror && Math.max(p.hx, p.hy, p.hz) < 0.033 * Math.hypot(p.x - x, p.y - y, p.z - z);
    return (coarse ? made.far : made.pieces).put(p);
  };
  const lampsOf = [];
  /** `keeps`: it has its lamp whatever else lights one, so it never blinks (the fewest of them: LAMPS less one). */
  function lamp(x, y, z, reach, c, k, keeps = false) {
    if (k > 0.03) lampsOf.push({ x, y, z, reach, c, k: k * st.back, keeps });
  }
  const feetOf = [];
  const foot = (x, y, z, wide) => { feetOf.push({ x, y, z, wide }); };
  const build = createBuild({ put, thread, lamp, foot, PIECE, KIND });

  /** How the place lies round the way: a room has walls, everything else a ground. */
  const lie = {
    room: false, a: 0, b: 0, free: 1, bold: 1, airy: false, x: (z) => 0, y: (z) => 0, ground: (x, z) => 0, base: (z) => 0, // `base`: what an arch over the way stands on, or hangs round
    wide: 0, high: 0, floats: false, folded: false, round: false, way: (z) => 0, stand: (x, z) => 0, // `wide`, `high`: a room's own half width and height, where the flight's are less; `floats`: whether nothing there ever hides a foot; `folded`: whether the far part of the picture is a mirror of the near; `round`: whether it is a tunnel; `way`: how high the flight goes there, by the land alone; `stand`: what a crystal grows out of, the ground or the top of the clouds itself
    floor: (x, z) => { const y = lie.ground(x, z); return Number.isFinite(y) ? y : -1e4; }, // (the ground of a place that is not ready is no number)
    wet: (x, z) => !lie.room && !ctx.terrain.floorAt && ctx.terrain.height(x, z) <= (WATER[at.place] ?? 0),
  };
  const topOfSea = (x, z) => ctx.terrain.floorAt(x, z) - SEA.puff; // (it is told at the top of its billows: between them it lies so much lower)
  const carvedFloor = (x, z) => lie.y(z) - RADIUS * Math.sqrt(Math.max(1 - ((x - lie.x(z)) / RADIUS) ** 2, 0.1));
  const topOfLand = (x, z) => ctx.terrain.height(x, z, 4) - OVER[at.place];
  /** How high the flight usually goes at a place (../motion.js: the height of a shot, or what it keeps over the land), whatever the eye does now; and what hangs in space, by that. */
  const wayOver = (z) => { const t = ctx.terrain; return (t.flightY?.(z) ?? 0) + Math.max(t.height((t.flightX ?? t.riverX)(z), z) + 3.9, 6); };
  const hung = (x, z) => (ctx.terrain.flightY?.(z) ?? 0) - 3;
  function survey(cam) {
    const t = ctx.terrain;
    const line = t.flightX ?? t.riverX;
    const { tube } = t;
    lie.room = Boolean(tube);
    lie.airy = AIRY.has(at.place);
    lie.folded = at.place === 'mirror';
    if (tube) {
      lie.a = tube.a;
      lie.b = tube.b;
      // (what a tunnel is lined with stands out from its wall, and is bright)
      lie.free = at.place === 'tunnel' ? 0.78 : 1;
      lie.bold = at.place === 'tunnel' ? 1.8 : 1;
      const ax = t.axis?.axisX ?? 0;
      const drawn = ctx.world.place !== null && ctx.world.place !== undefined;
      lie.round = !drawn;
      lie.x = (z) => line(z) + (drawn ? 0 : ax);
      lie.y = drawn ? (z) => t.height(line(z), z) + tube.b * 1.6 : () => t.axis?.axisY ?? cam.y;
      lie.ground = drawn ? (x, z) => lie.y(z) - tube.b * 0.92 : (x, z) => lie.y(z) - tube.b * 0.94 * Math.sqrt(Math.max(1 - ((x - lie.x(z)) / tube.a) ** 2, 0.1));
      // (the flight keeps to the middle of a carved tunnel: its wall is farther off)
      const carved = tube === SPONGE_TUBE;
      lie.wide = carved ? RADIUS : tube.a;
      lie.high = carved ? RADIUS : tube.b;
      lie.way = lie.y;
      lie.stand = carved ? carvedFloor : lie.ground;
      lie.floats = carved; // (it is drawn behind everything)
    } else {
      lie.x = line;
      lie.y = () => cam.y;
      lie.ground = lie.airy ? (x, z) => (t.flightY?.(z) ?? 0) + st.held - 9 : (x, z) => (t.floorAt ? t.floorAt(x, z) : Math.max(t.height(x, z), 0));
      const flown = (z) => (t.flightY ? t.flightY(z) + st.held : cam.y);
      lie.way = wayOver;
      lie.stand = lie.airy && t.floorAt ? topOfSea : OVER[at.place] ? topOfLand : lie.airy ? hung : lie.ground;
      lie.floats = lie.stand === hung;
      lie.base = lie.airy ? flown : (z) => Math.max(lie.ground(line(z), z), flown(z) - ARCHES.wide * 0.72);
    }
  }

  const fitted = (name) => {
    const mood = ctx.score.heard;
    const words = name.split('-');
    return words.reduce((sum, w) => sum + (mood ? fitOf(FITS[w], mood) : 0.5), 0) / words.length;
  };
  const fittest = (list) => list.reduce((a, b) => (fitted(b) > fitted(a) ? b : a));
  /** A thing's three builds where the visit's crystals are not the song's: in a crystal build's place the one the music fits best of those the thing has not. (The
   * stones have enough without it.) */
  function bareOf(builds) {
    return builds.map((name) => {
      if (!name.includes('crystal')) return name;
      const all = name === 'crystal' ? ['water', 'swarm', 'stone', 'metal'] : ['stack-stone', 'stack-metal', 'rib-stone', 'rib-metal', 'fork-stone', 'fork-metal'];
      const spare = all.filter((other) => !builds.includes(other));
      return fittest(spare.length ? spare : builds.filter((other) => !other.includes('crystal')));
    });
  }
  /**
   * Which of `list` a visit begins with, chosen as `key` is first drawn and kept: the one that fits the music as it is heard then. The seed's own (`st.form[key]`) is
   * ahead by as much as two forms of a place may be apart and still fit alike (./forms.js `TURN`), so it only parts those.
   */
  function firstOf(key, list) {
    let first = st.first.get(key);
    if (first === undefined) {
      let most = -1;
      list.forEach((name, i) => {
        const v = fitted(name) + (i === st.form[key] % list.length ? TURN.alike : 0);
        if (v > most) { most = v; first = i; }
      });
      st.first.set(key, first);
    }
    return first;
  }
  /** What the splinters are where a visit's crystals are not the song's: stone or metal, whichever the music calls for. */
  const plain = () => fittest(['stone', 'metal']);
  /** Whether this visit's crystals are the song's (../crystals.js): read once a visit, so nothing changes what it is made of on the way. */
  function crystalsOf(frame, z) {
    const pillars = !ctx.world.off.includes('beacons') && worldKinds(at.seed, frame.director?.world ?? 0).includes(0);
    return Boolean(asked) || (crystalSource(at.seed, at.place, pillars) === 'arc' && !growsCrystals(ctx.terrain, z - 60));
  }
  /** Which of its builds a thing has: the first as above, then the next with every new form. */
  const buildOf = (x, builds) => {
    const list = st.crystals ? builds : builds.includes('rock') ? builds.filter((name) => name !== 'crystal') : bareOf(builds);
    return list[(firstOf(x.voice, list) + x.step) % list.length];
  };
  /** What the song decides of its crystals (../proto/arc-build.js `WILD.by`), as it is heard when they are first drawn, and kept for the visit; the seed parts only what is alike. */
  const wildOf = () => (st.wild ??= sized(WILD.by, amongSongs(moodOf(ctx.score, at.seed)), mulberry(hashStr(`wild:${at.seed}`)), {}, { loose: TURN.alike }));
  /** The bass as it was `back` seconds ago. */
  const bassAt = (back) => {
    const at = clamp((back - st.since) / PAST.long * PAST.many + 1, 0, PAST.many - 1.001);
    if (back <= st.since) return st.heard;
    const i = Math.floor(at);
    const of = (k) => st.past[mod(st.head - k, PAST.many)];
    return lerp(of(Math.max(i - 1, 0)), of(i), at - i);
  };

  /** How a thing plays now: `n` the number of its hit, `since` the beats since, `k` how strong. In unison all go with the beat, after it they take turns. */
  function hitOf(name, i, score) {
    const { pos } = score;
    const beat = Math.floor(pos);
    if (arc.unison) return { n: beat, since: pos - beat, k: 1 };
    if (arc.answer) { const mine = mod(beat, 2) === i % 2 ? beat : beat - 1; return { n: mine, since: pos - mine, k: 1 }; }
    const list = { waves: score.kicks, rows: score.snares, sparks: score.hats }[name];
    if (list) { const h = list.find((x) => x.age >= 0); return h ? { n: h.n, since: h.age * score.bps, k: h.amp } : { n: 0, since: 99, k: 0 }; }
    const bar = Math.floor(pos / 4);
    return { n: bar, since: pos - bar * 4, k: score.beat };
  }

  const draw = {
    waves(x, c, d, hit, come, cam, score, un) {
      const centre = ctx.hero?.at?.size > 0 ? ctx.hero.at : null;
      const form = lie.room ? 1 : (firstOf('waves', RUNS) + x.step) % 3;
      const far = lie.room ? 46 : 78;
      const speed = far; // (a wave along the way is at the eye when the next beat falls)
      if (st.waveN !== hit.n && hit.k > 0) {
        st.waveN = hit.n;
        const z = form === 1 ? cam.z - far : centre?.z ?? cam.z - 26;
        st.wave.unshift({ born: score.pos - hit.since, x: form === 1 ? lie.x(z) : centre?.x ?? lie.x(z), z, k: hit.k, i: hit.n });
        st.wave.length = Math.min(st.wave.length, WAVES);
      }
      const last = st.wave[0];
      if (!last) return;
      if (lie.airy || !un) {
        // nothing to run over: hoops of light come down the way, one with each kick
        for (const w of st.wave) {
          const age = score.pos - w.born;
          const z = cam.z - far * (1.1 - age);
          const k = clamp(1.4 - age) * w.k * come * smooth(age * 6);
          if (k <= 0.02 || z > cam.z - 2) continue;
          const c1 = w.i % 2 ? d : c;
          const r = 15 + age * 5;
          const mx = lie.x(z);
          const sparks = form !== 1;
          for (const q of [0, 1]) {
            const wide = r + q * 1.8;
            thread(47, 0.16, (t, o) => {
              const a = t * TAU + q * 0.3;
              const bite = 0.55 + 0.45 * Math.cos(a * (3 + q) + w.i);
              o[0] = mx + Math.cos(a) * wide; o[1] = cam.y + Math.sin(a) * wide * 0.8; o[2] = z - q * 2.5 + Math.sin(a * 5 + st.t * 3) * 0.3; o[3] = sparks ? 2.2 - q * 0.6 : q ? 0.45 : 0.8;
              o[4] = c1.r; o[5] = c1.g; o[6] = c1.b; o[7] = k * bite * 1.5;
            }, sparks ? SWARM : GAS, (TAU * wide) / 47);
          }
        }
        return;
      }
      // (the front is told from where the newest wave starts: the older ones are ahead of it by what the eye has flown)
      un.arcFrom.value.set(last.x, 0, last.z, form);
      un.arcWaveHow.value.set(form === 1 ? 1 / 27 : 1 / 22, form === 1 ? 1 / 2.4 : 1 / 1.5, 0, 0);
      st.wave.forEach((w, i) => {
        const age = score.pos - w.born;
        const c1 = x.step > 0 && w.i % 2 ? d : c;
        const run = age * speed + (form === 1 ? w.z - last.z : 0);
        un.arcRun.value.setComponent(i, run);
        un.arcWaveK.value.setComponent(i, clamp(1.75 - age) * smooth(age * 8 + 0.4) * w.k * come * 1.5);
        un.arcWaveC[i].value.set(c1.r, c1.g, c1.b);
      });
    },

    rows(x, c, d, hit, come, cam, score) {
      const { rows } = buildsOf(at.place, lie.room);
      const which = buildOf(x, rows);
      const gone = (x.left ?? null) === null ? 0 : clamp((score.pos - x.left) / WAYSIDE.go);
      build.rows({
        build: which, sides: [4, 6, 8][firstOf('sides', SIDES)], lie, cam, come, gone, t: st.t, pic: st.pic, dt: st.dt,
        colours: [c, d, colours[2]], hit, both: arc.unison ? 1 : 0, joined: x.step % 2 === 1, calm: st.calm,
        crystals: st.crystals, wild: which === 'cluster-crystal' ? wildOf() : null,
      });
    },

    sparks(x, c, d, hit, come, cam, score, un) {
      // (a soft hat is a hat too; and they come all alight, for a bar)
      const first = Math.exp(-Math.max(score.pos - x.came, 0) / 2.5);
      const k = Math.exp(-hit.since * 2.6) * Math.max(hit.k, hit.since < 9 ? 0.65 : 0) * come;
      if (lie.airy || lie.room || !un) {
        // splinters that hang in the air, others with each hat: crystal where the visit's crystals are these, else chips of stone or metal
        const n = lie.room ? 15 : 17;
        const gap = lie.room ? 5.2 : 10;
        const bare = st.crystals ? null : plain() === 'metal' ? KIND.metal : KIND.stone;
        for (let i = 0; i < n; i++) {
          const cell = Math.floor(cam.z / gap) - i - 1;
          const r = (q) => mod(Math.sin(cell * 7.13 + q * 3.7) * 911.7, 1);
          const on = mod(Math.sin((cell + 40) * 3.1 + hit.n * 5.7) * 517.3, 1) < 0.45 ? 1 : 0;
          const z = (cell + r(6) * 0.8) * gap;
          const side = r(1) < 0.5 ? -1 : 1;
          const c1 = r(5) < 0.6 ? c : d;
          const e = (on * k * 1.7 + 0.1 + first * 0.9) * come;
          const size = (lie.room ? 0.15 + r(4) * 0.16 : 0.42 + r(4) * 0.6) * smooth(come * 3) * (1 + on * k * 0.35);
          Object.assign(splinter, PIECE);
          splinter.x = lie.x(z) + side * (lie.room ? lie.a * (0.26 + r(2) * 0.56) : 5 + r(2) * 22);
          splinter.y = (lie.room ? lie.y(z) + (r(3) - 0.42) * lie.b * 1.25 : cam.y - 9 + r(3) * 22) + Math.sin(st.t * (0.5 + r(4) * 0.5) + r(7) * 9) * (lie.room ? 0.14 : 0.4);
          splinter.z = z;
          const w = st.t * (0.3 + r(8) * 0.5) + r(9) * 9;
          const lean = 0.12 + r(3) * 0.2;
          splinter.qx = Math.sin(lean) * Math.cos(w); splinter.qy = Math.cos(lean) * Math.sin(w); splinter.qz = Math.sin(lean) * Math.sin(w); splinter.qw = Math.cos(lean) * Math.cos(w);
          splinter.hx = splinter.hz = size; splinter.hy = size * (2.3 + r(2) * 1.2);
          Object.assign(splinter, { own: r(5), kind: KIND.crystal, sides: 6, tip: 0.42, foot: 0.5, bevel: size * 0.06, r: c1.r, g: c1.g, b: c1.b, heart: e * 1.5, seam: 0 });
          if (bare !== null) Object.assign(splinter, { kind: bare, heart: 0, seam: e * 1.2, up: e * 0.6, down: e * 0.6 });
          put(splinter);
        }
        if (!lie.room || !un) return;
      }
      un.arcDots.value.set(x.step % 2 ? 1.35 : 1.8, x.step % 2 ? 0.55 : 0.45, k * 4.6, (0.6 + first * 3) * come);
      un.arcSeed.value = mod(hit.n, 97);
      un.arcDotA.value.set(c.r, c.g, c.b);
      un.arcDotB.value.set(d.r, d.g, d.b);
    },

    bows(x, c, d, hit, come, cam) {
      const { arches } = buildsOf(at.place, lie.room);
      build.arches({
        build: buildOf(x, arches), shape: firstOf('shape', SHAPES), lie, cam, come, t: st.t, pic: st.pic, dt: st.dt,
        colours: [c, d, colours[2]], bass: bassAt, swing: clamp(st.swing - st.heard + 0.25, -0.8, 0.8), calm: st.calm,
      });
    },

    tune(x, c, d, hit, come, cam, score) {
      const form = (firstOf('tune', LINES) + x.step) % 2;
      const flash = arc.unison || arc.answer ? Math.exp(-hit.since * 2) : 0;
      const many = 1 + Math.min(x.step, 2);
      const middle = lie.x(cam.z - 40);
      for (let q = 0; q < many; q++) {
        const c1 = q % 2 ? d : c;
        const point = (t, o) => {
          // the newest note is at its head; it goes back over two bars and a half
          const heard = score.tune.at(t * 9 + q * 0.75, 0.35);
          const k = come * (0.24 + heard.k * 1.7 + flash * 0.8) * smooth((1 - t) * 3) * (q ? 0.7 : 1) * (t < 0.05 ? 1.6 : 1);
          const thick = smooth(t * 30 + 0.25) * smooth((1 - t) * 8) * (1 + heard.k * 0.35) * (q ? 0.65 : 1);
          if (lie.room) {
            const z = cam.z - 40 + t * 44;
            o[0] = lie.x(z) + Math.sin(t * 5 + st.t * 0.4 + q) * lie.a * 0.28 + (q ? (q % 2 ? 1.4 : -1.4) : 0); o[1] = lie.y(z) + lie.b * (0.1 + heard.y * 0.6); o[2] = z; o[3] = Math.max(0.2, lie.a * 0.036) * thick;
          } else if (form === 0) {
            const a = (t - 0.5) * 1.75;
            const z = cam.z - 62 * Math.cos(a);
            o[0] = middle - Math.sin(a) * 74; o[1] = cam.y + 5 + heard.y * 34 + q * 3; o[2] = z; o[3] = 1.35 * thick;
          } else {
            const z = cam.z - 84 + t * 82;
            o[0] = lie.x(z) + Math.sin(t * 4.2 + st.t * 0.3 + q * 0.5) * 11 + q * 2.4; o[1] = cam.y + 3 + heard.y * 19; o[2] = z; o[3] = 0.62 * thick;
          }
          o[4] = c1.r; o[5] = c1.g; o[6] = c1.b; o[7] = k;
        };
        thread(47, 0.4, point, GAS, lie.room || form ? 1.9 : 2.8);
        if (q < 2) hang((lie.room ? lie.b * 0.55 : form ? 8 : 17) * (q ? 0.7 : 1), 0.9);
      }
    },

    moons(x, c, d, hit, come, cam, score) {
      const { moons } = buildsOf(at.place, lie.room);
      arc.ring = x.body ?? buildOf(x, moons);
      const g = ringOf(cam);
      const list = [c, d, colours[2]];
      if (arc.ring === 'mirror') {
        // (in a room it is a speck so far off, so it comes to the eye; as it arrives it is there at once)
        const goal = clamp(arc.close ?? (lie.room ? 1 : 0));
        st.close = st.lit0 ? st.close + (goal - st.close) * (1 - Math.exp(-st.dt / 1.2)) : goal;
        g.close = st.close;
        // (the side of the sun is known before its first picture: it stands away from it from there on)
        const { value: sun } = ctx.shading.env.sunDir;
        st.lit0 ||= sun.x * g.rx + sun.z * g.rz < 0 ? -1 : 1;
        playBall(x, score);
      }
      build.moons({
        build: arc.ring, lie, come, t: st.t, colours: list, hit, kick: hitOf('waves', 0, score), beat: score.pos, bass: st.bass,
        ring: g, many: 3 + (x.step % 2) * 2, first: Math.exp(-Math.max(score.pos - x.came, 0) / 2.5),
        skin: (px, py, pz, r, turned) => skinned(px, py, pz, r, turned, g, list, come),
        // (the rows that play lie before the eye; while the song rises the ball leans back and its rings are open to it)
        ...(arc.ring === 'mirror' ? { left: st.lit0 > 0, inside, faces: 0.85 * (1 - smooth(made.ball.play.rise * 1.6)) } : null),
      }, made.great.put);
    },
  };
  /** What the ball of mirrors hears: the song's loop where one is known (../tsl/pattern.js), else the hits as they come; and the bass. */
  const ears = Array.from({ length: 4 }, () => ({ n: 0, ago: [], amp: [] }));
  function playBall(x, score) {
    const loop = ctx.pattern;
    const voices = loop?.known > 0 ? loop.voices : ears;
    if (voices === ears) {
      [score.kicks, score.snares, score.hats].forEach((hits, v) => {
        const ear = ears[v];
        ear.n = Math.min(hits?.length ?? 0, 6);
        for (let i = 0; i < ear.n; i++) { ear.ago[i] = hits[i].age * score.bps; ear.amp[i] = hits[i].amp; }
      });
    }
    const drop = score.drop?.no ? { no: score.drop.no, ago: score.pos - score.drop.pos } : null;
    made.ball.play.step({
      pos: score.pos, voices, bass: st.bass, near: Math.max(st.close, lie.room ? 0.8 : 0), build: score.part === 'build' ? score.build : null, rest: score.rest, drop, calm: st.calm,
      age: score.pos - x.came, left: (x.left ?? null) === null ? null : score.pos - x.left,
    });
  }
  /** Where the one ball of mirrors is in the picture: the middle (`SEEN.middle` of each half) is the centre piece's own, and however the eye turns it goes round that, no farther out than `SEEN.wide` across
   * and with its head in the picture. In a room it is where the walls let it be, and near the eye it has the middle too. What comes back is its size: never more than `SEEN.most` of half the height. */
  function inside(p, r) {
    const { camera } = ctx;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const aspect = camera.aspect || 1.78; // (a picture without width for a moment is taken for a usual one)
    spot.set(p.x, p.y, p.z).sub(camera.position);
    const far = spot.length();
    spot.applyQuaternion(lens0.copy(camera.quaternion).invert());
    const deep = Math.max(-spot.z, far * 0.4);
    let [x, y] = [spot.x / (deep * tan * aspect), spot.y / (deep * tan)];
    const most = Math.min(lerp(SEEN.most, 0.5, smooth(st.close)), 0.36 * aspect); // (a narrow picture holds it whole)
    const size = Math.min(r / (deep * tan), most);
    if (lie.room && !(st.close > 0.02)) return size * deep * tan;
    const head = Math.max(1 - size, 0.2);
    if (st.close > 0.02) {
      const draw = (v, to) => to * Math.tanh(v / to);
      x = draw(x, SEEN.wide); y = draw(y, head);
      if (lie.room) x = beside(x, size, tan, aspect);
    } else {
      const inner = [Math.min(SEEN.middle + size / aspect, SEEN.wide - 0.04), SEEN.middle + size];
      const outer = [SEEN.wide, Math.max(head, inner[1] + 0.05)];
      const to = Math.atan2(y / inner[1], x / inner[0]);
      const turns = mod(to - ring.round + Math.PI, Math.PI * 2) - Math.PI;
      const way = (ring.round = ring.seen ? ring.round + clamp(turns, -5 * st.dt, 5 * st.dt) : to);
      const [ex, ey] = [Math.cos(way) * inner[0], Math.sin(way) * inner[1]];
      const edge = (box) => Math.min(box[0] / Math.max(Math.abs(ex), 1e-4), box[1] / Math.max(Math.abs(ey), 1e-4));
      const [least, last0] = [edge(inner), edge(outer)];
      const [mid, half] = [(least + last0) / 2, (last0 - least) / 2];
      const out = mid + half * Math.tanh((Math.hypot(x, y) / Math.hypot(ex, ey) - mid) / half);
      x = ex * out; y = ey * out;
    }
    ring.seen = true;
    spot.set(x * tan * aspect, y * tan, -1).normalize();
    const on = -spot.z * far;
    spot.multiplyScalar(far).applyQuaternion(camera.quaternion).add(camera.position);
    const large = Math.min(r, most * on * tan);
    p.x = spot.x; p.z = spot.z;
    p.y = lie.room || lie.airy ? spot.y : Math.max(spot.y, lie.floor(p.x, p.z) + large * 1.12);
    return large;
  }
  const lens0 = new T.Quaternion();
  /** Near the eye in a room it stays on one side of the centre piece and clear of it: the piece is to be seen whole. */
  function beside(x, size, tan, aspect) {
    const h = ctx.hero?.at;
    if (!(h?.size > 0)) return x;
    const { camera } = ctx;
    spot.set(h.x, h.y, h.z).sub(camera.position).applyQuaternion(lens0.copy(camera.quaternion).invert());
    if (!(spot.z < -0.1)) return x;
    const deep = -spot.z * tan;
    const at = spot.x / (deep * aspect);
    // (the piece leaps at every kick: it makes room at once and comes back slowly)
    const need = (h.size / deep + size) / aspect + 0.02;
    st.clear = need > st.clear ? need : st.clear + (need - st.clear) * (1 - Math.exp(-st.dt / 2));
    st.side ||= Math.abs(at) > 0.06 ? -Math.sign(at) : Math.sign(x) || 1;
    return st.side * Math.min(Math.max(st.side * x, st.side * at + st.clear), ASIDE);
  }
  /** Where the ball of mirrors is in the picture (-1 to 1, twice), how large (its radius, in half pictures) and what its mirrors do, for the checks. */
  function ballNow() {
    if (!made?.ball.count) return null;
    const { at, r } = made.ball.uniforms;
    spot.copy(at.value).applyMatrix4(ctx.camera.matrixWorldInverse);
    const far = -spot.z;
    const size = r.value / (far * Math.tan((ctx.camera.fov * Math.PI) / 360));
    spot.copy(at.value).project(ctx.camera);
    const { lift, flash, level, rise } = made.ball.play;
    return { x: spot.x, y: spot.y, far, size, lift: [...lift], flash, rise, lit: Math.max(...level) };
  }
  /** Its skin and its two lights: a hard one from the side the sun is on, high and a little before it, and a thin one from behind on the other. */
  function skinned(x, y, z, r, turned, g, colours3, come) {
    const { sunDir } = ctx.shading.env;
    const sun = sunDir.value.x * g.rx + sunDir.value.z * g.rz;
    if (st.lit === 0 || Math.abs(sun) > 0.3) st.lit = sun < 0 ? -1 : 1; // (it changes its side only when the sun is well over on the other)
    st.key += (st.lit - st.key) * (ring.set ? 1 - Math.exp(-st.dt / 0.8) : 1);
    const way = (across, high, on) => {
      const v = [g.rx * across + g.ux * high + g.dx * on, g.uy * high + g.dy * on, g.rz * across + g.uz * high + g.dz * on];
      const l = Math.hypot(...v) || 1;
      return v.map((c) => c / l);
    };
    // (the way from the eye to it, and how far that is from the middle of the picture)
    spot.set(x - g.x, y - g.y, z - g.z);
    const focus = spot.length();
    spot.divideScalar(focus || 1);
    view.set(0, 0, -1).applyQuaternion(ctx.camera.quaternion);
    const on = clamp(spot.dot(view), 0.5, 1);
    view.addScaledVector(spot, -on);
    view.setLength(view.length() > 1e-4 ? Math.sqrt(1 - on) : 0);
    const lens = [view.x, view.y, view.z];
    made.ball.put({
      x, y, z, r, q: [turned.qx, turned.qy, turned.qz, turned.qw], colours: colours3, come, time: st.t, light: u.light?.value ?? 1,
      key: way(st.key * 0.8, 0.5, -0.34), rim: way(-st.key * 0.55, 0.24, 0.8), wind: [-g.dx * 0.8, -g.dy * 0.8 + 0.08, -g.dz * 0.8],
      focus, lens,
    });
    return lens;
  }
  const splinter = { ...PIECE };

  // The stones' ring lies round the middle of the picture, drawn a little to where the centre piece stands, and begins behind it; without one, in the air ahead. It follows the view as something
  // heavy does; where the picture is cut it is there at once.
  const ring = { set: false, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: -1, rx: 1, rz: 0, ux: 0, uy: 1, uz: 0, near: RING.near, lens: 0.55, now: 0.55, aspect: 1.78, lift: 0, round: 0, seen: false };
  const view = new T.Vector3();
  const last = new T.Vector3(0, 0, -1); // the view of the picture before
  const spot = new T.Vector3();
  /** How much of the way a thing goes that takes `s` seconds for the most of it. */
  const by = (s) => (ring.set ? 1 - Math.exp(-st.dt / s) : 1);
  function ringOf(cam) {
    const { camera, hero } = ctx;
    const lens = Math.tan((camera.fov * Math.PI) / 360);
    view.set(0, 0, -1).applyQuaternion(camera.quaternion);
    // (looking down it stays above the ground)
    let near = view.y < -0.05 && !lie.room ? clamp(((camera.position.y - lie.floor(cam.x, cam.z)) / -view.y) * 0.7, 9, RING.near) : RING.near;
    const at = hero?.at?.size > 0 ? hero.at : null;
    let k = 0;
    if (at) {
      spot.set(at.x, at.y, at.z).sub(camera.position);
      const far = spot.length();
      const along = spot.dot(view);
      // (none where it is behind the eye, far to the side, far off or hardly there)
      k = smooth((along / far - 0.55) / 0.25) * smooth((RING.far - far) / 8) * clamp(at.size);
      // (a room has no place for a ring that is wide enough to be seen far behind it: there it lies as near behind it as it may, close by the walls)
      near = lerp(near, lie.room ? Math.max(far + at.size * RING.beside, RING.least) : Math.max(near, far + at.size * RING.behind), k);
      if (k > 0) {
        spot.multiplyScalar(1 / along).sub(view);
        spot.multiplyScalar((k * RING.off * lens) / (RING.off * lens + spot.length()));
      }
    }
    if (k > 0) spot.add(view).normalize(); else spot.copy(view);
    if (last.dot(view) < RING.cut) ring.set = false;
    if (!ring.set) ring.seen = false;
    last.copy(view);
    const behind = Math.acos(clamp(ring.dx * spot.x + ring.dy * spot.y + ring.dz * spot.z, -1, 1));
    const turn = Math.max(by(RING.turn), 1 - RING.lag / Math.max(behind, RING.lag));
    spot.set(lerp(ring.dx, spot.x, turn), lerp(ring.dy, spot.y, turn), lerp(ring.dz, spot.z, turn)).normalize();
    ring.dx = spot.x; ring.dy = spot.y; ring.dz = spot.z;
    const level = Math.hypot(spot.x, spot.z);
    if (level > 0.05) { ring.rx = -spot.z / level; ring.rz = spot.x / level; }
    ring.ux = -ring.rz * spot.y; ring.uy = ring.rz * spot.x - ring.rx * spot.z; ring.uz = ring.rx * spot.y;
    // (it makes room at once and comes back slowly: the centre piece leaps at every kick)
    ring.near = lerp(ring.near, near, by(near > ring.near ? 0.2 : 2));
    ring.lens = lerp(ring.lens, lens, by(0.35));
    ring.now = lens;
    ring.x = camera.position.x; ring.y = camera.position.y; ring.z = camera.position.z;
    ring.aspect = Math.min(camera.aspect || 1.78, 2.4);
    // (its middle stays over the ground, however far down the view looks)
    const far = ring.near * 1.4;
    const under = lie.room || lie.airy ? 0 : Math.max(lie.floor(ring.x + ring.dx * far, ring.z + ring.dz * far) + RING.over - ring.y - ring.dy * far, 0);
    ring.lift = lerp(ring.lift, under, by(0.6));
    ring.set = true;
    return ring;
  }

  /** The bass as the arches hear it: with the beat where all play as one; and how they ring after it, as a spring does. */
  function listen(dt, hit) {
    const with_ = Math.exp(-Math.max(hit.since, 0) * 1.6);
    st.heard = arc.unison ? Math.max(st.bass, with_) : arc.answer ? Math.max(st.bass * 0.7, with_) : st.bass;
    st.since += dt;
    const step = PAST.long / PAST.many;
    for (let i = 0; st.since >= step && i < PAST.many; i++) { st.since -= step; st.head = (st.head + 1) % PAST.many; st.past[st.head] = st.heard; }
    for (let left = Math.min(dt, 0.1); left > 0; left -= 0.008) {
      const h = Math.min(left, 0.008);
      st.speed += ((st.heard - 0.25 - st.swing) * 300 - st.speed * 5) * h;
      st.swing += st.speed * h;
    }
    st.swing = clamp(st.swing, -1, 1.4);
  }

  // ------------------------------------------------------------------ the frame
  const ground = () => ctx.air?.uniforms ?? null;
  function rest() {
    ctx.ballFocus = null;
    if (made) for (const x of Object.values(made)) { x.begin(); x.end(); }
    const un = ground();
    if (un?.arcOn) un.arcOn.value = 0;
  }
  const right = new T.Vector3();
  const up = new T.Vector3();
  const fwd = new T.Vector3();
  function aim(un, camera) {
    camera.matrixWorld.extractBasis(right, up, fwd);
    const k = Math.tan((camera.fov * Math.PI) / 360);
    un.arcEye.value.setFromMatrixPosition(camera.matrixWorld);
    un.arcX.value.copy(right).multiplyScalar(2 * k * camera.aspect);
    un.arcY.value.copy(up).multiplyScalar(-2 * k);
    un.arcZ.value.copy(fwd).negate().addScaledVector(un.arcX.value, -0.5).addScaledVector(un.arcY.value, -0.5);
    un.arcPx.value = k * 0.0022; // about a pixel at 900 lines
  }
  /** What the address asks to stand there for good: `[{ voice, step }]`, null when the song decides. */
  const asked = !word || word.on ? null : (word.all ? NAMES : [word.voice]).filter(Boolean).map((v) => ({ voice: v, step: word.step, body: word.body, came: -99, key: 0, front: true }));

  return {
    name: 'arc', group: 'air', object,
    build(seed, still) {
      if (!made && !word?.off) make();
      rest();
      ring.set = false;
      st.lit0 = 0;
      st.side = 0;
      st.clear = 0;
      at.place = ctx.world.place ?? ctx.world.kind;
      at.seed = seed;
      at.still = still;
      st.crystals = null;
      st.wild = null;
      st.wave = [];
      st.waveN = null;
      const h = hashStr(`arc:${seed}\u0000${at.place}`);
      st.form = Object.fromEntries([...NAMES, 'shape', 'sides'].map((name, i) => [name, (h >>> (i * 4)) & 15]));
      st.first.clear();
      build.reset(h % 997);
      ctx.arc = Object.assign(arc, { ball: ballNow, tell: () => ({ no: known?.out.no ?? 0, key: known?.out.key ?? 0, back: known?.out.back ?? false, known: known?.tell() ?? null, on: arc.things.map((x) => `${x.voice}${x.step ? `+${x.step}` : ''}${x.front ? '*' : ''}${(x.left ?? null) === null ? '' : ' (away)'}`), unison: arc.unison, answer: arc.answer, place: at.place }) });
    },
    update(frame) {
      const { score } = ctx;
      st.pic++; // (also a picture in which nothing is on top)
      if (word?.off || !made || !score) return;
      const live = frame.live ?? null;
      const played = frame.place ?? null;
      known ??= frame.known ?? createKnown();
      const p = known.step({ bands: live?.bands ?? null, loud: live?.raw?.loud ?? 0, events: frame.events ?? live?.events ?? [], score, song: live?.song ?? null, place: played, track: frame.track ?? null, had: arc.kept, guest: arc.visit });
      if (known.drop !== null) score.tellDrop(known.drop);
      arc.step({ parts: p, score, seed: hashStr(`song:${score.songs}:${frame.track?.headline ?? ''}`) % 1000, at: played?.at ?? null, length: played?.length ?? null, count: known.count, guest: known.guest, call: ctx.calls?.ball === true });
      arc.ring = null; // the body of the ring on the picture (../seen.js)
      const things = asked ?? arc.things;
      if (!things.some((x) => x.voice === GUEST.voice)) { ring.set = false; st.lit0 = 0; st.side = 0; st.clear = 0; } // (it begins where the view is when they come again)
      if (!things.length || !(score.level > 0)) { rest(); return; }
      const un = ground();
      const cam = frame.cam;
      st.crystals ??= crystalsOf(frame, cam.z);
      const dt = Math.max(frame.dt ?? 0, 0);
      st.t = frame.u?.time ?? 0;
      st.dt = dt;
      st.held += ((cam.y - (ctx.terrain.flightY?.(cam.z) ?? 0)) - st.held) * (1 - Math.exp(-dt / 1.5));
      const bass = live?.bands?.left ? (() => { let v = 0; for (let i = 0; i < 40; i++) v += Math.max(live.bands.left[i], live.bands.right[i]) / 40; return v; })() : 0;
      // (between the least and the most of the last bars: a bass that only hums still moves)
      st.top = Math.max(st.top - dt * 0.012, bass, 0.2);
      st.low = Math.min(st.low + dt * 0.03, bass, st.top - 0.12);
      const now = clamp((bass - st.low) / (st.top - st.low) * 1.15) * smooth(bass / 0.25) * (score.quiet ? 0 : 1);
      st.bass += (now - st.bass) * (1 - Math.exp(-dt / (now > st.bass ? 0.03 : 0.16)));
      survey(cam);
      voicesOf(T, lib.field.colours, colours, sets);
      for (const c of colours) c.setRGB(Math.max(c.r, 0), Math.max(c.g, 0), Math.max(c.b, 0)); // (a very full colour has less than none of another)
      ctx.gpu.renderer.getDrawingBufferSize(size);
      PX.value = (2 * Math.tan((ctx.camera.fov * Math.PI) / 360)) / Math.max(size.y, 1);
      THICK.value = lie.room ? 0.012 : at.place === 'underwater' || at.place === 'sea2' ? 0.012 : 0.0045;
      OPEN.value = lie.room || at.place === 'space' ? 0 : 1;
      nl = 0; lampsOf.length = 0; feetOf.length = 0;
      for (const x of Object.values(made)) x.begin();
      const calm = score.level < 1 ? 0.55 : 1;
      st.calm = calm;
      const low = things.findIndex((x) => x.voice === 'bows');
      if (low >= 0) listen(dt, hitOf('bows', low, score));
      if (un?.arcOn) { un.arcDots.value.y = 0; un.arcWaveK.value.set(0, 0, 0); noLamps(un); }
      things.forEach((x, n) => {
        // (the guest changes nobody's colour and nobody's turn; it grows out of nothing and goes into it, and so do the
        // columns, who keep their turn while they are away)
        const guest = x.voice === GUEST.voice && !asked;
        const wayside = x.voice === WAYSIDE.voice;
        if (wayside && (x.left ?? null) !== null && score.pos - x.left >= WAYSIDE.go) return;
        const i = guest ? ARC.full : n;
        const age = score.pos - x.came;
        const goes = guest && (x.left ?? null) !== null ? 1 - smooth((score.pos - x.left) / GUEST.go) : 1;
        const come = smooth(clamp(age / 1.5 + (guest || wayside ? 0 : 0.15))) * goes * calm;
        const hit = hitOf(x.voice, i, score);
        // it comes with a flash of its own, and stands in front while the part plays that brought it
        const k = (x.front ? 1.2 : 1) * (1 + 0.8 * Math.exp(-Math.max(age, 0) / 1.5));
        hit.k = Math.min(hit.k, 1) * k;
        // (while the wheel of drops is there, what stands round the middle steps back in light)
        st.back = x.voice === 'bows' || wayside ? 1 - STEPS_BACK * (ctx.wheel ?? 0) : 1;
        hit.k *= st.back;
        if (st.back < 1) for (const q of colours) q.multiplyScalar(st.back);
        draw[x.voice](x, colours[i % 3], colours[(i + 1) % 3], hit, come, cam, score, un?.arcOn ? un : null);
        if (st.back < 1) for (const q of colours) q.multiplyScalar(1 / st.back);
        st.back = 1;
      });
      lampsOf.sort((a, b) => b.keeps - a.keeps || (a.keeps ? 0 : b.k - a.k));
      if (un?.arcOn) {
        for (; nl < Math.min(LAMPS, lampsOf.length); nl++) { const l = lampsOf[nl]; setLamp(un, nl, l, l.reach, l.c.r * l.k * 2.2, l.c.g * l.k * 2.2, l.c.b * l.k * 2.2); }
        const near = (f) => (f.x - cam.x) ** 2 + (f.z - cam.z) ** 2;
        feetOf.sort((a, b) => near(a) - near(b));
        un.arcFeet.value.set(1, 0);
        feetOf.slice(0, FEET).forEach((f, i) => { const [lo, hi] = [f.y - f.wide * 2, f.y + f.wide * 2]; if (i) un.arcFeet.value.set(Math.min(un.arcFeet.value.x, lo), Math.max(un.arcFeet.value.y, hi)); else un.arcFeet.value.set(lo, hi); });
        for (let i = 0; i < FEET; i++) { const f = feetOf[i]; if (f) un.arcFoot[i].value.set(f.x, f.y, f.z, 1 / f.wide ** 2); else un.arcFoot[i].value.set(0, -1e4, 0, 1); }
        un.arcOn.value = 1;
        un.arcThin.value = THICK.value * 1.6;
        aim(un, ctx.camera);
      }
      for (const x of Object.values(made)) x.end();
      // (the depth of field lies on it where the eye has come to it, as strongly as it has come and is there)
      const { at: here, come: there } = made.ball.uniforms;
      ctx.ballFocus = made.ball.count && st.close > 0.02 ? { far: here.value.distanceTo(ctx.camera.position), k: smooth(st.close) * there.value } : null;
    },
    hide: rest,
    probe: () => ({ place: at.place, things: arc.things, threads: made?.threads.count ?? 0, pieces: made ? made.pieces.count + made.far.count : 0, great: made?.great.count ?? 0, lamps: nl }),
    /** The threads' places and lights as they stand, and the pieces, for the checks. */
    tables: () => made?.threads.tables ?? null,
    solid: () => (made ? { pieces: [made.pieces, made.far], great: made.great, ball: made.ball } : null),
    dispose() {
      rest();
      if (!made) return;
      for (const x of Object.values(made)) x.dispose();
      made = null;
    },
  };
};
