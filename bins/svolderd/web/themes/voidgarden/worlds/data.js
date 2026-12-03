/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The data world: the land as a field of glyphs that rises out of the ground, with screen columns standing in the
// space beside the flight; reached as the glyph land rises (the `glyph-rise` journey), shown alone with
// `?vg-debug=world:data`. The module is the contract of worlds/index.js (`{ name, off, flight, build, update,
// journey, dispose }`, one made for each mount).
//
//   the land       its height is a fraction (`relief`, 0.35 to 0.6 by seed) in stepped terraces, scaled by the rise
//                  (0 flat to 1 whole); the land's colour hook lays the glyph field over the dark lit ground: a cell
//                  of `cell` units shows one character of the marks layer's atlas (`ctx.atlas`, the signed-distance
//                  letters it made once: this world makes no atlas of its own), the character and the glow moving
//                  by a style the seed picks (`DATA_STYLES`: rain, streams of glyphs running toward the camera;
//                  ledger, rows of words scrolling sideways; static, cells flickering on and off)
//   the streams    the land's glyph field is code, not single letters: a few sparse streams (`STREAM`: a lane `lane` units wide, a
//                  segment `seg` long along the flight, the chance `present` that a segment holds one), each of a size of
//                  its own (`STREAM.sizes` times the cell), lines of characters of ragged length scrolling toward the camera
//                  like a terminal's output, coloured by token (keywords the palette's first colour, numbers a third turned
//                  from them, comments the second dimmed, names between; tsl/code-text.js)
//   the columns    `COLUMNS.count` tall glass cubes (see-through prisms with lit edges and code scrolling up inside their faces
//                  and a prompt row at the foot whose cursor block blinks on the beat events), standing apart from the
//                  flight line (one instanced draw of its own, added to the scene while the world shows and freed
//                  with it; the budget's `wfx` gates it: a phone has the land only). Their place is a function of
//                  the camera's depth and the instance (`columnSlot`, the GPU's twin): a column that falls behind
//                  the camera comes back at `COLUMNS.range` ahead, on the other side, out of sight in the fog
//   the rise       `riseOf(J)` (0 to 1) is the journey's: the land comes up over its second half and fades back down in
//                  the way out; a still or a warp shows the risen land
//   the flight     a slow S over the land at its usual height (`dataLine`)
// y convention of the glyphs: a glyph lies on the ground upright for a camera looking toward -z (its top toward -z,
// the atlas's rows count from the bottom: `cellUV`); on a column its top is up the screen. Nothing here reads
// `screenUV`. Nothing a frame allocates: the uniforms are written in place.

import { hashStr, mulberry } from '../rng.js';
import { frameLevel } from '../layers/marks.js';
import { ATLAS } from '../layers/marks-plan.js';
import { codeCell, hash21, inkOf } from '../tsl/code-text.js';

export const DATA_STYLES = Object.freeze(['rain', 'ledger', 'static']);

/** The columns: how many, how far ahead they stand (units), how near the flight line they may, and how far
 * beyond that. */
export const COLUMNS = Object.freeze({
  count: 22, range: 260, lane: 7, spread: 38, cell: 0.8, width: Object.freeze([2.6, 3.4]), height: Object.freeze([22, 34]),
});

/** The land's streams: the lane's width and a segment's length along the flight (units), the chance a segment holds a
 * stream, the cell sizes (times the data space's `cell`) and the scroll speed (cells a second). */
export const STREAM = Object.freeze({
  lane: 14, seg: 110, present: 0.3, sizes: Object.freeze([0.3, 0.5, 0.95]), speed: Object.freeze([0.8, 2.6]),
});

/** The numbers of the land. */
export const DATA = Object.freeze({
  relief: Object.freeze([0.35, 0.6]),
  cell: Object.freeze([1.5, 2.3]),
});

const TAU = Math.PI * 2;

/** The land's integer lattice hash (layers/land.js `latticeHash`, the GPU's `terrainNodes().lattice` bit for
 * bit), repeated here because the land's module imports the post chain, which imports the worlds. */
export function latticeHash(ix, iy) {
  let h = (Math.imul(ix | 0, 0x1f3d5b79) + Math.imul(iy | 0, 0x2a6e4c0b) + 0x6b43a9b5) | 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 8) / 16777216;
}

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const sst = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The data space of `seed`: `{ style, relief, cell, phase, amp }`. Pure. */
export function dataOf(seed) {
  const r = mulberry(hashStr(`data${seed}`));
  const [r0, r1] = DATA.relief;
  const [c0, c1] = DATA.cell;
  return {
    style: DATA_STYLES[Math.min(DATA_STYLES.length - 1, Math.floor(r() * DATA_STYLES.length))],
    relief: r0 + r() * (r1 - r0),
    cell: c0 + r() * (c1 - c0),
    phase: r() * TAU,
    amp: 4 + r() * 8,
  };
}

