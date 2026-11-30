/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hero's life: a sphere that is seeded, grows, splits into orbiting children, fuses again,
// dissolves into motes and gathers back, and (through the form schedule) turns into other things
// completely. Which of that a song gets, in what order and when, comes from the song's seed AND
// the music: the director's moments (a peak, a flux morph, a section) are offered to the life,
// which takes each with the song's own appetite, and a restlessness that builds with the energy
// and the flux makes something happen anyway after a while. No bar clock anywhere: two songs with
// the same structure take different paths, one may never split, another dissolves on every drop.
// Pure: the seed's stream and the numbers handed to `step` and `moment`, no clock, no random.
//
//   createLife(seed)      `s` (the live numbers), `act` (what the last moment asked of the hero),
//                         `moment(kind, section, energy)`, `force(kind)`, `step(input)`,
//                         `settle()`, `to(stage)`
//   STAGES, KID_MAX, LIFE the stage names, the most children, the numbers
//
// `s`: `stage`, `age`, `body` (the body's size, 0.12 to 1), `kidMix` (how much of the children is
// out, 0 to 1), `n` (how many), `kids` (flat x, y, z, size of each, in the hero's own units),
// `mote` (0 to 1: the sphere is motes), `moting` (the stage wants the motes drawn), `path` (the
// stages entered, in order), the counts `forms`, `splits`, `fuses`, `dissolves`, `rebirths`.
// `act`: `form` (the moment asked for a new form), `burst`, `wire` (a wire form, 0 or 1, the split
// wants when the hero is a particle form, else -1), each cleared by the caller after it reads them.

import { hashStr, mulberry } from '../rng.js';

export const STAGES = Object.freeze([
  'seed', 'grow', 'whole', 'split', 'fuse', 'dissolve', 'motes', 'gather', 'shrink',
]);
export const KID_MAX = 5;

/** The life's numbers: the ranges a song's own value is drawn from (seconds, or the energy's own
 * time), the speeds (per second) and the size of the seed. */
export const LIFE = Object.freeze({
  seedBody: 0.12,
  wait: Object.freeze([0.8, 7]),
  growS: Object.freeze([3, 7.5]),
  wholeS: Object.freeze([8, 40]),
  splitS: Object.freeze([10, 45]),
  motesS: Object.freeze([4, 16]),
  restless: Object.freeze([25, 110]),
  bodyRate: 1.2,
  kidRate: 1.1,
  fuseRate: 1.5,
  moteRate: 1.1,
  gatherRate: 0.8,
  shrinkRate: 2.4,
  orbitRate: 0.4,
  splitBody: 0.5,
});

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);
const smooth = (x) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};
const lerp = (r, t) => r[0] + (r[1] - r[0]) * t;

/**
 * The life of one seed. The song's character is drawn once from the seed: how patient the seed
 * is, how much of each moment's kind it takes, its appetite for splitting, dissolving and
 * rebirth (each may be nothing), whether the drops always dissolve or split it, the children's
 * count and orbits. `step` moves the stage and the numbers; `moment` is a chance the music gives.
 */
