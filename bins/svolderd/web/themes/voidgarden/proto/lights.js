/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Light that stands in a drawn place (`lights:<idea>-<form>`): bars, frames and panels set into what the place is
// built of. Where they may stand is the place's (./lights-places.js), how they stand, how they move and which of them burn is the
// music's (./lights-forms.js); this file draws them, throws their light on the place and lays their picture in its water.
//
//   createLand(kit, P, name, seed, asked), createRoom(kit, name, forms, mood, seed, asked)   the light in a land, in a room; null where the place has no part for it
//   createThrown(kit)          the light they throw on a lit point of the place, one for all the lights of a place: `{ P, X, C, burning, light }`
//   createLights(host, asked, thrown)  -> `{ objects, light(m), update(ctx, frame, s, play), hold(beat), beat, said, warm(), rest(), dispose() }`
//     host    what differs between a land and a room (./lights-host.js)
//     light   what they add to a lit point of a land (`kit.light` asks); a room's own lamps carry it there (`host.lamp`)
//     hold    keeps the figure at a beat (null: it runs with the music); `said` what is on show, for the checks
//     play    a light that comes and goes (./lights-live.js): `{ b, one, beats, cut }`, its own beat, the beat of the frame's bar it began on, how long it is on, how far it is cut short.
//             Left out it stands for good
//     warm    draws one of each far under everything: what draws them is then made; `rest` draws nothing
//
// Everything is made of two things. A stroke is a line of light from one place to another, straight or in a bow; a frame is a closed
// row of them. A sheet is a flat piece with an outline. Each has one of the materials below, so what burns is always the place's own:
//   (a light of all ideas has `ray` and `veil`, which every open place can wear)
//   strokes   `glass` a tube in metal sockets, `seam` light out of a gap in the stone, `ice` light inside something clear, `wire` a string
//             that shakes, `stem` something grown with light running up it
//             `ray` a hard line of light, or a beam of it in haze
//   sheets    `slab` a wall lit from its foot, `ice` a plate lit from behind, `glass` a leaded window, `fall` water with light behind
//             it, `slats` light between boards, `veil` a cloth of light
// What burns is never one even colour: on the hit the light enters at the foot of a thing and runs through it, one colour behind the front and the next before it, and a sheet that can
// bend leans, sways and springs with it.
//
// It is made to be cheap: nothing here is drawn where no light is, what is lit reads four lights whatever burns (each the middle and the
// length of a group of them), and the water shows the strokes themselves, drawn a second time upside down on its surface.

import { hueGap, oklchLinear, oklchOf } from '../palette.js';
import { GROUPS, createThrown } from './lights-answer.js';
import { COME, createShow, shownOf, stepsBack } from './lights-forms.js';
import { patternOf, plays } from '../tsl/pattern.js';
import { landHost, roomHost } from './lights-host.js';
import { clamp, frac, lerp, mod } from '../num.js';
import { sstOf } from '../tsl/lib.js';
import { ALL, geometryOf } from '../shapes.js';

export { EXTRA } from './lights-host.js';
export { GROUPS, createThrown } from './lights-answer.js';

export const STROKES = 120;
export const SHEETS = 26;

const rgb = [0, 0, 0];
/** Colour `out` from lightness, chroma and hue. */
export const setLch = (out, L, C, h) => { oklchLinear(L, C, h, rgb); return out.setRGB(rgb[0], rgb[1], rgb[2]); };

/** The scene's three bright colours as voices: the fullest of them, the one that stands farthest from it, and the third. A dark one is lifted until
 * it can glow; what is pale takes colour, and what has none a hue beside the first one's: no light of these burns white. `sets` gets the three as `[L, C, h]`. */
export function voicesOf(T, colours, out, sets) {
  colours.forEach((c, i) => { const [L, C, h] = oklchOf(`#${c.getHexString(T.SRGBColorSpace)}`); sets[i][0] = L; sets[i][1] = C; sets[i][2] = h; });
  sets.sort((a, b) => b[1] - a[1]);
  const far = (a, b) => (hueGap(a[2], b[2]) / 90) * Math.min(1, Math.min(a[1], b[1]) / 0.08) + Math.abs(a[0] - b[0]) * 1.6;
  if (far(sets[0], sets[2]) > far(sets[0], sets[1])) [sets[1], sets[2]] = [sets[2], sets[1]];
  sets.forEach((s, i) => {
    if (s[1] < 0.03 && i) s[2] = sets[0][2] + (i === 1 ? 40 : -40);
    s[0] = clamp(s[0], 0.6, 0.8);
    s[1] = clamp(s[1] * 1.2, 0.135, 0.24);
    setLch(out[i], ...s);
  });
  return out;
}

/** The ribbon a stroke is drawn on: across -1 to 1, along 0 to 1, and which end it reaches over. */
function ribbon(T, rows) {
  const pos = [];
  const index = [];
  const list = [[0, -1], ...Array.from({ length: rows + 1 }, (_, i) => [i / rows, 0]), [1, 1]];
  list.forEach(([t, e], j) => {
    pos.push(-1, t, e, 1, t, e);
    if (j) { const a = (j - 1) * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  });
  return geometryOf(T, { position: pos }, index, ALL);
}

/** The outlines a sheet is cut to, by its columns and rows: `x` (-1 to 1) of a column, or `at(v)` the left and the right end at the height `v` (0 to 1), and `how` a column ends above: 0 straight,
 * over 0 the number of a place of a broken edge, -1 on the round of an arch (`top` then its sine). */
const even = (n) => Array.from({ length: n + 1 }, (_, i) => ({ x: (i / n) * 2 - 1, how: 0, top: 1 }));
const along = (pts) => (v) => { const y = v * 2 - 1; for (let i = 1; i < pts.length; i++) if (y <= pts[i][1]) { const [a, b] = [pts[i - 1], pts[i]]; return a[0] + ((b[0] - a[0]) * (y - a[1])) / Math.max(b[1] - a[1], 1e-6); } return pts[pts.length - 1][0]; };
const [SHARD_L, SHARD_R] = [along([[-1, -1], [-1, -0.4], [-0.62, 0.3], [-0.12, 0.9], [0.2, 1]]), along([[1, -1], [0.94, -0.15], [0.5, 0.62], [0.2, 1]])];
const OUTLINES = {
  square: { columns: even(7) },
  shard: { columns: even(7), at: (v) => [SHARD_L(v), SHARD_R(v)] },
  broken: { columns: [[1, 1], [0.58, 1], [0.55, 2], [0.2, 2], [0.17, 3], [-0.3, 3], [-0.33, 4], [-0.68, 4], [-0.71, 5], [-1, 5]].reverse().map(([x, how]) => ({ x, how, top: 1 })) },
  arched: { columns: Array.from({ length: 13 }, (_, i) => ({ x: -Math.cos((i / 12) * Math.PI), how: -1, top: Math.sin((i / 12) * Math.PI) })) },
};
const ROWS = 14;
/** A body with the outline `of`, fine enough to bend, its edges bevelled (`thin`: a cloth, one face alone): `position` (x, the top of its column, and -1 to 1 through it), `aIn` how far an
 * edge is drawn in (0 or 1), how its column ends above and how high it is, 0 to 1. */
function bodyOf(T, { columns, at = null }, thin = false) {
  const pos = [];
  const nor = [];
  const ain = [];
  const index = [];
  const put = ({ x, top, how, v }, z, n, inn) => { pos.push(x, top, z); nor.push(...n); ain.push(inn, how, v); return pos.length / 3 - 1; };
  const m = columns.length;
  const spot = (i, j) => { const c = columns[i]; const v = j / ROWS; const ends = at?.(v); return { ...c, v, x: ends ? ends[0] + ((ends[1] - ends[0]) * (c.x + 1)) / 2 : c.x }; };
  for (const s of thin ? [1] : [1, -1]) {
    const grid = Array.from({ length: ROWS + 1 }, (_, j) => columns.map((_c, i) => put(spot(i, j), s, [0, 0, s], 1)));
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < m - 1; i++) { const [a, b, c, d] = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]; index.push(...(s > 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c])); }
  }
  if (!thin) {
    const h = Math.SQRT1_2;
    const e = 0.7; // where the side begins, of its half thickness
    const edge = [];
    for (let i = 0; i < m; i++) edge.push(spot(i, 0));
    for (let j = 1; j <= ROWS; j++) edge.push(spot(m - 1, j));
    for (let i = m - 2; i >= 0; i--) edge.push(spot(i, ROWS));
    for (let j = ROWS - 1; j >= 1; j--) edge.push(spot(0, j));
    const flat = ({ x, top, how, v }) => [x, how < 0 ? -1 + (1 + top) * v : 2 * v - 1];
    for (let i = 0; i < edge.length; i++) {
      const [p, q] = [edge[i], edge[(i + 1) % edge.length]];
      const [a, b] = [flat(p), flat(q)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 1e-6) continue;
      const [nx, ny] = [(b[1] - a[1]) / l, (a[0] - b[0]) / l];
      for (const [z0, i0, z1, i1, n] of [[1, 1, e, 0, [nx * h, ny * h, h]], [e, 0, -e, 0, [nx, ny, 0]], [-e, 0, -1, 1, [nx * h, ny * h, -h]]]) {
        const c = [put(p, z0, n, i0), put(p, z1, n, i1), put(q, z1, n, i1), put(q, z0, n, i0)];
        index.push(c[0], c[1], c[2], c[0], c[2], c[3]);
      }
    }
  }
  return geometryOf(T, { position: pos, normal: nor, aIn: [ain, 3] }, index, ALL);
}

