/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The players of the pattern (../vj/pattern.js): how a thing asks for its cells, in a shader or out of one. A player says where along a row from 0 to 1 it is, how
// many cells the row has and which voices it plays; it is told how lit the cell is and how much of the last strike's flash is left. It draws that in its own way.
// The song brings the pattern and takes it away again (../vj/pattern-when.js). The shaders are built once for both: what a player adds stands in a branch on `on`, which is 0
// while the pattern does not run, and what it stands in for makes way by the same number.
//
//   PLAYERS                   who can play, by name. The address: `pattern:on` lets all of them play whenever a loop is known, `pattern:sky+place` some, `pattern:off` none
//   patternWord(text), plays(name)   the names of such a word, or null; whether the thing can play (false: it is built and drawn as without the pattern)
//   patternOf(ctx)            the pattern itself, made at its first asking, with `runs`; `stepPattern(ctx, frame)` once a frame, right after the score
//   runs(ctx)                 whether it has the picture now; `patternOn(ctx)` how far, 0 to 1 (it comes with a strike and goes in about a second), for what makes way
//   patternShare(ctx)         its colours and that number as uniforms: `{ of, on, one, through }` (`coloursOf` below says what they are)
//   patternView(ctx, how)     `how`: `{ voices, n, lag }`: the voices by name (`hat|kick`: the hats, or half a beat after each kick where the song has none), the cells, how many sixteenths
//                             after the strikes it plays them. In a shader: `cell(k, x, soft)` is `vec3(lit, flash, shade)` of the `k`-th of its voices at the place `x` (`soft`: how wide a cell's
//                             edge is, as a share of the row), `whole(k, x)` the light alone for a thing that is lit whole, `flow` where the bar and the four bars are (0 to 1 each); `hits()` what is left of each voice's last strike
//   viewOf(ctx, name, how)    the same, made once for all that ask by that name
//   flat(...)                 two voices as flat shapes over what is there: each in its colour, where they overlap a third
//   skyRings(ctx)             the sky's: `(rgb, d) -> rgb`, two sets of rings behind the land; `set(yaw, side, direction)` where
//   placeRings(ctx)           what stands round the flight, ground, walls and drawn lands alike: `(rgb, p, lift) -> rgb`, `lift` more light where the walls are dark; `.lit(z, ang)` how lit what stands on a tube's wall is by the
//                             same rings and sectors (kicks, snares), `ang` from the floor, to pi the roof on either side
//   footOf(ctx)               the foot of the centre piece as a uniform `(x, z)`, the middle of what goes round it
//   barsOf(ctx, events)       the strikes on a bar's first step alone while it runs, else `events`: for a thing that is slow to go by

import { PATTERN, VOICES, createPattern, flash } from '../vj/pattern.js';
import { createWhen } from '../vj/pattern-when.js';
import { showOn } from '../vj/turns.js';
import { askedWords } from '../address.js';
import { mod, near as nearTo } from '../num.js';

export const PLAYERS = Object.freeze(['sky', 'place', 'lights', 'centre', 'space', 'ground', 'sea', 'mirror', 'water', 'arches', 'rows', 'drops']);
export function patternWord(text) {
  if (text === 'on') return [...PLAYERS];
  if (text === 'off') return [];
  const list = (text ?? '').split(/[+ ]/); // (a plus sign in an address comes as a space)
  return text && list.every((name) => PLAYERS.includes(name)) ? list : null;
}
const asked = patternWord(askedWords(globalThis.location?.search).find((w) => w.startsWith('pattern:'))?.slice(8));
const can = asked ?? PLAYERS;
export const plays = (name) => can.includes(name);

