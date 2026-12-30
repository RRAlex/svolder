/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The wires (a form of the great lute, ./lute-forms.js): night over a gulf filled with cloud, a great moon low ahead, and strings as thick as cables that
// run away through it from bridge to bridge. The bridges are slender ones of maple, as high as a house: the way goes through the round gate in the
// middle of each. Eight cables lie on their crowns, twelve thin ones run through their feet close over the cloud.
//
// It plays the lute's strokes: a cable struck swings between two bridges in a standing wave, light runs along it both ways, and the cloud below is lit
// where it was struck.

import { curve } from './lute-forms.js';
import {
  ROW, ROWS, STRINGS, THREADS,
} from './lute-play.js';
import { shapeOf } from './meeting.js';
import { byMusic, createRoles } from './roles.js';
import { lerp, mod as modOf } from '../num.js';

const CROWN = 17.4;
const SPACE = 3.7;
const LOW = -10.6;
/** The gate through a bridge: half as wide, half as high, and how high its middle is. */
const GATE = Object.freeze({ a: 14.2, b: 12, y: -0.6 });
const CLOUD = -30;
const BRIDGES = 6;
const TAU = Math.PI * 2;

/** The bridge's map of its edges: so many texels each way, over half its width and all its height. */
const MAP = Object.freeze({ n: 160, wide: 34, low: -32, tall: 54, reach: 5 });
let edged = null;
/** For each texel the way to the gate's edge and the way to any edge (the shape never changes: it is measured once). */
function* edgeSteps(plate) {
  if (edged) return;
  const [rim, holes] = [plate.getPoints(), plate.holes.map((path) => path.getPoints())];
  const { n, wide, low, tall, reach } = MAP;
  const lines = [holes[0], rim, ...holes.slice(1)].map((points) => points.map((p, i) => [p.x, p.y, points[(i + 1) % points.length].x, points[(i + 1) % points.length].y]).filter(([x0, , x1]) => Math.max(x0, x1) > -reach));
  const out = new Uint8Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    // (a few rows a frame)
    if (j % 4 === 3) yield;
    const y = low + ((j + 0.5) / n) * tall;
    // (only the pieces near enough count, and those the row goes through, for in and out)
    const near = lines.map((list) => list.filter(([, y0, , y1]) => Math.min(y0, y1) < y + reach && Math.max(y0, y1) > y - reach));
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n) * wide;
      let gate = reach; let all = reach; let inside = false;
      for (let l = 0; l < near.length; l++) {
        for (const [x0, y0, x1, y1] of near[l]) {
          const [ux, uy] = [x1 - x0, y1 - y0];
          const t = Math.min(1, Math.max(0, ((x - x0) * ux + (y - y0) * uy) / (ux * ux + uy * uy || 1)));
          const d = Math.hypot(x - x0 - ux * t, y - y0 - uy * t);
          if (l === 0) gate = Math.min(gate, d);
          all = Math.min(all, d);
          if (l === 0 && (y0 > y) !== (y1 > y) && x < x0 + (ux * (y - y0)) / uy) inside = !inside;
        }
      }
      const at = (j * n + i) * 2;
      out[at] = Math.round(((inside ? -gate : gate) / reach / 2 + 0.5) * 255);
      out[at + 1] = Math.round((all / reach) * 255);
    }
  }
  edged = out;
}
function edges(plate) {
  for (const steps = edgeSteps(plate); !steps.next().done;);
  return edged;
}

/** The crown's height at `x`: the cables lie on a bow. */
const crownAt = (x) => CROWN - (x / 26) ** 2 * 5.2;

