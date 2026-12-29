/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What a hand does to the volume, and where that leaves it. svolderd counts (volume-hand.js sends it
// the gestures); this is the same count for the picture alone, from the goal svolderd told last: a
// mistake here draws a wrong step until svolderd's next word, and never moves the volume. Pure.
//
//   press { by }          so many steps, up or down
//   level { raw, shown }  a touch at a level while `shown` was drawn; one below that only lowers
//   hold  { raw }         a pointer took hold of the volume: it asks for nothing
//   pull  { raw }         where that pointer is now; one nobody knows to have taken hold only lowers
//   stop                  what is on its way up ends where the volume is
//   most  { raw }         the volume is to be no higher than this
//
// One table of cases (scripts/web-checks/node/fixtures/volume-cases.json) holds this count and svolderd's
// (writer/gestures.rs) to each other.

/** The highest step a hand can ask for: the cap, or the top of the range. */
const topOf = ({ hi, cap }) => Math.min(hi, cap ?? hi);

/** Whether a gesture may raise the volume, so that it must not be done twice. */
export const mayRaise = ({ do: what, by, raw, shown }) => what === 'pull'
  || (what === 'press' && by > 0) || (what === 'level' && raw >= shown);

/** A pointer at `at` that has the volume while no hand has it lower than that. */
export const pointerAt = (at, goal) => ({ at, holds: goal === null || at <= goal, left: goal });

/** The pointer moved to `raw` with the volume on its way to `goal`. */
function pulled({ at, holds, left }, raw, goal) {
  const lowered = left !== null && goal < left && goal < at;
  const has = (holds && !lowered) || raw <= goal;
  return { at: raw, holds: has, left: has ? raw : goal };
}

/**
 * Where `gestures`, oldest first, leave a volume that is on its way to `goal`, and the `pointer` that
 * has it (`pointerAt`, or nothing): `{ goal, pointer, turned }`. `volume` is the model's: the range, the
 * `cap`, the reading (`raw`) and the `target` of what is on its way. `turned` says that a touch or a pull
 * gave the volume another way to go than that target's.
 */
export function counted({ goal, pointer = null, turned = false }, gestures, volume) {
  const { lo, raw: reading, target } = volume;
  const top = topOf(volume);
  const rises = (target ?? reading) > reading;
  let to = goal;
  let at = pointer;
  let other = turned;
  const within = (raw) => Math.max(lo, Math.min(volume.hi, raw));
  for (const { do: what, by, raw, shown } of gestures) {
    if (what === 'press') {
      // a press down in the middle of a way up ends it where the volume is
      if (by < 0 && rises && !other && to > reading - 2 * by) to = reading;
      if (by > 0) to = Math.max(to, Math.min(top, to + by));
      else if (to > top) to = Math.max(lo, Math.min(top, to + by));
      else to = Math.max(lo, to + by);
    } else if (what === 'level') {
      const step = Math.min(top, within(raw));
      if (raw >= shown) other = true;
      to = raw < shown ? Math.min(to, step) : step;
    } else if (what === 'most') to = Math.min(to, within(raw));
    else if (what === 'stop') to = Math.min(to, reading ?? to);
    else if (what === 'hold') at = pointerAt(within(raw), to);
    else if (what === 'pull') {
      const step = Math.min(top, within(raw));
      at = pulled(at ?? { at: step, holds: false, left: null }, step, to);
      if (at.holds) {
        if (step > to) other = true;
        to = step;
      }
    }
  }
  return { goal: to, pointer: at, turned: other };
}

/** Whether the device is on its way up, with the step drawn above where it is. */
export const climbing = ({ raw, target }, step) => (raw ?? null) !== null
  && (target ?? raw) > raw && step > raw;

/** The words of a big number for the step drawn: that step's, or the level's while the device is on its
 * way to exactly there, or nothing else is known. */
export const wordsAt = (volume, step) => ((step ?? null) === null || step === volume.raw
  || step === volume.target ? volume.text : volume.texts?.[step - volume.lo] ?? volume.text);
