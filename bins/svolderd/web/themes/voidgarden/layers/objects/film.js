/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The objects layer's film group (task 3.5): the light-wall bike, the terminal-screen tower, a retro car on a
// neon road and floating TV sets. The bike and the tower are kinds of the plan that this module draws (`TAKES`).
// The module's contract (objects.js builds and steps every group the same way):
//
//   KINDS                 the group's new kinds, names in objects-plan.js's CATEGORIES
//   READY                 the kinds of `KINDS` that draw something now
//   TAKES                 the plan's old kinds this module draws itself: the plan writes nothing for them
//   TRAITS                `{ life, size, sky, moving }` for the plan
//   createFilm()          `{ kinds, build(ctx), update(frame, out), dispose() }`: `build` makes the group's three
//                         object once for a mount; `update` runs after the plan's step and writes through `out`
//                         (`out.put.light / glyph`, `out.moment(kind)`, `out.vis(kind)`, `out.react`, `out.t`,
//                         `out.qs`, `out.size(kind|null)`, `out.help.reach`)
//
// What is drawn:
//   bike     a wheel-and-frame silhouette of lights; behind it a light wall: a strip of continuous vertical quads
//            standing along the path it rode (shared vertices, so no gaps), fading with age: panes in the scene's three
//            colours, the light in each at the level of a band of the sound, strands of light running through them all, a
//            flash back from the bike on every beat, a bright edge, and its light on the ground;
//            the path weaves across the view so the wall shows its face
//   tower    a four-faced glass tower: each face three or four columns of terminal screens by five to nine
//            lines, under a flat clear glass top (one pane, a faint tint and a thin lit edge); each screen shows streams of characters from the marks layer's atlas
//            going up a line at a time, each at its own pace and place (the cells are made by `screenCell`,
//            a pure function of the seed); `vj-title` near a live tower writes the track's title across one
//            row of its front face
//   car      a retro wedge seen from behind on a road of light that runs on ahead of it
//   tvs      four sets floating over the bank; each screen shows a small copy of the held frame
//            (`ctx.held`: the post chain's pair of targets; none: nothing is drawn)
// Motion Calm halves the streams, the bobbing, the car's speed, the road's chase and the TVs' flicker; Still
// freezes them and the TVs keep the picture they have. The wall's shape does not depend on the
// level or the beat (only its first stretch behind the bike does). Nothing here allocates in a step: every table is made once.

import {
  hx, CHARS, ATLAS, titleGlyphs, TITLE_SPACE, FLAT_WORLD,
} from '../marks-plan.js';
import { clamp, sst as smooth } from '../../num.js';
import { frameLevel } from '../marks.js';

export const KINDS = Object.freeze(['car', 'tvs']);
export const READY = Object.freeze(['car', 'tvs']);
export const TAKES = Object.freeze(['bike', 'tower']);
export const TRAITS = Object.freeze({
  life: Object.freeze({ car: 20, tvs: 24 }),
  size: Object.freeze({ car: 1.8, tvs: 1.5 }),
  sky: Object.freeze({}),
  moving: Object.freeze(['car']),
});

const TAU = Math.PI * 2;

// ---- the bike's light wall

/** The wall's numbers: samples along the path, the height of the sheet, the age at its far end, the fade's
 * exponent, the sideways weave of the path (units, and the length of one wave along it) and the share of the
 * wall next to the bike that the beat and the Motion level may move; a pane's length along the path, how far to
 * either side its light reaches on the ground (units), and how fast a beat's flash runs back (units a second). */
export const WALL = Object.freeze({
  samples: 40, height: 4.5, trailS: 3.4, fadePow: 1.15, sway: 7, wave: 64, near: 0.15,
  pane: 2.6, spill: 3.4, flash: 46,
});

/**
 * Fill the wall's vertices: `n` stations from the bike (`zh`) back along its path to `zh + len`; each station is
 * a pair (foot, top) at the same x and z, so the quads between two stations share their edge (the sheet is `boost`
 * times higher at the bike, back to its own height at `near` of the length). `out.pos` takes
 * x y z of vertex 2j (the foot) and 2j + 1 (the top); `out.alpha` the age fade of both (1 at the bike, 0 at the
 * far end). `pathX(z)` and `groundY(x, z)` are the world's. Returns `n`.
 */
export function wallStrip(out, {
  zh, len, n = WALL.samples, pathX, groundY, height = WALL.height, fadePow = WALL.fadePow, boost = 1,
  near = WALL.near,
}) {
  for (let j = 0; j < n; j++) {
    const f = j / (n - 1);
    const z = zh + f * len;
    const x = pathX(z);
    const y0 = groundY(x, z) + 0.12;
    const h = height * (1 - 0.3 * f) * (1 + (boost - 1) * Math.max(0, 1 - f / near));
    const a = 2 * j * 3;
    out.pos[a] = x;
    out.pos[a + 1] = y0;
    out.pos[a + 2] = z;
    out.pos[a + 3] = x;
    out.pos[a + 4] = y0 + h;
    out.pos[a + 5] = z;
    const fade = (1 - f) ** fadePow;
    out.alpha[2 * j] = fade;
    out.alpha[2 * j + 1] = fade;
  }
  return n;
}

/** The triangles of the strip of `n` stations: two per quad, the quad's far pair being the next quad's near pair. */
export function wallIndex(n, out = new Uint16Array(6 * (n - 1))) {
  for (let j = 0; j < n - 1; j++) {
    const a = 2 * j;
    out.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], j * 6);
  }
  return out;
}

// ---- the terminal tower

/** The tower's numbers: a screen's size in units, the characters across and the lines on one (and the slots a
 * screen keeps: one more than it shows each side, for the line that enters and the one that leaves). */
export const TOWER = Object.freeze({
  panelW: 3.4, panelH: 3.2, textCols: 5, textLines: 3, slots: 4, maxCols: 4, maxRows: 9, faces: 4, glassAlpha: 0.9,
});
const PER = TOWER.textCols * TOWER.slots;
const MAXP = TOWER.faces * TOWER.maxCols * TOWER.maxRows;

/** The tower of a seed `k`: `{ faces: 4, cols, rows }`, three or four columns of screens by five to nine lines
 * on each face (a screen `p` is on face `floor(p / (cols * rows))`). */
