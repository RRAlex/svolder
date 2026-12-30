/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hall of wheels (the first form of the clock tower, ./tower-forms.js): walls of brick with great clock faces of milk glass in them, seen from
// behind: the sun comes in through the ones on the left, and their figures and hands stand in the dusty air and lie across the floor. Trains of three
// wheels turn before them, toothed rings stand across the way and the flight goes through them, belts run overhead, and glass
// pipes carry the kicks off as light. Bulbs on the walls glow with their bands.

import {
  BAY, DIAL, FLOOR, MODULE, STEP, TAU, TEETH, WALL,
} from './tower-forms.js';

const VALVE = 24;

export default {
  dens: 0.0072,
  build({ kit, side: stand, tools }) {
    const { T, S, U, u, sst } = kit;
    const {
      float, vec2, vec3, vec4, max, min, abs, mix, dot, normalize, length, pow, exp, sin, cos, sqrt, floor, fract, mod, varying, positionGeometry, normalGeometry, cameraPosition, instanceIndex, select, clamp, atan,
    } = S;
    const {
      W0, W1, stairZ, turn, sun, hall, glowing, ahead, view, warm, day, cool, dial, metal, sign0, actAmb, actEnv, wheelOf, mesh2,
    } = tools;
    const world = (p) => kit.toWorld(p);
    const [across, along] = [U.tilt.x, U.tilt.y];
    const sunward = normalize(vec3(across.negate(), 1, along.negate()));
    const gp = positionGeometry; const gn = normalGeometry;
    /** The nearest bay's middle seen from `z`, as an offset. */
    const inBay = (z) => mod(z, BAY).sub(BAY / 2);
    const mask = (q) => dial(vec2(q.y.add(q.x.mul(along.div(across))), q.x.div(across).negate()), float(0.022), 1).mul(1.8);
    /** The sun that falls through the faces on the left onto the place `p` with the normal `n`. */
    const sunAt = (p, n) => {
      const r = kit.toRoom(p).toVar();
      const down = r.x.add(WALL).div(across).toVar();
      const q = vec2(inBay(r.z.add(down.mul(along))), r.y.add(down).sub(DIAL.y)).toVar();
      const lit = float(0).toVar();
      const to = max(dot(n, sunward), 0).toVar();
      S.If(dot(q, q).lessThan(DIAL.r * DIAL.r).and(to.greaterThan(0)), () => { lit.assign(dial(q, down.mul(0.0006).add(0.008), 0)); });
      return day.mul(lit).mul(to).mul(U.loud.mul(1.4).add(2.6)).mul(sun);
    };

    kit.sky = () => cool.mul(0.03);
    kit.amb = (n, p) => mix(cool.mul(0.11), day.mul(sun.mul(0.5).add(0.5)).mul(0.13), sst(0.75, -0.75, n.x)).mul(n.y.mul(0.25).add(0.85)).mul(hall).add(actAmb(n, p));
    // what the metal sees: the bright faces on the left, the cool ones on the right, a dark roof and a glow along the floor
    kit.env = (r, p, rough) => {
      const soft = rough.mul(0.5).add(0.12);
      const side = exp(abs(r.x).sub(0.86).div(soft).pow2().negate()).mul(exp(r.y.sub(0.08).div(soft.add(0.22)).pow2().negate()));
      const pane = cos(kit.toRoom(p).z.add(r.z.mul(16)).mul(TAU / BAY)).mul(-0.5).add(0.5);
      const tone = mix(cool.mul(0.42), day.mul(1.5), sst(0.1, -0.1, r.x));
      return cool.mul(0.03).add(tone.mul(side).mul(pane.mul(0.85).add(0.15)).mul(sun.mul(0.75).add(0.25))).add(day.mul(sst(0.1, -0.9, r.y)).mul(0.09).mul(hall)).add(actEnv(r, p));
    };

    // the trains: three wheels to a bay on each wall, meshed whatever their angles
    const rad = TEETH.map((n) => (n * MODULE) / 2);
    const wheels = ['first', 'second', 'third'].map((name) => wheelOf(name));
    const gi = float(instanceIndex);
    const gs = select(mod(gi, 2).equal(0), float(-1), float(1));
    const gc = kit.cell(floor(gi.div(2)), BAY, 1);
    const gk = gc.id.mul(2).add(gs.mul(0.5)).add(0.5);
    const phi1 = kit.rnd(gk, 201).sub(0.5).mul(1.1).add(select(kit.rnd(gk, 202).greaterThan(0.5), float(0.75), float(Math.PI - 0.75)));
    const phi2 = phi1.add(select(cos(phi1).greaterThan(0), float(-1.25), float(1.25)));
    const A0 = turn.mul(STEP / rad[0]).mul(gs).add(gk);
    const A1 = mesh2(A0, TEETH[0], phi1, TEETH[1]);
    const A2 = mesh2(A1, TEETH[1], phi2, TEETH[2]);
    const c0 = vec2(kit.rnd(gk, 203).mul(9).sub(4.5), kit.rnd(gk, 204).mul(3).sub(3.2));
    const c1 = c0.add(vec2(cos(phi1), sin(phi1)).mul(rad[0] + rad[1] + 0.03));
    const c2 = c1.add(vec2(cos(phi2), sin(phi2)).mul(rad[1] + rad[2] + 0.03));
    // the stair: the wheels come off the walls to both sides of the way, all about as big, in two rows that climb and fall one against the other;
    // they go a step on every beat. Each keeps to its own side, and near the flight it is home again
    const [STAIR, ROUND] = [BAY / 6, TAU / 7];
    const grows = [0.78, 1.36, 1.86];
    const trainOf = (which) => {
      const ang = [A0, A1, A2][which];
      const c = [c0, c1, c2][which];
      const slot = gs.mul(0.5).add(0.5 + which * 2);
      const step = gc.z.add(slot.add(0.5).mul(STAIR));
      const sz = stairZ.add(step.sub(stairZ).mul(0.58)); // (drawn together about the act's own place)
      const out = clamp(W1.x.mul(1.35).sub(kit.rnd(gk, 205 + which).mul(0.35)), 0, 1.12).mul(sst(13, 25, U.cam.z.sub(sz)));
      const round = floor(step.div(STAIR * 2)).add(W1.z.mul(W1.w)).mul(ROUND).add(gs.mul(Math.PI / 2)).toVar();
      const side = abs(cos(round)).mul(mix(float(4.6), float(7.4), sst(22, 78, U.cam.z.sub(sz)))).add(5.3);
      const face = out.mul(Math.PI / 2);
      const grown = out.mul(grows[which] - 1).add(1);
      const rot = (v) => vec2(v.x.mul(cos(ang)).sub(v.y.mul(sin(ang))), v.x.mul(sin(ang)).add(v.y.mul(cos(ang))));
      const q = rot(gp).mul(grown); const m = rot(gn);
      const home = vec3(gs.mul(13.4 + which * 0.08), c.y, gc.z.add(BAY / 2).add(c.x.mul(gs)));
      const placed = mix(home, vec3(side.mul(gs), sin(round).mul(6.1).sub(0.3), sz), out);
      // (its own across and through: along the wall and into the room, or across the way and toward you)
      const [wide, deep] = [vec3(sin(face), 0, cos(face).mul(gs)), vec3(cos(face).mul(gs).negate(), 0, sin(face))];
      const local = stand.put(placed.add(wide.mul(q.x)).add(vec3(0, q.y, 0)).add(deep.mul(gp.z)), placed.z);
      const vAt = varying(world(local), `wheel${which}At`);
      const vN = varying(kit.bend(wide.mul(m.x).add(vec3(0, m.y, 0)).add(deep.mul(gn.z)), local.z), `wheel${which}N`);
      const vF = varying(vec2(abs(gn.z), out), `wheel${which}F`);
      const vQ = varying(vec4(gp, S.attribute('part', 'float')), `wheel${which}Q`);
      const vK = varying(gk, `wheel${which}K`);
      return kit.body(`machine-wheel${which}`, wheels[which], {
        place: world(local), count: 14, side: T.FrontSide,
        colour: () => {
          const p = vAt;
          const { V, near } = view(p);
          const r = length(vQ.xy).toVar();
          const rim = sst(rad[which] - MODULE * 1.5, rad[which] + MODULE, r);
          const brassy = which === 1 ? 1 : 0;
          const n0 = normalize(vN).toVar();
          // turned faces: fine rings that draw the gleam out into a fan
          const lathe = sin(r.mul(34)).mul(near).mul(sst(0.5, 0.9, vF.x)).mul(sst(rad[which] - MODULE * 5, rad[which] - MODULE * 3.6, r)).mul(0.045);
          const m0 = metal(p, vQ.xyz.add(vK.mul(3)), n0, V, max(float(brassy), sst(0.5, 0.9, vQ.w).mul(0.8)), rim, near);
          const radial = mix(vec3(0, vQ.y, vQ.x), vec3(vQ.xy, 0), vF.y).div(max(r, 0.01));
          const n = normalize(m0.n.add(radial.mul(lathe)));
          const under = sst(rad[which] * 0.1, rad[which] * 0.35, r).mul(0.35).add(0.65);
          const hot = u.colAccent.mul(rim).mul(kit.heard(float(1 + which * 4), ahead(p.z)).max(0)).mul(vF.y.mul(0.9).add(0.05));
          return kit.seal(kit.air(kit.light({ p, n, V, alb: m0.alb, rough: m0.rough, f0: m0.f0, ao: under, emit: hot.add(m0.f0.mul(0.35).add(m0.alb).mul(sunAt(p, n))) }), p), null, p);
        },
      });
    };
    const trains = [0, 1, 2].map(trainOf);

    // the shell: a floor of plates, walls of riveted sheet, a dark roof
    const shellAt = (v, z) => {
      const k = v;
      const x = select(k.lessThan(1), mix(float(-WALL), float(WALL), clamp(k, 0, 1)), select(k.lessThan(2), float(WALL), select(k.lessThan(3), mix(float(WALL), float(-WALL), k.sub(2)), float(-WALL))));
      const y = select(k.lessThan(1), float(FLOOR), select(k.lessThan(2), mix(float(FLOOR), float(17.5), k.sub(1)), select(k.lessThan(3), float(17.5), mix(float(17.5), float(FLOOR), k.sub(3)))));
      return vec3(x, y, z);
    };
    const shz = stand.within(kit.rowZ(positionGeometry.y, 4));
    const shP = shellAt(positionGeometry.x, shz);
    const shAt = varying(world(shP), 'shellAt');
    const shQ = varying(shP, 'shellQ');
    const shell = kit.body('machine-shell', kit.grid(Float32Array.of(0, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4), kit.rows([[-16, 72, 2], [72, 300, 6]])), {
      place: world(shP), order: 3,
      colour: () => {
        const p = shAt;
        const { V, near, dist } = view(p);
        const q = shQ;
        const onFloor = sst(FLOOR + 0.1, FLOOR + 0.02, q.y).toVar();
        const onRoof = sst(17.4, 17.48, q.y).toVar();
        const flat = max(onFloor, onRoof).toVar();
        const wallN = vec3(select(q.x.greaterThan(0), float(-1), float(1)), 0, 0);
        const n0 = normalize(kit.bend(mix(wallN, vec3(0, onFloor.mul(2).sub(1), 0), flat), q.z)).toVar();
        const t1 = mix(vec3(0, 1, 0), vec3(1, 0, 0), flat).toVar();
        const uv = vec2(mix(q.y.sub(FLOOR), q.x.add(WALL), flat), q.z).toVar();
        const wall = flat.oneMinus().toVar();
        // the floor and the roof: iron plates; the walls: brick, course on course
        const size = mix(vec2(1.02, 2.7), vec2(6, 9.5), flat);
        const course = floor(uv.x.div(size.x)).toVar();
        const laid = vec2(uv.x, uv.y.add(mix(mod(course, 2).mul(1.35), kit.rnd(course.add(9), 222).mul(9.5), flat))).toVar();
        const c = fract(laid.div(size)).sub(0.5).mul(size).toVar();
        const e = size.mul(0.5).sub(abs(c)).toVar();
        const seam = min(e.x, e.y).toVar();
        const id = floor(laid.div(size)).toVar();
        const tint = kit.rnd(id.x.mul(7).add(id.y.mul(3)), 221).toVar();
        const wide = dist.mul(0.0035).add(0.03);
        const groove = sst(wide.add(0.05), 0.02, seam).mul(mix(sst(95, 30, dist), float(1), flat)).toVar();
        const grit = kit.rel(uv.mul(0.16)).toVar();
        const grime = kit.rel(uv.mul(0.019)).x.toVar();
        const lip = sst(0.17, 0.03, seam).mul(near).toVar();
        const edgeWay = select(e.x.lessThan(e.y), t1.mul(sign0(c.x)), vec3(0, 0, 1).mul(sign0(c.y)));
        const relief = t1.mul(grit.y).add(vec3(0, 0, 1).mul(grit.z)).mul(mix(float(0.32), float(0.1), flat)).mul(near.mul(0.7).add(0.3));
        const n1 = normalize(n0.add(edgeWay.mul(lip).mul(0.55)).sub(relief)).toVar();
        // rivets along the plates
        const rv = vec2(select(e.x.lessThan(e.y), e.x, e.y).sub(0.42), fract(select(e.x.lessThan(e.y), c.y, c.x).div(0.8)).sub(0.5).mul(0.8)).toVar();
        const knob = sst(0.2, 0.14, length(rv)).mul(near).mul(flat).toVar();
        const pool = float(0).toVar();
        S.If(onFloor.greaterThan(0), () => { pool.assign(sst(0.5, 0.6, kit.rel(q.xz.mul(0.021)).x).mul(onFloor)); });
        const brick = mix(vec3(0.21, 0.085, 0.05), vec3(0.36, 0.17, 0.1), tint).mul(grit.x.mul(0.7).add(0.55)).mul(grime.mul(1.1).add(0.35));
        const iron = vec3(0.05, 0.052, 0.058).mul(grit.x.mul(0.8).add(0.6)).mul(tint.mul(0.4).add(0.8));
        const mortar = vec3(0.13, 0.115, 0.1);
        const alb0 = mix(mix(brick, iron, flat), mix(mortar, vec3(0.012), flat), groove).toVar();
        const f1 = mix(vec3(0.03), mix(vec3(0.2, 0.2, 0.21).mul(grime.mul(0.8).add(0.5)).add(knob.mul(0.2)), vec3(0.06), pool), flat);
        // the clock face of the bay, in its iron ring
        const dq = vec2(inBay(q.z), q.y.sub(DIAL.y)).toVar();
        const dr = length(dq).toVar();
        const isLeft = sst(1, -1, q.x).toVar();
        const face = float(0).toVar();
        const iron2 = float(0).toVar();
        const rimN = vec3(0).toVar();
        const paneCol = vec3(0).toVar();
        S.If(dr.lessThan(DIAL.r * 1.13).and(wall.greaterThan(0.5)), () => {
          const inside = sst(DIAL.r + 0.05, DIAL.r - 0.05, dr).toVar();
          const open = dial(dq, dist.mul(0.00012).add(0.006), 0).toVar();
          face.assign(inside);
          iron2.assign(max(sst(DIAL.r * 1.125, DIAL.r * 1.12, dr).mul(inside.oneMinus()), inside.mul(open.oneMinus())));
          rimN.assign(vec3(0, dq.y, dq.x).div(max(dr, 0.1)).mul(clamp(dr.sub(DIAL.r * 1.06).div(DIAL.r * 0.06), -1, 1)).mul(inside.oneMinus()));
          // milk glass: clouds drift behind it, a warmer glow low down, each pane a little of its own
          const cloud = kit.rel(dq.mul(0.016).add(vec2(U.t.mul(0.006), 0))).x;
          const panes = kit.rnd(floor(atan(dq.y, dq.x).mul(12 / TAU).add(6)).add(floor(dr.div(DIAL.r).mul(3)).mul(12)), 224);
          const glow = mix(cool.mul(0.5), mix(day, vec3(1, 0.93, 0.82), 0.25).mul(1.55), isLeft);
          paneCol.assign(glow.mul(cloud.mul(0.8).add(0.55)).mul(panes.mul(0.24).add(0.86)).mul(sst(1.02, 0.4, dr.div(DIAL.r)).mul(0.4).add(0.68)).mul(U.loud.mul(0.35).add(0.8)).mul(open).mul(mix(sun.mul(0.5).add(0.5), sun, isLeft).min(1.7)));
        });
        const n = normalize(mix(n1, normalize(n0.add(rimN)), iron2)).toVar();
        const corner = min(min(float(WALL).sub(abs(q.x)).add(wall.mul(9)), q.y.sub(FLOOR).add(onFloor.mul(9))), float(9));
        const nearDial = exp(max(dr.sub(DIAL.r), 0).mul(-0.33)).mul(wall);
        const ao = sst(-0.6, 5, corner).mul(0.75).add(0.25).mul(groove.mul(0.6).oneMinus());
        const alb = mix(alb0, vec3(0.02), max(iron2, face)).mul(pool.mul(0.8).oneMinus()).toVar();
        const spill = mix(cool.mul(0.35), day.mul(0.9), isLeft).mul(nearDial).mul(max(dot(n, normalize(vec3(0, dq.y.negate(), dq.x.negate()).add(n0.mul(3)))), 0)).mul(0.3).mul(face.oneMinus());
        const col = kit.light({
          p, n: normalize(mix(n, n0, pool.mul(0.92))), V, alb, rough: mix(mix(mix(float(0.82), float(0.42), flat), float(0.38), iron2), float(0.07), pool), f0: mix(f1, vec3(0.3, 0.29, 0.28), iron2), ao, gloss: mix(mix(float(0.25), float(0.9), max(flat, iron2)), float(2), pool), emit: alb.add(mix(float(0), float(0.03), flat)).mul(sunAt(p, n)).add(alb.mul(spill).mul(2)),
        });
        return kit.seal(kit.air(col.mul(face.mul(iron2.oneMinus()).oneMinus()).add(paneCol), p), null, p);
      },
    });

    // what one bay is built of: girders, the pulleys' shaft and its pulleys, saddles for the pipes
    const works = [];
    const put = (g, x, y, z, tag) => works.push([g.translate(x, y, z), tag]);
    for (let k = 0; k < 3; k++) {
      const z = -8 - k * 16;
      put(kit.block(2 * WALL, 0.28, 1.5, 0.06), 0, 13.6, z, 0);
      put(kit.block(2 * WALL, 0.28, 1.5, 0.06), 0, 16.2, z, 0);
      put(kit.block(2 * WALL, 2.4, 0.26, 0.05), 0, 14.9, z, 0);
      if (k !== 1) for (const x of [-WALL + 0.5, WALL - 0.5]) {
        put(kit.block(0.28, 25, 1.5, 0.06), x - Math.sign(x) * 0.5, 2, z, 0);
        put(kit.block(1.2, 25, 0.26, 0.05), x, 2, z, 0);
      }
      for (let j = 0; j < 9; j++) for (const s of [-0.5, 0.5]) put(new T.SphereGeometry(0.13, 8, 5), -14 + j * 3.5, 13.44, z + s, 0);
    }
    const pulley = () => kit.turned([[0.35, -0.75], [0.7, -0.75], [0.7, -0.5], [1.55, -0.48], [1.72, -0.62], [1.82, -0.6], [1.84, -0.5], [1.76, -0.46], [1.8, 0], [1.76, 0.46], [1.84, 0.5], [1.82, 0.6], [1.72, 0.62], [1.55, 0.48], [0.7, 0.5], [0.7, 0.75], [0.35, 0.75]], 40).rotateZ(Math.PI / 2);
    put(new T.CylinderGeometry(0.36, 0.36, 2 * WALL, 18, 1, true).rotateZ(Math.PI / 2), 0, 11.1, -24, 0);
    for (const x of [-5.2, 5.2]) put(pulley(), x, 11.1, -24, 1);
    for (const x of [-9.6, 9.6]) put(kit.block(0.7, 2.6, 1.2, 0.12), x, 12.1, -24, 0);
    for (let k = 0; k < 4; k++) {
      for (const x of [-11.2, 11.2]) {
        put(kit.turned([[0.72, -0.5], [0.96, -0.5], [1.02, -0.42], [1.02, -0.2], [0.88, -0.12], [0.88, 0.12], [1.02, 0.2], [1.02, 0.42], [0.96, 0.5], [0.72, 0.5]], 28).rotateX(Math.PI / 2), x, -7.4, -6 - k * 12, 1);
        put(kit.block(1.1, 2.6, 0.7, 0.12), x, -9.4, -6 - k * 12, 0);
      }
    }
    const wc = kit.cell(float(instanceIndex), BAY, 1);
    const wz = wc.z.add(gp.z);
    const wAt = varying(world(stand.put(vec3(gp.x, gp.y, wz), wc.z.sub(BAY / 2))), 'worksAt');
    const wN = varying(kit.bend(gn, wz), 'worksN');
    const wQ = varying(vec4(gp.x, gp.y, wz, S.attribute('part', 'float')), 'worksQ');
    const frame = kit.body('machine-frame', kit.merge(works), {
      place: world(stand.put(vec3(gp.x, gp.y, wz), wc.z.sub(BAY / 2))), count: 7, side: T.FrontSide, order: 1,
      colour: () => {
        const p = wAt;
        const { V, near } = view(p);
        const m0 = metal(p, wQ.xyz, normalize(wN).toVar(), V, wQ.w, float(0.25), near);
        const flake = sst(0.42, 0.5, kit.rel(vec2(wQ.x.add(wQ.y), wQ.z.add(wQ.y)).mul(0.13)).x).mul(wQ.w.oneMinus()).toVar();
        const paint = mix(u.colB, u.colBase, 0.35).mul(0.16);
        return kit.seal(kit.air(kit.light({ p, n: m0.n, V, alb: mix(m0.alb, paint, flake), rough: mix(m0.rough, float(0.55), flake), f0: mix(m0.f0, vec3(0.045), flake), ao: sst(17, 12, wQ.y).mul(0.4).add(0.6) }), p), null, p);
      },
    });

    // the belts: leather that runs with the works, slack between its pulleys
    const bi = float(instanceIndex);
    const bx = select(mod(bi, 2).equal(0), float(-5.2), float(5.2));
    const under = floor(bi.div(2));
    const bz = stand.within(kit.rowZ(positionGeometry.y, 4));
    const part = fract(bz.sub(24).div(BAY));
    const sag = part.mul(part.oneMinus()).mul(4);
    const flutter = sin(bz.mul(0.7).add(U.t.mul(9))).mul(kit.heard(float(2), ahead(bz)).max(0)).mul(0.28).mul(sag);
    const by = mix(float(12.94), float(9.26), under).sub(sag.mul(under.mul(0.7).add(0.5))).add(flutter);
    const bLocal = vec3(bx.add(positionGeometry.x.mul(0.42)), by, bz);
    const bAt = varying(world(bLocal), 'beltAt');
    const bQ = varying(vec3(positionGeometry.x, bz.add(turn.mul(STEP * 2.2).mul(under.mul(2).sub(1))), under), 'beltQ');
    const belts = kit.body('machine-belts', kit.grid([-1, -0.86, 0, 0.86, 1], kit.rows([[-16, 72, 1], [72, 200, 4]])), {
      place: world(bLocal), count: 4,
      colour: () => {
        const p = bAt;
        const { V, near } = view(p);
        const n0 = vec3(0, select(V.y.greaterThan(0), float(-1), float(1)), 0);
        const hide = kit.rel(bQ.xy.mul(vec2(0.12, 0.05))).toVar();
        const stitch = sst(0.05, 0.02, abs(abs(bQ.x).sub(0.8))).mul(sst(0.12, 0.16, abs(fract(bQ.y.mul(1.7)).sub(0.5)))).mul(near);
        const lace = sst(0.45, 0.35, abs(mod(bQ.y, 12).sub(6))).toVar();
        const alb = mix(vec3(0.19, 0.095, 0.045).mul(hide.x.add(0.5)), vec3(0.55, 0.45, 0.3), stitch.mul(0.8)).mul(lace.mul(0.5).oneMinus());
        const n = normalize(n0.add(vec3(hide.y.mul(0.2).add(pow(abs(bQ.x), 6).mul(sign0(bQ.x)).mul(0.5)), 0, hide.z.mul(0.2))));
        return kit.seal(kit.air(kit.light({ p, n, V, alb, rough: float(0.48).add(hide.x.mul(0.2)), f0: vec3(0.04) }), p), null, p);
      },
    });

    // the glass pipes: the light of the kicks runs off through them
    const ps = select(mod(gi, 2).equal(0), float(-1), float(1));
    const pz = stand.within(kit.rowZ(positionGeometry.y, 4));
    const pa = positionGeometry.x;
    const pLocal = vec3(ps.mul(11.2).add(cos(pa).mul(0.74)), sin(pa).mul(0.74).sub(7.4), pz);
    const pAt = varying(world(pLocal), 'pipeAt');
    const pN = varying(kit.bend(vec3(cos(pa), sin(pa), 0), pz), 'pipeN');
    const pQ = varying(vec3(pa, pz, ps), 'pipeQ');
    const pulseAt = (z, side) => kit.front(z, 62, 4.2, 0.75).add(kit.heard(select(side.greaterThan(0), float(6), float(3)), ahead(z).mul(1.6)).max(0).mul(0.3));
    const pipes = kit.body('machine-pipes', kit.grid(kit.span(24, 0, TAU), kit.rows([[-16, 72, 2], [72, 260, 6]])), {
      place: world(pLocal), count: 2, transparent: true, order: 14,
      colour: () => {
        const p = pAt;
        const { V } = view(p);
        const n = normalize(pN).toVar();
        const face = abs(dot(n, V)).toVar();
        const swirl = kit.n3(vec3(pQ.x.mul(0.8), pQ.y.mul(0.35).add(U.t.mul(3)), pQ.z)).toVar();
        const lit = pulseAt(pQ.y, pQ.z).mul(glowing).toVar();
        const tone = mix(u.colAccent, u.colA, select(pQ.z.greaterThan(0), float(0.75), float(0.1)));
        const core = pow(face, 2.2).mul(swirl.mul(0.9).add(0.35)).mul(lit.mul(2.6).add(0.1));
        const glass = kit.env(S.reflect(V, n), p, float(0.12)).mul(pow(face.oneMinus(), 2.5).mul(0.9).add(0.07));
        const alpha = clamp(pow(face.oneMinus(), 3).mul(0.55).add(core.mul(0.5)).add(0.1), 0, 0.95);
        return kit.seal(kit.air(tone.mul(core).add(tone.mul(core).mul(core).mul(0.35)).add(glass), p), alpha, p);
      },
    });

    // the valves: a glass bulb on a brass foot, a plate and a thread of fire inside
    const footG = kit.merge([
      [kit.turned([[0.01, -0.95], [0.95, -0.95], [1, -0.88], [1, -0.55], [0.86, -0.45], [0.84, 0], [0.9, 0.1], [0.72, 0.16], [0.01, 0.16]], 28), 1],
      [kit.block(1.5, 0.35, 1.5, 0.08), 0], [kit.block(0.52, 1.35, 0.14, 0.05).translate(0, 1.25, -0.22), 0], [kit.block(0.52, 1.35, 0.14, 0.05).translate(0, 1.25, 0.22), 0],
      ...[-0.3, 0.3].map((x) => [new T.CylinderGeometry(0.035, 0.035, 1.9, 6).translate(x, 1, 0), 0]),
      [new T.TorusGeometry(0.36, 0.045, 8, 24).rotateX(Math.PI / 2).translate(0, 2.1, 0), 1],
      [new T.CylinderGeometry(0.07, 0.07, 1.3, 8).translate(0, 1.25, 0), 3],
    ]);
    const vi = float(instanceIndex);
    const vs = select(mod(vi, 2).equal(0), float(-1), float(1));
    const vc = kit.cell(floor(vi.div(2)), VALVE, 1);
    const vk = vc.id.mul(2).add(vs.mul(0.5)).add(0.5);
    const vTo = vec3(vs.mul(WALL - 3.1), kit.rnd(vk, 231).mul(1.4).add(6.6), vc.z.add(3));
    const vBand = floor(kit.rnd(vk, 232).mul(12)).add(2);
    const big = 1.35;
    const vLevel = kit.heard(vBand, ahead(vc.z)).max(0).mul(glowing.mul(0.5).add(0.5).min(1.6));
    const footAt = varying(world(stand.put(vTo.add(gp.mul(big)), vc.z.add(3))), 'footAt');
    const footN = varying(kit.bend(gn, vc.z), 'footN');
    const footQ = varying(vec4(gp, S.attribute('part', 'float')), 'footQ');
    const vL = varying(vec2(vLevel, kit.rnd(vk, 233)), 'footL');
    const vTone = (h) => mix(vec3(1, 0.52, 0.2), mix(u.colA, u.colAccent, h), 0.62);
    const feet = kit.body('machine-valves', footG, {
      place: world(stand.put(vTo.add(gp.mul(big)), vc.z.add(3))), count: 22, side: T.FrontSide,
      colour: () => {
        const p = footAt;
        const { V, near } = view(p);
        const fire = sst(2.5, 2.9, footQ.w).toVar();
        const m0 = metal(p, footQ.xyz.mul(2), normalize(footN).toVar(), V, sst(0.5, 0.9, footQ.w), float(0.3), near);
        const glow = vTone(vL.y).mul(fire).mul(vL.x.mul(7).add(1.6)).add(vTone(vL.y).mul(sst(0.2, 1, footQ.y)).mul(vL.x).mul(0.35));
        return kit.seal(kit.air(kit.light({ p, n: m0.n, V, alb: m0.alb, rough: m0.rough, f0: m0.f0, emit: glow }), p), null, p);
      },
    });
    const bulbG = kit.turned([[0.82, 0.1], [0.84, 0.5], [0.95, 1], [1, 1.5], [0.94, 2.05], [0.72, 2.5], [0.4, 2.78], [0.16, 2.9], [0.1, 3.05], [0.001, 3.12]], 30);
    const bulbAt = varying(world(stand.put(vTo.add(gp.mul(big)), vc.z.add(3))), 'bulbAt');
    const bulbN = varying(kit.bend(gn, vc.z), 'bulbN');
    const bulbV = varying(vec3(gp.y, vLevel, kit.rnd(vk, 233)), 'bulbV');
    const bulbs = kit.body('machine-bulbs', bulbG, {
      place: world(stand.put(vTo.add(gp.mul(big)), vc.z.add(3))), count: 22, transparent: true, order: 15,
      colour: () => {
        const p = bulbAt;
        const { V } = view(p);
        const n = normalize(bulbN).toVar();
        const edge = abs(dot(n, V)).oneMinus().toVar();
        const c = vTone(bulbV.z);
        const mirror = sst(2.15, 2.6, bulbV.x).mul(0.75);
        const glass = kit.env(S.reflect(V, n), p, float(0.08)).mul(pow(edge, 3).add(0.09).add(mirror.mul(0.8)));
        const inside = c.mul(exp(bulbV.x.sub(1.4).mul(0.95).pow2().negate())).mul(pow(edge.oneMinus(), 1.5)).mul(bulbV.y.mul(1.2).add(0.16));
        const alpha = clamp(pow(edge, 3).mul(0.6).add(mirror).add(inside.x.max(inside.y).max(inside.z).mul(0.5)).add(0.07), 0, 0.95);
        return kit.seal(kit.air(glass.add(inside), p), alpha, p);
      },
    });

    // steam that the works let go, and sparks of dust
    const steamOf = (i) => {
      const g = floor(i.div(9));
      const c = kit.cell(g, BAY / 2, 0);
      const age = fract(U.t.mul(0.27).add(mod(i, 9).div(9)).add(kit.rnd(c.id, 241)));
      const s0 = select(kit.rnd(c.id, 242).greaterThan(0.5), float(1), float(-1));
      const h = kit.rnd(i, 243);
      return { age, h, at: vec3(s0.mul(float(13.2).sub(age.mul(3.4)).add(h.mul(1.2))), age.mul(age.oneMinus().mul(0.6).add(1)).mul(9).add(FLOOR + 0.6), c.z.add(h.sub(0.5).mul(3).mul(age.add(0.3)))) };
    };
    const steam = kit.cards('machine-steam', 81, (i) => world(steamOf(i).at), (i) => steamOf(i).age.mul(3).add(0.7).mul(stand.stands(steamOf(i).at.z)), (i, q, dist, p) => {
      const n = normalize(vec3(kit.U.camR.mul(q.x).add(kit.U.camU.mul(q.y)).mul(0.8)).sub(normalize(p.sub(cameraPosition)).mul(sqrt(max(dot(q, q).oneMinus(), 0.05)))));
      return kit.air(kit.light({ p, n, V: normalize(p.sub(cameraPosition)), alb: vec3(0.5), rough: float(1), f0: vec3(0), gloss: float(0) }), p);
    }, {
      additive: false, order: 16,
      alpha: (i, q, dist, p) => {
        const s = steamOf(i);
        const cloud = kit.fbm3(p.add(kit.U.camR.mul(q.x.mul(1.7))).add(kit.U.camU.mul(q.y.mul(1.7))).mul(0.8).sub(vec3(0, U.t.mul(1.6), 0)), 3);
        return kit.disc(q).mul(sst(0.36, 0.68, cloud)).mul(sst(0, 0.12, s.age)).mul(sst(1, 0.45, s.age)).mul(sst(3, 9, dist)).mul(U.swing.mul(0.6).add(0.35).mul(glowing.mul(0.5).add(0.5))).clamp(0, 0.6);
      },
    });
    const wrap = (v, c, size) => mod(v.sub(c), size).sub(size / 2).add(c);
    const motes = kit.cards('machine-motes', 220, (i) => vec3(
      wrap(kit.rnd(i, 251).mul(28).add(sin(U.t.mul(0.3).add(i))), U.cam.x, 28), wrap(kit.rnd(i, 252).mul(20).add(U.t.mul(0.35)), U.cam.y, 20), wrap(kit.rnd(i, 253).mul(50), U.cam.z.sub(23), 50),
    ), (i) => kit.rnd(i, 254).mul(0.016).add(0.01), (i, q, dist, p) => warm.mul(kit.disc(q)).mul(sst(1, 4, dist)).mul(stand.stands(p.z)).mul(sst(46, 20, dist)).mul(U.high.mul(0.5).add(0.16)));

    return {
      objects: [shell, frame, ...trains, belts, feet, pipes, bulbs, steam, motes],
      sunAt,
      mask,
      beams(s) {
        const { m } = kit;
        const { x: to, y: on } = U.tilt.value;
        const sunBay = Math.floor(s.z / BAY + 0.35);
        return [0, 1, 2].map((k) => {
          const z = (sunBay - k + 0.5) * BAY;
          const fade = Math.min(1, Math.max(0, (s.z + 0.85 * BAY - z) / 14)) * Math.min(1, Math.max(0, (z - s.z + 2.35 * BAY) / 30));
          return [-WALL + to * DIAL.y, z + on * DIAL.y, 7.2, 1.15 * fade * (0.75 + 0.5 * m.loud) * W0.value.x, z];
        });
      },
      lamps(s) {
        const { m } = kit;
        const first = Math.floor(s.z / VALVE) + 1;
        return [0, 1, 2, 3, 4, 5].map((k) => {
          const id = first - k;
          const dir = id % 2 === 0 ? 1 : -1;
          const key = id * 2 + (dir > 0 ? 1 : 0);
          const z = id * VALVE + 3;
          const band = Math.floor(kit.rndJs(key, 232) * 12) + 2;
          const c = kit.tone(0, kit.rndJs(key, 233)).clone();
          c.r = c.r * 0.62 + 0.38; c.g = c.g * 0.62 + 0.2; c.b = c.b * 0.62 + 0.08;
          const near = Math.min(1, Math.max(0, (s.z - z + 26) / 16)) * Math.min(1, Math.max(0, (z - s.z + 5 * VALVE) / 34));
          return [dir * (WALL - 4.4), 8.6 + kit.rndJs(key, 231) * 1.4, z, 9, c, (0.7 + 1.5 * Math.max(0, m.x[band])) * near * (0.4 + 0.6 * W0.value.y), 1];
        });
      },
      // the hall's end: a door frame of iron, rivets along it
      mouth: {
        loop: [[-WALL, FLOOR], [WALL, FLOOR], [WALL, 17.5], [-WALL, 17.5]],
        face: ({ p, n, V, near, q }) => {
          const r = length(vec2(fract(q.x.div(2.2)).sub(0.5).mul(2.2), q.y.sub(2.45))).toVar();
          const rivet = sst(0.42, 0.34, r).mul(sst(2.1, 2.3, abs(q.z))).toVar();
          const m0 = metal(p, vec3(q.x, q.y, q.z).mul(0.8), normalize(n.add(vec3(0, 0, rivet.mul(r).mul(0.8)))), V, sst(-0.95, -1, q.y), rivet.add(sst(3.2, 3.5, q.y)).min(1), near);
          return { p, n: m0.n, V, alb: m0.alb, rough: m0.rough, f0: m0.f0, emit: m0.f0.mul(0.35).add(m0.alb).mul(sunAt(p, n)) };
        },
      },
      solid: (x, y) => y < FLOOR + 1 || y > 8.8 || Math.abs(x) > 10,
    };
  },
};