export default {
  shapes: Object.freeze({ 'wires-bridge': bridgeOf }),
  /** What it needs worked out ahead: how far from an edge each place of the bridge is. */
  * steps(T) { yield* edgeSteps(plateOf(T).plate); yield; },
  dens: 0.0042,
  build({ kit, side, tools, size, seed, mood }) {
    const { T, S, U, u, sst } = kit;
    const {
      float, vec2, vec3, vec4, max, min, abs, mix, dot, normalize, length, pow, exp, sin, cos, floor, mod, cross, varying, positionGeometry, normalGeometry, cameraPosition, instanceIndex, select, clamp, step, atan,
    } = S;
    const {
      stage, dayAt, ownOf, struck, view, wood, ahead,
    } = tools;
    const world = (p) => kit.toWorld(p);
    const APART = Math.round(size.wiresApart) * ROW;
    const THICK = size.wiresThick;

    const own1 = Math.floor(Math.abs(seed)) + 5;
    const roles = createRoles(kit, { ...byMusic(mood, kit.rndJs(own1, 198), kit.rndJs(own1, 199)), ways: ['night', 'night', 'evening'] });
    // ---- the light: the moon low behind it all, cloud beneath lit by it and from within ----
    const lean = kit.rndJs(own1, 197) > 0.5 ? 1 : -1;
    const moon = normalize(vec3(0.3 * lean, 0.17, -1));
    const moonC = mix(roles.light, vec3(0.9, 0.95, 1).mul(0.8), 0.3);
    // (a drop's flash brightens a whole sky by less than it does a dark room)
    const shine = stage.day.y.min(stage.day.y.mul(0.3).add(0.7)).mul(0.7).add(0.3);
    const duskC = mix(vec3(1, 0.62, 0.36), roles.light, 0.3).mul(0.92);
    const airOf = (rd) => {
      const s = max(dot(rd, moon), 0).toVar();
      const low = exp(abs(rd.y).mul(-4.4)).toVar();
      return roles.ramp(low.mul(0.86).add(s.mul(s).mul(0.16)).min(1)).mul(low.mul(0.1).add(0.5)).add(moonC.mul(pow(s, 14)).mul(0.2)).mul(shine);
    };
    kit.sky = airOf;
    /** The height of the cloud at `q`, 0 to 1: round heads with narrow clefts between them, and here and there it is open. */
    const head = (v) => { const d = v.sub(0.5).mul(2); return S.sqrt(d.mul(d).add(0.004)); };
    const openAt = (q) => sst(0.5, 0.63, kit.rel(q.mul(vec2(0.0047, 0.0029)).add(vec2(0.21, 0.43))).x);
    // (`fine` the level of the relief that is read: where the look jumps from one head to the next it cannot be told from the pixels beside)
    const broad = (q, open, fine) => head(kit.rel(q.mul(0.0052).add(vec2(U.t.mul(0.0009), 0))).level(max(fine.sub(1.5), 0)).x).mul(1.25).add(head(kit.rel(q.mul(0.0151).add(vec2(0.3, U.t.mul(0.0016)))).level(fine).x).mul(0.62)).add(0.2).sub(open.mul(1.1));
    const cloudOf = (q) => broad(q, openAt(q), float(1));
    kit.heaven = (rd) => {
      const col = airOf(rd).toVar();
      const s = dot(rd, moon).toVar();
      S.If(rd.y.greaterThan(0), () => {
        // stars, and a band of them
        const { d, own, on, id } = kit.starsAt(rd.xz.div(rd.y.add(0.55)).mul(52));
        const star = exp(dot(d, d).mul(own.mul(own).mul(260).sub(420))).mul(on).mul(own.mul(own).mul(2.2).add(0.1)).mul(sst(0.03, 0.4, rd.y));
        col.addAssign(mix(vec3(0.85, 0.92, 1), roles.small, kit.rnd(id, 215).mul(0.5)).mul(star));
        // the moon with its seas, and a wide ring of ice about it
        const across = normalize(cross(moon, vec3(0, 1, 0)));
        const over = cross(across, moon);
        const q = vec2(dot(rd, across), dot(rd, over)).div(0.105).toVar();
        const r = length(q).toVar();
        const seas = kit.rel(q.mul(0.12).add(0.31)).x.mul(0.7).add(kit.rel(q.mul(0.5)).x.mul(0.3));
        const ball = pow(max(float(1).sub(r.mul(r)), 0), 0.22);
        const disc = sst(1.0, 0.975, r).mul(step(0, s)).toVar();
        const face = mix(moonC, vec3(1), 0.45).mul(sst(0.3, 0.62, seas).mul(0.62).add(0.4)).mul(ball.mul(0.6).add(0.4)).mul(1.02);
        const ring = exp(abs(r.sub(2.9)).mul(-7)).mul(0.13).add(exp(r.mul(-1.05)).mul(0.5)).mul(step(0, s));
        col.addAssign(mix(moonC, roles.small, sst(2.6, 3.3, r)).mul(ring).mul(shine));
        col.assign(mix(col, face.mul(shine), disc));
        // thin cloud high up, silver toward the moon
        const uv = rd.xz.div(rd.y.add(0.2)).mul(0.055).add(vec2(U.t.mul(0.0008), 0)).toVar();
        const thin = sst(0.5, 0.78, kit.rel(uv).x.mul(0.66).add(kit.rel(uv.mul(3.1)).x.mul(0.34))).mul(sst(0.04, 0.2, rd.y)).mul(sst(0.8, 0.3, rd.y)).toVar();
        col.assign(mix(col, mix(roles.high.mul(0.2), moonC.mul(0.75), sst(0.55, 1, s)).mul(shine), thin.mul(0.55)));
      });
      return col;
    };
    kit.amb = (n, p) => {
      const h = p.y.sub(U.axis.y).toVar();
      const from = roles.small.mul(U.bass.mul(0.35).add(0.12)).mul(max(n.y.negate().mul(0.6).add(0.4), 0)).mul(exp(h.sub(LOW).mul(-0.07)).min(1.6));
      return roles.high.mul(n.y.mul(0.05).add(0.1)).add(moonC.mul(sst(0.5, -0.9, n.z)).mul(0.13)).add(from.mul(0.34)).mul(dayAt(p.z).mul(0.7).add(0.3));
    };
    kit.env = (r, p, rough) => {
      const s = max(dot(r, moon), 0).toVar();
      const soft = rough.mul(rough).add(0.012);
      return airOf(r).mul(1.3).add(moonC.mul(pow(s, float(1.3).div(soft))).mul(2.4)).add(roles.small.mul(sst(0.1, -0.8, r.y)).mul(U.bass.mul(0.3).add(0.1))).mul(dayAt(p.z).mul(0.7).add(0.3));
    };

    // ---- the bridges ----
    const { plate, gate } = plateOf(T);
    const edgeMap = new T.DataTexture(edges(plate), MAP.n, MAP.n, T.RGFormat, T.UnsignedByteType);
    edgeMap.magFilter = T.LinearFilter;
    edgeMap.minFilter = T.LinearFilter;
    edgeMap.needsUpdate = true;
    /** How far `q` is from the gate's edge (outside it more than 0) and how far inside the wood from the nearest edge, in units, up to `REACH`. */
    const edgeAt = (q) => S.texture(edgeMap, vec2(abs(q.x).div(MAP.wide), q.y.sub(MAP.low).div(MAP.tall)), float(0)).xy.mul(vec2(2 * MAP.reach, MAP.reach)).sub(vec2(MAP.reach, 0));
    const gateAt = (q) => edgeAt(q).x;

    const g = positionGeometry;
    const bc = kit.cell(float(instanceIndex), APART, 1);
    const bp0 = vec3(g.x, g.y, bc.z.add(g.z));
    const bAt = varying(world(side.put(bp0, bc.z)), 'bridgeAt');
    const bN = varying(kit.bend(normalGeometry, bp0.z), 'bridgeN');
    const bQ = varying(vec4(g, S.attribute('part', 'float')), 'bridgeQ');
    const bridges = kit.body('instrument-bridges', shapeOf(kit, 'wires-bridge', bridgeOf), {
      place: world(side.put(bp0, bc.z)), count: BRIDGES, order: 0,
      colour: () => {
        const p = bAt;
        const { V, dist, near } = view(p);
        const n0 = normalize(bN).toVar();
        const q = bQ;
        const ebony = step(0.5, q.w).toVar();
        // maple cut across the grain: short dark flecks, and the flame through it
        const w = wood(q.y.add(kit.rel(q.xy.mul(0.02)).x.mul(9)), q.x.mul(0.9).add(q.z.mul(0.7)), near);
        const fleck = sst(0.62, 0.74, kit.rel(vec2(q.x.mul(0.42), q.y.mul(0.09))).x).mul(near);
        const age = kit.rel(q.xy.mul(0.017).add(floor(p.z.div(APART).add(0.5)).mul(0.37))).x.toVar();
        const silk = sin(q.y.mul(1.7).add(kit.rel(q.xy.mul(vec2(0.05, 0.016))).x.mul(11)).add(V.x.mul(5))).mul(0.5).add(0.5);
        const tone = w.tone.mul(1.05).add(silk.mul(0.26)).add(age.sub(0.5).mul(0.9)).sub(fleck.mul(0.5)).sub(0.14).toVar();
        // aged dark where hands and rosin have been: at the crown, about the gate and toward the feet
        const rimOf = edgeAt(q.xy).y.toVar();
        const skin = q.xy.add(vec2(q.z.mul(0.9), q.z.mul(-1.3)));
        const patch = kit.rel(skin.mul(0.055).add(0.4)).x.mul(0.65).add(kit.rel(skin.mul(0.21)).x.mul(0.35)).toVar();
        const front = sst(0.75, 0.95, abs(n0.z)).toVar();
        const worn = sst(13, 18, q.y).mul(0.32).add(sst(3.2, 0.8, rimOf).mul(sst(0.4, 0.7, patch)).mul(0.5)).add(sst(-9, -20, q.y).mul(0.45)).min(0.8).toVar();
        // (varnish rubbed off along the edges: pale wood shows in uneven patches)
        const bare = sst(0.95, 0.35, rimOf.add(patch.sub(0.5).mul(1.9))).mul(front).max(sst(0.95, 0.5, front).mul(sst(0.47, 0.6, patch)).mul(0.5)).mul(ebony.oneMinus()).toVar();
        const alb = mix(mix(vec3(0.17, 0.055, 0.02), vec3(0.9, 0.5, 0.2), clamp(tone, 0, 1)).mul(worn.oneMinus()), vec3(0.03, 0.02, 0.02), ebony).toVar();
        alb.assign(mix(alb, mix(vec3(0.62, 0.42, 0.24), vec3(0.86, 0.66, 0.42), clamp(tone, 0, 1)), bare.mul(0.72)));
        // a line of light let into the edge of the gate, that the thin strings feed
        const out = gateAt(q.xy).toVar();
        const thin = dist.mul(0.0012).add(0.11).toVar();
        const wire = sst(thin.mul(1.6), thin.mul(0.6), abs(out.sub(1.15))).mul(float(0.11).div(thin).min(1)).mul(ebony.oneMinus()).toVar();
        const c = floor(clamp(q.x.div(29).mul(0.5).add(0.5), 0, 0.999).mul(THREADS)).add(STRINGS).toVar();
        const level = mix(kit.heard(floor(clamp(q.y.add(12).div(24), 0, 0.99).mul(12)), ahead(p.z)).max(0).mul(0.8), min(struck(c, p.z.div(APART).round().mul(APART)).x.add(ownOf(c).x.mul(0.7)), 1.8), stage.on).toVar();
        const line = mix(roles.small, roles.low, abs(sst(4, 9, abs(q.x)).sub(stage.flip)));
        // the moon through thin wood at its edges
        const rim = pow(clamp(dot(n0, V).add(1), 0, 1), 2.2).mul(max(dot(V, moon), 0)).mul(2.2);
        const emit = line.mul(wire.mul(level.mul(4).add(0.5)).add(exp(abs(out.sub(1.15)).mul(-1.6)).mul(level).mul(0.3).mul(ebony.oneMinus()))).add(moonC.mul(rim).mul(0.9).mul(alb));
        // (its faces swell a little toward the gate, so that light slides over them)
        const e = vec2(0.4, 0);
        const fall = vec2(edgeAt(q.xy.add(e)).y.sub(edgeAt(q.xy.sub(e)).y), edgeAt(q.xy.add(e.yx)).y.sub(edgeAt(q.xy.sub(e.yx)).y)).div(0.8).mul(sst(3.4, 0.3, rimOf)).mul(0.95).mul(front);
        const dent = kit.rel(q.xy.mul(0.16)).yz.sub(0).mul(0.1);
        const n = normalize(n0.add(vec3(w.slope.sub(0.3).mul(0.05).sub(fall.x).add(dent.x), fall.y.negate().add(dent.y), 0).mul(ebony.oneMinus()))).toVar();
        // the last of the day from behind the flight, warm on the wood, and the cloud's light from under
        const dusk = max(dot(n, normalize(vec3(-0.45 * lean, 0.5, 0.74))), 0).mul(duskC).mul(sst(-22, 15, q.y).mul(0.8).add(0.2)).mul(sst(-30, 26, q.x.mul(-lean)).mul(0.75).add(0.4)).mul(shine).mul(dayAt(p.z));
        const lit = kit.light({ p, n, V, alb, rough: mix(mix(float(0.26), float(0.62), bare).add(patch.sub(0.5).mul(0.2)), float(0.16), ebony), f0: vec3(0.045), ao: sst(-24, -10, q.y).mul(0.5).add(0.5), gloss: float(1), emit: emit.add(dusk.mul(alb)) });
        const mist = kit.rel(vec2(q.x.mul(0.03).add(U.t.mul(0.004)), q.y.mul(0.03))).x.sub(0.5).mul(7);
        const veil = sst(-18, -25.5, q.y.add(mist)).toVar();
        const toMoon = max(dot(normalize(V.xz), normalize(vec2(moon.x, moon.z))), 0);
        const wool = mix(mix(roles.high, roles.low, 0.4).mul(0.12), mix(moonC, roles.low, 0.25).mul(toMoon.mul(toMoon).mul(0.46).add(0.24)), kit.rel(q.xy.mul(0.04).add(vec2(U.t.mul(0.003), 0))).x.sub(0.5).mul(2.2).add(sst(-14, -24, q.y).mul(0.6)).clamp(0, 1)).mul(dayAt(p.z).mul(0.7).add(0.3));
        return kit.seal(kit.air(mix(lit, wool.add(roles.small.mul(U.bass).mul(0.06)), veil), p), null, p);
      },
    });
    // ---- the cables: eight thick ones over the crowns, twelve thin ones through the feet ----
    const zs = kit.rows([[-16, 60, 2], [60, 160, 4], [160, 330, 10]]);
    const tube = (n) => kit.grid(kit.span(n, 0, 1), zs);
    const turnOf = (z) => { const k = z.div(APART).toVar(); return S.fract(k); };
    const cz = side.within(kit.rowZ(g.y, 4));
    const ci = float(instanceIndex);
    const cx = ci.sub((STRINGS - 1) / 2).mul(SPACE);
    const cy = cx.div(26).mul(cx.div(26)).mul(-5.2).add(CROWN + 0.72);
    const cOwn = ownOf(ci);
    const span = turnOf(cz);
    // a standing wave of one, two or three bows between the bridges, and the cable hangs a little
    const bows = mod(ci.mul(5).add(1), 3).add(1);
    const cHit = mix(kit.heard(ci.mul(1.9), ahead(cz)).max(0).mul(0.6), struck(ci, floor(cz.div(ROW)).mul(ROW).add(ROW / 2)).y.min(1.5).mul(0.8).add(cOwn.y.mul(0.5)), stage.on);
    const cSwing = sin(span.mul(Math.PI).mul(bows)).mul(cHit).mul(sin(U.t.mul(ci.mul(3).add(31)))).mul(0.62);
    const cSag = sin(span.mul(Math.PI)).mul(-0.9);
    const cThick = mix(float(THICK), float(THICK * 0.42), ci.div(STRINGS - 1));
    const cA = g.x.mul(TAU);
    const cr0 = vec3(cos(cA), sin(cA), 0);
    const cFar = max(abs(U.cam.z.sub(cz)), 1);
    const cR = max(cThick, cFar.mul(0.0011));
    const cP = vec3(cx.add(cSwing).add(cr0.x.mul(cR)), cy.add(cSag).add(cSwing.mul(0.35)).add(cr0.y.mul(cR)), cz);
    const cAt = varying(world(cP), 'cableAt');
    const cN = varying(cr0, 'cableN');
    const cQ = varying(vec4(g.x, cz, ci, cR), 'cableQ');
    const winding = ({ z, a, near, r }) => {
      const pitch = z.mul(7.4).add(a).toVar();
      const w = abs(S.fract(pitch).sub(0.5)).mul(2);
      return { dark: mix(float(0.72), sst(1, 0.62, w).mul(0.75).add(0.25), near), lean: S.fract(pitch).sub(0.5).mul(near).mul(1.1), r };
    };
    const cables = kit.body('instrument-cables', tube(12), {
      place: world(cP), count: STRINGS, order: 1,
      colour: () => {
        const p = cAt;
        const { V, near } = view(p);
        const i = floor(cQ.z.add(0.5)).toVar();
        const { dark, lean: over } = winding({ z: cQ.y, a: cQ.x, near, r: cQ.w });
        const n = normalize(normalize(cN).add(vec3(0, 0, over))).toVar();
        // bronze, steel and silver by turns
        const kind = mod(i, 3).toVar();
        const metal = select(kind.lessThan(0.5), mix(vec3(1, 0.6, 0.32), roles.low, 0.2), select(kind.lessThan(1.5), mix(vec3(0.75, 0.78, 0.84), roles.high, 0.25), vec3(0.98, 0.86, 0.62)));
        const run = mix(kit.heard(i.mul(1.9), ahead(cQ.y)).max(0).mul(0.6), min(struck(i, cQ.y).x.add(ownOf(i).x.mul(0.5)), 1.8), stage.on).toVar();
        const tone = mix(roles.small, roles.low, abs(sst(1.4, 5.6, i).sub(stage.flip)));
        return kit.seal(kit.air(kit.light({ p, n, V, alb: metal.mul(0.12), rough: float(0.26), f0: metal.mul(dark), ao: dark, gloss: float(1), emit: tone.mul(run).mul(dark).mul(2.6) }), p), null, p);
      },
    });

    const tz = side.within(kit.rowZ(g.y, 4));
    const ti = float(instanceIndex);
    const tx = ti.sub((THREADS - 1) / 2).mul(1.9);
    const tc = ti.add(STRINGS);
    const tHit = mix(kit.heard(abs(ti.sub(5.5)).mul(2.1).add(1), ahead(tz)).max(0).mul(0.6), struck(tc, tz).x.add(ownOf(tc).x.mul(0.5)).min(1.6), stage.on);
    const tFar = max(abs(U.cam.z.sub(tz)), 1);
    const tR = max(float(0.05), tFar.mul(0.0008)).mul(tHit.mul(0.9).add(1));
    const tP = vec3(tx.add(g.x.mul(tR)), float(LOW - 2.6).add(abs(tx).mul(abs(tx)).mul(-0.012)).add(sin(turnOf(tz).mul(Math.PI)).mul(-0.5)), tz);
    const tAt = varying(world(tP), 'threadAt');
    const tQ = varying(vec4(g.x, tz, ti, float(0.05).div(max(float(0.05), tFar.mul(0.0008)))), 'threadQ');
    const tH = varying(tHit, 'threadH');
    const threads = kit.body('instrument-wirethreads', kit.grid(Float32Array.from([-1, 1]), zs), {
      place: world(tP), count: THREADS, additive: true, order: 17,
      colour: () => {
        const { dist } = view(tAt);
        const i = floor(tQ.z.add(0.5));
        const tone = mix(roles.small, roles.low, abs(sst(1, 5, abs(i.sub(5.5))).sub(stage.flip)));
        const round = float(1).sub(tQ.x.mul(tQ.x));
        return kit.seal(tone.mul(round).mul(tQ.w).mul(tH.mul(2.8).add(0.5)).mul(exp(dist.mul(U.dens).mul(-1.4))));
      },
    });

    // ---- the cloud below: a sea of it, the moon on its backs, light in it where the strokes fall ----
    const xs = [-260, -170, -110, -72, -48, -34, -22, -11, 0, 11, 22, 34, 48, 72, 110, 170, 260];
    const sz = side.within(kit.rowZ(g.y, 8));
    const sQ0 = vec2(g.x, sz);
    const swell = kit.n3(vec3(g.x.mul(0.007), sz.mul(0.007), U.t.mul(0.02))).mul(4);
    const DEEP = 15;
    const seaP = vec3(g.x, float(CLOUD + 4).add(swell), sz);
    const seaAt = varying(world(seaP), 'cloudAt');
    const seaQ = varying(sQ0, 'cloudQ');
    const sea = kit.body('instrument-cloud', kit.grid(Float32Array.from(xs), kit.rows([[-24, 96, 12], [96, 340, 24]])), {
      place: world(seaP), order: 3,
      colour: () => {
        const p = seaAt;
        const { V, dist } = view(p);
        const down = max(V.y.negate(), 0.03).toVar();
        // the look goes down through the cloud's heads until it meets one: near ones hide what is behind them, and a hole has walls
        // (in long strides through the clear air, in short ones close over a head: so its edge is found and no strides are to be seen)
        const STEPS = 20;
        const way = V.xz.div(max(down, 0.27)).mul(DEEP).toVar();
        const q = seaQ.toVar();
        const at = float(1).toVar();
        const open = openAt(q).toVar();
        const fine = S.log2(max(dist.mul(0.0062).div(max(down, 0.08)), 1)).toVar();
        const top = broad(q, open, fine).toVar();
        const [was, stride] = [float(1).toVar(), float(0).toVar()];
        S.Loop({ start: 0, end: STEPS, type: 'int', condition: '<' }, () => {
          const clear = at.sub(top).toVar();
          S.If(clear.lessThan(0.006).or(at.lessThan(0)), () => { S.Break(); });
          was.assign(clear);
          stride.assign(max(clear.mul(0.34), 0.014));
          q.addAssign(way.mul(stride));
          at.subAssign(stride);
          top.assign(broad(q, open, fine));
        });
        // (a stride too far goes back to where the two lines cross)
        const over = max(top.sub(at), 0).toVar();
        const back1 = clamp(over.div(max(over.add(was), 1e-3)), 0, 1).mul(stride).toVar();
        q.subAssign(way.mul(back1));
        at.addAssign(back1);
        const met = step(0, at).toVar();
        const fluff = kit.rel(q.mul(0.047).add(vec2(U.t.mul(0.003), 0.7))).level(fine.add(1.4)).toVar();
        const toward = normalize(vec2(moon.x, moon.z));
        const s = max(dot(normalize(V.xz), toward), 0).toVar();
        // lit from the moon's side: what stands higher toward it takes its light
        const high = clamp(at, 0, 1).toVar();
        const lit = clamp(high.sub(broad(q.add(toward.mul(5)), open, fine)).mul(1.5).add(high.sub(broad(q.add(toward.mul(16)), open, fine)).mul(0.9)).add(0.42).add(fluff.x.sub(0.5).mul(1.1)), 0, 1).toVar();
        const shade = mix(mix(roles.high, u.colBase, 0.55).mul(0.03), mix(roles.high, roles.low, 0.4).mul(0.16), high.mul(fluff.x.mul(0.6).add(0.7)));
        const back = mix(shade, mix(moonC, roles.low, 0.25).mul(s.mul(s).mul(0.46).add(0.24)), lit.mul(high.mul(0.75).add(0.25))).mul(dayAt(p.z).mul(0.7).add(0.3));
        // the bass and the strokes from within, brightest in the clefts
        const c = floor(clamp(q.x.div(60).add(0.5), 0, 0.999).mul(STRINGS)).toVar();
        const hit = mix(U.bass.mul(0.8), struck(c, q.y).y.min(1.4).mul(0.8).add(ownOf(c).x.mul(0.3)), stage.on);
        const gap = sst(0.62, 0.1, high).toVar();
        const glow = mix(roles.small, roles.low, sst(-26, 26, q.x.add(sin(q.y.mul(0.03)).mul(20)))).mul(gap.mul(gap).add(0.05)).mul(hit.mul(1.5).add(0.3)).mul(exp(abs(q.x).mul(-0.013))).mul(open.mul(-0.9).add(1));
        const col = back.add(glow).toVar();
        // where nothing was met one looks down on a town at night: streets, windows, a river with the moon in it
        const through = max(met.oneMinus(), sst(0.2, 0.03, high)).toVar();
        S.If(through.greaterThan(0.01), () => {
          const deep = seaQ.add(V.xz.div(max(down, 0.06)).mul(66 + DEEP)).toVar();
          const far = dist.add(float(66 + DEEP).div(max(down, 0.06))).toVar();
          const thin = far.mul(0.0015).toVar();
          const bend = vec2(sin(deep.y.mul(0.017)).mul(15).add(sin(deep.y.mul(0.0071)).mul(30)), sin(deep.x.mul(0.013)).mul(17)).toVar();
          const spot0 = deep.add(bend).toVar();
          const spot = spot0.add(sin(spot0.yx.mul(0.11)).mul(3.4)).add(sin(spot0.mul(0.083)).mul(5)).toVar();
          // (whole quarters are dark, others full of life)
          const life = kit.rel(deep.mul(0.0173).add(0.61)).toVar();
          const dense = sst(0.36, 0.6, kit.rel(deep.mul(0.0023).add(0.11)).x).mul(0.85).add(0.15).toVar();
          // a street: lamps in a row, each with its pool of light
          const street = (v, gap1, apart, w) => {
            const line = abs(S.fract(v.x.div(gap1)).sub(0.5)).mul(gap1);
            const bead = abs(S.fract(v.y.div(apart)).sub(0.5)).mul(apart);
            const wide = thin.add(w);
            return exp(line.mul(line).div(wide.mul(wide)).negate()).mul(mix(exp(bead.mul(bead).div(wide.mul(wide)).negate()).mul(1.5), float(0.5), sst(0.25, 0.9, thin))).mul(float(w).div(wide).mul(0.6).add(0.4));
          };
          const streets = street(spot, 23, 4.1, 0.3).mul(sst(0.42, 0.62, life.x)).add(street(spot.yx, 31, 4.7, 0.3).mul(sst(0.6, 0.4, life.x).mul(0.8).add(0.1))).mul(0.8).add(street(vec2(spot.x.mul(0.8).add(spot.y.mul(0.6)), spot.y.mul(0.8).sub(spot.x.mul(0.6))), 131, 3.2, 0.7).mul(1.5)).toVar();
          const cell = floor(spot.div(2.6)).toVar();
          const own = kit.rnd(cell.x.mul(19).add(cell.y.mul(37)), 216).toVar();
          const f = S.fract(spot.div(2.6)).sub(0.5).toVar();
          const pane = exp(dot(f, f).mul(-20)).mul(sst(0.62, 0.7, own.add(life.x.sub(0.5).mul(1.1)))).mul(1.5).mul(kit.heard(floor(own.mul(97)).mod(16), float(0.2)).max(0).mul(1.6).add(0.4)).mul(sst(1.1, 0.4, thin)).toVar();
          const river = sst(7, 5.4, abs(deep.x.add(sin(deep.y.mul(0.013)).mul(44)).add(26))).toVar();
          const town = mix(vec3(1, 0.64, 0.28), roles.small, 0.15).mul(streets).add(mix(roles.small, vec3(1, 0.8, 0.5), step(0.8, own)).mul(pane)).mul(dense).mul(river.oneMinus())
            .add(mix(roles.high.mul(0.05), moonC, pow(s, 5).mul(0.3).mul(sst(0.4, 0.75, kit.rel(deep.mul(0.11)).x))).mul(river)).toVar();
          // (their light stands in the mist over them)
          const glare = mix(vec3(1, 0.62, 0.3), roles.small, 0.25).mul(dense).mul(0.05);
          col.assign(mix(col, town.mul(exp(far.mul(-0.0035))).mul(2.1).add(glare).add(roles.high.mul(0.012)).mul(dayAt(p.z).mul(0.5).add(0.5)), through));
        });
        return kit.seal(kit.air(col, p, float(1)), null, p);
      },
    });

    // puffs of it about the bridges' feet
    const puffs = kit.cards('instrument-puffs', 40, (i) => {
      const c = kit.cell(floor(i.div(10)), APART, 1);
      const id = i.add(c.id.mul(10)).mod(251);
      const dir = mod(i, 2).mul(2).sub(1);
      return world(side.put(vec3(dir.mul(kit.rnd(id, 218).mul(18).add(12)), kit.rnd(id, 219).mul(2.5).add(CLOUD + 9.5), c.z.add(kit.rnd(id, 220).mul(9).sub(2.5))), c.z));
    }, (i) => kit.rnd(i, 221).mul(2).add(4), (i, q, dist, p) => {
      const V = normalize(p.sub(cameraPosition));
      const s = max(dot(normalize(V.xz), normalize(vec2(moon.x, moon.z))), 0);
      const w = kit.rel(q.mul(0.13).add(kit.rnd(i, 222))).x;
      return kit.air(mix(mix(roles.high, roles.low, 0.4).mul(0.14), mix(moonC, roles.low, 0.25).mul(s.mul(s).mul(0.46).add(0.24)), clamp(w.sub(0.5).mul(1.6).add(q.y.mul(0.35)).add(0.45), 0, 1)).mul(dayAt(p.z).mul(0.7).add(0.3)), p);
    }, { additive: false, order: 12, alpha: (i, q, dist, p) => sst(0.4, 3, p.y.add(q.y.mul(5)).sub(U.axis.y).sub(CLOUD + 4)).mul(sst(1, 0.15, length(q).add(kit.rel(q.mul(0.17).add(kit.rnd(i, 223))).x.sub(0.5).mul(1.1)))).mul(sst(0.98, 0.6, length(q))).mul(0.92) });

    // spray of the cloud and sparks in the moon's light
    const wrap = (x, c, w) => mod(x.sub(c), w).sub(w / 2).add(c);
    const motes = kit.cards('instrument-wiremotes', 200, (i) => vec3(
      wrap(kit.rnd(i, 171).mul(44).add(U.t.mul(1.3)).add(sin(U.t.mul(0.2).add(i)).mul(2)), U.cam.x, 44), wrap(kit.rnd(i, 172).mul(26).add(U.t.mul(0.3)), U.cam.y, 26), wrap(kit.rnd(i, 173).mul(70), U.cam.z.sub(32), 70),
    ), (i) => kit.rnd(i, 174).mul(0.022).add(0.012), (i, q, dist, p) => mix(moonC, roles.small, step(0.6, kit.rnd(i, 175))).mul(kit.disc(q)).mul(sst(1, 4, dist)).mul(sst(66, 30, dist)).mul(0.7).mul(side.stands(p.z)));

    return {
      dispose: () => edgeMap.dispose(),
      roles,
      rest: () => roles.rest(),
      update: (s) => roles.step(s.dt),
      objects: [bridges, cables, sea, puffs, threads, motes],
      lamps(s, { lute, on }) {
        const { m, song } = kit;
        const out = [];
        for (let k = 0; k < 6; k++) {
          const row = Math.floor(s.z / ROW) - k;
          const z = (row + 0.5) * ROW;
          const near = Math.min(1, Math.max(0, (s.z - z + 20) / 14)) * Math.min(1, Math.max(0, (z - s.z + 5.6 * ROW) / 30));
          const slot = modOf(row, ROWS);
          const from = lute.lamp[slot * 2 + 1];
          const low = k % 2 === 1;
          const level = lerp(0.2 + 0.9 * Math.max(0, m.x[(k * 3 + 1) % 16]), 0.16 + 1.5 * lute.lamp[slot * 2] * (1 - 0.6 * song.build), on);
          const x = lerp((kit.rndJs(row, 182) - 0.5) * 18, from * 11, on);
          out.push([x, low ? LOW - 4 : CROWN - 2.6, z, low ? 14 : 9, roles.tone(low ? 1 : 0, lerp(0.4, 0.5 - 0.5 * from, on)).clone(), (low ? 1.7 : 1.4) * level * near, low ? 3 : 1]);
        }
        return out;
      },
      solid: (x, y, z) => {
        const off = Math.abs(z - Math.round(z / APART) * APART);
        if (y > crownAt(x) - 1.4 - 0.9 && Math.abs(x) < 15) return true;
        if (y < LOW - 1.6 || off > 1.6) return y < LOW - 1.6;
        const a = Math.abs(x);
        for (let i = 0; i + 1 < gate.length; i++) {
          const [p, q] = [gate[i], gate[i + 1]];
          if ((p[1] - y) * (q[1] - y) <= 0 && p[1] !== q[1] && a < p[0] + ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1])) return false;
        }
        return true;
      },
    };
  },
};