const KEPT = 4; // strikes a shader is told of
/** What the wheel of drops leaves the other players of their light, those round the centre piece's foot, and how much darker the place is under it. */
const BACK = Object.freeze({ low: 0.16, foot: 0.42, place: 0.5 });
/** How much darker a cell's far edge is than its near one, how far the newest strike sinks as it stands (and how fast, per beat), and the flash of a strike that is not on the one. */
const SHADE = 0.78;
const SINKS = Object.freeze({ to: 0.62, fall: 0.9 });
const OFF = 0.45;
const NONE = -9;
const views = (ctx) => (ctx.patternViews ??= []);
const named = (ctx) => (ctx.patternNamed ??= new Map());

export const patternOf = (ctx) => (ctx.pattern ??= Object.assign(createPattern(), { runs: false }));
export const runs = (ctx) => ctx.pattern?.runs === true;
export const patternOn = (ctx) => ctx.patternColours?.share ?? 0;
export const patternShare = (ctx) => coloursOf(ctx);

export const footOf = (ctx) => (ctx.patternFoot ??= ctx.S.uniform(new ctx.T.Vector2()));
const how = { busy: false, turned: false, owes: false };
/** What the rule asks of the frame: whether something has the picture that may not be cut (the light that stands in a place plays the pattern itself), whether a part of the song begins,
 * and whether the scene's time is over: it changes when the pattern lets it. */
function howOf(ctx, { events, vj }) {
  const show = showOn(ctx);
  how.busy = (show !== null && show !== 'stand') || (vj?.zoom?.stage ?? null) !== null;
  how.owes = vj?.sceneOwed === true; // (not `sceneLeft`: a drop keeps the scene for the rest of its phrase)
  how.turned = false;
  for (let i = 0; i < (events?.length ?? 0); i++) if (events[i].type === 'section') how.turned = true;
  return how;
}

/** Nothing of the pattern, at once: a still is no part of the song that is played. */
function none(ctx) {
  patternOf(ctx).runs = false;
  Object.assign(ctx.score, { pattern: null, leads: false });
  if (!ctx.S) return;
  const c = coloursOf(ctx);
  c.on.value = c.one.value = c.share = 0;
}

export function stepPattern(ctx, frame) {
  if (!can.length) return;
  if (frame.whole === true && !asked) { none(ctx); return; }
  const { score } = ctx;
  const p = patternOf(ctx).step(score, frame.events, frame.live?.raw);
  const when = (ctx.patternWhen ??= createWhen(asked ? 'on' : null)).step(score, p, howOf(ctx, frame));
  p.runs = when.runs;
  if (plays('centre')) score.pattern = p.runs ? p : null;
  // (while it runs, and in the bar before, the picture is its: no lens, accent or passing show begins beside it)
  score.leads = when.runs || when.near;
  if (!ctx.S) return; // (nothing is drawn)
  // (what is built on a scene of its own, ahead of its showing, asks for the same)
  named(ctx);
  views(ctx);
  // (Motion: Calm keeps the steps and loses the flash, Still keeps the picture it had)
  const motion = frame.u?.light ?? 1;
  if (!(motion > 0)) return;
  dye(ctx, p, frame.u?.time ?? 0);
  const at = ctx.hero?.at;
  if (at && ctx.patternFoot) ctx.patternFoot.value.set(at.x, at.z);
  const wheel = ctx.wheel ?? 0; // (../layers/drops.js: while it stands there it is the one thing to look at)
  coloursOf(ctx).back.value = 1 - wheel * BACK.place;
  if (coloursOf(ctx).share > 0) for (const view of views(ctx)) view.write(p, !p.runs ? 0 : motion < 1 ? 0.25 : 1, 1 - wheel * (1 - view.low));
}

/** The pattern's own three colours, the kick's, the snare's and what both cover: the scene's, deep and full. Every four bars, on the line, each goes one place on: the third comes in,
 * one of the two that led goes out; with a new round, and with a scene of other colours, they are read from the scene again. `on`: how far the place has stepped back for the pattern, 0 while it does not run; `one`: 1 on a bar's first beat and less on each after it;
 * `through`: 1 where one row of the kick runs through all there is, out over the ground and then up the sky, 0 where ground and sky each have the whole of it: in a drop. `share` is `on` as a plain number. */
