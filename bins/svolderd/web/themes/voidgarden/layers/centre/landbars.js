/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre kind `landbars`: no object over the river; the ground round the camera rises and falls in rings by
// frequency band (the near rings the lows, the far ones the highs), each as loud as its band is against what it has
// been lately, so a sound that only stands lets the ground down again and a silent band lies flat. A
// ring's crest glows by the same level in the scene's colours, from one end of its set to the other, and the river
// carries the waveform as a line along its course that swings with it: as wide as the sound there is loud, and no line
// where there is none. The land's vertex stage takes the kind's hook, `(placed) => placed`; under the water the hook
// leaves the land where it is (a bed lifted over the water's sheet would hide it, up to a straight edge across the river),
// and the waveform is the one line mesh the kind draws, over the water.
// The ring stands 23 units ahead of the camera's anchor, so the camera reaches it only through the hero shots.
//
// The hook (`bars.make()`: a vertex hook and a colour hook, one pair per ring material) is wired into SPARE ring
// materials, made by `ctx.land.warmBars` for the world's land hooks: the land's own materials and the shared land
// shader know nothing of it. The spares are one set per audio feed and per pair of world hooks, shared by the instance on
// show and a twin warmed beside it (a twin for the next world wires them with the next world's hooks): a twin compiles
// them in its scratch scene, and the instance on show hands the set made for the hooks it finds to the live land
// (`adoptBars`), which keeps its own ring materials and puts them back on leaving (`dropBars`), so a swap wires and
// compiles nothing. The sets are freed with the last holder (`free`).
//
//   landbarsKind(ctx)   the kind `{ name, group, object, build(ctx, seed), update(ctx, frame), dispose(ctx), free(), adopt(ctx), record(out) }`
//   LANDBARS            the numbers: the rings, their width, the heights, the reach, the waveform's line
//   ringBin(ring)       the spectrum bin a ring reads (ring 0 the lows, the last ring the highs), pure
//   colourOf(S, u, k)   the scene's colour `k` of the way from the lows' to the highs', 0 to 1, as a node

import { hashStr, mulberry } from '../../rng.js';
import { clamp, sst as smooth } from '../../num.js';
import { geometryOf } from '../../shapes.js';
import { recordAt } from './flight-spot.js';

export const MOTION_AMP = 0.6;
/** The scale of the spectrum's heights for the frame's uniforms `u`: full at Full, `MOTION_AMP` at Calm and Still. */
export const motionAmp = (u) => (u?.calm > 0.5 ? MOTION_AMP : 1);

export const LANDBARS = Object.freeze({
  rings: 24,
  ring: 2.4,
  rise: 3.2,
  river: 1.5,
  // the fade in from the camera (units) and the waveform's length along the flight
  near: [4, 12],
  wave: 64,
  samples: 64,
  // the highs are weaker in a spectrum: the rings gain this much toward the far end
  tilt: 2.2,
  ahead: 23,
  lift: 1.5,
  size: 8,
  // the crest's glow, and the river line's width and least height over the water
  glow: 0.9,
  line: 0.7,
  lineLift: 0.3,
  // how far a full wave swings the line to a side (units), what the sound has to be for a line at all and for its whole width, and how soon it goes (seconds)
  swing: 1.4,
  heard: [0.03, 0.35],
  fades: 0.25,
  // a ring: how much of what its band usually has is no news, how much what is over that lifts it, and the seconds it takes to rise, to fall and to get used to a sound
  known: 0.72,
  lifts: 2.2,
  moves: [0.03, 0.2, 3.5],
});

/** A line narrower than this is none (units). */
const HAIR = 0.01;
export const colourOf = (S, u, k) => S.mix(S.mix(u.colA, u.colAccent, S.clamp(k.mul(2), 0, 1)), u.colB, S.clamp(k.mul(2).sub(1), 0, 1));

/** The spectrum bins a ring step climbs: the nearest ring reads bin 0 (the lows), the farthest bin 63 (the highs). */
export const BIN_PER_RING = 63 / (LANDBARS.rings - 1);
/** The bin ring `ring` reads, as the hook's nodes compute it. */
export const ringBin = (ring) => Math.floor(clamp(ring * BIN_PER_RING, 0, 63) + 0.5);
const SHARED = new WeakMap();