/** The bridge as a drawing: its rim and the gate the way leads through; and the gate's right half, from the top down. */
export function plateOf(T) {
  const plate = new T.Shape();
  const trace = (shape, points) => { points.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y))); shape.closePath(); };
  // the right half from the crown down to the foot, and mirrored: in at the waist and out to the foot, each once
  const half = curve([
    [0, CROWN], [6, crownAt(6)], [13, crownAt(13)], [19.6, crownAt(19.6)], [20.3, 12], [18.5, 7], [17.3, 1], [17.2, -5], [18.4, -11], [21, -17], [22.8, -24],
  ], 90).concat([[25, -48], [13, -48]], curve([[13.6, -24], [13.2, -19], [10.6, -16.4], [5.4, -15.1], [0, -14.9]], 30));
  trace(plate, half.concat(half.slice(0, -1).reverse().map(([x, y]) => [-x, y])).filter(([x, y], i, all) => !i || Math.hypot(x - all[i - 1][0], y - all[i - 1][1]) > 1e-3));
  const gate = Array.from({ length: 61 }, (_, i) => { const a = (i / 60) * Math.PI; return [GATE.a * Math.sin(a), GATE.y + GATE.b * Math.cos(a)]; });
  const hole = new T.Path();
  trace(hole, gate.concat(gate.slice(1, -1).reverse().map(([x, y]) => [-x, y])));
  plate.holes.push(hole);
  return { plate, gate };
}

