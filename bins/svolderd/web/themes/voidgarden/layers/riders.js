/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What stands on the ground, for a layer that moves the ground: `ctx.riders`, the meshes of the flora and the things that move as it does.
//
//   ridersOf(ctx, ride)    `[{ mesh, own, variant }]`: each mesh with its own material and one that goes up and down with the ground, by the node
//                          `ride(x, z, y)` at the place it says it stands
//   twinsOf(scene, riders, twins)   puts into `scene`, for a compile ahead, the land's own `twins` and one of each rider with its variant, all as the backdrop
//                          draws them

import { BACK_LAYER } from '../backdrop.js';

export function ridersOf(ctx, ride) {
  const { vec3, float } = ctx.S;
  return (ctx.riders ?? []).map(({ mesh, at }) => {
    const own = mesh.material;
    const variant = own.clone();
    const p = at();
    variant.positionNode = own.positionNode.add(vec3(float(0), ride(p.x, p.z, p.y), float(0)));
    return { mesh, own, variant };
  });
}

export function twinsOf(scene, riders, twins) {
  for (const r of riders) {
    const twin = r.mesh.clone();
    twin.material = r.variant;
    // the renderer files the shaders of a draw of many instances under the mesh's own id: a twin with one instance or an id of
    // its own is built for nothing, and the first picture of the change waits for shaders and pipelines made again
    twin.count = 2;
    twin.uuid = r.mesh.uuid;
    twin.visible = true;
    twins.push(twin);
  }
  for (const twin of twins) {
    twin.frustumCulled = false;
    twin.layers.set(BACK_LAYER);
    scene.add(twin);
  }
}
