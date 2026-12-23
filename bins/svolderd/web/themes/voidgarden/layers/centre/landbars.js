/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The centre kind `landbars`: no object over the river; the ground round the camera rises and falls in rings by
// frequency band (the near rings the lows, the far ones the highs), each ring's crest glowing in its band's colour
// (amber for the lows, magenta, teal for the highs, scaled by the bin), and the river carries the waveform as a bright
// line along its course. The land's vertex stage takes the kind's hook, `(placed) => placed`; where the land is water
// the hook lifts the waveform instead, along the flight, and the one line mesh the kind draws follows that surface.
// The ring stands 23 units ahead of the camera's anchor, so the camera reaches it only through the hero shots.
//
// The hook (`bars.make()`: a vertex hook and a colour hook, one pair per ring material) is wired into SPARE ring
// materials, made by `ctx.land.warmBars` for the world's land hooks: the land's own materials and the shared land
// shader know nothing of it. The spares are one set per audio feed and per pair of world hooks, shared by the instance on
// show and a twin warmed beside it (a twin for the next world wires them with the next world's hooks): a twin compiles
// them in its scratch scene, and the instance on show hands the set made for the hooks it finds to the live land
// (`adoptBars`), which keeps its own ring materials and puts them back on leaving (`dropBars`), so a swap wires and
// compiles nothing. The sets and the wave table are freed with the last holder (`free`).
//
//   landbarsKind(ctx)   the kind `{ name, group, object, build(ctx, seed), update(ctx, frame), dispose(ctx), free(), adopt(ctx), record(out) }`
//   LANDBARS            the numbers: the rings, their width, the heights, the reach, the waveform's table
//   ringBin(ring)       the spectrum bin a ring reads (ring 0 the lows, the last ring the highs), pure

import { hashStr, mulberry } from '../../rng.js';

export const MOTION_AMP = 0.6;
/** The scale of the spectrum's heights for the frame's uniforms `u`: full at Full, `MOTION_AMP` at Calm, Still and reduced motion. */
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
  // the crest's glow, and the river line's width and lift over the water
  glow: 0.9,
  line: 0.5,
  lineLift: 0.3,
});

// the band colours, the lows to the highs
const RAMP = Object.freeze([[1, 0.714, 0.282], [1, 0.361, 0.667], [0.373, 0.89, 1]]);

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
/** The spectrum bins a ring step climbs: the nearest ring reads bin 0 (the lows), the farthest bin 63 (the highs). */
export const BIN_PER_RING = 63 / (LANDBARS.rings - 1);
/** The bin ring `ring` reads, as the hook's nodes compute it. */
export const ringBin = (ring) => Math.floor(clamp(ring * BIN_PER_RING, 0, 63) + 0.5);
const SHARED = new WeakMap();

/** The hook's nodes for the feed `ctx.audio`: made once, held by every kind built on it. */
function acquire(ctx) {
  let sh = SHARED.get(ctx.audio);
  if (!sh) {
    const { S, lib, u } = ctx;
    const {
      float, vec2, vec3, vec4, floor, fract, pow, sin, smoothstep, length, mix, varying, clamp: sclamp,
    } = S;
    const wave = lib.table(LANDBARS.samples);
    const uniforms = { ring: S.uniform(LANDBARS.ring), amp: S.uniform(1) };
    const reach = LANDBARS.rings;
    const [lo, mid, hi] = RAMP.map((c) => vec3(...c));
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
        const bin = S.int(sclamp(ring.mul(BIN_PER_RING), 0, 63).add(0.5));
        const spec = ctx.audio.spectrum(bin);
        const fade = smoothstep(LANDBARS.near[0], LANDBARS.near[1], d)
          .mul(float(1).sub(smoothstep(reach * 0.7, reach, ring)));
        const gain = float(1).add(ring.div(reach).mul(LANDBARS.tilt));
        const wet = float(1).sub(smoothstep(0, 0.3, p.y));
        const dry = float(1).sub(wet);
        const rise = spec.mul(ridge).mul(fade).mul(gain).mul(LANDBARS.rise).mul(uniforms.amp);
        // the waveform along the flight, newest nearest, only ahead of the camera
        const along = cam.z.sub(p.z).div(LANDBARS.wave);
        const inside = smoothstep(0, 0.08, along).mul(float(1).sub(smoothstep(0.85, 1, along)));
        const w = wave.read(S.int(sclamp(along, 0, 1).mul(LANDBARS.samples - 1).add(0.5)));
        const river = S.max(w, 0).mul(LANDBARS.river).mul(inside).mul(uniforms.amp);
        const k = sclamp(ring.div(reach - 1), 0, 1);
        band = varying(mix(mix(lo, mid, sclamp(k.mul(2), 0, 1)), hi, sclamp(k.mul(2).sub(1), 0, 1)), 'lbBand');
        // only the crest glows (a thin line at the top of the ridge), by the bin, never past 1
        glow = varying(sclamp(spec.mul(smoothstep(0.85, 1, ridge)).mul(fade).mul(uniforms.amp).mul(dry), 0, 1), 'lbGlow');
        return vec3(p.x, p.y.add(rise.mul(dry)).add(river.mul(wet)), p.z);
      };
      const colour = (c) => (glow
        ? vec4(c.xyz.mul(float(1).sub(glow.mul(0.2)))
          .add(band.mul(glow).mul(LANDBARS.glow).mul(u.fade)), c.w)
        : c);
      return { vertex, colour };
    };
    sh = { key: ctx.audio, wave, uniforms, bars: { make }, refs: 0, sets: [] };
    SHARED.set(ctx.audio, sh);
  }
  sh.refs++;
  return sh;
}

