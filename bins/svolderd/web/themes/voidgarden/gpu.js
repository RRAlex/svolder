/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The renderer and its tiers: the GPU canvas, the capability bag the layers ask. One renderer,
// `WebGPURenderer`: with a WebGPU adapter it runs the WebGPU tier, without one (or when the
// WebGL2 floor is asked for) its WebGL2 backend, the same scene on both. The layers ask the bag
// (`{ tier, compute, neighbours, timestamps, timer, maxParticles, reason, vendor }`), never the
// browser.
// The three files
// come in with a dynamic `import()` at mount, so the other themes load none of them; a canvas
// with neither tier throws at `createGpu`, and the wire shows its still.
//
//   givesWebGL2(canvas)         whether a scratch canvas really gets a WebGL2 context (the API's names are no proof)
//   loadThree()                 the two vendored namespaces `{ T, S }`
//   createGpu({ canvas, forceWebGL, why, load, firefox })  -> gpu (`why`: the WebGL2 floor's
//                               reason, when it was not the viewer's choice: 'faster'; `firefox`:
//                               the WebGPU tier is kept polled, from the UA by default):
//                               `{ T, S, tier, caps, renderer, size(w, h),
//                               render(scene, camera), compile(scene, camera), target(w, h),
//                               read(scene, camera, target),
//                               gpuMs(), timer, lost, onLost, dispose() }`
//   inLine(renderer, run)       run a compile once the ones queued before it settled (one at a time: the renderer keeps its
//                               compile state in one slot)
//   ownBufferNames(renderer)    a program written with pauses keeps its own names for the buffers it reads (WebGL2)
//   deleteWhenLinked(renderer)  a program let go while the browser still links it is deleted once it is linked (WebGL2)
//   afterCompiles(renderer, free)  run `free` (the dispose of a target or pass a queued compile reads, or of the renderer)
//                               at once when no compile is queued, else after the queued compiles settled
//   isCompiling(renderer)       whether a compile is queued or running (a frame drawn then may lack what it makes)
//   compileOwnFormats(renderer)  each step of a compile reads its formats from the target the compile was started on (WebGPU)
//   keepPolled(renderer)        Firefox's WebGPU device polled (empty submits) while it draws, until
//                               the device is lost: its frames otherwise wait for its 100 ms poll
//   disposeAfterFrames(gpu, win)  let `gpu` go three display frames from now (polling kept meanwhile)
//   timeWholePasses(renderer)   a pass that is cut for a copy of the picture is timed whole (WebGPU)
//   keyCountsAlike(renderer)    a mesh's programs are found whatever `count` it was compiled with and is drawn with
//   createQueryTimer(gl)        the WebGL2 tier's GPU time: `{ begin(), end(), read() }` or null
//   tierReason({ forced, hasApi, secure })   why the WebGL2 tier: 'chosen', 'not a secure context',
//                               'no adapter'
//   tierWords(caps)             the readout: `WebGPU · amd`, `WebGL2 · no adapter`

/** The most sprite instances a layer may ask for on the WebGL2 tier (a full-size scene drew 40k
 * additive sprites cheaply on every cell when measured); the WebGPU tier's stateful counts are
 * four times that. */
export const MAX_PARTICLES = 40000;
export const WEBGPU_PARTICLE_FACTOR = 4;

/** Why the scene is on the WebGL2 tier: the floor was asked for, the browser gives no WebGPU API
 * on an address that is not a secure context (a LAN http address), or it gave no adapter. */
export function tierReason({ forced = false, hasApi = true, secure = true } = {}) {
  if (forced) return 'chosen';
  if (!hasApi && !secure) return 'not a secure context';
  return 'no adapter';
}

/** The tier as the debug readout and the picker card say it: `WebGPU · amd` (the adapter's vendor,
 * when it names one) or `WebGL2 · no adapter`. */
export function tierWords(caps) {
  if (!caps) return null;
  if (caps.tier === 'webgpu') return caps.vendor ? `WebGPU · ${caps.vendor}` : 'WebGPU';
  return `WebGL2 · ${caps.reason ?? 'no adapter'}`;
}

/** The vendored three build and its TSL, by relative path (the page's CSP serves only 'self'). */
export async function loadThree() {
  const [T, S] = await Promise.all([
    import('./vendor/three.webgpu.js'),
    import('./vendor/three.tsl.js'),
  ]);
  return { T, S };
}