export function towerLayout(k, out = { faces: 4, cols: 3, rows: 5 }) {
  out.faces = TOWER.faces;
  out.cols = hx(k, 0, 61) < 0.5 ? 3 : 4;
  out.rows = 5 + Math.floor(hx(k, 0, 62) * (TOWER.maxRows - 4));
  return out;
}

/** The atlas cell of character `ch` of line `line` on screen `panel` of the tower `k`: an index of the marks
 * layer's `CHARS`, or -1 for a blank (about a fifth, so the lines read as words). */
export function screenCell(k, panel, line, ch) {
  if (hx(k, panel * 131 + line, 40 + ch) < 0.2) return -1;
  return Math.floor(hx(k, panel * 977 + line, ch + 17) * CHARS.length);
}

/** How fast screen `panel` of tower `k` streams, lines a second. */
export const streamSpeed = (k, panel) => 0.5 + 0.9 * hx(k, panel, 33);

// ---- the title on the tower

/** The least and the most of a title's life on the tower, seconds. */
export const TITLE_S = Object.freeze([4, 6]);

// ---- the TV sets

/** The sets and the screens' size in units. */
export const TVS = Object.freeze({ count: 4, w: 6.4, h: 4.8 });
/** The seconds between two captures of the held frame (while no stage of the VJ holds it). */
const TV_REFRESH_S = 3;
/** The spacing of the screen's taps over the held frame, in the frame's own uv. */
const TV_TAP = 0.0028;

/** The pose of TV `i` of a set `k` at age `a` into `out[o..o+3]` as x offset, height above the ground,
 * z offset, yaw; `lv` the Motion level (the bob is 0 at Still). */
export function tvPose(k, i, a, lv, out, o = 0) {
  const ph = hx(k, i, 71) * TAU;
  out[o] = (hx(k, i, 72) - 0.5) * 22;
  out[o + 1] = 5 + hx(k, i, 73) * 9 + Math.sin(a * 0.7 + ph) * 0.7 * lv;
  out[o + 2] = (hx(k, i, 74) - 0.5) * 26;
  out[o + 3] = (hx(k, i, 75) - 0.5) * 0.9 + Math.sin(a * 0.31 + ph) * 0.12 * lv;
}

// ---- the road and the car

/** The bike's scale (its wheel is 0.55 of it) and the car's. */
const BIKE_K = 3.4;
const CAR_K = 2;
const ROAD_N = 40;
const ROAD_LEN = 130;
const ROAD_BEHIND = 30;
const CAR_V = 7;

