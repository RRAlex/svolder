/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The black and white of a drawn place (proto/mix-noir.js has what the song makes of it): which of the picture's pixels keep their colour, by where the
// thing they show stands in the place.
//
//   createKeeper(ctx, place)   `{ keep(uv), frame(play), draw(), ready(), rest(), dispose() }`
//     `keep(uv)`     a node: `(how much of its colour the pixel keeps, 0 to 1; the colour it is dyed in there, 0 0 0 for its own)`
//     `frame(play)`  hands the song's numbers on
//     `draw()`       after the scene's own draw: the camera as it was for it, and the picture of the meshes that keep their colour (one number a
//                    pixel, half the size): each is drawn again where it is the nearest thing there. A mesh it meets for the first time is drawn once its
//                    twin is compiled, which goes beside the frames (`ctx.air.compile`)
//     `ready()`      whether what keeps its colour can be drawn: once it could, it stays so for the visit
//     `rest()`       the visit is over: its meshes and their twins are let go (a material reaches the mesh it was drawn with)
//     `dispose()`    frees the target too

import { HEAD_R, headOf } from '../proto/grooves-bodies.js';
import { GAP, RC } from '../proto/grooves-forms.js';
import { LINE, PLACES, ROWS } from '../proto/mix-noir.js';
import { RC as WHIRL } from '../proto/whirl-forms.js';
import { afterCompiles } from '../gpu.js';