/** The browser's WebGPU adapter, or null (then the renderer takes its WebGL2 backend, which three
 * says in a console warning when it has to fall back by itself); whether the API is there at all
 * and whether the page is a secure context, for the reason. */
async function probeAdapter() {
  const api = globalThis.navigator?.gpu;
  const secure = globalThis.isSecureContext !== false;
  try {
    return { adapter: (await api?.requestAdapter?.()) ?? null, hasApi: Boolean(api), secure };
  } catch {
    return { adapter: null, hasApi: Boolean(api), secure };
  }
}

/** Whether the browser really gives a WebGL2 context (a scratch canvas's, let go at once): in a
 * browser with its GPU blocked and no software fallback the API's names are there and `getContext`
 * answers null. True where nothing can be measured (no document). */
export function givesWebGL2(canvas) {
  let probe = null;
  try {
    probe = canvas?.ownerDocument?.createElement?.('canvas') ?? null;
  } catch {
    probe = null;
  }
  if (!probe?.getContext) return true;
  try {
    const gl = probe.getContext('webgl2');
    gl?.getExtension?.('WEBGL_lose_context')?.loseContext?.();
    return Boolean(gl);
  } catch {
    return false;
  }
}

/**
 * Avoid on WebGL2: a draw issued right after a compute pass without a flush between them. Firefox on
 * Mesa GL drops that draw: a render target reads back as zeros, the sky of a frame goes missing.
 * Probably the compute's transform feedback commands are not yet submitted; a flush, a finish or a
 * readPixels between the two each cures it. Instead flush the GL after every compute pass; this
 * wraps the renderer's two compute calls so no caller can forget it. The WebGPU tier has no GL
 * context and is left alone.
 */
export function flushAfterCompute(renderer) {
  const flush = () => renderer.backend?.gl?.flush?.();
  const compute = renderer.compute.bind(renderer);
  renderer.compute = (...args) => {
    const done = compute(...args);
    flush();
    return done;
  };
  if (typeof renderer.computeAsync === 'function') {
    const computeAsync = renderer.computeAsync.bind(renderer);
    renderer.computeAsync = async (...args) => {
      const done = await computeAsync(...args);
      flush();
      return done;
    };
  }
}

/** How often the WebGPU tier hands its queue an empty submit while the scene draws, ms, and for
 * how long after the last draw it goes on doing so. */
export const POLL = Object.freeze({ everyMs: 4, idleMs: 250 });

/**
 * Keep the WebGPU device polled while the scene draws. Firefox learns that a frame's GPU work is
 * done (the canvas's copy for the compositor, a buffer's map) only when it polls the device: at a
 * submit, or on its own 100 ms timer. Once a frame's GPU work outlasts a display frame, no submit
 * comes before the next frame (that waits for the canvas), so every frame waits for the timer:
 * 20 a second whatever the GPU time (the 3.11 baseline: a two-pass page at 19.6 ms of GPU draws
 * 20 a second, 51 with this). An empty submit every `everyMs` while draws come is that poll;
 * `idleMs` after the last render or compute it stops, and for good once the device is lost (a
 * submit to a lost device throws nothing). `timers` are the checks' (`now`, `setInterval`,
 * `clearInterval`). Returns `stop()`.
 */
export function keepPolled(renderer, { everyMs = POLL.everyMs, idleMs = POLL.idleMs, timers = globalThis } = {}) {
  const now = () => timers.performance?.now?.() ?? timers.now();
  let lastAt = -Infinity;
  let ticking = null;
  let lost = false;
  const stop = () => {
    if (ticking !== null) timers.clearInterval(ticking);
    ticking = null;
  };
  Promise.resolve(renderer.backend?.device?.lost).then((info) => {
    if (info === undefined) return;
    lost = true;
    stop();
  }, () => {});
  const tick = () => {
    if (now() - lastAt > idleMs) {
      stop();
      return;
    }
    try {
      renderer.backend?.device?.queue?.submit([]);
    } catch {
      stop();
    }
  };
  const mark = () => {
    lastAt = now();
    if (ticking === null && !lost) ticking = timers.setInterval(tick, everyMs);
  };
  for (const name of ['render', 'compute']) {
    const call = renderer[name]?.bind(renderer);
    if (!call) continue;
    renderer[name] = (...args) => {
      mark();
      return call(...args);
    };
  }
  return stop;
}

