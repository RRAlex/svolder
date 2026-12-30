/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Stair falls (`land:stairs`): the world goes up in giant steps of dark wet stone, each a basin with its rounded rim, its own
// pool with light in it, and water going over every edge. The flight climbs them against the water, so every fall comes at
// it from the front and it goes over the edge into the next pool, with the falls of both sides facing it. To a beat the water is
// played (./stairs-play.js): it goes over edge after edge on the kick, runs back up through a build, all comes down with the drop and
// stands in the air in a break.
//
// The basins are cut from one field: the level at a place is how many steps down it lies, a number that shrinks with the
// distance ahead, bends round basins and falls away toward the flight line from both sides (the falls at the sides face
// the flight). A whole step is `DROP` high. The flight's own height goes up with the distance flown, so what is built
// stays round the camera: everything is drawn `sink` of the camera's z higher than the step count says.

import { createBodies } from './stairs-bodies.js';
import {
  DROP, FORMS, FRONT, LEAN, LONG, RIM, RISE, WELL, frontAt, groundAt, inPieces, planOf, shareAt,
} from './stairs-forms.js';
import { SIDES, STEPS, createStairs } from './stairs-play.js';

/** The level of the look in each form: up the stairs, down the well's axis, over the pools, among the pieces. */
const LEVEL = Object.freeze({ steps: 11, well: WELL.axis, terraces: 3, broken: 9 });

/** Whether the well's inner rims come nearer than `rim` to a place, or a piece of the broken stairs nearer than `room`. */
const stands = (P, s, x, y, z, rim, room) => (shareAt(P, 'well', z, s) > 0.3 && Math.hypot(x - P.line(z), y - WELL.axis) > P.mouth - rim) || inPieces(P, s, x, y, z, room);

