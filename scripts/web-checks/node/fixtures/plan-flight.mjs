/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A plan of single things (layers/marks-plan.js, layers/objects-plan.js) stepped alone, in plain node, over land that a formula tells.
//
//   LAND             a bending river on gently rolling ground
//   flyPlan(plan, { seconds, bpm, script, speed, often, hits, said, onFrame })
//                    steps `plan` from rest for `seconds` at 30 steps a second with the camera flying at `speed`: a beat every 60/bpm seconds (`often`
//                    times as many) with the events `hits`, the sections of `script` (`[time, name]`), and what `said(t)` tells the plan besides;
//                    `onFrame(out, t, cam)` after each step. Returns the camera at the end
//   linesOf(out, { lights: { pos: 4, size: 1 }, ... }, ...more)   what is on show, as one text: of each list its fields, so many numbers a thing,
//                    and `more` after them
export const LAND = {
  riverX: (z) => 8 * Math.sin(z / 60),
  half: () => 6,
  ground: (x, z) => (Math.abs(x - 8 * Math.sin(z / 60)) < 6 ? 0 : 3 + 0.4 * Math.sin(x / 9) + 0.3 * Math.sin(z / 13)),
};

export function flyPlan(plan, {
  seconds, bpm = 124, script = [], speed = 10, often = 1, hits = [], said = () => ({}), onFrame = null,
}) {
  const dt = 1 / 30;
  const cam = { x: 0, y: 7, z: 0 };
  let nextBeat = 0;
  let beats = 0;
  const todo = [...script];
  for (let t = dt; t <= seconds + 1e-9; t += dt) {
    cam.z -= speed * dt;
    const events = [];
    if (t >= nextBeat) {
      events.push({ type: 'beat', beat: ++beats, bpm }, ...hits.map((hit) => ({ ...hit })));
      nextBeat += 60 / bpm / often;
    }
    while (todo.length && todo[0][0] <= t) events.push({ type: 'section', section: todo.shift()[1] });
    plan.step({
      t, dt, cam, events, director: { beat: (t * bpm) / 60 }, world: LAND, ...said(t),
    });
    onFrame?.(plan.out, t, cam);
  }
  return cam;
}

export const linesOf = (out, lists, ...more) => JSON.stringify([
  ...Object.entries(lists).flatMap(([name, fields]) => Object.entries(fields).map(([field, size]) => Array.from(out[name][field].subarray(0, out[name].n * size)))),
  ...more,
]);