/**
 * Let `gpu` go `frames` display frames from now, not at once: a WebGPU device destroyed right after
 * a draw, with its canvas removed, left Firefox with no animation frame for the page ever again
 * (3.11: leaving Void Garden at 4K, the next theme never drew). The polling goes on (it is `gpu`'s
 * own, ended by its dispose) and the frames are undrawn ones; `maxMs` lets it go anyway where the
 * frames do not come (a hidden page). Idempotent.
 */
export function disposeAfterFrames(gpu, win, { frames = 3, maxMs = 400 } = {}) {
  let done = false;
  let timer = null;
  const go = () => {
    if (done) return;
    done = true;
    win.clearTimeout?.(timer);
    gpu?.dispose?.();
  };
  if (!gpu || typeof win?.requestAnimationFrame !== 'function') {
    go();
    return;
  }
  timer = win.setTimeout?.(go, maxMs);
  let seen = 0;
  const step = () => {
    if (done) return;
    if (++seen >= frames) go();
    else win.requestAnimationFrame(step);
  };
  win.requestAnimationFrame(step);
}

/**
 * The GPU time of the draws on the WebGL2 tier, from the browser's timer queries
 * (`EXT_disjoint_timer_query_webgl2`), or null where the browser gives none (Firefox does not):
 * `begin()` and `end()` around the draws of a frame, `read()` the mean ms of the frames that have
 * finished since the last read (null when none has; a disjoint reading is dropped). At most 8
 * queries are in flight. Only one such query may be open, so the renderer's own are off.
 */
export function createQueryTimer(gl) {
  const ext = gl?.getExtension?.('EXT_disjoint_timer_query_webgl2');
  if (!ext) return null;
  const pending = [];
  let open = null;
  let sum = 0;
  let count = 0;
  const poll = () => {
    while (pending.length
      && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = pending.shift();
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        sum += gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        count++;
      }
      gl.deleteQuery(query);
    }
  };
  return {
    begin() {
      if (open || pending.length >= 8) return;
      // a lost context makes none
      open = gl.createQuery();
      if (open) gl.beginQuery(ext.TIME_ELAPSED_EXT, open);
    },
    end() {
      if (!open) return;
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      pending.push(open);
      open = null;
    },
    read() {
      poll();
      if (!count) return null;
      const ms = sum / count;
      sum = 0;
      count = 0;
      return ms;
    },
  };
}

/** The compiles of a renderer, one at a time: `compileAsync` keeps its state in one slot of the renderer, so two running
 * at once corrupt each other (a node build then throws). */
const lines = new WeakMap();

/** The compiles queued or running on a renderer: what `afterCompiles` waits for. */
const waiting = new WeakMap();
/** The renderers disposed: what waited for a compile is let go with them. */
const gone = new WeakSet();

/** Run `free` (a target's or a pass's dispose) at once when no compile of `renderer` is queued or running, else when the
 * line has settled: WebGPU makes a compile's pipelines after it began, from the depth texture of the target it was started
 * on, and a texture disposed in between gives a pipeline with no depth format (`createRenderPipelineAsync` rejects it). */
export function afterCompiles(renderer, free) {
  if (!(waiting.get(renderer) > 0)) {
    free();
    return;
  }
  const idle = () => {
    if (waiting.get(renderer) > 0) lines.get(renderer).then(idle);
    else if (!gone.has(renderer)) free();
  };
  lines.get(renderer).then(idle);
}

/** Whether a compile of `renderer` is queued or running. */
export const isCompiling = (renderer) => waiting.get(renderer) > 0;

/**
 * Make each step of a compile read the formats of the target it was started on. The renderer keeps one context for all the
 * targets of the same formats drawn at the same depth of nesting, and a draw leaves its own textures there: a compile that
 * goes on after a frame was drawn would make its pipeline from the last of those (the copy of the previous picture, for a
 * pass), which has no format any more once it is resized or freed, and `createRenderPipelineAsync` rejects that. The
 * compile's target is put back in the context whenever a step begins or goes on; a draw sets its own before it reads them.
 * The compile's own target loses its textures to a new size too, until something draws into it: it gets them back
 * first, at the size it has now, as the compile's start gave it them.
 */
