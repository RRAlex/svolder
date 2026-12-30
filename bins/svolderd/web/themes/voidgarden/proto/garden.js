/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The giant garden (`land:garden`): the viewer is the size of a gnat. It has four builds (./garden-plan.js has their numbers and what in the music
// brings each). Grass (./garden-grass.js) stands like a forest on both sides and leans over the flight, broad leaves hang on their stems with the
// light coming through them, seed heads are pale globes as large as houses. Mushrooms (./garden-caps.js) stand like trees, and their lit gills
// are the roof. Lotus (./garden-pond.js) stands in still water, its leaves like parasols over the flight. In winter (./garden-winter.js) dry
// umbels stand in the snow with webs of frozen dew between them. Everything moves as plants do: a gust runs through it, the bass bends it and it
// swings back, tips after stems.
//
// What stands is laid along the flight line (`d` across from it, z along), so nothing grows within `CLEAR` of the line; what leans in does it above
// `ROOF`. The one build goes and the other comes plant by plant (`grow`): they shrink into the ground and shoot up out of it.

import {
  BROOK, CLEAR, FORMS, LEAST, ROOF, WATER, formsOf, groundAt, liveOf, planOf, stayOf, wetOf,
} from './garden-plan.js';
import { capsOf } from './garden-caps.js';
import { grassOf } from './garden-grass.js';
import { K, createPlay } from './garden-play.js';
import { pondOf } from './garden-pond.js';
import { MIDDLE, seedsOf } from './garden-seeds.js';
import { winterOf } from './garden-winter.js';
import { opposite } from './shades.js';
import { lerp, sst } from '../num.js';

/** The gust of a kick: how fast it runs down the garden, units a second. */
const GUST = 170;
/** How far the day goes in a drop, 0 not at all: over the snow most, or it is one white field; among what is bright of its own some of it. */
const DUSK = Object.freeze({ grass: 0, caps: 0.5, pond: 0.3, winter: 0.62 });
/** How much of the gills' own light goes with it: the seeds are what shines then. */
const HUSH = 0.45;

export const land = {
  name: 'garden',
  altMax: 13,
  forms: FORMS,
  plan: (seed, line, r, forms, mood) => Object.assign(planOf(r, forms, mood), { play: createPlay(seed) }),
  height: (P, s, x, z) => Math.max(0, groundAt(P, s.form ?? 0, x - P.line(z), z)) + 0.8,
  blocked(P, s, x, y, z) {
    const d = x - P.line(z);
    return y < 52 && (Math.abs(d) > CLEAR - 3 || y > ROOF + 1);
  },
  solid: (P, s, x, y, z) => y < 52 && (Math.abs(x - P.line(z)) > CLEAR - 0.9 || y > ROOF + 4),
  build(kit, P) {
    const {
      S, T, U, sh, sst: sstN, nodes,
    } = kit;
    const {
      Fn, float, vec2, vec3, uniform, positionGeometry, varying, mix, max, sin, cos, pow, exp, dot, normalize, length, floor, abs, select, cameraPosition,
    } = S;
    const [first, second] = formsOf(P);
    const has = (name) => name === first || name === second;
    const off = U.seed;
    const change = uniform(0);
    const whole = uniform(0);
    const stay = uniform(1);
    /** What the play makes of the garden: `fold` how far the plants bend together over the way, `glow` the light in them, `day` the day's,
     * `gone` how many of the seeds have left their heads (./garden-play.js). */
    const A = { fold: uniform(0), glow: uniform(1), day: uniform(1), gone: uniform(0) };
    /** The proportions that go on with the music (./garden-plan.js); `grown` is `tall` in shares of the plan's. */
    const live = { grown: uniform(1), bloom: uniform(P.bloom), dew: uniform(P.dew) };
    const now = {};
    const lat = (a, b) => nodes.lattice(a, b.add(off));
    const nz = (x, y) => kit.exact(vec2(x, y)).x;
    // the garden's second colour: the one of the set, the sky's among them, that stands furthest from what the light makes of the green
    // (read when it is drawn: the sky sets a visit's light after the land's own step)
    const lit = new T.Color();
    const part = new T.Color();
    const other = uniform(new T.Vector3(1, 1, 1)).onRenderUpdate((_, self) => {
      const { env } = sh;
      lit.copy(env.sunC.value).multiplyScalar(env.sunI.value).add(env.ambC.value).add(part.copy(env.zenC.value).multiplyScalar(0.7)).multiply(env.grassC.value);
      opposite(self.value, lit, [kit.u.colAccent.value, kit.u.colA.value, kit.u.colB.value, env.horC.value]);
    });
    const LUMA = vec3(0.2126, 0.7152, 0.0722);
    /** The kit's finish, with the share `turned` of what was lit in the garden's second colour (./shades.js): whole stands and patches of ground
     * wear it, so no light paints everything in its own. */
    const finish = (col, p, V, dist, mist, turned = null) => {
      const seen = (turned ? mix(col, other.mul(dot(col, LUMA)), turned) : col).mul(A.day.mul(0.55).add(0.45));
      return kit.finish(seen, p, V, dist, mist);
    };
    /** Where the second colour lies: stands some thirty units wide, soft at their edge. */
    const patch = (d, z) => sstN(0.5, 0.63, nz(d.mul(0.031).add(off), z.mul(0.026).add(31)));

    /** How much of a plant of the builds `names` stands, 0 to 1, a little over its size as it comes: `own` its own number (0 to 1), `z` its place. */
    const grow = (names, own, z) => {
      const [a, b] = [names.includes(first), names.includes(second)];
      if (a === b) return float(a ? 1 : 0);
      const w = sstN(0, 1, change.mul(1.75).sub(float(own).mul(0.4)).sub(S.saturate(U.cam.z.sub(z).div(230)).mul(0.35))).mul(select(float(own).lessThan(stay), 1, 0));
      return a ? float(1).sub(w) : w.mul(float(1).sub(w).mul(w).mul(0.7).add(1));
    };
    /** The share of the build `name` in what is one for the whole garden: the ground, the water, the air. */
    const shareOf = (name) => (first === name ? (second === name ? float(1) : float(1).sub(whole)) : second === name ? whole : float(0));
    /** What is drawn of the builds `names`: only while one of them stands (its geometry's range is empty otherwise; the renderer keeps all it made for it). */
    const drawn = [];
    const of = (names, ...meshes) => { drawn.push([names.includes(first), names.includes(second), meshes]); return meshes; };

    // the ground, the numbers of ./garden-plan.js
    const grassy = (d, z) => nz(d.mul(0.045).add(off), z.mul(0.045)).mul(2.6).add(nz(d.mul(0.17).add(off), z.mul(0.17).add(5)).mul(1.3).mul(sstN(3, 14, abs(d)))).sub(0.6);
    /** The ground under the winter's snow and ice, without the ice; `noise` reads the noise. */
    const snowBed = (d, z, noise) => {
      const brook = BROOK.reduce((left, [rate, phase, wide]) => left.sub(sin(z.mul(rate).add(off.mul(phase))).mul(wide)), d).div(7.5).toVar();
      return noise(d.mul(0.034).add(off), z.mul(0.021)).mul(3.4).add(noise(d.mul(0.12).add(off), z.mul(0.05).add(5)).mul(1.5)).sub(0.7).sub(S.exp(brook.mul(brook).negate()).mul(2.6));
    };
    const GROUNDS = {
      grass: grassy,
      caps: grassy,
      winter: (d, z) => max(float(P.ice), snowBed(d, z, nz)),
      pond: (d, z) => sstN(58, 104, abs(d).add(nz(z.mul(0.03).add(off), float(7.5)).mul(16))).mul(17).sub(7),
    };
    /** The water of the pond: how high it stands now. */
    const level = uniform(WATER[0]);
    const G = Fn(([d, z]) => (GROUNDS[first] === GROUNDS[second] ? GROUNDS[first](d, z) : mix(GROUNDS[first](d, z), GROUNDS[second](d, z), whole)));

    /** The gust of the last two kicks at a place: it runs on ahead from the camera, throws what it meets and lets it swing back. */
    const gustAt = (z) => {
      const late = max(U.cam.z.sub(z), 0).div(GUST).toVar();
      const one = (age) => { const t = max(age.sub(late), 0).toVar(); return float(1).sub(exp(t.mul(-22))).mul(exp(t.mul(-3.4))).mul(cos(t.mul(7))); };
      return one(U.play.kick.x).add(one(U.play.kick.w).mul(0.7)).mul(U.play.kick.y).mul(U.play.beat.w);
    };
    /** The wind at a place: gusts that cross the field, the bass, and the kicks', later the further up a stem (`t` 0 to 1). */
    const wind = Fn(([d, z, t]) => {
      const gust = sh.nd2(vec2(d.mul(0.021).sub(U.t.mul(0.16)), z.mul(0.021).add(U.t.mul(0.05)).add(t.mul(0.25)))).x.sub(0.35);
      const own = sin(U.t.mul(1.25).sub(t.mul(1.5)).add(d.mul(0.7)).add(z.mul(0.43)));
      return gust.mul(0.2).add(own.mul(0.018)).add(U.swing.mul(0.1).mul(cos(t.mul(0.9).sub(z.mul(0.05))))).add(gustAt(z).mul(0.075));
    });
    /** How far a plant's top bends toward the way in a build, units: what is high and near closes over the flight, what is low or broad (`wide`, its own
     * half) comes to the lane's edge and no further. `d` its place across, `h` its height. */
    const fold = (d, h, wide = float(0)) => {
      const keep = mix(wide.add(CLEAR), wide.mul(0.35), sstN(ROOF + 1, ROOF + 6, h));
      return A.fold.mul(S.clamp(abs(d).sub(keep), 0, h.mul(0.55))).mul(sstN(64, 30, abs(d)));
    };

    // the mushrooms of the lane's edge: one place each `SLOT` along on both sides, some empty; `(across, z, size, own number)`
    const SLOT = 15;
    const shroom = Fn(([n, s]) => {
      const id = n.mul(2).add(s.mul(0.5)).add(0.5).add(20011).toVar();
      const h = lat(id, float(501)).toVar();
      const size = sstN(0.3, 0.34, h).mul(h.mul(h).mul(6).add(2.6)).toVar();
      return S.vec4(s.mul(size.mul(0.64).add(8.9).add(lat(id, float(502)).mul(2.2))), n.add(lat(id, float(503)).mul(0.7)).mul(SLOT), size, lat(id, float(504)));
    });
    const capGlow = (own) => mix(kit.u.colAccent, kit.u.colA, own).mul(U.bass.mul(1.3).add(0.75).add(sin(U.t.mul(0.7).add(own.mul(20))).mul(0.12)));
    /** What the mushrooms near a place throw on the ground. */
    const capLight = (p) => {
      let sum = vec3(0);
      const n = floor(p.z.div(SLOT)).toVar();
      const s = select(p.x.greaterThan(kit.line(p.z)), float(1), float(-1)).toVar();
      for (const k of [-1, 0, 1]) {
        const c = shroom(n.add(k), s).toVar();
        const v = vec2(p.x.sub(kit.line(c.y)).sub(c.x), p.z.sub(c.y)).toVar();
        sum = sum.add(capGlow(c.w).mul(c.z.mul(c.z)).div(dot(v, v).mul(2.2).add(c.z.mul(c.z)).add(0.5)).mul(exp(dot(v, v).mul(-0.012))));
      }
      return sum.mul(2.6).mul(grow(['grass', 'caps'], float(0.3), p.z));
    };

    const field = {
      lat, G, snowBed, level, wind, grow, fold, shroom, SLOT, capGlow, has, shareOf, other, patch, A, live, gustAt, finish, of,
    };
    const parts = [];
    const caps = has('caps') ? capsOf(kit, P, field) : null;
    const pond = has('pond') ? pondOf(kit, P, field) : null;
    const winter = has('winter') ? winterOf(kit, P, field) : null;
    const grass = grassOf(kit, P, field);
    const seeds = seedsOf(kit, P, field);

    // the ground: cushions of moss with bare soil between them, snow in winter
    const gm = kit.material('moss');
    const gz = kit.rowZ(positionGeometry.y, 4.8);
    const gd = positionGeometry.x;
    const g0 = Fn(([d, z]) => {
      const cushion = nz(d.mul(0.33).add(off), z.mul(0.33));
      const x = kit.line(z).add(d).toVar();
      const heaped = winter ? winter.heaps(vec2(x, z)).mul(shareOf('winter')) : 0;
      return vec3(x, G(d, z).add(heaped).add(pow(cushion, 2).mul(1.1).mul(float(1).sub(shareOf('winter').mul(0.85)))), z);
    });
    const gAt = g0(gd, gz);
    const ga = varying(gAt, 'mAt');
    const small = has('grass') || has('caps');
    const gN = varying(kit.normalOf((a, b) => g0(a, b), gd, gz, float(0.4), float(0.4)), 'mN');
    const gMist = kit.mistOf(gAt, 'm');
    // (the great caps' light is broad: a corner's will do)
    const roofLight = caps ? varying(caps.light(gAt), 'mRoof') : null;
    const gPatch = varying(patch(gd.add(9), gz), 'mTurned');
    const gDeep = winter ? varying(winter.deepAt(gd, gz), 'mDeep') : null;
    gm.positionNode = gAt;
    gm.colorNode = Fn(() => {
      const V = ga.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const near = sstN(50, 6, dist).toVar();
      const big = kit.fbm(ga.xz.mul(0.42), 4).toVar();
      const snow = winter ? sstN(0.25, 0.75, shareOf('winter').mul(1.6).sub(big.x.mul(0.6))).toVar() : float(0);
      // (in winter: what lies there, and how much of the frozen pools shows)
      const covered = snow.toVar();
      const cold = winter ? winter.lies(ga, dist, snow, gDeep) : null;
      /** What shows only where neither snow nor ice covers it. */
      const bare = (what) => { if (winter) S.If(covered.lessThan(0.999), what); else what(); };
      const tuft = vec3(0.5, 0, 0).toVar();
      bare(() => { tuft.assign(mix(tuft, kit.fbm(ga.xz.mul(3.1), 3), near)); });
      const relief = float(1).sub(snow.mul(0.78));
      const n = normalize(normalize(gN).sub(vec3(big.y.mul(0.2).add(tuft.y.mul(0.3)), 0, big.z.mul(0.2).add(tuft.z.mul(0.3))).mul(relief))).toVar();
      const soil = sstN(0.47, 0.34, big.x).mul(float(1).sub(snow)).toVar();
      const moss = mix(sh.env.grassC.mul(0.7), sh.env.grassC.mul(2.5).add(kit.u.colA.mul(0.07)), tuft.x.mul(0.8).add(big.x.mul(0.4)));
      const alb = mix(moss, vec3(0.055, 0.042, 0.035).mul(tuft.x.add(0.6)), soil).toVar();
      // the shade of the grass: dark under the stand, spots of sun that move with it
      const d = abs(ga.x.sub(kit.line(ga.z)));
      const spots = float(1).toVar();
      bare(() => { spots.assign(sstN(0.5, 0.66, kit.fbm(vec2(ga.x.mul(0.12).add(U.swing), ga.z.mul(0.07).add(sin(U.t.mul(0.5)).mul(0.1))), 3).x)); });
      const under = sstN(5, 16, d).mul(float(1).sub(shareOf('winter').mul(0.75))).add(shareOf('caps').mul(sstN(16, 3, d)).mul(0.55)).toVar();
      const ao = mix(float(1), spots.mul(0.75).add(0.25), under).mul(big.x.mul(0.6).add(0.55)).mul(tuft.x.mul(0.5).add(0.7)).toVar();
      const furry = pow(float(1).sub(abs(dot(n, vd))), 3).mul(0.5);
      const emit = vec3(0).toVar();
      if (small) S.If(shareOf('grass').add(shareOf('caps')).greaterThan(0.001), () => { emit.assign(capLight(ga).mul(alb.add(0.03)).mul(tuft.x.mul(0.8).add(0.5))); });
      if (roofLight) emit.addAssign(roofLight.mul(alb.mul(0.9).add(0.035)).mul(tuft.x.mul(0.9).add(0.45)).mul(ao.mul(0.6).add(0.4)));
      const thru = moss.mul(sh.env.sunC).mul(sh.env.sunI).mul(furry).mul(float(1).sub(soil)).mul(ao).toVar();
      const rough = mix(float(0.98), float(0.62), soil).toVar();
      if (winter) S.If(snow.add(cold.ice).greaterThan(0.001), () => { winter.lay({ at: ga, n, vd, dist, near, snow, cold, alb, ao, thru, rough, grain: tuft.x }); });
      const seen = vec3(0).toVar();
      const open = () => { const r = S.reflect(vd, n); seen.assign(sh.skyBase(normalize(vec3(r.x, abs(r.y).add(0.02), r.z)))); };
      if (winter) S.If(snow.lessThan(0.999), open); else open();
      if (winter) S.If(cold.ice.greaterThan(0.001), () => { winter.mirrored(seen, ga, vd, cold); });
      const col = kit.light({
        p: ga, n, vd, alb, rough, ao, f0: cold ? cold.ice.mul(0.1).add(0.04) : float(0.04), gloss: cold ? mix(soil.mul(0.18), 1.4, cold.ice) : soil.mul(0.18), thru, emit, mirror: seen,
      }).toVar();
      const dim = A.day.mul(0.75).add(0.25);
      if (winter) winter.dye(col, cold, snow, dim);
      return finish(col.mul(dim), ga, V, dist, gMist, gPatch.mul(sstN(0.2, 0.7, big.x)).mul(0.8).mul(float(1).sub(winter ? max(snow, cold.ice).mul(0.86) : snow)));
    })();
    const side = (n, a, b, e) => Array.from(kit.spread(n, a, b, e));
    const xs = side(46, 0, 110, 1.7);
    // (drawn after what stands on it and after the pond's water: most of it is hidden)
    const floorMesh = kit.mesh(kit.grid(Float32Array.from([...xs.slice(1).reverse().map((x) => -x), ...xs]), kit.rows([[-14, 40, 0.8], [40, 100, 1.6], [100, 250, 4.8]])), gm, null, 5);
    parts.push(floorMesh, ...grass.objects);
    for (const more of [caps, pond, winter, seeds]) if (more) parts.push(...more.objects);
    floorMesh.userData.plays = P.play; // (for the checks and the looks: what is played now)

    /** The seeds' room (./garden-play.js): over the lane and among the first stems beside it. */
    const room = { eye: [0, 0], z: 0, side: 13, low: -3.8, high: 13, wide: 0.55 };
    return {
      objects: parts,
      blade: grass.blade,
      dispose: () => seeds?.dispose(),
      update(frame, s, pulse, song) {
        change.value = s.form;
        whole.value = sst(0, 1, s.form);
        level.value = lerp(WATER[0], WATER[1], wetOf(P, s.form));
        stay.value = stayOf(s.far);
        // (the build that is gone, or not yet there, is not drawn; at a small change some of the first one stays)
        const [a, b] = [s.form < 1 || stay.value < 1, s.form > 0];
        for (const [one, two, meshes] of drawn) for (const m of meshes) m.geometry.setDrawRange(0, (one && a) || (two && b) ? Infinity : 0);
        const { play } = P;
        Object.assign(room, { z: s.z });
        room.eye[0] = s.x - P.line(s.z);
        room.eye[1] = s.y - MIDDLE;
        play.step(song, room);
        const { pose } = play;
        A.fold.value = pose[K.fold];
        A.glow.value = pose[K.glow];
        const [here, next] = P.forms;
        const loud = Math.min(1, play.acts.drop);
        A.day.value = pose[K.day] * (1 - lerp(DUSK[here], DUSK[next], whole.value) * loud);
        A.glow.value *= 1 - HUSH * loud * lerp(here === 'caps' ? 1 : 0, next === 'caps' ? 1 : 0, whole.value);
        A.gone.value = pose[K.gone];
        liveOf(P, song.mood, now);
        live.grown.value = now.tall / P.tall;
        live.bloom.value = now.bloom;
        live.dew.value = now.dew;
        const hit = pulse.snares[0];
        grass.loose.value = hit.amp * Math.exp(-hit.age * 0.9);
        for (const more of [caps, pond, winter, seeds]) more?.update?.(frame, s, pulse, song);
      },
    };
  },
};
export default land;
