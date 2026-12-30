/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Draws what flies between bookshelves (./loose-plan.js says where and when): open books that beat their wings, a stroke on every beat,
// one a little after the other, a third of them gliding with leaves that are lit on the beat; and ribbons of ink whose writing is light: a word
// in four on each beat, each time another.
//
//   createLooseMeshes(env)   `{ objects, update(loose, shown), table }`: `update` takes the plan's numbers into the shaders; `shown` false draws none;
//                            `table` is freed by whoever asked
//   draws(mesh, on)          whether `mesh` is drawn at all, its count left as it is
//     `env`   the place: `T`, `S`, `colours` (`{ a, b, accent }`), `rel(uv)` the relief texture, `hash(id, k)`, `atlas` the letters (or null),
//             `camZ` the camera's depth, `middle(z)` the world place of the middle there, `scale` and `wide` (how much larger than the tower the
//             place is, and how much wider than high), `pale` how light its paper is (1; less where the light is hard), `share(z)` how much of
//             the place is shelves there, `heard(k, ahead)` the level `k` (0 bass to 1 treble) as it was when it was so many units nearer,
//             `beat` (the beat's phase, how surely it plays), `corner(p, name, n)` what `shade` wants from the corners of a thing
//             (whatever varies over it, by `name`), `shade(m)` the lit colour through the place's air, `mesh(...)` the place's own way to make one

import { LOOSE } from './loose-plan.js';
import { sstOf } from '../tsl/lib.js';
import { ALL, facesOf, geometryOf } from '../shapes.js';

const TAU = Math.PI * 2;
/** Draw all of `mesh` or nothing of it. (Not by its count: three.js keeps the build of a mesh without an instance matrix by whether that is over one,
 * so what was compiled at none would be built again in the frame that first shows it.) */
export const draws = (mesh, on) => { mesh.geometry.setDrawRange(0, on ? Infinity : 0); };
/** The ribbons: how long (units), in how many steps, and how many letters stand on a unit. */
const LONG = 92;
const STEPS = 160;
const LETTERS = 1.15;

/** An open book, its spine along y: on each side a board and a block of leaves that swells beside the spine. x is how far out from the spine
 * (0 to 1), z how high over the board; the parts are 0 the board, 1 the open leaves, 2 the leaves' edges, the left side's from 10. */
export function openBook(T) {
  const { quad: face, done } = facesOf(T);
  const M = 9; const X = 0.95; const Y = 0.95; const LOW = 0.03;
  const top = (x) => 0.035 + 0.16 * Math.sin(Math.PI * Math.min(1, 0.06 + x * 0.62)) ** 0.7 * (1 - 0.35 * x);
  const lean = (x) => { const [a, b] = [Math.max(0, x - 0.02), Math.min(1, x + 0.02)]; const s = (top(b) - top(a)) / (b - a); const l = Math.hypot(s, 1); return [-s / l, 0, 1 / l]; };
  for (const tag of [0, 10]) {
    for (let i = 0; i < M; i++) {
      const [a, b] = [i / M, (i + 1) / M];
      const [na, nb] = [lean(a), lean(b)];
      face([[a * X, -Y, top(a)], [b * X, -Y, top(b)], [b * X, Y, top(b)], [a * X, Y, top(a)]], [na, nb, nb, na], 1 + tag);
      for (const e of [-1, 1]) face([[a * X, e * Y, LOW], [b * X, e * Y, LOW], [b * X, e * Y, top(b)], [a * X, e * Y, top(a)]], [0, e, 0], 2 + tag);
    }
    face([[X, -Y, LOW], [X, Y, LOW], [X, Y, top(1)], [X, -Y, top(1)]], [1, 0, 0], 2 + tag);
    // the board: a little wider than the leaves, its edges cut
    const B = 1.03; const c = 0.015; const D = -0.03;
    for (let i = 0; i < 6; i++) {
      const [a, b] = [(B * i) / 6, (B * (i + 1)) / 6];
      face([[a, -B, D], [b, -B, D], [b, B, D], [a, B, D]], [0, 0, -1], tag);
      face([[a, -B + c, LOW], [b, -B + c, LOW], [b, B - c, LOW], [a, B - c, LOW]], [0, 0, 1], tag);
      for (const e of [-1, 1]) face([[a, e * B, D], [b, e * B, D], [b, e * (B - c), LOW], [a, e * (B - c), LOW]], [0, e, 0.2], tag);
    }
    face([[B, -B, D], [B, B, D], [B - c, B, LOW], [B - c, -B, LOW]], [1, 0, 0.2], tag);
  }
  return done();
}

