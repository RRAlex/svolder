/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The cellos (a form of the great lute, ./lute-forms.js): the way leads through the bodies of a row of cellos, one bright room after the other. Each has
// the outline of a cello, two wide bouts and a waist between corners, a floor of flamed maple in two halves, a belly of spruce arched over it, and two
// f-holes there through which the day falls: it stands in the air as rays and lies on the floor as an f of light. Sand on the floor gathers in the figure
// the wood swings in.
//
// It plays the lute's strokes: each one shakes the sand of its row bright, light runs along the linings and the inlay as along the lute's threads, and the
// sand goes over into another figure when the threads change their colours.

import { curve, outline, swept } from './lute-forms.js';
import { ROW, ROWS, STRINGS } from './lute-play.js';
import { byMusic, createRoles } from './roles.js';
import { lerp, mod as mod1 } from '../num.js';
import { geometryOf } from '../shapes.js';

/** A room's length, the ribs' foot and head, and where the f-holes are: how far from the middle, over the axis, and how thick the belly is there. */
const LONG = ROW * 3;
const FOOT = -10.6;
const HEAD = 10.4;
const HOLE = Object.freeze({ x: 10.6, wide: 5.5, long: 11.5, thick: 0.8 });
const DOOR = Object.freeze({ x: 13.9, y: 9.5, mid: -0.4, round: 2.3 });
const ROOMS = 5;
const TAU = Math.PI * 2;

/** The outline: half the width at `t` along a room, in three curves that meet in the corners. */
const BOUTS = [
  [[0, 14], [0.012, 20], [0.045, 25.6], [0.1, 29.4], [0.17, 31], [0.24, 30.2], [0.31, 27.4], [0.355, 25.6], [0.385, 26.4]],
  [[0.385, 26.4], [0.41, 21.6], [0.45, 18.4], [0.5, 17.4], [0.55, 18], [0.59, 20.2], [0.615, 23.6]],
  [[0.615, 23.6], [0.645, 22.8], [0.69, 24], [0.75, 25.6], [0.82, 25.6], [0.89, 23.4], [0.95, 19.6], [0.985, 16.4], [1, 14]],
];
const line = (wide) => BOUTS.flatMap((knots, i) => curve(knots, [30, 16, 26][i]).map(([t, w]) => [t, 14 + (w - 14) * (w > 17.4 ? wide : 1)]));