export function createLife(seed) {
  const rng = mulberry(hashStr(`hero-life:${seed}`));
  const gate = (zero, lo, hi) => (rng() < zero ? 0 : lo + rng() * (hi - lo));
  const p = {
    wait: lerp(LIFE.wait, rng()),
    grow: lerp(LIFE.growS, rng()),
    take: { peak: gate(0.25, 0.04, 0.3), morph: gate(0.2, 0.2, 0.9), section: gate(0.15, 0.3, 1) },
    form: 0.4 + rng() * 1.2,
    split: gate(0.28, 0.4, 1.6),
    dissolve: gate(0.28, 0.4, 1.6),
    rebirth: gate(0.45, 0.2, 0.8),
    restless: 0.5 + rng() * 1.5,
    kidsOnly: rng() < 0.5,
    dropSplit: false,
    dropDissolve: false,
  };
  p.dropDissolve = p.dissolve > 0 && rng() < 0.25;
  p.dropSplit = p.split > 0 && !p.dropDissolve && rng() < 0.2;
  // a song of drops that dissolve (or split) it does little else, so each drop finds it whole
  if (p.dropDissolve) {
    p.split = 0;
    p.rebirth = 0;
  }
  if (p.dropSplit) p.rebirth = 0;
  const kp = new Float32Array(KID_MAX * 6);
  const kids = new Float32Array(KID_MAX * 4);
  const path = ['seed'];
  const s = {
    stage: 'seed', age: 0, since: 0, growT: 0, body: LIFE.seedBody, kidMix: 0, n: 0, kids,
    mote: 0, moting: false, orbit: 0, slow: 0, energy: 0.3, rest: 0,
    limit: lerp(LIFE.restless, rng()),
    wait: p.wait, wholeFor: lerp(LIFE.wholeS, rng()), hold: 0, kidScale: 0.4,
    last: '', pending: false, path, forms: 0, splits: 0, fuses: 0, dissolves: 0, rebirths: 0,
    drifts: 0,
  };
  const act = { form: 0, burst: 0, wire: -1 };

  function enter(stage) {
    s.stage = stage;
    s.age = 0;
    if (path.length < 512) path.push(stage);
    if (stage === 'whole') {
      s.since = 0;
      s.wholeFor = lerp(LIFE.wholeS, rng());
      s.rest = 0;
      s.limit = lerp(LIFE.restless, rng());
    }
    s.moting = stage === 'dissolve' || stage === 'motes';
    if (stage === 'whole' && s.pending) {
      s.pending = false;
      start('form');
    }
  }

  /** The children of a new split: how many, their orbits (plane, speed, direction, radius). */
  function seedKids() {
    s.n = 2 + Math.floor(rng() * (KID_MAX - 1));
    s.kidScale = 0.72 - 0.08 * s.n;
    for (let k = 0; k < s.n; k++) {
      kp[k * 6] = rng() * Math.PI * 2;
      kp[k * 6 + 1] = rng() < 0.5 ? -1 : 1;
      kp[k * 6 + 2] = 0.6 + rng() * 0.9;
      kp[k * 6 + 3] = (rng() - 0.5) * 1.8;
      kp[k * 6 + 4] = 1.55 + rng() * 0.9;
      kp[k * 6 + 5] = 0.8 + rng() * 0.4;
    }
    for (let k = s.n; k < KID_MAX; k++) kp.fill(0, k * 6, k * 6 + 6);
  }

  const pick = (list) => {
    let total = 0;
    for (const [, w] of list) total += w;
    let at = rng() * total;
    for (const [name, w] of list) {
      at -= w;
      if (at <= 0) return name;
    }
    return list[list.length - 1][0];
  };

  function start(action) {
    s.last = action;
    if (action === 'split') {
      seedKids();
      s.splits++;
      act.burst = 1;
      act.wire = rng() < 0.5 ? 0 : 1;
      s.hold = lerp(LIFE.splitS, rng());
      enter('split');
    } else if (action === 'dissolve') {
      s.dissolves++;
      act.burst = 1;
      s.hold = lerp(LIFE.motesS, rng());
      enter('dissolve');
    } else if (action === 'rebirth') {
      s.rebirths++;
      enter('shrink');
    } else if (action === 'form') {
      s.forms++;
      act.form = 1;
      s.since = 0;
      s.wholeFor = lerp(LIFE.wholeS, rng()) * 0.5;
    }
  }

  /**
   * A moment of the music: `kind` 'peak', 'morph' (a jump of the flux), 'section' (with its type)
   * or 'drift' (the restlessness, always taken); `energy` 0 to 1. It may start an action: what the
   * hero must do is in `act`.
   */
  function moment(kind, section = 'build', energy = 0.4, calm = false) {
    const forced = kind === 'drift';
    if (kind === 'drift') s.drifts++;
    if (s.stage === 'split') {
      if (s.age < 3) return;
      const w = [['fuse', (section === 'break' ? 3 : 1) * (kind === 'section' ? 1.5 : 1)],
        ['none', 1]];
      if (forced || rng() < p.take[kind]) {
        if (pick(w) === 'fuse') enter('fuse');
      }
      return;
    }
    if (s.stage === 'motes') {
      if (s.age < 2) return;
      if (forced || rng() < p.take[kind]) {
        if (pick([['gather', section === 'break' || section === 'build' ? 1.5 : 1], ['none', 0.8]])
          === 'gather') enter('gather');
      }
      return;
    }
    if (s.stage !== 'whole') return;
    const drop = kind === 'section' && section === 'drop';
    if (drop && p.dropDissolve && !calm) {
      start('dissolve');
      return;
    }
    if (drop && p.dropSplit && !calm) {
      start('split');
      return;
    }
    if (!forced && s.since < s.wholeFor) return;
    if (!forced && rng() >= p.take[kind]) return;
    const e = 0.5 + energy;
    const list = [
      ['form', p.form * (kind === 'morph' ? 1.4 : kind === 'section' ? 1 : 0.5)],
    ];
    if (!calm) {
      const sp = section === 'drop' ? 1.8 : section === 'break' ? 0.3 : 1;
      list.push(['split', p.split * e * sp]);
      list.push(['dissolve', p.dissolve * (section === 'drop' ? 1.6 : 0.6)]);
      if (kind !== 'peak') {
        list.push(['rebirth', p.rebirth * (section === 'break' ? 2.2 : 0.4)]);
      }
    }
    // the same act twice running is less likely: a song's path is a mix, not one move
    for (const e of list) if (e[0] === s.last) e[1] *= 0.3;
    start(pick(list));
  }

  /** A moment that is always taken (an explore effect of the page): a new form from the whole,
   * the open stage closed otherwise. */
  function force(kind) {
    if (kind !== 'morph') return;
    if (s.stage === 'whole' || s.stage === 'seed' || s.stage === 'grow') {
      start('form');
      return;
    }
    // the form is kept and paid when the sphere is whole again
    s.pending = true;
    if (s.stage === 'split') enter('fuse');
    else if (s.stage === 'motes') enter('gather');
  }

  function place() {
    const n = s.n;
    const m = s.kidMix;
    const sc = s.kidScale * Math.sqrt(m);
    for (let k = 0; k < KID_MAX; k++) {
      const o = k * 4;
      if (k >= n || m < 0.002) {
        kids[o] = 0;
        kids[o + 1] = 0;
        kids[o + 2] = 0;
        kids[o + 3] = 0;
        continue;
      }
      const q = k * 6;
      const a = kp[q] + s.orbit * kp[q + 1] * kp[q + 2];
      const r = m * kp[q + 4] * (1 + 0.12 * Math.sin(s.slow * 0.7 + kp[q] * 3));
      const tilt = kp[q + 3];
      kids[o] = r * Math.cos(a);
      kids[o + 1] = r * Math.sin(a) * Math.sin(tilt) + 0.16 * r * Math.sin(a * 2.1 + kp[q]);
      kids[o + 2] = r * Math.sin(a) * Math.cos(tilt);
      kids[o + 3] = sc * kp[q + 5];
    }
  }

  const out = {
    s, act, moment, force, path,
    /** One step of `sdt` seconds. `energy` and `flux` are 0 to 1, `calm` is a Motion level other
     * than Full (no new splits or dissolves, and what is open closes). */
    step({ sdt, energy = 0.3, flux = 0, calm = false }) {
      s.age += sdt;
      s.since += sdt;
      s.energy += (energy - s.energy) * ease(sdt, 0.6);
      s.orbit += sdt * LIFE.orbitRate * (0.7 + 0.8 * s.energy);
      s.slow += sdt;
      let bodyT = 1;
      let kidT = 0;
      let moteT = 0;
      switch (s.stage) {
        case 'seed':
          bodyT = LIFE.seedBody;
          if (s.age > s.wait || (s.energy > 0.2 && s.age > s.wait * 0.4)) {
            s.growT = 0;
            enter('grow');
          }
          break;
        case 'grow':
          s.growT += sdt / (p.grow / (0.7 + 0.6 * s.energy));
          s.body = LIFE.seedBody + (1 - LIFE.seedBody) * smooth(s.growT);
          bodyT = -1;
          if (s.growT >= 1) enter('whole');
          break;
        case 'whole':
          if (!calm) {
            s.rest += sdt * (0.25 + 1.2 * s.energy + 0.8 * clamp(flux)) * p.restless;
            if (s.rest > s.limit) {
              s.rest = 0;
              s.limit = lerp(LIFE.restless, rng());
              moment('drift', 'build', s.energy, calm);
            }
          }
          break;
        case 'split':
          kidT = 1;
          bodyT = p.kidsOnly ? LIFE.seedBody : LIFE.splitBody;
          if (s.age > s.hold || calm) enter('fuse');
          break;
        case 'fuse':
          if (s.kidMix < 0.03) {
            s.fuses++;
            act.burst = 1;
            s.kidMix = 0;
            enter('whole');
          }
          break;
        case 'dissolve':
          moteT = 1;
          if (s.mote > 0.97) enter('motes');
          break;
        case 'motes':
          moteT = 1;
          if (s.age > s.hold || calm || s.pending) enter('gather');
          break;
        case 'gather':
          if (s.mote < 0.03) {
            s.mote = 0;
            act.burst = 1;
            enter('whole');
          }
          break;
        default:
          bodyT = LIFE.seedBody;
          if (s.body < LIFE.seedBody + 0.05) {
            s.forms++;
            act.form = 1;
            s.wait = 0.4 + rng() * 1.5;
            s.growT = 0;
            enter('seed');
          }
      }
      if (bodyT >= 0) {
        const rate = s.stage === 'shrink' ? LIFE.shrinkRate : LIFE.bodyRate;
        s.body += (bodyT - s.body) * ease(sdt, rate);
      }
      const kr = s.stage === 'fuse' ? LIFE.fuseRate : LIFE.kidRate;
      s.kidMix += (kidT - s.kidMix) * ease(sdt, kr);
      const mr = s.stage === 'gather' ? LIFE.gatherRate : LIFE.moteRate;
      s.mote += (moteT - s.mote) * ease(sdt, mr);
      // the motes keep drawn while they gather (the wires come back in step with them)
      if (s.stage === 'gather') s.moting = s.mote > 0.3;
      place();
      return s;
    },
    /** Everything at rest in the whole sphere (a probe frame, a still). */
    settle() {
      s.stage = 'whole';
      s.age = 0;
      s.body = 1;
      s.kidMix = 0;
      s.n = 0;
      s.mote = 0;
      s.moting = false;
      s.growT = 1;
      s.since = s.wholeFor;
      place();
    },
    /** A stage at once, part-way through (a test, a debug readout, the stills). */
    to(stage) {
      out.settle();
      s.stage = stage;
      s.moting = stage === 'dissolve' || stage === 'motes';
      if (stage === 'seed') s.body = LIFE.seedBody;
      if (stage === 'grow') {
        s.growT = 0.5;
        s.body = 0.5;
      }
      s.hold = stage === 'motes' ? LIFE.motesS[1] : LIFE.splitS[1];
      if (stage === 'split' || stage === 'fuse') {
        seedKids();
        s.kidMix = stage === 'split' ? 1 : 0.5;
        s.body = stage === 'split' ? (p.kidsOnly ? LIFE.seedBody : LIFE.splitBody) : 0.8;
      }
      if (stage === 'dissolve') s.mote = 0.6;
      if (stage === 'motes') s.mote = 1;
      if (stage === 'gather') {
        s.mote = 0.4;
        s.moting = true;
      }
      if (stage === 'shrink') s.body = 0.3;
      place();
    },
    /** The song's character, for a test. */
    character: p,
  };
  return out;
}
