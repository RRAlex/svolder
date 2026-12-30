/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What a drawn land and a drawn room each lend the light that stands in them (./lights.js): the place itself, how a thing in it is seen through its air, what
// a mirror finds there, how the place is made a little darker while the light plays, and where its light goes.
//
//   landHost(kit, P, name, seed, no)             a land (./world.js); `no` 1 for the second of the visit's two forms
//   roomHost(kit, name, forms, mood, seed, no)   a room (./kind-world.js); its lights are lamps of the room's own kit, `EXTRA` more than it has
//   openHost(ctx)                                an open world (../worlds/): `place` is written by its layer, `open` how the world lies (./lights-open.js)
//     { kit, place, forms, form, mood, seed, P, world(d, y, z), haze, seal, veil, sky, noise, lit, mirror, groups, lamp, after }

import { hash2 } from './noise.js';

/** The lamps a room gets for what stands in it. */
export const EXTRA = 2;

export function landHost(kit, P, name, seed, no = 0) {
  const { S, sh, env, u } = kit;
  const names = ['sunC', 'light2C', 'lightC', 'ambC', 'horC', 'midC', 'zenC', 'skyB'].filter((key) => env[key]?.value);
  return {
    kit, P, seed, place: name, forms: P.forms, form: P.forms?.[no] ?? null, mood: P.mood,
    world: (d, y, z) => [P.line(z) + d, y, z],
    /** What the air adds on the way to a corner at `p`, for `seal`. */
    haze: (p, tag) => kit.mistOf(p, tag),
    seal: (col, p, V, dist, alpha, haze) => kit.finish(col, p, V, dist, haze, alpha),
    /** The same for what is light on what is behind it: the haze only thins it. */
    sealOver: (col, alpha, haze, dist) => { const thin = S.exp(dist.mul(env.fogD).negate()).toVar(); return S.vec4(kit.lib.frost(col.mul(thin), u.frost).mul(u.fade), alpha.mul(thin)); },
    veil: (dist) => S.exp(dist.mul(env.fogD).negate()).mul(u.fade),
    sky: (dir) => sh.skyBase(S.normalize(S.vec3(dir.x, S.abs(dir.y).add(0.02), dir.z))),
    noise: (v) => sh.nd2(v).x,
    slope: (v) => sh.nd2(v).yz.mul(0.4),
    lit: (p, n, vd, alb) => alb.mul(env.sunC.mul(env.sunI).mul(S.max(S.dot(n, env.sunDir), 0)).mul(1.3).add(env.ambC.mul(n.y.mul(0.5).add(0.6))).add(env.horC.mul(0.4)).add(env.zenC.mul(n.y.mul(0.3).add(0.4)))),
    mirror: 1,
    /** The whole place steps back: its own light, never its colours. */
    after(k) { if (k < 1) for (const key of names) env[key].value.multiplyScalar(k); },
  };
}

export function roomHost(kit, name, forms, mood, seed, no = 0) {
  const { S, U, u } = kit;
  const at = { s: null };
  return {
    kit, P: null, seed, place: name, forms, form: forms?.[no] ?? null, mood, at,
    world: (x, y, z) => [x + at.s.path(z) + at.s.axisX, y + at.s.axisY, z],
    haze: (p, tag) => S.varying(kit.glowAt(p), `${tag}Haze`),
    seal: (col, p, V, dist, alpha, haze) => kit.seal(kit.thin(col, p, haze), alpha, p),
    sealOver: (col, alpha, haze, dist) => { const thin = S.exp(dist.mul(U.dens).negate()).toVar(); return S.vec4(kit.lib.frost(col.mul(thin), u.frost).mul(u.fade), alpha.mul(thin)); },
    veil: (dist) => S.exp(dist.mul(U.dens).negate()).mul(u.fade),
    sky: (dir, p) => kit.env(S.normalize(dir), p, S.float(0.25)),
    noise: (v) => kit.relV(v.mul(0.2)).x,
    slope: (v) => kit.relV(v.mul(0.2)).yz.mul(3),
    lit: (p, n, vd, alb) => kit.light({ p, n, V: vd, alb }),
    mirror: 0.8,
    groups: EXTRA,
    lamp: (i, x, y, z, reach, r, g, b, long) => kit.more(i, x, y, z, reach, r, g, b, long),
    after(k, n) { kit.dim(k, n); },
  };
}

/** How thin a light is at `dist`, for the open worlds: each has another haze, so this one is of its own. */
const THIN = 1 / 190;

export function openHost(ctx) {
  const { S, T, lib, u } = ctx;
  const sh = ctx.shading;
  const { env } = sh;
  const names = ['sunC', 'light2C', 'lightC', 'ambC', 'horC', 'midC', 'zenC', 'skyB'].filter((key) => env[key]?.value?.multiplyScalar);
  const at = { s: null };
  const terrain = () => ctx.terrain;
  const rndJs = (a, b) => hash2(a * 0.731 + 13.1, b * 1.37 + 5.3);
  const corridor = (out, z, phi, inset) => {
    const { tube, axis } = terrain();
    out[0] = terrain().flightX(z) + axis.axisX + Math.sin(phi) * (tube.a * 0.94 - inset);
    out[1] = axis.axisY - Math.cos(phi) * (tube.b * 0.94 - inset);
    out[2] = z;
    return out;
  };
  const self = {
    kit: { ctx, S, T, lib, u, sh, env, rndJs, get song() { return ctx.score ?? null; } },
    at, P: null, seed: 0, place: null, forms: null, form: null, mood: null,
    open: {
      line: (z) => terrain().flightX(z),
      height(x, z) {
        const t = terrain();
        if (self.place === 'space') return t.flightY(z) - 16;
        if (t.floorAt) return t.floorAt(x, z);
        return Math.max(t.height(x, z, 4), 0);
      },
      axisY: (z) => (self.place === 'tunnel' ? terrain().axis?.axisY ?? 0 : terrain().flightY(z)),
      get wall() { return self.place !== 'tunnel' ? undefined : terrain().wallAt ?? (terrain().tube && terrain().axis ? corridor : null); },
      /** The corridor through the sponge: a tenth of the tunnel's room. */
      get narrow() { return !terrain().wallAt; },
    },
    world: (d, y, z) => [terrain().flightX(z) + d, y, z],
    haze: (p, tag) => S.varying(S.exp(S.length(p.sub(S.cameraPosition)).mul(-THIN)), `${tag}Haze`),
    seal: (col, p, V, dist, alpha, haze) => S.vec4(lib.frost(col.mul(haze), u.frost).mul(u.fade), alpha),
    sealOver: (col, alpha, haze) => S.vec4(lib.frost(col.mul(haze), u.frost).mul(u.fade), alpha.mul(haze)),
    veil: (dist) => S.exp(dist.mul(-THIN)).mul(u.fade),
    sky: () => S.vec3(0),
    noise: (v) => sh.nd2(v).x,
    slope: (v) => sh.nd2(v).yz.mul(0.4),
    lit: (p, n, vd, alb) => alb.mul(0.1),
    mirror: 0.8,
    after(k) { if (k < 1) for (const key of names) env[key].value.multiplyScalar(k); },
  };
  return self;
}