export const land = {
  name: 'stairs',
  forms: FORMS,
  plan: (seed, line, r, forms, mood) => ({ seed, ...planOf(r, forms, mood) }),
  level: (P, s) => {
    let y = 0;
    for (const name of Object.keys(LEVEL)) y += LEVEL[name] * shareAt(P, name, s.z - 40, s);
    return y;
  },
  /** Under the well's far side the flight keeps to the middle. */
  roof: (P) => (P.forms.includes('well') ? WELL.roof : null),
  height: groundAt,
  blocked: (P, s, x, y, z) => stands(P, s, x, y, z, 1.4, 3),
  solid: (P, s, x, y, z) => stands(P, s, x, y, z, 0.9, 0.9),
  build(kit, P) {
    const {
      S, T, U, sh, sst: sstN,
    } = kit;
    const {
      Fn, float, vec2, vec3, positionGeometry, varying, mix, max, min, sin, cos, pow, exp, dot, normalize, length, floor, abs, fract, cross, cameraPosition,
    } = S;
    const TAU = Math.PI * 2;
    const off = U.seed;
    const has = (name) => P.forms.includes(name);
    const both = P.forms[0] !== P.forms[1];
    const front = S.uniform(-1e6);
    /** How much of the form `name` stands at `z`: the front of the change comes from far ahead to the flight. */
    const shareOf = (name, zz) => {
      if (!has(name)) return float(0);
      if (!both) return float(1);
      const w = sstN(front.add(FRONT.soft), front.sub(FRONT.soft), zz);
      return P.forms[1] === name ? w : float(1).sub(w);
    };
    const [WIDE, ROUND, APART] = ['terraces', 'well', 'broken'].map(has);
    /** A number of the steps that is another one on the terraces, by their share `t`. */
    const of2 = (a, b, t) => (WIDE ? mix(float(a), float(b), t) : float(a));
    const [side0, big0, small0, own0] = RISE.steps;
    const [side1, big1, small1, own1] = RISE.terraces;
    const highOf = (t) => of2(DROP, P.low, t);
    /** How high a place lies over its own rim. Where the land bends into another form it leaves its steps, and counts as the foot of one. */
    const levelOf = (y, i, high) => { const l = y.sub(flown.sub(i).mul(high)); return ROUND || APART ? S.clamp(l, high.mul(-1.15), 3) : l; };
    const stairs = createStairs({ seed: P.seed });
    const half16 = new Uint16Array(stairs.table.length);
    const played = new T.DataTexture(half16, SIDES, STEPS * 2, T.RGBAFormat, T.HalfFloatType);
    played.minFilter = T.LinearFilter;
    played.magFilter = T.LinearFilter;
    // the falls' own clock, how far the water stands in the air, how much of it lands, how much of the day is left
    const flowing = { t: S.uniform(0), hang: S.uniform(0), foam: S.uniform(1), day: S.uniform(1) };
    /** What the step `i` plays at `dx` from the flight line: `of` 0 its fall, 1 its pool (./stairs-play.js). */
    const stepOf = (i, dx, of) => S.texture(played, vec2(sstN(-14, 14, dx).mul(0.5).add(0.25), S.mod(i, STEPS).add(of * STEPS + 0.5).div(STEPS * 2))).level(0);
    const fieldN = Fn(([d, z, t]) => {
      const a = abs(d).toVar();
      const bend = kit.exact(vec2(d.mul(0.021).add(off), z.mul(0.021))).x.sub(0.5).mul(of2(big0, big1 * P.wind, t)).add(kit.exact(vec2(d.mul(0.063).add(off), z.mul(0.063).add(7))).x.sub(0.5).mul(of2(small0, small1 * P.wind, t))).toVar();
      return z.div(LONG).sub(sstN(12, 125, a).mul(of2(side0, side1, t))).add(bend.mul(sstN(0, 26, a))).add(bend.mul(of2(own0, own1, t)));
    });
    /** How far down the stairs the flight is; the step under it lies from a little over 0 to a little under. */
    const flown = U.cam.z.div(LONG).sub(0.6);
    /** Which way the steps go down at a place, and how fast: `(d/dd, d/dz, length, the share of a step the fall takes)`. */
    const slopeN = Fn(([d, z, t]) => {
      const n = fieldN(d, z, t).toVar();
      const g = vec2(fieldN(d.add(1.5), z, t).sub(n), fieldN(d, z.add(1.5), t).sub(n)).div(1.5).toVar();
      const l = max(length(g), 0.004).toVar();
      return S.vec4(g, l, S.clamp(l.mul(of2(LEAN[0], LEAN[1], t)), 0.05, 0.42));
    });
    /** The stone at a place where a fall takes `w` of the step: `(height, part of the step 0-1, step)`. */
    const stone = Fn(([d, z, w, t]) => {
      const n = fieldN(d, z, t).toVar();
      const i = floor(n).toVar();
      const f = n.sub(i).toVar();
      // how far before the edge, in shares of a fall
      const e = float(1).sub(f).div(w).toVar();
      // the lip juts and drips: long tongues of stone run down the face
      const flute = kit.exact(vec2(d, z).mul(0.27).add(vec2(off, i.mul(3.7)))).x.toVar();
      const drop = sstN(1, 0, e.sub(flute.sub(0.5).mul(0.2))).toVar();
      const rim = sstN(2.6, 1.4, e).mul(sstN(0.35, 1.05, e)).mul(flute.mul(0.7).add(0.65)).mul(RIM * 0.9);
      const bed = sstN(0, 0.12, f).mul(-1.4);
      return vec3(flown.sub(i).sub(drop).mul(highOf(t)).add(rim).add(bed), f, i);
    });
    /** Where a place of the land is, `h` over its level: the land rolls up into the well's wall, and falls away under the broken stairs. */
    const bent = (a, h, b, lift = 0) => {
      const flat = vec3(kit.line(b).add(a), h, b);
      if (!ROUND && !APART) return flat;
      return Fn(() => {
        const p = flat.toVar();
        if (APART) {
          const k = shareOf('broken', b).toVar();
          S.If(k.greaterThan(0.001), () => { p.y.subAssign(pow(k, 1.6).mul(kit.exact(vec2(a, b).mul(0.045)).x.mul(90).add(50))); });
        }
        if (ROUND) {
          const k = shareOf('well', b).toVar();
          S.If(k.greaterThan(0.001), () => {
            // every place goes straight to where it stands in the round wall, some a little sooner: the edges of the land climb to the top, and the
            // mouth of the well lies in a face of torn rock
            const torn = kit.exact(vec2(a.mul(0.031).add(off), b.mul(0.06).add(9))).x.sub(0.5).mul(sstN(14, 50, abs(a))).mul(k).mul(float(1).sub(k)).mul(2.4);
            const go = S.clamp(k.add(torn), 0, 1).toVar();
            const turn = a.mul(Math.PI / WELL.half).toVar();
            const rock = kit.exact(vec2(a.mul(0.09).add(off), b.mul(0.05))).x.sub(0.5).mul(5);
            const r = float(WELL.radius).sub(rock).add(lift).toVar();
            p.assign(mix(p, vec3(kit.line(b).add(sin(turn).mul(r)), float(WELL.axis).sub(cos(turn).mul(r)), b), go));
          });
        }
        return p;
      })();
    };
    // the falls at the sides are steep: the sheet is even and close where they stand
    const half = [];
    for (let v = 0; v < 12; v += 1.2) half.push(v);
    for (let v = 12; v < 92; v += 0.8) half.push(v);
    for (let v = 92; v < 218; v += 4) half.push(v);
    const xs = Float32Array.from([...half.slice(1).reverse().map((x) => -x), ...half]);
    const zs = kit.rows([[-32, 80, 0.8], [80, 176, 1.6], [176, 368, 3.2]]);
    const z = kit.rowZ(positionGeometry.y, 3.2);
    const d = positionGeometry.x;
    const terr = (b) => shareOf('terraces', b);
    const way = slopeN(d, z, terr(z)).toVar();
    const put = (a, b, w = slopeN(a, b, terr(b)).w) => bent(a, stone(a, b, w, terr(b)).x, b);
    const here = (a, b) => put(a, b, way.w);
    // (what a pixel of the land knows of the forms: its own place on the sheet, the terraces' share, the well's)
    const own4 = varying(S.vec4(d, z, terr(z), shareOf('well', z)), 'sOwn');
    /** A pattern laid along the falls, up to four numbers: looked up along x where they face down the lane, along z where they
     * face across it, both only between the two. Inside a shader function. */
    const along = (g, x, zz, f) => {
      const k = sstN(0.36, 0.64, abs(g.x).div(abs(g.x).add(abs(g.y)).add(1e-5))).toVar();
      const sum = S.vec4(0).toVar();
      S.If(k.lessThan(0.99), () => { sum.addAssign(S.vec4(f(x)).mul(float(1).sub(k))); });
      S.If(k.greaterThan(0.01), () => { sum.addAssign(S.vec4(f(zz.add(57))).mul(k)); });
      return sum;
    };

    /** The light a pool holds; `more` what is played there. */
    const poolLight = (i, more, t) => {
      const own = kit.lib.h11(i.mul(1.31).add(5));
      const c = mix(mix(kit.u.colA, kit.u.colB, own), kit.u.colAccent, 0.16);
      return (WIDE ? mix(c, toneOf(own.mul(2.3)), t) : c).mul(max(own.mul(0.35).add(0.4).add(more), 0.05));
    };

    /** What is played at `zz`, `dx` beside the flight: its fall, its pool. */
    const playedAt = (zz, dx) => { const i = floor(zz.div(LONG)); return { fall: stepOf(i, dx, 0), pool: stepOf(i, dx, 1) }; };
    /** The track's three colours in turn, `k` once round. */
    const toneOf = (k) => {
      const x = fract(k).mul(3).toVar();
      // (each keeps to itself: two that are far apart in hue would be grey half way)
      const w = (at) => { const o = abs(x.sub(at)); return sstN(0.7, 0.3, min(o, float(3).sub(o))); };
      return kit.u.colA.mul(w(0)).add(kit.u.colB.mul(w(1))).add(kit.u.colAccent.mul(w(2)));
    };
    /** How dark the sky is, 0 to 1: then the still pools and the pieces hold more light of their own, and a pool is less of a mirror. */
    const gloom = () => { const grey = vec3(0.3, 0.5, 0.2); return sstN(0.17, 0.035, dot(sh.env.horC.add(sh.env.zenC), grey).add(sh.env.lit.mul(0.3))); };
    /** The light of the well's stair on its wall: the basin farther down shines up to it. */
    const stairLight = (dx, zz) => {
      const rise = P.pitch / P.turn;
      const turn = dx.mul(Math.PI / WELL.half / (TAU / P.turn));
      // the number of the basin at this side of the well that lies next under the place
      const own = zz.negate().div(rise).toVar();
      const first = turn.sub((P.off * P.turn) / TAU).mul(P.way).toVar();
      const id = first.add(S.ceil(own.sub(first).div(P.turn)).mul(P.turn)).toVar();
      const deep = id.sub(own).mul(rise).toVar();
      const lamp = playedAt(zz.sub(deep), sin(dx.mul(Math.PI / WELL.half)).mul(30)).pool.x;
      return toneOf(id.div(P.turn * 1.45)).mul(exp(deep.mul(-0.085)).mul(1.1).add(exp(float(P.pitch).sub(deep).mul(-0.3)).mul(0.5))).mul(max(lamp.add(0.6), 0.08));
    };

    const m = kit.material('stairs');
    const p0 = here(d, z);
    const at = varying(p0, 'sAt');
    const nv = varying(kit.normalOf(here, d, z, float(0.35), float(0.35)), 'sN');
    const sw = varying(way, 'sW');
    const mist = kit.mistOf(p0, 's');
    m.positionNode = p0;
    m.colorNode = Fn(() => {
      const V = at.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const near = sstN(80, 10, dist).toVar();
      const n0 = normalize(nv).toVar();
      const dx = (ROUND ? own4.x : at.x.sub(kit.line(at.z))).toVar();
      const t = WIDE ? own4.z : float(0);
      const high = highOf(t);
      const raw = fieldN(dx, at.z, t).toVar();
      const i = floor(raw).toVar();
      const f = raw.sub(i).toVar();
      const level = levelOf(at.y, i, high).toVar();
      const wall = sstN(0.75, 0.35, n0.y).toVar();
      const e = float(1).sub(f).div(sw.w).toVar();
      // none of this is worked out where a deep pool hides the bed
      const col = kit.u.colB.mul(0.02).toVar();
      // (a terrace's pool draws its own bed, so nothing of the stone shows through it)
      const hidden = sstN(0, of2(7, 1.2, t), f.div(sw.z)).mul(sstN(of2(1.5, 1.35, t), of2(3.4, 1.9, t), e));
      const bare = () => {
        // the stone: laid down in thin sheets, stained down the face, wet
        const tongue = along(sw, dx, at.z, (u) => S.vec4(kit.fbm(vec2(u.mul(0.55), at.y.mul(0.07).add(i.mul(3))), 3, 0.15), 0));
        const sheetN = kit.fbm(vec2(dx.add(at.z).mul(0.12), at.y.mul(1.9)), 2).toVar();
        const top = kit.fbm(at.xz.mul(0.7), 3).toVar();
        const fine = kit.fbm(at.xz.add(at.y).mul(2.9), 2).toVar();
        const t1 = normalize(cross(vec3(0, 1, 0.01), n0)).toVar();
        const t2 = normalize(cross(n0, t1)).toVar();
        const g = mix(top.yz.mul(0.35).add(fine.yz.mul(0.25).mul(near)), vec2(tongue.y.mul(of2(0.95, 0.4, t)), sheetN.z.mul(0.24).mul(near).add(tongue.z.mul(0.1))), wall);
        const n = kit.bump(n0, t1, t2, g, 0.8).toVar();
        const moss = S.saturate(sstN(0.5, 0.68, top.x.add(tongue.x.mul(0.25)).sub(0.1)).mul(n0.y.mul(0.8).add(0.35))).toVar();
        const pale = mix(mix(vec3(0.075, 0.073, 0.072), vec3(0.13, 0.1, 0.075), S.saturate(tongue.x.mul(1.3).sub(0.42)).mul(0.35 + 0.6 * P.warm)), sh.env.grassC.mul(0.75), moss).toVar();
        // the terraces are what the water left: pale, in thin sheets, warm where they are old
        if (WIDE) pale.assign(mix(pale, mix(vec3(0.62, 0.6, 0.57), vec3(0.62, 0.46, 0.32), S.saturate(top.x.mul(1.3).sub(0.2).add(tongue.x.mul(0.25)))).mul(sheetN.x.mul(0.75).add(0.5)), t.mul(0.86)));
        const dark = mix(pale.mul(0.32), kit.u.colB.mul(0.16).add(0.02), 0.5);
        const alb = mix(pale, dark, S.saturate(sstN(0.42, 0.7, sheetN.x.mul(0.5).add(tongue.x.mul(0.6))).mul(wall).add(sstN(0.2, 1, level.negate().div(high)).mul(of2(0.45, 0.2, t))))).mul(top.x.mul(0.8).add(0.5)).mul(fine.x.mul(0.5).add(0.75)).toVar();
        const ao = sstN(high.negate(), high.mul(-0.2), level).mul(0.55).add(0.45).mul(mix(float(1), WIDE ? mix(tongue.x.mul(1.1).add(0.35), tongue.x.mul(0.35).add(0.72), t) : tongue.x.mul(1.1).add(0.35), wall)).toVar();
        const lamps = stepOf(i, dx, 1).toVar();
        // the pools' light goes up the walls behind them, and the thin rims let the sun through
        const foot = exp(level.add(high).mul(-0.3)).mul(wall).toVar();
        const rimK = sstN(2.4, 1.5, e).mul(sstN(0.4, 1.05, e)).toVar();
        const thru = pale.mul(kit.u.colA.mul(0.4).add(0.5)).mul(sh.env.sunC).mul(sh.env.sunI).mul(rimK).mul(pow(max(dot(vd, sh.env.sunDir), 0), 3)).mul(0.55);
        const emit = poolLight(i.add(1), lamps.w, t).mul(foot).mul(alb).mul(4).add(poolLight(i, lamps.x, t).mul(rimK).mul(alb).mul(1.2));
        const wet = S.saturate(rimK.add(wall.mul(0.7)).add(sstN(0.5, 0.3, top.x))).toVar();
        col.assign(kit.light({
          p: at, n, vd, alb, rough: mix(float(0.7), float(0.22), wet), f0: float(0.04), ao, gloss: wet.mul(0.6), thru, emit: emit.div(flowing.day),
        }).mul(flowing.day));
        if (WIDE) S.If(dist.greaterThan(70), () => { col.assign(mix(col, sh.env.horC.mul(0.72), sstN(70, 300, dist).mul(0.8).mul(t))); });
      };
      /** The well's wall: wet rock between the turns of the stair, water running down it in veils, lit by the pools under it. */
      const shaft = () => {
        const u = dx.mul((Math.PI * WELL.radius) / WELL.half).toVar();
        const rock = kit.fbm(vec2(u.mul(0.2), at.z.mul(0.055)), 3, 0.3).toVar();
        const fine = kit.fbm(vec2(u, at.z).mul(0.85), 2).toVar();
        const veil = kit.fbm(vec2(u.mul(1.1), at.z.mul(0.06).sub(flowing.t.mul(-0.55))), 3, 0.08).toVar();
        const t1 = normalize(cross(vec3(0, 0, 1), n0)).toVar();
        const n = kit.bump(n0, t1, vec3(0, 0, 1), vec2(rock.y.mul(0.5).add(fine.y.mul(0.3).mul(near)), rock.z.mul(0.35).add(fine.z.mul(0.3).mul(near))), 1).toVar();
        const wet = sstN(0.5, 0.72, veil.x).toVar();
        const alb = mix(mix(vec3(0.075, 0.073, 0.072), vec3(0.15, 0.115, 0.085), S.saturate(rock.x.mul(1.4).sub(0.4))), sh.env.grassC.mul(0.6), sstN(0.42, 0.8, fine.x.mul(0.35).add(rock.x.mul(0.7))).mul(0.7)).mul(fine.x.mul(0.8).add(0.6));
        const lit = stairLight(dx, at.z).toVar();
        return kit.light({
          p: at, n, vd, alb, rough: mix(float(0.6), float(0.2), wet), f0: float(0.04), gloss: wet.mul(0.7).add(0.1), ao: rock.x.mul(0.8).add(0.4),
          emit: lit.mul(alb.mul(5).add(wet.mul(veil.x).mul(0.5))).mul(rock.x.add(0.5)),
        }).mul(flowing.day.mul(0.75).add(0.25));
      };
      if (ROUND) {
        S.If(own4.w.lessThan(0.995).and(hidden.lessThan(0.96)), bare);
        S.If(own4.w.greaterThan(0.005), () => { col.assign(mix(col, shaft(), own4.w)); });
      } else S.If(hidden.lessThan(0.96), bare);
      return kit.finish(col, at, V, dist, mist);
    })();
    const rock = kit.mesh(kit.grid(xs, zs), m);

    // the water of the pools and over their rims: one skin that lies flat in a pool and hangs from its edge
    const skin = Fn(([a, b]) => {
      const t = terr(b).toVar();
      const n = fieldN(a, b, t).toVar();
      const i = floor(n).toVar();
      const e = float(1).sub(n.sub(i)).div(way.w).toVar();
      // the sheet leaves the rim a little after the stone does, so it hangs clear of it; over the rim it is a thin film
      const y = flown.sub(i).sub(sstN(0.72, 0, e)).mul(highOf(t)).add(RIM * 0.86).toVar();
      // (in the well it lies behind the wall)
      return bent(a, max(y, stone(a, b, way.w, t).x.add(sstN(2.6, 1.9, e).mul(1.05)).sub(0.9)), b, 6);
    });
    const wm = kit.material('pools', { transparent: true });
    const w0 = skin(d, z);
    const wa = varying(w0, 'pAt');
    const wMist = kit.mistOf(w0, 'p');
    const wN = varying(kit.normalOf(skin, d, z, float(0.35), float(0.35)), 'pN');
    const ww = varying(way, 'pW');
    wm.positionNode = w0;
    wm.colorNode = Fn(() => {
      const V = wa.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const near = sstN(110, 14, dist).toVar();
      const dx = (ROUND ? own4.x : wa.x.sub(kit.line(wa.z))).toVar();
      const t = WIDE ? own4.z : float(0);
      const high = highOf(t).toVar();
      const raw = fieldN(dx, wa.z, t).toVar();
      const i = floor(raw).toVar();
      const f = raw.sub(i).toVar();
      const level = levelOf(wa.y, i, high).toVar();
      const e = float(1).sub(f).div(ww.w).toVar();
      const falls = sstN(0.98, 0.62, e).toVar();
      const lamp = stepOf(i, dx, 1).toVar();
      // rings from where the fall above lands, and the beat's own ring
      const land0 = f.div(ww.z).toVar();
      const ripple = sin(land0.mul(2.1).sub(flowing.t.mul(3.1))).mul(exp(land0.mul(-0.13))).mul(0.22).mul(flowing.foam).mul(of2(1, 0.35, t)).toVar();
      const ringK = exp(land0.sub(lamp.y).mul(0.33).pow2().negate()).mul(lamp.z).toVar();
      // (over a still pool the ring runs on as a train of ripples, each fainter)
      const trail = lamp.y.sub(land0).toVar();
      const rings = WIDE ? pow(cos(trail.mul(1.35)).mul(0.5).add(0.5), 3).mul(sstN(-1.6, 0.6, trail)).mul(exp(max(trail, 0).mul(-0.13))).mul(lamp.z).mul(t).toVar() : float(0);
      // the falling sheet: strands that stretch as they gather speed and tear into white
      const down = max(level.negate(), 0).toVar();
      const run = pow(down.add(0.2), 0.62).toVar();
      const thread = S.vec4(0.5, 0, 0.5, 0.5).toVar();
      const thick = float(0).toVar();
      const ends = float(1).toVar();
      const more = float(0).toVar();
      S.If(falls.greaterThan(0.002), () => {
        const sheet = stepOf(i, dx, 0).toVar();
        thread.assign(along(ww, dx, wa.z, (u) => {
          const one = kit.fbm(vec2(u.mul(1.15).add(i.mul(5)), run.mul(0.5).sub(flowing.t.mul(1.7))), 3, 0.1).toVar();
          return S.vec4(one.x, one.y, kit.fbm(vec2(u.mul(4.3), run.mul(1.1).sub(flowing.t.mul(3.3))), 2, 0.1).x, sh.nd2(vec2(u.mul(0.13).add(off), i.mul(7.3))).x);
        }));
        // a thicker sheet on its way down, its head sharp and its tail long; and where the water ends, every strand a little higher or lower
        const at1 = down.div(high).toVar();
        const past = sheet.z.sub(at1).toVar();
        thick.assign(sstN(-0.06, 0.04, past).mul(exp(max(past, 0).mul(-2.6))).mul(sheet.w));
        ends.assign(sstN(0, 0.16, sheet.y.add(thread.w.add(thread.x).sub(1).mul(0.3).mul(sstN(1.3, 1, sheet.y))).sub(at1).sub(0.02)));
        more.assign(sheet.x.add(thick.mul(0.35)));
      });
      const strand = S.saturate(thread.x.mul(0.9).add(thread.z.mul(0.6)).add(thread.w.mul(0.95)).sub(of2(0.82, 1.02, t)).add(down.mul(0.03)).add(more)).toVar();
      // (over the low rims it runs as a film: broad veils, no strands)
      if (WIDE) strand.assign(mix(strand, S.saturate(sstN(0.3, 0.75, thread.w.mul(0.7).add(thread.x.mul(0.3))).mul(0.5).add(more)), t.mul(0.85)));
      const deep = sstN(0, 7, land0).mul(sstN(1.5, 3.4, e)).toVar();
      const glow = poolLight(i, lamp.x, t).toVar();
      // broken water is white: it takes less of the light's colour than anything else here
      const pale = (c) => mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))), 0.42);
      const lit = pale(sh.env.sunC.mul(sh.env.sunI)).toVar();
      const dusk = WIDE ? gloom().toVar() : float(0);
      const slope = vec2(0).toVar();
      const pool = vec3(0).toVar();
      const foam = float(0).toVar();
      S.If(falls.lessThan(0.998), () => {
        const w1 = kit.fbm(wa.xz.mul(vec2(0.34, 0.2)).add(vec2(U.t.mul(0.09), U.t.mul(-0.17))), 3, 0.2).yz.mul(near).toVar();
        slope.assign(vec2(w1.x.mul(of2(0.1, 0.03, t)), w1.y.mul(of2(0.1, 0.03, t)).add(ripple.mul(0.3).add(ringK.mul(0.2)).add(WIDE ? rings.mul(0.5) : float(0)).mul(near))));
        // (a breath of wind here and there roughens the still ones)
        if (WIDE) S.If(near.greaterThan(0.01), () => { slope.addAssign(w1.mul(sstN(0.52, 0.74, kit.fbm(wa.xz.mul(vec2(0.028, 0.05)).add(vec2(U.t.mul(0.05), 40)), 2).x)).mul(0.12).mul(t)); });
        // the bed under the water: heaped stones, seen dimmer and bluer the deeper they lie
        const under = wa.xz.add(vd.xz.div(max(vd.y.negate(), 0.12)).mul(1.1)).add(slope.mul(3)).toVar();
        const stones = () => {
          const bedN = kit.heap(under.mul(0.17), 2).toVar();
          return bedN.x.mul(bedN.x).mul(max(bedN.y.mul(-0.5).add(bedN.z.mul(-0.5)).add(0.8), 0.15));
        };
        const lines = () => pow(max(float(1).sub(abs(kit.fbm(under.mul(0.9).add(vec2(U.t.mul(0.2), 0)), 2).x.sub(0.5)).mul(7)), 0), 3).mul(near);
        // (the still pools are wide: what lies on the bed is worked out only as far as it is seen)
        const bedC = WIDE ? float(0.34).toVar() : stones().toVar();
        const caustic = WIDE ? float(0).toVar() : lines().toVar();
        if (WIDE) {
          S.If(near.greaterThan(0.01), () => {
            bedC.assign(mix(float(0.34), stones(), sstN(0, 0.2, near)));
            S.If(land0.lessThan(9).or(t.lessThan(0.99)), () => { caustic.assign(lines()); });
          });
        }
        // the light stands where the fall beats air into the pool, and is gone toward the rim
        const churn = exp(land0.mul(-0.085)).toVar();
        pool.assign(glow.mul(churn.mul(1.15).add(of2(0.1, 0.95, t))).mul(bedC.mul(0.3).add(0.7)).add(glow.mul(caustic).mul(churn.mul(0.3).add(0.05))).add(glow.mul(ringK).mul(0.5)));
        if (WIDE) {
          // a still pool is clear: near the walls and behind the rim its pale bed shows, farther out the light is lost on the way down and back
          const own = kit.lib.h11(i.mul(1.31).add(5)).mul(2.3).toVar();
          const rimward = float(1).sub(f).div(ww.z).toVar();
          const low = sstN(0, 15, land0).mul(sstN(0.6, 15, rimward)).mul(kit.fbm(wa.xz.mul(0.045).add(i.mul(3.1)), 2).x.mul(1.1).add(0.45)).mul(7).add(0.25).toVar();
          const path = low.div(max(vd.y.negate(), 0.16)).add(low).toVar();
          const own3 = toneOf(own).toVar();
          const lets = S.clamp(own3.div(max(max(own3.x, own3.y), own3.z).add(1e-4)).mul(0.5).add(0.44), 0, 0.97);
          const day = lit.mul(0.3).add(pale(sh.env.zenC).mul(0.35)).add(pale(sh.env.horC).mul(0.2)).toVar();
          const bed = vec3(0.3, 0.27, 0.235).mul(mix(float(0.6), bedC.mul(0.75).add(0.3), exp(low.mul(-0.55)))).mul(day.add(toneOf(own.add(0.24)).mul(max(lamp.x.mul(0.8).add(0.5), 0.06)).mul(0.9))).add(day.add(own3.mul(0.4)).mul(caustic).mul(exp(low.mul(-0.9))).mul(0.32)).toVar();
          // (and it is lit from under: the light comes up in slow drifting clouds, two of the track's colours in one pool)
          const cloud = kit.fbm(wa.xz.add(vd.xz.mul(path.min(9))).mul(0.037).add(vec2(U.t.mul(0.025), i.mul(5.3))), 2, 0.12).x.toVar();
          const lights = mix(own3, toneOf(own.add(0.36)), sstN(0.42, 0.66, kit.fbm(wa.xz.mul(0.021).add(i.mul(2.7)), 1).x)).mul(max(lamp.x.mul(0.8).add(0.5), 0.06)).toVar();
          // (under a dark sky the whole pool holds some)
          const shine = pow(sstN(0.3, 0.78, cloud), 2).mul(bedC.mul(0.7).add(0.42)).add(sstN(0.22, 0.7, cloud).mul(0.55).add(0.26).mul(bedC.mul(0.3).add(0.62)).mul(dusk));
          const still = bed.mul(pow(lets, path.mul(0.36))).add(lights.mul(shine).mul(0.8)).add(mix(own3, vec3(1), 0.25).mul(rings).mul(1.9));
          pool.assign(mix(pool, still, t));
        }
        pool.addAssign(vec3(0.42, 0.45, 0.45).mul(sh.env.zenC.add(sh.env.horC)).mul(bedC.mul(0.07).add(0.012 + 0.03 * P.milk)));
        const froth = () => {
          const lace = kit.fbm(wa.xz.mul(0.85).add(vec2(U.t.mul(-0.16), U.t.mul(0.1))), 2).x;
          foam.assign(S.saturate(sstN(0.66, 0.26, lace.add(land0.mul(0.05)).sub(0.16))).mul(sstN(16, 1, land0)).mul(float(1).sub(falls)).mul(flowing.foam).mul(of2(1, 0.3, t)));
        };
        if (WIDE) S.If(land0.lessThan(16), froth);
        else froth();
      });
      const flat = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar();
      const n = normalize(mix(flat, normalize(wN).add(vec3(thread.y.mul(0.3), 0, thread.y.mul(0.3))), falls)).toVar();
      const L = sh.env.sunDir;
      const back = pow(max(dot(vd, L), 0), 4).mul(1.1).add(max(dot(n, L), 0).mul(0.5)).add(0.1);
      // thin at the lip, where the sun comes through it; grey in the shade of the face; white again where it lands
      const lipK = exp(down.mul(-0.42)).mul(falls).toVar();
      const footK = exp(level.add(high).mul(-0.34)).toVar();
      const white = vec3(0.85).mul(lit.mul(back).mul(lipK.mul(1.5).add(0.26).add(footK.mul(0.45))).add(pale(sh.env.horC).mul(0.24)).add(pale(sh.env.zenC).mul(0.3)))
        .add(glow.mul(footK).mul(0.85)).mul(WIDE ? mix(thread.x.mul(0.8).add(thread.z.mul(0.9)).sub(0.02), thread.w.mul(0.7).add(thread.x.mul(0.35)).add(0.05), t.mul(0.85)) : thread.x.mul(0.8).add(thread.z.mul(0.9)).sub(0.02)).mul(thick.mul(0.9).add(1)).toVar();
      const body = mix(pool, white, max(falls, foam)).toVar();
      // a pool is a mirror first: the sky in it, and the fall behind it upside down in long wavering strips as high as it stands
      const rr = S.reflect(vd, n).toVar();
      const seen = sh.skyBase(normalize(vec3(rr.x, abs(rr.y).add(0.02), rr.z))).toVar();
      S.If(falls.lessThan(0.998), () => {
        const reach = max(length(rr.xz), 1e-3).toVar();
        const up = abs(rr.y).div(reach).mul(land0).toVar();
        const toFall = sstN(-0.1, 0.35, dot(rr.xz.div(reach), ww.xy.div(ww.z)).negate());
        const strip = sh.nd2(vec2(dx.add(slope.x.mul(16)).mul(0.55), up.mul(0.1).add(i.mul(9)))).x.mul(0.65).add(sh.nd2(vec2(dx.add(slope.x.mul(16)).mul(1.9), up.mul(0.2))).x.mul(0.35));
        const shown = sstN(high.mul(1.1), high.mul(0.8), up).mul(toFall).mul(WIDE ? mix(flowing.foam.mul(0.75).add(0.25), float(1), t) : flowing.foam.mul(0.75).add(0.25)).toVar();
        const fallC = lit.mul(sstN(high.mul(0.5), high, up).mul(0.5).add(0.22)).add(pale(sh.env.horC).mul(0.35)).mul(sstN(0.3, 0.66, strip).mul(1.1).add(0.1));
        // (a terrace's wall is mostly its pale stone)
        const wallC = WIDE ? mix(fallC, vec3(0.62, 0.55, 0.47).mul(strip.mul(0.9).add(0.3)).mul(lit.mul(0.3).add(pale(sh.env.zenC).mul(0.3)).add(pale(sh.env.horC).mul(0.2))).add(glow.mul(exp(up.mul(-0.8))).mul(0.25)), t) : fallC;
        seen.assign(mix(seen, wallC, shown));
      });
      // the terraces stand in their own pools: one row of steps behind the other, each fainter, as far as the mirrored look still meets them
      if (WIDE) {
        S.If(t.greaterThan(0.01).and(falls.lessThan(0.9)).and(dist.lessThan(260)), () => {
          // (the clouds as ../layers/sky.js draws them)
          S.If(sh.env.cloud.greaterThan(0), () => {
            const y = abs(rr.y).add(0.02).toVar();
            const cp = rr.xz.div(y.add(0.06)).mul(0.7).add(vec2(0, kit.u.time.mul(-0.012))).toVar();
            const c0 = vec3(cp.x, cp.y, kit.u.time.mul(0.01)).toVar();
            const c1 = c0.mul(2.02).add(vec3(17.3, 9.1, 4.7)).toVar();
            const cn = kit.lib.vn(c0).mul(0.5).add(kit.lib.vn(c1).mul(0.25)).add(0.09375).div(0.9375);
            const cloudy = sstN(float(0.62).sub(sh.env.cloud.mul(0.3)), float(0.95), cn).mul(sh.env.cloud).mul(sstN(0, 0.12, y));
            const cc = sh.env.horC.mul(0.55).add(sh.env.sunC.mul(sh.env.sunI).mul(pow(max(dot(rr, sh.env.sunDir), 0), 3)).mul(0.5)).add(vec3(0.55, 0.62, 0.8).mul(sh.env.lit).mul(0.9));
            seen.assign(mix(seen, cc, cloudy.mul(0.85)));
          });
          const reach = max(length(rr.xz), 1e-3).toVar();
          const way2 = rr.xz.div(reach).toVar();
          const climb = abs(rr.y).div(reach).toVar();
          const haze = pale(sh.env.horC).mul(0.8).toVar();
          const lands = lit.mul(0.3).add(pale(sh.env.zenC).mul(0.3)).add(pale(sh.env.horC).mul(0.2)).toVar();
          for (const far of [140, 66, 26]) S.If(climb.mul(far).lessThan(high.mul(5)), () => {
            const q = wa.xz.add(way2.mul(far)).toVar();
            const m = fieldN(q.x.sub(kit.line(q.y)), q.y, t).toVar();
            const over = i.sub(m).add(0.45).mul(high).sub(climb.mul(far)).toVar();
            S.If(over.greaterThan(-0.25), () => {
              const c = vec3(0.62, 0.55, 0.47).mul(sh.nd2(vec2(q.x.add(q.y).mul(0.21), over.mul(0.12).add(far))).x.mul(0.9).add(0.35)).mul(lands).add(toneOf(kit.lib.h11(floor(m).mul(1.31).add(6)).mul(2.3)).mul(0.1));
              seen.assign(mix(seen, mix(c, haze, far / 230), sstN(-0.25, 0.7, over).mul(t).mul(0.92)));
            });
          });
        });
      }
      const grazing = float(1).sub(max(dot(n, vd.negate()), 0)).toVar();
      const glass = mix(pow(grazing, 2.4).mul(0.62).add(0.33), pow(grazing, 1.15).mul(0.84).add(0.14).mul(dusk.mul(-0.5).add(1)), t).mul(float(1).sub(max(falls, foam))).toVar();
      body.assign(mix(body, seen, glass));
      if (WIDE) {
        // where it spills the skin bends over the rim and holds the sun in a thin line
        S.If(abs(e.sub(1)).lessThan(0.2).and(dist.lessThan(120)), () => {
          const spill = exp(e.sub(1).mul(13).pow2().negate()).mul(sstN(120, 30, dist)).mul(sstN(0.15, 0.85, kit.fbm(vec2(wa.x.sub(wa.z).mul(0.11), flowing.t.mul(0.3)), 2).x)).mul(t);
          body.addAssign(lit.mul(pow(max(dot(vd, L), 0), 3).mul(1.4).add(0.4)).add(glow.mul(0.6)).mul(spill).mul(0.62));
        });
        // far off the rows of rims go into the air
        S.If(dist.greaterThan(70), () => { body.assign(mix(body, pale(sh.env.horC).mul(0.75), sstN(70, 300, dist).mul(0.8).mul(t))); });
      }
      const col = kit.light({
        p: wa, n, vd, alb: body.mul(0), rough: mix(float(0.1), float(0.55), falls), f0: float(0.03), gloss: mix(float(1), float(0.35), falls), emit: body, mirror: seen,
      }).mul(flowing.day).add(pool.mul(float(1).sub(flowing.day)).mul(float(1).sub(falls)));
      const fres = pow(float(1).sub(max(dot(n, vd.negate()), 0)), 4);
      const alpha = mix(max(deep.mul(of2(0.5, 0, t)).add(of2(0.47, 1, t)), fres), S.saturate(sstN(0.1, 0.6, strand)).mul(mix(float(1), ends, sstN(0.3, 0.9, down))).mul(of2(1, 0.62, t)), falls);
      return kit.finish(col, wa, V, dist, wMist, max(alpha, foam.mul(0.8)));
    })();
    const water = kit.mesh(kit.grid(xs, Float32Array.from(zs).reverse()), wm, null, 4);

    // spray where the falls land, standing in the light
    const sprayAt = Fn(([i]) => {
      const h = kit.lib.h11(i.mul(1.13));
      const h2 = kit.lib.h11(i.mul(2.57).add(3));
      const h3 = kit.lib.h11(i.mul(4.39).add(8));
      const span = 200;
      const zz = floor(U.cam.z.add(24).sub(h.mul(span)).div(span)).mul(span).add(h.mul(span)).toVar();
      const dd = h2.sub(0.5).mul(150).toVar();
      // walk down the slope to the foot of the fall this place belongs to
      const t = terr(zz).toVar();
      const step = floor(fieldN(dd, zz, t)).toVar();
      const q = vec2(dd, zz).toVar();
      for (let k = 0; k < 3; k++) {
        const w = slopeN(q.x, q.y, t).toVar();
        q.subAssign(w.xy.mul(S.clamp(fieldN(q.x, q.y, t).sub(step).sub(w.z.mul(1.2)).div(w.z.mul(w.z)), -46, 46)));
      }
      const up = fract(h3.add(flowing.t.mul(h.mul(0.05).add(0.05))));
      return vec3(kit.line(q.y).add(q.x), flown.sub(step).mul(highOf(t)).add(up.mul(up).mul(6)).add(1.4).add(h3.mul(h2.mul(6).add(3)).mul(flowing.hang)), q.y);
    });
    /** None stands where there are no steps, and little over the terraces. */
    const sprayOn = (i) => { const zz = sprayAt(i).z; return sstN(0.5, 0.95, shareOf('steps', zz).add(terr(zz).mul(0.75))); };
    const spray = kit.cards('stairSpray', 240, (i) => sprayAt(i), (i) => kit.lib.h11(i.mul(6.1)).mul(3.6).add(3.2).mul(flowing.hang.mul(-0.25).add(1)).mul(ROUND || APART ? sprayOn(i) : 1), (i, qv, dist, p) => {
      const up = fract(kit.lib.h11(i.mul(4.39).add(8)).add(flowing.t.mul(kit.lib.h11(i.mul(1.13)).mul(0.05).add(0.05))));
      const n = float(0).toVar();
      S.If(flowing.hang.lessThan(0.99), () => { n.assign(kit.fbm(qv.mul(1.7).add(i.mul(3.7)).add(vec2(0, U.t.mul(-0.16))), 3).x); });
      const vd = normalize(p.sub(cameraPosition));
      const back = pow(max(dot(vd, sh.env.sunDir), 0), 4).mul(0.9).add(0.25);
      const c = sh.env.sunC.mul(sh.env.sunI).mul(back).mul(0.8).add(sh.env.horC.mul(0.3)).add(sh.env.zenC.mul(0.2)).toVar();
      const puff = S.vec4(mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))), 0.35), kit.disc(qv).mul(sstN(0.28, 0.8, n)).mul(sin(up.mul(Math.PI))).mul(0.34).mul(sstN(7, 24, dist)).mul(sstN(210, 120, dist))).toVar();
      // water that stands in the air is drops: a handful in every puff, each a small lens with the light at its foot
      S.If(flowing.hang.greaterThan(0.01), () => {
        const g = qv.mul(2.5).toVar();
        const id = floor(g).toVar();
        const r1 = kit.lib.h11(id.x.mul(3.1).add(id.y.mul(7.7)).add(i.mul(1.9)));
        const r2 = kit.lib.h11(id.x.mul(5.3).add(id.y.mul(2.9)).add(i.mul(4.3)));
        const o = fract(g).sub(vec2(r1, r2).mul(0.6).add(0.2)).div(r1.mul(r2).mul(0.12).add(0.05)).toVar();
        const l = length(o).toVar();
        const lens = sstN(1, 0.8, l).mul(sstN(1.5, 1.1, length(qv)));
        const tone = mix(kit.u.colA, kit.u.colAccent, r2);
        const lit = tone.mul(sstN(0.6, -1, o.y).mul(1.5).add(0.25)).add(c.mul(sstN(0.35, 0.1, length(o.sub(vec2(-0.3, 0.4)))).mul(1.6).add(0.15)));
        puff.assign(mix(puff, S.vec4(lit, lens.mul(sstN(3, 8, dist)).mul(sstN(110, 60, dist))), flowing.hang));
      });
      return puff;
    }, { additive: false, order: 9 });
    water.userData.plays = { stairs, state: () => [stairs.mode, stairs.figure, +stairs.on.toFixed(2), +stairs.late.toFixed(2), +stairs.hang.toFixed(2), +stairs.foam.toFixed(2)] }; // (for the checks and the looks: what is played now)

    const birds = kit.birds({ flocks: 2, wing: 0.6, wide: 30, up: (k) => k.mul(9).add(27), ahead: (k) => k.mul(52).add(64), seed: 4.1 });
    const bodies = createBodies(kit, P, { has, shareOf, playedAt, flowing, toneOf, gloom });
    /** What is drawn of a form as far as it stands anywhere near. (An empty range still has its program made.) */
    const show = (mesh, yes) => mesh.geometry.setDrawRange(0, yes ? Infinity : 0);
    return {
      objects: [rock, water, spray, birds, ...bodies.objects.map((o) => o.mesh)],
      stone: put,
      stairs,
      dispose: () => played.dispose(),
      update(frame, s, pulse, song) {
        stairs.step(song, s.z / LONG, U.bass.value, pulse.kicks[0]);
        const { table } = stairs;
        for (let i = 0; i < table.length; i++) half16[i] = T.DataUtils.toHalfFloat(table[i]);
        played.needsUpdate = true;
        flowing.t.value = U.t.value + stairs.late;
        flowing.hang.value = stairs.hang;
        flowing.foam.value = stairs.foam;
        flowing.day.value = stairs.day;
        front.value = frontAt(P, s);
        // how much of a form there is anywhere from the camera to the end of the sight
        const most = (name) => Math.max(shareAt(P, name, s.z + 20, s), shareAt(P, name, s.z - 330, s));
        const landed = most('steps') + most('terraces') > 0.001;
        show(rock, landed || most('well') > 0.001);
        show(water, landed);
        show(spray, landed);
        show(birds, shareAt(P, 'well', s.z - 120, s) < 0.5);
        for (const o of bodies.objects) show(o.mesh, most(o.name) > 0.001);
        bodies.update(s, (z1) => shareAt(P, 'broken', z1, s));
      },
    };
  },
};
export { DROP, LONG };
export default land;
