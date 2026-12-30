/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The great lute, in four forms (./lute-forms.js), of which a visit has two (./meeting.js). This file puts them together and draws the first one.
//
// Inside a great lute: a bowl of rounded staves in two woods, with a thread of light laid between each pair, and a soundboard
// overhead whose carved roses let the day in. The lace of a rose stands in the dusty air as rays and lies on the staves as light.
// Each thread carries one band: a note starts at the camera and runs off down the hall. Eight strings hang under the board, and
// rows of felt hammers strike them, a row further off a little later; a struck string blurs between its rests.
// To a beat the lute is played (./lute-play.js), and every form plays the same strokes: the hammers fall on the kick and the snare, light runs from each along its string and
// the threads under it into the wood beside them, the day goes out through a build and is back with the drop.
//
// The room's numbers: y 0 the flight's axis, the bowl's lowest near `BACK`, the board at `TOP`, the strings at `STRING`.

import { FORMS, luteTools, sizesOf } from './lute-forms.js';
import {
  HAMMER, ROW, ROWS, STRINGS, createLute,
} from './lute-play.js';
import viol from './lute-viol.js';
import wires from './lute-wires.js';
import { createMeeting, shapeSteps } from './meeting.js';
import { MIDDLE } from './mood.js';
import { lerp as mix1, mod as modOf } from '../num.js';

const BACK = -12.5;
const TOP = 17;
const STRING = 11.9;
const STAVES = 13;
const PART = ROW * 3;
/** The roses: how far apart, how wide, and where the first stands: midway between two rows of hammers. */
const ROSE = Object.freeze({ step: ROW * 2, at: ROW / 2, r: 6.2 });
const GAP = 1.75;
const TAU = Math.PI * 2;

