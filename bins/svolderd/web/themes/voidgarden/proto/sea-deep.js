/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The deep sea (./kind-sea2.js): a whale lies on the silt, its skull beside the way, then its ribs, which the flight goes through, then the bones of
// its tail. Past it go long chains of light and clear bodies with running colours; on the silt stand groups of feathers, fans, tubes of glass and vases
// of lattice whose light runs on along them and with the kick, and chimneys with fire in their cracks.

import { CAGE, FLOOR, WHALE, sq } from './sea-forms.js';
import { unitOf } from './kit.js';
import { fanOf } from './sea-canyon.js';

const TAU = Math.PI * 2;

export function deepOf(kit, sea) {
  const { S, U, u, sst } = kit;
  const {
    float, vec2, vec3, vec4, max, min, abs, mix, dot, length, pow, exp, sin, cos, sqrt, floor, fract, cross, varying, positionGeometry, cameraPosition, instanceIndex, select,
  } = S;
  const normalize = unitOf(S);
  const { world, height, meander, share, N, grow } = sea;
  const off = U.seed;
  const dark = share('deep');
  const g = positionGeometry;
  const thinAir = (p0, tag) => varying(kit.lampGlow(p0), `${tag}Glow`);
  const other = mix(u.colA.zxy, u.colAccent, 0.35);

  // ---------------------------------------------------------------- the ribs: they sink into their place from above, beside the way and over it
  const { ribs, step, every } = CAGE;
  const cageOf = (n) => floor(U.cam.z.div(every)).add(1).sub(n);
  /** The cage's size at the rib `k` (0 to 1 along it): broadest a little before its middle. */
  const swell = (k) => sin(pow(k.mul(0.92).add(0.06), 0.85).mul(Math.PI)).mul(0.32).add(0.7);
  // bone keeps its own colour, so half of the light's is taken out
  const pale = (c) => mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), 0.55);
  const boneLook = (p, n0, glow, hollow = float(0)) => {
    const V = normalize(p.sub(cameraPosition)).toVar();
    const r = kit.rough3(p, n0, float(0.12), float(0.5));
    const pores = kit.rough3(p.add(3), r.n, float(0.5), float(0.35));
    const moss = sst(0.5, 0.68, r.h.add(pores.h.mul(0.25)).sub(0.1)).toVar();
    const bone = mix(vec3(0.62, 0.56, 0.46), vec3(0.34, 0.3, 0.27), sst(0.35, 0.7, pores.c)).mul(r.h.mul(0.7).add(0.55));
    const alb = mix(bone, u.colB.mul(0.4), moss.mul(0.42)).mul(hollow.mul(-0.93).add(1)).toVar();
    // small lives that sit on it, lit
    const spots = pow(max(float(1).sub(kit.rel(vec2(p.x.add(p.z), p.y).mul(0.21)).w.mul(2.3)), 0), 3).mul(moss);
    const col = kit.light({
      p, n: pores.n, V, alb, rough: float(0.75), ao: r.h.mul(0.6).add(0.5).mul(hollow.mul(-0.8).add(1)), emit: alb.mul(pale(N.gleam(pores.n))).mul(1.35).add(mix(u.colAccent, other, r.c).mul(spots).mul(hollow.oneMinus()).mul(kit.heard(floor(r.c.mul(8)).add(3), length(p.sub(cameraPosition)).div(70)).mul(2.6).add(0.5))), gloss: float(0.3),
    });
    return kit.seal(kit.thin(col, p, glow), null, p);
  };
  const ribbed = (() => {
    const i = float(instanceIndex);
    const cage = floor(i.div(ribs * 2));
    const j = i.sub(cage.mul(ribs * 2));
    const s = select(S.mod(j, 2).lessThan(0.5), float(-1), float(1));
    const k = floor(j.div(2)).div(ribs - 1);
    const c = cageOf(cage);
    const own = kit.rnd(c.mul(31).add(j), 200);
    const z = c.mul(every).sub(k.mul((ribs - 1) * step)).toVar();
    const size = swell(k).toVar();
    // one here and there is broken off
    const whole = select(own.lessThan(0.12), float(0.5), float(1));
    const come = grow(['deep'], own, z).toVar();
    const line = S.Fn(([t0]) => {
      const t = t0.mul(whole).toVar();
      const a = t.mul(2.5).add(0.12).toVar();
      return vec3(s.mul(sin(a.min(2.3)).mul(CAGE.wide).mul(size).add(0.6)), float(FLOOR + 1).add(CAGE.high * 0.62).add(cos(a).mul(CAGE.high).mul(0.86).mul(size)).add(3.4).add(float(1).sub(come).mul(64)), z.sub(t.mul(t).mul(5)).add(own.sub(0.5).mul(1.6)));
    });
    const at0 = line(g.y).toVar();
    const dir = normalize(line(g.y.add(0.02)).sub(at0)).toVar();
    const e1 = normalize(cross(dir, vec3(0, 0, 1)));
    const e2 = cross(dir, e1);
    // (thick at the spine, thinner to its end, and rounded off at both)
    const r = float(1.05).mul(float(1).sub(g.y.mul(0.5))).mul(sqrt(max(float(1).sub(pow(abs(g.y.mul(2).sub(1)), 14)), 0))).mul(size);
    const n1 = e1.mul(cos(g.x).mul(0.7)).add(e2.mul(sin(g.x))).toVar();
    const p0 = world(at0.add(n1.mul(r))).toVar();
    const at = varying(p0, 'ribAt');
    const nn = varying(kit.bend(normalize(n1), z), 'ribN');
    const glow = thinAir(p0, 'rib');
    return kit.body('sea2-ribs', kit.grid(kit.span(9, 0, TAU), [0, 0.006, 0.02, 0.05, ...kit.span(22, 0.09, 0.93), 0.965, 0.985, 0.996, 1]), { place: p0, count: 2 * ribs * 2, colour: () => boneLook(at, normalize(nn).toVar(), glow) });
  })();
  const spine = (() => {
    const EACH = 17;
    const i = float(instanceIndex);
    const cage = floor(i.div(EACH));
    const j = i.sub(cage.mul(EACH));
    const c = cageOf(cage);
    const k = j.sub(1).div(EACH - 4);
    const z = c.mul(every).sub(k.mul((ribs - 1) * step)).toVar();
    const size = swell(S.clamp(k, 0, 1)).toVar();
    const come = grow(['deep'], kit.rnd(c.mul(7).add(j), 201), z).toVar();
    const y = float(FLOOR + 1).add(CAGE.high * 0.62).add(size.mul(CAGE.high * 0.86)).add(3.9).add(float(1).sub(come).mul(64));
    // a drum with a spur above and one to each side
    const a = g.x;
    const t = g.y;
    const spur = pow(max(cos(a), 0), 14).mul(3.2).add(pow(abs(sin(a)), 24).mul(1.9));
    const body = sin(t.mul(Math.PI)).mul(0.25).add(0.85);
    const r = float(1.15).mul(size).mul(body.add(spur.mul(exp(sq(t.sub(0.5).mul(4.2)).negate()))));
    const n1 = vec3(sin(a), cos(a), t.sub(0.5).mul(1.2));
    const p0 = world(vec3(sin(a).mul(r), y.add(cos(a).mul(r)), z.sub(t.sub(0.5).mul(step * 0.82)))).toVar();
    const at = varying(p0, 'spineAt');
    const nn = varying(normalize(n1), 'spineN');
    const glow = thinAir(p0, 'spine');
    return kit.body('sea2-spine', kit.grid(kit.span(28, 0, TAU), [0, 0.05, 0.25, 0.4, 0.5, 0.6, 0.75, 0.95, 1]), { place: p0, count: 2 * EACH, colour: () => boneLook(at, normalize(nn).toVar(), glow) });
  })();

  // ---------------------------------------------------------------- the rest of the whale: its skull with the two bows of its jaw, its tail's bones, half sunk
  const lies = (n) => {
    const c = cageOf(n);
    const side = select(kit.rnd(c.mul(5).add(2), 203).lessThan(0.5), float(-1), float(1));
    const z0 = c.mul(every).toVar();
    // (the ground where the skull lies)
    const lies0 = height(side.mul(WHALE.beside + 1), z0.add(WHALE.before + WHALE.skull / 2)).toVar();
    return { c, side, z0, ground: lies0, come: grow(['deep'], kit.rnd(c, 204), z0) };
  };
  /** The skull's own numbers at `t` from the snout (0) to the neck (1): half its breadth and height, and how high its middle runs. */
  const skullAt = (t) => ({
    wide: mix(float(0.035), float(0.12), pow(t.div(0.62).min(1), 0.8)).add(sst(0.6, 0.7, t).mul(0.13)).sub(sst(0.8, 0.9, t).mul(0.1)),
    high: mix(float(0.022), float(0.062), sst(0, 0.6, t)).add(sst(0.6, 0.86, t).mul(0.095)).mul(sst(1.04, 0.95, t).mul(0.35).add(0.65)),
    up: sst(0.4, 0.86, t).mul(0.075).add(sq(max(float(0.45).sub(t), 0)).mul(-0.3)),
  });
  const skull = (() => {
    const o = lies(float(instanceIndex));
    const L = WHALE.skull;
    const a = g.x;
    const t = g.y;
    // its hollows: the eyes' sockets with the opening behind each, the blow holes, the seam between the snout's two long bones
    const hollows = (cx, cy, t1) => vec3(
      exp(sq(t1.sub(0.765).mul(17)).add(sq(sq(cy.sub(0.22).mul(2.1)))).negate()).mul(sst(0.45, 0.75, abs(cx))),
      exp(sq(t1.sub(0.56).mul(13)).add(sq(abs(cx).sub(0.2).mul(8))).negate()).mul(sst(0, 0.4, cy)),
      exp(sq(cx.mul(7)).negate()).mul(sst(0, 0.4, cy)).mul(sst(0.5, 0.42, t1)),
    );
    const surface = S.Fn(([a1, t1]) => {
      const q = skullAt(t1);
      // flat below, a ridge along its top, a hollow for each eye behind the broadest place, a blow hole before it
      const cx = cos(a1);
      const cy = sin(a1);
      const h = hollows(cx, cy, t1);
      const ridge = exp(sq(cx.mul(4)).negate()).mul(sst(0, 0.5, cy)).mul(sst(0.7, 0.94, t1)).mul(0.5);
      const brow = exp(sq(t1.sub(0.7).mul(22)).add(sq(cy.sub(0.62).mul(3))).negate()).mul(0.22);
      const r = float(1).sub(h.x.mul(0.62)).sub(h.y.mul(0.6)).sub(h.z.mul(0.42)).add(ridge).add(brow);
      const x = S.sign(cx).mul(pow(abs(cx), 0.8)).mul(q.wide).mul(r);
      const y = S.sign(cy).mul(pow(abs(cy), 0.8)).mul(select(cy.lessThan(0), float(0.45), float(1))).mul(q.high).mul(r).add(q.up);
      return vec3(x, y, t1.sub(0.5)).mul(L);
    });
    // it lies on its cheek, the neck to the ribs, the snout a little up and toward the way
    const turned = (p) => {
      const roll = float(0.3).mul(o.side);
      const p1 = vec3(p.x.mul(cos(roll)).sub(p.y.mul(sin(roll))), p.x.mul(sin(roll)).add(p.y.mul(cos(roll))), p.z);
      const nose = 0.1;
      const p2 = vec3(p1.x, p1.y.mul(Math.cos(nose)).sub(p1.z.mul(Math.sin(nose))), p1.z.mul(Math.cos(nose)).add(p1.y.mul(Math.sin(nose))));
      const yaw = o.side.mul(-0.42).add(Math.PI);
      return vec3(p2.x.mul(cos(yaw)).add(p2.z.mul(sin(yaw))), p2.y, p2.z.mul(cos(yaw)).sub(p2.x.mul(sin(yaw))));
    };
    const mid = vec3(o.side.mul(WHALE.beside + 3), o.ground.add(2.5).sub(float(1).sub(o.come).mul(16)), o.z0.add(WHALE.before + L / 2)).toVar();
    const s0 = surface(a, t).toVar();
    const ends = sqrt(max(float(1).sub(pow(abs(t.mul(2).sub(1)), 26)), 0));
    const p0 = world(mid.add(turned(vec3(s0.xy.mul(ends), s0.z)))).toVar();
    const at = varying(p0, 'skullAt');
    const nn = varying(turned(normalize(cross(surface(a.add(0.05), t).sub(surface(a.sub(0.05), t)), surface(a, min(t.add(0.012), 1)).sub(surface(a, max(t.sub(0.012), 0)))))), 'skullN');
    const glow = thinAir(p0, 'skull');
    const dent = varying(hollows(cos(a), sin(a), t), 'skullH');
    return kit.body('sea2-skull', kit.grid(kit.span(60, 0, TAU), [0, 0.004, 0.015, ...kit.span(22, 0.04, 0.54), ...kit.span(30, 0.56, 0.96), 0.985, 0.996, 1]), {
      place: p0, count: 2, colour: () => boneLook(at, normalize(nn).toVar(), glow, S.clamp(sst(0.25, 0.7, max(dent.x, dent.y)).add(dent.z.mul(0.7)), 0, 1)),
    });
  })();
  const jaws = (() => {
    // two bows from the skull's cheeks to a point before its snout
    const i = float(instanceIndex);
    const o = lies(floor(i.div(2)));
    const s = S.mod(i, 2).mul(2).sub(1);
    const L = WHALE.skull;
    const line = S.Fn(([t]) => {
      const bow = sin(t.mul(Math.PI * 0.93).add(0.12)).mul(L * 0.27);
      const x = s.mul(bow.add(0.7)).add(3.2);
      const z = float(0.5).sub(t).mul(L * 1.12);
      const yaw = o.side.mul(-0.42);
      const y = o.ground.add(0.7).add(sst(0.6, 1, t).mul(3.4)).add(sst(0.25, 0, t).mul(1.4)).add(s.mul(0.4)).sub(float(1).sub(o.come).mul(16));
      return vec3(o.side.mul(WHALE.beside).add(x.mul(o.side)).add(z.mul(sin(yaw))), y, o.z0.add(WHALE.before + L / 2 - 2.5).add(z.mul(cos(yaw))));
    });
    const c0 = line(g.y).toVar();
    const dir = normalize(line(g.y.add(0.02)).sub(line(g.y.sub(0.02)))).toVar();
    const e1 = normalize(cross(dir, vec3(0, 1, 0)));
    const e2 = cross(e1, dir);
    const r = mix(float(0.42), float(0.95), sst(0, 0.8, g.y)).mul(sqrt(max(float(1).sub(pow(abs(g.y.mul(2).sub(1)), 18)), 0)));
    const n1 = e1.mul(cos(g.x)).add(e2.mul(sin(g.x)).mul(1.35)).toVar();
    const p0 = world(c0.add(n1.mul(r))).toVar();
    const at = varying(p0, 'jawAt');
    const nn = varying(normalize(n1), 'jawN');
    const glow = thinAir(p0, 'jaw');
    return kit.body('sea2-jaws', kit.grid(kit.span(9, 0, TAU), [0, 0.01, 0.04, ...kit.span(20, 0.08, 0.92), 0.96, 0.99, 1]), { place: p0, count: 4, colour: () => boneLook(at, normalize(nn).toVar(), glow) });
  })();
  const tail = (() => {
    const EACH = WHALE.tail;
    const i = float(instanceIndex);
    const o = lies(floor(i.div(EACH)));
    const j = i.sub(floor(i.div(EACH)).mul(EACH));
    const k = j.div(EACH - 1);
    const own = kit.rnd(o.c.mul(17).add(j), 205);
    // a long curve on the silt, away from the way and back, each bone smaller than the one before
    const size = mix(float(1.5), float(0.42), pow(k, 0.8)).toVar();
    const z = o.z0.sub((ribs - 1) * step + 9).sub(j.mul(WHALE.apart).mul(float(1).sub(k.mul(0.32))));
    const x = o.side.mul(float(13.5).add(sin(k.mul(3.3)).mul(9)));
    const y = height(x, z).add(size.mul(0.55)).sub(float(1).sub(o.come).mul(9)).add(own.sub(0.5).mul(0.5));
    const a = g.x;
    const t = g.y;
    const roll = own.sub(0.5).mul(1.3).toVar();
    const spur = exp(sq(a.mul(6.5)).negate()).mul(2.1).mul(float(1).sub(k.mul(0.7))).add(exp(sq(abs(a).sub(1.75).mul(6)).negate()).mul(1.5).mul(float(1).sub(k)));
    const body = sq(abs(t.mul(2).sub(1))).mul(0.22).add(0.82);
    const caps = sqrt(max(float(1).sub(pow(abs(t.mul(2).sub(1)), 12)), 0));
    const r = float(1.15).mul(size).mul(body.add(spur.mul(exp(sq(t.sub(0.42).mul(5.4)).negate())))).mul(caps);
    const yaw = o.side.mul(cos(k.mul(3.3)).mul(0.36)).add(own.sub(0.5).mul(0.3));
    const l = vec3(sin(a.add(roll)).mul(r), cos(a.add(roll)).mul(r), t.sub(0.5).mul(size).mul(3.1).negate());
    const p0 = world(vec3(x, y, z).add(vec3(l.x.mul(cos(yaw)).add(l.z.mul(sin(yaw))), l.y, l.z.mul(cos(yaw)).sub(l.x.mul(sin(yaw)))))).toVar();
    const at = varying(p0, 'tailAt');
    const nn = varying(normalize(vec3(sin(a.add(roll)), cos(a.add(roll)), sst(0.8, 1, t).sub(sst(0.2, 0, t)).negate().mul(1.6))), 'tailN');
    const around = [...kit.span(5, -Math.PI, -2.3), ...kit.span(8, -2.1, -1.4), -1.1, -0.8, ...kit.span(12, -0.5, 0.5), 0.8, 1.1, ...kit.span(8, 1.4, 2.1), ...kit.span(5, 2.3, Math.PI)];
    const glow = thinAir(p0, 'tail');
    return kit.body('sea2-tail', kit.grid(around, [0, 0.02, 0.08, 0.16, 0.24, 0.32, 0.4, 0.48, 0.56, 0.66, 0.78, 0.9, 0.98, 1]), { place: p0, count: 2 * EACH, colour: () => boneLook(at, normalize(nn).toVar(), glow) });
  })();

  /** 0 where the skull lies, by the place `z` and the side of the way, else 1: nothing else stands there. */
  const free = (z, side) => {
    const from = z.sub(WHALE.before - 6).toVar();
    const c = floor(from.div(every)).toVar();
    const near = S.step(from.sub(c.mul(every)), WHALE.skull + 14);
    return near.mul(S.step(0, side.mul(select(kit.rnd(c.mul(5).add(2), 203).lessThan(0.5), float(-1), float(1))))).oneMinus();
  };

  // ---------------------------------------------------------------- what grows on the silt: groups of one kind each, their light running on along them
  const hueOf = (o) => select(o.lessThan(0.4), u.colAccent, select(o.lessThan(0.72), other, u.colA));
  /** One of the groups: `n` its number of `many` that stand in the view; of the kind `mine` of four; its place on the silt. */
  const KINDS = 4;
  const group = (n, stride, mine, tag) => {
    // every fourth cell is of the kind; which it is turns from one four to the next
    const four = floor(U.cam.z.div(stride)).add(1).sub(n).toVar();
    const own = (k) => kit.rnd(four.mul(KINDS).add(mine), tag + k);
    const slot = S.mod(float(mine).add(floor(kit.rnd(four, 239).mul(KINDS))), KINDS);
    const z = four.add(slot.add(own(0).mul(0.6)).div(KINDS)).mul(stride).toVar();
    const side = select(own(1).lessThan(0.5), float(-1), float(1));
    const x = side.mul(pow(own(2), 1.4).mul(25).add(6)).add(meander(z)).toVar();
    return { own, x, z, g: grow(['deep'], own(3), z).mul(free(z, side)).toVar(), id: four };
  };
  /** The pulse that runs along a thing (`s` 0 its foot to 1 its tips) at `z`: its own slow one, and the kicks' front. */
  const pulseAt = (s, o, z) => pow(sin(s.mul(5).sub(U.t.mul(1.5)).add(o.mul(40))).mul(0.5).add(0.5), 5).mul(0.8).add(kit.front(z.add(s.mul(9)), 62, 9, 1.1).mul(1.7)).add(kit.heard(floor(o.mul(8)).add(2), s.mul(0.6)).mul(0.7)).mul(N.lamps);
  const coarse = (v, k) => floor(v.mul(k).add(0.5)).div(k);

  // feathers: a stalk, and from it to both sides arms that curl up, set with polyps
  const pens = (() => {
    const ARMS = 17;
    const [pos, index] = [[], []];
    const strip = (n, make) => { const from = pos.length / 3; for (let i = 0; i <= n; i++) for (const s of [-1, 1]) pos.push(...make(i / n, s)); for (let i = 0; i < n; i++) index.push(from + i * 2, from + i * 2 + 1, from + i * 2 + 2, from + i * 2 + 1, from + i * 2 + 3, from + i * 2 + 2); };
    // (x: across the strip; y: along it; z: the arm's number, signed by its side, 0 the stalk)
    strip(12, (v, s) => [s, v, 0]);
    for (let k = 1; k <= ARMS; k++) for (const side of [-1, 1]) strip(5, (v, s) => [s, v, side * k]);
    const geo = new kit.T.BufferGeometry();
    geo.setAttribute('position', new kit.T.BufferAttribute(Float32Array.from(pos), 3));
    geo.setIndex(new kit.T.BufferAttribute(Uint32Array.from(index), 1));
    geo.boundingSphere = new kit.T.Sphere(new kit.T.Vector3(), 1e6);
    const EACH = 6;
    const GROUPS = 7;
    const i = float(instanceIndex);
    const n = floor(i.div(EACH));
    const j = i.sub(n.mul(EACH));
    const o = group(n, 30, 0, 210);
    const mine = kit.rnd(o.id.mul(EACH).add(j), 217);
    const mine2 = kit.rnd(o.id.mul(EACH).add(j), 218);
    const a0 = j.mul(2.4).add(o.own(4).mul(6));
    const x = o.x.add(cos(a0).mul(sqrt(j.add(0.4)).mul(1.9)));
    const z = o.z.add(sin(a0).mul(sqrt(j.add(0.4)).mul(1.9))).toVar();
    const H = mine.mul(4.6).add(3).mul(mix(float(0.62), float(1), sst(7, 13, abs(x)))).mul(o.g).toVar();
    const v = g.y;
    const k = abs(g.z).toVar();
    const isArm = S.step(0.5, k).toVar();
    const up = mix(v, float(0.24).add(k.div(ARMS).mul(0.72)), isArm).toVar();
    const sway = sin(U.t.mul(0.7).add(z.mul(0.15)).sub(up.mul(1.6))).mul(0.16).add(0.16);
    const face = mine2.mul(1.6).sub(0.8).toVar();
    const e1 = vec3(cos(face), 0, sin(face));
    const reach = sin(pow(max(k.sub(0.4), 0).div(ARMS), 0.7).mul(Math.PI)).mul(0.25).add(0.035).mul(H).mul(isArm);
    const curl = v.mul(v).mul(0.62).sub(v.mul(0.1));
    const at0 = vec3(x, height(x, z).sub(0.1).add(H.mul(up)), z).add(vec3(sway.mul(up.mul(up)).mul(H), 0, 0)).toVar();
    const armAt = e1.mul(S.sign(g.z).mul(v).mul(reach)).add(vec3(0, curl.mul(reach), 0)).add(vec3(e1.z.negate(), 0, e1.x).mul(v.mul(v).mul(reach).mul(0.3)));
    const w = mix(H.mul(0.013).add(0.035).mul(float(1.5).sub(v)), H.mul(0.017).add(0.02).mul(float(1.15).sub(v)), isArm);
    const lineUp = mix(U.camR, normalize(vec3(0, 1, 0).sub(e1.mul(S.sign(g.z).mul(0.6)))), isArm);
    const p0 = world(at0.add(armAt)).add(lineUp.mul(g.x.mul(w))).toVar();
    const at = varying(p0, 'penAt');
    const q = varying(vec4(g.x, mix(v, v.mul(0.5).add(up.mul(0.5)), isArm), o.own(5), z), 'penV');
    const r = varying(vec3(v, isArm, k), 'penW');
    const glow = thinAir(p0, 'pen');
    return kit.body('sea2-pens', geo, {
      place: p0, count: GROUPS * EACH,
      colour: () => {
        const p = at;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const o1 = coarse(q.z, 64).toVar();
        const c1 = hueOf(o1).toVar();
        const c2 = hueOf(fract(o1.add(0.43))).toVar();
        const polyp = sq(sq(abs(sin(r.x.mul(24))))).mul(r.y).toVar();
        const run = pulseAt(q.y, o1, q.w).toVar();
        const lit = mix(c1, c2, r.x.mul(r.y).mul(0.8)).mul(polyp.mul(0.6).add(0.4)).mul(run.add(0.16)).mul(float(1).sub(q.x.mul(q.x).mul(0.5)));
        const alb = mix(c1.mul(0.35), vec3(0.6, 0.55, 0.5), float(1).sub(r.y).mul(0.5)).add(0.03).toVar();
        const n = normalize(V.negate().add(U.camR.mul(q.x.mul(0.7))).add(vec3(0, 0.3, 0)));
        return kit.seal(kit.thin(kit.light({ p, n, V, alb, rough: float(0.5), emit: lit.mul(1.5).add(alb.mul(N.gleam(n)).mul(1.1)), gloss: float(0.3) }), p, glow), null, p);
      },
    });
  })();

  // fans: a net of branches that fork outward, light in the branches
  const fans = (() => {
    const EACH = 3;
    const i = float(instanceIndex);
    const n = floor(i.div(EACH));
    const j = i.sub(n.mul(EACH));
    const o = group(n, 30, 1, 219);
    const mine = kit.rnd(o.id.mul(EACH).add(j), 225);
    const x = o.x.add(j.sub(1).mul(2.6)).add(select(o.x.greaterThan(0), float(1), float(-1)).mul(1.5));
    const z = o.z.add(mine.sub(0.5).mul(5)).toVar();
    const R = mine.mul(2.6).add(2.6).mul(o.g).toVar();
    const a = g.x;
    const r = g.y;
    const face = o.own(4).mul(1.2).sub(0.6).add(j.mul(0.4)).toVar();
    const e1 = vec3(cos(face), 0, sin(face));
    const bend = sin(U.t.mul(0.6).add(z.mul(0.2)).sub(r.mul(1.5))).mul(r.mul(r)).mul(0.14).add(cos(a.mul(2)).mul(r.mul(r)).mul(0.16)).mul(R);
    const wide = cos(a.mul(3).add(mine.mul(9))).mul(0.1).add(1);
    const p0 = world(vec3(x, height(x, z).sub(0.2), z).add(e1.mul(sin(a).mul(r).mul(R).mul(wide))).add(vec3(0, cos(a).mul(r).mul(R).mul(wide).mul(1.15), 0)).add(vec3(e1.z.negate(), 0, e1.x).mul(bend))).toVar();
    const at = varying(p0, 'fanAt');
    const q = varying(vec4(a, r, o.own(5), R), 'fanV');
    const zz = varying(z, 'fanZ');
    const glow = thinAir(p0, 'fan');
    return kit.body('sea2-lamps-fans', kit.grid(kit.span(16, -1.2, 1.2), kit.span(8, 0.02, 1)), {
      place: p0, count: 7 * EACH,
      colour: () => {
        const p = at;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const dist = length(p.sub(cameraPosition)).toVar();
        const { branch, wob } = fanOf(kit, q, dist, { arms: [[1.9, 0.17], [3.8, 0.1], [7.6, 0.055]], soft: 0.3, net: [0.28, 0.4, 0.8], far: [60, 0.55] });
        const o1 = coarse(q.z, 64).toVar();
        const run = pulseAt(q.y, o1, zz).toVar();
        const c = hueOf(o1).toVar();
        const alb = c.mul(0.4).add(0.03).toVar();
        const n = normalize(V.negate().add(vec3(wob.y, wob.z.add(0.3), wob.y).mul(0.6)));
        const lit = mix(c, hueOf(fract(o1.add(0.43))), sst(0.5, 1, q.y)).mul(branch.mul(0.8).add(0.12)).mul(run.add(0.14));
        return kit.seal(kit.thin(kit.light({ p, n, V, alb, rough: float(0.7), emit: lit.mul(1.1).add(alb.mul(N.gleam(n))), gloss: float(0.1) }), p, glow), null, p);
      },
    });
  })();

  // tubes of glass in a bunch, a ring of light climbing in each
  const tubes = (() => {
    const EACH = 8;
    const i = float(instanceIndex);
    const n = floor(i.div(EACH));
    const j = i.sub(n.mul(EACH));
    const o = group(n, 30, 2, 232);
    const mine = kit.rnd(o.id.mul(EACH).add(j), 238);
    const a0 = j.mul(2.4).add(o.own(4).mul(6));
    const out = sqrt(j.add(0.3)).mul(0.62);
    const x = o.x.add(cos(a0).mul(out));
    const z = o.z.add(sin(a0).mul(out)).toVar();
    const H = float(6.6).sub(out.mul(2)).mul(mine.mul(0.6).add(0.55)).mul(mix(float(0.7), float(1), sst(7, 13, abs(o.x)))).mul(o.g).toVar();
    const t = min(g.y, 1);
    const inside = max(g.y.sub(1), 0);
    const R = mine.mul(0.16).add(0.3).mul(sst(0, 1, H)).mul(sst(0, 1, t).mul(0.5).add(0.62)).mul(exp(sq(t.sub(1).mul(9)).negate()).mul(0.32).add(1)).mul(float(1).sub(inside.mul(0.35)));
    const lean = vec3(cos(a0), 0, sin(a0)).mul(t.mul(t).mul(out).mul(0.9)).add(vec3(sin(U.t.mul(0.6).add(z.mul(0.2)).sub(t)).mul(t.mul(t)).mul(0.22), 0, 0));
    const n1 = vec3(cos(g.x), 0.12, sin(g.x));
    const p0 = world(vec3(x, height(x, z).sub(0.3).add(H.mul(t.sub(inside.mul(0.35)))), z).add(lean).add(vec3(cos(g.x).mul(R), 0, sin(g.x).mul(R)))).toVar();
    const at = varying(p0, 'glassAt');
    const nn = varying(n1, 'glassN');
    const q = varying(vec4(g.y, mine, o.own(5), z), 'glassV');
    const glow = thinAir(p0, 'glass');
    return kit.body('sea2-glass', kit.grid(kit.span(10, 0, TAU), [0, 0.12, 0.26, 0.4, 0.54, 0.68, 0.8, 0.9, 0.96, 1, 1.1, 1.6]), {
      place: p0, count: 7 * EACH,
      colour: () => {
        const p = at;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const n = normalize(nn).toVar();
        const o1 = coarse(q.z, 64).toVar();
        const c = hueOf(o1).toVar();
        const c2 = hueOf(fract(o1.add(0.43))).toVar();
        const rim = sq(float(1).sub(abs(dot(n, V)))).toVar();
        const within = sst(1.01, 1.12, q.x).toVar();
        const rings = pow(sin(q.x.mul(44)).mul(0.5).add(0.5), 3).mul(0.3).add(0.7);
        const climb = pow(sin(q.x.mul(6.3).sub(U.t.mul(1.7)).add(q.y.mul(9))).mul(0.5).add(0.5), 9).toVar();
        const lit = c.mul(rim.mul(0.55).add(0.07)).mul(rings).add(c2.mul(climb).mul(0.75)).add(mix(c, c2, 0.5).mul(sst(0.93, 1, q.x)).mul(0.7)).mul(pulseAt(q.x.min(1), q.y, q.w).mul(0.7).add(0.55)).mul(within.mul(-0.4).add(1));
        const alb = c.mul(0.14).add(0.02).toVar();
        return kit.seal(kit.thin(kit.light({ p, n, V, alb, rough: float(0.2), f0: vec3(0.05), emit: lit, gloss: float(0.9) }), p, glow), null, p);
      },
    });
  })();

  // glass sponges: a vase of lattice with a lamp in it
  const vases = (() => {
    const i = float(instanceIndex);
    const EACH = 2;
    const n = floor(i.div(EACH));
    const j = i.sub(n.mul(EACH));
    const o = group(n, 30, 3, 240);
    const mine = kit.rnd(o.id.mul(EACH).add(j), 246);
    const x = o.x.add(j.mul(4.4).mul(select(o.x.greaterThan(0), float(1), float(-1))));
    const z = o.z.add(j.mul(mine.sub(0.5).mul(6))).toVar();
    const H = mine.mul(2.6).add(3.6).mul(j.mul(-0.35).add(1)).mul(mix(float(0.75), float(1), sst(7, 13, abs(o.x)))).mul(o.g).toVar();
    const v = g.y;
    const R = S.Fn(([v1]) => sst(-0.1, 0.62, v1).mul(0.34).add(0.05).sub(exp(sq(v1.sub(0.86).mul(8)).negate()).mul(0.07)).add(sst(0.88, 1, v1).mul(0.12)).mul(H));
    const wob = sin(g.x.mul(3).add(mine.mul(20))).mul(0.06).add(sin(g.x.mul(5).add(v.mul(6))).mul(0.04)).add(1);
    const lean = v.mul(v).mul(H).mul(mine.sub(0.5)).mul(0.35);
    const p0 = world(vec3(x.add(cos(g.x).mul(R(v)).mul(wob)).add(lean), height(x, z).sub(0.2).add(H.mul(v)), z.add(sin(g.x).mul(R(v)).mul(wob)))).toVar();
    const at = varying(p0, 'vaseAt');
    const nn = varying(vec3(cos(g.x), R(v.add(0.03)).sub(R(v.sub(0.03))).div(H.mul(0.06).add(0.001)).negate(), sin(g.x)), 'vaseN');
    const q = varying(vec4(g.x, v, o.own(5), z), 'vaseV');
    const glow = thinAir(p0, 'vase');
    return kit.body('sea2-vases', kit.grid(kit.span(28, 0, TAU), kit.span(16, 0, 1)), {
      place: p0, count: 7 * EACH,
      colour: () => {
        const p = at;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const dist = length(p.sub(cameraPosition)).toVar();
        const near = sst(52, 18, dist).toVar();
        const n0 = normalize(nn).toVar();
        const back = S.step(0, dot(n0, V)).toVar();
        // the lattice: two families of threads that wind up it against each other, and rings
        const thread = (k, m) => abs(fract(q.x.div(TAU).mul(k).add(q.y.mul(m))).sub(0.5)).mul(2);
        const knit = max(max(sst(0.62, 0.86, thread(16, 5)), sst(0.62, 0.86, thread(16, -5))), sst(0.7, 0.92, abs(fract(q.y.mul(15)).sub(0.5)).mul(2))).toVar();
        S.Discard(knit.mul(near).add(near.oneMinus().mul(0.6)).lessThan(0.4));
        const o1 = coarse(q.z, 64).toVar();
        const c = hueOf(o1).toVar();
        const c2 = hueOf(fract(o1.add(0.43))).toVar();
        const lamp = exp(q.y.sub(0.35).mul(3.2).abs().negate()).toVar();
        const run = pulseAt(q.y, o1, q.w).toVar();
        const lit = c2.mul(back.mul(0.8).add(0.12)).mul(lamp).mul(run.mul(0.8).add(0.55)).add(c.mul(sst(0.9, 1, q.y)).mul(run.mul(0.5).add(0.25))).toVar();
        const alb = mix(vec3(0.72, 0.74, 0.76), c, 0.35).mul(knit.mul(0.5).add(0.4)).toVar();
        const n = n0.mul(back.mul(-2).add(1)).toVar();
        return kit.seal(kit.thin(kit.light({ p, n, V, alb, rough: float(0.35), emit: lit.add(alb.mul(N.gleam(n)).mul(0.9)), gloss: float(0.6) }), p, glow), null, p);
      },
    });
  })();

  // ---------------------------------------------------------------- the chains of light
  const CHAINS = 5;
  const chainAt = (n, t) => {
    const c = kit.cell(n, 46, 0);
    const h = (k) => kit.rnd(c.id, 220 + k);
    const s = select(S.mod(c.id, 2).lessThan(0.5), float(-1), float(1));
    const long = float(N.long).mul(h(0).mul(16).add(34));
    const w = t.mul(h(1).mul(3).add(6)).add(U.t.mul(0.16)).add(h(2).mul(9)).toVar();
    // it hangs in the water in slow loops beside the way
    const x = s.mul(h(3).mul(7).add(14).add(cos(w).mul(4.4).mul(t.mul(0.6).add(0.5))));
    const y = h(4).mul(9).add(1.5).add(sin(w).mul(4)).add(sin(U.t.mul(0.21).add(h(5).mul(9))).mul(1.5));
    return { at: vec3(x, y, c.z.add(t.sub(0.5).mul(long))), h, g: grow(['deep'], h(6), c.z) };
  };
  const chain = (() => {
    const c = chainAt(float(instanceIndex), g.y);
    const w = float(0.55).mul(sin(g.y.mul(Math.PI)).mul(0.6).add(0.4)).mul(c.g);
    const p0 = world(c.at).add(U.camR.mul(g.x.mul(w).mul(0.7))).add(U.camU.mul(g.x.mul(w).mul(0.7))).toVar();
    const at = varying(p0, 'chainAt');
    const q = varying(vec3(g.x, g.y, c.h(7)), 'chainV');
    return kit.body('sea2-chains', kit.grid([-1, 0, 1], kit.span(190, 0, 1)), {
      place: p0, count: CHAINS, additive: true, order: 22,
      colour: () => {
        const dist = length(at.sub(cameraPosition)).toVar();
        const cell = fract(q.y.mul(64)).sub(0.5);
        const bell = exp(cell.mul(cell).mul(18).add(q.x.mul(q.x).mul(3.5)).negate());
        const core = exp(q.x.mul(q.x).mul(-60)).mul(0.9);
        const run = pow(sin(q.y.mul(16).sub(U.t.mul(1.7))).mul(0.5).add(0.5), 3).add(kit.heard(floor(q.z.mul(6)).add(3), q.y.mul(1.3)).mul(1.6));
        const c1 = mix(u.colA, mix(u.colAccent, other, q.z), sst(0.2, 0.8, sin(q.y.mul(9).add(q.z.mul(9))).mul(0.5).add(0.5)));
        return kit.seal(c1.mul(bell.mul(0.65).add(core)).mul(run.mul(0.8).add(0.3)).mul(exp(dist.mul(U.dens).negate())).mul(sst(2.5, 8, dist)));
      },
    });
  })();
  const threads = (() => {
    const EACH = 44;
    const i = float(instanceIndex);
    const n = floor(i.div(EACH));
    const j = i.sub(n.mul(EACH)).add(0.5).div(EACH);
    const c = chainAt(n, j.mul(0.94).add(0.03));
    const own = kit.rnd(i, 229);
    const long = own.mul(3.4).add(1.6).mul(c.g);
    const sway = vec3(sin(U.t.mul(0.8).add(j.mul(30)).sub(g.y.mul(2.4))), 0, cos(U.t.mul(0.7).add(j.mul(24)))).mul(g.y).mul(0.55);
    const p0 = world(c.at.sub(vec3(0, g.y.mul(long), 0)).add(sway)).add(U.camR.mul(g.x).mul(0.05)).toVar();
    const at = varying(p0, 'threadAt');
    const q = varying(vec4(g.x, g.y, c.h(7), j), 'threadV');
    return kit.body('sea2-threads', kit.grid([-1, 0, 1], kit.span(9, 0, 1)), {
      place: p0, count: CHAINS * EACH, additive: true, order: 22,
      colour: () => {
        const dist = length(at.sub(cameraPosition)).toVar();
        const beads = pow(sin(q.y.mul(38)).mul(0.5).add(0.5), 6).add(0.18);
        const beat = kit.heard(floor(q.z.mul(6)).add(3), q.w.mul(1.3)).mul(1.4).add(0.3);
        return kit.seal(mix(u.colA, other, q.z).mul(beads).mul(float(1).sub(q.x.mul(q.x))).mul(q.y.oneMinus()).mul(beat).mul(0.6).mul(exp(dist.mul(U.dens).negate())).mul(sst(2.5, 8, dist)).mul(sst(110, 60, dist)));
      },
    });
  })();

  // ---------------------------------------------------------------- clear bodies whose combs run through the colours
  const combs = (() => {
    const i = float(instanceIndex);
    const c = kit.cell(i, 31, 0);
    const h = (k) => kit.rnd(c.id, 235 + k);
    const s = select(h(0).lessThan(0.5), float(-1), float(1));
    const mid = vec3(s.mul(h(1).mul(12).add(9)), h(2).mul(15).sub(4).add(sin(U.t.mul(0.27).add(h(3).mul(9))).mul(1.6)), c.z.add(h(4).mul(20)));
    const R = h(5).mul(1.7).add(1.7).mul(grow(['deep'], h(6), c.z)).toVar();
    const yaw = h(3).mul(TAU).add(U.t.mul(0.09)).toVar();
    const lean = 0.7;
    const turnV = (v) => { const y = v.y.mul(Math.cos(lean)).sub(v.z.mul(Math.sin(lean))); const z = v.y.mul(Math.sin(lean)).add(v.z.mul(Math.cos(lean))); return vec3(v.x.mul(cos(yaw)).add(z.mul(sin(yaw))), y, z.mul(cos(yaw)).sub(v.x.mul(sin(yaw)))); };
    const a = g.x;
    const v = g.y;
    const r = sin(v).mul(float(0.68).add(cos(a.mul(8)).mul(0.035))).mul(float(1).add(cos(v).mul(-0.16)));
    const shape = vec3(cos(a).mul(r), cos(v), sin(a).mul(r));
    const p0 = world(mid.add(turnV(shape).mul(R))).toVar();
    const at = varying(p0, 'combAt');
    const nn = varying(turnV(normalize(vec3(cos(a).mul(sin(v)), cos(v).mul(0.6), sin(a).mul(sin(v))))), 'combN');
    const q = varying(vec3(a, v, h(7)), 'combV');
    return kit.body('sea2-combs', kit.grid(kit.span(48, 0, TAU), kit.span(20, 0.04, Math.PI - 0.1)), {
      place: p0, count: 7, transparent: true, order: 21,
      colour: () => {
        const V = normalize(at.sub(cameraPosition)).toVar();
        const dist = length(at.sub(cameraPosition)).toVar();
        const rim = pow(float(1).sub(abs(dot(normalize(nn), V))), 2.4).toVar();
        const row = pow(abs(cos(q.x.mul(4))), 60).mul(sst(0.25, 0.6, q.y)).mul(sst(2.95, 2.4, q.y)).toVar();
        const plates = sin(q.y.mul(70)).mul(0.35).add(0.65);
        // the colours of the set run along the combs
        const w = fract(q.y.mul(0.9).sub(U.t.mul(0.42)).add(q.z)).mul(3).toVar();
        const c1 = select(w.lessThan(1), mix(u.colA, u.colAccent, w), select(w.lessThan(2), mix(u.colAccent, other, w.sub(1)), mix(other, u.colA, w.sub(2)))).toVar();
        const beat = kit.heard(floor(q.z.mul(8)).add(2), q.y.mul(0.4)).mul(1.8).add(0.7);
        const col = c1.mul(row).mul(plates).mul(beat).mul(2).add(mix(u.colA, c1, 0.4).mul(rim).mul(0.55)).add(u.colB.mul(0.05));
        const alpha = S.clamp(row.mul(0.85).add(rim.mul(0.55)).add(0.06), 0, 0.95).mul(sst(2.5, 7, dist)).mul(exp(dist.mul(U.dens).mul(-0.8)));
        return kit.seal(col, alpha);
      },
    });
  })();

  // ---------------------------------------------------------------- chimneys
  const vent = (i) => {
    const c = kit.cell(i, 37, 1);
    const h = (k) => kit.rnd(c.id, 245 + k);
    const s = select(h(0).lessThan(0.5), float(-1), float(1));
    const x = s.mul(h(1).mul(20).add(17)).add(meander(c.z));
    const z = c.z.add(h(2).mul(22));
    return { h, x, z, H: h(3).mul(9).add(8).mul(grow(['deep'], h(4), c.z)).mul(free(z, s)), id: c.id };
  };
  const chimneys = (() => {
    const o = vent(float(instanceIndex));
    const t = g.y;
    const a = g.x;
    const lump = kit.n3(vec3(cos(a).mul(1.3).add(o.id.mul(7)), t.mul(5), sin(a).mul(1.3))).toVar();
    const r = mix(float(2.7), float(0.85), pow(t, 0.55)).mul(lump.mul(0.9).add(0.55)).mul(sst(0, 3, o.H));
    const p0 = world(vec3(o.x.add(cos(a).mul(r)).add(sin(t.mul(3).add(o.id)).mul(0.9)), height(o.x, o.z).sub(1.2).add(o.H.mul(t)), o.z.add(sin(a).mul(r)))).toVar();
    const at = varying(p0, 'ventAt');
    const nn = varying(vec3(cos(a), 0.25, sin(a)), 'ventN');
    const q = varying(vec2(t, o.h(5)), 'ventV');
    const glow = thinAir(p0, 'vent');
    return kit.body('sea2-vents', kit.grid(kit.span(16, 0, TAU), kit.span(16, 0, 1)), {
      place: p0, count: 7,
      colour: () => {
        const p = at;
        const V = normalize(p.sub(cameraPosition)).toVar();
        const big = kit.rough3(p, normalize(nn), float(0.1), float(1.1));
        const fine = kit.rough3(p.add(5), big.n, float(0.36), float(0.8));
        const crack = sq(sst(0.3, 0.08, big.c)).add(sq(sst(0.2, 0.05, fine.c)).mul(0.4)).toVar();
        const fire = mix(u.colAccent, vec3(1, 0.45, 0.12), 0.5).mul(crack).mul(kit.heard(float(1), q.x.mul(0.6)).mul(2.4).add(0.5)).mul(sst(0, 0.3, q.x).mul(0.7).add(0.5));
        const crust = mix(vec3(0.07, 0.06, 0.06), mix(u.colB, other, sst(0.4, 0.7, big.h)).mul(0.34), sst(0.5, 0.7, fine.h)).toVar();
        return kit.seal(kit.thin(kit.light({ p, n: fine.n, V, alb: crust, rough: float(0.8), ao: fine.h.mul(0.8).add(0.35), emit: fire.add(crust.mul(N.gleam(fine.n)).mul(1.6)), gloss: float(0.3) }), p, glow), null, p);
      },
    });
  })();
  const smoke = kit.cards('sea2-smoke', 7 * 16, (i) => {
    const n = floor(i.div(16));
    const o = vent(n);
    const age = fract(U.t.mul(0.055).add(kit.rnd(i, 251))).toVar();
    return world(vec3(o.x.add(sin(age.mul(5).add(i)).mul(age).mul(3)).add(sin(float(3).add(o.id)).mul(0.9)).add(age.mul(5)), height(o.x, o.z).sub(1.2).add(o.H).add(age.mul(17)), o.z.add(cos(age.mul(4).add(i.mul(2))).mul(age).mul(3))));
  }, (i) => fract(U.t.mul(0.055).add(kit.rnd(i, 251))).mul(4.5).add(0.8).mul(grow(['deep'], kit.rnd(i, 252), U.cam.z)), (i, q, dist) => {
    const age = fract(U.t.mul(0.055).add(kit.rnd(i, 251)));
    const puff = kit.rel(q.mul(0.16).add(kit.rnd(i, 253)).add(vec2(0, U.t.mul(-0.02)))).x;
    return mix(u.colAccent, vec3(1, 0.45, 0.12), 0.4).mul(exp(age.mul(-6))).add(u.colB.mul(0.3)).mul(kit.disc(q)).mul(puff).mul(age.oneMinus()).mul(0.2).mul(kit.heard(float(1), age).mul(1.2).add(0.5)).mul(sst(3, 12, dist)).mul(exp(dist.mul(-0.014)));
  });

  return { objects: [ribbed, spine, skull, jaws, tail, pens, fans, tubes, vases, chimneys, chain, threads, combs, smoke], dark };
}
