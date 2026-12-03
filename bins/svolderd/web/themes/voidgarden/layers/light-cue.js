/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The light rig's running cue, for the objects that follow it (the lasers fan on a `laser` cue).
//
//   lightCueOf(ctx)             the rig's own `cue` record `{ kind, amp }` (`ctx.lightRig?.()?.cue`); a fixed
//                               empty cue (`kind` null, `amp` 0) while there is no rig or it has none, so a
//                               rig rebuilt for a seed or a still starts with none

const IDLE = Object.freeze({ kind: null, amp: 0 });

/** The rig's running cue, or the empty one. */
export function lightCueOf(ctx) {
  return ctx.lightRig?.()?.cue ?? IDLE;
}
