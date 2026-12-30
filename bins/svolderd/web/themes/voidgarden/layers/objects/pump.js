/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What groups of the objects do alike: in ./art.js and ./lightshow.js the clock and the push run at the Motion level; in all, each kind that is on is drawn.
//
//   KICK_RATE                      how fast a beat's push dies, a second: it is gone in about half of one
//   pumpStep(st, frame)            moves `st` on: `level`, `clock`, `kick` and `pump` (0 to 1), which is the beat EVENTS' kick (none in silence, pause or
//                                  mute) and the live bass
//   drawKinds(kinds, draws, st, out, frame)   draws every kind that is to be seen, its size set before
//   drawAged(kinds, draws, out, calm, frame)  the same for ./fire.js and ./flyers.js, whose kinds are drawn by their age

import { clamp } from '../../num.js';

export const KICK_RATE = 8;

export function pumpStep(st, frame) {
  const dt = Math.min(0.1, frame.dt ?? 0);
  st.level = clamp(frame.u?.light ?? 1);
  st.clock += dt * st.level;
  st.kick *= Math.exp(-dt * KICK_RATE);
  const ev = frame.events;
  if (ev) for (let i = 0; i < ev.length; i++) if (ev[i].type === 'beat') st.kick = 1;
  st.pump = st.level * clamp(0.6 * st.kick + 0.4 * clamp(frame.u?.bass ?? 0));
}

export function drawKinds(kinds, draws, st, out, frame) {
  for (let i = 0; i < kinds.length; i++) {
    const k = kinds[i];
    const m = out.moment(k);
    const v = out.vis(k);
    if (!m.on || v < 0.01) continue;
    out.size(k);
    draws[k](out.put, m, v, st, out.cnt, frame);
  }
}

export function drawAged(kinds, draws, out, calm, frame) {
  for (let i = 0; i < kinds.length; i++) {
    const k = kinds[i];
    const vis = out.vis(k);
    if (vis <= 0.001) continue;
    const m = out.moment(k);
    out.size(k);
    draws[k](m, out.t - m.born, vis, out, calm, frame);
    out.size(null);
  }
}