/** The terrace step of the land (units). */
export const TERRACE = 1.6;

/** The land's height in the data world from the land's own `h`: above the water a fraction in terraces (the step
 * half blended in), scaled by `rise`; the bed as it was. */
export function dataHeight(h, relief, rise = 1) {
  if (h <= 0) return h;
  const y = h * relief;
  return (y + (Math.floor(y / TERRACE + 0.5) * TERRACE - y) * 0.5) * rise;
}

/** The flight line of a data space `{ phase, amp }`. */
export function dataLine({ phase, amp }) {
  return {
    flightX: (z) => amp * (Math.sin(z * 0.009 + phase) + 0.45 * Math.sin(z * 0.023 + phase * 1.7)),
    flightY: () => 0,
  };
}

/** How far the land has risen (0 to 1) for the journey state `J`: 1 with no glyph-rise; the rise comes over the
 * journey's second half, the way out takes it back over the first. */
export function riseOf(J) {
  if (!J || J.kind !== 'glyph-rise') return 1;
  return J.reverse ? 1 - sst(0.08, 0.5, J.k) : sst(0.5, 0.92, J.k);
}

/** The camera's move in the glyph rise (`MOVES['glyph-rise']`): it sinks toward the land and tips up at the
 * glyphs coming off it, surging a little forward; one smooth bump from nothing to nothing (the way back is the same bump). */
export function moveGlyphRise(pose, k) {
  const b = Math.sin(Math.PI * clamp(k)) ** 2;
  pose.y -= 1.6 * b;
  pose.lookY += 4 * b;
  pose.z -= 10 * b;
  pose.lookZ -= 10 * b;
}

/** The place of column `i` for a camera at depth `camZ` and the data space `look`, written into `out`:
 * `{ x, y, z, w, h }` (centre x, bottom, depth, width, height). The GPU computes the same from the lattice hash. */
export function columnSlot(look, i, camZ, out = {}) {
  const { range } = COLUMNS;
  const base = latticeHash(i, 1) * range;
  const lap = Math.floor((camZ - base) / range);
  const z = base + range * lap;
  const side = (((lap % 2) + 2) % 2 < 1 ? 1 : -1) * (latticeHash(i, 3) < 0.5 ? 1 : -1);
  const lane = COLUMNS.lane + latticeHash(i, 4) * COLUMNS.spread;
  out.x = dataLine(look).flightX(z) + side * lane;
  out.z = z;
  out.w = COLUMNS.width[0] + latticeHash(i, 5) * COLUMNS.width[1];
  out.h = COLUMNS.height[0] + latticeHash(i, 6) * COLUMNS.height[1];
  out.y = 1 + latticeHash(i, 7) * 10;
  return out;
}

/** The atlas's texture coordinates of character `idx` at (`fx`, `up`) in the glyph's cell, both 0 to 1 and `up` 0 at
 * the glyph's bottom: the rows count from the bottom of the texture, the character 0 at the top row. */
export function cellUV(idx, fx, up) {
  const { cols, rows } = ATLAS;
  const col = idx % cols;
  const row = Math.floor(idx / cols);
  return [(col + fx) / cols, (rows - 1 - row + up) / rows];
}

/** The data words: `data:<style>` keeps one style, for the stills and the look runs. */
export const isDataWord = (w) => w.startsWith('data:') && DATA_STYLES.includes(w.slice(5));

/** The style the address asks for, or null. */
export function askedData(search) {
  const words = new URLSearchParams(search ?? '').get('vg-debug');
  const w = words ? words.split(',').map((x) => x.trim().toLowerCase()).find(isDataWord) : null;
  return w ? w.slice(5) : null;
}