/** The first form, the bowl of the lute. */
const bowlForm = {
  dens: 0.0062,
  build({ kit, side, tools }) {
    const { T, S, U, u, sst } = kit;
    const {
      float, vec2, vec3, vec4, max, min, abs, mix, dot, normalize, length, pow, exp, sin, cos, floor, fract, mod, cross, varying, positionGeometry, normalGeometry, cameraPosition, instanceIndex, select,
    } = S;
    const {
      stage, dayAt, cellOf, ownOf, struck, view, wood, lay, spruce, ahead,
    } = tools;
    const world = (p) => kit.toWorld(p);
    // the bowl swells and draws in along its length
    const halfW = (z) => cos(z.mul(TAU / 190)).mul(2.6).add(cos(z.mul(TAU / 83)).mul(0.8)).add(17);
    const day = mix(u.colA, vec3(1, 0.9, 0.74), 0.7);
    const sunward = normalize(vec3(U.tilt.x.negate(), 1, U.tilt.y.negate()));

    kit.sky = (rd) => mix(u.colB.mul(0.012), day.mul(vec3(0.07, 0.045, 0.03)).mul(stage.day.y), sst(-0.5, 0.7, rd.y));
    kit.amb = (n, p) => {
      const near = cos(p.z.sub(ROSE.at).mul(TAU / ROSE.step)).mul(0.5).add(0.5);
      return mix(u.colB.mul(0.06), day.mul(vec3(0.24, 0.175, 0.125)), n.y.mul(0.5).add(0.5)).mul(near.mul(0.9).add(0.35)).mul(U.loud.mul(0.4).add(0.8)).mul(dayAt(p.z));
    };
    // what the varnish mirrors: a dim hall, and the roses overhead as pools of light
    kit.env = (r, p, rough) => {
      const at = kit.toRoom(p).toVar();
      const up = max(r.y, 0.06).toVar();
      const hit = at.xz.add(r.xz.mul(max(float(TOP).sub(at.y), 0).div(up)));
      const pane = length(roseOf(hit)).toVar();
      const wide = rough.mul(9).add(ROSE.r);
      const glow = exp(pane.mul(pane).div(wide.mul(wide)).negate()).mul(sst(0.05, 0.55, r.y)).mul(sst(26, 6, abs(hit.x)));
      return mix(u.colB.mul(0.07), day.mul(vec3(0.2, 0.13, 0.08)), sst(-0.2, 0.8, r.y)).add(day.mul(glow).mul(0.42)).mul(dayAt(p.z));
    };
    /** How far `q` (units from the rose's middle) is inside an opening of the carving: over 0 in the open, under 0 in the wood. */
    const roseAt = (q) => {
      const R = ROSE.r;
      const r = length(q).toVar();
      const a = mod(S.atan(q.y, q.x).add(TAU / 24), TAU / 12).sub(TAU / 24).toVar();
      const p = vec2(cos(a), abs(sin(a))).mul(r).toVar();
      const ring = (at, w) => abs(r.sub(R * at)).sub(w);
      const loop = (x, y, rr, w) => abs(length(p.sub(vec2(R * x, R * y))).sub(R * rr)).sub(w);
      const c15 = Math.cos(TAU / 24); const s15 = Math.sin(TAU / 24);
      const lace = min(loop(0.68, 0, 0.27, 0.1), loop(0.68 * c15, 0.68 * s15, 0.27, 0.1));
      const heart = min(loop(0.27, 0, 0.15, 0.08), ring(0.4, 0.12));
      const spoke = max(abs(p.y).sub(0.07), max(float(R * 0.4).sub(r), r.sub(R * 0.62)));
      return min(min(min(lace, heart), min(spoke, ring(0.95, 0.1))), float(R).sub(r));
    };
    const roseOf = (q) => vec2(q.x, mod(q.y.sub(ROSE.at).add(ROSE.step / 2), ROSE.step).sub(ROSE.step / 2));
    const mask = (q) => sst(-0.2, 0.32, roseAt(q)).mul(1.5);
    /** The day that falls through a rose onto the place `p` with the normal `n`: its lace, softer the further it fell. */
    const lace = (p, n) => {
      const r = kit.toRoom(p).toVar();
      const drop = max(float(TOP).sub(r.y), 0).toVar();
      const q = roseOf(r.xz.sub(U.tilt.mul(drop))).toVar();
      const lit = float(0).toVar();
      S.If(dot(q, q).lessThan(ROSE.r * ROSE.r), () => {
        const soft = drop.mul(0.006).add(0.03);
        lit.assign(sst(soft.negate(), soft, roseAt(q)));
      });
      return day.mul(lit).mul(max(dot(n, sunward), 0)).mul(U.loud.mul(1.6).add(2.8)).mul(dayAt(p.z));
    };

    // the bowl
    const zGrid = kit.rows([[-16, 60, 1], [60, 124, 2], [124, 300, 4]]);
    const bz = side.within(kit.rowZ(positionGeometry.y, 4));
    const bowlAt = (a, z) => {
      const t = a.mul(Math.PI);
      const s = fract(a.mul(STAVES)).mul(2).sub(1);
      const round = float(1).sub(s.mul(s)).mul(0.62);
      const w = halfW(z).sub(round);
      return vec3(cos(t).negate().mul(w), float(TOP).sub(pow(sin(t), 0.8).mul(float(TOP - BACK).sub(round))), z);
    };
    const across = [];
    for (let k = 0; k < STAVES; k++) for (const s of [0.004, 0.04, 0.16, 0.34, 0.5, 0.66, 0.84, 0.96, 0.996]) across.push((k + s) / STAVES);
    const b0 = bowlAt(positionGeometry.x, bz);
    const e = 0.0006;
    const inward = select(fract(positionGeometry.x.mul(STAVES)).greaterThan(0.5), float(-e), float(e));
    const bT = bowlAt(positionGeometry.x.add(inward), bz).sub(b0).mul(select(inward.greaterThan(0), float(1), float(-1)));
    const bAt = varying(world(b0), 'bowlAt');
    const bN = varying(kit.bend(normalize(cross(vec3(0, 0, -1), bT)), bz), 'bowlN');
    const bQ = varying(vec3(positionGeometry.x.mul(STAVES), bz, b0.y), 'bowlQ');
    // how brightly the nearest thread is struck, worked out at the corners: with its weight, 0 in the middle of a stave where the next one takes over
    const nearest = floor(positionGeometry.x.mul(STAVES).add(0.5)).add(STRINGS - 1);
    const bBeaten = varying(min(struck(nearest, bz).x.add(ownOf(nearest).x.mul(0.6)), 1.8).mul(abs(fract(positionGeometry.x.mul(STAVES)).mul(2).sub(1))), 'bowlBeaten');
    const bowl = kit.body('instrument-bowl', kit.grid(Float32Array.from(across), zGrid), {
      place: world(b0), order: 2,
      colour: () => {
        const p = bAt;
        const { V, near, dist } = view(p);
        const id = floor(bQ.x).toVar();
        const s = fract(bQ.x).mul(2).sub(1).toVar();
        const z = bQ.y;
        const n1 = normalize(bN).toVar();
        const n0 = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const dark = mod(id, 2).toVar();
        const g = wood(z.add(id.mul(37)), s.mul(1.7).add(id.mul(9)), near);
        // the maple's flame: bands whose fibres lean to and fro, so they turn as one flies along them
        const fl = sin(z.mul(1.5).add(s.mul(1.3)).add(kit.rel(vec2(s.mul(0.03).add(id.mul(0.19)), z.mul(0.011))).x.mul(17))).mul(near.mul(0.55).add(0.45)).toVar();
        const sheen = pow(max(dot(normalize(n0.add(vec3(0, 0, fl.mul(0.5)))), V.negate()), 0), 1.6);
        const maple = lay(g.tone, vec3(0.42, 0.19, 0.07), vec3(1, 0.62, 0.3)).mul(fl.mul(0.24).add(1)).mul(sheen.mul(0.9).add(0.45));
        const rosewood = lay(g.tone, vec3(0.06, 0.02, 0.017), vec3(0.3, 0.11, 0.065));
        const edge = float(1).sub(abs(s)).toVar();
        const seam = edge.mul(2.1).toVar();
        // strips of parchment glued across the staves, one to a hand of hammers
        const hz = abs(mod(z.add(ROW / 4), ROW / 2).sub(ROW / 4)).toVar();
        const strip = sst(0.92, 0.86, hz).toVar();
        const lip = exp(hz.sub(0.9).mul(9).pow2().negate());
        const paper = vec3(0.6, 0.5, 0.36).mul(kit.rel(vec2(z.mul(0.21), bQ.x.mul(0.33))).x.mul(0.5).add(0.6));
        const alb = mix(mix(maple, rosewood, dark), paper, strip.mul(0.72)).mul(sst(0, 0.5, seam).mul(0.75).add(0.25)).mul(lip.mul(-0.5).add(1)).toVar();
        const n = normalize(n0.add(vec3(0, 0, fl.mul(0.05).mul(dark.oneMinus())))).toVar();
        // the thread between two staves: its band, further off a little later
        const line = floor(bQ.x.add(0.5)).toVar();
        const band = abs(line.sub(STAVES / 2)).mul(2.1).add(1);
        // (the bands' only while they are seen)
        const level = float(0).toVar();
        S.If(stage.on.lessThan(0.99), () => { level.assign(kit.heard(band, ahead(z)).max(0).mul(float(1).sub(stage.on))); });
        level.addAssign(bBeaten.div(max(abs(s), 0.05)).mul(stage.on));
        const thin = dist.mul(0.0011).add(0.034).toVar();
        const wire = sst(thin.mul(1.6), thin.mul(0.5), seam).mul(float(0.034).div(thin).min(1)).toVar();
        const tone = mix(u.colAccent, u.colA, abs(sst(1, 6, abs(line.sub(STAVES / 2))).sub(stage.flip))).toVar();
        const inside = sst(0.5, 1.5, line).mul(sst(STAVES - 0.5, STAVES - 1.5, line));
        // (what glows of itself steps back twice as far while a light stands in it)
        const own = kit.U.own.mul(kit.U.own);
        const glow = tone.mul(wire.mul(level.mul(stage.on.mul(-2.6).add(6)).add(stage.on.mul(-0.2).add(0.35))).add(exp(seam.mul(-3.2)).mul(level.mul(level)).mul(0.5))).mul(inside).mul(own);
        // and the wood on both sides of a struck one is lit by it, up to the back of the stave
        const spill = tone.mul(alb).mul(pow(max(float(1).sub(seam.div(2.1)), 0), 2)).mul(level.mul(stage.on).mul(2.2)).mul(inside).mul(own);
        const ao = sst(TOP + 0.5, TOP - 5, bQ.z).mul(0.6).add(0.4).mul(sst(0, 0.7, seam).mul(0.5).add(0.5));
        return kit.seal(kit.air(kit.light({
          p, n, V, alb, rough: mix(mix(float(0.3), float(0.2), dark), float(0.75), strip), f0: vec3(0.045), ao, gloss: mix(float(1.1), float(0.3), strip), emit: alb.add(0.025).mul(lace(p, n0)).add(glow).add(spill),
        }), p), null, p);
      },
    });

    // the soundboard and its roses
    const tz = side.within(kit.rowZ(positionGeometry.y, 4));
    const tx = positionGeometry.x.mul(halfW(tz).add(0.6));
    const topP = vec3(tx, TOP, tz);
    const tAt = varying(world(topP), 'boardAt');
    const tQ = varying(vec3(tx, tz, halfW(tz)), 'boardQ');
    const board = kit.body('instrument-board', kit.grid(kit.span(8, -1, 1), zGrid), {
      place: world(topP), order: 1,
      colour: () => {
        const p = tAt;
        const { V, near, dist } = view(p);
        const q = roseOf(tQ.xy).toVar();
        const g = wood(tQ.y, tQ.x, near);
        const ray = sst(0.66, 0.8, kit.rel(vec2(tQ.x.mul(0.5), tQ.y.mul(0.34))).x).mul(near).mul(0.14);
        const r = length(q).toVar();
        // rings of inlay round the rose
        const inlay = sst(0.12, 0.05, abs(r.sub(ROSE.r + 0.55))).add(sst(0.12, 0.05, abs(r.sub(ROSE.r + 1.05)))).toVar();
        const alb = mix(spruce(g.tone.add(ray)), vec3(0.03, 0.015, 0.012), inlay.mul(0.85)).toVar();
        const open = float(0).toVar();
        const wall = float(0).toVar();
        const lip = float(0).toVar();
        S.If(r.lessThan(ROSE.r), () => {
          const blur = dist.mul(0.0016).add(0.012).toVar();
          const d = roseAt(q).toVar();
          // the carving is thick: a ray that enters an opening may still meet its side
          const past = roseAt(q.add(V.xz.div(max(V.y, 0.12)).mul(0.4))).toVar();
          const inside = sst(blur.negate(), blur, d).toVar();
          open.assign(sst(blur.negate(), blur, past).mul(inside));
          wall.assign(inside.sub(open).max(0));
          lip.assign(exp(max(d.negate(), 0).mul(-9)));
        });
        const n = normalize(vec3(g.slope.mul(0.12), -1, 0));
        const sun = dayAt(tQ.y).toVar();
        const edge = tQ.z.sub(abs(tQ.x));
        const col = kit.light({ p, n, V, alb, rough: float(0.6), f0: vec3(0.035), ao: sst(-0.4, 5, edge).mul(0.7).add(0.3), gloss: float(0.4), emit: day.mul(lip).mul(0.3).mul(sun) });
        const cloud = kit.rel(tQ.xy.mul(0.02).add(U.t.mul(0.004))).x;
        const out = day.mul(cloud.mul(1.4).add(1.7)).mul(U.loud.mul(0.6).add(0.75)).mul(sun);
        const side = day.mul(vec3(1, 0.58, 0.32)).mul(0.75).mul(sun);
        return kit.seal(kit.air(col.mul(open.add(wall).oneMinus()).add(side.mul(wall)).add(out.mul(open)), p), null, p);
      },
    });

    // the woodwork: braces of the board, the hammers' rails and what they hang from
    const wide = 38;
    const put = (g, x, y, z) => g.translate(x, y, z);
    const works = [];
    for (let k = 0; k < 3; k++) {
      works.push([put(kit.block(wide, 1.7, 0.8, 0.26, 2), 0, 16.7, -ROW * k), 0], [put(kit.block(26, 0.85, 1.05, 0.2, 2), 0, 9.05, -ROW * k), 0], [put(kit.block(17, 0.16, 0.7, 0.07, 1), 0, 9.55, -ROW * k), 3]);
      for (const x of [-10.6, 10.6]) works.push([put(kit.turned([[0.01, 9.2], [0.46, 9.2], [0.5, 9.6], [0.3, 10], [0.24, 11.2], [0.34, 12.6], [0.22, 14], [0.3, 15.4], [0.52, 15.9], [0.52, 16.6]], 14), x, 0, -ROW * k), 1]);
    }
    const wCell = kit.cell(float(instanceIndex), PART, 1);
    const wg = positionGeometry;
    const wz = wCell.z.add(wg.z);
    const wLocal = side.put(vec3(wg.x, wg.y, wz), wCell.z);
    const wAt = varying(world(wLocal), 'worksAt');
    const wN = varying(kit.bend(normalGeometry, wz), 'worksN');
    const wQ = varying(vec3(wg.x, wg.y, wz), 'worksQ');
    const wPart = varying(S.attribute('part', 'float'), 'worksPart');
    const woodwork = kit.body('instrument-works', kit.merge(works), {
      place: world(wLocal), count: 5, side: T.FrontSide,
      colour: () => {
        const p = wAt;
        const { V, near } = view(p);
        const part = floor(wPart.add(0.5)).toVar();
        const q = wQ;
        const a = select(part.equal(1), q.y, q.x);
        const c = select(part.equal(1), q.x.add(q.z), q.y.add(q.z));
        const g = wood(a, c.mul(1.2).add(7), near);
        const felt = part.equal(3);
        const alb = select(felt, mix(u.colAccent.mul(0.35), vec3(0.2, 0.03, 0.03), 0.3), lay(g.tone, vec3(0.1, 0.04, 0.022), vec3(0.42, 0.2, 0.09)));
        const n = normalize(normalize(wN).add(vec3(0, g.slope.mul(0.06), 0)));
        const ao = sst(17.4, 15.4, q.y).mul(0.4).add(0.6).mul(sst(18, 11, abs(q.x)).mul(0.4).add(0.6));
        return kit.seal(kit.air(kit.light({ p, n, V, alb, rough: select(felt, float(0.95), float(0.34)), f0: vec3(0.045), ao, gloss: select(felt, float(0.1), float(1)), emit: alb.add(0.02).mul(lace(p, n)) }), p), null, p);
      },
    });

    // the strings: wound wire, and the blur of the ones that sound
    const stringX = (k) => k.sub((STRINGS - 1) / 2).mul(GAP);
    const stringY = (k) => float(STRING).sub(stringX(k).mul(stringX(k)).mul(0.012));
    const belly = (z) => abs(sin(z.mul(Math.PI / ROW))).mul(0.95).add(0.05);
    const bow = (k, z) => mix(kit.heard(k.mul(1.9).add(0.5), ahead(z)).max(0), min(struck(k, z).y.mul(0.9).add(ownOf(k).y.mul(0.6)), 1.5), stage.on).mul(belly(z));
    /** Where a slow swing has the string: between two rows of hammers this way, between the next two that. */
    const slow = (k, z) => ownOf(k).zw.mul(sin(z.mul(Math.PI / ROW))).mul(stage.on);
    const si = float(instanceIndex);
    const sz = side.within(kit.rowZ(positionGeometry.y, 4));
    const thickOf = (k) => float(0.15).sub(k.mul(0.013));
    const swing0 = sin(U.t.mul(23).add(si.mul(2))).mul(bow(si, sz)).mul(0.16);
    const ca = positionGeometry.x;
    // far off a wire is never thinner than the screen can show
    const gauge = max(thickOf(si), max(U.cam.z.sub(sz), 0).mul(0.0011));
    const slow0 = slow(si, sz);
    const wide0 = gauge.mul(ownOf(si).x.mul(stage.on).mul(0.5).add(1));
    const wireP = vec3(stringX(si).add(cos(ca).mul(wide0)).add(swing0).add(slow0.x), stringY(si).add(sin(ca).mul(wide0)).add(slow0.y), sz);
    const wAt2 = varying(world(wireP), 'wireAt');
    const wireN = varying(vec3(cos(ca), sin(ca), 0), 'wireN');
    const wireQ = varying(vec4(si, bow(si, sz), sz, mix(float(0), struck(si, sz).x.add(ownOf(si).x), stage.on)), 'wireQ');
    const wire = kit.body('instrument-wire', kit.grid(kit.span(8, 0, TAU), kit.rows([[-16, 60, 1], [60, 260, 4]])), {
      place: world(wireP), count: STRINGS,
      colour: () => {
        const p = wAt2;
        const { V, dist } = view(p);
        const wound = sin(wireQ.z.mul(48)).mul(sst(16, 6, dist)).mul(sst(5.5, 4.5, wireQ.x));
        const n = normalize(wireN.add(vec3(0, 0, wound.mul(0.55))));
        const metal = mix(vec3(0.95, 0.62, 0.34), vec3(0.82, 0.84, 0.88), sst(3, 5, wireQ.x));
        const glow = mix(u.colAccent, u.colA, wireQ.x.div(7)).mul(wireQ.y.mul(0.75).add(wireQ.w.mul(0.8))).mul(kit.U.own);
        return kit.seal(kit.air(kit.light({ p, n, V, alb: metal.mul(0.12), rough: float(0.32), f0: metal.mul(0.85), emit: glow.add(metal.mul(day).mul(0.05).mul(stage.day.y)) }), p), null, p);
      },
    });
    const swept = length(slow(si, sz)).toVar();
    const blurW = bow(si, sz).mul(0.44).add(0.02);
    // (a slow one leaves a veil from its rest to where it is)
    const blurP = vec3(stringX(si).add(positionGeometry.x.mul(blurW)), stringY(si), sz).add(vec3(slow(si, sz).mul(positionGeometry.x.mul(0.5).add(0.5)), 0));
    const blAt = varying(world(blurP), 'blurAt');
    const blQ = varying(vec4(positionGeometry.x, bow(si, sz), si, swept), 'blurQ');
    const blur = kit.body('instrument-blur', kit.grid(kit.span(4, -1, 1), kit.rows([[-16, 60, 1], [60, 180, 4]])), {
      place: world(blurP), count: STRINGS, additive: true, order: 18,
      colour: () => {
        const dist = length(blAt.sub(cameraPosition));
        const q = blQ.x;
        const veil = pow(abs(q), 7).mul(0.75).add(0.07).mul(sst(1, 0.95, abs(q)));
        return kit.seal(mix(u.colAccent, u.colA, blQ.z.div(7)).add(0.12).mul(veil.mul(sst(0.05, 0.6, blQ.y)).add(pow(q.mul(0.5).add(0.5), 3).mul(sst(0.1, 1.5, blQ.w)).mul(0.22))).mul(1.15).mul(exp(dist.mul(U.dens).mul(-1.4))));
      },
    });

    // the hammers: a felt head on a shank that turns on the rail
    const head = new T.SphereGeometry(1, 20, 14);
    {
      const P = head.attributes.position;
      for (let i = 0; i < P.count; i++) {
        const x = P.getX(i); const y = P.getY(i); const z = P.getZ(i);
        const low = y < 0 ? 1 + y * 0.42 : 1;
        P.setXYZ(i, Math.sign(x) * Math.abs(x) ** 0.55 * 0.4, y * (y < 0 ? 1.15 : 0.74) + 0.1, z * 0.8 * low - 3.6);
      }
      head.computeVertexNormals();
    }
    const shank = new T.CylinderGeometry(0.1, 0.13, 3.6, 10, 1);
    shank.rotateX(Math.PI / 2);
    shank.translate(0, -0.25, -1.8);
    const hammerG = kit.merge([[head, 0], [shank, 1], [put(kit.block(0.44, 0.7, 0.62, 0.09, 1), 0, -0.6, -3.6), 2], [put(kit.block(0.5, 0.75, 0.8, 0.12, 1), 0, -0.15, 0), 2]]);
    const hi = float(instanceIndex);
    const hk = mod(hi, STRINGS);
    const hc = kit.cell(floor(hi.div(STRINGS)), ROW, 1);
    const thrown = cellOf(hk.add(HAMMER), mod(hc.id, ROWS));
    const blow = mix(sst(0.22, 0.85, kit.heard(hk.mul(1.9).add(0.5), ahead(hc.z))), thrown.y, stage.on);
    const turn = mix(mix(float(-0.3), float(0.3), blow), thrown.x, stage.on);
    const hp = positionGeometry;
    const hn = normalGeometry;
    const spin = (v) => vec3(v.x, v.y.mul(cos(turn)).sub(v.z.mul(sin(turn))), v.z.mul(cos(turn)).add(v.y.mul(sin(turn))));
    const hLocal = side.put(vec3(stringX(hk), stringY(hk).sub(2.05), hc.z).add(spin(hp)), hc.z);
    const hAt = varying(world(hLocal), 'hammerAt');
    const hN = varying(spin(hn), 'hammerN');
    const hQ = varying(S.vec4(hp, blow), 'hammerQ');
    const hPart = varying(S.attribute('part', 'float'), 'hammerPart');
    const hammers = kit.body('instrument-hammers', hammerG, {
      place: world(hLocal), count: STRINGS * 7, side: T.FrontSide,
      colour: () => {
        const p = hAt;
        const { V, near } = view(p);
        const felt = sst(0.5, 0.3, hPart).toVar();
        const g = wood(hQ.z, hQ.x.add(hQ.y), near);
        const fuzz = kit.rel(hQ.xy.add(hQ.z).mul(0.75)).toVar();
        // layers of the felt, and the grooves the wire has worn into its crown
        const layer = sin(length(vec2(hQ.y.add(0.7), hQ.z.add(3.6))).mul(26)).mul(near).mul(0.07);
        const worn = exp(hQ.x.mul(9).pow2().negate()).mul(sst(0.55, 0.8, hQ.y));
        const wool = mix(vec3(0.72, 0.66, 0.56), u.colA.mul(0.7).add(0.2), 0.28).mul(fuzz.x.mul(0.5).add(0.72).add(layer)).mul(worn.mul(0.5).oneMinus());
        const alb = mix(spruce(g.tone), wool, felt);
        const n = normalize(normalize(hN).add(vec3(fuzz.y, fuzz.z, fuzz.y.negate()).mul(felt.mul(0.3))));
        const nap = wool.mul(pow(float(1).sub(max(dot(n, V.negate()), 0)), 3)).mul(felt).mul(0.12);
        const hit = mix(u.colAccent, u.colA, 0.3).mul(sst(0.2, 0.85, hQ.y)).mul(hQ.w).mul(felt).mul(stage.on.mul(0.9).add(0.5));
        return kit.seal(kit.air(kit.light({ p, n, V, alb, rough: mix(float(0.35), float(0.95), felt), f0: vec3(0.04), gloss: mix(float(1), float(0.12), felt), emit: nap.add(hit) }), p), null, p);
      },
    });

    // the dust in the light
    const wrap = (v, c, size) => mod(v.sub(c), size).sub(size / 2).add(c);
    const dustC = (i) => vec3(
      wrap(kit.rnd(i, 171).mul(30).add(sin(U.t.mul(0.17).add(i)).mul(1.4)), U.cam.x, 30), wrap(kit.rnd(i, 172).mul(24).sub(U.t.mul(0.12)).add(U.swing.mul(0.25)), U.cam.y, 24), wrap(kit.rnd(i.add(floor(i.div(256)).mul(5)), 173).mul(56), U.cam.z.sub(25), 56),
    );
    const lit = (p) => {
      const r = kit.toRoom(p);
      const q = roseOf(r.xz.sub(U.tilt.mul(max(float(TOP).sub(r.y), 0))));
      return sst(ROSE.r, ROSE.r * 0.8, length(q)).mul(2.6).add(0.06);
    };
    const dust = kit.cards('instrument-dust', 380, dustC, (i) => kit.rnd(i, 174).mul(0.022).add(0.01), (i, q, dist, p) => day.mul(kit.disc(q)).mul(lit(p)).mul(sst(1, 4, dist)).mul(sst(50, 24, dist)).mul(side.stands(kit.toRoom(p).z)).mul(stage.day.y.add(exp(max(U.play.hat.x, 0).mul(-16)).mul(U.play.hat.y).mul(stage.on).mul(0.8))));

    return {
      objects: [bowl, board, woodwork, wire, hammers, blur, dust],
      mask,
      beams(s, { lute, on }) {
        const { m } = kit;
        const [tx, tz] = [U.tilt.value.x, U.tilt.value.y];
        const first = Math.floor((s.z - ROSE.at) / ROSE.step + 0.35);
        const out = [];
        for (let k = 0; k < 3; k++) {
          const z = (first - k) * ROSE.step + ROSE.at;
          const fade = Math.min(1, Math.max(0, (s.z + 0.65 * ROSE.step - z) / 9)) * Math.min(1, Math.max(0, (z - s.z + 2.35 * ROSE.step) / 24));
          // (rays that swing pass over the camera as a breath of light, not as a wall of it)
          const by = TOP - (s.y - s.axisY);
          const clear = 1 - on * 0.85 * (1 - Math.min(1, Math.max(0, (Math.hypot(s.path(z) + s.axisX + tx * by - s.x, z + tz * by - s.z) - 5) / 9)));
          out.push([tx * TOP, z + tz * TOP, 4.9, 1.2 * fade * (0.75 + 0.5 * m.loud) * clear * (lute.day[2] > s.z - z ? stage.day.value.y : stage.day.value.x), z]);
        }
        return out;
      },
      /** The light that the struck strings throw. */
      lamps(s, { lute, on }) {
        const { m, song } = kit;
        const { lamp } = lute;
        const out = [];
        for (let k = 0; k < 5; k++) {
          const row = Math.floor(s.z / ROW) - k + 1;
          const z = (row - 0.5 * (1 - on)) * ROW;
          const side0 = kit.rndJs(row, 181) > 0.5 ? 1 : -1;
          const near = Math.min(1, Math.max(0, (s.z - z + 20) / 14)) * Math.min(1, Math.max(0, (z - s.z + 4 * ROW) / 30));
          const slot = modOf(row, ROWS);
          const level = mix1(0.12 + 1.1 * Math.max(0, m.x[(k * 3 + 2) % 16]), 0.05 + (1.1 - 0.7 * song.build) * lamp[slot * 2], on);
          // (a stroke's light comes from its own strings, in their colour)
          const from = lamp[slot * 2 + 1];
          const x = mix1(side0 * (2 + kit.rndJs(row, 182) * 3.6), from * 5.5, on);
          out.push([x, STRING - 0.8 - 1.6 * on, z, 7 - 0.8 * on, kit.tone(mix1(kit.rndJs(row, 183), 0, on), mix1(0.35, 0.5 - 0.5 * from, on)).clone(), (1.6 + 0.5 * on) * level * near, 1.1]);
        }
        return out;
      },
      // the bowl's edge: ebony with two pale lines let in, and one of light
      mouth: {
        loop: Array.from({ length: 48 }, (_, i) => { const t = (Math.PI * i) / 47; return [-Math.cos(t), TOP - Math.max(0, Math.sin(t)) ** 0.8 * (TOP - BACK)]; }),
        grow: (z) => Math.cos((z * TAU) / 190) * 2.6 + Math.cos((z * TAU) / 83) * 0.8 + 17,
        face: ({ p, n, V, near, q }) => {
          const w = wood(q.x, q.y.add(q.z), near);
          const line = sst(0.16, 0.08, abs(abs(q.y.sub(2.45)).sub(0.42))).mul(sst(1.9, 2.1, abs(q.z))).toVar();
          const glow = sst(0.3, 0.22, abs(q.z)).mul(sst(-0.95, -1.02, q.y));
          return { p, n, V, alb: mix(lay(w.tone, vec3(0.03, 0.016, 0.01), vec3(0.16, 0.075, 0.035)), vec3(0.72, 0.56, 0.34), line), rough: float(0.3), f0: vec3(0.05), emit: u.colA.mul(glow).mul(1.4) };
        },
      },
      solid: (x, y) => y > 7.4 || (x / 14.5) ** 2 + (Math.min(y - 4, 0) / 15) ** 2 > 1,
    };
  },
};

