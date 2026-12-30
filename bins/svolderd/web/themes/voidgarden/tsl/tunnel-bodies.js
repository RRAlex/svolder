/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The bodies that stand on the tunnel's wall: every one is put together from segments (./../worlds/fill/tunnel-bodies.js lays them out), and
// a segment is made of what the wall it stands on is made of: tubes of gas, dark metal, bone, black glass with code in it, stone, machined
// steel, crystal, lamp panels, ice, glass, water. The shape goes with it (a bone has a waist, a crystal six sides and a point).
//
//   voiceOf(ctx)         the numbers the life writes, one set for a mount: `U` of ./tunnel-ends.js, and
//     band(k)     the level of band `k` (0 the bass to 31), a node; `table` its texture
//     lampA, lampB   two lamps on the flight, `colourA`, `colourB` their light
//     skins       the numbers of SKINS for the run on show (a) and the next (b)
//   SKINS                the form of a segment and how its surface takes the light, by the wall
//   bodyMaterial(ctx, forms)   the material of a piece whose segments have the forms `forms` (FORM)
//
// A segment's geometry is a loft: `position` = (place along it 0 to 1, angle round it, 0 to 1 how wide the end's cap is there), `uv` = (part,
// which cap), `seat` and `way` its place by its form, `own` = (a number 0 to 1, its group). The vertex stage lays it on the wall's own curve
// (`wallOf`), so a body bends with the tube, rides the kicks' ripple, and draws back into the wall where the wall changes to another or is
// bookshelves. How lit it is, is the row's to say (./tunnel-row.js): every segment asks for its own cell, the bodies for the kicks, the lamps on
// them for the snares, so a hit runs through a whole piece and on to the next. Nothing is transparent: what is clear shows the tunnel bent, looked up along the bent line of sight (`tunnelAlong`).

import { hash21, codeCell } from './code-text.js';
import { BOOKS, SURFACE_ORDER, wallOf, lightsOf, outsideOf } from './tunnel.js';
import { END_AT } from './tunnel-ends.js';
import { TUBE } from '../worlds/tunnel.js';
import { faceNormal, sstOf } from './lib.js';
import { rowOf } from './tunnel-row.js';
import { deep as deepOf, oneOf } from './tunnel-walls.js';
import { reliefOf } from '../proto/kind-kit.js';

const TAU = Math.PI * 2;
export const HEARD = 32;
/** What a segment is laid along: the wall's round, inward from it, a chord under the roof, a petal of a flower on the wall, that flower's floor, its rim. */
export const FORM = Object.freeze({ arc: 0, spike: 1, strand: 2, rail: 3, dish: 4, rim: 5 });
/** What a segment is: the body itself, a lamp on it (a glass tube, whatever the wall), the light in a dome. */
export const PART = Object.freeze({ body: 0, lamp: 1, floor: 2 });
/** Units round the wall to one radian, for lengths along it. */
export const ROUND = 28;
/** How high a body may stand by the angle round the wall (0 the floor, to pi the roof), a share of its own height: low on the floor, where the
 * flight passes close. */
export const ROOM = Object.freeze({ floor: 0.25, from: 0.35, to: 1.15 });
export const roomAt = (phi) => {
  const t = Math.min(1, Math.max(0, (Math.abs(phi) - ROOM.from) / (ROOM.to - ROOM.from)));
  return ROOM.floor + (1 - ROOM.floor) * t * t * (3 - 2 * t);
};
/** The distance from which on the round at the tunnel's end hides a whole piece. */
const HIDDEN = END_AT + 24;
/** How far the bass throws the middle of a loudspeaker out (units). */
export const PUMP = 2.2;
/** How far a body draws back into the wall (units), and how near a change of the wall it does. */
export const SINK = Object.freeze({ deep: 13, from: 20, to: 5 });

/** By the wall: `form` how square the section is (1 round, 0.25 a box), whether it has six sides, how thin its waist is, how pointed it ends;
 * `size` flat faces (1), its lamps inside it (2) or both (3), how much one differs from the next, its thickness, its length;
 * `look` roughness, mirror, how clear it is, waves along it. */
export const SKINS = Object.freeze({
  rings: { form: [1, 0, 0, 0], size: [0, 0.1, 0.5, 1.06], look: [0.12, 0.06, 0.55, 0] },
  hex: { form: [0.3, 1, 0, 0], size: [1, 0.35, 1.05, 0.92], look: [0.34, 0.5, 0, 0] },
  veins: { form: [1, 0, 0.62, 0], size: [0, 0.35, 0.95, 1.12], look: [0.42, 0.05, 0.25, 0] },
  data: { form: [0.22, 0, 0, 0], size: [1, 0.5, 0.9, 0.95], look: [0.12, 0.09, 0, 0] },
  carved: { form: [0.32, 0, 0, 0], size: [1, 0.45, 1.15, 0.97], look: [0.85, 0.03, 0, 0] },
  vents: { form: [0.35, 0, 0, 0], size: [1, 0.12, 1, 0.95], look: [0.3, 0.6, 0, 0] },
  geode: { form: [1, 1, 0, 1], size: [1, 1, 1.15, 1.1], look: [0.07, 0.12, 0.9, 0] },
  led: { form: [0.22, 0, 0, 0], size: [1, 0.05, 0.85, 0.98], look: [0.3, 0.06, 0, 0] },
  ice: { form: [0.7, 0.55, 0, 0.6], size: [3, 1, 1.2, 1.08], look: [0.09, 0.08, 0.85, 0.05] },
  glass: { form: [1, 0, 0, 0], size: [0, 0.2, 0.8, 1], look: [0.06, 0.07, 0.95, 0] },
  liquid: { form: [1, 0, 0, 0.7], size: [2, 0.8, 1.05, 1.12], look: [0.04, 0.14, 0.9, 0.1] },
  books: { form: [1, 0, 0, 0], size: [0, 0, 0.1, 1], look: [0.6, 0, 0, 0] },
});
const SKIN_KEYS = Object.freeze(['form', 'size', 'look']);

