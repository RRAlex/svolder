/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The layers a page has not drawn yet because the worlds it showed hide them. A page that opens in a cave or in space has made
// nothing of the land, the river or the plants: made on the first frame of the first visit to the ground, their shaders hold that
// frame for seconds. Here they are made ready beside the picture, one layer after the other and one shader at a time with a rest
// between two, so no frame waits for more than one, well before that visit; and until then the pick of the next scene keeps to the
// worlds that need little of what is not made.
//
//   UNSEEN                    the layers made ready, in order (the others make what they draw ahead by themselves, when a visit needs it)
//   REST_MS                   the rest between two shaders
//   createUnseen(ctx, list)   -> `{ saw(name), next(waits, update), leaveOut(kinds, here, offOf, userOff) }`: `saw` a layer updated in a drawn frame; `next` makes the
//                             first layer of UNSEEN ready that no frame has drawn and `waits(name)` says the world hides: the
//                             draws of its own that `unseenDraws()` lists and its first update (`update(layer)`), compiled and not
//                             drawn (`unseenDone()` ends that part), or, of a layer that computes, the passes of that update
//                             (`unseenPasses()`), compiled and not run; then each of its objects, the ones this seed has none of too,
//                             where it stands in the live scene (a shader may belong to one object in one scene). Every compile takes
//                             its turn in the renderer's one line (gpu.js `inLine`), as all that is compiled ahead does. A promise, or
//                             null when none is left (or nothing compiles ahead: a fake). `leaveOut` gives the kinds of world a change
//                             should not go to yet: all but the ones that need the least of what is not made (`here` the kind on show,
//                             `offOf(kind)` the layers a kind hides).

export const UNSEEN = Object.freeze(['land', 'river', 'flora', 'sky', 'beacons', 'marks', 'objects', 'cavemouth']);

export const REST_MS = 60;

/** What each layer's first frame costs, in shares of the land's: about how many shaders it holds. A layer not named costs nothing. */
const COST = Object.freeze({ land: 25, river: 3, flora: 17, sky: 2, beacons: 12, marks: 2, objects: 11, cavemouth: 1 });

/** The cost a change may always have. */
const FREE = 3;
const NONE = Object.freeze([]);

/** What of `object` is drawn, shown now or not, each with its own material: a group gives its children. */
function drawnOf(object, out = []) {
  for (const child of object.children) {
    if (child.material) out.push(child);
    else drawnOf(child, out);
  }
  return out;
}

/** Show a compile `object` alone of all that stands in `scene`: a function for `gpu.compile`, called with true as the compile reads the
 * scene and with false right after. */
function only(scene, object) {
  let was = [];
  return (on) => {
    if (!on) {
      for (const [o, visible, culled] of was) {
        o.visible = visible;
        o.frustumCulled = culled;
      }
      was = [];
      return;
    }
    scene.traverse((o) => {
      if (o === scene) return;
      was.push([o, o.visible, o.frustumCulled]);
      o.visible = false;
    });
    object.traverse((o) => {
      o.visible = true;
      o.frustumCulled = false;
    });
    for (let o = object.parent; o && o !== scene; o = o.parent) o.visible = true;
  };
}

export function createUnseen(ctx, list, rest = () => new Promise((resolve) => { setTimeout(resolve, REST_MS); })) {
  const layers = UNSEEN.map((name) => list.find((layer) => layer.name === name)).filter((layer) => layer?.object);
  const seen = new Set();
  const made = new Set();
  let left = NONE;
  let stale = true;
  let asked = 0;
  let from = null;
  const make = async (layer, wanted, update) => {
    const passes = layer.unseenPasses?.() ?? null;
    if (passes) {
      if (!wanted()) return;
      await ctx.gpu.compileCompute?.(passes);
      await rest();
    }
    // (an update that computes would run its passes)
    const draws = passes ? [] : [...(layer.unseenDraws?.() ?? []), () => update(layer)];
    try {
      for (const draw of draws) {
        if (!wanted()) return;
        await ctx.air.compile(draw, wanted);
        await rest();
      }
    } finally {
      layer.unseenDone?.();
    }
    for (const object of drawnOf(layer.object)) {
      if (!wanted()) return;
      await ctx.gpu.compile(ctx.scene, ctx.camera, only(ctx.scene, object));
      await rest();
    }
  };
  return {
    saw(name) {
      if (made.has(name)) return;
      seen.add(name);
      made.add(name);
      stale = true;
    },
    leaveOut(kinds, here, offOf, userOff) {
      if ((!stale && kinds.length === asked && here === from) || !ctx.gpu?.compile || !ctx.air?.compile) return left;
      stale = false;
      asked = kinds.length;
      from = here;
      const owed = layers.filter((l) => !made.has(l.name) && !userOff.has(l.name)).map((l) => l.name);
      const cost = (kind) => owed.reduce((sum, name) => sum + (offOf(kind).includes(name) ? 0 : COST[name]), 0);
      const least = Math.max(FREE, Math.min(...kinds.filter((kind) => kind !== here).map(cost)));
      left = owed.length ? kinds.filter((kind) => cost(kind) > least) : NONE;
      return left;
    },
    next(waits, update) {
      if (!ctx.gpu?.compile || !ctx.air?.compile) return null;
      const layer = layers.find((l) => !seen.has(l.name) && waits(l.name));
      if (!layer) return null;
      seen.add(layer.name);
      // (a page that has gone has no chain any more)
      const wanted = () => ctx.chain !== null && waits(layer.name);
      // a layer that cannot be made ahead is made when it is shown
      return make(layer, wanted, update).catch(() => {}).then(() => {
        made.add(layer.name);
        stale = true;
      });
    },
  };
}