/** The hook's nodes for the feed `ctx.audio`: made once, held by every kind built on it. */
function acquire(ctx) {
  let sh = SHARED.get(ctx.audio);
  if (!sh) {
    const { S, u } = ctx;
    const {
      float, vec2, vec3, vec4, floor, fract, pow, sin, smoothstep, length, varying, clamp: sclamp,
    } = S;
    const uniforms = { ring: S.uniform(LANDBARS.ring), amp: S.uniform(1), level: S.uniformArray(new Array(LANDBARS.rings).fill(0), 'float') };
    const reach = LANDBARS.rings;
    /** One pair of hooks for one ring material: the colour hook reads what its vertex hook wrote. */
    const make = () => {
      let band = null;
      let glow = null;
      const vertex = (p) => {
        const cam = S.cameraPosition;
        const rel = vec2(p.x.sub(cam.x), p.z.sub(cam.z));
        const d = length(rel);
        const rf = d.div(uniforms.ring);
        const ring = floor(rf);
        const ridge = pow(sin(fract(rf).mul(Math.PI)), 1.5);
        const spec = uniforms.level.element(S.int(sclamp(ring, 0, reach - 1).add(0.5)));
        const fade = smoothstep(LANDBARS.near[0], LANDBARS.near[1], d)
          .mul(float(1).sub(smoothstep(reach * 0.7, reach, ring)));
        const gain = float(1).add(ring.div(reach).mul(LANDBARS.tilt));
        const dry = smoothstep(0, 0.3, p.y);
        const rise = spec.mul(ridge).mul(fade).mul(gain).mul(LANDBARS.rise).mul(uniforms.amp);
        band = varying(colourOf(S, u, sclamp(ring.div(reach - 1), 0, 1)), 'lbBand');
        // only the crest glows (a thin line at the top of the ridge), by the level, never past 1
        glow = varying(sclamp(spec.mul(smoothstep(0.85, 1, ridge)).mul(fade).mul(uniforms.amp).mul(dry), 0, 1), 'lbGlow');
        return vec3(p.x, p.y.add(rise.mul(dry)), p.z);
      };
      const colour = (c) => (glow
        ? vec4(c.xyz.mul(float(1).sub(glow.mul(0.2)))
          .add(band.mul(glow).mul(LANDBARS.glow).mul(u.fade)), c.w)
        : c);
      return { vertex, colour };
    };
    sh = { key: ctx.audio, uniforms, bars: { make }, refs: 0, sets: [] };
    SHARED.set(ctx.audio, sh);
  }
  sh.refs++;
  return sh;
}

function release(sh) {
  if (--sh.refs > 0) return;
  for (const set of sh.sets) for (const w of set.rings) w.material.dispose();
  sh.sets = [];
  if (SHARED.get(sh.key) === sh) SHARED.delete(sh.key);
}

// the parked meshes of each land (see `warmOwn`)
const PARKED = new WeakMap();