export function compileOwnFormats(renderer) {
  const begin = renderer._beginPreCompile?.bind(renderer);
  if (!begin) return;
  renderer._beginPreCompile = (state) => {
    begin(state);
    const { renderTarget, renderContext, activeMipmapLevel } = state;
    if (!renderTarget || !renderContext) return;
    const allocated = renderer._textures;
    if (!allocated.has(renderTarget)) allocated.updateRenderTarget(renderTarget, activeMipmapLevel);
    const { textures, depthTexture } = allocated.get(renderTarget);
    renderContext.textures = textures;
    renderContext.depthTexture = depthTexture;
  };
}

/** The longest a compile may hold the line, ms: one that never settles (a device lost mid-link) lets the next go. */
const LINE_CAP_MS = 15000;
let warned = false;

/** Run `run` (which starts a compile and returns its promise) once the compiles queued before it have settled (or held
 * the line `LINE_CAP_MS`); a promise of its result. */
export function inLine(renderer, run, capMs = LINE_CAP_MS) {
  const last = lines.get(renderer) ?? Promise.resolve();
  let release = null;
  lines.set(renderer, new Promise((resolve) => { release = resolve; }));
  waiting.set(renderer, (waiting.get(renderer) ?? 0) + 1);
  let counted = true;
  const finished = () => {
    if (counted) waiting.set(renderer, waiting.get(renderer) - 1);
    counted = false;
  };
  return last.then(() => {
    const timer = setTimeout(() => {
      if (!warned) {
        warned = true;
        console.info(`a compile did not settle in ${capMs} ms: the next goes on`);
      }
      finished();
      release();
    }, capMs);
    const running = Promise.resolve().then(run);
    const done = () => {
      clearTimeout(timer);
      finished();
      release();
    };
    running.then(done, done);
    return running;
  });
}

/**
 * Let a program written with pauses keep its own names for its buffers (WebGL2). three keeps the name a program gives a storage buffer on the
 * buffer's node and reads it back at the end of the build, for the lines that hand the buffers on. A compile ahead pauses for frames, and a frame
 * in a pause that writes another program on the same buffer leaves that one's name there: the first then names an attribute it does not declare,
 * does not compile, and what it draws is missing. Each build puts its own names back right before three reads them.
 */
export function ownBufferNames(renderer) {
  const { backend } = renderer;
  const create = backend?.createNodeBuilder?.bind(backend);
  if (!create) return;
  backend.createNodeBuilder = (...of) => {
    const builder = create(...of);
    const lines = builder.getTransforms.bind(builder);
    builder.getTransforms = (stage) => {
      for (const { attributeNode } of builder.transforms) {
        const node = attributeNode.getShared(builder); // (two nodes on one buffer are one to a build)
        const own = builder.bufferAttributes.find((a) => a.node === node);
        if (own) attributeNode.name = own.name;
      }
      return lines(stage);
    };
    return builder;
  };
}

/**
 * Keep a program the browser still links until it is linked (WebGL2, where `KHR_parallel_shader_compile` links beside the page). A compile ahead asks
 * every frame whether its program is done, and of a deleted one that is never said: when the last material that used it is let go meanwhile (a world
 * that was left at once), the compile would not end, what it made of that world would stay for good, and the compiles queued behind it would wait
 * until the line's cap. Its delete comes right after the link instead.
 */
export function deleteWhenLinked(renderer) {
  const { backend } = renderer;
  if (!backend?.parallel) return;
  const linking = new Map(); // `pipeline -> whether it was let go meanwhile`
  const destroy = backend.destroyPipeline.bind(backend);
  const watch = (pipeline, promises, make) => {
    const before = promises?.length ?? 0;
    make();
    if (!(promises?.length > before)) return;
    linking.set(pipeline, false);
    promises.at(-1).then(() => {
      const left = linking.get(pipeline);
      linking.delete(pipeline);
      if (left) destroy(pipeline);
    });
  };
  const render = backend.createRenderPipeline.bind(backend);
  backend.createRenderPipeline = (object, promises) => watch(object.pipeline, promises, () => render(object, promises));
  const compute = backend.createComputePipeline.bind(backend);
  backend.createComputePipeline = (pipeline, bindings, promises = null) => watch(pipeline, promises, () => compute(pipeline, bindings, promises));
  backend.destroyPipeline = (pipeline) => {
    if (linking.has(pipeline)) linking.set(pipeline, true);
    else destroy(pipeline);
  };
}

