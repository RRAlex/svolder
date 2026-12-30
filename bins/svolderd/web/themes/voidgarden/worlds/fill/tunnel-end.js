/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The end of the tunnel: a round across the tube `END_AT` units ahead that shows what belongs to the wall there (../../tsl/tunnel-ends.js), so
// the sky never stands in the vanishing point as a blot, and the light of it: what the far walls and everything on them fade into, in the
// colour of the beat. Where the wall is bookshelves they have an end of their own (./tunnel-books.js) and the round draws nothing.
//
// The end goes over to the next wall's on a beat, from the middle outward, once that wall has come into sight there. When the flight leaves the
// tube by the way it came (the `approach` journey run back) the outside opens in it (../../layers/outside.js), it comes nearer beat by beat
// (../../vj/way-out.js), and the air takes the light of the scene out there.
//
//   createTunnelEnd()   the pure part: `step(dt, { want, events, push, leaving })`, `reset(kind)`, and `kind`, `next`, `wipe` (0 at rest, else how
//                       far the next has come, to 2), `leave` (0 to 1)
//   end()               the life (./tunnel.js)

import { SURFACE_ORDER, BOOKS, wallOf } from '../../tsl/tunnel.js';
import { END_AT, endMaterial } from '../../tsl/tunnel-ends.js';
import { SKINS, voiceOf } from '../../tsl/tunnel-bodies.js';
import { frameLevel } from '../../layers/marks.js';
import { TUBE } from '../tunnel.js';
import { roundOf } from '../../shapes.js';
import { createTunnelMusic } from './tunnel-music.js';
import { leaveOf, nearOf } from '../../vj/way-out.js';
import { clamp, mod } from '../../num.js';

/** How long the next end waits for a beat to come in on (seconds), how fast it does, and where it has (the round's rim is 1, its corners 1.5). */
export const WIPE = Object.freeze({ wait: 1.2, speed: 3.2, done: 2 });
/** The light in the far air by the wall at the end, a share of the beat's colour: little where the end itself is dark. */
export const AIR = Object.freeze({
  rings: 0.07, hex: 0.15, veins: 0.09, data: 0.06, carved: 0.13, vents: 0.15, geode: 0.11, led: 0.06, ice: 0.14, glass: 0.09, liquid: 0.11, books: 0.16,
});
const LIGHT = SURFACE_ORDER.map((name) => AIR[name]);

/** A colour with `k` of white in it, into a vector. */
const pale = (out, c, k) => out.set(c.r + (1 - c.r) * k, c.g + (1 - c.g) * k, c.b + (1 - c.b) * k);

export function createTunnelEnd() {
  const self = { kind: -1, next: -1, wipe: 0, waited: 0, leave: 0 };
  self.reset = (kind = -1) => Object.assign(self, { kind, next: -1, wipe: 0, waited: 0, leave: 0 });
  self.step = (dt, { want, events = null, push = 'beat', leaving = 0 }) => {
    self.leave = leaving;
    if (self.kind < 0 || !(dt > 0)) {
      // the first frame of a visit, and a still: as it is
      if (self.kind !== want) { self.kind = want; self.next = -1; self.wipe = 0; }
      return self;
    }
    if (self.next < 0 && want !== self.kind) { self.next = want; self.waited = 0; self.wipe = 0; }
    if (self.next >= 0 && self.wipe === 0) {
      if (want === self.kind) { self.next = -1; return self; }
      self.next = want;
      self.waited += dt;
      let beat = self.waited >= WIPE.wait;
      if (events) for (let i = 0; i < events.length; i++) if (events[i].type === push) beat = true;
      if (beat) self.wipe = 1e-3;
    } else if (self.next >= 0) {
      self.wipe += dt * WIPE.speed;
      if (self.wipe >= WIPE.done) { self.kind = self.next; self.next = -1; self.wipe = 0; }
    }
    return self;
  };
  return self;
}

/** The surface the wall shows at the distance `at` along the flight, of the run on show and the next (the fill kit's `surface`). */
export const surfaceThere = (surface, at) => (surface ? (Math.abs(at) > surface.edge ? surface.b : surface.a) : -1);