const coloursOf = (ctx) => (ctx.patternColours ??= {
  of: [0, 1, 2].map(() => ctx.S.uniform(new ctx.T.Color(0, 0, 0))), to: [0, 1, 2].map(() => new ctx.T.Color()), hues: [0, 0, 0], from: [9, 9, 9],
  on: ctx.S.uniform(0), one: ctx.S.uniform(0), through: ctx.S.uniform(1), back: ctx.S.uniform(1), share: 0, round: -1, fours: -1, plan: -1, at: 0,
});
const ONE = Object.freeze([1, 0.45, 0.28, 0.14]);
/** How fast it comes and goes (a second), and the share under which it is gone; how far a colour of the scene has turned to be another. */
const COMES = 24;
const GOES = 3;
const GONE = 0.01;
const TURNED = 0.06;
const hsl = { h: 0, s: 0, l: 0 };
const apart = (a, b) => Math.abs(((a - b + 1.5) % 1) - 0.5);
/** The scene's three colours as the pattern wears them, no two alike. */
function readHues({ T, u }, c) {
  const h = c.hues;
  [u.colA, u.colB, u.colAccent ?? u.colBase].forEach(({ value }, k) => { c.from[k] = value.getHSL(hsl, T.SRGBColorSpace).h; h[k] = c.from[k]; });
  if (apart(h[1], h[0]) < 0.09) h[1] = (h[0] + 0.42) % 1;
  if (apart(h[2], h[0]) < 0.09 || apart(h[2], h[1]) < 0.09) h[2] = (h[0] + (apart(h[1], (h[0] + 0.62) % 1) < 0.09 ? 0.25 : 0.62)) % 1;
}
const turnedIn = ({ T, u }, c) => [u.colA, u.colB, u.colAccent ?? u.colBase].some(({ value }, k) => apart(value.getHSL(hsl, T.SRGBColorSpace).h, c.from[k]) > TURNED);
function dye(ctx, p, time) {
  const { T } = ctx;
  const c = coloursOf(ctx);
  const dt = Math.min(Math.max(time - c.at, 0), 0.1);
  c.at = time;
  if (!p.runs) {
    c.round = -1;
    c.one.value = 0;
    c.on.value = c.share = c.share < GONE ? 0 : c.share * Math.exp(-dt * GOES);
    return;
  }
  if (p.said.no !== c.plan) { c.plan = p.said.no; c.through.value = ctx.score.part === 'drop' ? 0 : 1; }
  const begins = c.share === 0;
  if (p.said.round !== c.round || p.said.fours !== c.fours) {
    if (p.said.round !== c.round || turnedIn(ctx, c)) readHues(ctx, c);
    c.round = p.said.round;
    c.fours = p.said.fours;
    c.to.forEach((to, k) => to.setHSL(c.hues[(k + c.fours) % 3], 0.92, k === 2 ? 0.66 : 0.52, T.SRGBColorSpace));
  }
  const k = begins ? 1 : nearTo(dt, 16);
  for (let i = 0; i < 3; i++) c.of[i].value.lerp(c.to[i], k);
  c.on.value = c.share = Math.max(c.share + (1 - c.share) * nearTo(dt, COMES), 0.001);
  c.one.value = ONE[Math.min(Math.floor(p.bar * 4), 3)];
}

export const barsOf = (ctx, events = NO_HITS) => { if (!runs(ctx)) return events; const p = patternOf(ctx); return p.bar < 0.04 || p.bar > 0.96 ? p.struck : NO_HITS; };
const NO_HITS = Object.freeze([]);

export function viewOf(ctx, name, how) {
  const all = named(ctx);
  if (!all.has(name)) all.set(name, patternView(ctx, how));
  return all.get(name);
}

