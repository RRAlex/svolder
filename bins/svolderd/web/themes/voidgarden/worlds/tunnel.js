/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The tunnel world, reachable with `?vg-debug=world:tunnel` and by the `approach` journey from the ground: the
// land's height field bent into a tube. The land ring's vertices keep their flat place (x across, z along the
// flight); the vertex hook wraps the across axis round an ellipse whose axis follows the flight line, the land's
// height pushing the wall inward (rock bulging into the tube) and a rib every `ribEvery` units. The land layer,
// its terrain cache and its art modes are untouched: the walls are the land's own shading, seen from inside.
//
//   TUBE                the numbers of the shape (all in world units)
//   tubePhases(seed)    -> { p1, p2 }: the phases of the flight line's two waves for a seed
//   tubePath(z, ph)     the flight line's x at depth z
//   bendOf(out, x, h, z, axisY, ph, axisX)
//                       the vertex function: the flat land point (x, height h, z) to its place on the wall (the
//                       tube's centre is the flight line plus `axisX`); written
//                       into `out` (`[x, y, z]`) and returned. The shader's twin is tsl/tunnel.js `bendNodes`
//   tubeFloor(x, z, axisY, ph, axisX)
//                       the height the flight sees at the world's (physical) x: the lower wall's height without its
//                       relief, plus `TUBE.relief + TUBE.ribDepth` (so the flight's clearance covers the bulges);
//                       beyond the lower half the axis' height
//   createAxis()        -> `{ step(dt, camY, relX), axisY, axisX, held }`: the axis' height, which follows the camera's
//                       (smoothed and never further from it than `TUBE.hold` units), and the centre's offset from the
//                       flight line, which starts at the camera's own offset `relX` and eases back to the line, never
//                       leaving the camera further than `TUBE.holdX` from the centre: the tube is always round the camera
//   approachMove(pose, k, reverse, t)
//                       the camera's move of the `approach` journey (vj/journey.js `MOVES.approach`): the camera
//                       rushes on toward the mouth and the lens opens, then eases back to the flight's own
//                       pace: every offset is zero (and still) at k = 0 and k = 1
//   createTunnel()      the world module: `off` the layers the tube cannot carry (the flora, beacons, marks and
//                       objects stand on the flat land, the river lies at its level), the flight line the tube's, the height the
//                       flight reads from the seam the tube's floor while it shows (put back on dispose; the flat
//                       ground's floor until the visit's first `update`)
//
// The look of a visit: the wall wears the fill's surfaces (worlds/fill/tunnel.js: rings, hex, veins, data, carved stone, metal
// vents, geode, cables, an LED spectrum wall, ice, a glass tube, a liquid tube), one for a run of 2 to 6 bars and the next blended
// in along the flight (`tunnel:<surface>` forces one), in the palette's colours and a third turned from them; the lamps' colour
// wanders with the music (a phase that steps on each beat event and drifts with the loudness; Calm halves it, Still and reduced
// motion hold it). Set pieces and life are the fill's. A tree without the fill kit, or `fill:off`, wears one of the four first
// surfaces picked from the seed and the track's palette at the visit's build (the land is wired with that style's colour hook).
//
// Pure (no clock, no random): the tube is a function of the seed, the camera's height and the land.

import { hashStr } from '../rng.js';
import { createTunnelNodes } from '../tsl/tunnel.js';
import { frameLevel } from '../layers/marks.js';
import fill from './fill/tunnel.js'; // 0.44.0 4.1 hook
import { blendSurfaces } from './fill-kit.js'; // 0.44.0 4.1 hook
import { surfaceNames } from './fill.js'; // 0.44.0 4.1 hook
import { MOUTH, steerMouth } from './cave-mouth.js'; // 0.44.0 4.3 hook
import {
  TUNNEL_STYLES, askedWord, linearOf, palOf, pickOf, tunnelLook,
} from './looks.js';