export const end = () => {
  const music = createTunnelMusic();
  const state = createTunnelEnd();
  const heardIn = { bins: null, events: null, push: 'beat', loud: 0, bass: 0, level: 1, live: true };
  const asked = { want: 0, events: null, push: 'beat', leaving: 0 };
  let U = null;
  let mesh = null;
  let wall = null;
  let sun = null;
  /** A lamp `ahead` of the camera, a little over the tube's middle, in the light of `of`. */
  const hang = (lamp, colour, of, seam, z) => {
    lamp.value.set(seam.flightX(z) + seam.axis.axisX, seam.axis.axisY + 4, z);
    pale(colour.value, of.value, 0.35);
  };
  /** What a segment on the wall `index` is made of, into the uniforms of the run on show or the next. */
  const dress = (into, index) => {
    const skin = SKINS[SURFACE_ORDER[index]] ?? SKINS.rings;
    into.form.value.fromArray(skin.form);
    into.size.value.fromArray(skin.size);
    into.look.value.fromArray(skin.look);
  };
  /** What the round and the bodies hear: the beat's colour, the next of the scene's three on each, the hits, the levels, the lamps that fly along. */
  const sing = (ctx, seam, cam) => {
    const { colA, colB, colAccent } = ctx.u;
    const n = music.turn % 3;
    const c = (n === 1 ? colAccent ?? colA : n === 2 ? colB : colA).value;
    const most = Math.max(c.r, c.g, c.b, 0.05);
    U.hue.value.set(c.r / most, c.g / most, c.b / most);
    U.cam.value = cam.z;
    U.hits.value.set(music.glow, music.kick, music.snare, music.hat);
    U.ages.value.set(music.ages[0], music.ages[1], music.ages[2], music.ages[3]);
    U.run.value.set(music.notch, music.wheel, music.flow, music.turn);
    U.swing.value = music.pluck;
    U.table.image.data.set(music.heard);
    U.table.needsUpdate = true;
    hang(U.lampA, U.colourA, colA, seam, cam.z - 40);
    hang(U.lampB, U.colourB, colB, seam, cam.z - 118);
    const surface = ctx.fill?.surface;
    dress(U.skins.a, surface?.a);
    dress(U.skins.b, surface?.b);
  };
  return {
    name: 'end',
    build(ctx, seed, kit) {
      U = null;
      mesh = null;
      music.reset();
      state.reset();
      if (!ctx.S || !kit.root) return;
      const { S, T } = ctx;
      const { vec2, vec3, varying, positionGeometry: g } = S;
      sun ??= new T.Vector3();
      wall = wallOf(ctx, TUBE);
      U = voiceOf(ctx);
      const z = U.cam.sub(U.away);
      const heart = vec3(wall.pathAt(z).add(wall.axisX), wall.axisY, z);
      const place = heart.add(wall.at(z, g.x).sub(heart).mul(g.y)).toVar();
      const q = varying(vec2(place.x.sub(heart.x).div(TUBE.a), place.y.sub(heart.y).div(TUBE.b)), 'endQ');
      mesh = new T.Mesh(roundOf(T, 72, 6), endMaterial(ctx, U, { place, q, band: U.band }));
      mesh.name = 'tunnel-end';
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.renderOrder = -1; // (before the wall, whose far end it hides)
      kit.root.add(mesh);
    },
    update(ctx, frame) {
      const seam = ctx.terrain;
      const cam = frame.cam;
      if (!mesh || !seam?.tube || !seam.axis || !cam) return;
      const level = frameLevel(frame);
      const dt = frame.dt ?? 0;
      heardIn.bins = frame.live?.bins ?? frame.bins ?? null;
      heardIn.events = frame.events ?? null;
      heardIn.push = frame.cabled ? 'patch' : 'beat';
      heardIn.loud = frame.u?.loud ?? 0;
      heardIn.bass = frame.u?.bass ?? 0;
      heardIn.level = level;
      heardIn.live = !frame.cues?.mute && !frame.cues?.pause;
      music.step(dt, heardIn);
      const at = cam.z - END_AT;
      const J = frame.vj?.journey;
      const out = J && J.kind === 'approach' && J.reverse;
      asked.want = surfaceThere(ctx.fill?.surface, at);
      asked.events = heardIn.events;
      asked.push = heardIn.push;
      asked.leaving = out ? leaveOf(J.k) : 0;
      sing(ctx, seam, cam);
      if (asked.want < 0) { mesh.count = 0; return; }
      state.step(dt, asked);
      mesh.count = state.kind === BOOKS && state.next < 0 ? 0 : 1;
      const hue = U.hue.value;
      const come = clamp(state.wipe / 1.2, 0, 1);
      const share = LIGHT[state.kind] + ((LIGHT[state.next] ?? 0) - LIGHT[state.kind]) * come;
      const bright = (0.3 + 0.9 * music.glow * level) * share + 0.5 * state.leave;
      U.haze.value.copy(hue).multiplyScalar(bright);
      const day = out ? ctx.shading?.coming.env : null; // (daylight comes in)
      if (day) {
        const { r, g, b } = day.horC.value;
        const k = 0.75 * state.leave;
        U.haze.value.lerp(sun.set(r, g, b).multiplyScalar(0.9 + 0.5 * music.glow * level), k);
      }
      wall.haze.value.set(U.haze.value.x, U.haze.value.y, U.haze.value.z, 1);
      U.kinds.value.set(state.kind, state.next, state.wipe);
      U.away.value = END_AT * (out ? nearOf(J.k, (J.dur * 0.5 * (frame.director?.bpm ?? 120)) / 60) : 1);
      // where the tube goes behind it, as it is seen through it
      const stands = cam.z - U.away.value;
      const here = seam.flightX(stands) + seam.axis.axisX;
      const next = seam.flightX(stands - U.away.value) + seam.axis.axisX;
      U.deep.value.set(
        clamp((cam.x + (next - cam.x) / 2 - here) / 28, -0.22, 0.22), clamp((cam.y - seam.axis.axisY) / 56, -0.22, 0.22), mod(-cam.z / 12, 1), 0,
      );
    },
    dispose(ctx) {
      if (wall) wall.haze.value.set(0, 0, 0, 0);
    },
  };
};