/** The group's drawing for one mount. */
export const createFilm = () => {
  let ctx = null;
  const group = { object: null };
  // the bike's wall
  const wallPos = new Float32Array(WALL.samples * 2 * 3);
  const wallAlpha = new Float32Array(WALL.samples * 2);
  const wallV = new Float32Array(WALL.samples * 2);
  for (let j = 0; j < WALL.samples; j++) wallV[2 * j + 1] = 1;
  const wallOut = { pos: wallPos, alpha: wallAlpha };
  const wallSpec = {
    zh: 0, len: 0, n: WALL.samples, pathX: null, groundY: null, height: WALL.height, fadePow: WALL.fadePow, boost: 1,
  };
  const tables = [];
  const spillPos = new Float32Array(WALL.samples * 2 * 3);
  const wall = {
    mesh: null, vis: null, pos: null, age: null, shown: false, spill: null, spillAt: null, zh: null, runs: null, across: null,
    index: null, pulse: 0, turn: 0, t: 0,
  };
  // the tower's screens
  const cells = new Float32Array(MAXP * PER);
  const panels = new Float32Array(MAXP * 4);
  const phase = new Float32Array(MAXP);
  const base = new Int32Array(MAXP);
  const lay = { faces: 4, cols: 3, rows: 5 };
  const tower = {
    born: -1, k: 0, n: 0, g: 0, dirty: false, panelsMesh: null, glyphMesh: null, titleAt: -1, titleLife: 0,
    titleN: 0, titleRow: 0, shown: 0, topMesh: null,
  };
  const titleCells = new Uint8Array(24);
  const tw = {
    o: null, cols: null, rows: null, vis: null, cellTable: null, panelTable: null,
  };
  // the car and its road
  const roadY = new Float32Array(3 * ROAD_N);
  const car = {
    born: -1, k: 0, dist: 0, chase: 0, zc: 0,
  };
  // the TV sets
  const tvPoses = new Float32Array(TVS.count * 4);
  const tvA = new Float32Array(TVS.count * 4);
  const tvB = new Float32Array(TVS.count * 4);
  const tv = {
    born: -1, k: 0, ready: false, asked: false, askedAt: -1e9, bodyMesh: null, screenMesh: null, tex: null,
    aBuf: null, bBuf: null, shown: 0, held: null, flick: 0, blink: 0,
  };
  const probe = {
    wallVisible: false, towerCols: 0, towerRows: 0, towerFaces: 0, towerPanels: 0, titleOn: false, tvShown: 0, cells,
    wallPos, wallAlpha, tower, tv, phase, panels, tables, car,
  };

  /** The world's flight line (the river's unless the world has its own), the river's bank and the ground from the
   * land's mirror (flat while there is none). */
  let terrain = null;
  const world = {
    riverX: (z) => (terrain ? (terrain.flightX ?? terrain.riverX)(z) : FLAT_WORLD.riverX(z)),
    half: (z) => (terrain ? terrain.riverS(z) + terrain.params.ter[3] * 1.05 : FLAT_WORLD.half(z)),
    ground: (x, z) => {
      const h = terrain ? Math.max(0, terrain.height(x, z, 5)) : FLAT_WORLD.ground(x, z);
      return ctx?.melt?.lift(x, z, h) ?? h;
    },
  };
  const useTerrain = () => {
    terrain = ctx?.land?.mirror ?? null;
  };
  // the bound functions, made once (they read `world` and the bike's side and seed through `cur`)
  const cur = { side: 1, k: 0 };
  const pathX = (z) => world.riverX(z) + cur.side * (world.half(z) + 9)
    + WALL.sway * Math.sin((z * TAU) / WALL.wave + (cur.k % 628) / 100);
  const groundAt = (x, z) => world.ground(x, z);
  wallSpec.pathX = pathX;
  wallSpec.groundY = groundAt;

  /** A row of lights along a segment of the car's rear (local x, y at the rear plane). */
  const strip = (out, x0, z0, y0, x1, y1, n, hue, size, lit) => {
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      out.put.light(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, z0, hue, size, lit);
    }
  };

  // ---- build

  function build(c) {
    ctx = c;
    const {
      T, S, lib, u,
    } = c;
    const g = new T.Group();
    group.object = g;
    const {
      float, vec2, vec3, vec4, mix, clamp: clampN, smoothstep, varying, instanceIndex, uv, sin, min, max, step,
    } = S;
    const tintOf = (h) => mix(mix(u.colA, u.colB, S.min(h, 1)), vec3(1, 1, 1), clampN(h.sub(1), 0, 1).mul(0.8));

    // the wall: a strip of vertical quads, positions rewritten each frame, and the light it throws on the ground
    {
      const stripOf = (positions, name) => {
        const geo = new T.BufferGeometry();
        const at = new T.BufferAttribute(positions, 3);
        at.setUsage(T.DynamicDrawUsage);
        geo.setAttribute('position', at);
        geo.setAttribute('wAge', wall.age);
        geo.setAttribute('wV', wall.across);
        geo.setIndex(wall.index);
        const mat = new T.MeshBasicNodeMaterial();
        mat.transparent = true;
        mat.depthWrite = false;
        mat.side = T.DoubleSide;
        const mesh = new T.Mesh(geo, mat);
        mesh.name = name;
        mesh.frustumCulled = false;
        mesh.renderOrder = 2;
        mesh.visible = false;
        g.add(mesh);
        return [mesh, mat, at];
      };
      wall.age = new T.BufferAttribute(wallAlpha, 1);
      wall.age.setUsage(T.DynamicDrawUsage);
      wall.across = new T.BufferAttribute(wallV, 1);
      wall.index = new T.BufferAttribute(wallIndex(WALL.samples), 1);
      wall.vis = S.uniform(0);
      wall.zh = S.uniform(0);
      wall.runs = S.uniform(new T.Vector3(1e4, 1e4, 1e4));
      const age = S.attribute('wAge', 'float');
      const v = varying(S.attribute('wV', 'float'), 'wallV');
      const z = varying(S.positionGeometry.z, 'wallZ');
      const third = u.colAccent ?? u.colB;
      // it stands in panes, no two beside each other alike: each its own of the scene's three colours, its own height and its own band of the
      // sound, whose level the light in it stands at; what runs through all of them are three strands of light, and a flash back from the
      // bike on every beat
      const paneAt = (at) => {
        const n = S.floor(at.div(WALL.pane)).toVar();
        const h = S.fract(sin(n.mul(12.9898)).mul(43758.5453)).toVar();
        const hue = S.mod(n.add(step(0.6, h)), 3).toVar();
        return {
          h, colour: S.select(hue.lessThan(0.5), u.colA, S.select(hue.lessThan(1.5), third, u.colB)).toVar(),
          level: ctx.audio?.spectrum ? clampN(ctx.audio.spectrum(S.int(S.mod(S.abs(n).mul(7), 44).add(3))).mul(1.1).add(0.08), 0, 0.96).toVar() : float(0.5).toVar(),
        };
      };
      const flashAt = (at) => {
        const d = at.sub(wall.zh);
        const one = (run) => S.exp(d.sub(run).div(2.4).pow2().negate());
        return one(wall.runs.x).add(one(wall.runs.y)).add(one(wall.runs.z)).toVar();
      };
      const [mesh, mat, pos] = stripOf(wallPos, 'bike-wall');
      wall.mesh = mesh;
      wall.pos = pos;
      mat.fragmentNode = S.Fn(() => {
        const { h, colour, level } = paneAt(z);
        const f = S.fract(z.div(WALL.pane)).toVar();
        const high = v.div(float(1).sub(h.mul(0.22))).toVar(); // (each pane has a top of its own)
        const px = max(S.fwidth(high), 1e-3).toVar();
        const seam = smoothstep(0, 0.06, f).mul(smoothstep(1, 0.94, f)).toVar();
        const fill = smoothstep(level.add(px), level.sub(px), high).toVar();
        const flash = flashAt(z);
        const glass = colour.mul(0.16);
        const lit = colour.mul(high.div(level.add(0.05)).mul(0.6).add(0.3)).mul(fill);
        const crest = S.exp(high.sub(level).div(px.add(0.018)).pow2().negate());
        const sum = glass.add(lit).add(mix(colour, vec3(1), 0.25).mul(crest).mul(0.8)).toVar();
        const on = fill.mul(0.42).add(crest.mul(0.5)).add(0.3).toVar();
        [[u.bass, u.colB], [u.mid, u.colA], [u.high, third]].forEach(([band, hue], i) => {
          const way = sin(z.mul(0.21 + i * 0.09).add(u.time.mul(1.1 + i * 0.7)).add(i * 2.1)).mul(0.07).mul(band.mul(1.4).add(0.35));
          const thread = S.exp(S.abs(high.sub(0.24 + i * 0.25).sub(way)).div(px.add(0.014)).negate()).mul(band.mul(0.8).add(0.3));
          sum.addAssign(hue.mul(thread));
          on.addAssign(thread.mul(0.6));
        });
        const rim = smoothstep(float(0.955).sub(px), 0.975, high).toVar();
        sum.assign(sum.mul(seam.mul(0.8).add(0.2)).mul(flash.mul(1.1).add(0.8)));
        sum.addAssign(mix(colour, vec3(1), 0.2).mul(rim).mul(0.9)); // its edge
        sum.addAssign(u.colB.mul(S.exp(high.mul(-11))).mul(0.5)); // where it stands
        on.assign(clampN(on.mul(seam.mul(0.7).add(0.3)).add(rim).add(flash.mul(0.2)), 0, 0.95));
        const whole = smoothstep(float(1).add(px), 1, high);
        return vec4(lib.finish(min(sum, vec3(1.15)), u), age.mul(wall.vis).mul(on).mul(whole));
      })();
      const [spill, spillMat, spillAt] = stripOf(spillPos, 'bike-wall-light');
      wall.spill = spill;
      wall.spillAt = spillAt;
      spill.renderOrder = 1;
      spillMat.fragmentNode = S.Fn(() => {
        const { colour, level } = paneAt(z);
        const off = S.abs(v.sub(0.5)).mul(2).toVar();
        const near = S.exp(off.mul(-3.2)).mul(smoothstep(1, 0.6, off));
        return vec4(lib.finish(colour.mul(flashAt(z).mul(0.7).add(0.75)), u), age.mul(wall.vis).mul(near).mul(level.mul(0.5).add(0.15)));
      })();
    }

    // the tower's screens and their streams of characters
    {
      tw.o = S.uniform(new T.Vector3());
      tw.cols = S.uniform(3);
      tw.rows = S.uniform(5);
      tw.vis = S.uniform(0);
      // read at computed indices (the panel and the line of an instance): a table, not a buffer element
      tw.cellTable = lib.table(MAXP * PER);
      tw.panelTable = lib.table(MAXP * 4);
      tables.push(tw.cellTable, tw.panelTable);
      const panelAt = (p, k) => tw.panelTable.read(p.mul(4).add(k));
      const pw = TOWER.panelW;
      const ph = TOWER.panelH;
      const pOf = (idx) => S.floor(idx.div(PER));
      const per = tw.cols.mul(tw.rows);
      const faceOf = (p) => S.floor(p.div(per));
      const colOf = (p) => S.mod(p.sub(faceOf(p).mul(per)), tw.cols);
      const rowOf = (p) => S.floor(p.sub(faceOf(p).mul(per)).div(tw.cols));
      // the face's frame: its tangent (along the screens, reading left to right from outside) and its normal
      const ang = (p) => faceOf(p).mul(Math.PI / 2);
      const tanOf = (p) => vec3(S.cos(ang(p)), 0, S.sin(ang(p)).negate());
      const norOf = (p) => vec3(S.sin(ang(p)), 0, S.cos(ang(p)));
      const half = tw.cols.mul(pw / 2);
      const centre = (p) => tw.o
        .add(tanOf(p).mul(colOf(p).sub(tw.cols.sub(1).mul(0.5)).mul(pw)))
        .add(vec3(0, 1, 0).mul(rowOf(p).add(0.5).mul(ph)))
        .add(norOf(p).mul(half));

      // the glass of each screen: a faint fill, a bright frame, scan lines
      const pMat = new T.MeshBasicNodeMaterial();
      pMat.transparent = true;
      pMat.depthWrite = false;
      pMat.side = T.DoubleSide;
      pMat.blending = T.AdditiveBlending;
      {
        const p = S.float(instanceIndex);
        const c0 = centre(p);
        pMat.positionNode = c0
          .add(tanOf(p).mul(S.positionGeometry.x.mul(pw * 0.94)))
          .add(vec3(0, 1, 0).mul(S.positionGeometry.y.mul(ph * 0.92)));
        const glow = varying(panelAt(p, 1), 'twGlow');
        const hueP = varying(panelAt(p, 2), 'twHue');
        const q = uv();
        const edge = float(1).sub(smoothstep(0.03, 0.09, min(min(q.x, float(1).sub(q.x)), min(q.y, float(1).sub(q.y)).mul(1.1))));
        const scan = float(0.82).add(sin(q.y.mul(ph * 16).add(u.time.mul(2))).mul(0.18));
        const sheen = smoothstep(0.55, 1, q.y).mul(0.1);
        const tone = mix(u.colA, u.colB, hueP.mul(0.5));
        pMat.colorNode = vec4(lib.finish(tone.mul(float(0.16).add(sheen).mul(scan).add(edge.mul(0.9))).mul(glow), u), 1);
        pMat.opacityNode = tw.vis;
      }
      const panelGeo = new T.PlaneGeometry(1, 1);
      tower.panelsMesh = new T.Mesh(panelGeo, pMat);
      tower.panelsMesh.frustumCulled = false;
      tower.panelsMesh.count = 0;
      tower.panelsMesh.renderOrder = 2;
      g.add(tower.panelsMesh);

      // the characters: quads over the marks layer's distance atlas
      const gMat = new T.MeshBasicNodeMaterial();
      gMat.transparent = true;
      gMat.depthWrite = false;
      gMat.side = T.DoubleSide;
      gMat.blending = T.AdditiveBlending;
      {
        const idx = S.float(instanceIndex);
        const p = pOf(idx);
        const w = idx.sub(p.mul(PER));
        const slot = S.floor(w.div(TOWER.textCols));
        const ch = w.sub(slot.mul(TOWER.textCols));
        const frac = panelAt(p, 0);
        const fracF = varying(frac, 'twFrac');
        const glowF = varying(panelAt(p, 1), 'twGlowG');
        const hueF = varying(panelAt(p, 2), 'twHueG');
        // a line's place in lines: -1 below the screen to 3 above, going up with the screen's phase
        const pos = slot.sub(1).add(frac);
        const posF = slot.sub(1).add(fracF);
        const cw = pw * 0.76 / TOWER.textCols;
        const lh = ph * 0.78 / TOWER.textLines;
        const c0 = centre(p);
        const size = cw * 1.55;
        gMat.positionNode = c0
          .add(norOf(p).mul(0.05))
          .add(tanOf(p).mul(ch.sub((TOWER.textCols - 1) / 2).mul(cw)))
          .add(vec3(0, 1, 0).mul(pos.sub(1).mul(lh)))
          .add(tanOf(p).mul(S.positionGeometry.x.mul(size)))
          .add(vec3(0, 1, 0).mul(S.positionGeometry.y.mul(size)));
        const cell = varying(tw.cellTable.read(idx), 'twCell');
        const edge = smoothstep(-1, 0, posF).mul(float(1).sub(smoothstep(2, 3, posF)));
        const col = S.mod(cell, ATLAS.cols);
        const rw = S.floor(cell.div(ATLAS.cols));
        const at = vec2(
          col.div(ATLAS.cols).add(uv().x.mul(1 / ATLAS.cols)),
          float(1).sub(rw.add(1).div(ATLAS.rows)).add(uv().y.mul(1 / ATLAS.rows)),
        );
        const dist = c.atlas ? S.texture(c.atlas, at).r : float(0);
        const cover = smoothstep(0.46, 0.54, dist).mul(step(0, cell));
        const fresh = float(0.55).add(float(0.45).mul(float(1).sub(smoothstep(-1, 1, posF))));
        const hot = tintOf(float(0.12).add(hueF.mul(0.3)));
        gMat.colorNode = vec4(lib.finish(hot.mul(cover).mul(fresh).mul(edge).mul(glowF).mul(1.7), u), 1);
        gMat.opacityNode = tw.vis;
      }
      tower.glyphMesh = new T.Mesh(new T.PlaneGeometry(1, 1), gMat);
      tower.glyphMesh.frustumCulled = false;
      tower.glyphMesh.count = 0;
      tower.glyphMesh.renderOrder = 3;
      g.add(tower.glyphMesh);

      // the glass top: one flat clear pane over the block, a faint tint and a thin lit edge; the sky shows through
      {
        const topMat = new T.MeshBasicNodeMaterial();
        topMat.transparent = true;
        topMat.depthWrite = false;
        topMat.side = T.DoubleSide;
        topMat.blending = T.AdditiveBlending;
        const geo = new T.PlaneGeometry(1, 1);
        geo.rotateX(-Math.PI / 2);
        topMat.positionNode = vec3(
          tw.o.x.add(S.positionGeometry.x.mul(half.mul(2))),
          tw.o.y.add(tw.rows.mul(ph)),
          tw.o.z.add(S.positionGeometry.z.mul(half.mul(2))),
        );
        const q = uv();
        const rim = float(1).sub(smoothstep(0.01, 0.04, min(min(q.x, float(1).sub(q.x)), min(q.y, float(1).sub(q.y)))));
        topMat.colorNode = vec4(lib.finish(mix(u.colA, u.colB, 0.5).mul(float(0.08).add(rim.mul(0.5))), u), 1);
        topMat.opacityNode = tw.vis.mul(TOWER.glassAlpha);
        tower.topMesh = new T.Mesh(geo, topMat);
        tower.topMesh.frustumCulled = false;
        tower.topMesh.renderOrder = 2;
        tower.topMesh.visible = false;
        g.add(tower.topMesh);
      }
    }

    tv.aBuf = lib.cpuBuffer(TVS.count, 'vec4');
    tv.bBuf = lib.cpuBuffer(TVS.count, 'vec4');
    return g;
  }

  /** The TV material, made when the post chain's held targets first exist (they are built after this layer). */
  function makeTvs(held) {
    const {
      T, S, lib, u,
    } = ctx;
    const {
      float, vec2, vec3, vec4, mix, smoothstep, varying, instanceIndex, uv, sin, min,
    } = S;
    tv.held = held;
    const place = (mat, scaleX, scaleY) => {
      const a = tv.aBuf.element(instanceIndex);
      const yaw = tv.bBuf.element(instanceIndex).x;
      const right = vec3(S.cos(yaw), 0, S.sin(yaw).negate());
      mat.positionNode = a.xyz
        .add(right.mul(S.positionGeometry.x.mul(a.w).mul(scaleX)))
        .add(vec3(0, 1, 0).mul(S.positionGeometry.y.mul(a.w).mul(scaleY)));
      return varying(tv.bBuf.element(instanceIndex), 'tvB');
    };
    // the set's body: a dark bezel with a lit rim
    const bMat = new T.MeshBasicNodeMaterial();
    bMat.transparent = true;
    bMat.depthWrite = false;
    bMat.side = T.DoubleSide;
    {
      const b = place(bMat, TVS.w * 1.12, TVS.h * 1.2);
      const q = uv();
      const rim = float(1).sub(smoothstep(0.02, 0.07, min(min(q.x, float(1).sub(q.x)), min(q.y, float(1).sub(q.y)))));
      bMat.colorNode = vec4(lib.finish(mix(vec3(0.03, 0.035, 0.05), mix(u.colA, u.colB, b.z), rim.mul(0.9)).mul(float(1).add(rim)), u), 1);
      bMat.opacityNode = b.y.mul(0.92);
    }
    tv.bodyMesh = new T.Mesh(new T.PlaneGeometry(1, 1), bMat);
    // the screen: the held frame, minified, with scan lines and a faint tint of the palette
    const sMat = new T.MeshBasicNodeMaterial();
    sMat.transparent = true;
    sMat.depthWrite = false;
    sMat.side = T.DoubleSide;
    {
      const b = place(sMat, TVS.w, TVS.h);
      const q = uv();
      const edge = smoothstep(0, 0.06, min(min(q.x, float(1).sub(q.x)), min(q.y, float(1).sub(q.y))));
      // the target has no mip levels: nine taps spread over the minified texels keep the picture from shimmering
      tv.tex = S.texture(held[0].texture, q);
      let sum = tv.tex.rgb;
      for (let i = 0; i < 8; i++) {
        const at = i < 4 ? i : i + 1;
        sum = sum.add(tv.tex.sample(q.add(vec2(((at % 3) - 1) * TV_TAP, (Math.floor(at / 3) - 1) * TV_TAP))).rgb);
      }
      const shot = sum.div(9);
      const scan = float(0.86).add(sin(q.y.mul(TVS.h * 22).add(u.time.mul(3))).mul(0.14));
      sMat.colorNode = vec4(mix(shot, mix(u.colA, u.colB, b.z), 0.12).mul(scan).mul(1.1), 1);
      sMat.opacityNode = b.y.mul(edge);
    }
    tv.screenMesh = new T.Mesh(new T.PlaneGeometry(1, 1), sMat);
    for (const m of [tv.bodyMesh, tv.screenMesh]) {
      m.frustumCulled = false;
      m.count = 0;
      group.object.add(m);
    }
    tv.bodyMesh.renderOrder = 2;
    tv.screenMesh.renderOrder = 3;
  }

  /** The TV materials are made with the mount's other materials (the held targets exist by the first update), also while the
   * layer is shed: the background compile sees them, and a budget that takes the layer back builds nothing on that frame. */
  function warmTvs() {
    if (!tv.tex && ctx.held?.[0]?.texture) makeTvs(ctx.held);
  }

  // ---- update

  /** The bike: its lights and the wall behind it. */
  function bikeStep(out, m, vis0, lv, r) {
    const a = out.t - m.born;
    const zh = m.z + m.vz * a;
    cur.side = m.side;
    cur.k = m.k;
    const xh = pathX(zh);
    const vis = vis0 * out.help.reach(zh);
    // the bike's own size, and the wheel centre's height over the ground
    const K = BIKE_K;
    const yh = groundAt(xh, zh) + 0.55 * K + 0.45;
    wallSpec.zh = zh;
    wallSpec.len = -m.vz * WALL.trailS;
    wallSpec.boost = (0.7 + 0.3 * lv) * (1 + 0.25 * r.pulse);
    wallStrip(wallOut, wallSpec);
    wall.pos.needsUpdate = true;
    wall.age.needsUpdate = true;
    wall.vis.value = clamp(vis) * (0.7 + 0.3 * r.loud);
    wall.mesh.visible = vis > 0.01;
    // the light it throws on the ground beside it
    for (let j = 0; j < WALL.samples; j++) {
      for (let k = 0; k < 2; k++) {
        const x = wallPos[j * 6] + (k * 2 - 1) * WALL.spill;
        const z = wallPos[j * 6 + 2];
        spillPos[j * 6 + k * 3] = x;
        spillPos[j * 6 + k * 3 + 1] = groundAt(x, z) + 0.16;
        spillPos[j * 6 + k * 3 + 2] = z;
      }
    }
    wall.spillAt.needsUpdate = true;
    wall.spill.visible = wall.mesh.visible;
    // a flash leaves the bike on every beat and runs back along the wall
    const runs = wall.runs.value;
    const on = clamp(out.t - wall.t, 0, 0.1) * WALL.flash * lv;
    runs.addScalar(on);
    if (r.pulse > wall.pulse + 0.25) {
      wall.turn = (wall.turn + 1) % 3;
      runs.setComponent(wall.turn, 0);
    }
    wall.pulse = r.pulse;
    wall.t = out.t;
    wall.zh.value = zh;
    probe.wallVisible = wall.mesh.visible;
    out.size('bike');
    // the bike seen from the side: two wheels, a frame, the rider and a headlight (it faces -z)
    const spin = (a * -m.vz) / (0.55 * K);
    for (let w = -1; w <= 1; w += 2) {
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * TAU - spin;
        out.put.light(xh, yh - 0.35 + 0.55 * K * Math.sin(ang), zh + w * 0.95 * K + 0.55 * K * Math.cos(ang),
          1.7, 0.33, vis * 0.9);
      }
    }
    for (let i = 0; i <= 6; i++) out.put.light(xh, yh + (0.2 + i * 0.1) * K, zh + (0.9 - i * 0.3) * K, 1.2, 0.45, vis * 0.9);
    out.put.light(xh, yh + 1.1 * K, zh + 0.3 * K, 1, 1.3, vis * 0.9);
    out.put.light(xh, yh + 1.7 * K, zh + 0.1 * K, 1.5, 0.9, vis * 0.9);
    // the headlight, and a glow where the wall leaves the tail
    out.put.light(xh, yh + 0.5 * K, zh - 1.6 * K, 1.8, 3.4, vis * 0.5 * (0.8 + 0.3 * r.pulse));
    out.put.light(xh, yh + 0.6, zh + 1.6 * K, 0.5, 2, vis * 0.5 * (0.7 + 0.4 * r.pulse));
    out.size(null);
  }

  /** The tower: lights for the glass, the screens' streams, the title. */
  function towerStep(out, m, vis, lv, r, dt, frame) {
    if (tower.born !== m.born) {
      tower.born = m.born;
      tower.k = m.k;
      towerLayout(m.k, lay);
      tower.n = lay.faces * lay.cols * lay.rows;
      tower.g = tower.n * PER;
      tower.titleAt = -1;
      for (let p = 0; p < tower.n; p++) {
        phase[p] = hx(m.k, p, 34) * 3;
        base[p] = Math.floor(phase[p]);
        fillPanel(p);
      }
      tower.dirty = true;
    }
    const pw = TOWER.panelW;
    const ph = TOWER.panelH;
    const W = (lay.cols * pw) / 2;
    const H = lay.rows * ph;
    const per = lay.cols * lay.rows;
    // the title: a `vj-title` while the tower shows writes the track's name across the middle row, in front of it
    titleStep(out, m, vis, lv, frame, W, H);
    // the streams: each screen goes up at its own speed; a line that has gone up is written anew
    const glow = 0.55 + 0.4 * r.pulse + 0.2 * r.loud;
    for (let p = 0; p < tower.n; p++) {
      phase[p] += dt * streamSpeed(tower.k, p) * lv;
      const b = Math.floor(phase[p]);
      if (b !== base[p]) {
        base[p] = b;
        fillPanel(p);
        tower.dirty = true;
      }
      panels[p * 4] = phase[p] - b;
      panels[p * 4 + 1] = (0.7 + 0.3 * hx(tower.k, p, 35)) * glow
        * (probe.titleOn && p < per && Math.floor(p / lay.cols) === tower.titleRow ? 0.3 : 1);
      panels[p * 4 + 2] = hx(tower.k, p, 36);
      panels[p * 4 + 3] = 0;
    }
    tw.o.value.set(m.x, m.y, m.z);
    tw.cols.value = lay.cols;
    tw.rows.value = lay.rows;
    tw.vis.value = clamp(vis);
    tower.topMesh.visible = true;
    tower.panelsMesh.count = tower.n;
    tower.glyphMesh.count = tower.g;
    tower.shown = tower.n;
    // the glass: the block's four vertical edges and its top ring as faint dots
    out.size('tower');
    const nEdge = out.qs > 0.6 ? 12 : 8;
    for (let c = 0; c < 4; c++) {
      const px = m.x + (c % 2 ? W : -W);
      const pz = m.z + (c < 2 ? W : -W);
      for (let i = 0; i <= nEdge; i++) out.put.light(px, m.y + (i / nEdge) * H, pz, 0.3 + 0.1 * c, 0.34, vis * 0.4);
    }
    for (let i = 1; i < 8; i++) {
      const f = (i / 8) * 2 - 1;
      out.put.light(m.x + f * W, m.y + H, m.z - W, 0.3, 0.3, vis * 0.4);
      out.put.light(m.x + f * W, m.y + H, m.z + W, 0.3, 0.3, vis * 0.4);
      out.put.light(m.x - W, m.y + H, m.z + f * W, 0.3, 0.3, vis * 0.4);
      out.put.light(m.x + W, m.y + H, m.z + f * W, 0.3, 0.3, vis * 0.4);
    }
    out.size(null);
  }

  /** Write the cells of screen `p` for its current line. */
  function fillPanel(p) {
    const b = base[p];
    for (let s = 0; s < TOWER.slots; s++) {
      for (let ch = 0; ch < TOWER.textCols; ch++) {
        cells[p * PER + s * TOWER.textCols + ch] = screenCell(tower.k, p, b - s, ch);
      }
    }
  }

  /** The title across the tower's middle row of screens. */
  function titleStep(out, m, vis, lv, frame, W, H) {
    const tit = frame.events;
    if (tit && lv > 0 && vis > 0.25 && tower.titleAt < 0) {
      for (let i = 0; i < tit.length; i++) {
        if (tit[i].type !== 'vj-title') continue;
        const n = titleGlyphs(frame.track?.headline, titleCells);
        if (n === 0) break;
        tower.titleN = n;
        tower.titleAt = out.t;
        tower.titleLife = TITLE_S[0] + hx(m.k, n, 37) * (TITLE_S[1] - TITLE_S[0]);
        tower.titleRow = Math.floor(lay.rows / 2);
        break;
      }
    }
    probe.titleOn = false;
    if (tower.titleAt < 0) return;
    const age = out.t - tower.titleAt;
    if (age > tower.titleLife || lv <= 0) {
      tower.titleAt = -1;
      return;
    }
    probe.titleOn = true;
    const env = smooth(0, 0.6, age) * (1 - smooth(tower.titleLife - 0.8, tower.titleLife, age));
    const n = tower.titleN;
    const step = Math.min(1.7, (W * 2 * 0.94) / n);
    const y = m.y + (tower.titleRow + 0.5) * TOWER.panelH;
    for (let i = 0; i < n; i++) {
      if (titleCells[i] === TITLE_SPACE) continue;
      out.put.glyph(m.x + (i - (n - 1) / 2) * step, y, m.z + W + 0.25, step * 1.45, titleCells[i], 1.3, vis * env);
    }
  }

  /** The car on its road. */
  function carStep(out, m, vis, lv, r, dt) {
    const born = car.born !== m.born;
    if (born) {
      car.born = m.born;
      car.k = m.k;
      car.dist = 0;
      car.chase = 0;
    }
    // the road's height along both edges and the middle, once (the terrain does not move), and again while it is molten
    // and once after it set
    const molten = ctx.melt?.lifting === true;
    if (born || molten || car.molten) {
      car.molten = molten;
      useTerrain();
      for (let i = 0; i < ROAD_N; i++) {
        const z = m.z - ROAD_LEN + ROAD_BEHIND + (i / (ROAD_N - 1)) * ROAD_LEN;
        for (let s = 0; s < 3; s++) roadY[s * ROAD_N + i] = world.ground(m.x + (s - 1) * 4.2, z) + 0.15;
      }
    }
    // the speed and the chase keep their own clocks: a change of level slows them without a jump
    car.dist += dt * CAR_V * lv;
    car.chase += dt * 5 * lv;
    const zc = m.z - car.dist;
    car.zc = zc;
    const step = out.qs > 0.6 ? 1 : 2;
    out.size('car');
    // the neon road: two edge lines with a chase of light, and a dashed middle
    for (let i = 0; i < ROAD_N; i += step) {
      const z = m.z - ROAD_LEN + ROAD_BEHIND + (i / (ROAD_N - 1)) * ROAD_LEN;
      const chase = 0.55 + 0.4 * Math.sin(z * 0.28 - car.chase);
      out.put.light(m.x - 4.2, roadY[i], z, 0.1, 0.5, vis * chase * 0.85);
      out.put.light(m.x + 4.2, roadY[2 * ROAD_N + i], z, 0.9, 0.5, vis * chase * 0.85);
      if (i % 4 < 2) out.put.light(m.x, roadY[ROAD_N + i], z, 1.2, 0.35, vis * 0.55);
    }
    // the car from behind: a low wedge, a cabin, the tail-light bar, wheels and glow under it
    const gy = world.ground(m.x, zc) + 0.15;
    const K = CAR_K;
    const beat = 1 + 0.2 * r.pulse;
    strip(out, m.x - 1.7 * K, zc, gy + 0.45 * K, m.x + 1.7 * K, gy + 0.45 * K, 12, 1.3, 0.45, vis * 0.9);
    strip(out, m.x - 1.7 * K, zc, gy + 1.0 * K, m.x + 1.7 * K, gy + 1.0 * K, 12, 1.3, 0.45, vis * 0.9);
    strip(out, m.x - 1.7 * K, zc, gy + 0.45 * K, m.x - 1.7 * K, gy + 1.0 * K, 3, 1.3, 0.45, vis * 0.9);
    strip(out, m.x + 1.7 * K, zc, gy + 0.45 * K, m.x + 1.7 * K, gy + 1.0 * K, 3, 1.3, 0.45, vis * 0.9);
    strip(out, m.x - 1.3 * K, zc - 0.2, gy + 1.0 * K, m.x - 0.95 * K, gy + 1.9 * K, 4, 1.2, 0.45, vis * 0.85);
    strip(out, m.x + 1.3 * K, zc - 0.2, gy + 1.0 * K, m.x + 0.95 * K, gy + 1.9 * K, 4, 1.2, 0.45, vis * 0.85);
    strip(out, m.x - 0.95 * K, zc - 0.2, gy + 1.9 * K, m.x + 0.95 * K, gy + 1.9 * K, 6, 1.2, 0.45, vis * 0.85);
    // the tail-light bar and its halo
    strip(out, m.x - 1.5 * K, zc + 0.1, gy + 0.78 * K, m.x + 1.5 * K, gy + 0.78 * K, 10, 4.1, 0.8 * beat, vis);
    out.put.light(m.x - 1.5 * K, gy + 0.78 * K, zc + 0.2, 4.4, 2.2 * beat, vis * 0.5);
    out.put.light(m.x + 1.5 * K, gy + 0.78 * K, zc + 0.2, 4.4, 2.2 * beat, vis * 0.5);
    for (let w = -1; w <= 1; w += 2) {
      strip(out, m.x + w * 1.55 * K, zc, gy, m.x + w * 1.55 * K, gy + 0.5 * K, 2, 0.4, 0.4, vis * 0.8);
    }
    // the glow under it and its exhaust
    strip(out, m.x - 1.4 * K, zc, gy + 0.05, m.x + 1.4 * K, gy + 0.05, 5, 0.3 + 0.4 * lv, 0.9, vis * (0.5 + 0.3 * r.loud));
    out.put.light(m.x, gy + 0.3 * K, zc + 1.3, 4.2, 1.1 + 0.8 * r.loud, vis * 0.4);
    out.size(null);
  }

  /** The TV sets: poses, and the held frame's capture every few seconds. */
  function tvStep(out, m, vis, lv, frame, dt) {
    const held = ctx.held ?? null;
    if (tv.born !== m.born) {
      tv.born = m.born;
      tv.k = m.k;
      useTerrain();
      tv.asked = false;
      tv.askedAt = -1e9;
    }
    tv.shown = 0;
    if (!held || !tv.tex) return;
    // a request the chain did not answer in its own frame (the post layer is off) is dropped, never left to land
    // on a later frame, when a drift may hold the picture it would overwrite
    dropAsk();
    tv.flick += dt * 7 * lv;
    tv.blink += dt * 3 * lv;
    // a captured copy of the held frame exists: a request is answered when the chain has run it
    if (tv.asked && held.want === false) {
      tv.asked = false;
      if (held.got === true) tv.ready = true;
    }
    const V = frame.vj ?? null;
    const busy = V && (V.drift?.on || V.moment?.kind || V.hit?.kind || V.warp?.kind);
    const due = !tv.ready || (lv > 0 && out.t - tv.askedAt >= TV_REFRESH_S);
    if (!tv.asked && !busy && due) {
      held.want = true;
      tv.asked = true;
      tv.askedAt = out.t;
    }
    if (!tv.ready) return;
    tv.tex.value = held[0].texture;
    const a = out.t - m.born;
    const bx = m.x;
    const bz = m.z;
    out.size('tvs');
    for (let i = 0; i < TVS.count; i++) {
      tvPose(tv.k, i, a, lv, tvPoses, i * 4);
      const x = bx + tvPoses[i * 4];
      const z = bz + tvPoses[i * 4 + 2];
      const y = world.ground(x, z) + tvPoses[i * 4 + 1];
      const on = clamp(vis * (0.9 + 0.1 * Math.sin(tv.flick + i)));
      tvA[i * 4] = x;
      tvA[i * 4 + 1] = y;
      tvA[i * 4 + 2] = z;
      tvA[i * 4 + 3] = 1;
      tvB[i * 4] = tvPoses[i * 4 + 3];
      tvB[i * 4 + 1] = on;
      tvB[i * 4 + 2] = hx(tv.k, i, 76);
      tvB[i * 4 + 3] = 0;
      // the set's glow, a lit antenna and its power light
      out.put.light(x, y, z - 0.3, hx(tv.k, i, 76) * 0.6, 7, on * 0.22);
      out.put.light(x - 1.2, y + TVS.h * 0.62 + 1.1, z, 1.2, 0.3, on * 0.8);
      out.put.light(x + 1.2, y + TVS.h * 0.62 + 1.4, z, 1.2, 0.3, on * 0.8);
      out.put.light(x + TVS.w * 0.45, y - TVS.h * 0.5, z, 4.2, 0.35, on * (0.6 + 0.4 * Math.sin(tv.blink + i)));
    }
    out.size(null);
    ctx.lib.upload(tv.aBuf, tvA);
    ctx.lib.upload(tv.bBuf, tvB);
    tv.bodyMesh.count = TVS.count;
    tv.screenMesh.count = TVS.count;
    tv.shown = TVS.count;
  }

  /** Withdraw a request for a copy that is still open. */
  function dropAsk() {
    if (tv.asked && tv.held?.want) {
      tv.held.want = false;
      tv.asked = false;
    }
  }

  /** Switch off what a kind that is not showing leaves behind. */
  function hideRest(show) {
    if (!show.bike && wall.mesh) {
      wall.mesh.visible = false;
      wall.spill.visible = false;
      probe.wallVisible = false;
    }
    if (!show.tower && tower.glyphMesh) {
      tower.glyphMesh.count = 0;
      tower.panelsMesh.count = 0;
      tower.topMesh.visible = false;
      tower.shown = 0;
      tower.born = -1;
      tower.titleAt = -1;
      probe.titleOn = false;
    }
    if (!show.tvs && tv.screenMesh) {
      tv.bodyMesh.count = 0;
      tv.screenMesh.count = 0;
      tv.shown = 0;
      dropAsk();
    }
  }
  const show = {
    bike: false, tower: false, tvs: false, car: false,
  };
  let lastT = 0;

  function update(frame, out) {
    useTerrain();
    const lv = frameLevel(frame);
    const dt = clamp(out.t - lastT, 0, 0.1);
    lastT = out.t;
    show.bike = out.vis('bike') > 0.002;
    show.tower = out.vis('tower') > 0.002;
    show.tvs = out.vis('tvs') > 0.002;
    show.car = out.vis('car') > 0.002;
    warmTvs();
    // the marks layer leaves a track's title to the tower while this holds (it reads it the next frame)
    ctx.towerTitle = show.tower && out.vis('tower') > 0.25 && lv > 0;
    const r = out.react;
    if (show.bike) bikeStep(out, out.moment('bike'), out.vis('bike'), lv, r);
    if (show.tower) {
      towerStep(out, out.moment('tower'), out.vis('tower'), lv, r, dt, frame);
      sendTower();
    }
    if (show.car) carStep(out, out.moment('car'), out.vis('car'), lv, r, dt);
    if (show.tvs) tvStep(out, out.moment('tvs'), out.vis('tvs'), lv, frame, dt);
    hideRest(show);
    probe.towerCols = show.tower ? lay.cols : 0;
    probe.towerRows = show.tower ? lay.rows : 0;
    probe.towerFaces = show.tower ? lay.faces : 0;
    probe.towerPanels = tower.shown;
    probe.tvShown = tv.shown;
  }

  /** Send the tower's tables when they changed (the phases move each step: the panel table goes every time). */
  function sendTower() {
    tw.panelTable.write(panels);
    if (tower.dirty) {
      tw.cellTable.write(cells);
      tower.dirty = false;
    }
  }

  return {
    kinds: KINDS,
    build,
    update,
    probe: () => probe,
    /** The layer sheds or is switched off: no tower is up, so the marks layer shows the title. */
    shed() {
      if (!ctx) return;
      ctx.towerTitle = false;
      warmTvs();
    },
    dispose() {
      for (const t of tables) t.dispose();
      tables.length = 0;
      if (ctx) ctx.towerTitle = false;
      for (const m of [wall.mesh, wall.spill, tower.panelsMesh, tower.glyphMesh, tower.topMesh, tv.bodyMesh, tv.screenMesh]) {
        if (!m) continue;
        m.geometry.dispose();
        m.material.dispose();
      }
    },
  };
};
