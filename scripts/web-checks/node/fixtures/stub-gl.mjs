/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A WebGL2 context that takes every call and draws nothing, so that three's own renderer runs in plain node: it writes the
// programs of what it is shown and draws nothing with them. For counting what a frame has to build, where no browser is needed.
//
//   stubCanvas(w, h)     -> a canvas whose `getContext('webgl2')` is that context (`canvas.gl.calls`: how often each call came)
//   stubDocument()       -> what the theme asks of a page: `createElement('canvas')` with a 2d context that measures and paints nothing

for (const name of ['ImageBitmap', 'HTMLImageElement', 'HTMLCanvasElement', 'OffscreenCanvas', 'VideoFrame', 'HTMLVideoElement']) globalThis[name] ??= class {};
globalThis.self ??= globalThis;
globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 0);
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

/** The answers that are read as numbers or lists; a call that isn't here gives an object of its own (`create...`) or nothing. */
const PARAMETERS = {
  VERSION: 'WebGL 2.0', SHADING_LANGUAGE_VERSION: 'WebGL GLSL ES 3.00', RENDERER: 'stub', VENDOR: 'stub',
  MAX_TEXTURE_SIZE: 16384, MAX_3D_TEXTURE_SIZE: 2048, MAX_ARRAY_TEXTURE_LAYERS: 2048, MAX_CUBE_MAP_TEXTURE_SIZE: 16384, MAX_TEXTURE_IMAGE_UNITS: 32,
  MAX_COMBINED_TEXTURE_IMAGE_UNITS: 192, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 32, MAX_SAMPLES: 4, MAX_VERTEX_ATTRIBS: 16, MAX_UNIFORM_BLOCK_SIZE: 65536,
  MAX_COLOR_ATTACHMENTS: 8, MAX_DRAW_BUFFERS: 8, MAX_UNIFORM_BUFFER_BINDINGS: 84, UNIFORM_BUFFER_OFFSET_ALIGNMENT: 256,
  SCISSOR_BOX: new Int32Array(4), VIEWPORT: new Int32Array(4),
};

function stubContext(canvas) {
  const calls = {};
  const names = new Map(); // the constants, a number each, by name
  const byNumber = new Map();
  const answers = {
    getParameter: (p) => PARAMETERS[byNumber.get(p)] ?? 0,
    getExtension: () => null,
    getSupportedExtensions: () => [],
    getContextAttributes: () => ({ alpha: false, antialias: false, depth: true, stencil: false }),
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    getProgramInfoLog: () => '',
    getShaderInfoLog: () => '',
    getShaderSource: () => '',
    getUniformLocation: () => ({}),
    getUniformBlockIndex: () => 0,
    getError: () => 0,
    isContextLost: () => false,
    checkFramebufferStatus: () => gl.FRAMEBUFFER_COMPLETE,
    clientWaitSync: () => gl.CONDITION_SATISFIED,
    getQueryParameter: () => 0,
  };
  const target = { canvas, calls, drawingBufferWidth: canvas.width, drawingBufferHeight: canvas.height };
  const gl = new Proxy(target, {
    get(t, key) {
      if (key in t || typeof key !== 'string') return t[key];
      if (/^[A-Z0-9_]+$/.test(key)) {
        if (!names.has(key)) { names.set(key, names.size + 1); byNumber.set(names.size, key); }
        return names.get(key);
      }
      const answer = answers[key] ?? (key.startsWith('create') || key === 'fenceSync' ? () => ({}) : () => undefined);
      t[key] = (...a) => { calls[key] = (calls[key] ?? 0) + 1; return answer(...a); };
      return t[key];
    },
  });
  return gl;
}

export function stubCanvas(width = 640, height = 400) {
  const canvas = {
    width, height, style: {}, addEventListener() {}, removeEventListener() {}, getContext(kind) { return kind === 'webgl2' ? (canvas.gl ??= stubContext(canvas)) : null; },
  };
  return canvas;
}

/** A 2d context that answers what is read back and takes the rest. */
function stubPen(canvas) {
  const own = {
    canvas,
    measureText: (s) => ({ width: String(s).length * 10, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }),
    getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  return new Proxy(own, { get: (t, k) => (k in t ? t[k] : () => undefined), set: (t, k, v) => { t[k] = v; return true; } });
}

export function stubDocument() {
  return {
    createElement: () => {
      const c = { width: 300, height: 150, style: {}, getContext: (kind) => (kind === '2d' ? (c.pen ??= stubPen(c)) : null) };
      return c;
    },
    addEventListener() {}, removeEventListener() {},
  };
}