const VOICES = new WeakMap();
export function voiceOf(ctx) {
  let v = VOICES.get(ctx.u);
  if (v) return v;
  const { S, T } = ctx;
  const { uniform } = S;
  const table = new T.DataTexture(new Float32Array(HEARD), HEARD, 1, T.RedFormat, T.FloatType);
  table.minFilter = T.NearestFilter;
  table.magFilter = T.NearestFilter;
  table.needsUpdate = true;
  const four = (...x) => uniform(new T.Vector4(...x));
  const skin = () => ({ form: four(1, 0, 0, 0), size: four(0, 0, 1, 1), look: four(0.5, 0, 0, 0) });
  v = {
    table,
    band: (k) => S.textureLoad(table, S.ivec2(S.int(S.clamp(S.float(k), 0, HEARD - 1)), 0)).x,
    cam: uniform(0), kinds: uniform(new T.Vector3()), hue: uniform(new T.Vector3(1, 1, 1)), haze: uniform(new T.Vector3()), hits: four(),
    ages: four(99, 99, 99, 99), run: four(), swing: uniform(0), deep: four(),
    away: uniform(160),
    lampA: uniform(new T.Vector3(0, 0, -44)), lampB: uniform(new T.Vector3(0, 0, -120)), colourA: uniform(new T.Vector3(1, 1, 1)), colourB: uniform(new T.Vector3(1, 1, 1)),
    skins: { a: skin(), b: skin() },
  };
  VOICES.set(ctx.u, v);
  return v;
}