/** How a sheet of each material moves where its style says nothing: stone, lead and wood stand, the rest gives. */
const GIVES = {
  slab: {}, glass: {}, slats: {},
  ice: { curl: 0.2, sway: 0.05, twist: 0.5, cup: 0.5, give: 1 }, petal: { curl: 0.14, sway: 0.06, twist: 0.12, cup: 0.35, give: 1 },
  fall: { sway: 0.03, give: 0.4 }, veil: { give: 1 },
};
/** The light runs from the foot of a thing to its other end in so much of a beat. */
const RUNS = 0.32;

export function createLights(host, asked, thrown = createThrown(host.kit)) {
  const { kit } = host;
  const { S, T, lib, u } = kit;
  const {
    Fn, float, vec2, vec3, vec4, attribute, positionGeometry, normalGeometry, varying, mix, max, min, abs, sin, exp, sqrt, pow, floor, fract, dot, cross, normalize, length, cameraPosition, uniform,
  } = S;
  const sst = sstOf(S);
  const time = u.time;
  const PX = uniform(0.0015);
  /** The light behind a thing that rests: a warm or a cold white, never a grey (`rest`). */
  const REST = uniform(new T.Color(1, 1, 1));
  const n1 = (x, y) => host.noise(vec2(x, y));

  if (plays('lights')) host.pattern = patternOf(host.kit.ctx);
  const show = createShow(host, asked);
  if (!show) return null;
  const { style } = show;
  /** The height of the water it stands in, or null; a light for every place may find some. */
  const level = show.level || asked?.all ? uniform(0) : null;
  const GLOW = uniform(style.glow);
  const SOFT = uniform(0);
  const KNOT = uniform(0);
  // how a sheet bends: over, to and fro, round itself, hollow; and how it is cut and held: a blade, hanging, one cloth, bowed
  const BENDS = uniform(new T.Vector4());
  const HELD = uniform(new T.Vector4());
  const GIVE = uniform(0);
  const LINES = uniform(0);
  const objects = [];
  const count = {};

  const table = (g, name, n) => {
    const a = new T.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    a.setUsage(T.DynamicDrawUsage);
    g.setAttribute(name, a);
    return a;
  };
  /** `over`: its own light on what is behind it, of which it takes a share (the colour is already weighed). */
  const material = (name, { additive = false, transparent = false, over = false } = {}) => {
    const m = new T.MeshBasicNodeMaterial();
    m.name = `lights-${name}`;
    m.side = T.DoubleSide;
    m.transparent = transparent || additive;
    m.depthWrite = !additive;
    if (additive) m.blending = T.AdditiveBlending;
    if (over) { m.transparent = true; m.premultipliedAlpha = true; m.depthWrite = false; }
    m.forceSinglePass = true;
    return m;
  };
  const add = (geometry, m, order) => {
    const mesh = new T.Mesh(geometry, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    mesh.name = m.name;
    mesh.count = 0;
    objects.push(mesh);
    return mesh;
  };
  /** Where the eye meets the water (at `level`) on its way to the place `p` under it. */
  const onWater = (p) => cameraPosition.add(p.sub(cameraPosition).mul(level.add(0.03).sub(cameraPosition.y).div(min(p.y.sub(cameraPosition.y), -0.05))));

  /** The light in a thing at the share `t` of its way from the foot, `since` beats after its hit: `a` behind the front that runs up it, `b` still before it. */
  const flow = (a, b, t, since) => {
    const head = since.div(RUNS).toVar();
    const front = exp(t.sub(head).mul(4.6).pow2().negate()).mul(sst(1.7, 0.9, head)).toVar();
    const c = mix(b, a, sst(-0.12, 0.42, head.sub(t))).toVar();
    const l = dot(c, vec3(0.3, 0.55, 0.15));
    // (the front is nearly white, and what it has passed is a little less full than what it brings)
    return mix(c, c.mul(0.35).add(l.mul(0.95)), front.mul(0.6)).mul(front.mul(1.1).add(0.92));
  };

  // ------------------------------------------------------------------ the strokes
  const strokes = ribbon(T, 14);
  const sA = table(strokes, 'lA', STROKES); // one end, the radius
  const sB = table(strokes, 'lB', STROKES); // the other, its own number and which piece of a longer thing it is
  const sM = table(strokes, 'lM', STROKES); // the bow at its middle, how much of it burns
  const sC = table(strokes, 'lC', STROKES); // its light, what is seen of it at rest
  const sD = table(strokes, 'lD', STROKES); // the light before its front, the beats since its hit
  const A = attribute('lA', 'vec4');
  const B = attribute('lB', 'vec4');
  const M = attribute('lM', 'vec4');
  const C = attribute('lC', 'vec4');
  const D = attribute('lD', 'vec4');
  /** The ribbon's place and what a pixel of it needs. `wide`: metres of glow round it; `mirror`: its picture on the water. */
  const ribbonOf = (tag, { wide = 0, mirror = false } = {}) => {
    const x = positionGeometry.x;
    const t = positionGeometry.y;
    const e = positionGeometry.z;
    const over = (p) => (mirror ? vec3(p.x, level.mul(2).sub(p.y), p.z) : p);
    const down = (v) => (mirror ? vec3(v.x, v.y.negate(), v.z) : v);
    const middle = over(mix(A.xyz, B.xyz, t).add(M.xyz.mul(t.mul(float(1).sub(t)).mul(4))));
    const dist0 = length(middle.sub(cameraPosition));
    // (it swells with the hit)
    // (a beam opens on its way)
    const r0 = max(A.w.mul(style.stroke === 'ray' ? mix(float(1), mix(0.5, 2.1, t), SOFT) : 1).mul(exp(D.w.mul(-7)).mul(style.swell ?? 0.45).add(1)), dist0.mul(PX).mul(0.75));
    const half0 = r0.mul(style.stroke === 'ray' && !wide && !mirror ? SOFT.mul(1.5).add(1) : 1).add(wide ? min(M.w.mul(4), 1).mul(GLOW) : mirror ? r0.mul(0.6).add(dist0.mul(PX)) : dist0.mul(PX))
      // (a beam is its own glow: only its foot has some, and no more of it is drawn)
      .mul(wide && style.stroke === 'ray' ? mix(float(1), sst(0.42, 0.3, t), SOFT) : 1);
    const place = Fn(() => {
      const c = middle.toVar();
      const dir = normalize(down(B.xyz.sub(A.xyz).add(M.xyz.mul(float(1).sub(t.mul(2)).mul(4))))).toVar();
      const V = normalize(c.sub(cameraPosition)).toVar();
      const across = normalize(cross(dir, V).add(vec3(1e-5, 0, 0))).toVar();
      if (style.stroke === 'wire') c.addAssign(across.mul(sin(t.mul(Math.PI)).mul(sin(time.mul(61).add(fract(B.w).mul(9)).add(t.mul(3)))).mul(M.w).mul(0.05)));
      const half = half0.toVar();
      const p = c.add(dir.mul(e).mul(half)).add(across.mul(x).mul(half)).toVar();
      // the glow stands a little nearer than what makes it, so that a wall beside it does not cut it in a line
      if (wide) p.subAssign(V.mul(min(GLOW.mul(0.7), dist0.mul(0.2))));
      if (mirror) p.assign(onWater(p));
      return p;
    })();
    const flat = length(B.xyz.sub(A.xyz));
    const long = flat.add(dot(M.xyz, M.xyz).mul(2.67).div(max(flat, 0.01)));
    return {
      place,
      at: varying(place, `${tag}At`),
      q: varying(vec4(x.mul(half0), t.mul(long).add(e.mul(half0)), long, r0), `${tag}Q`),
      c: varying(C, `${tag}C`),
      d: varying(D, `${tag}D`),
      m: varying(vec4(M.w, fract(B.w).div(0.98), A.w.div(r0).min(1), 0), `${tag}M`),
      /** Where it is on the way of the whole thing: the piece's first place and how much of the way it is. */
      piece: varying(vec2(floor(B.w.div(64)).div(63), floor(B.w).mod(64).div(63)), `${tag}P`),
    };
  };
  /** How far a pixel is from the stroke's middle line, its ends round. */
  const awayOf = (q) => length(vec2(q.x, q.y.sub(S.clamp(q.y, 0, q.z))));

  {
    const { place, at, q, c, d, m, piece } = ribbonOf('ls');
    const haze = host.haze(place, 'ls');
    const mat = material('strokes', style.stroke === 'ray' ? { over: true } : { transparent: true });
    mat.positionNode = place;
    const skyOf = (d) => host.sky(d, at);
    mat.colorNode = Fn(() => {
      const V = at.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const near = sst(40, 8, dist).toVar();
      const r = q.w.toVar();
      const s = q.y.toVar();
      const away = awayOf(q).toVar();
      const soft = dist.mul(PX).toVar();
      const v = S.clamp(q.x.div(r), -1, 1).toVar();
      const h = sqrt(max(float(1).sub(v.mul(v)), 0)).toVar();
      const lit = m.x.toVar();
      const own = m.y.toVar();
      const light = flow(c.xyz, d.xyz, S.clamp(s.div(q.z), 0, 1).mul(piece.y).add(piece.x), d.w).toVar();
      // a stem grows thinner toward its tip
      const slim = style.stroke === 'stem' ? r.mul(s.div(q.z).mul(-0.62).add(1)).toVar() : r;
      const alpha = S.saturate(float(0.5).sub(away.sub(slim).div(soft))).toVar();
      const col = vec3(0).toVar();
      const lum = dot(light, vec3(0.3, 0.55, 0.15)).toVar();
      /** The light's own colour, a little paler where it is thickest. */
      const hot = (k) => mix(light, light.mul(0.55).add(lum.mul(0.75)), k);
      if (style.stroke === 'glass' || style.stroke === 'stem') {
        const cap = min(r.mul(2.4), q.z.mul(0.12)).toVar();
        // (a longer thing has its two ends, not each of its pieces)
        const end = min(S.select(piece.x.lessThan(0.008), s, float(99)), S.select(piece.x.add(piece.y).greaterThan(0.985), q.z.sub(s), float(99))).toVar();
        // the glass: brightest along its middle; out, it keeps a thread of light and the sky on its flanks
        const thread = exp(v.mul(v).mul(-34)).mul(c.w);
        const flank = pow(float(1).sub(h), 3);
        const grain = n1(s.mul(1.3).add(own.mul(31)), own.mul(17)).mul(0.22).add(0.89);
        if (style.stroke === 'glass') {
          col.assign(vec3(0.012).add(skyOf(vd).mul(flank.mul(0.5).add(0.03))).add(REST.mul(thread).mul(0.5)));
          col.addAssign(hot(h.mul(h).mul(0.9)).mul(h.mul(1.15).add(0.35)).mul(grain));
          // its joints, and the sockets it stands in
          const joint = S.select(piece.y.greaterThan(0.985), sst(0.02, 0.05, abs(fract(s.div(2.1).add(own)).sub(0.5)).mul(2.1)), float(1)).toVar();
          col.mulAssign(mix(float(1), joint.mul(0.6).add(0.4), near));
          const metal = vec3(0.05).add(skyOf(normalize(vec3(v, h.mul(0.6).add(0.2), 0.3))).mul(pow(h, 6).mul(0.55).add(pow(float(1).sub(min(abs(v.add(0.45)), 1)), 8).mul(0.8)).add(0.06)));
          const socket = sst(cap.add(soft), cap, end).toVar();
          const rib = sst(0.25, 0.4, abs(fract(end.div(max(cap, 0.01)).mul(3)).sub(0.5))).mul(near).mul(0.6);
          col.assign(mix(col, metal.mul(float(1).sub(rib)).add(light.mul(sst(cap, cap.mul(0.4), end).oneMinus()).mul(0.12)), socket));
        } else {
          // light runs up inside it, in drops
          const run = fract(s.mul(0.17).sub(time.mul(0.55)).add(own.mul(7))).toVar();
          const drops = exp(run.mul(-5)).add(exp(run.oneMinus().mul(-16))).toVar();
          const node = exp(abs(fract(s.div(1.7).add(own)).sub(0.5)).mul(-22)).toVar();
          col.assign(skyOf(vd).mul(flank.mul(0.3).add(0.03)).add(REST.mul(thread).mul(0.25)));
          col.addAssign(hot(h.mul(0.6)).mul(h.mul(0.7).add(0.2)).mul(drops.mul(1.35).add(0.24)).mul(grain).mul(node.mul(1.1).add(0.9)));
          alpha.mulAssign(sst(0, 0.6, end).mul(0.7).add(0.3));
        }
      } else if (style.stroke === 'seam') {
        // a gap in the stone: its two edges wander apart and together and close toward its ends; the light is deep in it
        const wob = n1(s.mul(0.9).add(own.mul(53)), own.mul(11)).toVar();
        const fine = n1(s.mul(4.3).add(own.mul(19)), own.mul(5).add(3)).toVar();
        const gap = sst(0, 0.16, s.div(q.z)).mul(sst(1, 0.84, s.div(q.z))).mul(wob.mul(0.75).add(fine.mul(0.35)).add(0.12)).mul(r).toVar();
        const side = abs(q.x.sub(fine.sub(0.5).mul(r).mul(0.5))).toVar();
        const depth = S.saturate(side.div(max(gap, 1e-3))).toVar();
        const on = S.saturate(lit.mul(2).add(c.w)).toVar();
        alpha.assign(S.saturate(float(0.5).sub(side.sub(gap).div(max(soft, r.mul(0.08))))).mul(on));
        col.assign(hot(depth.oneMinus().mul(0.85)).mul(depth.mul(depth).oneMinus().mul(1.25).add(0.25)).add(REST.mul(c.w).mul(0.10).mul(depth.oneMinus())));
      } else if (style.stroke === 'ice') {
        // light inside something clear: it is broken at every crack and leaves the edge last
        const crack = n1(s.mul(0.7).add(q.x.mul(1.6)).add(own.mul(23)), s.mul(-0.35).add(q.x.mul(2.4)).add(own)).toVar();
        const facet = sst(0.02, 0.2, abs(crack.sub(0.5))).toVar();
        const body = h.mul(0.8).add(0.35);
        const cloud = n1(s.mul(0.33).add(own.mul(3)), q.x.mul(0.8).add(own.mul(40))).toVar();
        col.assign(hot(facet.oneMinus().mul(0.45)).mul(body).mul(facet.mul(0.5).add(cloud.mul(0.7)).add(0.3)));
        col.addAssign(skyOf(vd).mul(pow(h.oneMinus(), 2).mul(0.6).add(facet.oneMinus().mul(0.12)).add(0.05)).mul(c.w.mul(0.7).add(0.3)));
        const taper = sst(0, 0.3, s.div(q.z)).mul(sst(1, 0.75, s.div(q.z))).mul(0.6).add(0.4);
        // (out, it is clear but for its flanks and its cracks)
        const full = S.saturate(max(lum.mul(1.6), pow(h.oneMinus(), 2).mul(0.75).add(facet.oneMinus().mul(0.25)).add(0.3)));
        alpha.assign(S.saturate(float(0.5).sub(away.sub(r.mul(taper)).div(max(soft, r.mul(0.05))))).mul(full).mul(0.94));
      } else if (style.stroke === 'ray') {
        // a line of light with a core that is nearly white, or a beam that is thickest at its foot, with what floats in it
        const t = S.clamp(s.div(q.z), 0, 1).toVar();
        const wide = q.x.div(r).toVar();
        const dust = n1(s.mul(0.14).sub(time.mul(0.35)).add(own.mul(31)), wide.mul(0.7).add(own.mul(17))).mul(0.8).add(n1(s.mul(0.5).sub(time.mul(0.9)), wide.mul(1.6).add(own.mul(9))).mul(0.45)).add(0.35);
        const beam = exp(wide.mul(wide).mul(-1.25)).mul(sst(2.5, 1.7, abs(wide))).mul(sst(0, 0.05, t)).mul(pow(t.oneMinus(), 1.35).mul(0.95).add(0.05)).mul(sst(1, 0.72, t)).mul(dust).toVar();
        const core = exp(wide.mul(wide).mul(-9)).mul(sst(1, 0.4, t)).toVar();
        // (a knot at either end: a star of a constellation, or the marks along a column)
        const end = exp(min(s, q.z.sub(s)).max(0).mul(-3.2)).mul(S.step(0.5, KNOT)).mul(S.step(KNOT, 1.5)).toVar();
        const marks = mix(float(1), sst(0.3, 0.42, abs(fract(s.mul(1.1).sub(time.mul(1.4)).add(own.mul(5))).sub(0.5)).mul(2)).mul(0.85).add(0.15), S.step(1.5, KNOT));
        const lineA = alpha.mul(h.mul(0.55).add(0.45)).mul(marks).toVar();
        const lineC = hot(h.mul(h).mul(0.95)).mul(h.mul(1.1).add(0.35)).mul(end.mul(2.4).add(1)).add(REST.mul(c.w).mul(0.05).mul(h)).mul(lineA);
        const beamC = hot(core.mul(0.65)).mul(core.mul(0.8).add(1)).add(REST.mul(c.w).mul(0.008)).mul(beam);
        col.assign(mix(lineC, beamC, SOFT));
        alpha.assign(mix(lineA.mul(S.saturate(lum.mul(2.2).add(c.w.mul(0.12)))), beam.mul(S.saturate(lum.mul(1.1))).mul(0.5), SOFT));
        // (weighed already: what is thinner than a pixel is paler, and so is what lies far in the haze)
        col.mulAssign(m.z.mul(0.85).add(0.15));
      } else {
        // a string: a hard bright line, bronze when it is still
        const wound = sin(s.mul(90)).mul(0.25).mul(near).add(1);
        col.assign(skyOf(normalize(vec3(v, h, 0.2))).mul(pow(h, 4).mul(0.5).add(0.05)).mul(vec3(1, 0.82, 0.55)).mul(wound).mul(c.w));
        col.addAssign(hot(h).mul(1.5));
      }
      // thinner than a pixel: paler instead
      alpha.mulAssign(m.z.mul(0.85).add(0.15));
      if (style.stroke !== 'ray') S.Discard(alpha.lessThan(0.004));
      return style.stroke === 'ray' ? host.sealOver(col, alpha, haze, dist) : host.seal(col, at, V, dist, alpha, haze);
    })();
    count.body = add(strokes, mat, 7);
  }

  {
    // the light in the air close round each
    const wide = style.glow;
    const { place, at, q, c, d: d2, m, piece } = ribbonOf('lg', { wide });
    const mat = material('glow', { additive: true });
    mat.positionNode = place;
    mat.colorNode = Fn(() => {
      const dist = length(at.sub(cameraPosition)).toVar();
      const d = max(awayOf(q).sub(q.w), 0).toVar();
      const v = exp(d.div(GLOW.mul(-0.16))).mul(0.34).add(exp(d.div(GLOW.mul(-0.42))).mul(0.13)).mul(S.saturate(float(1).sub(d.div(GLOW)).div(0.6))).toVar();
      // what grows has no end the eye finds: its light is lost toward the ground and the tip
      if (style.stroke === 'stem') v.mulAssign(sst(0, wide * 1.6, q.y).mul(sst(0, wide * 1.6, q.z.sub(q.y))).mul(0.9).add(0.1).mul(sst(-0.6 * wide, 0, min(q.y, q.z.sub(q.y)))));
      if (style.stroke === 'ray') v.mulAssign(mix(float(1), sst(0.25, 0, q.y.div(q.z)).mul(0.5), SOFT));
      return vec4(flow(c.xyz, d2.xyz, S.clamp(q.y.div(q.z), 0, 1).mul(piece.y).add(piece.x), d2.w).mul(v).mul(m.z).mul(host.veil(dist)).mul(sst(1.5, 9, dist)), 1);
    })();
    count.glow = add(strokes, mat, 31);
  }

  if (level !== null) {
    const { place, at, q, c, m } = ribbonOf('lw', { mirror: true });
    const mat = material('mirror', { additive: true });
    mat.positionNode = place;
    mat.colorNode = Fn(() => {
      const V = at.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const down = S.saturate(V.y.negate().div(dist)).toVar();
      // the ripple draws it out and breaks it
      const w = n1(at.x.mul(0.8).add(time.mul(0.35)), at.z.mul(0.28).sub(time.mul(0.5))).sub(0.5).add(n1(at.x.mul(2.9).sub(time.mul(0.6)), at.z.mul(0.9).add(time.mul(0.4))).sub(0.5).mul(0.5)).toVar();
      const off = q.x.add(w.mul(q.w.mul(1.5).add(dist.mul(0.012)))).toVar();
      const d = length(vec2(off, q.y.sub(S.clamp(q.y, 0, q.z)).mul(0.6))).div(q.w).toVar();
      const v = sst(1.45, 0.35, d).mul(w.mul(0.9).add(0.85)).mul(pow(down.oneMinus(), 2).mul(0.72).add(0.14));
      return vec4(c.xyz.mul(v).mul(m.z).mul(host.mirror).mul(host.veil(dist)), 1);
    })();
    count.mirror = add(strokes, mat, 6);
  }

  // ------------------------------------------------------------------ the sheets
  let tC = null; let tU = null; let tV = null; let tK = null; let tD = null;
  if (show.sheets) {
    const cloth = style.sheet === 'veil';
    const sheets = bodyOf(T, OUTLINES[style.outline] ?? OUTLINES.square, cloth);
    tC = table(sheets, 'pC', SHEETS); // the middle, how much of it burns
    tU = table(sheets, 'pU', SHEETS); // half its width as a vector, its own number
    tV = table(sheets, 'pV', SHEETS); // half its height, its half thickness
    tK = table(sheets, 'pK', SHEETS); // its light, what is seen of it at rest
    tD = table(sheets, 'pD', SHEETS); // the light before its front, the beats since its hit
    const c = attribute('pC', 'vec4');
    const uu = attribute('pU', 'vec4');
    const vv = attribute('pV', 'vec4');
    const k = attribute('pK', 'vec4');
    const dd = attribute('pD', 'vec4');
    const inn = attribute('aIn', 'vec3');
    const lu = max(length(uu.xyz), 1e-3);
    const lv = max(length(vv.xyz), 1e-3);
    const eu = uu.xyz.div(lu);
    const ev = vv.xyz.div(lv);
    const ew = normalize(cross(uu.xyz, vv.xyz).add(vec3(0, 0, 1e-6)));
    const drawn = float(1).sub(vv.w.mul(0.3).mul(inn.x).div(min(lu, lv)));
    const how = inn.y;
    // a broken edge is another for each, and breaks along the courses; the round of an arch is round whatever its height
    const rag = lib.h11(how.mul(3.7).add(uu.w.mul(57))).mul(1.4).mul(min(lv.mul(0.22), 1));
    const top = S.select(how.lessThan(-0.5), lv.sub(lu).add(positionGeometry.y.mul(lu)), lv.sub(S.select(how.greaterThan(0.5), rag, float(0))));
    const x = positionGeometry.x.mul(lu).mul(drawn);
    const y = mix(lv.negate(), top, inn.z).mul(drawn);
    /** The place on the sheet `a` across and `b` up from its middle (metres, as it lies flat), bent: over from where it is held, to and fro in a slow wave, round itself, hollow; and on the hit
     * it springs, with a ripple that runs up it as the light does. */
    const bent = (a, b) => {
      const up = b.div(lv).mul(0.5).add(0.5);
      const g = mix(up, up.oneMinus(), HELD.y);
      const wide = a.mul(mix(float(1), pow(max(sin(pow(up.mul(0.93).add(0.05).clamp(0, 1), 0.62).mul(Math.PI)), 0.0001), 0.75), HELD.x));
      const own = mix(uu.w.mul(6.283), c.x.add(eu.x.mul(a)).mul(0.09).add(c.z.add(eu.z.mul(a)).mul(0.13)), HELD.z);
      const wave = sin(g.mul(3.6).sub(time.mul(1.5)).add(own)).add(sin(g.mul(7.3).sub(time.mul(2.6)).add(own.mul(1.7))).mul(0.45));
      const spring = exp(dd.w.mul(-2.4)).mul(sin(dd.w.mul(8.5)));
      const ripple = exp(up.sub(dd.w.div(RUNS)).mul(4.5).pow2().negate());
      const off = lv.mul(g.mul(g).mul(BENDS.x).mul(1.6).add(g.mul(wave).mul(BENDS.y)).add(HELD.w.mul(up).mul(up.oneMinus()).mul(4)).add(GIVE.mul(spring.mul(g).mul(0.16).add(ripple.mul(0.05)))))
        .sub(lu.mul(BENDS.w).mul(a.div(lu).pow2()).mul(0.6));
      const turn = BENDS.z.mul(g.sub(0.3)).add(BENDS.y.mul(g).mul(sin(time.mul(0.8).add(own))).mul(1.2)).add(GIVE.mul(spring).mul(g).mul(0.35));
      return c.xyz.add(eu.mul(wide.mul(S.cos(turn)))).add(ew.mul(wide.mul(sin(turn)).add(off))).add(ev.mul(b.sub(lv.mul(BENDS.x).mul(BENDS.x).mul(g).mul(g).mul(0.8))));
    };
    const here = bent(x, y).toVar('lpHere');
    const step = min(lu, lv).mul(0.08);
    const pu = bent(x.add(step), y).sub(here).div(step);
    const pv = bent(x, y.add(step)).sub(here).div(step);
    const pw = normalize(cross(pu, pv).add(vec3(0, 0, 1e-6)));
    const at0 = cloth ? here : here.add(pw.mul(positionGeometry.z).mul(vv.w));
    const at = varying(at0, 'lpAt');
    const n0 = varying(pu.mul(normalGeometry.x).add(pv.mul(normalGeometry.y)).add(pw.mul(normalGeometry.z)), 'lpN');
    const q = varying(vec4(x, y, lu, lv), 'lpQ');
    const kk = varying(k, 'lpK');
    const kd = varying(dd, 'lpD');
    const mm = varying(vec3(c.w, uu.w, abs(normalGeometry.z)), 'lpM');
    const pane2 = style.pane ?? [1, 1];
    /** How far inside its outline a place is, metres. */
    const insideOf = (p, hw, hh) => {
      if (style.outline === 'arched') {
        const spring = hh.sub(hw).toVar();
        return S.select(p.y.greaterThan(spring), length(vec2(p.x, p.y.sub(spring))).sub(hw), max(abs(p.x).sub(hw), abs(p.y).sub(hh))).negate();
      }
      if (style.outline === 'petal') { const s = S.clamp(p.y.div(hh).mul(0.5).add(0.5), 0, 1).toVar(); return hw.mul(sin(pow(s, 0.8).mul(Math.PI)).max(0).pow(0.7)).sub(abs(p.x)); }
      if (style.outline === 'shard') {
        const a = p.div(vec2(hw, hh)).toVar();
        const right = max(dot(a, vec2(0.868, 0.496)).sub(0.742), dot(a, vec2(0.785, 0.62)).sub(0.777));
        const left = max(dot(a, vec2(-0.768, 0.64)).sub(0.668), dot(a, vec2(-0.879, 0.477)).sub(0.688));
        return max(max(right, left), max(abs(a.x), abs(a.y)).sub(1)).mul(min(hw, hh)).negate();
      }
      return min(hw.sub(abs(p.x)), hh.sub(abs(p.y)));
    };
    const cut = style.outline === 'petal' || style.sheet === 'fall';
    const mat = material('sheets', cloth ? { over: true } : { transparent: cut });
    mat.depthWrite = !cloth;
    mat.positionNode = at0;
    const haze = host.haze(at0, 'lp');
    const skyOf = (d) => host.sky(d, at);
    mat.colorNode = Fn(() => {
      const V = at.sub(cameraPosition).toVar();
      const dist = length(V).toVar();
      const vd = V.div(dist).toVar();
      const near = sst(60, 10, dist).toVar();
      const lit = mm.x.toVar();
      const own = mm.y.toVar();
      const face = sst(0.5, 0.95, mm.z).toVar();
      const rise = S.saturate(q.y.div(q.w).mul(0.5).add(0.5)).toVar();
      const light = flow(kk.xyz, kd.xyz, mix(rise, rise.oneMinus(), HELD.y), kd.w).toVar();
      const lum = dot(light, vec3(0.3, 0.55, 0.15)).toVar();
      const alpha = float(1).toVar();
      const inside = insideOf(q.xy, q.z, q.w).toVar();
      if (cut) alpha.assign(S.saturate(inside.div(dist.mul(PX)).add(0.5)));
      const n = normalize(n0).toVar();
      const nn = n.mul(S.select(dot(n, vd).greaterThan(0), float(-1), float(1))).toVar();
      const foot = q.y.add(q.w).toVar();
      const col = vec3(0).toVar();
      const mirror = skyOf(S.reflect(vd, nn)).toVar();
      const flat = pow(S.saturate(dot(nn, vd).add(1)), 4).toVar();
      if (cloth) {
        // a cloth of light: threads that wander along it, full where it is held and thin at its free end, brighter where one looks along it
        const free = mix(rise, rise.oneMinus(), HELD.y).toVar();
        const xx = q.x.div(q.z).toVar();
        const place = mix(xx.mul(1.8).add(own.mul(13)), at.x.mul(0.21).add(at.z.mul(0.27)), HELD.z).toVar();
        const t1 = host.noise(vec2(place.mul(1.9).add(time.mul(0.11)), free.mul(0.7).sub(time.mul(0.23)))).toVar();
        const t2 = host.noise(vec2(place.mul(6.3).sub(time.mul(0.19)), free.mul(1.3).sub(time.mul(0.41)))).toVar();
        const thread = sst(0.24, 0.86, t1.mul(0.62).add(t2.mul(0.5))).toVar();
        const lines = mix(float(1), sst(0.28, 0.44, abs(fract(rise.mul(q.w).mul(2.2).sub(time.mul(0.8))).sub(0.5)).mul(2)).mul(0.8).add(0.25), LINES);
        const hem = mix(sst(1, 0.6, abs(xx)), float(1), max(HELD.z, HELD.x)).mul(sst(0, 0.04, free));
        const fall = mix(exp(free.mul(-1.5)).add(0.1), exp(free.sub(0.3).pow2().mul(-5)), HELD.y).mul(sst(1, 0.7, free)).toVar();
        const along2 = pow(float(1).sub(abs(dot(nn, vd))), 2).toVar();
        const blade = mix(float(0), exp(abs(xx).mul(-7)).mul(0.8).add(sst(0.75, 1, abs(xx)).mul(0.5)), HELD.x);
        const body = thread.mul(1.05).add(0.28).add(along2.mul(0.8)).add(blade).mul(fall).mul(hem).mul(lines).toVar();
        col.assign(mix(light, light.mul(0.6).add(lum.mul(0.55)), S.saturate(body.sub(1.15).mul(0.8))).mul(body).add(REST.mul(kk.w).mul(0.03).mul(thread.add(along2)).mul(fall).mul(hem)));
        alpha.assign(S.saturate(body.mul(HELD.z.mul(0.35).add(0.7))).mul(S.saturate(lum.mul(1.5).add(kk.w.mul(0.05)))));
      } else if (style.sheet === 'slab') {
        // a wall washed from its foot: two lamps sunk before it throw their cones up, and what light that grazes shows of a hewn face
        const big = host.noise(q.xy.mul(vec2(0.4, 0.3)).add(own.mul(50))).toVar();
        const cut2 = host.slope(q.xy.mul(vec2(1.5, 1.1)).add(own.mul(20))).toVar();
        const fine = host.slope(q.xy.mul(vec2(6.1, 5.3)).add(own.mul(9))).toVar();
        const lift = cut2.y.mul(1.5).add(fine.y.mul(0.8).mul(near)).toVar();
        const course = fract(q.y.div(2.3).add(own)).toVar();
        const joint = sst(0.0, 0.035, min(course, course.oneMinus())).toVar();
        const wet = sst(1.7, 0.6, foot.sub(big.mul(1.1))).toVar();
        const skin = big.mul(0.5).add(0.6).mul(mix(float(1), joint.mul(0.55).add(0.45), near)).mul(wet.mul(-0.45).add(1)).toVar();
        const graze = S.clamp(lift.negate().mul(1.05).add(0.85), 0.3, 1.8).toVar();
        const cone = float(0).toVar();
        for (const s of [-0.5, 0.5]) {
          const wide = foot.mul(0.2).add(0.42);
          const o = q.x.sub(q.z.mul(s)).div(wide);
          cone.addAssign(exp(o.mul(o).negate()).mul(float(1.5).div(foot.mul(0.34).add(1))));
        }
        const wash = cone.mul(exp(foot.div(q.w.mul(-1.05)))).mul(sst(0, 0.35, foot).mul(0.6).add(0.4)).toVar();
        col.assign(host.lit(at, nn, vd, vec3(...style.tone).mul(skin).mul(S.clamp(lift.mul(0.7).add(1), 0.4, 1.6))));
        col.addAssign(mix(light, light.mul(0.5).add(lum.mul(0.62)), S.saturate(wash.sub(0.75))).mul(skin).mul(graze).mul(wash).mul(face.mul(0.8).add(0.2)));
        col.addAssign(mirror.mul(flat.mul(wet.mul(0.7).add(0.06))));
      } else if (style.sheet === 'ice') {
        // it broke along planes: two sets of them, each piece between them a little clearer or duller, a thin bright line where two meet
        const a = host.noise(q.xy.mul(vec2(0.42, 0.3)).add(own.mul(37))).toVar();
        const b = host.noise(q.xy.mul(vec2(1.7, 1.1)).add(own.mul(11))).toVar();
        const f1 = q.x.mul(0.19).add(q.y.mul(0.1)).add(a.mul(0.5)).add(own.mul(7)).toVar();
        const f2 = q.x.mul(-0.12).add(q.y.mul(0.17)).add(a.mul(-0.35)).add(own.mul(3)).toVar();
        const piece = lib.h11(floor(f1).mul(3.13).add(floor(f2).mul(7.71)).add(own.mul(11))).toVar();
        const near2 = (f) => { const v = fract(f); return min(v, v.oneMinus()).mul(4.8); };
        const [e1, e2] = [near2(f1).toVar(), near2(f2).toVar()];
        const crack = sst(0.06, 0.0, e1).mul(sst(0.35, 0.6, b)).add(sst(0.05, 0.0, e2).mul(sst(0.6, 0.4, b))).mul(0.55)
          .add(exp(e1.mul(-2.4)).add(exp(e2.mul(-3))).mul(0.16)).toVar();
        const bubbles = sst(0.68, 0.8, host.noise(q.xy.mul(vec2(4.3, 2.4)).add(own.mul(5)))).mul(near).mul(0.25).toVar();
        const deep = piece.mul(0.34).add(a.mul(0.5)).add(0.3).toVar();
        // the lamp behind it: a soft round place, low, that the ice spreads
        const o = q.xy.add(vec2(0, q.w.mul(0.35))).div(vec2(q.z.mul(1.3), q.w)).toVar();
        const lamp = exp(dot(o, o).mul(-1.9)).toVar();
        const rim = exp(max(inside, 0).mul(-2.6)).toVar();
        const rime = sst(1.6, 0, foot.add(b.sub(0.5).mul(1.6))).toVar(); // frost where it stands
        // unlit it is clear: the sky comes through it, more where a piece is clear
        // (a blade is dark glass: what burns is seen against it)
        const pale = HELD.x.mul(-0.62).add(1).toVar();
        col.assign(host.lit(at, nn, vd, vec3(...style.tone)).mul(deep).mul(kk.w.mul(0.3).add(0.3)).mul(pale));
        col.addAssign(mirror.mul(deep.mul(deep).mul(0.85).add(crack.mul(0.35))).mul(kk.w.mul(0.75).add(0.25)).mul(pale));
        // (a blade has a vein along its middle, and carries the light to its tip)
        const vein = exp(abs(q.x.div(q.z)).mul(-6)).mul(HELD.x).toVar();
        const full = lamp.mul(1.3).add(0.13).add(HELD.x.mul(rise.oneMinus().mul(0.5).add(0.55))).toVar();
        col.addAssign(mix(light, light.mul(0.6).add(lum.mul(0.6)), S.saturate(crack.add(lamp.mul(0.35)).add(vein.mul(0.6)))).mul(deep.mul(full).add(crack.mul(lamp.mul(0.8).add(0.2))).add(bubbles.mul(lamp)).add(rim.mul(HELD.x.mul(0.5).add(0.4))).add(vein.mul(0.7))));
        col.addAssign(mirror.mul(flat.mul(0.6).add(0.05).add(rime.mul(0.35))).add(REST.mul(crack.add(rim.mul(0.5))).mul(0.05).mul(kk.w)));
      } else if (style.sheet === 'glass') {
        // a window: panes of uneven glass in lead, each a little lighter or darker than the next
        const cell = vec2(...pane2);
        const g = q.xy.add(q.zw).div(cell).toVar();
        const id = floor(g).toVar();
        const f = float(0.5).sub(abs(fract(g).sub(0.5))).mul(cell).toVar(); // metres from the nearest lead
        const lead = sst(0.03, 0.09, min(f.x, f.y)).toVar();
        const pane = lib.h11(id.x.mul(7.13).add(id.y.mul(3.7)).add(own.mul(19))).toVar();
        const wave = host.noise(q.xy.mul(1.3).add(own.mul(9)).add(pane.mul(5))).toVar();
        const frame = sst(0, 0.16, inside).toVar();
        col.assign(mirror.mul(flat.mul(0.6).add(0.08)).add(vec3(...style.tone).mul(0.02)));
        // the lamp behind it stands low; no pane lets through as much as the next, and each is thicker at its foot
        const o = q.xy.add(vec2(0, q.w.mul(0.3))).div(vec2(q.z.mul(1.5), q.w.mul(0.9))).toVar();
        const lamp = exp(dot(o, o).mul(-0.9)).mul(0.8).add(0.34).toVar();
        const bulge = exp(length(fract(g).sub(0.5)).mul(-5)).mul(0.35).mul(near);
        const through = lamp.mul(pane.mul(0.8).add(0.35)).mul(wave.mul(0.8).add(0.6)).mul(fract(g.y).mul(-0.3).add(1.1)).toVar();
        col.addAssign(mix(light, light.mul(0.5).add(lum.mul(0.7)), S.saturate(through.sub(0.85))).mul(through.add(bulge.mul(lamp))).add(REST.mul(kk.w).mul(0.05).mul(pane)));
        col.mulAssign(mix(float(1), lead, near.mul(0.6).add(0.4)).mul(0.92).add(0.08).mul(frame.mul(0.9).add(0.1)));
      } else if (style.sheet === 'petal') {
        // a leaf of a flower with the light at its foot: it runs up the veins, the skin holds it, the edge is thin
        const s = S.saturate(foot.div(q.w.mul(2))).toVar();
        const mid = exp(abs(q.x).mul(-9)).toVar();
        const vein = pow(abs(sin(q.x.div(max(s.mul(1.1).add(0.25), 0.1)).mul(9).add(own.mul(6)))), 6).toVar();
        const skin = host.noise(q.xy.mul(vec2(2.2, 0.8)).add(own.mul(23))).toVar();
        const up = exp(s.mul(-1.7)).toVar();
        const rim = exp(max(inside, 0).mul(-7)).toVar();
        col.assign(host.lit(at, nn, vd, mix(light, vec3(lum), 0.35).mul(0.12).add(vec3(...style.tone).mul(0.16))).mul(skin.mul(0.4).add(0.7)));
        col.addAssign(mix(light, light.mul(0.6).add(lum.mul(0.55)), S.saturate(up.mul(0.7).add(mid.mul(0.4)))).mul(up.mul(1.05).add(0.2)).mul(skin.mul(0.35).add(0.75)).mul(vein.mul(-0.3).add(1)).add(light.mul(rim.mul(0.4).add(mid.mul(0.25)))));
        col.addAssign(mirror.mul(flat.mul(0.3).add(0.02)));
      } else if (style.sheet === 'fall') {
        // water that comes down in front of a light: threads, each its own pace, torn below
        const run = q.y.mul(0.16).add(time.mul(0.9)).toVar();
        const a = host.noise(vec2(q.x.mul(2.1).add(own.mul(31)), run.mul(0.6))).toVar();
        const b = host.noise(vec2(q.x.mul(6.3).add(own.mul(7)), run.mul(1.7))).toVar();
        const thread = a.mul(0.65).add(b.mul(0.5)).toVar();
        // the lamp stands behind its foot: the light is widest and strongest there and is lost to the sides and up the fall
        const up = foot.div(q.w.mul(2)).toVar();
        const off = q.x.div(q.z).add(a.sub(0.5).mul(0.5)).toVar();
        const side = exp(off.mul(off).mul(up.mul(3).add(1.7)).negate()).mul(sst(1, 0.72, abs(q.x.div(q.z)))).mul(sst(1, 0.45, up)).toVar();
        alpha.assign(sst(0.3, 0.8, thread.add(0.12)).mul(side).mul(S.saturate(lit.mul(1.4).add(kk.w.mul(0.25)))).mul(0.92));
        col.assign(light.mul(thread.mul(1.3).add(0.1)).mul(exp(up.mul(-2.2)).mul(0.95).add(0.35)).add(mirror.mul(0.18)));
      } else {
        // boards with light between them
        const g = foot.div(pane2[1]).toVar();
        const f = fract(g).toVar();
        const gap = sst(0.34, 0.42, f).mul(sst(0.98, 0.9, f)).toVar();
        const wood = host.noise(vec2(q.x.mul(0.7).add(own.mul(13)), g.mul(3.1))).toVar();
        col.assign(host.lit(at, nn, vd, vec3(...style.tone).mul(wood.mul(0.5).add(0.6))));
        col.addAssign(light.mul(gap.mul(f.mul(0.7).add(0.6)).add(exp(f.mul(-9)).mul(0.28))).mul(wood.mul(0.2).add(0.85)));
      }
      if (!cloth) S.Discard(alpha.lessThan(0.01));
      return cloth ? host.sealOver(col, alpha, haze, dist) : host.seal(col, at, V, dist, alpha, haze);
    })();
    count.sheet = add(sheets, mat, 5);
    if (level !== null && style.sheet !== 'fall' && !cloth) {
      // a sheet's picture in the water: its colour alone, drawn out and broken
      const on = onWater(vec3(at0.x, level.mul(2).sub(at0.y), at0.z));
      const wm = material('sheets-mirror', { additive: true });
      const wat = varying(on, 'lqAt');
      const wq = varying(vec4(x, y, lu, lv), 'lqQ');
      const wk = varying(k.xyz.mul(sst(0.5, 0.95, abs(normalGeometry.z))), 'lqK');
      wm.positionNode = on;
      wm.colorNode = Fn(() => {
        const V = wat.sub(cameraPosition).toVar();
        const dist = length(V).toVar();
        const down = S.saturate(V.y.negate().div(dist)).toVar();
        const w = n1(wat.x.mul(0.7).add(time.mul(0.35)), wat.z.mul(0.25).sub(time.mul(0.5))).sub(0.5).toVar();
        const fall = style.sheet === 'slab' ? exp(wq.y.add(wq.w).div(wq.w.mul(-0.6))).mul(1.1) : float(1);
        const v = fall.mul(sst(-0.5, 0.9, insideOf(vec2(wq.x.add(w.mul(2.2)), wq.y.add(w.mul(1.4))), wq.z, wq.w))).mul(w.mul(0.8).add(0.8)).mul(pow(down.oneMinus(), 2).mul(0.6).add(0.1));
        return vec4(wk.mul(v).mul(host.mirror).mul(host.veil(dist)), 1);
      })();
      count.sheetMirror = add(sheets, wm, 6);
    }
  }

  // ------------------------------------------------------------------ every frame
  const { P: gP, X: gX, C: gC, burning } = thrown;
  const clock = { b: 0, held: null, seen: 0 };
  /** The light that comes and goes, and where the eye is on the way (null: it stands for good). */
  let shown = null;
  let eye = 0;
  let gain0 = 1;
  /** How far from the eye the last thing begins to come, units. */
  const SIGHT = 130;
  const comes = (z, part, over) => (shown === null ? 1 : shownOf(shown, clamp((eye - z) / SIGHT), part, over));
  const voices = [0, 1, 2].map(() => new T.Color());
  const sets = [0, 1, 2].map(() => [0, 0, 0]);
  const size = new T.Vector2();
  const groups = Array.from({ length: GROUPS }, () => ({ w: 0, p: [0, 0, 0], x: [0, 0, 0], c: [0, 0, 0] }));
  const col = new T.Color();
  let ns = 0;
  let np = 0;
  const into = (g, x, y, z, ax, ay, az, c, k) => {
    const o = groups[g % (host.groups ?? GROUPS)];
    o.w += k;
    o.p[0] += x * k; o.p[1] += y * k; o.p[2] += z * k;
    const s = o.x[0] * ax + o.x[1] * ay + o.x[2] * az < 0 ? -k : k;
    o.x[0] += ax * s; o.x[1] += ay * s; o.x[2] += az * s;
    o.c[0] += c.r * k; o.c[1] += c.g * k; o.c[2] += c.b * k;
  };
  const burns = [];
  /** The voice `v` as light of strength `k`. */
  const toned = (v, k) => col.copy(voices[mod(Math.round(v), 3)]).multiplyScalar(k);
  const pen = {
    /** A stroke from `a` to `b` with the bow `m`, `r` thick; `on` 0 to 1 how much it burns, `voice` its colour, `rest` what is seen of it when it is out,
     * `group` the light it belongs to. */
    stroke(a, b, m, r, on, voice, { rest = 1, dim = 1, group = 0, own = ns * 0.37, gain = 1, part = 0, span = 1, since = 0 } = {}) {
      // (a beam that does not burn is nothing: it is wide, and is not drawn)
      if (ns >= STROKES || rest < 0.01 || (SOFT.value > 0.5 && on < 0.004)) return;
      const g = comes(a[2], part, 0);
      if (g < 0.01) return;
      if (g < 1) {
        // it grows from its first end along its bow
        b = [0, 1, 2].map((e) => a[e] + (b[e] - a[e]) * g + (m ? 4 * m[e] * g * (1 - g) : 0));
        m = m && m.map((v) => v * g * g);
        r *= Math.min(1, g * 4);
        on *= Math.min(1, g * 2);
      }
      const i = ns++ * 4;
      sA.array[i] = a[0]; sA.array[i + 1] = a[1]; sA.array[i + 2] = a[2]; sA.array[i + 3] = r;
      sB.array[i] = b[0]; sB.array[i + 1] = b[1]; sB.array[i + 2] = b[2]; sB.array[i + 3] = Math.round(clamp(part) * 63) * 64 + Math.round(clamp(span) * 63) + frac(own) * 0.98;
      sM.array[i] = m ? m[0] : 0; sM.array[i + 1] = m ? m[1] : 0; sM.array[i + 2] = m ? m[2] : 0; sM.array[i + 3] = on;
      on *= gain0;
      toned(voice + 1, on * gain * dim * style.shine);
      sD.array[i] = col.r; sD.array[i + 1] = col.g; sD.array[i + 2] = col.b; sD.array[i + 3] = Math.min(since, 9);
      toned(voice, on * gain * dim * style.shine);
      sC.array[i] = col.r; sC.array[i + 1] = col.g; sC.array[i + 2] = col.b; sC.array[i + 3] = rest;
      if (on > 0.02) {
        const [dx, dy, dz] = [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2, (b[2] - a[2]) / 2];
        const long = Math.hypot(dx, dy, dz) * 2;
        toned(voice, 1);
        into(group, a[0] + dx + (m ? m[0] * 0.66 : 0), a[1] + dy + (m ? m[1] * 0.66 : 0), a[2] + dz + (m ? m[2] * 0.66 : 0), dx, dy, dz, col, on * long * r * 6 * gain * dim);
      }
    },
    /** A sheet round `c`, half as wide as `x` and half as high as `y` (vectors), `t` half as thick. */
    sheet(c, x, y, t, on, voice, { rest = 1, dim = 1, group = 0, own = np * 0.37, gain = 1, part = 0, since = 0 } = {}) {
      if (np >= SHEETS || !tC || rest < 0.01) return;
      // (one that gives grows with the hit)
      const g = comes(c[2], part, COME.over) * (1 + (GIVE.value > 0 ? (style.grow ?? 0.13) * GIVE.value * on * Math.exp(-Math.max(since, 0) * 2) - 0.05 * GIVE.value : 0));
      if (g < 0.01) return;
      if (g !== 1) {
        // it rises from its foot
        c = c.map((v, e) => v - y[e] * (1 - g));
        y = y.map((v) => v * g);
        on *= Math.min(1, g * 2);
      }
      const i = np++ * 4;
      tC.array[i] = c[0]; tC.array[i + 1] = c[1]; tC.array[i + 2] = c[2]; tC.array[i + 3] = on;
      const turn = style.outline === 'shard' && frac(own * 7.3) > 0.5 ? -1 : 1; // half of the plates show their other side
      tU.array[i] = x[0] * turn; tU.array[i + 1] = x[1] * turn; tU.array[i + 2] = x[2] * turn; tU.array[i + 3] = frac(own);
      tV.array[i] = y[0]; tV.array[i + 1] = y[1]; tV.array[i + 2] = y[2]; tV.array[i + 3] = t;
      on *= gain0;
      toned(voice + 1, on * gain * dim * style.wash);
      tD.array[i] = col.r; tD.array[i + 1] = col.g; tD.array[i + 2] = col.b; tD.array[i + 3] = Math.min(since, 9);
      toned(voice, on * gain * dim * style.wash);
      tK.array[i] = col.r; tK.array[i + 1] = col.g; tK.array[i + 2] = col.b; tK.array[i + 3] = rest;
      if (on > 0.02) { toned(voice, 1); into(group, c[0], c[1], c[2], y[0] * 0.8, y[1] * 0.8, y[2] * 0.8, col, on * Math.hypot(...x) * Math.hypot(...y) * 0.9 * gain * dim); }
    },
  };

  return {
    objects, light: thrown.light, skip: 0, style, show, voices, sets, burns,
    get beat() { return clock.b; },
    get said() { return show.said; },
    hold(b) { clock.held = b; },
    rest() {
      for (const m of objects) { m.count = 0; m.visible = false; }
    },
    warm() {
      for (const a of [sA, sB, tC]) if (a) { a.array[0] = 0; a.array[1] = -9999; a.array[2] = 0; a.needsUpdate = true; }
      sB.array[1] = -9998;
      if (tU) { tU.array[0] = 0.01; tV.array[1] = 0.01; tU.needsUpdate = true; tV.needsUpdate = true; }
      for (const m of objects) { m.count = 1; m.visible = true; }
    },
    update(ctx, frame, s, play = null) {
      const d = frame.director;
      const now = d ? d.beat : 0;
      shown = play;
      eye = s.ref ?? s.z;
      // the figure runs on evenly: the music's beat pulls it, it never jumps
      const dt = clamp(frame.dt ?? 0, 0, 0.1);
      clock.seen += (dt * (d?.bpm ?? 120)) / 60;
      const err = now - clock.seen;
      clock.seen += Math.abs(err) > 1 ? err : err * Math.min(1, dt * 4);
      clock.b = play ? play.b : clock.held ?? clock.seen + this.skip;
      voicesOf(T, lib.field.colours, voices, sets);
      setLch(REST.value, 0.9, 0.045, sets[2][2]);
      if (ctx.gpu?.renderer) {
        ctx.gpu.renderer.getDrawingBufferSize(size);
        PX.value = (2 * Math.tan(((ctx.camera?.fov ?? 60) * Math.PI) / 360)) / Math.max(size.y, 1);
      }
      ns = 0;
      np = 0;
      for (const o of groups) { o.w = 0; o.p.fill(0); o.x.fill(0); o.c.fill(0); }
      show.begin(s);
      const water = show.level?.() ?? null;
      if (level && water !== null) level.value = water;
      const moves = GIVES[style.sheet] ?? GIVES.slab;
      const of = (name) => style[name] ?? moves[name] ?? 0;
      BENDS.value.set(of('curl'), of('sway'), of('twist'), of('cup'));
      HELD.value.set(of('taper'), of('hang'), of('join'), of('bow'));
      GIVE.value = of('give');
      LINES.value = of('lines');
      GLOW.value = style.glow;
      SOFT.value = style.soft ?? 0;
      KNOT.value = style.knot ?? 0;
      // (Motion's calmer levels: the light is weaker, and nothing springs)
      const calm = 1 - clamp(play?.level ?? 1);
      gain0 = 1 - 0.55 * calm;
      if (calm > 0) GIVE.value *= 1 - calm;
      const dark = play ? show.step(clock.b, frame, s, pen, play.one, play.hits, play.build) * stepsBack(play) : show.step(clock.b, frame, s, pen);
      let n = 0;
      burns.length = 0;
      for (const o of groups) {
        if (o.w <= 0) continue;
        const k = 1 / o.w;
        // much light in one place is more light, but no more than the eye takes
        const power = style.throw * (1 - Math.exp(-o.w / style.much));
        const [x, y, z] = o.x.map((v) => v * k);
        const [r, g, b] = o.c.map((v) => v * k * power);
        gP.array[n].set(o.p[0] * k, o.p[1] * k, o.p[2] * k, style.reach);
        gX.array[n].set(x, y, z, 1 / Math.max(x * x + y * y + z * z, 0.01));
        gC.array[n].set(r, g, b, 0.004);
        burns.push({ p: [o.p[0] * k, o.p[1] * k, o.p[2] * k], c: [r, g, b].map((v) => v * (style.air ?? 1)) });
        host.lamp?.(n, o.p[0] * k, o.p[1] * k, o.p[2] * k, style.reach, r, g, b, clamp(Math.hypot(x, y, z) * 0.25, 0.3, 3));
        n++;
      }
      burning.value = n;
      burns.sort((a, b) => b.c[0] + b.c[1] + b.c[2] - a.c[0] - a.c[1] - a.c[2]);
      host.after?.(lerp(1, style.dark, dark), n);
      for (const m of [count.body, count.glow, count.mirror]) if (m) { m.count = ns; m.visible = ns > 0 && (m !== count.mirror || water !== null); }
      for (const m of [count.sheet, count.sheetMirror]) if (m) { m.count = np; m.visible = np > 0 && (m !== count.sheetMirror || water !== null); }
      for (const a of [sA, sB, sM, sC, sD, tC, tU, tV, tK, tD]) if (a) a.needsUpdate = true;
    },
    dispose() {},
  };
}

export const createLand = (kit, P, name, seed, asked) => createLights(landHost(kit, P, name, seed), asked);
export const createRoom = (kit, name, forms, mood, seed, asked) => createLights(roomHost(kit, name, forms, mood, seed), asked);