export function patternView(ctx, { voices = ['kick', 'snare'], n = 8, lag = 0, low = BACK.low } = {}) {
  const { S, T } = ctx;
  const rows = voices.map((name) => ({ vs: name.split('|').map((v) => VOICES.indexOf(v)), at: S.uniform(new T.Vector4(NONE, NONE, NONE, NONE)), lit: S.uniform(new T.Vector4()), hit: S.uniform(0) }));
  const flow = S.uniform(new T.Vector2());
  const view = {
    n, flow, low, hits: () => rows.map((r) => r.hit.value),
    cell(k, x, soft = 0.004) {
      const { at, lit, hit } = rows[k];
      // (two looks a little apart: an edge between two cells is as soft as that, and two that are lit alike have none)
      const look = (c) => {
        const here = S.step(S.abs(S.vec4(S.floor(c)).sub(at)), S.vec4(0.5)).toVar();
        return S.vec2(S.min(S.dot(here, lit), 1), here.x.mul(hit));
      };
      const w = S.float(soft).mul(n * 0.5);
      const c = x.mul(n).toVar();
      // (a strike with no place of its own is everywhere in the row, for its flash alone)
      const all = S.step(S.abs(at.x.add(1)), 0.5).mul(hit).toVar();
      const seen = S.max(look(c.sub(w)).add(look(c.add(w))).mul(0.5), S.vec2(all, all.mul(0.4))).mul(S.step(0, x)).mul(S.step(x, 1)).toVar();
      // (each cell falls off towards the next, as one sheet behind another)
      return S.vec3(seen, S.float(1).sub(S.fract(c).mul(SHADE)));
    },
    whole(k, x) {
      const { at, lit, hit } = rows[k];
      const here = S.step(S.abs(S.vec4(S.floor(x.mul(n))).sub(at)), S.vec4(0.5)).toVar();
      return S.min(S.dot(here, lit).add(here.x.mul(hit)), 1);
    },
    write(p, most = 1, share = 1) {
      for (const { vs, at, lit, hit } of rows) {
        // (the song has none of its first voice: the second stands in, half a beat late)
        const first = vs.length === 1 || p.voices[vs[0]].n > 0;
        const o = p.voices[first ? vs[0] : vs[1]];
        const late = first ? lag : lag + 2;
        const [to, by] = [at.value, lit.value];
        let k = 0;
        hit.value = 0;
        for (let j = 0; j < o.n && k < KEPT; j++) {
          const since = o.ago[j] - late / 4;
          if (since < 0) continue;
          const place = o.x[j] < 0 ? -1 : Math.min(Math.floor(o.x[j] * n + 1e-4), n - 1);
          // (a place that was struck again shows the later strike alone)
          let twice = false;
          for (let q = 0; q < k; q++) if (to.getComponent(q) === place) twice = true;
          // (the strike on the bar's first step is the hard one: it says where the one is)
          const beat = mod(p.bar * 4 - since, 4);
          if (k === 0) hit.value = flash(since) * o.amp[j] * most * share * (beat < 0.1 || beat > 3.9 ? 1 : OFF);
          to.setComponent(k, place);
          by.setComponent(k, twice || place < 0 ? 0 : share * PATTERN.steps[k] * o.amp[j] * (k ? 1 : SINKS.to + (1 - SINKS.to) * Math.exp(-since * SINKS.fall)));
          k++;
        }
        for (; k < KEPT; k++) { to.setComponent(k, NONE); by.setComponent(k, 0); }
      }
      flow.value.set(p.bar, p.slow);
    },
  };
  views(ctx).push(view);
  return view;
}