export const landbarsKind = (ctx) => {
  const { T } = ctx;
  const object = new T.Group();
  const samples = new Float32Array(LANDBARS.samples);
  const usual = new Float32Array(LANDBARS.rings);
  const now = new Float32Array(LANDBARS.rings);
  const own = { seed: 0, ring: LANDBARS.ring, last: null };
  const place = { x: 0, y: 0, z: 0 };
  const pub = { t: 0, sdt: 0, px: 1, foc: 1 };
  let shared = null;
  let staged = false;
  // the meshes of a twin's own that show the shared spare materials in its scratch scene
  let spares = [];
  const line = riverLine(ctx);
  let held = false;
  // the land's own ring materials, compiled while the spare set shows (so leaving makes no pipeline), and the scene that holds them
  let parked = null;
  /** Compile the land's own ring materials in a scene of their own, which this kind keeps: their pipelines stay made for the swap back.
   * Built ahead as a twin, the own rings are on show and drawn already, so only a build on the live stage needs it. The renderer makes
   * a render object for each parked mesh and keeps it until the mesh or its material is disposed (longer than any visit), so the set
   * is the land's, made once: a later visit finds the same meshes parked and compiles nothing; a refit, a swapped material or an in-place
   * rewire (the material's `version` moved: its graph is new and was never compiled) parks new ones and lets the old go once the new
   * have compiled (their pipelines are held until then). */
  function warmOwn(c) {
    const meshes = c.land?.parked?.() ?? [];
    if (!meshes.length || !c.gpu?.compile) return;
    const was = PARKED.get(c.land) ?? null;
    if (was && was.meshes.length === meshes.length
        && was.meshes.every((m, i) => m.geometry === meshes[i].geometry && m.material === meshes[i].material && was.versions[i] === m.material.version)) {
      parked = was;
      return;
    }
    const scene = new ctx.T.Scene();
    for (const m of meshes) scene.add(m);
    const done = Promise.resolve(c.gpu.compile(scene, c.camera)).catch(() => {});
    parked = { scene, meshes, versions: meshes.map((m) => m.material.version), done };
    PARKED.set(c.land, parked);
    if (was) done.then(() => { for (const m of was.meshes) m.dispatchEvent({ type: 'dispose' }); });
  }

  /** The set wired with a world's land `hooks`, made once for them. */
  function setFor(land, hooks) {
    let set = shared.sets.find((x) => x.vertex === hooks.vertex && x.colour === hooks.colour);
    if (!set) {
      set = land.warmBars(shared.bars, hooks);
      shared.sets.push(set);
    }
    return set;
  }

  return {
    name: 'landbars',
    group: 'base',
    object,
    probe: () => ({ shared, spares, place, own, parked }),
    build(c, seed) {
      own.seed = seed;
      own.ring = LANDBARS.ring * (0.85 + 0.3 * mulberry(hashStr(`landbars:${seed}`))());
      own.last = null;
      shared = acquire(c);
      held = true;
      staged = c.live === true;
      const land = c.land;
      if (land) {
        // (a twin for the next world: the next world's hooks)
        const set = setFor(land, land.hooks(staged && c.nextWorld === true));
        if (staged) {
          // a scratch scene compiles them; the live land is untouched
          spares = land.placeBars(set);
          for (const m of spares) object.add(m);
        } else {
          land.adoptBars(shared.bars, set);
          warmOwn(c);
        }
      }
      object.add(line.mesh);
    },
    /** Taken as built ahead: the twin's spare rings leave its scratch scene and the live land is wired with the set made for
     * the hooks it has now (the twin's own when they are the next world's, which the live land holds by then). */
    adopt(c) {
      staged = false;
      for (const m of spares) object.remove(m);
      spares = [];
      const land = c.land;
      if (!land) return;
      land.adoptBars(shared.bars, setFor(land, land.hooks(false)));
    },
    update(_c, frame) {
      const { cam } = frame;
      // a refit of the land's rings (a new grid for each) leaves the parked meshes on freed geometry: compile them again on the new
      const gridOf = ctx.land?.ringGeometry;
      if (parked && gridOf && parked.meshes.some((m, i) => m.geometry !== gridOf(i))) warmOwn(ctx);
      const uu = frame.u ?? {};
      const time = Number.isFinite(uu.time) ? uu.time : 0;
      const sdt = own.last === null ? 0 : clamp(time - own.last, 0, 0.25);
      own.last = time;
      if (shared) {
        shared.uniforms.ring.value = own.ring;
        shared.uniforms.amp.value = motionAmp(uu);
        const heard = frame.live?.bins ?? null;
        const [up, down, learns] = LANDBARS.moves.map((s) => 1 - Math.exp(-sdt / s));
        for (let i = 0; i < LANDBARS.rings; i++) {
          const raw = heard?.[ringBin(i)] ?? 0;
          const goal = clamp((raw - LANDBARS.known * usual[i]) * LANDBARS.lifts);
          usual[i] += (raw - usual[i]) * learns;
          now[i] += (goal - now[i]) * (goal > now[i] ? up : down);
          shared.uniforms.level.array[i] = now[i] < 1e-3 ? 0 : now[i];
        }
        const sc = frame.scope;
        const trace = sc?.traces?.[0]?.l;
        const gain = sc?.gain ?? 1;
        const step = trace ? Math.floor(trace.length / LANDBARS.samples) : 0;
        for (let i = 0; i < LANDBARS.samples; i++) samples[i] = trace ? clamp(trace[i * step] * gain, -1, 1) : 0;
      }
      const terrain = ctx.terrain;
      if (shared) line.update(terrain, cam, samples, shared.uniforms.amp.value, sdt);
      const z = (cam.anchorZ ?? cam.z) - LANDBARS.ahead;
      const x = terrain ? (terrain.flightX ?? terrain.riverX)(z) : 0;
      const ground = terrain?.height ? Math.max(terrain.height(x, z, 3), 0) : 0;
      place.x = x;
      place.y = ground + LANDBARS.lift;
      place.z = z;
      const height = Number.isFinite(frame.viewH) && frame.viewH > 1 ? frame.viewH : 800;
      pub.t = frame.t;
      pub.sdt = sdt;
      pub.px = Math.max(0.7, height / 800);
      pub.foc = height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    },
    record(out) {
      recordAt(out, pub, LANDBARS.size, place);
      out.px = pub.px;
      out.foc = pub.foc;
    },
    dispose(c) {
      spares = [];
      parked = null;
      line.dispose();
      const land = c.land;
      if (!staged && land && shared && land.bars === shared.bars) land.dropBars();
    },
    free() {
      if (held && shared) release(shared);
      held = false;
      shared = null;
    },
  };
};