export const createData = () => {
  const st = {
    ctx: null, look: dataOf(0), U: null, stash: null, mirror: null, height: null, squashed: null, rise: 1,
    mesh: null, geometry: null, material: null,
  };
  let flow = 0;
  let cursor = 0;
  let shown = 0;
  let fx = null;
  let lastTime = null;

  const uniforms = (ctx) => {
    if (st.U) return st.U;
    const { S } = ctx;
    st.U = {
      style: S.uniform(0),
      relief: S.uniform(0.45),
      cell: S.uniform(1.8),
      rise: S.uniform(1),
      flow: S.uniform(0),
      amp: S.uniform(6),
      phase: S.uniform(0),
      cursor: S.uniform(0.5),
    };
    return st.U;
  };

  /** The third colour of the code: the palette's first turned a third of the circle (a node, from the two colours). */
  const cols = () => {
    const { u, S } = st.ctx;
    const { mix } = S;
    return { a: u.colA, b: u.colB, c: mix(u.colA.zxy, u.colB.yzx, 0.5) };
  };

  const vertex = (node) => {
    const { S } = st.ctx;
    const U = st.U;
    const { vec3, floor, mix, select, varying } = S;
    const y = node.y.mul(U.relief);
    const terraced = mix(y, floor(y.div(TERRACE).add(0.5)).mul(TERRACE), 0.5);
    const placed = vec3(node.x, select(node.y.greaterThan(0), terraced.mul(U.rise), node.y), node.z);
    st.stash = varying(placed, 'dtW');
    return placed;
  };

  const colour = (col) => {
    if (!st.stash) return col;
    const { S, u, lib } = st.ctx;
    const U = st.U;
    const lat = st.ctx.land.nodes.lattice;
    const {
      float, vec2, vec4, floor, fract, mix, mod, pow, select, step, length, smoothstep, clamp, cameraPosition,
    } = S;
    const p = st.stash.xz;
    const dist = length(st.stash.sub(cameraPosition));
    // the streams: a lane's segment holds one (sparsely), at a size of its own
    const laneId = floor(p.x.div(STREAM.lane));
    const offset = hash21(S, laneId, float(3.3)).mul(STREAM.seg);
    const segId = floor(p.y.add(offset).div(STREAM.seg));
    const key = hash21(S, laneId.add(segId.mul(7.7)), float(1.9));
    const present = step(key, STREAM.present);
    const sizeClass = floor(hash21(S, laneId, segId.add(5)).mul(3));
    const size = select(sizeClass.lessThan(0.5), float(STREAM.sizes[0]), select(sizeClass.lessThan(1.5), float(STREAM.sizes[1]),
      float(STREAM.sizes[2]))).mul(U.cell);
    const q = vec2(p.x.sub(laneId.mul(STREAM.lane)).div(size), p.y.div(size));
    // the ledger style slides the lines sideways, the static style rolls the characters, the rain scrolls the lines (all of them scroll)
    const speed = hash21(S, laneId.add(segId), float(8.8)).mul(STREAM.speed[1] - STREAM.speed[0]).add(STREAM.speed[0]);
    const roll = q.y.sub(U.flow.mul(speed).mul(select(U.style.lessThan(1.5), float(1), float(0.4))));
    const rowId = floor(roll).add(laneId.mul(131)).add(segId.mul(17));
    // the ledger style slides each line sideways its own way (wrapping inside the lane)
    const dir = hash21(S, rowId, float(313)).sub(0.5).mul(2);
    const qx = q.x.sub(select(U.style.equal(1), U.flow.mul(0.9).mul(dir), float(0)));
    const id = vec2(mod(floor(qx), floor(float(STREAM.lane).div(size))), rowId);
    const f = vec2(fract(qx), float(1).sub(fract(roll)));
    const tick = floor(U.flow.mul(select(U.style.greaterThan(1.5), float(1.6), float(0.25))).add(hash21(S, id.x, id.y).mul(30)));
    const soft = clamp(dist.mul(0.004), 0, 0.3);
    const g = codeCell(S, st.ctx.atlas, id, f, select(U.style.greaterThan(1.5), tick, float(0)), soft);
    const tone = inkOf(S, g.kind, cols());
    // the styles' own light: rain a bright head with the lines behind it fading, ledger words that are lit or dark, static cells on and off
    const head = fract(U.flow.mul(0.2).mul(speed).add(key).sub(rowId.div(20)));
    const rainLit = pow(float(1).sub(head), float(3)).mul(0.9).add(0.1);
    const ledgerLit = step(0.28, hash21(S, floor(id.x.div(5)).add(laneId.mul(7)), rowId)).mul(0.85).add(0.15);
    const staticLit = step(0.55, hash21(S, id.x.add(tick.mul(7)), rowId)).mul(0.9).add(0.1);
    const lit = select(U.style.lessThan(0.5), rainLit, select(U.style.lessThan(1.5), ledgerLit, staticLit));
    const far = float(1).sub(smoothstep(40, 150, dist));
    const peak = smoothstep(0, 6, st.stash.y).mul(0.4).add(0.6);
    const panel = u.colB.mul(0.02).mul(present);
    const ink = tone.mul(g.cover).mul(lit).mul(present).mul(far).mul(peak).mul(u.bass.mul(0.5).add(u.high.mul(0.3)).add(1.2)).add(panel.mul(far));
    const lit2 = lib ? lib.frost(ink, u.frost).mul(u.fade) : ink;
    const ground = col.rgb.mul(mix(float(0.12), float(1), smoothstep(120, 320, dist)));
    return vec4(mix(col.rgb, ground.add(lit2), U.rise), col.a);
  };

  /** The columns: one instanced draw of `COLUMNS.count` glass cubes placed by the camera's depth. Each face is see-through
   * (the far faces show through the near ones: additive light, no depth write), its code scrolling up, its edges lit, a
   * prompt row at the foot with a cursor block (`cursor`, the beat's). */
  const makeColumns = (ctx) => {
    const { T, S, u, lib } = ctx;
    const U = st.U;
    const {
      float, vec2, vec3, vec4, floor, fract, mix, mod, pow, select, min, max, abs, smoothstep, length, sin, step, dot, normalize,
      instanceIndex, positionGeometry, normalGeometry, varying, cameraPosition, uv,
    } = S;
    const lat = ctx.land.nodes.lattice;
    const i = float(instanceIndex);
    const rnd = (k) => lat(i, float(k));
    const base = rnd(1).mul(COLUMNS.range);
    const lap = floor(cameraPosition.z.sub(base).div(COLUMNS.range));
    const z = base.add(lap.mul(COLUMNS.range));
    const side = select(mod(lap, 2).lessThan(1), float(1), float(-1)).mul(select(rnd(3).lessThan(0.5), float(1), float(-1)));
    const lineX = U.amp.mul(sin(z.mul(0.009).add(U.phase)).add(sin(z.mul(0.023).add(U.phase.mul(1.7))).mul(0.45)));
    const x = lineX.add(side.mul(rnd(4).mul(COLUMNS.spread).add(COLUMNS.lane)));
    const width = rnd(5).mul(COLUMNS.width[1]).add(COLUMNS.width[0]);
    const height = rnd(6).mul(COLUMNS.height[1]).add(COLUMNS.height[0]);
    const y0 = rnd(7).mul(10).add(1);
    const material = new T.MeshBasicNodeMaterial();
    material.transparent = true;
    material.depthWrite = false;
    material.side = T.DoubleSide;
    material.blending = T.AdditiveBlending;
    const place = vec3(x.add(positionGeometry.x.mul(width)), y0.add(positionGeometry.y.add(0.5).mul(height)),
      z.add(positionGeometry.z.mul(width)));
    material.positionNode = place;
    const here = varying(place, 'dcP');
    const size = varying(vec3(width, height, rnd(8)), 'dcSize');
    const iv = varying(i, 'dcI');
    const dist = varying(length(vec3(x, y0.add(height.mul(0.5)), z).sub(cameraPosition)), 'dcDist');
    const n = varying(normalGeometry, 'dcN');
    // a side face: its own code; the top and bottom: the glass and the edges only
    const sideFace = step(abs(n.y), 0.5);
    const faceId = floor(n.x.mul(1.5).add(n.z.mul(2.5)).add(4));
    const cell = COLUMNS.cell;
    const loc = vec2(uv().x.mul(size.x), uv().y.mul(size.y)).div(cell);
    const sp = size.z.mul(1.6).add(0.5);
    const up = loc.y.sub(U.flow.mul(sp));
    const lineRow = floor(up);
    // the prompt row: the foot's first two lines stay (no scroll), the cursor block in them
    const foot = step(loc.y, 2.2);
    const id = vec2(floor(loc.x), lineRow.add(iv.mul(61)).add(faceId.mul(23)));
    const f = vec2(fract(loc.x), fract(up));
    const tick = floor(U.flow.mul(0.5).add(lat(id.x.add(iv.mul(40)), float(3)).mul(30)));
    const g = codeCell(S, ctx.atlas, id, f, tick, float(0.04), { min: 3, max: Math.max(3, Math.floor(COLUMNS.width[1] / cell)), comment: 0.12 });
    const tone = inkOf(S, g.kind, { a: u.colA, b: u.colB, c: mix(u.colA.zxy, u.colB.yzx, 0.5) });
    const trail = pow(fract(up.div(-14).add(lat(id.x.add(iv.mul(40)), float(5)))), 2).mul(0.6).add(0.4);
    const code = tone.mul(g.cover).mul(trail).mul(sideFace).mul(float(1).sub(foot)).mul(1.5);
    // the prompt: a block where the next character goes, lit by the cursor
    const px = loc.x.sub(1.6);
    const block = step(0, px).mul(step(px, 1)).mul(step(0.1, loc.y)).mul(step(loc.y, 1.9)).mul(foot).mul(sideFace);
    const cursor = u.colA.mul(block).mul(U.cursor).mul(2.2);
    const edgeD = min(min(uv().x.mul(size.x), float(1).sub(uv().x).mul(size.x)),
      min(uv().y.mul(size.y), float(1).sub(uv().y).mul(size.y)));
    const edge = float(1).sub(smoothstep(0.03, 0.14, edgeD));
    // glass: a faint body tint, brighter toward the grazing view (the sheen), the edges lit in the palette's second colour
    const view = normalize(cameraPosition.sub(here));
    const graze = pow(float(1).sub(abs(dot(view, normalize(n)))), 2);
    const tint = mix(u.colA, u.colB, smoothstep(0, 1, uv().y));
    const glass = tint.mul(graze.mul(0.16).add(0.05));
    const rails = mix(u.colB, u.colA, size.z).mul(edge).mul(0.9);
    const fade = smoothstep(0, 0.05, uv().y).mul(smoothstep(4, 14, dist))
      .mul(float(1).sub(smoothstep(COLUMNS.range * 0.55, COLUMNS.range * 0.92, dist)));
    const ink = glass.add(rails).add(code).add(cursor).mul(fade).mul(U.rise).mul(u.bass.mul(0.6).add(1));
    material.colorNode = vec4(lib ? lib.finish(ink, u) : ink, 1);
    const geometry = new T.BoxGeometry(1, 1, 1);
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.count = 0;
    ctx.scene.add(mesh);
    st.mesh = mesh;
    st.geometry = geometry;
    st.material = material;
  };

  return Object.freeze({
    name: 'data',
    off: Object.freeze(['flora']),
    journey: Object.freeze({ from: 'ground', kind: 'glyph-rise' }),
    flight: () => dataLine(st.look),
    /** For the checks: the uniforms' values. */
    probe: () => ({ flow, rise: st.U.rise.value, style: st.U.style.value, cursor: shown }),

    build(ctx, seed) {
      st.ctx = ctx;
      const look = dataOf(seed);
      const asked = askedData(globalThis.location?.search);
      st.look = asked ? { ...look, style: asked } : look;
      const U = uniforms(ctx);
      U.style.value = DATA_STYLES.indexOf(st.look.style);
      U.relief.value = st.look.relief;
      U.cell.value = st.look.cell;
      U.amp.value = st.look.amp;
      U.phase.value = st.look.phase;
      U.rise.value = 1;
      flow = 0;
      cursor = 0;
      lastTime = null;
      st.rise = 1;
      fx = null;
      const mirror = ctx.land?.mirror ?? null;
      if (mirror) {
        const { relief } = st.look;
        const was = mirror.height;
        st.mirror = mirror;
        st.height = was;
        st.squashed = (x, z, oct) => dataHeight(was(x, z, oct), relief, st.rise);
        mirror.height = st.squashed;
      }
      ctx.world.vertex = vertex;
      ctx.world.colour = colour;
      if (ctx.atlas && ctx.land?.nodes?.lattice) makeColumns(ctx);
    },

    update(ctx, frame) {
      const U = st.U;
      if (!U) return;
      fx ??= frame.wfx !== false;
      const level = frameLevel(frame);
      // the scene's seconds (the rig's time: mute stops it, pause slows it); Still and reduced motion stop here
      const now = frame.u?.time ?? 0;
      const dt = level > 0 && lastTime !== null ? Math.min(0.25, Math.max(0, now - lastTime)) : 0;
      lastTime = now;
      flow += dt;
      U.flow.value = flow;
      st.rise = riseOf(frame.vj?.journey);
      U.rise.value = st.rise;
      // the cursor block: a blink on each beat event (a steady half-lit one with no motion: Still, a pause, a mute)
      const still = level === 0 || Boolean(frame.cues?.mute) || Boolean(frame.cues?.pause);
      cursor *= Math.exp(-dt * 6);
      if (!still && frame.events) for (const e of frame.events) if (e.type === 'beat') cursor = 1;
      shown = still ? 0.5 : cursor;
      U.cursor.value = shown;
      if (st.mesh) {
        st.mesh.count = fx ? COLUMNS.count : 0;
        st.mesh.visible = fx;
      }
    },

    dispose(ctx) {
      if (st.mirror && st.mirror.height === st.squashed) st.mirror.height = st.height;
      st.mirror = null;
      st.height = null;
      st.squashed = null;
      st.stash = null;
      if (st.mesh) {
        (ctx ?? st.ctx).scene.remove(st.mesh);
        st.geometry.dispose();
        st.material.dispose();
        st.mesh = null;
        st.geometry = null;
        st.material = null;
      }
    },
  });
};