export const TUBE = Object.freeze({
  /** half width and half height of the ellipse */
  a: 34,
  b: 22,
  /** flat units across the land to one radian round the wall (ring 0 reaches 72 each side of the camera, so the
   * whole circumference `arc * 2 pi` stays inside it, which the land's ring cut-out needs) */
  arc: 14,
  /** the most the land's height bulges the wall inward, and the rib's */
  relief: 3.2,
  ribDepth: 1.6,
  /** the land height at which the relief is full */
  reliefAt: 18,
  /** units between ribs along the flight */
  ribEvery: 36,
  /** the camera sits this share of `b` under the axis */
  below: 0.55,
  /** the axis' height may lag the camera's by this much (units) */
  hold: 4,
  /** the lag of the axis' follow (seconds) */
  follow: 1.2,
  /** the camera stays within this many units across of the tube's centre while the centre eases back */
  holdX: 17,
  /** the flight line: amplitude and wavelength of the two waves */
  wave1: 10,
  len1: 340,
  wave2: 4,
  len2: 131,
});

const TAU = Math.PI * 2;
const K1 = TAU / TUBE.len1;
const K2 = TAU / TUBE.len2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (lo, hi, v) => {
  const x = clamp((v - lo) / (hi - lo), 0, 1);
  return x * x * (3 - 2 * x);
};

export function tubePhases(seed) {
  return {
    p1: ((hashStr(`tunnel:${seed}:1`) % 10000) / 10000) * TAU,
    p2: ((hashStr(`tunnel:${seed}:2`) % 10000) / 10000) * TAU,
  };
}

export const tubePath = (z, ph) => TUBE.wave1 * Math.sin(z * K1 + ph.p1) + TUBE.wave2 * Math.sin(z * K2 + ph.p2);

/** The rib's profile along the flight: 0 to 1, a bump every `ribEvery` units. */
export const ribAt = (z) => {
  const c = 0.5 + 0.5 * Math.cos((z * TAU) / TUBE.ribEvery);
  return c * c * c;
};

/** The wall's inward push at the land height `h` and depth `z`. */
export const pushAt = (h, z) => TUBE.relief * smooth(0, TUBE.reliefAt, h) + TUBE.ribDepth * ribAt(z);

export function bendOf(out, x, h, z, axisY, ph, axisX = 0) {
  const path = tubePath(z, ph) + axisX;
  const phi = clamp((x - path) / TUBE.arc, -Math.PI, Math.PI);
  const d = pushAt(h, z);
  out[0] = path + (TUBE.a - d) * Math.sin(phi);
  out[1] = axisY - (TUBE.b - d) * Math.cos(phi);
  out[2] = z;
  return out;
}

const LIMIT = 0.97;

export function tubeFloor(x, z, axisY, ph, axisX = 0) {
  const e = (x - tubePath(z, ph) - axisX) / TUBE.a;
  if (e >= LIMIT || e <= -LIMIT) return axisY;
  return axisY - TUBE.b * Math.sqrt(1 - e * e) + TUBE.relief + TUBE.ribDepth;
}

export function createAxis() {
  const self = {
    /** the axis' height (world y) */
    axisY: 0,
    /** the camera's height as the axis last followed it, null before the first step */
    held: null,
    /** the tube's centre across, from the flight line */
    axisX: 0,
    /** Follow the camera's height `camY` and offset `relX` from the flight line over `dt` seconds: the first step is
     * at it, no easing; then the centre eases back to the line, the camera never further than `holdX` from it. */
    step(dt, camY, relX = 0) {
      if (self.held === null) {
        self.held = camY;
        self.axisX = relX;
      } else {
        self.axisX -= self.axisX * (1 - Math.exp(-dt / TUBE.follow));
        self.axisX = clamp(self.axisX, relX - TUBE.holdX, relX + TUBE.holdX);
        self.held += (camY - self.held) * (1 - Math.exp(-dt / TUBE.follow));
        self.held = clamp(self.held, camY - TUBE.hold, camY + TUBE.hold);
      }
      self.axisY = self.held + TUBE.below * TUBE.b;
      return self.axisY;
    },
  };
  return self;
}

/** How far the camera rushes ahead at most (units), the lens' opening (degrees) and the dip (units). */
const RUSH = 12;
const OPEN = 12;
const DIP = 2;