/** The f: how far inside it a place is, in units, as a picture. Its upper eye is toward the middle, its lower one toward the rib. */
let picture = null;
/** The picture of the f: so many texels across and up. */
const LETTER = Object.freeze([88, 184]);
function* letterSteps() {
  if (picture !== null) return;
  const [nx, ny] = LETTER;
  const stem = curve([[-3.5, 6.2, 0.2], [-3.3, 7.8, 0.28], [-2, 9, 0.36], [-0.5, 8.6, 0.5], [0.25, 6.8, 0.68], [0.25, 3.6, 0.84], [0, 0, 0.9], [-0.2, -3.6, 0.84], [-0.1, -6.8, 0.68], [0.7, -8.8, 0.5], [2.3, -9.4, 0.36], [3.7, -8.3, 0.28], [4, -6.8, 0.2]], 60);
  const eyes = [[-2.7, 6, 1.12], [3, -6.5, 1.36]];
  const drawn = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    // (a few rows a frame)
    if (j % 12 === 11) yield;
    for (let i = 0; i < nx; i++) {
      const x = ((i + 0.5) / nx - 0.5) * 2 * HOLE.wide;
      const y = ((j + 0.5) / ny - 0.5) * 2 * HOLE.long;
      let d = -9;
      for (let k = 0; k + 1 < stem.length; k++) {
        const [a, b] = [stem[k], stem[k + 1]];
        const [ux, uy] = [b[0] - a[0], b[1] - a[1]];
        const t = Math.min(1, Math.max(0, ((x - a[0]) * ux + (y - a[1]) * uy) / (ux * ux + uy * uy)));
        d = Math.max(d, lerp(a[2], b[2], t) - Math.hypot(x - a[0] - ux * t, y - a[1] - uy * t));
      }
      for (const [ex, ey, r] of eyes) d = Math.max(d, r - Math.hypot(x - ex, y - ey));
      // (the two nicks the bridge is set by)
      d = Math.max(d, 0.5 - Math.abs(y) * 1.5 - Math.max(0, Math.abs(x) - 1.25) * 2);
      drawn[j * nx + i] = Math.min(255, Math.max(0, Math.round((d / 4 + 0.5) * 255)));
    }
  }
  picture = drawn;
}
function letterF(T) {
  for (const steps = letterSteps(); !steps.next().done;);
  const [nx, ny] = LETTER;
  const map = new T.DataTexture(picture, nx, ny, T.RedFormat, T.UnsignedByteType);
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

/** The figures of the sand, as pairs of waves across and along a room. */
const FIGURES = [[1, 3], [2, 4], [3, 5], [1, 5], [2, 6], [3, 4], [4, 6], [2, 5]];

export default {
  /** What it needs worked out ahead: the picture of the f. */
  * steps() { yield* letterSteps(); yield; },
  dens: 0.0046,
  build({ kit, side, tools, size, seed, mood }) {
    const { T, S, U, sst } = kit;
    const {
      float, vec2, vec3, vec4, max, min, abs, mix, dot, normalize, length, pow, exp, sin, cos, floor, mod, varying, positionGeometry, normalGeometry, instanceIndex, select, clamp, step,
    } = S;
    const {
      stage, dayAt, ownOf, struck, view, wood, ahead,
    } = tools;
    const world = (p) => kit.toWorld(p);
    const arch = size.violArch;
    const plan = line(size.violWide);
    /** Half the width of the rooms at the world's `z`. */
    const widthAt = (z) => { const t = mod1(z / LONG, 1); const k = plan.findIndex(([at]) => at >= t); const [a, b] = [plan[Math.max(0, k - 1)], plan[Math.max(0, k)]]; return lerp(a[1], b[1], b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 0); };
    const rise = (q, t) => Math.max(0, 1 - q * q) ** 1.6 * Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 0.55;
    const belly = (q, t) => HEAD + arch * rise(q, t);
    const floorY = (q, t) => FOOT - 1.3 * rise(q, t);
    const holeY = belly(HOLE.x / 18, 0.5);

    const own1 = Math.floor(Math.abs(seed)) + 5;
    const roles = createRoles(kit, { ...byMusic(mood, kit.rndJs(own1, 201), kit.rndJs(own1, 202)), ways: ['evening', 'morning'] });
    // ---- the light ----
    const letter = letterF(T);
    const day = mix(roles.light, vec3(1, 0.88, 0.68).mul(0.85), 0.35);
    const sunward = normalize(vec3(U.tilt.x.negate(), 1, U.tilt.y.negate()));
    /** How far `q` (units from the f's middle, x toward the rib) is inside the f. */
    const inF = (q) => S.texture(letter, vec2(q.x.div(2 * HOLE.wide).add(0.5), q.y.div(2 * HOLE.long).add(0.5)), float(0)).x.sub(0.5).mul(4);
    const holeOf = (q) => vec2(abs(q.x).sub(HOLE.x), mod(q.y, LONG).sub(LONG / 2));
    const ray = (p, n) => {
      const r = kit.toRoom(p).toVar();
      const drop = max(float(holeY).sub(r.y), 0).toVar();
      const soft = drop.mul(0.011).add(0.03).toVar();
      const lit = sst(soft.negate(), soft, inF(holeOf(r.xz.sub(U.tilt.mul(drop)))));
      return day.mul(lit).mul(max(dot(n, sunward), 0)).mul(U.loud.mul(1.8).add(4.2)).mul(dayAt(p.z));
    };
    /** The day's light thrown back by the polished floor: an f on the rib, soft, that trembles with the bass. */
    const thrown = (r) => {
      const fall = holeY - FOOT;
      const wave = sin(r.y.mul(0.8).add(U.t.mul(1.3))).mul(U.bass.mul(0.7).add(0.16));
      const up = r.y.sub(FOOT).div(fall).toVar();
      const h = vec2(up.sub(0.52).mul(17).add(wave), mod(r.z.sub(U.tilt.y.mul(up.mul(0.9).add(1)).mul(fall)), LONG).sub(LONG / 2).add(wave.mul(0.6)));
      return day.mul(sst(-0.7, 0.9, inF(h.mul(vec2(1, 0.86))))).mul(U.loud.mul(0.5).add(0.75)).mul(dayAt(r.z));
    };
    kit.sky = (rd) => mix(roles.other.mul(0.15), mix(day, roles.low, 0.3).mul(0.26), sst(-0.3, 0.55, rd.y)).mul(stage.day.y.mul(0.8).add(0.2));
    kit.amb = (n, p) => {
      const r = kit.toRoom(p).toVar();
      // brightest in the middle of a room, under its f-holes
      const mid = cos(r.z.div(LONG).sub(0.5).mul(TAU)).mul(0.5).add(0.5).toVar();
      const under = mix(roles.other.mul(0.16).add(day.mul(0.05)), day.mul(0.5), n.y.mul(-0.2).add(0.42));
      return under.mul(mid.mul(mid).mul(1.35).add(0.36)).add(roles.high.mul(max(n.x.mul(r.x).negate().sign(), 0)).mul(0.05)).mul(dayAt(p.z).mul(0.85).add(0.15));
    };
    kit.env = (r, p, rough) => {
      const at = kit.toRoom(p).toVar();
      const up = max(r.y, 0.05).toVar();
      const h = holeOf(at.xz.add(r.xz.mul(max(float(holeY).sub(at.y), 0).div(up)))).toVar();
      const w = vec2(rough.mul(9).add(2), rough.mul(9).add(8)).toVar();
      const e = h.div(w).toVar();
      const glow = exp(dot(e, e).negate()).mul(sst(0.03, 0.3, r.y)).toVar();
      // (what is smooth mirrors the f itself)
      S.If(rough.lessThan(0.3), () => { glow.assign(mix(glow.mul(0.35), sst(rough.mul(-9), rough.mul(7).add(0.1), inF(h)).mul(1.6), sst(0.3, 0.16, rough)).mul(sst(0.03, 0.16, r.y))); });
      return mix(roles.other.mul(0.12), day.mul(0.3), sst(-0.4, 0.7, r.y)).add(day.mul(glow).mul(2.6)).mul(dayAt(p.z));
    };

    // ---- the wood ----
    const SPRUCE = [vec3(0.5, 0.25, 0.08), vec3(1, 0.7, 0.34)];
    const MAPLE = [vec3(0.3, 0.095, 0.025), vec3(1, 0.5, 0.16)];
    const paint = ([dark, pale], tone) => mix(dark, pale, clamp(tone, 0, 1));
    /** The flame of maple: bands across the grain that go from bright to dark as one passes. */
    const flame = (along, over, turn) => {
      const n = kit.rel(vec2(along.mul(0.012), over.mul(0.031))).toVar();
      const w = sin(along.mul(3.9).add(n.x.mul(10)).add(sin(over.mul(0.5).add(n.y.mul(5))).mul(0.5)).add(turn.mul(2.2)));
      return w.mul(0.5).add(0.5).mul(n.y.mul(1.1).add(0.2)).add(n.x.mul(0.34)).toVar();
    };
    /** A line of light laid in the wood, `off` units from its middle, that carries the thread `c`. */
    const inlay = (off, c, z, dist, tone) => {
      const thin = dist.mul(0.0012).add(0.09).toVar();
      const wire = sst(thin.mul(1.5), thin.mul(0.5), off).mul(float(0.09).div(thin).min(1)).toVar();
      const level = mix(kit.heard(mod(c.mul(3).add(1), 15), ahead(z)).max(0).mul(0.75), min(struck(c.add(STRINGS), z).x.add(ownOf(c.add(STRINGS)).x.mul(0.6)), 1.8), stage.on).toVar();
      return { wire, light: tone.mul(wire.mul(level.mul(4.2).add(0.42)).add(exp(off.mul(-2.6)).mul(level).mul(0.3))) };
    };

    // the note the sand lies in: the figure it comes from, the one it goes to, how far over
    const pairs = S.uniformArray(FIGURES.map(([a, b]) => new T.Vector2(a, b)), 'vec2');
    const note = S.uniform(new T.Vector3(0, 0, 1));
    const heard = { band: -1, since: 0, at: -9 };

    // ---- a room: floor, belly and ribs ----
    const position = []; const normal = []; const q4 = []; const index = [];
    const vertex = (p, n, q) => { const l = Math.hypot(...n) || 1; position.push(...p); normal.push(n[0] / l, n[1] / l, n[2] / l); q4.push(...q); return position.length / 3 - 1; };
    const sheet = (rows) => { for (let i = 0; i + 1 < rows.length; i++) for (let k = 0; k + 1 < rows[i].length; k++) { const [a, b, c, d] = [rows[i][k], rows[i][k + 1], rows[i + 1][k], rows[i + 1][k + 1]]; index.push(a, b, c, b, d, c); } };
    const ACROSS = 26;
    for (const [tag, height, up] of [[0, floorY, 1], [1, belly, -1]]) {
      sheet(plan.map(([t, w]) => Array.from({ length: ACROSS + 1 }, (_, k) => {
        const q = -Math.cos((k / ACROSS) * Math.PI) * 0.35 + ((k / ACROSS) * 2 - 1) * 0.65;
        const e = 0.004;
        const dx = (height(q + e, t) - height(q - e, t)) / (2 * e * w);
        const dz = (height(q, t + e) - height(q, t - e)) / (2 * e * LONG);
        return vertex([q * w, height(q, t), t * LONG], [-dx * up, up, -dz * up], [q, t, w, tag]);
      })));
    }
    let far = 0;
    const run = plan.map(([t, w], i) => { if (i) far += Math.hypot(w - plan[i - 1][1], (t - plan[i - 1][0]) * LONG); return far; });
    const lean = plan.map((_p, i) => {
      // (a corner is sharp: the curves on its two sides each have their own direction)
      const a = plan[Math.max(0, i - 1)]; const b = plan[Math.min(plan.length - 1, i + 1)];
      const [p, n] = [plan[i][0] === a[0] ? plan[i] : a, plan[i][0] === b[0] ? plan[i] : b];
      return [n[1] - p[1], (n[0] - p[0]) * LONG];
    });
    for (const s of [-1, 1]) {
      sheet(plan.map(([t, w], i) => Array.from({ length: 7 }, (_, k) => {
        const v = k / 6;
        const [dw, dl] = lean[i];
        return vertex([s * w, lerp(FOOT, HEAD, v), t * LONG], [-s * dl, 0, dw], [run[i], v, s, 2]);
      })));
      // the linings: a strip of kerfed willow along the foot and the head of each rib
      for (const [y0, y1] of [[FOOT - 0.05, FOOT + 1.15], [HEAD - 1.15, HEAD + 0.05]]) {
        sheet(plan.map(([t, w], i) => {
          const [dw, dl] = lean[i]; const l = Math.hypot(dw, dl) || 1;
          const inn = [-s * dl / l, 0, dw / l];
          const at = (y, d) => [s * w + inn[0] * d, y, t * LONG + inn[2] * d];
          const top = y0 < 0 ? 1 : -1;
          const [ya, yb] = y0 < 0 ? [y0, y1] : [y1, y0];
          return [
            vertex(at(ya, 0.62), inn, [run[i], 0, s, 3]), vertex(at(lerp(ya, yb, 0.72), 0.62), inn, [run[i], 0.72, s, 3]),
            vertex(at(yb, 0.05), [inn[0] * 0.5, top * 0.86, inn[2] * 0.5], [run[i], 1, s, 3]),
          ];
        }));
      }
    }
    const roomG = geometryOf(T, { position, normal, lies: [q4, 4] }, index);
    kit.bound(roomG);

    const g = positionGeometry;
    const room = kit.cell(float(instanceIndex), LONG, 1);
    // (where the room ends at a mouth, what would lie beyond it is drawn in to the mouth's own width)
    const [rl, wide1] = [S.attribute('lies', 'vec4'), S.uniform(14)];
    const rz = side.within(room.z.add(g.z));
    const rp = vec3(mix(select(rl.w.lessThan(1.5), rl.x, rl.z).mul(wide1), g.x, side.stands(room.z.add(g.z))), g.y, rz);
    const rAt = varying(world(rp), 'violAt');
    const rN = varying(kit.bend(normalGeometry, rz), 'violN');
    const rQ = varying(S.attribute('lies', 'vec4'), 'violQ');
    const rI = varying(room.id, 'violI');
    const bodies = kit.body('instrument-viols', roomG, {
      place: world(rp), count: ROOMS, order: 0,
      colour: () => {
        const p = rAt;
        const { V, dist, near } = view(p);
        const n0 = normalize(rN).toVar();
        const q = rQ;
        const part = floor(q.w.add(0.5)).toVar();
        const id = floor(rI.add(0.5)).toVar();
        const r = kit.toRoom(p).toVar();
        const alb = vec3(0).toVar();
        const emit = vec3(0).toVar();
        const n = n0.toVar();
        const rough = float(0.5).toVar();
        const ao = float(1).toVar();
        const open = float(0).toVar();
        const tone0 = mix(roles.small, roles.low, stage.flip);
        const tone1 = mix(roles.low, roles.small, stage.flip);
        S.If(part.lessThan(0.5), () => {
          // the floor: two halves of flamed maple, their flames mirrored at the seam
          const over = abs(r.x).toVar();
          const w = wood(r.z, r.x.mul(0.55), near);
          const f = flame(r.z.add(over.mul(0.34)), over, V.z);
          alb.assign(paint(MAPLE, w.tone.mul(0.5).add(f.mul(0.55)).add(0.04)));
          rough.assign(f.mul(0.12).add(0.2));
          n.assign(normalize(n0.add(vec3(w.slope.sub(0.25).mul(0.06), 0, 0))));
          const edge = abs(q.x).oneMinus().mul(q.z).toVar();
          ao.assign(sst(-0.4, 5, edge).mul(0.6).add(0.4));
          const rim = inlay(abs(edge.sub(2.1)), select(r.x.lessThan(0), float(2), float(9)), r.z, dist, tone0);
          alb.mulAssign(sst(0.04, 0.09, over).mul(0.4).add(0.6));
          // the sand: it lies where the wood stands still
          const pick = mod(id.mul(3).add(800), FIGURES.length).toVar();
          const m0 = pairs.element(S.int(mod(pick.add(note.x), FIGURES.length))).toVar();
          const m1 = pairs.element(S.int(mod(pick.add(note.y), FIGURES.length))).toVar();
          const a = q.x.mul(Math.PI / 2).toVar();
          const b = q.y.sub(0.5).mul(Math.PI).toVar();
          const swing = (m) => cos(a.mul(m.x)).mul(cos(b.mul(m.y))).sub(cos(a.mul(m.y)).mul(cos(b.mul(m.x))));
          const slope = (m) => vec2(
            sin(a.mul(m.y)).mul(cos(b.mul(m.x))).mul(m.y).sub(sin(a.mul(m.x)).mul(cos(b.mul(m.y))).mul(m.x)).mul(Math.PI / 2).div(q.z),
            cos(a.mul(m.y)).mul(sin(b.mul(m.x))).mul(m.x).sub(cos(a.mul(m.x)).mul(sin(b.mul(m.y))).mul(m.y)).mul(Math.PI / LONG),
          );
          // (a new note reaches the near floor first)
          const go = sst(0, 1, note.z.mul(2.2).sub(dist.div(130).min(1.2))).toVar();
          const dance = go.mul(go.oneMinus()).mul(4).toVar();
          const still = abs(mix(swing(m0), swing(m1), go)).div(length(mix(slope(m0), slope(m1), go)).add(0.02)).toVar();
          const col = floor(q.x.mul(0.499).add(0.5).mul(STRINGS)).toVar();
          const hit = mix(kit.heard(floor(q.x.mul(0.49).add(0.5).mul(15)), ahead(r.z)).max(0).mul(0.8), min(struck(col, r.z).y.add(ownOf(col).x.mul(0.5)), 1.6), stage.on).toVar();
          const wide = hit.mul(0.8).add(0.36).add(dance.mul(1.5)).toVar();
          const heap = exp(still.div(wide).pow(1.35).mul(-1.25)).mul(sst(0.7, 1.6, edge)).toVar();
          // grain by grain near by: thick on the line, a few strewn beside it; far off as much as they cover
          const at = r.xz.mul(9).toVar();
          const cell = floor(at).toVar();
          const own = kit.rnd(cell.x.mul(3).add(cell.y.mul(131)), 231).toVar();
          const speck = sst(0.62, 0.3, length(at.sub(cell).sub(vec2(kit.rnd(cell.x.add(cell.y.mul(71)), 232), own).mul(0.4).add(0.3))));
          const drift = kit.rel(r.xz.mul(0.09)).x.mul(0.5).add(0.72);
          const much = heap.mul(drift).mul(1.15).toVar();
          const sand = mix(much.min(1).mul(0.8), sst(0.02, 0.1, much.sub(own)).mul(max(speck, sst(0.6, 1, much))), sst(44, 16, dist)).toVar();
          alb.assign(mix(alb, mix(vec3(1, 0.9, 0.7), roles.low, 0.18), sand.mul(0.95)));
          rough.assign(mix(rough, float(0.85), sand));
          const mine = mix(tone0, tone1, sst(-0.4, 0.4, sin(q.y.mul(9).add(id))));
          emit.assign(rim.light.add(day.mul(sand).mul(0.16).mul(dayAt(p.z))).add(mine.mul(sand.mul(hit.mul(2.3).add(0.05)).add(heap.mul(heap).mul(hit).mul(0.3)))));
        }).ElseIf(part.lessThan(1.5), () => {
          // the belly: spruce, its grain along the way, the f-holes and the bar's shadow
          const w = wood(r.z, r.x.mul(1.5), near);
          alb.assign(paint(SPRUCE, w.tone.mul(1.15).sub(0.06)));
          const edge = abs(q.x).oneMinus().mul(q.z).toVar();
          ao.assign(sst(-0.4, 5, edge).mul(0.6).add(0.4));
          ao.mulAssign(sst(0, 1.6, abs(r.x.add(4.6))).mul(0.4).add(0.6));
          const rim = inlay(abs(edge.sub(2.1)), select(r.x.lessThan(0), float(0), float(11)), r.z, dist, tone1);
          emit.assign(rim.light);
          const h = holeOf(r.xz).toVar();
          S.If(abs(h.x).lessThan(HOLE.wide).and(abs(h.y).lessThan(HOLE.long)), () => {
            const d = inF(h).toVar();
            const soft = dist.mul(0.0012).add(0.02).toVar();
            open.assign(sst(soft.negate(), soft, d));
            // through the opening: its far edge, cut in the pale wood and in the full light, and the day
            const slant = V.xz.div(max(V.y, 0.08)).mul(HOLE.thick);
            const out = sst(-0.05, 0.05, inF(h.add(vec2(slant.x.mul(r.x.sign()), slant.y))));
            const cut = paint(SPRUCE, float(0.8)).mul(day).mul(1.5);
            const beyond = mix(day, vec3(1), 0.3).mul(3.1);
            // (thin wood lets a little of the day through, most near the opening)
            emit.addAssign(paint(SPRUCE, float(0.5)).mul(vec3(1, 0.5, 0.2)).mul(day).mul(exp(d.min(0).mul(1.1))).mul(0.55).mul(dayAt(p.z)));
            emit.assign(mix(emit, mix(cut, beyond, out).mul(dayAt(p.z)), open));
            alb.mulAssign(open.oneMinus());
          });
        }).ElseIf(part.lessThan(2.5), () => {
          // the ribs: flamed maple bent round the outline, a lamp's light going over it as one passes
          const w = wood(q.x, r.y.mul(1.1), near);
          const f = flame(q.x.mul(0.86), r.y, dot(V, vec3(n0.z, 0, n0.x.negate())).mul(1.6));
          const v = q.y;
          // (a second flame deeper in the wood: it goes the other way as one passes)
          const deep = flame(q.x.mul(0.43).add(31).add(V.y.mul(3)), r.y.mul(0.7), dot(V, vec3(n0.z, 0, n0.x.negate())).mul(-2.4)).toVar();
          const figure = clamp(w.tone.mul(0.34).add(f.mul(0.5)).add(deep.mul(0.36)).sub(0.02), 0, 1).toVar();
          // the lacquer: one of the scene's colours, thick and dark in patches, thin where hands and years have been, so that the gold of the wood comes through
          const coat = kit.rel(vec2(q.x.mul(0.017).add(q.z.mul(0.3)).add(id.mul(0.37)), r.y.mul(0.021).add(id.mul(0.23)).add((own1 % 17) * 0.13))).toVar();
          const thickOf = clamp(coat.x.sub(0.5).mul(2.6).add(0.62).sub(sst(0.34, 0.5, abs(v.sub(0.5))).mul(0.28)), 0, 1).toVar();
          const bareWood = paint(MAPLE, figure);
          const stain = mix(roles.other.mul(1.25), vec3(1), 0.05).mul(figure.mul(figure).mul(1.05).add(0.05));
          alb.assign(mix(bareWood, stain, thickOf.mul(0.6).add(0.36)));
          // pores: short dark strokes along the grain; and marks of the bending iron, dark bands from foot to head
          const pore = sst(0.66, 0.8, kit.rel(vec2(q.x.mul(0.16), r.y.mul(0.9))).x).mul(near).toVar();
          const iron = sst(0.56, 0.72, kit.rel(vec2(q.x.mul(0.041), 0.3 )).x).mul(sst(0.1, 0.7, coat.y.add(0.5)));
          alb.mulAssign(pore.mul(-0.45).add(1).mul(iron.mul(-0.4).add(1)));
          rough.assign(mix(float(0.19), float(0.1), thickOf).add(pore.mul(0.12)));
          n.assign(normalize(n0.add(vec3(n0.z, 0, n0.x.negate()).mul(coat.y.mul(0.014).add(w.slope.sub(0.25).mul(0.02)))).add(vec3(0, coat.z.mul(0.014), 0))));
          ao.assign(sst(-0.04, 0.24, v).mul(sst(1.04, 0.76, v)).mul(0.55).add(0.45));
          emit.assign(alb.mul(1.15).add(0.02).mul(thrown(r)));
        }).Else(() => {
          // the linings: a strip cut half through every inch so that it bends
          const kerf = abs(S.fract(q.x.mul(0.8)).sub(0.5)).toVar();
          const slit = sst(0.06, 0.12, kerf).mul(sst(60, 30, dist)).add(sst(30, 60, dist).mul(0.8)).toVar();
          const w = wood(q.x, r.y.mul(2), near);
          alb.assign(paint(SPRUCE, w.tone.add(0.12)).mul(slit.mul(0.7).add(0.3)));
          ao.assign(0.8);
          const c = select(r.y.lessThan(0), select(r.x.lessThan(0), float(3), float(8)), select(r.x.lessThan(0), float(1), float(10)));
          emit.assign(inlay(abs(q.y.sub(0.86)).mul(1.15), c, r.z, dist, select(r.y.lessThan(0), tone0, tone1)).light);
        });
        const lit = ray(p, n).mul(alb).mul(open.oneMinus());
        return kit.seal(kit.air(kit.light({ p, n, V, alb, rough, f0: vec3(0.045), ao, gloss: open.oneMinus(), emit: emit.add(lit) }), p), null, p);
      },
    });

    // ---- what stands in a room: the doorway, the corner blocks, the post, the bar under the belly ----
    const parts = [];
    const put = (geometry, tag) => parts.push([geometry, tag]);
    {
      // the doorway: a round-edged frame about the way, cut in the block where one body ends and the next begins
      const n = 72;
      const edge = outline(n, DOOR.round);
      const section = [[0, 2.4, 0, 1], [0.35, 2.75, -0.7, 0.7], [0.75, 2.95, 0, 1], [1.5, 3, 0, 1], [4.6, 3, 0, 1]];
      const across = [...section.slice().reverse().map(([d, z, a, b]) => [d, z, a, b]), ...section.map(([d, z, a, b]) => [d, -z, a, -b])];
      const pos = []; const nor = []; const idx = [];
      for (let i = 0; i <= n; i++) {
        const [cx, cy, nx, ny] = edge[i % n];
        const [ex, ey] = [cx * DOOR.x, cy * DOOR.y];
        const l = Math.hypot(nx / DOOR.x, ny / DOOR.y); const [ox, oy] = [nx / DOOR.x / l, ny / DOOR.y / l];
        for (const [d, z, a, b] of across) { pos.push(ex + ox * d, DOOR.mid + ey + oy * d, z); nor.push(a === 0 && Math.abs(z) < 2.5 ? -ox : ox * a, a === 0 && Math.abs(z) < 2.5 ? -oy : oy * a, a === 0 && Math.abs(z) < 2.5 ? 0 : b); }
      }
      const m = across.length;
      for (let i = 0; i < n; i++) for (let k = 0; k + 1 < m; k++) { const a = i * m + k; idx.push(a, a + 1, a + m, a + 1, a + m + 1, a + m); }
      const door = geometryOf(T, { position: pos, normal: nor }, idx);
      put(door, 0);
    }
    for (const [t, w] of [plan[30], plan[47]]) for (const s of [-1, 1]) put(new T.CylinderGeometry(1.25, 1.25, HEAD - FOOT, 14, 1).translate(s * (w - 1.1), (HEAD + FOOT) / 2, t * LONG), 1);
    const postT = 0.47;
    put(new T.CylinderGeometry(0.55, 0.55, 26, 18, 1).translate(14.1, 0.6, postT * LONG), 2);
    {
      const bar = curve(Array.from({ length: 12 }, (_, k) => { const t = lerp(0.13, 0.87, k / 11); return [t * LONG, belly(4.6 / 26, t) - 0.35, lerp(0.35, 1.15, Math.sin((k / 11) * Math.PI) ** 0.7), 0.42]; }), 30);
      put(swept(T, bar, outline(10, 6)).rotateY(-Math.PI / 2).translate(-4.6, 0, 0), 3);
    }
    const setG = kit.merge(parts);
    const fz = room.z.add(g.z);
    const sp = side.put(vec3(g.x, g.y, fz), fz);
    const sAt = varying(world(sp), 'violsetAt');
    const sN = varying(kit.bend(normalGeometry, fz), 'violsetN');
    const sQ = varying(vec4(g, S.attribute('part', 'float')), 'violsetQ');
    const set = kit.body('instrument-violset', setG, {
      place: world(sp), count: ROOMS, order: 0,
      colour: () => {
        const p = sAt;
        const { V, dist, near } = view(p);
        const n1 = normalize(sN).toVar();
        const n = n1.mul(select(dot(n1, V).greaterThan(0), float(-1), float(1))).toVar();
        const q = sQ;
        const part = floor(q.w.add(0.5)).toVar();
        const r = kit.toRoom(p).toVar();
        const door = part.lessThan(0.5).toVar();
        const w = wood(select(door, r.x.mul(0.9), select(part.equal(3), r.z, r.y)), select(door, r.y.mul(1.4), r.x.add(r.z).mul(1.2)), near);
        const alb = mix(paint(SPRUCE, w.tone.mul(1.1)), mix(vec3(0.17, 0.05, 0.02), vec3(0.42, 0.15, 0.05), w.tone), select(door, float(1), float(0))).toVar();
        // the frame's inlay: two dark lines and one of light between them
        const e = pow(pow(abs(r.x).div(DOOR.x), DOOR.round).add(pow(abs(r.y.sub(DOOR.mid)).div(DOOR.y), DOOR.round)), 1 / DOOR.round).sub(1).mul(11).toVar();
        const c = select(r.x.lessThan(0), float(5), float(6));
        const lay = inlay(abs(e.sub(1.7)), c, r.z, dist, mix(roles.small, roles.high, 0.3));
        const dark = sst(0.12, 0.2, abs(abs(e.sub(1.7)).sub(0.36))).toVar();
        alb.mulAssign(select(door, mix(float(0.12), float(1), dark), float(1)));
        const ao = select(part.equal(2), sst(-13, -8, r.y).mul(sst(15, 10, r.y)).mul(0.5).add(0.5), float(0.85));
        return kit.seal(kit.air(kit.light({ p, n, V, alb, rough: select(door, float(0.2), float(0.42)), f0: vec3(0.05), ao, gloss: float(1), emit: lay.light.mul(select(door, float(1), float(0))).add(ray(p, n).mul(alb)) }), p), null, p);
      },
    });

    // the rosin in the air
    const wrap = (x, c, w) => mod(x.sub(c), w).sub(w / 2).add(c);
    const dust = kit.cards('instrument-rosin', 260, (i) => vec3(
      wrap(kit.rnd(i, 171).mul(40).add(sin(U.t.mul(0.15).add(i)).mul(1.4)), U.cam.x, 40), wrap(kit.rnd(i, 172).mul(22).add(U.t.mul(-0.12)).add(U.swing.mul(0.4)), U.cam.y, 22), wrap(kit.rnd(i, 173).mul(64), U.cam.z.sub(29), 64),
    ), (i) => kit.rnd(i, 174).mul(0.02).add(0.012), (i, q, dist, p) => {
      const r = kit.toRoom(p).toVar();
      const inside = sst(-1.2, 0.4, inF(holeOf(r.xz.sub(U.tilt.mul(max(float(holeY).sub(r.y), 0))))));
      return day.mul(kit.disc(q)).mul(sst(1, 4, dist)).mul(sst(58, 28, dist)).mul(inside.mul(2.4).add(0.14)).mul(dayAt(p.z)).mul(side.stands(p.z));
    });

    const mirrored = S.uniformArray([1, 1, 1], 'float');
    return {
      objects: [bodies, set, dust],
      /** The loudest of the bands, once it has held for a moment, is the note: the sand goes over into its figure. */
      roles,
      rest: () => roles.rest(),
      update(s) {
        wide1.value = widthAt(side.end());
        roles.step(s.dt);
        const { m } = kit;
        let best = 0;
        for (let k = 1; k < 16; k++) if (m.x[k] > m.x[best] + 0.02) best = k;
        if (best !== heard.band) { heard.band = best; heard.since = s.t; }
        const now = note.value;
        const over = Math.min(1, Math.max(0, (s.t - heard.at) / 0.9));
        now.z = over;
        const want = best % FIGURES.length;
        if (over >= 1 && m.x[best] > 0.12 && want !== now.y && s.t - heard.since > 0.14 && s.t - heard.at > 1.4) {
          now.set(now.y, want, 0);
          heard.at = s.t;
        } else if (s.t < heard.at) heard.at = s.t - 1;
      },
      mask: (q, i) => sst(-0.5, 0.6, inF(vec2(q.x.mul(mirrored.element(i)), q.y))).mul(1.9),
      beam: () => roles.light.value,
      beams(s, { on }) {
        const { m } = kit;
        const [tx, tz] = [U.tilt.value.x, U.tilt.value.y];
        const out = [];
        // the f-holes of the room one is in while they are ahead, then those of the next
        let room0 = Math.floor(s.z / LONG);
        if (s.z - (room0 + 0.5) * LONG < -13) room0--;
        for (let k = 0; k < 3; k++) {
          const at = room0 - (k >> 1);
          const dir = k % 2 ? -1 : 1;
          const z = (at + 0.5) * LONG;
          mirrored.array[k] = dir;
          const fade = Math.min(1, Math.max(0, (s.z + 13 - z) / 9)) * Math.min(1, Math.max(0, (z - s.z + 1.7 * LONG) / 30));
          const by = holeY - (s.y - s.axisY);
          const clear = 1 - (0.8 + 0.1 * on) * (1 - Math.min(1, Math.max(0, (Math.hypot(s.path(z) + s.axisX + dir * HOLE.x + tx * by - s.x, (z + tz * by - s.z) * 0.6) - 6) / 9)));
          out.push([dir * HOLE.x + tx * holeY, z + tz * holeY, 5.6, 1.5 * fade * (0.8 + 0.5 * m.loud) * clear * (s.z - z < stage.day.value.z ? stage.day.value.y : stage.day.value.x), z]);
        }
        return out;
      },
      lamps(s, { lute, on }) {
        const { m, song } = kit;
        const [tx, tz] = [U.tilt.value.x, U.tilt.value.y];
        const out = [];
        let room0 = Math.floor(s.z / LONG);
        if (s.z - (room0 + 0.5) * LONG < -24) room0--;
        for (let k = 0; k < 4; k++) {
          const z0 = (room0 - (k >> 1) + 0.5) * LONG;
          const dir = k % 2 ? -1 : 1;
          const near = Math.min(1, Math.max(0, (s.z - z0 + 26) / 14)) * Math.min(1, Math.max(0, (z0 - s.z + 1.45 * LONG) / 30));
          const row = Math.floor(z0 / ROW);
          const slot = mod1(row, ROWS);
          const hit = lerp(0.5 * Math.max(0, m.x[dir > 0 ? 8 : 2]), 1.2 * lute.lamp[slot * 2], on) * (1 - 0.6 * song.build);
          // the light that comes up from where the f lies on the floor
          const sun = stage.day.value.y;
          const c = roles.tone(0, dir > 0 ? 0.1 : 0.75).clone();
          c.r = c.r * 0.6 + 0.36; c.g = c.g * 0.6 + 0.26; c.b = c.b * 0.6 + 0.14;
          const fall = holeY - FOOT;
          const x = Math.min(24, Math.max(-24, dir * HOLE.x + tx * fall));
          // (beside the camera it would be a wall of glow)
          const by = Math.min(1, Math.max(0.16, (Math.hypot(s.path(z0) + s.axisX + x - s.x, z0 + tz * fall - s.z) - 8) / 20));
          out.push([x, FOOT + 3, z0 + tz * fall, 11, c, (1.5 * sun + 1.4 * hit) * near * by, 3]);
        }
        return out;
      },
      // the room's end: a band of maple with the cello's own edging, a dark, a pale and a dark line
      mouth: {
        loop: [[-1, FOOT - 0.6], [1, FOOT - 0.6], [1, HEAD + arch * 0.4], [0.5, HEAD + arch * 0.75], [-0.5, HEAD + arch * 0.75], [-1, HEAD + arch * 0.4]],
        grow: widthAt,
        face: ({ p, n, V, near, q }) => {
          const w = wood(q.x, q.y.add(q.z), near);
          const by = abs(q.y.sub(2.45)).toVar();
          const edge = sst(1.9, 2.1, abs(q.z)).toVar();
          const alb = mix(paint(MAPLE, w.tone.mul(0.5).add(flame(q.x, q.y, float(0)).mul(0.4))), vec3(0.03, 0.02, 0.015), sst(0.34, 0.28, by).mul(edge));
          return { p, n, V, alb: mix(alb, vec3(0.8, 0.62, 0.36), sst(0.13, 0.08, by).mul(edge)), rough: float(0.28), f0: vec3(0.05), emit: ray(p, n).mul(alb).mul(0.5) };
        },
      },
      solid: (x, y, z) => {
        const t = mod1(z, LONG) / LONG;
        const k = plan.findIndex(([at]) => at >= t);
        const w = k < 1 ? plan[0][1] : lerp(plan[k - 1][1], plan[k][1], (t - plan[k - 1][0]) / (plan[k][0] - plan[k - 1][0] || 1));
        const q = Math.min(1, Math.abs(x) / w);
        if (Math.abs(x) > w - 0.7 || y < floorY(q, t) + 0.2 || y > belly(q, t) - 1.6) return true;
        if (Math.hypot(x - 14.1, (t - postT) * LONG) < 0.9) return true;
        const off = Math.min(t, 1 - t) * LONG;
        return off < 3.2 && (Math.abs(x / DOOR.x) ** DOOR.round + Math.abs((y - DOOR.mid) / DOOR.y) ** DOOR.round) > 1;
      },
      dispose: () => letter.dispose(),
    };
  },
};