export function bodyMaterial(ctx, forms) {
  const { S, T } = ctx;
  const u = ctx.u.to?.world ?? ctx.u; // its cable's levels (layers.js)
  const {
    float, vec2, vec3, vec4, mix, step, floor, fract, abs, sin, cos, exp, max, min, pow, length, dot, normalize, cross, select, mod, clamp, sign, reflect,
    varyingProperty, attribute, cameraPosition, positionGeometry: g, If, Fn,
  } = S;
  const sst = sstOf(S);
  const sq = (x) => x.mul(x);
  const bell = (x, w) => exp(sq(float(x).div(w)).negate());
  const accent = u.colAccent ?? u.colA;
  const W = wallOf(ctx, TUBE);
  const V = voiceOf(ctx);
  const { extras, light } = lightsOf(ctx);
  const run = ctx.fill?.uniforms?.() ?? null;
  const three = (k) => oneOf(S, k, u.colA, accent, u.colB);
  const glow = V.hits.x;
  const { x: notch, y: wheel, z: flow, w: turn } = V.run;
  const pluck = V.swing;
  const row = rowOf(ctx);
  /** How lit the cell is at depth `z` and angle `phi`, by the kicks and by the snares; `up` 0 to 1 up its height, `on` so many cells later. */
  const hitAt = (z, phi, up = float(0), on = null) => row.at(z, phi, up, on);

  const m = new T.MeshBasicNodeMaterial();
  m.name = 'tunnel-body';
  m.side = T.FrontSide; // (every segment is closed; ../worlds/fill/tunnel-bodies.js winds them outward)

  // what the vertex stage hands on: (along, round, own number, part), (wall, lit, level, group), (length, section, flat), its look; the way out, along, the place
  const carry = Object.fromEntries([['A', 'vec4'], ['B', 'vec4'], ['C', 'vec4'], ['L', 'vec4'], ['N', 'vec4'], ['T', 'vec4'], ['P', 'vec3'], ['E', 'vec3']].map(([k, t]) => [k, varyingProperty(t, `body${k}`)]));

  // ---- where it stands: the piece's place on the flight is the instance's; the rest is the segment's own
  const M = S.referenceAttribute('instanceMatrix', 'mat4');
  const seat = attribute('seat', 'vec4');
  const way = attribute('way', 'vec4');
  const own = attribute('own', 'vec2');
  const put = Fn(() => {
    const at = M.element(3).z.toVar();
    const next = run ? step(run.edge, abs(at)) : float(0);
    const S1 = Object.fromEntries(SKIN_KEYS.map((k) => [k, mix(V.skins.a[k], V.skins.b[k], next).toVar()]));
    const tube = step(0.5, S.uv().x);
    const inside = tube.mul(step(1.5, S1.size.x)).mul(step(S.uv().x, 1.5)).mul(step(way.w, 0.5)).toVar(); // (the lamps on an arc)
    S1.form.assign(mix(S1.form, vec4(1, 0, 0, 0), tube));
    S1.size.assign(mix(S1.size, vec4(0, 0.1, inside.oneMinus(), 1), tube));
    const kind = run ? mix(run.a, run.b, next) : float(0);
    // near a change of the wall, and among bookshelves, it is drawn back into the wall
    const away = run ? sst(SINK.to, SINK.from, abs(abs(at).sub(run.edge))) : float(1);
    const sunk = float(1).sub(away.mul(W.shareOf(BOOKS, at).oneMinus())).toVar();
    const which = fract(at.mul(0.0713)).toVar();
    const rnd = fract(own.x.add(which)).toVar();
    const differ = rnd.sub(0.5).mul(S1.size.y).toVar();

    /** The wall at depth `z` and angle `phi`: its place, the way round it, the way in from it. */
    const wallAt = (z, phi) => {
      const spot = (f) => { const s = W.reach(f); return vec2(sin(f).mul(s.mul(TUBE.a)), cos(f).mul(s.mul(-TUBE.b))); };
      const t = normalize(spot(phi.add(0.012)).sub(spot(phi.sub(0.012)))).toVar();
      const c = spot(phi).toVar();
      const n = vec2(t.y.negate(), t.x);
      return { c: vec3(W.pathAt(z).add(W.axisX).add(c.x), W.axisY.add(c.y), z), t: vec3(t, 0), n: vec3(n, 0) };
    };
    /** How high it may stand at the angle `phi` (`roomAt`). */
    const room = (phi) => mix(float(ROOM.floor), float(1), sst(ROOM.from, ROOM.to, abs(mod(phi.add(Math.PI), TAU).sub(Math.PI))));

    // the section: a round, a box with its edges broken, or six sides
    const ct = cos(g.y); const st = sin(g.y);
    const e = S1.form.x;
    const boxy = vec2(sign(ct).mul(pow(abs(ct).add(1e-4), e)), sign(st).mul(pow(abs(st).add(1e-4), e)));
    const six = vec2(ct, st).mul(float(Math.cos(Math.PI / 6)).div(cos(mod(g.y, Math.PI / 3).sub(Math.PI / 6))));
    const sect = mix(boxy, six, S1.form.y).toVar();
    // how wide it is along its length
    const wide = (x) => {
      const mid = x.mul(2).sub(1);
      const bone = mix(float(1), sq(sq(mid)).mul(0.62).add(0.42), S1.form.z);
      const wave = float(1).add(S1.look.w.mul(sin(x.mul(8).add(rnd.mul(TAU)).add(u.time.mul(1.4)).add(flow))));
      return bone.mul(wave);
    };
    const tip = (x) => mix(float(1), sst(1.02, 0.55, x).mul(0.96).add(0.04), S1.form.w);
    const x = g.x.toVar();
    const shown = float(x).toVar();
    const big = float(1).add(differ.mul(0.55)).toVar();
    const level = float(0).toVar();
    const lit = float(0).toVar();
    const P = vec3(0).toVar(); const N = vec3(0, 1, 0).toVar(); const A = vec3(1, 0, 0).toVar(); // place, the way out of it, the way along it
    const len = float(1).toVar(); const dims = vec2(1).toVar();
    const group = own.y;
    const cap = S.uv().y;
    /** The way out of the section with its ends' slope, in the frame (a, b, along). */
    const out = (a, b, along, w, d, wideAt) => {
      const slope = wideAt(x.add(0.03)).sub(wideAt(x.sub(0.03))).div(0.06).mul(d.mul(0.5)).div(max(len, 0.2));
      const side = normalize(a.mul(ct.div(max(w, 0.05))).add(b.mul(st.div(max(d, 0.05)))).add(1e-5));
      return normalize(mix(side.sub(along.mul(slope)), along.mul(cap), abs(cap).mul(0.75)));
    };
    const draw = {
      // seat (phi, height of its middle, depth, turning), way (length, breadth along the flight, thickness, form)
      arc: () => {
        const phi0 = seat.x.add(seat.w.mul(notch).mul(TAU / 20)).toVar();
        const side = mod(phi0.add(Math.PI), TAU).sub(Math.PI);
        level.assign(V.band(abs(side).div(Math.PI).mul(30)));
        len.assign(way.x.mul(S1.size.w));
        const phi = phi0.add(x.sub(0.5).mul(len).div(ROUND)).toVar();
        const tall = room(phi).toVar();
        dims.assign(vec2(way.y.mul(mix(float(1), S1.size.z, step(0.9, S1.form.x))), way.z.mul(S1.size.z)).mul(big)); // (what is round is slim both ways)
        const both = (y) => wide(y).mul(mix(float(1), sst(1.05, 0.5, abs(y.mul(2).sub(1))).mul(0.9).add(0.1), S1.form.w.mul(0.8)));
        const r = both(x).mul(g.z);
        const z = at.add(seat.z).add(sect.x.mul(dims.x).mul(r).mul(0.5)).toVar();
        const F = wallAt(z, phi);
        const h = seat.y.add(differ.mul(1.1)).add(level.mul(seat.w.abs().oneMinus()).mul(1.7)).add(sect.y.mul(dims.y).mul(r).mul(0.5));
        P.assign(F.c.add(F.n.mul(h.mul(tall).sub(sunk.mul(SINK.deep)).add(W.ripple(z).mul(0.6)))));
        A.assign(F.t);
        N.assign(out(vec3(0, 0, 1), F.n, F.t, dims.x, dims.y.mul(tall), both));
        const hit = hitAt(at.add(seat.z), side).toVar();
        lit.assign(mix(hit.x, hit.y, tube));
      },
      // seat (phi, height of its foot, depth, sweep), way (length, breadth round the wall, thickness, form)
      spike: () => {
        const phi0 = seat.x.add(wheel.mul(0.3)).toVar();
        const side = mod(phi0.add(Math.PI), TAU).sub(Math.PI);
        level.assign(V.band(abs(side).div(Math.PI).mul(30)));
        const tall = room(phi0).toVar();
        len.assign(way.x.mul(float(1).add(differ.mul(0.5))).mul(level.mul(0.4).add(0.8)).mul(tall));
        const phi = phi0.add(seat.w.mul(sq(x))).toVar();
        dims.assign(vec2(way.y, way.z.mul(S1.size.z)).mul(big));
        const both = (y) => wide(y).mul(tip(y));
        const r = both(x).mul(g.z).mul(mix(float(1), float(0.55), x));
        // a blade: set at an angle to the flight, turned further at its tip
        const pitch = x.mul(0.5).add(0.45).mul(S1.form.w.mul(0.8).oneMinus());
        const F = wallAt(at.add(seat.z), phi);
        const a = F.t.mul(cos(pitch)).add(vec3(0, 0, 1).mul(sin(pitch))).toVar();
        const b = vec3(0, 0, 1).mul(cos(pitch)).sub(F.t.mul(sin(pitch))).toVar();
        P.assign(F.c.add(F.n.mul(seat.y.mul(tall).add(x.mul(len)).sub(sunk.mul(SINK.deep)))).add(a.mul(sect.x.mul(dims.x).mul(r).mul(0.5))).add(b.mul(sect.y.mul(dims.y).mul(r).mul(0.5))));
        A.assign(F.n);
        N.assign(out(a, b, F.n, dims.x, dims.y, both));
        // (from its foot to its tip)
        const hit = hitAt(at.add(seat.z), side, x.mul(2)).toVar();
        lit.assign(max(hit.x, hit.y.mul(0.8)));
      },
      // seat (phi of one end, of the other, their depths), way (its middle and its length as shares of the chord, radius, form)
      strand: () => {
        const F0 = wallAt(at.add(seat.z), seat.x);
        const F1 = wallAt(at.add(seat.w), seat.y);
        const a = F0.c.add(F0.n.mul(sunk.mul(-SINK.deep))).toVar();
        const b = F1.c.add(F1.n.mul(sunk.mul(-SINK.deep))).toVar();
        const chord = b.sub(a).toVar();
        const long = length(chord).toVar();
        const along = chord.div(long).toVar();
        const s = way.x.add(x.sub(0.5).mul(way.y)).toVar();
        len.assign(long.mul(way.y));
        level.assign(V.band(group.mul(2).add(2)));
        // it gives a little when it is struck
        const swing = sin(s.mul(Math.PI)).mul(sin(u.time.mul(22).add(group))).mul(pluck.mul(0.35)).mul(light).toVar();
        const up = normalize(vec3(along.y.negate(), along.x, 0)).toVar();
        const side = cross(along, up).toVar();
        const bead = step(way.y, 0.5).toVar();
        const far = length(a.add(b).mul(0.5).sub(cameraPosition));
        dims.assign(vec2(max(way.z.mul(2), far.mul(0.0022).mul(bead.oneMinus()))));
        const both = () => float(1);
        const r = both(x).mul(g.z).mul(0.5);
        P.assign(a.add(chord.mul(s)).add(up.mul(swing)).add(side.mul(swing.mul(0.5)))
          .add(side.mul(sect.x.mul(dims.x).mul(r))).add(up.mul(sect.y.mul(dims.y).mul(r))));
        A.assign(along);
        N.assign(out(side, up, along, dims.x, dims.y, both));
        // every other tube is the kicks', the rest the snares', which close along them from both walls to the middle
        const hit = hitAt(at.add(seat.z), mix(seat.x, seat.y, s)).toVar();
        lit.assign(mix(hit.x, hit.y, mod(group, 2)));
      },
      // a lamp along the flight: seat (1 or -1 the side, height, depth of its middle), way (length, breadth, thickness, form). The instance says how far
      // round the wall it lies (x) and whose it is (y: 0 the kicks', 1 the snares')
      rail: () => {
        const phi = M.element(3).x.mul(seat.x).toVar();
        len.assign(way.x);
        level.assign(V.band(abs(phi).div(Math.PI).mul(30)));
        const z = at.add(seat.z).add(x.sub(0.5).mul(len)).toVar();
        const F = wallAt(z, phi);
        dims.assign(vec2(way.y, way.z));
        const r = g.z.mul(0.5);
        P.assign(F.c.add(F.t.mul(sect.x.mul(dims.x).mul(r))).add(F.n.mul(seat.y.add(sect.y.mul(dims.y).mul(r)).sub(sunk.mul(SINK.deep)).add(W.ripple(z).mul(0.6)))));
        A.assign(vec3(0, 0, 1));
        N.assign(out(F.t, F.n, vec3(0, 0, 1), dims.x, dims.y, () => float(1)));
        const hit = hitAt(at, phi).toVar();
        lit.assign(mix(hit.x, hit.y, M.element(3).y));
      },
      // the dome in the middle of a loudspeaker: seat (phi, height, depth), way (radius, -, thickness, form)
      dish: () => {
        const F = wallAt(at.add(seat.z), seat.x);
        const ray = F.t.mul(ct).add(vec3(0, 0, 1).mul(st)).toVar();
        len.assign(way.z);
        dims.assign(vec2(way.x.mul(2)));
        const high = sq(g.z).oneMinus().mul(way.x.mul(0.45)); // (a cap of a ball)
        P.assign(F.c.add(ray.mul(way.x.mul(g.z))).add(F.n.mul(seat.y.add(x.mul(way.z)).add(high.mul(x)).add(V.band(1).mul(PUMP)).sub(sunk.mul(SINK.deep)))));
        A.assign(F.n);
        N.assign(normalize(F.n.add(ray.mul(g.z.mul(0.9)))));
        shown.assign(g.z);
        lit.assign(hitAt(at.add(seat.z), seat.x).x);
      },
      // a piece of a ring of it: seat (phi, height, depth, its angle round the middle), way (radius, length, breadth, form), its group the ring's number
      // from the middle out. The rings turn against each other by a step on the beat and go in and out with the bass, the inner ones the furthest
      rim: () => {
        const F = wallAt(at.add(seat.z), seat.x);
        len.assign(way.y);
        level.assign(V.band(group.mul(4).add(1)));
        const a = seat.w.add(x.sub(0.5).mul(way.y).div(way.x)).add(notch.mul(TAU / 24).mul(mod(group, 2).mul(2).sub(1))).toVar();
        const ray = F.t.mul(cos(a)).add(vec3(0, 0, 1).mul(sin(a))).toVar();
        const along = F.t.mul(sin(a).negate()).add(vec3(0, 0, 1).mul(cos(a))).toVar();
        dims.assign(vec2(way.z, way.z.mul(1.7)).mul(big));
        const r = wide(x).mul(g.z).mul(0.5);
        const out1 = V.band(1).mul(PUMP).mul(max(group.mul(-0.22).add(1), 0));
        P.assign(F.c.add(ray.mul(way.x.add(sect.x.mul(dims.x).mul(r)))).add(F.n.mul(seat.y.add(sect.y.mul(dims.y).mul(r)).add(out1).sub(sunk.mul(SINK.deep)))));
        A.assign(along);
        N.assign(out(ray, F.n, along, dims.x, dims.y, wide));
        // the kicks go from the middle out, a ring a step; the lamps round it are the snares'
        lit.assign(mix(hitAt(at.add(seat.z), seat.x, float(0), group.add(1)).x, hitAt(at.add(seat.z), seat.x).y, tube));
      },
    };
    let chain = null;
    for (const name of forms) {
      const here = step(abs(way.w.sub(FORM[name])), 0.5).greaterThan(0.5);
      chain = chain ? chain.ElseIf(here, draw[name]) : If(here, draw[name]);
    }
    // a place the kit has put away has no size, and one behind the round at the tunnel's end is not seen
    const hid = step(HIDDEN, V.cam.sub(at)).mul(step(0.5, W.haze.w)).mul(step(0.5, abs(V.kinds.x.sub(BOOKS))));
    P.assign(mix(vec3(0, -4000, 0), P, step(0.01, M.element(0).x).mul(hid.oneMinus())));
    carry.A.assign(vec4(shown, g.y.div(TAU), rnd, S.uv().x));
    carry.B.assign(vec4(kind, lit, level.mul(0.6), own.y)); // (its level holds back, or no hit would show on it)
    carry.C.assign(vec4(len, dims, S1.size.x));
    carry.L.assign(S1.look);
    let ahead = float(0); let behind = float(0);
    for (const axis of ['x', 'y', 'z']) {
      const dz = W.ringZ[axis].sub(P.z).toVar();
      const k = W.ringE[axis].mul(exp(sq(dz).div(-260)));
      ahead = ahead.add(k.mul(step(dz, 0))); behind = behind.add(k.mul(step(0, dz)));
    }
    carry.N.assign(vec4(N, ahead)); // (how near a kick's ring is, before it and behind it)
    carry.T.assign(vec4(A, behind));
    carry.P.assign(P);
    carry.E.assign(P.sub(cameraPosition));
    return P;
  });
  m.positionNode = put();

  // ---- what the tunnel looks like from place `p` along `d`: its ribs and the kicks' rings slide over whatever mirrors or bends it
  const rel = (uv, lod = float(0)) => S.texture(reliefOf(T), uv).level(lod);
  const tunnelAlong = (p, d, one, two) => {
    const side = length(d.xy).add(0.04).toVar();
    const go = clamp(d.z.div(side).mul(26), -260, 260).toVar();
    const z = p.z.add(go).toVar();
    const deep = sst(20, 230, abs(go)).toVar();
    const a = S.atan(d.x, d.y.negate()).toVar();
    const spots = rel(vec2(z.mul(0.021), a.mul(0.31))).toVar();
    let ring = float(0);
    for (const axis of ['x', 'y', 'z']) ring = ring.add(W.ringE[axis].mul(bell(z.sub(W.ringZ[axis]), 5)));
    const up = d.y.div(side).toVar();
    const wall = mix(one, two, spots.x).mul(spots.x.mul(0.5).add(0.12)).mul(sst(1, -0.8, up).mul(0.7).add(0.2)).toVar();
    wall.addAssign(mix(u.colA, u.colB, 0.5).mul(pow(W.ribAt(z), 3)).mul(u.bass.mul(0.8).mul(light).mul(extras).add(0.5)));
    wall.addAssign(mix(u.colA, u.colB, 0.4).mul(bell(d.x.div(side), 0.12)).mul(sst(-0.6, -0.95, up)).mul(0.9)); // the lane on the floor
    wall.addAssign(accent.mul(ring).mul(2.6));
    const end = V.hue.mul(sst(0.55, 0, side)).mul(step(d.z, 0)).mul(glow.mul(1.8).add(0.5));
    return mix(wall, W.air(u).mul(2), deep).add(end);
  };

  m.colorNode = Fn(() => {
    const A = carry.A; const B = carry.B; const C = carry.C; const L = carry.L;
    const p = carry.P;
    const see = p.sub(cameraPosition).toVar();
    const dist = length(see).toVar();
    see.divAssign(dist);
    const flat = faceNormal(S, carry.E).toVar();
    const n = normalize(carry.N.xyz).toVar();
    // (a face stands towards the eye, whichever way its corners run)
    flat.assign(flat.mul(select(dot(flat, see).greaterThan(0), float(-1), float(1))));
    n.assign(n.mul(select(dot(n, see).greaterThan(0.25), float(-1), float(1))));
    n.assign(normalize(mix(n, flat, step(0.5, mod(C.w, 2)))));
    const along = normalize(carry.T.xyz).toVar();
    const x = A.x.toVar(); const rnd = A.z; const lamp = step(0.5, A.w).toVar(); const floorOf = step(1.5, A.w).toVar();
    const kind = B.x; const level = B.z; const group = B.w;
    const lit = B.y.toVar();
    const s = x.mul(C.x).toVar(); // units along it
    const c = A.y.mul(C.y.add(C.z).mul(2)).toVar(); // and round it
    const end = min(x, x.oneMinus()).mul(C.x).toVar(); // units from its nearer end
    const near = sst(90, 25, dist).toVar();
    // (its grain gets coarser with the distance, or it would sparkle)
    const lod = max(S.log2(dist.mul(0.1)), 0).toVar();
    const grain = rel(vec2(s.mul(0.11).add(rnd.mul(3.7)), c.mul(0.11).add(rnd)), lod).toVar();
    const fineOf = () => rel(vec2(s.mul(0.43).add(rnd), c.mul(0.43)), lod.add(2)).x;
    const tint = mix(ctx.lib.own('wall').main, ctx.lib.own('wall').second, step(0.5, fract(rnd.mul(7)))).toVar();
    const mine = three(floor(rnd.mul(9)).add(group)).toVar();
    const deepInk = deepOf(S, mine).toVar();
    const alb = tint.mul(0.4).toVar();
    const rough = float(L.x).toVar(); const mirror = float(L.y).toVar(); const clear = float(L.z).toVar();
    const body = vec3(1).toVar(); // the colour of what is clear
    const emit = vec3(0).toVar();
    const bump = float(0.3).toVar();
    const one = vec3(ctx.lib.own('wall').main).toVar(); const two = vec3(ctx.lib.own('wall').second).toVar(); // the colours of the wall it stands on
    const facing = max(dot(n, see).negate(), 0).toVar();
    const beat = lit.mul(light).toVar();
    // how far up its light has filled it
    const fill = sst(0, 0.12, level.mul(1.15).add(0.08).sub(x));

    const cover = {
      rings: () => { // a tube of gas between two metal ends
        const ends = sst(0.85, 0.7, end).toVar();
        alb.assign(mix(vec3(0.02), tint.mul(0.3), ends));
        mirror.assign(mix(mirror, float(0.65), ends)); clear.assign(clear.mul(ends.oneMinus()));
        rough.assign(mix(rough, float(0.3), ends)); body.assign(mix(vec3(1), mine, 0.5));
        const gas = pow(facing, 1.6).mul(ends.oneMinus());
        emit.assign(deepInk.mul(gas).mul(beat.mul(1.9).add(fill.mul(0.6)).add(0.22)).add(vec3(1).mul(pow(facing, 9)).mul(ends.oneMinus()).mul(beat.mul(0.8).add(fill.mul(0.08)))));
        emit.addAssign(mine.mul(bell(end.sub(0.9), 0.1)).mul(beat.mul(2).add(0.35)));
        bump.assign(0.05);
      },
      hex: () => { // dark plates with their edges lit
        const at = abs(fract(A.y.mul(6)).sub(0.5)).mul(2).toVar(); // 1 on an edge
        const face = sst(0.86, 0.8, at).mul(sst(0.3, 0.42, end)).toVar();
        alb.assign(mix(tint.mul(0.12), tint.mul(0.035), face).mul(grain.x.mul(0.6).add(0.6)));
        const line = sst(0.1, 0.03, abs(at.sub(0.86))).add(sst(0.09, 0.03, abs(end.sub(0.36)))).min(1);
        const cell = floor(vec2(s.div(1.1), A.y.mul(6)));
        const on = step(0.72, hash21(S, cell.x.add(turn.mul(3)), cell.y.add(floor(rnd.mul(50))))).mul(face);
        emit.assign(mine.mul(line).mul(beat.mul(2.4).add(0.16)).add(deepInk.mul(on).mul(level.mul(1.6).add(beat).add(0.06))));
        rough.assign(mix(float(0.4), float(0.24), face));
        bump.assign(0.03);
      },
      veins: () => { // bone, warm where the light comes through, with a vein over it
        const bone = mix(vec3(0.62, 0.52, 0.42), tint, 0.25);
        const knot = sst(0.32, 0.08, min(x, x.oneMinus())).toVar();
        alb.assign(bone.mul(grain.x.mul(0.55).add(0.4)).mul(sst(0.1, 0.4, fineOf()).mul(0.35).add(0.65)).mul(0.75));
        body.assign(mix(vec3(1, 0.62, 0.42), mine, 0.45).mul(0.75));
        const net = bell(grain.x.sub(0.5), 0.028).mul(near.mul(0.6).add(0.4)).toVar();
        emit.assign(mine.mul(net).mul(beat.mul(2.6).add(level.mul(0.8)).add(0.12)).add(deepInk.mul(pow(facing.oneMinus(), 2)).mul(0.1).add(deepInk.mul(knot).mul(beat.mul(0.6)))));
        bump.assign(0.7);
      },
      data: () => { // black glass with code running in it
        alb.assign(vec3(0.012));
        if (ctx.atlas) {
          const col = floor(c.div(0.8)).toVar();
          const drop = s.div(0.8).sub(flow.mul(hash21(S, col, group.add(3)).mul(5).add(2))).toVar();
          const code = codeCell(S, ctx.atlas, vec2(mod(floor(drop), 40), col.add(floor(rnd.mul(90)))), vec2(fract(drop), fract(c.div(0.8)).oneMinus()), floor(flow), float(0.05), { min: 3, max: 12 });
          emit.assign(mix(mine, vec3(1), beat.mul(0.4)).mul(code.cover).mul(near.mul(0.6).add(0.4)).mul(step(0.3, hash21(S, col, rnd))).mul(level.mul(1.3).add(beat.mul(2)).add(0.35)));
        }
        // (a hit turns it over, as it does the screens on the wall: dark letters on a lit ground)
        const face = sst(0.3, 0.5, end).mul(sst(0.16, 0.1, abs(fract(A.y.mul(4).add(0.5)).sub(0.5)).sub(0.32))).toVar();
        const back = sst(0.2, 1.6, end).mul(0.75).add(0.25).mul(sst(0.36, 0.05, abs(fract(A.y.mul(4).add(0.5)).sub(0.5))).mul(0.7).add(0.3));
        emit.assign(mix(emit, deepInk.mul(sst(0.05, 0.4, max(max(emit.x, emit.y), emit.z)).mul(0.94).oneMinus()).mul(back).mul(beat).mul(1.5), sst(0.15, 0.4, beat).mul(face)));
        emit.addAssign(deepInk.mul(sst(0.07, 0.02, abs(end.sub(0.24)))).mul(beat.mul(2).add(0.12)));
        bump.assign(0.02);
      },
      carved: () => { // blocks with a rune cut in each face
        alb.assign(mix(tint, vec3(0.45, 0.4, 0.36), 0.3).mul(grain.x.mul(0.7).add(0.22)).mul(fineOf().mul(0.5).add(0.65)).mul(0.62));
        // the rune: a stave across the face and two arms on it, another on every face
        const side = floor(A.y.mul(4).add(0.5)).toVar();
        const high = select(mod(side, 2).lessThan(0.5), C.z, C.y).toVar(); // (how wide that face is)
        const f = vec2(x.sub(0.5).mul(C.x), fract(A.y.mul(4).add(0.5)).sub(0.5).mul(high).mul(1.25)).div(min(high, C.x).mul(0.72)).toVar();
        const key = hash21(S, side, floor(rnd.mul(97))).toVar();
        const to = (a, b) => { const e = b.sub(a); const v = f.sub(a); return length(v.sub(e.mul(clamp(dot(v, e).div(max(dot(e, e), 1e-4)), 0, 1)))); };
        const hand = step(0.5, fract(key.mul(13))).mul(2).sub(1).toVar();
        const j = floor(key.mul(3)).sub(1).mul(0.16).toVar(); const k = floor(fract(key.mul(7)).mul(3)).sub(1).mul(0.16).toVar();
        const cut = min(min(to(vec2(0, -0.46), vec2(0, 0.46)), to(vec2(0, j.add(0.12)), vec2(hand.mul(0.34), j.add(0.36)))), min(to(vec2(0, k.sub(0.16)), vec2(hand.mul(-0.34), k.add(0.08))), to(vec2(hand.mul(0.34), j.add(0.36)), vec2(hand.mul(0.34), j.sub(0.04))))).toVar();
        const rune = sst(float(0.075).add(dist.mul(0.0004)), 0.035, cut).mul(sst(0.3, 0.5, end)).toVar();
        alb.mulAssign(rune.mul(-0.8).add(1));
        emit.assign(mine.mul(rune).mul(beat.mul(3).add(level.mul(1.3)).add(0.3)).add(deepInk.mul(sst(0.22, 0.02, end)).mul(beat.mul(1.6).add(0.1))));
        bump.assign(1.1);
      },
      vents: () => { // milled steel: brushed, bolted, slots with a lamp behind them
        const brushed = rel(vec2(s.mul(0.02).add(rnd), c.mul(1.3)), lod.add(2)).x;
        alb.assign(mix(tint, vec3(0.5), 0.45).mul(brushed.mul(0.18).add(0.1)));
        rough.assign(brushed.mul(0.25).add(0.22));
        const slot = sst(0.32, 0.24, abs(fract(s.div(0.95)).sub(0.5))).mul(sst(1, 1.15, end)).mul(sst(0.36, 0.3, abs(fract(A.y.mul(4).add(0.5)).sub(0.5)))).toVar();
        const bolt = sst(0.2, 0.13, length(vec2(end.sub(0.55), fract(c.div(1.1)).sub(0.5).mul(1.1)))).toVar();
        alb.assign(mix(alb, vec3(0.004), slot)); mirror.assign(mirror.mul(slot.mul(-0.95).add(1)));
        alb.addAssign(vec3(0.12).mul(bolt));
        emit.assign(mix(deepInk, vec3(1), beat.mul(0.2)).mul(slot).mul(beat.mul(2.6).add(fill.mul(0.9)).add(0.22)));
        bump.assign(0.12);
      },
      geode: () => { // crystal: planes inside it, its foot alight
        alb.assign(mine.mul(0.05));
        body.assign(mix(vec3(1), mine, 0.72).mul(1.3));
        const plane = abs(fract(s.mul(0.35).add(c.mul(0.22)).add(dot(see, n).mul(1.7)).add(rnd.mul(5))).sub(0.5));
        const inner = sst(0.06, 0, plane).mul(grain.x);
        emit.assign(deepInk.mul(sst(0.75, 0, x).mul(beat.mul(1.6).add(level.mul(0.8)).add(0.14))).add(mix(mine, vec3(1), 0.5).mul(inner).mul(beat.mul(1.1).add(0.22))));
        bump.assign(0.03);
      },
      led: () => { // a panel of round lamps
        const q = vec2(s.div(0.62), c.div(0.62)).toVar();
        const cell = floor(q).toVar();
        const spot = sst(0.42, 0.3, length(fract(q).sub(0.5))).mul(sst(0.2, 0.35, end)).toVar();
        const at = cell.x.add(0.5).mul(0.62).div(C.x).toVar();
        const mid = abs(at.sub(0.5)).mul(2);
        const on = step(mid, level.mul(1.2).add(beat.mul(0.7)).add(0.06)).toVar();
        const hue = mix(mix(u.colB, u.colA, sst(0.1, 0.5, mid)), accent, sst(0.55, 0.95, mid));
        alb.assign(vec3(0.012).add(spot.mul(0.02)));
        emit.assign(mix(hue.mul(on.mul(beat.mul(1.4).add(1.15)).add(0.05)).mul(spot), hue.mul(on).mul(0.45), sst(60, 130, dist)));
        bump.assign(0.02);
      },
      ice: () => {
        const pale = ctx.lib.own('ice').main;
        const cold = mix(pale, vec3(0.62, 0.86, 1), 0.45).toVar();
        const frost = sst(0.55, 0.85, grain.x.add(n.y.mul(0.3)).add(sst(0.5, 0, end).mul(0.25))).toVar();
        alb.assign(mix(cold, vec3(1), 0.12).mul(frost.mul(0.42).add(0.03)));
        clear.assign(clear.mul(frost.mul(-0.8).add(1))); rough.assign(mix(rough, float(0.65), frost));
        body.assign(cold.mul(1.25)); one.assign(cold.mul(0.9)); two.assign(cold.mul(cold).mul(0.35));
        // planes it has cracked along, lit through, and the lamp in its middle
        const plane = abs(fract(s.mul(0.27).add(c.mul(0.13)).add(dot(see, n).mul(1.3)).add(rnd.mul(5))).sub(0.5));
        const crack = sst(0.05, 0, plane).mul(grain.x).mul(frost.oneMinus());
        const core = pow(facing, 3).mul(sst(0.55, 0.1, abs(x.sub(0.5)))).mul(frost.mul(-0.6).add(1));
        emit.assign(mix(cold, vec3(1), 0.5).mul(crack).mul(beat.mul(1.4).add(0.25)).add(mix(cold.mul(cold), deepInk, 0.55).mul(core).mul(beat.mul(2.2).add(level.mul(0.9)).add(0.12))));
        bump.assign(0.12);
      },
      glass: () => { // clear, a glowing wire in the middle of it
        alb.assign(vec3(0.01));
        body.assign(mix(vec3(1), tint, 0.25));
        const wire = pow(facing, 60).mul(sst(0.5, 0.9, end));
        emit.assign(mix(mine, vec3(1), 0.35).mul(wire).mul(beat.mul(4).add(fill.mul(1.4)).add(0.25)).add(deepInk.mul(pow(facing, 4)).mul(beat.mul(0.7))));
        emit.addAssign(outsideOf(ctx, p, mine).mul(0.35).mul(facing));
        bump.assign(0.02);
      },
      liquid: () => {
        const water = mix(u.colA, u.colB, rnd).toVar();
        alb.assign(water.mul(0.02));
        body.assign(mix(vec3(1), water, 0.7).mul(1.2)); one.assign(water.mul(0.6)); two.assign(mine.mul(0.25));
        // slow waves on it, a net of light in it as on the wall, its middle alight
        const w1 = s.mul(1.1).add(u.time.mul(1.9)).add(grain.x.mul(3)); const w2 = c.mul(0.9).sub(u.time.mul(1.4)).add(grain.x.mul(2.5));
        n.assign(normalize(n.add(along.mul(cos(w1).mul(0.2))).add(cross(n, along).mul(cos(w2).mul(0.2)))));
        const net = bell(sin(w1.add(sin(w2).mul(1.3))).add(sin(w2.mul(1.3).sub(w1.mul(0.6)))), 0.16);
        emit.assign(mix(water, vec3(1), 0.45).mul(net).mul(level.mul(0.9).add(beat.mul(1.3)).add(0.16)).add(deepInk.mul(pow(facing, 3)).mul(beat.mul(1.7).add(level.mul(0.6)).add(0.08))));
        bump.assign(0);
      },
    };
    // (found by halves: four steps to any of them)
    const known = SURFACE_ORDER.map((name, i) => i).filter((i) => cover[SURFACE_ORDER[i]]);
    const find = (from, to) => {
      if (from === to) { cover[SURFACE_ORDER[known[from]]](); return; }
      const mid = (from + to) >> 1;
      If(kind.lessThan(known[mid] + 0.5), () => find(from, mid)).Else(() => find(mid + 1, to));
    };
    If(kind.lessThan(known.at(-1) + 0.5), () => find(0, known.length - 1));

    // a lamp: the light itself behind a dark frame, whatever the wall. Between the hits it is dark glass with a thread that glows in it; a hit fills it, white
    // in its middle and deep in colour to its edge
    const bulb = max(lamp.mul(sst(0.12, 0.3, end)), floorOf).toVar();
    alb.assign(mix(alb, vec3(0.02), lamp));
    clear.mulAssign(lamp.oneMinus());
    const gas = pow(facing, 1.3).mul(0.8).add(0.25).mul(beat.mul(2.6).add(level.mul(0.16)).add(0.035));
    const core = pow(facing, 4).mul(beat.mul(3.4)).add(sst(0.93, 0.995, facing).mul(level.mul(0.7).add(0.3)));
    emit.assign(mix(emit, deepInk.mul(gas).add(mix(deepInk, vec3(1), beat.mul(0.6).add(0.35).min(0.9)).mul(core)), bulb));
    // the dome: rows of light that run out from its middle
    const rows = sst(0.36, 0.1, abs(fract(x.mul(5).sub(flow.mul(1.6))).sub(0.5))).mul(sst(1, 0.9, x));
    emit.assign(mix(emit, deepInk.mul(rows.mul(0.8).add(0.25)).mul(beat.mul(3).add(0.25)).add(vec3(1).mul(exp(sq(x).mul(-14))).mul(beat.mul(2.6).add(0.15))), floorOf));

    // (a bright one keeps its colour: its strongest part is held under 1.5)
    emit.mulAssign(float(1.5).div(max(emit.x, max(emit.y, emit.z)).add(1.5)));

    n.assign(normalize(n.add(along.mul(grain.y.mul(bump).mul(near))).add(cross(n, along).mul(grain.z.mul(bump).mul(near)))));
    const seen = max(dot(n, see).negate(), 0.02).toVar();
    // ---- the light: two lamps on the flight, the kicks' rings, the tunnel's end behind it, the floor's lane under it
    const sum = vec3(0).toVar();
    const gleam = float(2).div(sq(sq(max(rough, 0.08)))).toVar();
    const f0 = mix(vec3(0.04), mix(tint, vec3(0.8), 0.45), mirror).toVar();
    const on = sst(-58, -98, p.z.sub(V.cam)).toVar(); // the nearer lamp for what is near, the further one for the rest
    const reach = mix(float(21), float(40), on).toVar();
    const to = mix(V.lampA, V.lampB, on).sub(p).toVar();
    const d2 = dot(to, to).toVar();
    const l = to.mul(S.inverseSqrt(d2)).toVar();
    const spec = pow(max(dot(n, normalize(l.sub(see))), 0), gleam).mul(min(gleam.add(2).mul(0.04), 60));
    sum.addAssign(mix(V.colourA, V.colourB, on).mul(sq(reach).mul(mix(float(2.3), float(2.9), on)).div(d2.add(sq(reach)))).mul(alb.mul(max(dot(n, l), 0)).add(f0.mul(spec).mul(max(dot(n, l).add(0.2), 0)))));
    const ahead = carry.N.w; const behind = carry.T.w;
    sum.addAssign(alb.add(0.02).mul(accent).mul(ahead.mul(max(n.z.mul(-0.75).add(0.25), 0)).add(behind.mul(max(n.z.mul(0.75).add(0.25), 0)))).mul(6));
    sum.addAssign(alb.mul(V.hue).mul(max(n.z.negate().mul(0.8).add(0.2), 0)).mul(glow.mul(1.1).add(0.35)));
    sum.addAssign(alb.mul(mix(u.colA, u.colB, 0.5)).mul(max(n.y.mul(-0.4).add(0.5), 0)).mul(0.55));
    // what it mirrors, and what is seen through it
    const rim = pow(seen.oneMinus(), 5).toVar();
    const fres = f0.add(vec3(1).sub(f0).mul(rim).mul(rough.oneMinus())).toVar();
    // (one look: a clear one bends it, any other throws it back, and so does a clear one far off)
    const way = reflect(see, n).toVar();
    If(clear.greaterThan(0.02), () => { way.assign(mix(way, see.add(n.mul(seen.mul(0.55).add(0.12).negate())), near)); });
    sum.addAssign(tunnelAlong(p, normalize(way), one, two).mul(fres.mul(rough.mul(-0.8).add(1.15)).add(body.mul(clear).mul(rim.oneMinus()).mul(1.1))));
    sum.addAssign(emit.mul(extras.mul(0.5).add(0.5)));
    // the light behind it catches its outline
    sum.addAssign(V.hue.mul(pow(seen.oneMinus(), 3)).mul(glow.mul(0.55).add(0.1)).mul(max(see.z.negate(), 0)));
    return vec4(mix(sum, W.air(u), W.far(dist)).mul(u.fade), 1);
  })();
  return m;
}