/** The geometries and materials of `scene` that are freed from now on: the function returned stops looking and frees them again. A
 * compile lists the scene's objects as it starts and makes the buffers and the program of each when it comes to it, those of an
 * object freed since then too, and their owner frees them only once. */
function watchFreed(scene) {
  const held = new Set();
  const freed = new Set();
  const note = ({ target }) => freed.add(target);
  scene.traverse?.((o) => {
    for (const r of [o.geometry, ...[o.material].flat()]) {
      if (!r?.addEventListener || held.has(r)) continue;
      held.add(r);
      r.addEventListener('dispose', note);
    }
  });
  return () => {
    for (const r of held) r.removeEventListener('dispose', note);
    for (const r of freed) r.dispose();
  };
}

/** Start a compile of `scene` with what `show(true)` shows, hidden again (`show(false)`) before this returns: a compile reads the
 * scene as it starts, so an object hidden till then is compiled and no draw meets it while its programs are still being made. What
 * is freed while it runs is freed again when it ends. */
function compileShown(renderer, scene, camera, show) {
  show?.(true);
  let ended = null;
  try {
    ended = watchFreed(scene);
    const running = Promise.resolve(renderer.compileAsync(scene, camera));
    running.then(ended, ended);
    return running;
  } catch (error) {
    ended?.();
    throw error;
  } finally {
    show?.(false);
  }
}

/** Compile `scene` once for each of `targets` (`{ target, mask }`: where a draw goes and the camera's layers it draws), one after
 * the other (a compile keeps its state in one slot of the renderer): the renderer's target and the camera's layers are set while
 * the compile starts, which is when it reads them, and put back at once. */
async function compileInto(renderer, scene, camera, targets, still, show) {
  for (const { target, mask } of targets) {
    // the chain may be gone between two passes: its target is not compiled into then
    if (still && !still().some((t) => t?.target === target)) continue;
    const previous = renderer.getRenderTarget();
    const layers = camera.layers.mask;
    renderer.setRenderTarget(target);
    if (mask !== undefined) camera.layers.mask = mask;
    let running;
    try {
      running = compileShown(renderer, scene, camera, show);
    } finally {
      renderer.setRenderTarget(previous);
      camera.layers.mask = layers;
    }
    await running;
    // three leaves the renderer on the compile's own target when its last work item ends
    if (renderer.getRenderTarget() === target) renderer.setRenderTarget(previous);
  }
}

/** Compile `scene` against the canvas (the tier that keys no pipeline by its target): a compile that ended before this one may have left
 * a pass's target on the renderer (the edge pass's, which has no depth buffer), and a scene compiled against that is built again by its
 * first draw. The renderer's target is the canvas while this compile starts, which is when it reads it, and put back at once. */
function compileOnCanvas(renderer, scene, camera, show) {
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(null);
  try {
    return compileShown(renderer, scene, camera, show);
  } finally {
    renderer.setRenderTarget(previous);
  }
}

/**
 * Let a mesh's `count` say how often it is drawn and nothing else. The renderer finds what it has written for a mesh by a key, and puts the mesh's own
 * id in it as long as `count` is over one: a mesh compiled while none of its pieces shows and drawn with many (or the other way round, or by a twin
 * made for the compile) is another one to it, and its programs are written again in the middle of a frame. What differs between two meshes of one
 * material here is in their uniforms and attributes, never in their programs, so the key is made as for a mesh drawn once. (An `InstancedMesh` has a
 * key of its own, without its count.)
 */
export function keyCountsAlike(renderer) {
  const objects = renderer._objects;
  const get = objects?.get?.bind(objects);
  if (!get) return;
  objects.get = (object, material, scene, camera, lightsNode, renderContext, clippingContext, passId) => {
    const { count } = object;
    if (!(count > 1) || object.isInstancedMesh === true) return get(object, material, scene, camera, lightsNode, renderContext, clippingContext, passId);
    object.count = 1;
    try {
      return get(object, material, scene, camera, lightsNode, renderContext, clippingContext, passId);
    } finally {
      object.count = count;
    }
  };
}