/** Two voices as flat shapes over `rgb`, which steps back to `rest` of its light; `a` and `b` are cells, `colours` theirs and that of what both cover. */
export function flat(S, rgb, a, b, [ca, cb, cc], light, rest, on) {
  const [x, y] = [a.x.mul(on).toVar(), b.x.mul(on).toVar()];
  const [nx, ny] = [S.float(1).sub(x), S.float(1).sub(y)];
  const sum = ca.mul(x).mul(ny).mul(a.z).add(cb.mul(y).mul(nx).mul(b.z)).add(cc.mul(x).mul(y).mul(S.max(a.z, b.z))).mul(light);
  return rgb.mul(S.mix(S.float(1), S.float(rest), on)).mul(nx).mul(ny).add(sum.mul(S.max(a.y, b.y).mul(0.8).add(1)));
}

/** The sky's rings: how far one reaches, how far apart the two middles are, how high they stand and how far they sway in four bars, how wide the sun is at the least and how much wider on the one, radians. */
const SKY = Object.freeze({ reach: 1.12, apart: 0.36, sway: 0.1, up: 0.1, light: 0.58, rest: 0.5, sun: 0.03, jump: 0.05 });
export function skyRings(ctx) {
  const { S, T } = ctx;
  const view = patternView(ctx, { voices: ['kick', 'snare'], n: 8 });
  const mids = [S.uniform(new T.Vector3(0, 0, -1)), S.uniform(new T.Vector3(0, 0, -1))];
  const at = [0, 0, 0];
  const { of, on, one, through, back } = coloursOf(ctx);
  /** `rgb` with `paint` on it, which is not reached while the pattern does not run. */
  const over = (rgb, paint) => S.Fn(() => {
    const out = rgb.toVar();
    S.If(on.greaterThan(0), () => { out.assign(paint(out)); });
    return out;
  })();
  const rings = (bare, d) => over(bare, (rgb) => {
    const [ra, rb] = mids.map((m) => S.length(d.sub(m)).div(SKY.reach));
    const [a, b] = [view.cell(0, S.mix(ra, ra.mul(0.5).add(0.5), through), 0.0018), view.cell(1, rb, 0.0018)];
    // (they stand behind the haze: low down less of them comes through)
    return S.mix(rgb, flat(S, rgb, a, b, of, SKY.light, back.mul(SKY.rest), on), S.smoothstep(-0.02, 0.3, d.y).mul(0.5).add(0.5));
  });
  /** The sun in `rgb`, a body of the pattern: it jumps up on a bar's first beat and goes down a step on each after it, in what both voices' cells make. */
  rings.sun = (bare, d, sun) => over(bare, (rgb) => {
    const r = S.length(d.sub(sun)).div(one.mul(SKY.jump).add(SKY.sun));
    const body = of[2].mul(0.5).add(0.5).mul(S.float(1.25).sub(r.mul(r).mul(0.55))).mul(one.mul(0.9).add(0.7));
    return S.mix(rgb, body, S.float(1).sub(S.smoothstep(0.965, 1, r)).mul(on));
  });
  rings.set = (yaw, side, direction) => {
    const turn = view.flow.value.y * Math.PI * 2;
    for (const k of [0, 1]) {
      const way = k ? -1 : 1;
      mids[k].value.fromArray(direction(yaw, way * (side * SKY.apart + Math.sin(turn) * SKY.sway), SKY.up + way * Math.cos(turn) * SKY.sway * 0.5, at));
    }
  };
  return rings;
}

/** What stands round the flight, painted with the pattern's light: open ground and drawn lands in rings and sectors round the foot of the centre piece (`reach` metres out),
 * a tube's walls in rings from `near` to `end` metres ahead, each as much deeper than the one before as looks as wide, and stripes that wind along it (`wind` turns a metre). `light`: how bright a cell is against what it falls on, `rest` what the place keeps of its own light. */
