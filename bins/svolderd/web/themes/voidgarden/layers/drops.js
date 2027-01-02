/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The wheel of drops round the centre piece, one player of the song's loop (../tsl/pattern.js has the loop and the
// others). Where its drops are in the picture is ./drops-plan.js's; here it stands in the scene: its innermost ring
// hangs at the centre piece, each one further out is nearer to the eye, so that one looks into it as into a flower, and
// the outermost is as near as the place has room for. It tips and sways about that. Its sizes are shares of the
// narrower side of the picture. ../tsl/drops.js draws it, made with the page's first build; while it is not called for
// nothing of it is drawn.
//
//   dropsLayer(ctx)   the factory. Reads `ctx.calls.wheel` (../vj/ball-or-wheel.js: whether it is to be there),
//                     `ctx.pattern`, `ctx.score`, `ctx.hero`, `ctx.centreKind()`, `ctx.terrain`; writes `ctx.wheel`,
//                     how far it is there (0 to 1): the other players of the loop play lower by it, and
//                     `ctx.wheelFits`, whether the centre piece is of a kind that has a middle
//   REACHES           how far out a centre piece reaches, by kind, as a share of the size it tells; none for the ground
//                     bars, which have no middle

import { createDrops, FLOATS } from '../tsl/drops.js';
import { LAMPS, noLamps, setLamp } from '../proto/arc-ground.js';
import { plays } from '../tsl/pattern.js';
import { clamp, near, smooth } from '../num.js';
import { PALETTES } from '../palette.js';
import { MOST, createWheel, fitOf } from './drops-plan.js';
import { PEARL, sixOf } from './drops-colours.js';

export const REACHES = Object.freeze({ sphere: 1.95, ribbon: 1.6, monolith: 1.9 });

const TAU = Math.PI * 2;
/** Where there is no ground under it. */
const AIRY = new Set(['space', 'sky', 'clouds', 'whirl']);
/** The least its inner ring is wide, and the most, half heights. */
const INNER = Object.freeze([0.15, 0.48]);
/** How many places the depth is told for, and how far towards the eye they go (1 is the outermost ring). */
const STEPS = 33;
const FAR = 1.25;
/** How deep it is: the share of the way to the centre piece at which its outermost ring hangs, the nearest a ring
 * comes to the eye, how far over the ground it stays, and the share of a room's width and height it takes. */
const DEEP = Object.freeze({ share: 0.34, least: 2.6, over: 0.5, room: 0.86 });
/** How far it tips (radians), and how much more when it is narrow; how far its outermost ring goes that way (half
 * heights), and the beats of one way round. */
const TIP = Object.freeze({ least: 0.14, more: 0.2, sway: 0.1, beats: 32 });
/** How much of the way from the centre piece to the middle of the picture its outermost ring has gone. */
const MOUTH = 0.72;
/** How much more a tail bends than the ring it lies on. */
const BEND = 1.15;
/** The lamps it has for the place it hangs in (../proto/arc-ground.js): how far they shine, how bright the kick's,
 * the snare's, the bass's and its own glow are; `free` how far a lamp shines at the least that somebody would miss. */
const LAMP = Object.freeze({ reach: 7, bright: Object.freeze([2.6, 2.2, 1.4, 0.9]), glow: 3, free: 0.03 });
/** What the light on the place is switched on with when nobody but the wheel uses it (the shader asks only whether
 * it is more than 0). */
const MINE = 0.999;

