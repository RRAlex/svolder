/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Two forms of a drawn kind (./forms.js) in one visit, each with bodies, an air and a light of its own. The second comes from far off toward the
// flight and passes it as the change is whole: behind the front stands the first, beyond it the second.
//
//   createMeeting(kit, names, builds)   `names` the visit's two forms, `builds[name].dens` how thick the air of each is
//     `words`           the forms there are: the two, or the one that is both
//     `front`           where the second form has got to, the world's z (a uniform)
//     `side(name)`      what the form `name` is drawn with:
//        `kit`          the kit with a `sky`, `amb`, `env` and `shafts` of the form's own (assign them before its bodies are made), and a `heaven(rd)`: what is
//                       to be seen behind everything, where that is more than the far air. The far air is of both forms while the one goes over to
//                       the other, so what stands between them has one colour
//        `within(z)`    the row `z` of a grid, stopped at the form's end; `stands(z)` 1 where the form is, 0 beyond its end
//        `put(p, z)`    the place `p` of a thing that stands at `z`, or one far under everything when the form is not there
//        `here(z)`      the same on the CPU; `end()` the z where the form ends
//     `add(name, objects)`   these are drawn while the form is there alone. What has not been drawn yet is drawn once shortly before the
//                       first moment of a change, one thing at a time and out of sight, so nothing is made at the change
//     `mouth(name, mouth)`   a closed place ends in a frame while the other form comes or goes: `{ loop, grow, face }`, `loop` the outline of the place
//                       across the way (`[[x, y], ...]`, against the clock), `grow(z)` how much wider it is there (1 when it says nothing), `face(m)` what the
//                       frame is made of, as `light` of the kit has it (`m`: `{ p, n, V, near, dist, q }`, `q` along the frame, out of it and through it)
//     `dome()`          the body behind everything
//     `share(name)`     how much of the visit is the form `name`, 0 to 1
//     `step(s)`         moves the front (`s`: ./kind-world.js)
//     `lamps(s, lists)`, `beams(s, lists)`   the lamps 1 to 6 and the three beams of the kit, out of what the forms ask for (`{ name: [[x, y, z, reach,
//                       colour, gain, size], ...] }` and `{ name: [[x, z, width, gain, from], ...] }`, `from` the z of what the beam falls through, the nearest first; x and y are the
//                       room's): a form's own burn where it stands
//     `cutBy(of)`       the kit's `mask` (./kind-kit.js): each beam is cut by the pattern of the form it is of, `of[name].mask`
//     `lights(s, of, now)`   the lamps, the beams and their light of this moment, from what each form that has a share says: `of[name].lamps(s, now)`,
//                       `beams` and `beam`
//     `beamOf`          whose each beam is now
//     `beamLight(colours)`      the beams' colour, `{ name: colour }`: a form without one leaves the kit's; while both are there it goes over
//     `objects`         all of them
//
//   shapeOf(kit, name, make)   the shape `name`, `make(kit)` once a page: what a form's bodies are cut from is the same in every visit. A long
//                       `make` is a generator that rests between its parts
//   shapeSteps(T, shapes)      makes `shapes` (`{ name: make }`) ahead, one a step

import { BEAMS, LAMPS, shapesOf } from './kind-kit.js';
import { clamp, sst as sstJs } from '../num.js';
import { ALL, geometryOf } from '../shapes.js';

const NOWHERE = 1e6;
/** How far off the second form is when it begins to come, units. */
export const COMES = 300;
const DOME = 385;
/** A lamp goes out over so many units before the form's end. */
const DIM = 14;
/** The frame of a mouth, cut across: out from the place's edge, and through. */
const FRAME = Object.freeze([
  [0.7, -2.4], [-0.35, -2.2], [-0.8, -1.75], [-0.85, -1.25], [-0.55, -0.85], [-0.6, -0.5], [-1.05, -0.3], [-1.05, 0.3], [-0.6, 0.5], [-0.55, 0.85], [-0.85, 1.25], [-0.8, 1.75], [-0.35, 2.2], [0.7, 2.4],
  [1.1, 2.15], [1.5, 2.4], [3.4, 2.4], [3.9, 1.9], [3.9, -1.9], [3.4, -2.4], [1.5, -2.4], [1.1, -2.15],
]);
/** The beams in a closed second form are seen once the flight is this near its mouth: units, none and all. */
const INSIDE = Object.freeze([80, 26]);
/** When the things of the second form are first drawn, one at a time: seconds after the visit began, and from one to the next. A visit stands for eight bars
 * before it may go over (./forms.js), 9.6 s at 200 beats a minute. */
