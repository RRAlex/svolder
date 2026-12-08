/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre kind `monolith`: a tall thin slab of glass with the spectrum rising as light inside it, columns of light
// that climb with each band. With the budget's `wfx` the glass bends the frame behind it: the slab reads the colour
// buffer as drawn so far (three's viewport texture, one copy of the framebuffer a frame) and samples it through a
// small bend; without `wfx` it is opaque tinted glass and no copy is made. The slab stands on the world's floor. Now and then
// (seeded, per section) the kind is a row of three slabs across the flight line, each lit by a third of the spectrum,
// instead of one; a row stands still in the world ahead of the camera, which flies through it, and the next row is placed
// ahead once it is passed.
//
// The frame copy is a texture made outside the material, so it is freed by `free()`, after the compile that reads it
// has settled, and only the glass variant makes one. Each variant is built when it is first wanted: the opaque one is
// never compiled while the glass shows.
//
//   rowOf(seed, sections)             whether the section shows a row of three (pure)
//   bendOf(nx, ny, x, out)            the screen-space bend of the glass (y down, as `screenUV`), see there
//   monolithKind(ctx)                 the kind `{ name, group, object, build, update, dispose, record, free, adopt }`

import { hashStr, mulberry } from '../../rng.js';
import { SPOT_AHEAD, easeTo, spotAt } from './flight-spot.js';

/** The chance a section shows the row. */
export const ROW_SHARE = 0.35;
/** The slab's size in world units, and the row's spacing between centres. */
const W = 2.2;
const H = 9;
const D = 0.6;
const SPACING = 6.5;
/** A row is placed this many units beyond the usual spot, and the next one once the camera is this far past it. */
const ROW_AHEAD = 20;
const ROW_PASSED = 3;
/** A row's reach across the flight line from its middle slab, for the camera that flies through it. */
export const ROW_HALF_WIDTH = SPACING + W * 0.5;
/** Columns of light across a slab. */
const COLUMNS = 12;
/** The bend's strength: with the face's normal in the view, and with the place across the slab. */
const BEND_NORMAL = 0.045;
const BEND_ACROSS = 0.07;

/** The height of the world's floor at (x, z): its own `floorAt` where it has one (underwater's seabed), else the land over the sea. */
const floorOf = (terrain, x, z) => (terrain.floorAt ? terrain.floorAt(x, z) : Math.max(terrain.height(x, z), 0));

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

/** Whether the section `sections` of `seed` shows a row of three slabs. */
export function rowOf(seed, sections) {
  return mulberry(hashStr(`monolith-row:${seed}:${sections}`))() < ROW_SHARE;
}

/** The bend the glass puts on the screen position it samples behind it: `nx`, `ny` the face's normal in view space
 * (y up), `x` the place across the slab (-0.5 to 0.5). The result is in `screenUV` units, whose y runs DOWN, so the
 * view's y is negated: a face tilted to look up samples from above it. Written into `out`. */
export function bendOf(nx, ny, x, out) {
  out.x = nx * BEND_NORMAL + x * BEND_ACROSS;
  out.y = -ny * BEND_NORMAL;
  return out;
}

