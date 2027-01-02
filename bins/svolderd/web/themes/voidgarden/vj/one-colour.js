/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// When the picture keeps one colour: a value from 0 (every colour) to 1 (one), that the conductor
// (vj/conductor.js) steps into `V.one`. Pure: no DOM, no clock; `sdt` is the step's seconds.
//
//   createOneColour()   `value`, `step(sdt, { part, bpm, playing, calm }) -> value`, `reset()`; `part` is
//                       `V.part`, `playing` that something sounds and moves, `calm` the Calm level
//
// A quiet part (`break`, which an intro is too) aims at one colour for its first `ONE.bars` bars. A `build`
// keeps it where it finds it. Everything else, and silence, has every colour. The bars count over quiet parts
// with no more than builds between them: a groove, a drop or a new track gives the next one its own. The
// value moves by `ONE.pace` a second; in a drop by `ONE.drop`, at Calm by `ONE.calmDrop`.

import { clamp } from '../num.js';

export const ONE = Object.freeze({ bars: 16, pace: 0.7, drop: 9, calmDrop: 3 });

const LOUDER = Object.freeze(['groove', 'drop', 'newtrack']);

export function createOneColour() {
  let bars = 0;
  const self = {
    value: 0,
    step(sdt, { part, bpm, playing, calm }) {
      if (part === 'break' && playing) bars += (sdt * (bpm || 120)) / 240;
      else if (LOUDER.includes(part)) bars = 0;
      const quiet = part === 'break' && bars < ONE.bars;
      const held = part === 'build' && self.value > 0.5;
      const aim = playing && (quiet || held) ? 1 : 0;
      const most = sdt * (part !== 'drop' ? ONE.pace : calm ? ONE.calmDrop : ONE.drop);
      self.value += clamp(aim - self.value, -most, most);
      return self.value;
    },
    reset() {
      bars = 0;
      self.value = 0;
    },
  };
  return self;
}