const FIRST = Object.freeze({ after: 5, every: 0.2 });

const made = new Map();
export function shapeOf(kit, name, make) {
  if (!made.has(name)) {
    const steps = cutting(kit, make);
    for (let at = steps.next(); !at.done; at = steps.next()) if (at.value) made.set(name, at.value);
  }
  const { attributes, index } = made.get(name);
  const g = new kit.T.BufferGeometry();
  for (const key of Object.keys(attributes)) g.setAttribute(key, new kit.T.BufferAttribute(attributes[key].array, attributes[key].itemSize));
  if (index) g.setIndex(new kit.T.BufferAttribute(index.array, 1));
  return kit.bound(g);
}
export function* shapeSteps(T, shapes) {
  const kit = { T, ...shapesOf(T) };
  for (const [name, make] of Object.entries(shapes)) {
    if (made.has(name)) continue;
    for (const cut of cutting(kit, make)) {
      if (cut) made.set(name, cut);
      else yield;
    }
    yield;
  }
}
/** `make(kit)` in its steps (a maker that is long rests between its parts), the shape last. */
function* cutting(kit, make) {
  const out = make(kit);
  yield typeof out.next === 'function' ? yield* out : out;
}

export function createMeeting(kit, names, builds) {
  const { S, T, U } = kit;
  const [first, second] = names;
  const both = first !== second;
  const words = both ? [first, second] : [first];
  const front = S.uniform(-NOWHERE);
  const goes = S.uniform(0);
  const spans = { [first]: S.uniform(new T.Vector2(-NOWHERE, NOWHERE)) };
  if (both) spans[second] = S.uniform(new T.Vector2(-NOWHERE, -NOWHERE));
  const cut = S.uniformArray(Array(BEAMS).fill(0), 'float');
  const drawn = [];
  const mouths = {};
  const sides = {};
  let form = 0;
  let stood = 0;
  const [kits, own] = [new T.Color(), new T.Color()];
  const share = (name) => (first === name ? 1 - form : 0) + (both && second === name ? form : 0);

  /** Runs `make` while the kit is the form's: its own light, and the far air of both. */
  const as = (mine, make) => {
    const was = { sky: kit.sky, amb: kit.amb, env: kit.env, shafts: kit.shafts };
    Object.assign(kit, { sky: far, amb: mine.amb, env: mine.env, shafts: mine.shafts });
    try { return make(); } finally { Object.assign(kit, was); }
  };
  const either = (of) => (rd) => {
    if (!both) return of(sides[first].kit)(rd);
    const out = S.vec3(0).toVar();
    S.If(goes.lessThan(0.999), () => { out.assign(of(sides[first].kit)(rd).mul(goes.oneMinus())); });
    S.If(goes.greaterThan(0.001), () => { out.addAssign(of(sides[second].kit)(rd).mul(goes)); });
    return out;
  };
  const far = either((mine) => mine.sky);
  const heaven = either((mine) => mine.heaven ?? mine.sky);

  const side = (name) => {
    if (sides[name]) return sides[name];
    const span = spans[name];
    const mine = Object.create(kit);
    const wrap = (paint) => paint && ((...at) => as(mine, () => paint(...at)));
    Object.assign(mine, {
      sky: kit.sky, amb: kit.amb, env: kit.env, shafts: null, heaven: null,
      body: (tag, geometry, more) => kit.body(tag, geometry, { ...more, colour: wrap(more.colour) }),
      cards: (tag, count, centre, size, colour, more = {}) => kit.cards(tag, count, centre, size, wrap(colour), { ...more, alpha: wrap(more.alpha) ?? null }),
    });
    const stands = (z) => (both ? S.step(span.x, z).mul(S.step(z, span.y)) : S.float(1));
    sides[name] = {
      kit: mine, span, stands,
      within: (z) => (both ? S.clamp(z, span.x, span.y) : z),
      put: (p, z) => (both ? S.mix(S.vec3(0, -600, z), p, stands(z)) : p),
      here: (z) => !both || (z >= span.value.x && z <= span.value.y),
      end: () => front.value,
    };
    return sides[name];
  };

  const self = {
    both, front, first, second, words, side, share, objects: [], beamOf: Array(BEAMS).fill(first),
    add(name, objects) {
      for (const mesh of objects) drawn.push({ name, mesh, seen: false });
      self.objects.push(...objects);
    },
    mouth(name, { loop, grow = null, face }) {
      if (!both) return;
      const wide = S.uniform(1);
      const rim = S.attribute('rim', 'vec4');
      const { positionGeometry: g, normalGeometry: gn } = S;
      const off = name === second ? -0.9 : 0.9; // (where two closed places meet each keeps its own)
      const z = front.add(off).add(g.y);
      const room = S.vec3(rim.x.mul(wide).add(rim.z.mul(g.x)), rim.y.add(rim.w.mul(g.x)), z);
      const at = S.varying(kit.toWorld(room), 'mouthAt');
      const n0 = S.varying(kit.bend(gn, z), 'mouthN');
      const q = S.varying(S.vec3(g.z, g.x, g.y), 'mouthQ');
      const mine = sides[name].kit;
      const mesh = mine.body(`mouth-${name === second ? 'second' : 'first'}`, framed(kit, loop), {
        place: kit.toWorld(room), order: 1,
        colour: () => {
          const V0 = at.sub(S.cameraPosition).toVar();
          const dist = S.length(V0).toVar();
          const V = V0.div(dist).toVar();
          const n1 = S.normalize(n0).toVar();
          const n = n1.mul(S.select(S.dot(n1, V).greaterThan(0), S.float(-1), S.float(1))).toVar();
          return kit.seal(kit.air(kit.light(face({ p: at, n, V, dist, near: kit.sst(60, 12, dist).toVar(), q })), at), null, at);
        },
      });
      mouths[name] = { mesh, wide, grow };
      drawn.push({ name, mesh, seen: false, mouth: true });
      self.objects.push(mesh);
    },
    /** What both forms draw. */
    shared(objects) { self.objects.push(...objects); },
    dome() {
      const { positionGeometry: g, cameraPosition } = S;
      const at = S.varying(g.add(U.cam), 'domeAt');
      return kit.body('dome', kit.bound(new T.SphereGeometry(DOME, 32, 20)), {
        place: g.add(U.cam), side: T.BackSide, order: 9,
        colour: () => as(sides[first].kit, () => {
          const rd = S.normalize(at.sub(cameraPosition)).toVar();
          // (`air` thins what it is given: what shall be seen of it is made as much stronger before)
          const base = far(rd).toVar();
          const own = heaven(rd).sub(base).mul(S.exp(U.dens.mul(DOME)));
          return kit.seal(kit.air(base.add(own), cameraPosition.add(rd.mul(DOME))));
        }),
      });
    },
    step(s) {
      form = both ? s.form : 0;
      const at = form <= 0 ? -NOWHERE : form >= 1 ? NOWHERE : s.ref + 6 - COMES * (1 - form);
      front.value = at;
      if (both) {
        spans[first].value.set(at, NOWHERE);
        spans[second].value.set(-NOWHERE, at);
      }
      goes.value = sstJs(0, 0.85, form);
      const [a, b] = [builds[first].dens ?? kit.kind.dens, builds[second].dens ?? kit.kind.dens];
      U.dens.value = a + (b - a) * goes.value;
      // (a twin is compiled whole: what is not to be seen yet is made with it)
      const whole = kit.ctx.live === true;
      for (const { wide, grow } of Object.values(mouths)) wide.value = grow?.(Math.abs(at) < NOWHERE ? at : s.z) ?? 1;
      const was = stood;
      stood += s.dt;
      let next = stood > FIRST.after && Math.floor(stood / FIRST.every) !== Math.floor(was / FIRST.every);
      for (const thing of drawn) {
        let on = whole || (share(thing.name) > 0 && !(thing.mouth && form <= 0));
        if (!on && !thing.seen && next) { on = true; next = false; }
        // (only compiled, the twin has drawn nothing)
        if (on && !whole) thing.seen = true;
        thing.mesh.visible = on;
      }
    },
    cutBy(of) {
      const masks = names.map((name) => of[name].mask ?? (() => S.float(1)));
      kit.mask = both ? (q, i) => {
        const out = S.float(0).toVar();
        const which = cut.element(i).toVar();
        S.If(which.lessThan(0.5), () => { out.assign(masks[0](q, i)); }).Else(() => { out.assign(masks[1](q, i)); });
        return out;
      } : masks[0];
    },
    lights(s, of, now) {
      const lists = (what) => Object.fromEntries(names.map((name) => [name, share(name) > 0 ? of[name][what]?.(s, now) ?? null : null]));
      self.beams(s, lists('beams'));
      self.beamLight(lists('beam'));
      for (let k = 0; k < BEAMS; k++) cut.array[k] = both && self.beamOf[k] === second ? 1 : 0;
      self.lamps(s, lists('lamps'));
    },
    lamps(s, lists) {
      for (let k = 0; k < LAMPS - 1; k++) {
        let used = false;
        for (const name of both ? [first, second] : [first]) {
          const lamp = lists[name]?.[k];
          if (!lamp || used || !(share(name) > 0) || !sides[name].here(lamp[2])) continue;
          const [x, y, z, reach, colour, gain, size] = lamp;
          const edge = both ? clamp(Math.abs(z - front.value) / DIM) : 1;
          kit.lamp(1 + k, s.path(z) + s.axisX + x, s.axisY + y, z, reach, colour, gain * edge, size);
          used = true;
        }
        if (!used) kit.lamp(1 + k, s.x, s.y, s.z - 20, 1e-3, kit.tone(0), 0, 1);
      }
    },
    beamLight(colours) {
      const to = kit.U.beamC.value;
      kits.copy(to);
      to.copy(colours[first] ?? kits);
      if (both) to.lerp(own.copy(colours[second] ?? kits), form);
    },
    beams(s, lists) {
      for (let k = 0; k < BEAMS; k++) {
        let used = false;
        for (const name of both ? [first, second] : [first]) {
          const beam = lists[name]?.[k];
          if (!beam || used || !(share(name) > 0)) continue;
          const [x, z, width, gain, from = z] = beam;
          if (!sides[name].here(from)) continue;
          kit.beam(k, s.path(from) + s.axisX + x, z, width, gain * (both ? clamp(Math.abs(from - front.value) / (2 * DIM)) * (name === second && mouths[name] ? sstJs(...INSIDE, s.z - front.value) : 1) : 1));
          self.beamOf[k] = name;
          used = true;
        }
        if (!used) kit.beam(k, s.x, s.z - 40, 1, 0);
      }
    },
  };
  side(first);
  if (both) side(second);
  return self;
}

