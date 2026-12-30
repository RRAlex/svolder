/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A score (themes/voidgarden/proto/score.js, what a centre piece reads of it) of straight fours at `bps` beats a second: a kick on every beat (or every
// `kickEvery` beats), a snare on the second and the fourth, hats between. `to(pos)` moves it to the beat `pos`; with `beat` 0 nothing is played.
export function foursOf({
  mood = null, bps = 2, part = 'groove', beat = 1, kickEvery = 1,
} = {}) {
  const hits = () => [{ at: 0, age: -9, amp: 0, n: 0 }, { at: 0, age: 99, amp: 0, n: 0 }];
  const s = {
    pos: 0, bps, part, build: 0, breath: 0, beat, mood, songs: 0, drop: { no: 0 }, kicks: hits(), snares: hits(), hats: hits(), strength: (h) => h.amp,
  };
  s.to = (pos) => {
    s.pos = pos;
    if (beat === 0) return s;
    const set = (list, every, first, amp) => {
      const i = Math.floor((pos - first) / every);
      for (const [j, k] of [[0, i + 1], [1, i]]) Object.assign(list[j], { age: (pos - first - k * every) / bps, amp, n: k + 1 });
    };
    set(s.kicks, kickEvery, 0, 0.9); set(s.snares, 2, 1, 0.8); set(s.hats, 0.5, 0.25, 0.4);
    return s;
  };
  return s.to(0);
}