/** The waveform as a line over the river: one strip of quads along the river's course, the newest sample nearest, only
 * ahead of the camera, written on the CPU. Each place of it is as wide as the sound there has been loud. */
function riverLine(ctx) {
  const { T, S, lib, u } = ctx;
  const n = LANDBARS.samples;
  const position = new Float32Array(n * 2 * 3);
  const index = new Uint16Array((n - 1) * 6);
  for (let i = 0; i < n - 1; i++) index.set([2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2], i * 6);
  const geometry = geometryOf(T, { position }, index);
  const material = new T.MeshBasicNodeMaterial();
  material.side = T.DoubleSide;
  const dist = S.length(S.positionWorld.sub(S.cameraPosition));
  const colour = colourOf(S, u, S.clamp(dist.div(LANDBARS.wave), 0, 1)).mul(1.3).mul(S.exp(dist.mul(-0.004)));
  material.colorNode = S.vec4(lib.finish(colour, u), 1);
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  const loud = new Float32Array(n);
  return {
    mesh,
    position,
    update(terrain, cam, samples, amp, dt) {
      const x = terrain?.riverX;
      const kept = Math.exp(-dt / LANDBARS.fades);
      let widest = 0;
      for (let i = 0; i < n; i++) {
        // (a wave goes through nought all the time: what counts is how far it goes beside there)
        const here = Math.max(Math.abs(samples[i]), Math.abs(samples[i - 1] ?? 0), Math.abs(samples[i + 1] ?? 0));
        loud[i] = Math.max(here, loud[i] * kept);
        widest = Math.max(widest, smooth(...LANDBARS.heard, loud[i]) * LANDBARS.line);
      }
      mesh.visible = !!x && widest > HAIR;
      if (!mesh.visible) return;
      for (let i = 0; i < n; i++) {
        const along = i / (n - 1);
        const z = cam.z - along * LANDBARS.wave;
        const half = (smooth(...LANDBARS.heard, loud[i]) * LANDBARS.line) / 2;
        const inside = smooth(0, 0.08, along) * (1 - smooth(0.85, 1, along));
        const cx = x(z) + samples[i] * LANDBARS.swing * inside * amp;
        const y = Math.max(samples[i], 0) * LANDBARS.river * inside * amp + LANDBARS.lineLift;
        const k = i * 6;
        position[k] = cx - half;
        position[k + 1] = y;
        position[k + 2] = z;
        position[k + 3] = cx + half;
        position[k + 4] = y;
        position[k + 5] = z;
      }
      geometry.attributes.position.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