/** `FRAME` led round `loop`: a corner is mitred and stays sharp, a curve is smooth. The position is `(out, through, along)`, `rim` the place on the loop and
 * the way out from it there. */
function framed(kit, loop) {
  const { T } = kit;
  const n = loop.length; const m = FRAME.length;
  const out = loop.map(([x, y], i) => { const [a, b] = loop[(i + 1) % n]; const l = Math.hypot(a - x, b - y) || 1; return [(b - y) / l, (x - a) / l, l]; });
  const across = FRAME.map((_, k) => { const [a, b] = [FRAME[(k + m - 1) % m], FRAME[(k + 1) % m]]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(a[1] - b[1]) / l, (b[0] - a[0]) / l]; });
  const position = []; const normal = []; const rim = []; const index = [];
  let along = 0;
  for (let i = 0; i < n; i++) {
    const [now, before, after] = [out[i], out[(i + n - 1) % n], out[(i + 1) % n]];
    const base = position.length / 3;
    [[loop[i], before, now, 0], [loop[(i + 1) % n], now, after, now[2]]].forEach(([p, a, b, l]) => {
      const c = a[0] * b[0] + a[1] * b[1];
      const mitre = [(a[0] + b[0]) / (1 + c), (a[1] + b[1]) / (1 + c)];
      const face = c > 0.8 ? mitre : now;
      for (let k = 0; k <= m; k++) {
        const [d, z] = FRAME[k % m]; const [nd, nz] = across[k % m];
        position.push(d, z, along + l + (mitre[1] * now[0] - mitre[0] * now[1]) * d);
        normal.push(face[0] * nd, face[1] * nd, nz);
        rim.push(...p, ...mitre);
      }
    });
    for (let k = 0; k < m; k++) { const a = base + k; const b = a + m + 1; index.push(a, a + 1, b, a + 1, b + 1, b); }
    along += now[2];
  }
  return geometryOf(T, { position, normal, rim: [rim, 4] }, index, ALL);
}
