/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Shapes made of lists of numbers. It imports nothing: `T`, the three namespace, comes from whoever calls.
//
//   geometryOf(T, lists, index, radius)   a geometry with an attribute for each of `lists`: `{ position: list, part: list, seat: [list, 4] }`. A corner has as many
//                          numbers of it as said, else three of a position and a normal, two of a uv, one of any other. `radius` is that of the ball around it,
//                          so it is drawn wherever it stands (none for one that is never culled, or as large as its corners say)
//   facesOf(T)             collects faces of four corners: `quad(corners, normal or one for each, part)`, then `done()` makes the shape
//   gridOf(T, us, vs)      a sheet of `us` by `vs`, its places as `(u, v)`; `lies: true` as `(u, 0, v)`, `back: true` draws its last rows first
//   manyOf(T, shape, material, count)   a mesh of `count` of `shape`, each placed by its shader: the matrices leave it where it is, and it is never culled
//   roundOf(T, turns, rings)   a round: x its angle (-PI to PI), y how far out, 0 to 1.3, so it reaches a little past the wall it stands for

/** Wide enough for any scene. */
export const ALL = 1e6;

const NUMBERS = Object.freeze({ position: 3, normal: 3, uv: 2 });

export function geometryOf(T, lists, index = null, radius = 0) {
  const g = new T.BufferGeometry();
  for (const name in lists) {
    const own = Array.isArray(lists[name]) && lists[name].length === 2 && typeof lists[name][1] === 'number' && typeof lists[name][0] === 'object';
    const [list, size] = own ? lists[name] : [lists[name], NUMBERS[name] ?? 1];
    g.setAttribute(name, new T.BufferAttribute(ArrayBuffer.isView(list) ? list : new Float32Array(list), size));
  }
  if (index) g.setIndex(Array.isArray(index) ? index : new T.BufferAttribute(index, 1));
  if (radius) g.boundingSphere = new T.Sphere(new T.Vector3(), radius);
  return g;
}

export function facesOf(T) {
  const position = [];
  const normal = [];
  const part = [];
  const index = [];
  return {
    quad(corners, n, tag) {
      const k = position.length / 3;
      corners.forEach((p, i) => { position.push(...p); normal.push(...(Array.isArray(n[0]) ? n[i] : n)); part.push(tag); });
      index.push(k, k + 1, k + 2, k, k + 2, k + 3);
    },
    done: () => geometryOf(T, { position, normal, part }, index, ALL),
  };
}

export function gridOf(T, us, vs, { lies = false, back = false } = {}) {
  const nu = us.length;
  const nv = vs.length;
  const position = new Float32Array(nu * nv * 3);
  for (let j = 0, k = 0; j < nv; j++) for (let i = 0; i < nu; i++, k += 3) { position[k] = us[i]; position[k + (lies ? 2 : 1)] = vs[j]; }
  const index = new Uint32Array((nu - 1) * (nv - 1) * 6);
  for (let j = 0, k = 0; j < nv - 1; j++) {
    for (let i = 0; i < nu - 1; i++, k += 6) {
      const a = (back ? nv - 2 - j : j) * nu + i;
      index[k] = a;
      index[k + 1] = a + nu;
      index[k + 2] = a + 1;
      index[k + 3] = a + 1;
      index[k + 4] = a + nu;
      index[k + 5] = a + nu + 1;
    }
  }
  return geometryOf(T, { position }, index, ALL);
}

export function roundOf(T, turns, rings) {
  const position = [];
  const index = [];
  for (let i = 0; i <= turns; i++) for (let j = 0; j <= rings; j++) position.push((i / turns - 0.5) * Math.PI * 2, (j / rings) * 1.3, 0);
  for (let i = 0; i < turns; i++) for (let j = 0; j < rings; j++) { const k = i * (rings + 1) + j; index.push(k, k + 1, k + rings + 1, k + 1, k + rings + 2, k + rings + 1); }
  return geometryOf(T, { position }, index);
}

export function manyOf(T, shape, material, count) {
  const mesh = new T.InstancedMesh(shape, material, count);
  const still = new T.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, still);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return mesh;
}