/** The bridge cut out of the wood, with the slits for its cables. */
function* bridgeOf(kit) {
  const { T } = kit;
  const { plate } = plateOf(T);
  yield;
  const cut = new T.ExtrudeGeometry(plate, { depth: 1.5, bevelEnabled: true, bevelThickness: 0.95, bevelSize: 0.62, bevelSegments: 5, steps: 1, curveSegments: 1 });
  cut.translate(0, 0, -0.75);
  yield;
  {
    // (thin at the crown, thick at the feet, as it is cut; and its edges are worn away here and there)
    const at = cut.attributes.position;
    for (let i = 0; i < at.count; i++) {
      const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
      const chip = Math.max(0, Math.sin(x * 1.31 + y * 0.77) * Math.sin(x * 0.43 - y * 1.19 + 1) - 0.62) * 1.1;
      const on = Math.min(1, Math.max(0, (1.68 - Math.abs(z)) / 0.8));
      at.setZ(i, z * lerp(1.55, 0.78, Math.min(1, Math.max(0, (y + 24) / 41))));
      const l = Math.hypot(cut.attributes.normal.getX(i), cut.attributes.normal.getY(i));
      if (l > 0.3) at.setXY(i, x - (cut.attributes.normal.getX(i) / l) * chip * on, y - (cut.attributes.normal.getY(i) / l) * chip * on);
    }
  }
  yield;
  const parts = [[cut, 0]];
  // the slits' ebony where each cable lies, and the thin ones' eyelets
  for (let k = 0; k < STRINGS; k++) { const x = (k - (STRINGS - 1) / 2) * SPACE; parts.push([kit.block(0.75, 0.42, 1.45, 0.12, 2).rotateZ(-Math.atan((2 * 5.2 * x) / 26 ** 2)).translate(x, crownAt(x) + 0.35, 0), 1]); }
  return kit.merge(parts);
}