export function createKeeper(ctx, place) {
  const { T, S, u, camera } = ctx;
  const { float, vec2, vec3, vec4, max, min, abs, exp, sin, atan, length, dot, mix, floor } = S;
  const smooth = (a, b, x) => S.smoothstep(0, 1, x.sub(a).div(b - a));
  const { marks } = PLACES[place];
  const rows = S.uniformArray(Array.from({ length: ROWS }, () => new T.Vector4()), 'vec4');
  const [flood, grow, lit] = [S.uniform(0), S.uniform(0), S.uniform(0)];
  const [eye, ahead, right, up] = [0, 1, 2, 3].map(() => S.uniform(new T.Vector3()));
  const v = (i) => rows.element(i);
  const colours = (k) => S.select(k.lessThan(0.5), u.colA, S.select(k.lessThan(1.5), u.colAccent, u.colB));
  const depthOf = (uv) => S.texture(ctx.chainTextures.depth, uv).level(0).x;
  const { near, far } = camera;
  const farOf = (d) => float(near * far).div(float(far).sub(d.mul(far - near)));

  // the meshes that keep their colour, drawn again
  const target = marks ? new T.RenderTarget(1, 1, { type: T.UnsignedByteType, depthBuffer: false }) : null;
  const twins = marks ? new T.Scene() : null;
  const slots = []; // by the mesh's place in the world's list: `{ mesh, twin, ready }`
  const old = []; // twins done with, their materials held till no compile runs: one reads them to its end, and the new ones may have the same programs
  let run = 0; // the visits ended: a compile of an earlier one brings nothing
  let compiling = 0;
  let met = false; // whether this visit's meshes were seen
  let ready = !target;
  const marked = (name) => {
    for (let i = 0; i < marks.length; i++) if (name.startsWith('kind-') && name.startsWith(marks[i], 5)) return true;
    return false;
  };
  const markOf = (mesh) => {
    const m = new T.MeshBasicNodeMaterial();
    m.positionNode = mesh.material.positionNode;
    m.side = mesh.material.side;
    m.depthTest = false;
    m.depthWrite = false;
    m.transparent = true;
    m.blending = T.CustomBlending;
    m.blendEquation = T.MaxEquation;
    m.blendSrc = T.OneFactor;
    m.blendDst = T.OneFactor;
    const own = S.positionView.z.negate();
    m.colorNode = S.Fn(() => {
      const there = farOf(depthOf(S.screenUV)).toVar();
      return vec4(vec3(smooth(1, 0.3, abs(there.sub(own)).div(own.mul(0.012).add(0.06)))), 1);
    })();
    const twin = new T.Mesh(mesh.geometry, m);
    twin.frustumCulled = false;
    return twin;
  };

  /** By place: how much of its colour the thing at `p` keeps, when a flood of all the colours reaches it (0 first, 1 last), and what it is dyed in. */
  const KEEP = {
    grooves: (p) => {
      const { headX, headZ } = headOf(1);
      const heads = Math.atan2(-headZ, -headX);
      const [m, own] = [v(0), v(1)];
      const d = p.xz.sub(m.xy).toVar();
      const r = length(d).toVar();
      const a = atan(d.y.negate(), d.x.mul(m.z).negate()).toVar();
      const t = float(heads).sub(a).mul(RC / LINE.step).add(own.y).toVar();
      const k = floor(t).toVar();
      const at = (from, n) => { const i = S.int(S.clamp(n, 0, LINE.knots - 1)); return rows.element(i.div(4).add(from)).element(i.mod(4)); };
      const f = t.sub(k).toVar();
      const line = mix(float(RC + HEAD_R), mix(at(2, k), at(2, k.add(1)), S.smoothstep(0, 1, f)), smooth(0, 7, t)).toVar();
      const loud = mix(at(10, k), at(10, k.add(1)), f).toVar();
      const wide = loud.mul(GAP * 0.55).add(GAP * 0.45).add(grow.mul(70)).toVar();
      const there = smooth(-1.5, 0, t).mul(smooth(LINE.knots, LINE.knots - 8, t));
      const on = smooth(1.4, -0.4, abs(r.sub(line)).sub(wide)).mul(there).mul(loud.mul(2.5).min(1)).mul(smooth(-16, -10, p.y));
      const full = own.z.mul(grow.mul(0.5).add(1)).toVar();
      const inCut = smooth(1.2, -1.2, p.y.sub(full).sub(sin(p.z.mul(0.21).add(p.x.mul(0.13))).mul(0.7))).mul(S.step(0.01, own.z)).toVar();
      const needle = length(p.sub(vec3(m.x.add(m.z.mul(headX)), 5, m.y.add(headZ))));
      const lined = on.mul(S.step(own.z, 0.01)).toVar();
      return { keep: max(max(lined, inCut), smooth(13, 6, needle)), when: needle.div(260), dye: colours(own.x).mul(max(lined.mul(0.7), inCut.mul(0.35))) };
    },
    library: (p, mark) => ({ keep: mark, when: v(0).x.sub(p.z).div(220), dye: null }),
    machine: (p, mark) => {
      const [m, heart] = [v(0), v(1)];
      const on = m.y.sub(p.z).toVar();
      const past = m.x.sub(on).toVar();
      const run = mark.mul(smooth(-9, 0, past)).mul(exp(max(past.sub(9), 0).div(grow.mul(160).add(15)).negate())).toVar();
      return { keep: run, when: length(p.sub(heart.xyz)).div(150), dye: colours(m.z).mul(run).mul(0.4) };
    },
    instrument: (p, mark) => {
      const far = v(5).x.sub(p.z).toVar();
      const bend = v(4);
      const line = mix(mix(bend.x, bend.y, S.clamp(far.div(25), 0, 1)), mix(bend.z, bend.w, S.clamp(far.sub(50).div(50), 0, 1)), smooth(25, 50, far));
      const x = p.x.sub(line).toVar();
      let sum = float(0);
      let dye = vec3(0);
      for (let i = 0; i < 4; i++) {
        const row = v(i);
        const past = row.y.sub(far).toVar();
        const on = row.z.mul(smooth(-10, 2, past)).mul(exp(max(past, 0).mul(-0.012))).mul(smooth(-2.5, 2.5, x.mul(row.x))).toVar();
        sum = max(sum, on);
        dye = max(dye, (i < 2 ? u.colA : u.colB).mul(on));
      }
      return { keep: max(mark.mul(0.9), sum.mul(1.3).add(grow.mul(0.3))), when: far.div(240), dye: dye.mul(v(5).y) };
    },
    whirl: (p) => {
      const [m, own] = [v(0), v(1)];
      const d = p.xz.sub(m.xy).toVar();
      const r = length(d).toVar();
      const l = S.log(max(r, 1).div(WHIRL)).toVar();
      const w = atan(d.y, d.x).mul(own.y).add(m.z).add(l.mul(2.1)).toVar();
      const wide = m.w.add(grow.mul(0.75)).toVar();
      const arm = S.cos(w).mul(0.5).add(0.5);
      const on = smooth(-0.07, 0.07, arm.sub(wide.oneMinus()));
      return { keep: max(on, smooth(WHIRL * 0.24, WHIRL * 0.1, r)), when: r.div(300), dye: colours(own.z).mul(on).mul(0.3) };
    },
    clouds: (p) => {
      let sum = float(0);
      let dye = vec3(0);
      [u.colA, u.colB, u.colAccent, u.colA].forEach((tint, i) => {
        const row = v(i);
        const d = length(p.xz.sub(row.xy)).div(row.w.mul(1.25)).toVar();
        const on = exp(d.mul(d).negate()).mul(row.z).toVar();
        sum = sum.add(on);
        dye = dye.add(tint.mul(on));
      });
      const under = smooth(-24, -38, p.y);
      return { keep: max(S.min(sum.mul(1.5), 1), under), when: length(p.xz.sub(v(4).xy)).div(330), dye: dye.mul(under.oneMinus()) };
    },
  };

  const free = () => {
    for (const twin of old) twin.material.dispose();
    old.length = 0;
  };
  /** Compile the twins of `fresh` as the draw will draw them, and take them into the picture once their programs are made. */
  const compile = (fresh) => {
    const scene = new T.Scene();
    for (const slot of fresh) {
      slot.twin.visible = true;
      scene.add(slot.twin);
    }
    const mine = run;
    const live = () => mine === run;
    const join = () => {
      compiling--;
      if (live()) for (const slot of fresh) slot.ready = true;
      if (!compiling) free();
    };
    compiling++;
    if (typeof ctx.air?.compile !== 'function') { join(); return; }
    const { renderer } = ctx.gpu;
    Promise.resolve(ctx.air.compile(() => {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    }, live)).then(join, join);
  };
  /** The twins of the world's meshes that keep their colour, each as its mesh is now. */
  const follow = () => {
    const at = ctx.placed?.();
    // (the place before may stand there for a frame)
    const objects = at?.place === place ? at.made?.objects : null;
    if (!objects) return;
    let fresh = null;
    for (let i = 0; i < objects.length; i++) {
      const mesh = objects[i];
      if (!marked(mesh.name)) continue;
      let slot = slots[i];
      if (slot?.mesh !== mesh) {
        if (slot) {
          twins.remove(slot.twin);
          old.push(slot.twin);
        }
        slot = { mesh, twin: markOf(mesh), ready: false };
        slot.twin.count = mesh.userData.most ?? mesh.count;
        slots[i] = slot;
        (fresh ??= []).push(slot);
        continue;
      }
      if (!slot.ready) continue;
      const { twin } = slot;
      if (twin.parent !== twins) twins.add(twin);
      twin.count = mesh.count;
      twin.visible = mesh.visible && mesh.count !== 0;
    }
    met = true;
    if (fresh) compile(fresh);
  };

  const sizeOf = new T.Vector2();
  const clear = new T.Color();
  const [q, e] = [new T.Vector3(), new T.Vector3()];
  return {
    keep(uv) {
      const d = depthOf(uv).toVar();
      const z = farOf(d).toVar();
      const at = uv.mul(2).sub(1).toVar();
      const p = eye.add(ahead.add(right.mul(at.x)).sub(up.mul(at.y)).mul(z)).toVar();
      const mark = target ? S.texture(target.texture, uv).level(0).x : float(0);
      const { keep, when, dye } = KEEP[place](p, mark);
      // the sky comes last
      const sky = S.step(0.9999, d);
      const reached = max(min(when, 1), sky).toVar();
      const out = smooth(0, 0.22, flood.mul(1.24).sub(reached)).toVar();
      const kept = keep.mul(sky.oneMinus()).mul(lit).toVar();
      return vec4(dye ? dye.mul(out.oneMinus()).mul(sky.oneMinus()) : vec3(0), max(kept, out));
    },
    frame(play) {
      flood.value = play.flood;
      grow.value = play.grow;
      lit.value = play.lit;
      for (let i = 0; i < ROWS; i++) rows.array[i].fromArray(play.v[i]);
    },
    draw() {
      camera.matrixWorld.extractBasis(q, e, ahead.value);
      const tall = Math.tan((camera.fov * Math.PI) / 360) / (camera.zoom ?? 1);
      right.value.copy(q).multiplyScalar(tall * camera.aspect);
      up.value.copy(e).multiplyScalar(tall);
      ahead.value.negate();
      eye.value.setFromMatrixPosition(camera.matrixWorld);
      if (!target) return;
      const { renderer } = ctx.gpu;
      renderer.getDrawingBufferSize(sizeOf);
      const w = Math.max(1, sizeOf.x >> 1);
      const h = Math.max(1, sizeOf.y >> 1);
      // (a new size frees the texture whose format a compile's programs are made from: it waits for the compile)
      if (!compiling && (target.width !== w || target.height !== h)) target.setSize(w, h);
      follow();
      renderer.getClearColor(clear);
      const alpha = renderer.getClearAlpha();
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.render(twins, camera);
      renderer.setRenderTarget(null);
      renderer.setClearColor(clear, alpha);
    },
    ready() { return (ready ||= met && !compiling); },
    rest() {
      run++;
      met = false;
      ready = !target;
      twins?.clear();
      for (const slot of slots) if (slot) old.push(slot.twin);
      slots.length = 0;
      if (!compiling) free();
    },
    dispose() {
      this.rest();
      if (target) afterCompiles(ctx.gpu.renderer, () => target.dispose());
    },
  };
}