export const monolithKind = (ctx) => {
  const { T, S, lib, u } = ctx;
  const {
    float, vec2, vec3, vec4, mix, exp, abs, pow, smoothstep, sin, floor, fract, clamp: sclamp, dot, uniform, select,
  } = S;
  const object = new T.Group();
  const spot = { x: 0, y: 0, z: 0 };
  const pub = {
    t: 0, sdt: 0, x: 0, y: 0, z: 0, size: H * 0.5,
  };
  const row = uniform(0);
  const rowX = uniform(0);
  const slabs = [];
  let geometry = null;
  const variants = { glass: null, opaque: null };
  // the frame copy's textures (the node's own, and one for each render target it was asked about)
  let copies = null;
  let seenNode = null;
  let state = null;
  let first = true;
  let placed = false;
  let lastTime = null;
  // which variant the slabs wear
  let wears = null;
  // the budget has been read once
  let budgetSeen = false;
  const hero = { x: 0, y: 0, z: 0 };

  const spec = (x) => ctx.audio.spectrum(S.int(sclamp(x, 0, 1).mul(62.7).add(0.5)));
  const bandC = (x) => {
    const c = sclamp(x, 0, 1);
    const a = u.colA.mul(1.5);
    const b = u.colB.mul(1.5);
    const m = mix(u.colA, u.colB, 0.5).mul(1.5);
    return select(c.lessThan(0.5), mix(a, m, c.mul(2)), mix(m, b, c.mul(2).sub(1)));
  };

  /** The glass's shading: columns of light by the spectrum inside, a tinted body and a bright rim. `behind` is what
   * is seen through the slab (a node), null for the opaque glass. */
  const shade = (behind) => {
    const p = S.positionLocal;
    const across = p.x;
    const up = p.y.add(0.5);
    // a row's slabs take a third of the spectrum each, by where the slab stands; a single one the whole of it
    const off = sclamp(S.modelPosition.x.sub(rowX).div(SPACING), -1, 1);
    const centre = mix(float(0.5), off.mul(0.33).add(0.5), row);
    const span = mix(float(1), float(0.34), row);
    const col = floor(across.add(0.5).mul(COLUMNS));
    const cell = fract(across.add(0.5).mul(COLUMNS));
    const f = centre.add(col.add(0.5).div(COLUMNS).sub(0.5).mul(span));
    const level = sclamp(spec(f).mul(0.7).add(sin(f.mul(19)).mul(0.03).add(0.28)), 0, 1);
    const bar = smoothstep(0.05, 0.2, cell).mul(smoothstep(0.05, 0.2, float(1).sub(cell)));
    const body = smoothstep(level.add(0.03), level.sub(0.05), up);
    const tip = exp(pow(up.sub(level).mul(16), 2).negate());
    const lit = bandC(col.add(0.5).div(COLUMNS)).mul(body.mul(0.5).add(tip.mul(1.2))).mul(bar).mul(u.loud.mul(0.5).add(0.8));
    const n = S.normalView;
    const rim = pow(float(1).sub(abs(dot(n, S.positionViewDirection))), 3);
    const tint = vec3(0.05, 0.12, 0.15);
    const sheen = smoothstep(0, 1, up).mul(0.04);
    // a bright outline from the slab's own edges, and a warm glow at its foot
    const edge = float(1).sub(smoothstep(0.0, 0.03, float(0.5).sub(abs(p.x)))).add(float(1).sub(smoothstep(0.0, 0.012, float(0.5).sub(abs(p.y)))));
    const outline = vec3(0.82, 0.98, 1).mul(sclamp(edge, 0, 1)).mul(0.9);
    const foot = vec3(1, 0.62, 0.42).mul(exp(up.mul(-14))).mul(0.5);
    const glass = tint.add(u.colA.mul(rim.mul(0.8).add(sheen))).add(outline).add(foot);
    const body3 = behind ? behind.mul(0.8).add(glass).add(lit) : glass.add(lit).add(tint);
    return lib.finish(body3, u);
  };

  const makeGlass = () => {
    const m = new T.MeshBasicNodeMaterial();
    m.transparent = true;
    m.depthWrite = false;
    // the bend of `bendOf`, in nodes (screenUV's y runs down, the view's up: the y is negated)
    const n = S.normalView;
    const across = S.positionLocal.x;
    const at = S.screenUV.add(vec2(
      n.x.mul(BEND_NORMAL).add(across.mul(BEND_ACROSS)), n.y.negate().mul(BEND_NORMAL),
    ));
    const seen = S.viewportTexture(at);
    seenNode = seen;
    copies = [seen.defaultFramebuffer];
    const original = seen.getTextureForReference.bind(seen);
    seen.getTextureForReference = (reference = null) => {
      const t = original(reference);
      if (!copies.includes(t)) copies.push(t);
      return t;
    };
    m.colorNode = vec4(shade(seen.rgb), 1);
    return m;
  };

  const makeOpaque = () => {
    const m = new T.MeshBasicNodeMaterial();
    m.colorNode = vec4(shade(null), 1);
    return m;
  };

  /** Wear the glass variant (`fx` true) or the opaque one; the one let go is disposed, and the frame copy with it. */
  function wear(fx) {
    const name = fx ? 'glass' : 'opaque';
    if (wears === name) return;
    variants[name] ??= fx ? makeGlass() : makeOpaque();
    for (const s of slabs) s.material = variants[name];
    const other = fx ? 'opaque' : 'glass';
    if (variants[other]) {
      variants[other].dispose();
      variants[other] = null;
      if (!fx) free();
    }
    wears = name;
  }

  /** The frame copy's textures freed (nothing when the glass was not worn). */
  function free() {
    if (!copies) return;
    for (const t of copies) t.dispose();
    copies = null;
  }

  return {
    name: 'monolith',
    group: 'base',
    object,
    /** What a test reads: the live numbers. */
    probe: () => ({
      slabs, pub, row, variants, get seen() { return seenNode; }, get copies() { return copies; }, get state() { return state; }, get wears() { return wears; },
    }),
    build(_ctx, seed) {
      const rng = mulberry(hashStr(`monolith:${seed}`));
      state = {
        seed, tall: 0.9 + rng() * 0.25, wide: 0.9 + rng() * 0.3, yaw: rng() * 6.283, sway: 0.5 + rng() * 0.5, isRow: null, rowZ: null,
        heights: [0.82 + rng() * 0.1, 1, 0.78 + rng() * 0.12],
      };
      first = true;
      placed = false;
      lastTime = null;
      budgetSeen = false;
      if (!geometry) {
        geometry = new T.BoxGeometry(1, 1, 1);
        for (let i = 0; i < 3; i++) {
          const slab = new T.Mesh(geometry, null);
          slab.frustumCulled = false;
          slab.renderOrder = 5;
          slabs.push(slab);
          object.add(slab);
        }
      }
      wear(ctx.atmo?.wfx !== false);
    },
    /** Resources outside the object's materials that a compile of it reads (the frame copy), for the host to hold. */
    held: () => copies ?? [],
    /** Taken as built ahead: the variant is chosen again for the atmosphere the world on show has (the twin chose it for the one then). */
    adopt() {
      wear(ctx.atmo?.wfx !== false);
    },
    update(_ctx, frame) {
      const uu = frame.u ?? {};
      const time = Number.isFinite(uu.time) ? uu.time : 0;
      const sdt = lastTime === null ? 0 : clamp(time - lastTime, 0, 0.25);
      lastTime = time;
      // the hero builds before the atmosphere, so `ctx.atmo.wfx` can still hold the last visit's value when the slab is
      // worn; the first frame that carries the budget sheds the glass for the opaque slab and never moves back
      if (!budgetSeen && frame.budget) {
        budgetSeen = true;
        if (frame.budget.wfx === false) wear(false);
      }
      const snap = first || frame.dt === 0;
      first = false;
      const lv = uu.light ?? 1;
      if (state.isRow === null) {
        state.isRow = rowOf(state.seed, frame.director?.sections ?? 0);
        row.value = state.isRow ? 1 : 0;
      }
      const anchorZ = frame.cam.anchorZ ?? frame.cam.z;
      let at = anchorZ - SPOT_AHEAD;
      if (state.isRow) {
        // a row stands in the world: placed ahead at the first frame, the next one once the camera is past it
        if (state.rowZ === null || anchorZ < state.rowZ - ROW_PASSED) {
          state.rowZ = anchorZ - SPOT_AHEAD - ROW_AHEAD;
          placed = false;
        }
        at = state.rowZ;
      }
      const tube = Boolean(ctx.terrain?.tube);
      spotAt(at, frame.cam, ctx.terrain, spot);
      if (!tube && ctx.terrain) spot.y += floorOf(ctx.terrain, spot.x, spot.z) - spot.ground;
      pub.y = snap || !placed ? spot.y : easeTo(pub.y, spot.y, 1 - Math.exp(-Math.max(0, frame.dt || 0) * 1.2));
      placed = true;
      pub.x = spot.x;
      pub.z = spot.z;
      // the camera crossing a row: the lens centres on the spot ahead instead, never on a slab at or behind the camera
      if (state.isRow && anchorZ - state.rowZ < SPOT_AHEAD / 2) {
        spotAt(anchorZ - SPOT_AHEAD, frame.cam, ctx.terrain, hero);
        if (!tube && ctx.terrain) hero.y += floorOf(ctx.terrain, hero.x, hero.z) - hero.ground;
      } else {
        hero.x = pub.x;
        hero.y = pub.y;
        hero.z = pub.z;
      }
      rowX.value = spot.x;
      const count = state.isRow ? 3 : 1;
      const sway = Math.sin(time * 0.13 * state.sway) * 0.3 * lv;
      for (let i = 0; i < 3; i++) {
        const slab = slabs[i];
        slab.visible = state.isRow || i === 1;
        if (!slab.visible) continue;
        const k = i - 1;
        const tall = H * state.tall * (state.isRow ? state.heights[i] : 1);
        const x = spot.x + k * SPACING;
        // standing on the ground (a tube's slab hangs at the axis' height)
        const ground = ctx.terrain && !tube ? floorOf(ctx.terrain, x, spot.z) : 0;
        slab.scale.set(W * state.wide, tall, D);
        slab.position.set(x, tube ? pub.y : ground + tall * 0.5 - 0.3, spot.z);
        slab.rotation.y = state.isRow ? k * 0.28 + sway * (k === 0 ? 0.6 : -1) : sway + (state.yaw % 0.5) - 0.25;
      }
      pub.size = H * 0.5 * (count === 3 ? 1.4 : 1);
      pub.t = frame.t ?? 0;
      pub.sdt = sdt;
    },
    record(out) {
      out.t = pub.t;
      out.sdt = pub.sdt;
      out.at.x = hero.x;
      out.at.y = hero.y;
      out.at.z = hero.z;
      out.at.size = pub.size;
      out.pos[0] = hero.x;
      out.pos[1] = hero.y;
      out.pos[2] = hero.z;
      out.hs = pub.size;
      out.form = 0;
      out.swarm = 0;
      out.kick = 0;
      out.lift = 0;
      out.px = 1;
      out.foc = 1;
    },
    dispose(_ctx) {
      for (const s of slabs) object.remove(s);
      slabs.length = 0;
      geometry?.dispose();
      geometry = null;
      for (const name of ['glass', 'opaque']) {
        variants[name]?.dispose();
        variants[name] = null;
      }
      wears = null;
    },
    free,
  };
};
