/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for which objects a world may show (layers/objects-plan.js `KIND_WORLDS`, `kindFitsWorld`): the
// kinds that stand on the ground are never picked in space, in the sky world's cloud sea or under water, by the
// plan's own pick (`candidatesOf`) or by the conductor's object swap; fireworks go off in the sky but not under
// water; the pick stays deterministic. Run: node voidgarden-world-kinds.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  KIND_WORLDS, NAMES, READY, candidatesOf, kindFitsWorld,
} from '../../../bins/svolderd/web/themes/voidgarden/layers/objects-plan.js';
import { createObjectPlan } from '../../../bins/svolderd/web/themes/voidgarden/layers/objects-plan.js';
import { vOf, swap } from './fixtures/vj-parts.mjs';
import { createFeed } from '../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';
import { cases, n } from './tally.mjs';

const { ok } = cases(process.argv[2]);

const GROUNDED = ['fire', 'smoke', 'embers', 'fountains', 'geysers', 'torches', 'bike', 'tower', 'car', 'tvs', 'dancers',
  'speakers', 'monolith', 'mirrorball', 'ledwall', 'lasers', 'searchlights'];
const LANDLESS = ['space', 'sky', 'underwater'];
const ALL = { energy: 0.8 };

ok('the_table_names_every_grounded_kind_and_only_real_kinds', () => {
  for (const k of GROUNDED) assert.ok(Object.hasOwn(KIND_WORLDS, k), `${k} has a world list`);
  for (const k of Object.keys(KIND_WORLDS)) assert.ok(NAMES.includes(k), `${k} is a kind`);
  for (const k of GROUNDED) for (const w of LANDLESS) assert.ok(!kindFitsWorld(k, w), `${k} not in ${w}`);
  assert.ok(kindFitsWorld('bike', 'grid') && kindFitsWorld('fire', 'ground') && kindFitsWorld('fire', null));
  assert.ok(kindFitsWorld('fireworks', 'sky') && kindFitsWorld('fireworks', 'space') && !kindFitsWorld('fireworks', 'underwater'));
  assert.ok(kindFitsWorld('moon', 'space') && kindFitsWorld('jellyfish', 'underwater'));
});

ok('the_plans_pick_never_offers_a_grounded_kind_in_a_landless_world', () => {
  const pool = [...NAMES];
  for (const world of LANDLESS) {
    for (const section of ['intro', 'build', 'drop', 'break']) {
      const { kinds, weights } = candidatesOf({ pool, section, worldKind: world, ready: NAMES });
      assert.ok(kinds.length > 3 && kinds.length === weights.length);
      for (const k of kinds) assert.ok(kindFitsWorld(k, world), `${k} offered in ${world}/${section}`);
      for (const g of GROUNDED) assert.ok(!kinds.includes(g), `${g} offered in ${world}`);
      assert.deepEqual(candidatesOf({ pool, section, worldKind: world, ready: NAMES }), { kinds, weights }, 'deterministic');
    }
  }
  const under = candidatesOf({ pool: ['fireworks', 'moon'], section: 'build', worldKind: 'underwater', ready: NAMES }).kinds;
  assert.ok(!under.includes('fireworks') && under.includes('moon'));
  // on the ground nothing is taken out
  const land = candidatesOf({ pool, section: 'drop', worldKind: 'ground', ready: NAMES }).kinds;
  for (const g of GROUNDED) assert.ok(land.includes(g) || !READY.includes(g), `${g} is offered on the ground`);
  assert.ok(land.includes('fire') && land.includes('bike'));
});

/** The object swaps a conductor makes over many drops in a world of `kind`. */
function objectSwaps(kind) {
  const items = [];
  for (let seed = 1; seed <= 80; seed++) {
    const feed = createFeed({ force: null });
    const d = {
      seed, beat: 0, bpm: 120, section: 'build', peak: 0, fade: 1, fadeDir: 0, world: 0, still: false, trackFade: false,
      worldKind: kind, groove: { ...ALL, kick: 0, snare: 0, hat: 0 }, worldSeed: (w) => seed + w * 1.3,
    };
    const run = (seconds) => {
      for (let i = 0; i < Math.round(seconds * 30); i++) {
        d.beat += (1 / 30) * 2;
        const events = [];
        // a step that switches the world emits the drop's swing for the NEW world: those swaps are not this world's
        let jumped = false;
        feed.vj.step(1 / 30, {
          director: d, values: { loud: 0.6, flux: 0.2 }, events, level: 1, afford: { drift: 1, vjfx: true }, wallMs: 0,
          jump: () => { jumped = true; },
        });
        if (!jumped) for (const e of events) if (e.type === 'vj-swap' && e.cat === 'object') items.push(e.item);
      }
    };
    run(10);
    for (let drop = 0; drop < 4; drop++) {
      d.section = 'drop';
      run(0.2);
      d.section = 'build';
      run(12);
    }
  }
  return items;
}

ok('the_conductors_object_swap_never_picks_a_grounded_kind_in_a_landless_world', () => {
  for (const world of LANDLESS) {
    const items = objectSwaps(world);
    assert.ok(items.length >= 20, `${world}: ${items.length} object swaps made`);
    for (const k of items) assert.ok(kindFitsWorld(k, world), `${k} swapped in on ${world}`);
  }
  // not vacuous: on the ground the same swaps reach grounded kinds
  const land = objectSwaps('ground');
  assert.ok(land.some((k) => GROUNDED.includes(k)), 'the ground swaps in grounded kinds');
});

ok('one eclipse in a sky: the eclipse kinds wait while the eclipse mood shows its own disc, the moon while a blood moon does', () => {
  const FLAT = { riverX: () => 0, half: () => 6, ground: () => 0 };
  const started = (item, flags) => {
    const plan = createObjectPlan();
    plan.reset(3);
    const cam = { x: 0, y: 7, z: 0 };
    plan.step({
      t: 1, dt: 1 / 30, cam, events: [swap('object', item)], director: { beat: 2 }, live: null, world: FLAT, q: 1, calm: false,
      worldKind: 'space', vj: vOf({ part: 'drop' }), ...flags,
    });
    return plan.moments().includes(item);
  };
  for (const item of ['eclipse', 'eclipsehole']) {
    assert.ok(started(item, { moonUp: false, eclUp: false }), `${item} starts under a plain sky`);
    assert.ok(!started(item, { eclUp: true }), `${item} waits under the eclipse mood`);
    assert.ok(started(item, { moonUp: true }), `${item} is not the moon's`);
  }
  assert.ok(started('moon', { moonUp: false }) && !started('moon', { moonUp: true }));
  const layer = readFileSync(new URL('../../../bins/svolderd/web/themes/voidgarden/layers/objects.js', import.meta.url), 'utf8');
  assert.match(layer, /moonOn\?\.value[^\n]*\|\| \(skyShown && \(ctx\.env\?\.blood\?\.value/, 'a blood moon counts as the sky\'s moon');
  assert.match(layer, /input\.eclUp = skyShown && \(ctx\.env\?\.ecl\?\.value/, 'the eclipse mood is told to the plan');
  // the sky's light update still runs while a world hides the sky (space): its eclipse and blood values count only
  // where the sky shows
  assert.match(layer, /const skyShown = !\(ctx\.world\?\.off \?\? \[\]\)\.includes\('sky'\)/, 'the world may hide the sky');
});

console.log(`voidgarden-world-kinds: ${n} ok`);