/** A strip: x from 0 to 1 along it, y from -1 to 1 across. */
function strip(T, steps, across) {
  const position = []; const index = [];
  for (let i = 0; i <= steps; i++) for (let j = 0; j <= across; j++) position.push(i / steps, (j / across) * 2 - 1, 0);
  const w = across + 1;
  for (let i = 0; i < steps; i++) for (let j = 0; j < across; j++) { const k = i * w + j; index.push(k, k + w, k + 1, k + 1, k + w, k + w + 1); }
  return geometryOf(T, { position }, index, ALL);
}

export function createLooseMeshes(env) {
  const { T, S, colours, rel, hash, atlas, camZ, middle, scale: K = 1, wide = 1, pale = 1, beat } = env;
  const {
    float, int, vec2, vec3, uniform, sin, cos, abs, exp, floor, fract, mod, max, min, mix, pow, dot, cross, normalize, length, select, step,
    varying, positionGeometry: g, normalGeometry: gn, cameraPosition, instanceIndex,
  } = S;
  const smoothstep = sstOf(S);
  const N = LOOSE.books;
  const data = new Float32Array(N * 2 * 4);
  const table = new T.DataTexture(data, N, 2, T.RGBAFormat, T.FloatType);
  table.minFilter = T.NearestFilter;
  table.magFilter = T.NearestFilter;
  table.needsUpdate = true;
  const U = { span: uniform(new T.Vector2()), turn: uniform(0), tight: uniform(0), run: uniform(0), word: uniform(0), big: uniform(1), t: env.time };
  const i = float(instanceIndex);
  const three = (k) => select(k.lessThan(0.36), colours.a, select(k.lessThan(0.7), colours.b, colours.accent));
  const gold = vec3(1, 0.7, 0.32);
  /** 0 before the lens to 1 a good way off: nothing covers the view. */
  const clear = (p) => smoothstep(3.2 * K, 9 * K, length(p.sub(cameraPosition)));
  const outAt = (a) => vec3(cos(a).mul(wide), sin(a), 0);
  /** Letter number `no` at `f` (0 to 1 across its room and up it): its body and the light round it. */
  const letter = (no, f) => {
    const at = floor(no.mul(26)).add(10).toVar();
    const inn = S.clamp(f, 0, 1);
    const d = S.texture(atlas, vec2(mod(at, 8).add(inn.x).div(8), float(5).sub(floor(at.div(8))).add(inn.y).div(6))).level(0).r.toVar();
    return vec2(smoothstep(0.47, 0.55, d), smoothstep(0.1, 0.55, d));
  };

  const wings = () => {
    const a = S.textureLoad(table, S.ivec2(int(instanceIndex), 0)).toVar();
    const b = S.textureLoad(table, S.ivec2(int(instanceIndex), 1)).toVar();
    const h = (k) => hash(i.add(3), 150 + k);
    const z = camZ.sub(a.z.mul(K)).toVar();
    const out = outAt(a.x).toVar();
    const round = vec3(sin(a.x).negate().mul(wide), cos(a.x), 0);
    const f = normalize(round.mul(b.x).add(out.mul(b.y)).add(vec3(0, 0, -1))).toVar();
    // a stroke of the wings on every beat, one book after another on down the place; with no beat they glide
    const ph = fract(beat.x.sub(a.z.mul(0.011)).sub(h(7).mul(0.1)).add(2)).toVar();
    const down = exp(ph.mul(-3.2)).mul(smoothstep(0, 0.12, ph)).toVar();
    const glides = step(0.66, h(23)); // one in three holds its wings out, and its leaves are lit instead
    const flap = mix(sin(U.t.mul(1.7).add(h(8).mul(20))).mul(0.18).add(0.3), down.mul(1.15).sub(0.12), beat.y.mul(0.85).add(0.1).mul(glides.oneMinus())).toVar();
    const tag = S.attribute('part', 'float');
    const side = select(tag.greaterThan(9.5), float(-1), float(1));
    const x = g.x;
    const th = flap.add(x.mul(x).mul(flap.sub(0.25).mul(-0.55))).add(0.12); // (its tips follow)
    const [ct, st] = [cos(th), sin(th)];
    // the open side to the middle, where the light is; some show their boards; a snare turns one about its own way
    const facing = out.mul(select(h(10).lessThan(0.3), float(1), float(-1)));
    const up0 = normalize(facing.sub(f.mul(dot(facing, f)))).toVar();
    const right0 = cross(f, up0).toVar();
    const [cr, sr] = [cos(b.z), sin(b.z)];
    const up = up0.mul(cr).add(right0.mul(sr)).toVar();
    const right = right0.mul(cr).sub(up0.mul(sr)).toVar();
    const put = (v) => right.mul(v.x).add(f.mul(v.y)).add(up.mul(v.z));
    const at = middle(z).add(out.mul(a.y.mul(K))).add(up.mul(down.mul(0.35).mul(beat.y).mul(glides.oneMinus()).mul(K))).toVar();
    const size = h(9).mul(0.6).add(1.3).mul(a.w).mul(env.share(z)).mul(clear(at)).mul(K).mul(U.big);
    const pos = at.add(put(vec3(x.mul(ct).sub(g.z.mul(st)).mul(side).mul(0.95), g.y.mul(0.78), x.mul(st).add(g.z.mul(ct)))).mul(size));
    const face = put(vec3(gn.x.mul(ct).sub(gn.z.mul(st)).mul(side), gn.y, gn.x.mul(st).add(gn.z.mul(ct)))).toVar();
    const Nw = varying(face, 'wingN');
    const P = varying(pos, 'wingAt');
    const Q = varying(vec3(x, g.y, mod(tag, 10)), 'wingQ');
    const Dye = varying(three(h(21)), 'wingD');
    // the lit ones take turns, half of them on each beat
    const lit = glides.mul(step(abs(mod(floor(h(24).mul(4)).sub(U.word), 2)), 0.5)).mul(exp(beat.x.mul(-2.6))).mul(beat.y);
    const M = varying(vec3(step(0.72, h(22)), i, lit), 'wingM');
    const Corner = env.corner(pos, 'wingC', face);
    return env.mesh({ name: 'loose-books', geometry: openBook(T), count: N, place: pos, side: T.DoubleSide, colour: () => {
      const p = P;
      const V = p.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      V.divAssign(dist);
      const near = smoothstep(40 * K, 8 * K, dist).toVar();
      const n0 = normalize(Nw).toVar();
      const n = n0.mul(select(dot(n0, V).greaterThan(0), float(-1), float(1))).toVar();
      const board = step(Q.z, 0.5).toVar();
      const open = step(abs(Q.z.sub(1)), 0.5).toVar();
      const grain = rel(Q.xy.mul(0.42).add(M.y.mul(0.137))).toVar();
      const hide = mix(Dye.mul(0.5), vec3(0.2, 0.07, 0.035), M.x).mul(grain.x.mul(0.8).add(0.55));
      // the boards: a gilt frame, corners and a boss in the middle
      const q = vec2(abs(Q.x.sub(0.52)).div(0.5), abs(Q.y).div(1.02)).toVar();
      const e = max(q.x, q.y).toVar();
      const heart = length(vec2(q.x, q.y.mul(1.4))).toVar();
      const frame = smoothstep(0.035, 0.015, abs(e.sub(0.83))).add(smoothstep(0.02, 0.008, abs(e.sub(0.75)))).add(step(1.74, q.x.add(q.y)).mul(step(0.86, e)));
      const boss = smoothstep(0.05, 0.02, abs(heart.sub(0.36))).add(smoothstep(0.16, 0.12, heart));
      const gilt = min(frame.add(boss), 1).mul(board).mul(grain.x.mul(0.4).add(0.6)).toVar();
      // the leaves: lines of print, dark in the gutter
      const y = Q.y.mul(11).toVar();
      const print = float(0).toVar();
      S.If(near.mul(open).greaterThan(0.02), () => {
        const w = hash(floor(Q.x.mul(11).add(floor(y).mul(5.3)).add(40)).add(floor(y).mul(17)).add(M.y), 112);
        print.assign(smoothstep(0.3, 0.4, fract(y)).mul(smoothstep(0.78, 0.68, fract(y))).mul(step(0.24, w)).mul(smoothstep(0.14, 0.18, Q.x)).mul(smoothstep(0.86, 0.82, Q.x)).mul(smoothstep(0.84, 0.8, abs(Q.y))).mul(near));
      });
      const paper = mix(vec3(0.86, 0.77, 0.6), Dye, 0.26).mul(pale).mul(mix(sin(Q.x.mul(120)).mul(near).mul(0.1).add(0.8), float(1), open)).mul(print.mul(0.7).oneMinus());
      const alb = mix(paper, hide, board).toVar();
      return env.shade({
        p, n, V, dist, alb: alb.mul(gilt.oneMinus()), rough: mix(float(0.62), float(0.3), gilt), f0: mix(vec3(0.045), gold.mul(0.85), gilt),
        ao: mix(smoothstep(0, 0.22, Q.x).mul(0.7).add(0.3), float(1), board), thru: paper.mul(0.35).mul(board.oneMinus()), corner: Corner,
        // a light of its own comes out of the fold
        emit: alb.mul(mix(float(0.2), float(0.1), board)).add(Dye.mul(gilt.mul(0.4).add(exp(Q.x.mul(-4.5)).mul(open).mul(0.55)))).add(mix(Dye, vec3(1, 0.93, 0.8), 0.25).mul(exp(Q.x.mul(-2)).mul(2.4)).mul(print.mul(0.8).oneMinus()).mul(open).mul(M.z)),
      });
    } });
  };

  const ink = () => {
    const long = LONG * K;
    const one = long / STEPS;
    const at = (z, w) => {
      const d = z.sub(camZ).negate().div(K).toVar(); // ahead, in the tower's units
      const zK = z.div(K).toVar();
      const wind = mix(float(0.052), float(0.085), U.tight);
      const a = zK.mul(-0.052).sub(d.mul(wind.sub(0.052))).add(i.mul(TAU / LOOSE.ribbons)).add(U.turn).add(sin(zK.mul(0.037).add(i.mul(2.1)).add(U.t.mul(0.21))).mul(mix(float(0.7), float(0.15), U.tight)));
      const r = mix(sin(zK.mul(0.061).add(i.mul(1.7)).sub(U.t.mul(0.33))).mul(1.4).add(6.9), float(4.3), U.tight);
      const level = env.heard(i.mul(0.3).add(0.1), d).max(0);
      const ends = smoothstep(U.span.x.sub(0.02), U.span.x.add(0.1), d.add(6).div(LONG)).mul(smoothstep(U.span.y.add(0.02), U.span.y.sub(0.1), d.add(6).div(LONG)));
      const tw = zK.mul(0.085).add(i).add(U.t.mul(0.32));
      const out = outAt(a); const round = vec3(sin(a).negate().mul(wide), cos(a), 0);
      const mid = middle(z).add(out.mul(r.mul(K))).toVar();
      const broad = level.mul(1.1).add(0.62).mul(ends).mul(env.share(z)).mul(clear(mid));
      return mid.add(round.mul(cos(tw)).add(out.mul(sin(tw))).mul(w.mul(broad).mul(K)));
    };
    const z = floor(camZ.div(one)).mul(one).add(6 * K).sub(g.x.mul(long)).toVar();
    const c = at(z, g.y).toVar();
    const pos = c;
    const P = varying(pos, 'inkAt');
    const face = cross(at(z.sub(0.5 * K), g.y).sub(c), at(z, g.y.add(0.1)).sub(c)).toVar();
    const Nn = varying(face, 'inkN');
    const Q = varying(vec3(z.div(K), g.y, i), 'inkQ');
    const Dye = varying(three(i.add(0.5).div(LOOSE.ribbons)), 'inkD');
    const Broad = varying(env.heard(i.mul(0.3).add(0.1), camZ.sub(z).div(K)).max(0).mul(1.1).add(0.62), 'inkB');
    const Corner = env.corner(pos, 'inkC', face.div(max(length(face), 1e-5))); // (no length where a ribbon thins to nothing)
    return env.mesh({ name: 'loose-ink', geometry: strip(T, STEPS, 6), count: LOOSE.ribbons, place: pos, side: T.DoubleSide, colour: () => {
      const p = P;
      const V = p.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      V.divAssign(dist);
      const id = floor(Q.z.add(0.5)).toVar();
      const n0 = normalize(Nn).toVar();
      const seen = select(dot(n0, V).greaterThan(0), float(-1), float(1)).toVar();
      const ripple = rel(vec2(Q.x.mul(0.03).add(U.t.mul(0.03)), Q.y.mul(0.12).add(id.mul(0.3)))).toVar();
      // its edges are torn, as ink runs
      const torn = abs(Q.y).add(ripple.x.sub(0.5).mul(0.9)).toVar();
      S.Discard(torn.greaterThan(0.88));
      const n = normalize(n0.mul(seen).add(vec3(ripple.y, ripple.z, 0).mul(0.35))).toVar();
      const rim = smoothstep(0.55, 0.88, torn);
      const fres = pow(float(1).sub(max(dot(n, V).negate(), 0)), 3);
      // the writing: it runs along the ribbon a step on every beat, and a word in four is lit
      const write = vec3(0).toVar();
      if (atlas) {
        const s = Q.x.mul(LETTERS).mul(seen.negate()).add(U.run).toVar(); // (to be read from either side)
        const no = floor(s).toVar();
        const v = Q.y.mul(Broad).mul(LETTERS / 1.5).mul(1.15).add(0.5).toVar();
        const word = floor(no.div(6)).toVar();
        const there = step(0.5, mod(no, 6)).mul(step(0, v)).mul(step(v, 1)).mul(smoothstep(46 * K, 24 * K, dist)).toVar();
        S.If(there.greaterThan(0.02), () => {
          const l = letter(hash(no.add(id.mul(37)), 190), vec2(fract(s), v)).toVar();
          const mine = step(abs(mod(word.add(id), 4).sub(U.word)), 0.5);
          const lit = mine.mul(exp(beat.x.mul(-2.6))).mul(beat.y).toVar();
          write.assign(mix(Dye, vec3(1), 0.35).mul(l.x).mul(lit.mul(3.6).add(0.7)).add(Dye.mul(l.y).mul(lit.mul(1.6).add(0.2))).mul(there));
        });
      }
      return env.shade({
        p, n, V, dist, alb: Dye.mul(0.05).add(0.004), rough: float(0.2), f0: vec3(0.06), ao: float(1), thru: Dye.mul(rim).mul(0.7), corner: Corner, gloss: float(1.5),
        emit: Dye.mul(rim.mul(0.5).add(fres.mul(0.4)).add(0.03)).add(write),
      });
    } });
  };

  const books = wings();
  const ribbons = ink();
  return {
    objects: [books, ribbons],
    table,
    update(loose, shown = true) {
      const I = loose.ink;
      const flies = shown && loose.k.wings > 0;
      draws(books, flies);
      draws(ribbons, shown && loose.k.ink > 0);
      if (flies) {
        data.set(loose.a, 0);
        data.set(loose.b, N * 4);
        table.needsUpdate = true;
      }
      U.span.value.set(I.from, I.to);
      U.turn.value = I.turn;
      U.tight.value = I.tight;
      U.run.value = I.run % 4096;
      U.word.value = I.word;
      U.big.value = loose.big;
    },
  };
}