const BUILDS = Object.freeze({ lute: bowlForm, viol, wires });

export default {
  name: 'instrument',
  forms: FORMS,
  room: Object.freeze({ a: 12, b: 6.4, below: 0.2, holdX: 6 }),
  path: Object.freeze({ wave1: 9, len1: 430, wave2: 2.5, len2: 171 }),
  dens: bowlForm.dens,
  scatter: 0.0024,
  beams: true,
  lit: true,
  beamLight: 0,
  beamGlow: 0.03,
  /** What its forms need worked out, in steps small enough for a frame. */
  * steps(T) {
    for (const form of Object.values(BUILDS)) {
      if (form.steps) yield* form.steps(T);
      if (form.shapes) yield* shapeSteps(T, form.shapes);
    }
  },
  build(kit, seed = 0, random = null, names = null, mood = MIDDLE) {
    const { U } = kit;
    const lute = createLute({ seed });
    const tools = luteTools(kit, lute);
    const { stage, played } = tools;
    const [first, second] = names ?? ['lute', 'lute'];
    const meeting = createMeeting(kit, [first, second], BUILDS);
    const { words } = meeting;
    const size = sizesOf(mood);
    const of = {};
    for (const word of words) {
      const side = meeting.side(word);
      of[word] = BUILDS[word].build({ kit: side.kit, side, tools, size, seed, mood, lute });
      meeting.add(word, of[word].objects);
      if (of[word].mouth) meeting.mouth(word, of[word].mouth);
    }
    const dome = meeting.dome();
    meeting.shared([dome]);
    meeting.cutBy(of);
    dome.userData.plays = { lute, song: kit.song, state: () => [lute.mode, lute.figure, +lute.on.toFixed(2), +lute.day[1].toFixed(2), +lute.tilt[0].toFixed(3), ...Array.from(lute.nearest())] }; // (for the checks and the looks: what is played now)

    const hall = { z: 0 };
    return {
      objects: meeting.objects,
      lute,
      meeting,
      /** Its forms, the first of the visit first; and as they were built, for the checks. */
      words,
      of,
      rest() {
        lute.reset();
        for (const word of words) of[word].rest?.();
      },
      dispose() {
        played.dispose();
        for (const word of words) of[word].dispose?.();
      },
      update(s) {
        const { song } = kit;
        hall.z = s.z;
        lute.step(song, hall);
        played.needsUpdate = true;
        const { on, day: sun } = lute;
        stage.on.value = on;
        stage.day.value.set(mix1(1, sun[0], on), mix1(1, sun[1], on), sun[2]);
        stage.flip.value = lute.flip;
        meeting.step(s);
        const tilt = [mix1(0.34, lute.tilt[0], on) + 0.05 * Math.sin(s.t * 0.04), mix1(-0.36, lute.tilt[1], on) + 0.05 * Math.sin(s.t * 0.031)];
        U.tilt.value.set(...tilt);
        const now = { lute, on };
        for (const word of words) of[word].update?.(s, now);
        meeting.lights(s, of, now);
      },
      solid: (x, y, z) => of[z < meeting.front.value ? second : first].solid(x, y, z),
    };
  },
};