/**
 * Time the whole of a pass that is cut. A draw that copies the picture made so far (glass, a lens over the scene) ends its
 * pass for the copy and goes on in a second one, and the engine hands that one the first one's two timer slots: what came
 * before the copy is no longer in the frame's time. The second part gets slots of its own here, in the same frame. (WebGPU;
 * the WebGL2 tier's one query spans the frame.)
 */
export function timeWholePasses(renderer) {
  const { backend } = renderer;
  const copy = backend?.copyFramebufferToTexture?.bind(backend);
  if (!copy) return;
  let cuts = 0;
  backend.copyFramebufferToTexture = (texture, context, rectangle) => {
    const { currentPass, descriptor } = backend.get(context);
    // (the engine reads the frame's number at the end of a slot's name, and a name used twice loses the first)
    if (currentPass && descriptor?.timestampWrites) backend.initTimestampQuery('render', `cut${++cuts} ${backend.getTimestampUID(context)}`, descriptor);
    return copy(texture, context, rectangle);
  };
}

/** What names the GPU: the WebGPU adapter's vendor, architecture and device, or the GL renderer's
 * (the unmasked strings where the browser gives them); empty when nothing says. */
export function deviceOf(adapter, gl) {
  try {
    const info = adapter?.info;
    if (info) return [info.vendor, info.architecture, info.device].filter(Boolean).join(' ');
    const ext = gl?.getExtension?.('WEBGL_debug_renderer_info');
    if (ext) return [gl.getParameter(ext.UNMASKED_VENDOR_WEBGL), gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)].filter(Boolean).join(' ');
    return String(gl?.getParameter?.(gl.RENDERER) ?? '');
  } catch {
    return '';
  }
}

/**
 * The renderer on `canvas`. Rejects when neither WebGPU nor WebGL2 gives a context. `load` is the
 * way the vendored files come in (`loadThree`; the checks hand a fake).
 */
