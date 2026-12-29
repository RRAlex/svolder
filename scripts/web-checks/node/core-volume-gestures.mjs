/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the picture's count of volume gestures (core/volume-gestures.js), over the table it
// shares with svolderd's own count (fixtures/volume-cases.json; writer/tests/gesture_cases.rs reads the same
// file). A case is a volume that `stands` somewhere, a `cap` or none, and steps: gestures of this page
// (`own`) or of another hand (`other`), each list with the goal it leaves, or a climb that is on. A page
// draws its gestures before svolderd has taken any of them, some of them, or all: each way is played.
// `{ "stands": -1 }` is a level counted from where the volume is in the climb.
// Run: node core-volume-gestures.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  counted, mayRaise, pointerAt,
} from '../../../bins/svolderd/web/core/volume-gestures.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const { cases } = JSON.parse(readFileSync(new URL('./fixtures/volume-cases.json', import.meta.url), 'utf8'));
/** Where the volume is in a climb of the table. */
const CLIMBED = 101;

/** Play `one`: with `apart`, svolderd takes each gesture before the next is made; without, a step's
 * gestures are all drawn before it takes any. */
function play(one, apart) {
  const volume = { lo: 0, hi: 127, cap: one.cap ?? null, raw: one.stands, target: null };
  let goal = one.stands;
  let pointer = null;
  const level = (at) => (typeof at === 'object' ? volume.raw + at.stands : at);
  for (const step of one.steps) {
    if (step.climbs !== undefined) {
      Object.assign(volume, { raw: CLIMBED, target: step.climbs });
      goal = step.climbs;
      continue;
    }
    if (step.own) {
      const made = step.own.map((on) => ('raw' in on ? { ...on, raw: level(on.raw) } : on));
      for (const list of apart ? made.map((on) => [on]) : [made]) {
        const at = counted({ goal, pointer }, list, volume);
        goal = at.goal;
        // what a page knows of its pointer once svolderd has the gestures: where it is, and the goal
        const last = list.findLast((on) => on.do === 'hold' || on.do === 'pull');
        const top = last?.do === 'pull' ? volume.cap ?? volume.hi : volume.hi;
        if (last) pointer = pointerAt(Math.min(top, last.raw), goal);
      }
      assert.equal(goal, level(step.goal), `${one.says}: ${JSON.stringify(step)}`);
    }
    goal = level(step.goal);
    if (volume.target === null) volume.raw = goal;
  }
}

ok('the_table_with_every_gesture_drawn_before_svolderd_has_it', () => {
  assert.ok(cases.length > 30, `${cases.length} cases`);
  for (const one of cases) play(one, false);
});

ok('the_table_with_every_gesture_taken_before_the_next', () => {
  // a touch in a climb that svolderd has is a new way of its own: the climb the table began is over
  for (const one of cases.filter((on) => !on.steps.some((step) => 'climbs' in step))) play(one, true);
});

ok('nothing_made_leaves_the_goal', () => {
  const volume = { lo: 0, hi: 127, cap: null, raw: 60, target: null };
  assert.equal(counted({ goal: 64 }, [], volume).goal, 64);
});

ok('a_volume_on_its_way_down_is_no_climb', () => {
  const volume = { lo: 0, hi: 127, cap: null, raw: 60, target: 40 };
  assert.equal(counted({ goal: 40 }, [{ do: 'press', by: -1 }], volume).goal, 39);
  assert.equal(counted({ goal: 40 }, [{ do: 'stop' }], volume).goal, 40, 'a stop lets it go on down');
});

ok('what_may_raise_is_told', () => {
  assert.deepEqual([
    { do: 'press', by: 1 }, { do: 'level', raw: 50, shown: 40 }, { do: 'level', raw: 40, shown: 40 },
    { do: 'pull', raw: 10 },
  ].map(mayRaise), [true, true, true, true]);
  assert.deepEqual([
    { do: 'press', by: -1 }, { do: 'level', raw: 39, shown: 40 }, { do: 'hold', raw: 50 }, { do: 'stop' },
    { do: 'most', raw: 50 },
  ].map(mayRaise), [false, false, false, false, false]);
});

console.log(`${n} core-volume-gestures checks passed`);
