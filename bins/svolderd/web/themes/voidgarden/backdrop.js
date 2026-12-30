/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's backdrop: what is drawn with the land, at the budget's share of the resolution. It imports nothing, so a world may take it (tsl/post.js,
// which draws it, waits for the worlds).

/** The backdrop's camera layer. */
export const BACK_LAYER = 1;

/** The depth a dome round the camera is drawn at, as a share of the far plane's: behind every fragment of the land
 * up to the far plane (a 24-bit depth at 400 units reads under 1 - 3e-7), in front of the clear. */
const SKY_DEPTH = 0.9999999;

/** The material of a dome round the camera, seen from inside at the far plane whatever its size: it is drawn after the opaque land, so only the
 * pixels it shows are shaded. One laid over another is a little nearer (`depth`). */
export function domeMaterial(T, S, depth = SKY_DEPTH) {
  const material = new T.MeshBasicNodeMaterial();
  material.side = T.BackSide;
  material.depthTest = true;
  material.depthWrite = false;
  const clip = S.cameraProjectionMatrix.mul(S.modelViewMatrix.mul(S.vec4(S.positionLocal, 1)));
  material.vertexNode = S.vec4(clip.x, clip.y, clip.w.mul(depth), clip.w);
  return material;
}

/** Puts `object`, and all that is in it, in the backdrop. */
export function addBody(ctx, object) {
  object.traverse((o) => {
    o.layers.set(BACK_LAYER);
    o.frustumCulled = false;
  });
  ctx.scene.add(object);
}

/** Takes it out, and gives back what its shapes and materials held. */
export function removeBody(ctx, object) {
  ctx.scene.remove(object);
  object.traverse((o) => {
    o.geometry?.dispose();
    o.material?.dispose();
  });
}