function release(sh) {
  if (--sh.refs > 0) return;
  sh.wave.dispose();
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
        // the set wired with the world's land hooks (a twin for the next world: the next world's), made once for them
        const hooks = land.hooks(staged && c.nextWorld === true);
        let set = shared.sets.find((x) => x.vertex === hooks.vertex && x.colour === hooks.colour);
        if (!set) {
          set = land.warmBars(shared.bars, hooks);
          shared.sets.push(set);
        }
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
      const hooks = land.hooks(false);
      let set = shared.sets.find((x) => x.vertex === hooks.vertex && x.colour === hooks.colour);
      if (!set) {
        set = land.warmBars(shared.bars, hooks);
        shared.sets.push(set);
      }
      land.adoptBars(shared.bars, set);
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
        const sc = frame.scope;
        const trace = sc?.traces?.[0]?.l;
        const gain = sc?.gain ?? 1;
        const step = trace ? Math.floor(trace.length / LANDBARS.samples) : 0;
        for (let i = 0; i < LANDBARS.samples; i++) samples[i] = trace ? clamp(trace[i * step] * gain, -1, 1) : 0;
        shared.wave.write(samples);
      }
      const terrain = ctx.terrain;
      if (shared) line.update(terrain, cam, samples, shared.uniforms.amp.value);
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
      out.t = pub.t;
      out.sdt = pub.sdt;
      out.at.x = place.x;
      out.at.y = place.y;
      out.at.z = place.z;
      out.at.size = LANDBARS.size;
      out.pos[0] = place.x;
      out.pos[1] = place.y;
      out.pos[2] = place.z;
      out.hs = LANDBARS.size;
      out.form = 0;
      out.swarm = 0;
      out.kick = 0;
      out.lift = 0;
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

const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The waveform as a bright line on the river: one strip of quads along the river's course, over the surface the hook
 * lifts the water to, written on the CPU from the same samples as the table. */
function riverLine(ctx) {
  const { T, S, lib, u } = ctx;
  const n = LANDBARS.samples;
  const position = new Float32Array(n * 2 * 3);
  const index = new Uint16Array((n - 1) * 6);
  for (let i = 0; i < n - 1; i++) index.set([2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2], i * 6);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(position, 3));
  geometry.setIndex(new T.BufferAttribute(index, 1));
  const material = new T.MeshBasicNodeMaterial();
  material.side = T.DoubleSide;
  const dist = S.length(S.positionWorld.sub(S.cameraPosition));
  const colour = S.vec3(0.55, 1, 0.95).mul(1.3).mul(S.exp(dist.mul(-0.004)));
  material.colorNode = S.vec4(lib.finish(colour, u), 1);
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {
    mesh,
    position,
    update(terrain, cam, samples, amp) {
      const x = terrain?.riverX;
      mesh.visible = !!x;
      if (!x) return;
      for (let i = 0; i < n; i++) {
        const along = i / (n - 1);
        const z = cam.z - along * LANDBARS.wave;
        const cx = x(z);
        const inside = smooth(0, 0.08, along) * (1 - smooth(0.85, 1, along));
        const y = Math.max(samples[i], 0) * LANDBARS.river * inside * amp + LANDBARS.lineLift;
        const k = i * 6;
        position[k] = cx - LANDBARS.line / 2;
        position[k + 1] = y;
        position[k + 2] = z;
        position[k + 3] = cx + LANDBARS.line / 2;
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
