/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the tunnel's end (./tunnel-end.js) and the bodies on its walls (./tunnel-bodies.js) hear: the feed as things with weight. Pure: a
// function of the feed it has been stepped with, no clock and no random.
//
//   createTunnelMusic()   `step(dt, { bins, events, push, loud, bass, level, live })`, `reset()`, and
//     heard      32 levels, the bass first, each thrown up quickly and drawn back slowly
//     turn       beats gone by; `ages` the seconds since the last four, the latest first
//     glow       1 on a beat and down before the next; `kick`, `snare`, `hat` the same for theirs
//     notch      the beats as a turning part has them: it goes on by one on each beat, a little past its place, and settles
//     wheel      an angle that runs with the bass and the loudness (radians)
//     flow       how far the lights that run along things have come (their own unit: 1 is a second at a middling loudness)
//     pluck      how hard the light tubes across the roof still swing: a kick or a snare strikes them, they swing out in about a second
// `level` (Motion) scales what the events throw; at 0 everything stays as it stands. A mute or a pause (`live` false) takes the events away
// and what swings comes to rest.

import { HEARD, createShelfMusic } from './tunnel-books.js';

export { HEARD };
/** How fast things fall (a second) and the spring of a part that turns by notches. */
export const FALL = Object.freeze({ glow: 3.4, kick: 5.5, snare: 5, hat: 11, pluck: 1.7 });
const HITS = Object.freeze(['glow', 'kick', 'snare', 'hat', 'pluck']);
export const NOTCH = Object.freeze({ pull: 210, brake: 17 });

export function createTunnelMusic() {
  const bands = createShelfMusic();
  const feed = { bins: null, events: null, push: 'beat', level: 1, live: true, camZ: 0 };
  const self = {
    heard: bands.heard, ages: new Float32Array(4).fill(99),
    turn: 0, glow: 0, kick: 0, snare: 0, hat: 0, notch: 0, wheel: 0, flow: 0, pluck: 0, speed: 0,
  };
  self.reset = () => {
    bands.reset();
    self.ages.fill(99);
    Object.assign(self, { turn: 0, glow: 0, kick: 0, snare: 0, hat: 0, notch: 0, wheel: 0, flow: 0, pluck: 0, speed: 0 });
  };
  self.step = (dt, { bins = null, events = null, push = 'beat', loud = 0, bass = 0, level = 1, live = true }) => {
    if (level <= 0) return self;
    feed.bins = bins;
    feed.level = level;
    feed.live = live;
    bands.step(dt, feed);
    for (let i = 0; i < 4; i++) self.ages[i] = Math.min(99, self.ages[i] + dt);
    for (let i = 0; i < HITS.length; i++) self[HITS[i]] *= Math.exp(-dt * FALL[HITS[i]]);
    if (live && events) {
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        const hit = Math.min(1, 0.45 + 0.55 * (e.amp ?? 1)) * level;
        if (e.type === push) {
          self.turn += 1;
          self.glow = level;
          self.ages.copyWithin(1, 0, 3);
          self.ages[0] = 0;
        }
        if (e.type === 'kick') { self.kick = hit; self.pluck = Math.max(self.pluck, hit * 0.75); }
        if (e.type === 'snare') { self.snare = hit; self.pluck = Math.max(self.pluck, hit); }
        if (e.type === 'hat') self.hat = hit;
      }
    }
    if (live) {
      self.wheel += dt * level * (0.35 + 1.5 * bass + 0.7 * loud);
      self.flow += dt * level * (0.4 + 1.2 * loud);
    }
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      self.speed += (NOTCH.pull * (self.turn - self.notch) - NOTCH.brake * self.speed) * h;
      self.notch += self.speed * h;
    }
    return self;
  };
  return self;
}