export const dropsLayer = (ctx) => {
  const { T, S } = ctx;
  const object = new T.Group();
  const [PX, THICK, OPEN] = [S.uniform(0.002), S.uniform(0.0045), S.uniform(1)];
  const wheel = createWheel();
  const { out } = wheel;
  const how = { dt: 0, on: false, least: 0.3, loud: 0, motion: 1 };
  const st = {
    set: false, aimed: false, hung: false, dyed: false, // whether its place, mouth, depth and colours are known
    far: 23, tall: 0.5, tan: 0.5, least: 0.3, mx: 0, my: 0, set6: null, lamps: false, n: 0,
  };
  const vectors = (n) => Array.from({ length: n }, () => new T.Vector3());
  const [to, axis] = vectors(2); // the way from the eye to the centre piece, as it is and of length 1
  const [across, upright, X, Y, mouth] = vectors(5); // (`aim` says what they are)
  const [way, ahead, right, up] = vectors(4);
  const size = new T.Vector2();
  const hang = new Float32Array(16); // how far from the eye each ring hangs
  const room = { on: false, a: 1, b: 1, x: 0, high: 0, path: null }; // (`measure` says what it is)
  const under = new Float32Array(16); // the highest ground under each, from the eye
  const [deep, off, low] = Array.from({ length: 3 }, () => new Float32Array(STEPS)); // (`depths` says what they are)
  // a drop each: where it is, how far from the eye, and how much half a picture's height is there
  const spot = new Float32Array(MOST * 3);
  const away = new Float32Array(MOST);
  const unit = new Float32Array(MOST);
  const order = new Uint16Array(MOST).map((_, i) => i);
  const six = Array.from({ length: 6 }, () => new Float32Array(3));
  const worn = Array.from({ length: 6 }, () => new Float32Array(3));
  const mates = new Uint8Array(6);
  // which of the six each tone of the wheel wears, and which tone wears each of them
  const [wears, bears] = [new Uint8Array(6), new Uint8Array(6)];
  let made = null;

  function rest() {
    made?.show(0);
    st.n = 0;
    st.set = false;
    ctx.wheel = 0;
    // (the light is not its own any more where what the song puts on top has set its lamps since)
    if (st.lamps && ctx.air.uniforms.arcOn.value === MINE) ctx.air.uniforms.arcOn.value = 0;
    st.lamps = false;
  }

  /** The six colours, read from the scene's set when it wears another; each ring's moves one place on with every
   * four bars (where the kicks' large drops would wear the pearl, they change with the small ones between them). */
  function dye(palette, fours) {
    const set = palette ?? st.set6 ?? PALETTES[0];
    if (set !== st.set6) { st.set6 = set; sixOf(set, six, mates); }
    for (let k = 0; k < 6; k++) {
      const at = fours % 6 === PEARL && k % 4 === 0 ? 4 - k : k;
      wears[k] = (at + fours) % 6;
      bears[wears[k]] = k;
      const next = six[wears[k]];
      const by = st.dyed ? near(how.dt, 9 - k) : 1;
      for (let j = 0; j < 3; j++) worn[k][j] += (next[j] - worn[k][j]) * by;
    }
    st.dyed = true;
  }

  /** It follows the centre piece as something with a weight does; where the picture is cut it is there at once. */
  function follow(at, reach, camera) {
    way.set(at.x, at.y, at.z).sub(camera.position);
    const cut = !st.set || way.distanceTo(to) > 9;
    to.lerp(way, cut ? 1 : near(how.dt, 7));
    st.far = Math.max(to.length(), 1e-3); // (the eye may be in the very middle of it)
    const least = clamp((reach * at.size) / (st.far * st.tan), ...INNER);
    st.least += (least - st.least) * (cut ? 1 : near(how.dt, 3));
    st.set = true;
    if (cut) { st.aimed = false; st.hung = false; }
  }

  const sum = (into, a, b, c) => into.copy(across).multiplyScalar(a).addScaledVector(upright, b)
    .addScaledVector(axis, c);

  /** Which way it looks. `axis` goes to the centre piece, `across` and `upright` stand on it, upright in the world;
   * `X` and `Y` are these two as the wheel is tipped, to one side after another and the more the narrower it is;
   * `mouth` is where its outermost ring is drawn to, that way and towards the middle of the picture. */
  function aim(camera, q) {
    axis.copy(to).divideScalar(st.far);
    across.set(-axis.z, 0, axis.x);
    if (across.length() < 0.3) across.set(1, 0, 0).applyQuaternion(camera.quaternion); // (one looks straight down)
    across.normalize();
    upright.crossVectors(across, axis);
    camera.getWorldDirection(ahead);
    const front = Math.max(ahead.dot(axis), 0.25) * st.tan;
    const mx = (ahead.dot(across) / front) * MOUTH;
    const my = (ahead.dot(upright) / front) * MOUTH;
    const most = Math.min(1, 1.3 / Math.max(Math.hypot(mx, my), 1e-3));
    const by = st.aimed ? near(how.dt, 2.2) : 1;
    st.mx += (mx * most - st.mx) * by;
    st.my += (my * most - st.my) * by;
    st.aimed = true;
    const turn = (q / TIP.beats) * TAU;
    const tip = TIP.least + TIP.more * smooth(1 - wheel.open) + 0.05 * Math.sin(turn * 2.3);
    const [c, s, lean, keep] = [Math.cos(turn), Math.sin(turn), Math.sin(tip), Math.cos(tip) - 1];
    sum(X, c * c * keep + 1, c * s * keep, c * lean);
    sum(Y, c * s * keep, s * s * keep + 1, s * lean);
    sum(mouth, c * TIP.sway + st.mx, s * TIP.sway * 0.7 + st.my, 0);
  }

  /** The ground below a place as a function of it, or null. */
  function groundOf() {
    const t = ctx.terrain ?? {};
    if (t.tube || AIRY.has(ctx.world?.place ?? ctx.world?.kind)) return null;
    if (t.floorAt) return t.floorAt;
    return t.height ? (x, z) => Math.max(t.height(x, z), 0) : null;
  }

  /** The tube it flies in, if it does: how wide and high it may be there, where its middle is, and how far over that
   * the eye is. */
  function measure(e) {
    const t = ctx.terrain ?? {};
    const own = Boolean(ctx.world?.place); // (a place of its own tells only how wide it is)
    room.on = Boolean(t.tube);
    if (!room.on) return;
    room.a = t.tube.a * DEEP.room;
    room.b = own ? 1e3 : t.tube.b * DEEP.room;
    room.path = t.flightX ?? t.riverX ?? null;
    room.x = own ? 0 : t.axis?.axisX ?? 0;
    room.high = own ? 0 : (e.y - (t.axis?.axisY ?? e.y)) / room.b;
  }

  /** How far beside the tube's middle the eye is where the tube is at `z`, as a share of its width. */
  const beside = (e, z) => (room.path ? (e.x - room.path(z) - room.x) / room.a : 0);

  /** How far one can go this way before the tube's wall; `x` is how far beside its middle the eye is there. */
  function wallAt(dx, dy, x) {
    const u = dx / room.a;
    const v = dy / room.b;
    const k = u * u + v * v + 1e-6;
    const half = x * u + room.high * v;
    return (Math.sqrt(half * half + k * Math.max(1 - x * x - room.high * room.high, 0.05)) - half) / k;
  }

  /** How far from the eye each ring hangs, and `deep`, the same told for `STEPS` places from the centre piece (0)
   * outwards (`off` is how far beside a tube's middle the eye is there, `low` the highest ground, from the eye): as
   * deep as a flower, but no ring so far that it would reach into the ground or a wall. */
  function depths(camera) {
    const e = camera.position;
    const { tan } = st;
    const ground = groundOf();
    measure(e);
    const { rings } = wheel;
    let last = st.far;
    under.fill(-Infinity);
    rings.forEach((g, r) => {
      const n = g.near;
      const a = Math.min(g.a + 0.08, 1.12);
      let D = st.far * Math.pow(DEEP.share, n);
      const at = hang[r] || D;
      const x = room.on ? beside(e, e.z + axis.z * at) : 0;
      // (eight places of it, the lowest first: how far each goes sideways, up and on for every unit it is away)
      for (let j = 0; (room.on || ground) && j < 8; j++) {
        const c = Math.cos((j * Math.PI) / 4) * a;
        const s = Math.sin((j * Math.PI) / 4) * a;
        const dx = axis.x + tan * (n * mouth.x + s * X.x - c * Y.x);
        const dy = axis.y + tan * (n * mouth.y + s * X.y - c * Y.y);
        const dz = axis.z + tan * (n * mouth.z + s * X.z - c * Y.z);
        if (room.on) { D = Math.min(D, wallAt(dx, dy, x)); continue; }
        if (dy > -0.02 || (j > 1 && j < 7)) continue;
        const y = ground(e.x + at * dx, e.z + at * dz);
        if (!Number.isFinite(y)) continue;
        const down = Math.min(y + DEEP.over - e.y, -1);
        under[r] = Math.max(under[r], down);
        D = Math.min(D, down / dy);
      }
      D = Math.max(Math.min(D, last), DEEP.least);
      hang[r] = st.hung ? hang[r] + (D - hang[r]) * near(how.dt, D < hang[r] ? 5 : 1.2) : D;
      last = D;
    });
    st.hung = true;
    for (let i = 0, r = 0; i < STEPS; i++) {
      const n = (i / (STEPS - 1)) * FAR;
      while (r < rings.length - 2 && rings[r + 1].near < n) r++;
      const u = clamp((n - rings[r].near) / Math.max(rings[r + 1].near - rings[r].near, 1e-3), 0, 4);
      const D = u <= 1 ? hang[r] + (hang[r + 1] - hang[r]) * u : hang[r + 1] * Math.exp((1 - u) * 0.12);
      deep[i] = Math.max(D, DEEP.least * 0.8);
      off[i] = room.on ? beside(e, e.z + axis.z * deep[i]) : 0;
      low[i] = Math.max(under[r], under[r + 1]);
    }
  }

  /** Writes into `way` where a place of the wheel is, from the eye; how much half a picture's height is there. What
   * would lie in the ground or in a wall is nearer to the eye instead: in the picture that is the same place. */
  function place(a, phi, n) {
    const i = clamp(n / FAR) * (STEPS - 1);
    const j = Math.min(Math.floor(i), STEPS - 2);
    let D = deep[j] + (deep[j + 1] - deep[j]) * (i - j);
    const u = Math.cos(phi) * a * st.tan;
    const v = Math.sin(phi) * a * st.tan;
    const m = n * st.tan;
    way.set(
      axis.x + mouth.x * m + X.x * u + Y.x * v,
      axis.y + mouth.y * m + X.y * u + Y.y * v,
      axis.z + mouth.z * m + X.z * u + Y.z * v,
    );
    if (room.on) D = Math.min(D, wallAt(way.x, way.y, off[j]));
    else if (way.y < -0.02) D = Math.min(D, low[j] / way.y);
    way.multiplyScalar(D);
    return D * st.tan;
  }

  /** A drop as the program wants it (../tsl/drops.js). */
  function put(i, o) {
    const t = made.table;
    const k = unit[i];
    const c = worn[out.tone[i]];
    const mate = worn[bears[mates[wears[out.tone[i]]]]];
    const [back, side] = [out.back[i], out.side[i]];
    const [cos, sin] = [Math.cos(out.phi[i]), Math.sin(out.phi[i])];
    const a = (-back * cos - side * sin) * k;
    const b = (-back * sin + side * cos) * k;
    const long = Math.hypot(back, side);
    t[o] = spot[i * 3]; t[o + 1] = spot[i * 3 + 1]; t[o + 2] = spot[i * 3 + 2];
    t[o + 3] = out.size[i] * k;
    t[o + 4] = a * X.x + b * Y.x; t[o + 5] = a * X.y + b * Y.y; t[o + 6] = a * X.z + b * Y.z;
    t[o + 7] = out.lit[i];
    t[o + 8] = c[0]; t[o + 9] = c[1]; t[o + 10] = c[2];
    t[o + 11] = out.hot[i] * how.motion;
    t[o + 12] = mate[0]; t[o + 13] = mate[1]; t[o + 14] = mate[2];
    t[o + 15] = out.seen[i];
    t[o + 16] = out.own[i];
    t[o + 17] = out.wax[i];
    // (a tail that lies along its ring bends with it)
    t[o + 18] = long > 0 ? (BEND * side * out.size[i]) / (2 * long * Math.max(out.a[i], 0.1)) : 0;
  }

  function stand(camera) {
    for (let i = 0; i < MOST; i++) {
      if (!(out.size[i] > 0 && out.seen[i] > 0.01)) { away[i] = -1; continue; }
      unit[i] = place(out.a[i], out.phi[i], Math.min(out.near[i], FAR));
      away[i] = way.length();
      way.add(camera.position).toArray(spot, i * 3);
    }
    // the farthest first; the order hardly changes from one picture to the next
    for (let i = 1; i < MOST; i++) {
      const own = order[i];
      let j = i - 1;
      while (j >= 0 && away[order[j]] < away[own]) { order[j + 1] = order[j]; j--; }
      order[j + 1] = own;
    }
    st.n = 0;
    while (st.n < MOST && away[order[st.n]] >= 0) { put(order[st.n], st.n * FLOATS); st.n++; }
    made.show(st.n);
  }

  /** The light on the place is this wheel's alone: from where the eye looks, as ../proto/arc-ground.js wants it. */
  function switchOn(un, camera) {
    const high = 2 * st.tall;
    camera.matrixWorld.extractBasis(right, up, way);
    un.arcEye.value.setFromMatrixPosition(camera.matrixWorld);
    un.arcX.value.copy(right).multiplyScalar(high * camera.aspect);
    un.arcY.value.copy(up).multiplyScalar(-high);
    un.arcZ.value.copy(way).negate().addScaledVector(un.arcX.value, -0.5).addScaledVector(un.arcY.value, -0.5);
    un.arcPx.value = st.tall * 0.0022;
    un.arcThin.value = THICK.value * 1.6;
    un.arcDots.value.y = 0;
    un.arcWaveK.value.set(0, 0, 0);
    un.arcFeet.value.set(1, 0);
    noLamps(un);
    un.arcOn.value = MINE;
  }

  /** Its light on the place: the last strikes of the kick, the snare and the bass where they burn, and its own glow
   * in the middle. What the song puts on top (./arc.js) has set its lamps before: those it leaves dark, or hardly
   * needs, are free. */
  function shine(camera) {
    const un = ctx.air?.uniforms;
    if (!un?.arcOn) return;
    st.lamps = un.arcOn.value === 0 || un.arcOn.value === MINE;
    if (st.lamps && !wheel.lamps.some((l) => l.k > 0.01)) { un.arcOn.value = 0; return; }
    if (st.lamps) switchOn(un, camera);
    let slot = 0;
    wheel.lamps.forEach((l, i) => {
      while (slot < LAMPS && un.arcLampR.value.getComponent(slot) < LAMP.free) slot++;
      if (!(l.k > 0.01) || slot >= LAMPS) return;
      const c = worn[l.tone];
      const k = l.k * wheel.up * how.motion * LAMP.bright[i];
      const reach = LAMP.reach + (i === 3 ? LAMP.glow : 0);
      place(l.a, l.phi, Math.max(l.near, 0));
      setLamp(un, slot++, way.add(camera.position), reach, c[0] * k, c[1] * k, c[2] * k);
    });
  }

  /** The air it hangs in, and how large a pixel is. */
  function air() {
    const where = ctx.world?.place ?? ctx.world?.kind;
    const close = Boolean(ctx.terrain?.tube);
    ctx.gpu.renderer.getDrawingBufferSize(size);
    PX.value = (2 * st.tall) / Math.max(size.y, 1);
    THICK.value = close || where === 'underwater' ? 0.012 : 0.0045;
    OPEN.value = close || where === 'space' ? 0 : 1;
  }

  return {
    name: 'drops', group: 'air', object,
    build() {
      if (!made && plays('drops')) { made = createDrops(ctx, MOST, { PX, THICK, OPEN }); object.add(made.mesh); }
      st.dyed = false;
      rest();
    },
    update(frame) {
      const { score, hero, camera, pattern } = ctx;
      if (!made || !score || !pattern) return;
      const at = hero?.at;
      const middle = REACHES[ctx.centreKind?.() ?? 'sphere'] ?? 0;
      // (a piece whose middle has left the picture tells no size: one that is there stays)
      const reach = at && (at.size > 0.02 || wheel.up > 0) ? middle : 0;
      how.motion = frame.u?.light ?? 1;
      ctx.wheelFits = middle > 0;
      how.on = ctx.calls?.wheel === true && reach > 0;
      if (!(how.motion > 0)) wheel.leave(); // (at Still it is gone, not waiting)
      if (!(how.motion > 0) || (!how.on && wheel.up <= 0)) { rest(); return; }
      how.dt = clamp(frame.dt ?? 0, 0, 0.1);
      how.loud = frame.u?.loud ?? 0;
      st.tall = Math.tan((camera.fov * Math.PI) / 360);
      st.tan = st.tall * fitOf(camera.aspect);
      if (reach > 0) follow(at, reach, camera);
      how.least = st.least;
      wheel.step(score, pattern, how);
      if (wheel.up <= 0) { rest(); return; }
      ctx.wheel = smooth(wheel.up);
      dye(frame.palette, pattern.said.fours);
      air();
      aim(camera, score.pos);
      depths(camera);
      stand(camera);
      shine(camera);
    },
    hide: rest,
    probe: () => ({
      up: wheel.up, open: wheel.open, n: st.n, least: st.least, far: st.far, lamps: st.lamps, hang: [...hang],
    }),
    dispose() {
      rest();
      made?.dispose();
      made = null;
    },
  };
};