export function approachMove(pose, k, reverse, t) {
  // 0.44.0 4.3 hook: the way in is the cave mouth's, which steers the camera into the opening until the tunnel takes over
  if (!reverse && steerMouth(pose, k, t)) {
    pose.fov += OPEN * Math.sin(Math.PI * k) ** 2;
    return;
  }
  const rise = smooth(0, 0.55, k);
  const w = rise * (1 - smooth(0.55, 1, k));
  const s = Math.sin(Math.PI * k);
  pose.z -= RUSH * w;
  pose.lookZ -= RUSH * w;
  pose.y -= DIP * w;
  // the look-at point settles toward the camera's own height: straight down the mouth
  pose.lookY += (pose.y - pose.lookY) * 0.6 * w;
  pose.fov += OPEN * s * s;
}

/** Whether the address switches the fill off (`fill:off`): the wall then wears one of the four styles, as without the kit. */
const fillOff = () => /(^|[,=])fill:off(,|&|$)/.test(new URLSearchParams(globalThis.location?.search ?? '').get('vg-debug') ?? '');

export const createTunnel = () => {
  let nodes = null;
  let seam = null;
  let was = null;
  let phases = tubePhases(0);
  let made = null; // 0.44.0 1.4 hook
  const axis = createAxis();
  let primed = false;
  const mine = (x, z) => (primed ? tubeFloor(x, z, axis.axisY, phases, axis.axisX) : 0);
  const flightX = (z) => tubePath(z, phases);
  const flightY = () => 0;
  const line = { flightX, flightY };
  const live = { axisY: 0, axisX: 0, p1: 0, p2: 0 };
  // the visit's style (picked at build), the palette's key and the third colour, the lamps' phase
  const visit = {
    seed: 0, style: -1, key0: '', key1: '', look: {}, rgb: [0, 0, 0], phase: 0, target: 0, last: null, surface: null, wired: false, names: [],
  };
  let kit = null; // the fill kit, for the probe's name of the surface on show
  // the colour hook of the fill's pair (a, b) in the wall's own hook: the pair's function is made once (the kit keeps it)
  const pairColour = (c, a, b) => nodes.colourWith(c.fill.hookFor(`tunnel:${a}:${b}`, // 0.44.0 4.1 hook
    () => (cc, uvw) => blendSurfaces(cc, fill, { a, b }, uvw)));
  /** The first surface of a new visit. With the fill kit (and not `fill:off`) the wall wears the fill's surfaces: the visit starts on the
   * schedule's first run (a forced word: that surface), which the kit then changes along the flight. Without it the style is the
   * address's word, else the pick from the seed and the track's palette now (`ctx.u`'s eased pair), made at the build so the land is
   * wired with the style's own colour hook. */
  const choose = (ctx, seed) => {
    visit.wired = !!(ctx.fill?.uniforms && fill && !fillOff());
    visit.names = surfaceNames('tunnel');
    kit = visit.wired ? ctx.fill : null;
    if (visit.wired) {
      visit.surface = askedWord(globalThis.location?.search, 'tunnel:', visit.names);
      visit.style = -1;
      made = null;
      return;
    }
    visit.surface = null;
    const asked = askedWord(globalThis.location?.search, 'tunnel:', TUNNEL_STYLES);
    if (asked) {
      visit.style = TUNNEL_STYLES.indexOf(asked);
    } else if (made && made.seed === seed) { // 0.44.0 1.4 hook
      visit.style = made.style; // 0.44.0 1.4 hook
    } else {
      visit.style = pickOf(seed, palOf(null, ctx.u), 'tunnel', TUNNEL_STYLES.length);
    }
    // a build on a scratch stage (the world made ahead) keeps its pick for the real build of that seed, which
    // would otherwise read a palette the track has moved on from, and wire the land again
    made = ctx.live === true ? { seed, style: visit.style } : null; // 0.44.0 1.4 hook
  };
  /** The style, the third colour and the lamp phase for this frame (written into the nodes' uniforms in place). */
  const dress = (ctx, frame) => {
    const pal = palOf(frame, ctx.u);
    if (pal[0] !== visit.key0 || pal[1] !== visit.key1) {
      visit.key0 = pal[0];
      visit.key1 = pal[1];
      nodes.tri.set(linearOf(tunnelLook(pal, visit.look).c, visit.rgb));
    }
    const level = frameLevel(frame);
    const now = frame.u?.time ?? 0;
    const dt = visit.last === null ? 0 : Math.min(0.25, Math.max(0, now - visit.last));
    visit.last = now;
    if (level > 0 && !frame.cues?.mute && !frame.cues?.pause) {
      visit.target += dt * level * (0.12 + 0.5 * (frame.u?.loud ?? 0));
      if (frame.events) for (const e of frame.events) if (e.type === 'beat') visit.target += 0.7 * level;
    }
    visit.phase += (visit.target - visit.phase) * (1 - Math.exp(-dt * 3));
    nodes.lamp.value = visit.phase;
  };

  return Object.freeze({
    name: 'tunnel',
    off: Object.freeze(['river', 'flora', 'beacons', 'marks', 'objects']),
    journey: Object.freeze({ from: 'ground', kind: 'approach' }),
    fill, // 0.44.0 4.1 hook
    flight: () => line,
    /** The tube's live numbers (the axis' height and the flight line's phases), for the checks. */
    probe: () => ({ style: visit.style, name: visit.surface ?? (kit ? visit.names[kit.surface.a] : TUNNEL_STYLES[visit.style]) ?? null, lamp: visit.phase, mouth: nodes ? { k: nodes.mouthK.value, z: nodes.mouthZ.value } : null }), // 0.44.0 4.3 hook (the `mouth` member)
    read() {
      live.axisY = axis.axisY;
      live.axisX = axis.axisX;
      live.p1 = phases.p1;
      live.p2 = phases.p2;
      return live;
    },
    build(ctx, seed) {
      phases = tubePhases(seed);
      visit.seed = seed;
      visit.style = -1;
      visit.key0 = '';
      visit.key1 = '';
      visit.phase = 0;
      visit.target = 0;
      visit.last = null;
      primed = false;
      axis.held = null;
      axis.axisX = 0;
      axis.axisY = 0;
      if (ctx.live !== true) MOUTH.entered = MOUTH.planted; // 0.44.0 4.3 hook (the real build of a journey's tunnel ends the way in)
      seam = ctx.terrain ?? null;
      if (seam) {
        was = seam.height;
        seam.height = mine;
        seam.tube = TUBE; // 0.43.0 L2.4 hook: the camera roams the tube
        seam.roamY = 0; // 0.43.0 L2.4 hook
        seam.axis = axis; // 0.44.0 4.2 hook (the fill's life follows the tube's centre)
      }
      if (ctx.S) {
        nodes ??= createTunnelNodes(ctx, TUBE);
        nodes.setPhases(phases);
        choose(ctx, seed);
        nodes.setWired(visit.wired);
        ctx.world.vertex = nodes.vertex;
        if (visit.wired) { // the pair the visit starts on, then the kit's schedule
          const first = ctx.fill.initialPair('tunnel', seed);
          ctx.world.colour = pairColour(ctx, first.a, first.b);
          ctx.world.fillWire = { colour: (a, b) => pairColour(ctx, a, b) };
        } else {
          ctx.world.colour = nodes.colourOf(visit.style);
        }
      }
    },
    update(ctx, frame) {
      const cam = frame.cam;
      // the first frame of a visit has the axis at the camera at once (a still too)
      // 0.43.0 L2.4 hook: the roam is the camera's, not the axis' (`roamY` is what the rig added to its height)
      axis.step((primed && frame.dt) || 0, cam.y - (seam?.roamY ?? 0), cam.x - tubePath(cam.z, phases));
      primed = true;
      if (nodes) {
        nodes.axisY.value = axis.axisY;
        nodes.axisX.value = axis.axisX;
        nodes.extras.value = frame.wfx ? 1 : 0;
        nodes.light.value = frame.u?.light ?? 1;
        // 0.44.0 4.3 hook: the daylight of the cave mouth, from where the camera went in, kept full until the cover has lifted (k 0.64), then eased out
        const J = frame.vj?.journey;
        nodes.mouthK.value = MOUTH.entered && J && J.kind === 'approach' && !J.reverse ? 1 - smooth(0.64, 1, J.k) : 0;
        nodes.mouthZ.value = MOUTH.z;
        dress(ctx, frame);
      }
    },
    dispose(ctx) {
      if (ctx?.live === true && ctx.taken !== true) made = null; // 0.44.0 1.4 hook
      if (seam && was) seam.height = was;
      if (seam) seam.tube = null; // 0.43.0 L2.4 hook
      if (seam) seam.axis = null; // 0.44.0 4.2 hook
      seam = null;
      was = null;
    },
  });
};