export async function createGpu({
  canvas, forceWebGL: floor = false, why = null, load = loadThree, timers = globalThis,
  firefox = /\bFirefox\//.test(globalThis.navigator?.userAgent ?? ''),
}) {
  const { T, S } = await load();
  const { adapter, hasApi, secure } = await probeAdapter();
  // the WebGL2 floor needs its context: say so here, not by the TypeError the engine throws for a null one
  if ((floor || !adapter) && !givesWebGL2(canvas)) {
    throw new Error('neither WebGPU nor WebGL2 gives a context');
  }
  const renderer = new T.WebGPURenderer({
    canvas,
    antialias: false,
    alpha: false,
    forceWebGL: floor || !adapter,
    powerPreference: 'high-performance',
    // the WebGPU tier reads its GPU time from timestamp queries; the WebGL2 tier's own timer
    // query (below) needs the renderer's off
    trackTimestamp: Boolean(adapter) && !floor,
  });
  await renderer.init();
  const tier = renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2';
  // the WebGPU tier's GPU time is read from timestamp queries; the WebGL2 tier's from the timer
  // query below, where the browser has one; `hasFeature` is legal only after `init`
  const timestamps = tier === 'webgpu' && renderer.hasFeature('timestamp-query');
  const timer = tier === 'webgl2' ? createQueryTimer(renderer.backend?.gl) : null;
  const caps = {
    tier,
    compute: true,
    neighbours: tier === 'webgpu',
    timestamps,
    // where the GPU time comes from: 'timestamps' (WebGPU), 'query' (WebGL2), or null
    timer: timestamps ? 'timestamps' : timer ? 'query' : null,
    maxParticles: tier === 'webgpu' ? MAX_PARTICLES * WEBGPU_PARTICLE_FACTOR : MAX_PARTICLES,
    // for the readout: the adapter's vendor (empty without one), why the WebGL2 tier (null on
    // WebGPU)
    vendor: String(adapter?.info?.vendor ?? ''),
    // which GPU, for the budget's kept tier: the adapter's words, or the GL renderer's
    device: deviceOf(tier === 'webgpu' ? adapter : null, renderer.backend?.gl),
    reason: tier === 'webgpu' ? null : (floor && why) || tierReason({ forced: floor, hasApi, secure }),
  };
  if (tier === 'webgl2') {
    flushAfterCompute(renderer);
    ownBufferNames(renderer);
    deleteWhenLinked(renderer);
  } else compileOwnFormats(renderer);
  if (timestamps) timeWholePasses(renderer);
  keyCountsAlike(renderer);
  // Firefox's alone: Chromium notices finished work without it (and a phone pays for the submits)
  const unpoll = tier === 'webgpu' && firefox ? keepPolled(renderer, { timers }) : () => {};
  renderer.setPixelRatio(1);
  let resolving = false;

  // the canvas pipelines are keyed by the working colour space: a composite draws inside RenderPipeline.render (working space)
  // but a compile ahead builds its key after it (output space), so the draw would make a second pipeline for the same programs
  const utils = tier === 'webgpu' ? renderer.backend.utils : null;
  if (utils?.getCurrentColorSpace && T.ColorManagement?.workingColorSpace) {
    const colourSpace = utils.getCurrentColorSpace.bind(utils);
    utils.getCurrentColorSpace = (context) => (context.textures === null ? T.ColorManagement.workingColorSpace : colourSpace(context));
  }

  const gpu = {
    T,
    S,
    tier,
    caps,
    renderer,
    timer,

    /** Whether the device or the context was lost (a GPU reset, a crashed GPU process): every
     * draw and compile after that does nothing. */
    lost: false,
    /** Called once it is lost, when set. */
    onLost: null,

    /** The backing size of the canvas, in pixels: no inline style (the CSP's `style-src 'self'`).
     */
    size(width, height) {
      renderer.setSize(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), false);
    },

    render(scene, camera) {
      renderer.render(scene, camera);
    },

    /** The render targets the scene is drawn into (a function giving a list of `{ target, mask }`; none: the canvas): WebGPU keys a pipeline by its
     * target's colour format, depth and samples, so a compile runs against each of them. */
    drawTargets: null,

    /** Compile every material `camera` sees in `scene`, without drawing, against the targets the scene is drawn into: a promise.
     * `show(true)` is called before the compile reads the scene and `show(false)` right after, in the same task: what it shows
     * is compiled and never drawn before its programs are made. */
    compile(scene, camera, show = null) {
      return inLine(renderer, () => {
        const targets = tier === 'webgpu' ? (gpu.drawTargets?.() ?? []).filter((t) => t?.target) : [];
        if (targets.length === 0) return compileOnCanvas(renderer, scene, camera, show);
        return compileInto(renderer, scene, camera, targets, () => gpu.drawTargets?.() ?? [], show);
      });
    },

    /** Compile the compute passes `passes` without running them: a promise. */
    compileCompute(passes) {
      return inLine(renderer, () => renderer.compileComputeAsync(passes));
    },

    /** A render target of `width` by `height` for a small readback. */
    target(width, height) {
      return new T.RenderTarget(width, height, { type: T.UnsignedByteType });
    },

    /** Render `scene` with `camera` into `target` and read its pixels (RGBA bytes, row by row). */
    async read(scene, camera, target) {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      const pixels = await renderer.readRenderTargetPixelsAsync(
        target, 0, 0, target.width, target.height,
      );
      return new Uint8Array(pixels.buffer ?? pixels);
    },

    /** The GPU time of the renders and the compute passes since the last read, in ms, or null where
     * the tier gives none (or one is already being read). */
    async gpuMs() {
      if (!timestamps || resolving) return null;
      resolving = true;
      try {
        const render = await renderer.resolveTimestampsAsync('render');
        const compute = await renderer.resolveTimestampsAsync('compute');
        const ms = (Number.isFinite(render) ? render : 0) + (Number.isFinite(compute) ? compute : 0);
        return ms > 0 ? ms : null;
      } finally {
        resolving = false;
      }
    },

    dispose() {
      // a compile in flight finishes first (the renderer's dispose destroys the textures and buffers its pipelines are made from)
      afterCompiles(renderer, () => {
        unpoll();
        gone.add(renderer);
        renderer.dispose();
      });
    },
  };
  // three's own handler logs it and stops the draws; the page hears of it here
  const own = renderer.onDeviceLost?.bind(renderer);
  renderer.onDeviceLost = (info) => {
    own?.(info);
    gpu.lost = true;
    gpu.onLost?.(info);
  };
  return gpu;
}