const PLACE = Object.freeze({ reach: 46, near: 9, end: 120, wind: 1 / 110, light: [1.7, 1.9], rest: [0.6, 0.3] });
export const placeRings = (ctx) => (ctx.patternPlace ??= makePlace(ctx));
function makePlace(ctx) {
  const { S, T } = ctx;
  const view = patternView(ctx, { voices: ['kick', 'snare'], n: 8, low: BACK.foot });
  const foot = S.uniform(new T.Vector3());
  // (the tube's middle at three depths, `x, y, z`; none on open ground)
  const tube = S.uniform(0);
  const mids = [0, 40, 80].map((d) => ({ d, at: S.uniform(new T.Vector3()) }));
  const tell = view.write;
  view.write = (p, most, share) => {
    tell(p, most, share);
    const at = ctx.hero?.at;
    if (at) foot.value.set(at.x, 0, at.z);
    const { axis, flightX } = ctx.terrain ?? {};
    tube.value = axis ? 1 : 0;
    if (axis && ctx.camera) for (const m of mids) { const z = ctx.camera.position.z - m.d; m.at.value.set(flightX(z) + axis.axisX, axis.axisY, z); }
  };
  const turn = (x, y) => S.atan(x, y).div(Math.PI * 2);
  const { of, on, through, back } = coloursOf(ctx);
  const deep = (z) => S.log(S.max(S.cameraPosition.z.sub(z), 0.1).div(PLACE.near)).div(Math.log(PLACE.end / PLACE.near));
  const wound = (z, by) => S.fract(by.add(z.mul(PLACE.wind)).add(view.flow.y));
  const paint = (rgb, p, lift) => {
    const [r, round, soft, softR, light, rest, far] = [0, 0, 0, 0, PLACE.light[0], PLACE.rest[0], 1].map((v) => S.float(v).toVar());
    const near = S.length(p.sub(S.cameraPosition)).toVar();
    S.If(tube.greaterThan(0), () => {
      const [a, b, c] = mids.map((m) => m.at);
      const t = a.z.sub(p.z).div(40).toVar();
      const x = S.mix(S.mix(a.x, b.x, t), S.mix(b.x, c.x, t.sub(1)), S.clamp(t.mul(0.5), 0, 1));
      r.assign(deep(p.z));
      round.assign(wound(p.z, turn(p.x.sub(x), p.y.sub(a.y))));
      soft.assign(0.0014);
      softR.assign(near.mul(0.00005).add(0.0015));
      light.assign(PLACE.light[1]);
      rest.assign(PLACE.rest[1]);
      far.assign(S.float(1).sub(S.smoothstep(90, 130, near)));
    }).Else(() => {
      const d = p.xz.sub(foot.xz).toVar();
      r.assign(S.length(d).div(PLACE.reach));
      round.assign(S.fract(turn(d.x, d.y).add(view.flow.y)));
      soft.assign(near.mul(0.00006).add(0.0008));
      softR.assign(S.float(0.0006).div(S.max(r, 0.02)));
      far.assign(S.float(1).sub(S.smoothstep(0.8, 1.02, r)).mul(S.step(0.02, r)));
      r.mulAssign(S.mix(S.float(1), S.float(0.5), through));
    });
    // (it is light on what is there: a cell shows the form and a part of the grain of what it falls on, not its hue)
    const own = S.dot(rgb, S.vec3(0.3, 0.55, 0.15)).min(0.5).add(0.18).mul(lift).toVar();
    return S.mix(rgb, flat(S, rgb, view.cell(0, r, soft), view.cell(1, round, softR), of.map((c) => c.mul(own)), light, rest.mul(back), on), far);
  };
  const rings = (rgb, p, lift = 1) => S.Fn(() => {
    const out = rgb.toVar();
    S.If(on.greaterThan(0), () => { out.assign(paint(out, p, lift)); });
    return out;
  })();
  rings.view = view;
  rings.tube = (z, ang) => S.vec2(deep(z), wound(z, S.float(0.5).sub(ang.div(Math.PI * 2))));
  rings.lit = (z, ang) => {
    const at = rings.tube(z, ang).toVar();
    return S.vec2(view.whole(0, at.x), view.whole(1, at.y));
  };
  return rings;
}
