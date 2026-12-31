/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The scene's wire (themes/voidgarden/scene-wire.js) on a page with no graphics: `rig` the page, its core and the loop, `fakes` a renderer and layers that note
// what they were asked, `PAGES` the pages a daemon gives.
import { readFileSync } from 'node:fs';
import { page as domPage } from '../dom.mjs';
import { wireScene } from '../../../../bins/svolderd/web/themes/voidgarden/scene-wire.js';

export const PAGES = JSON.parse(readFileSync(new URL('./voidgarden-pages.json', import.meta.url))).pages;

/** A fake core over `model` (a function giving the page), a loop that stores what the wire gave
 * it, an analysis that counts its holders, and prefs held in a map. `reduced`: whether the system asks for
 * reduced motion. */
export function rig(model, { prefs = {}, reduced = null, coarse = false } = {}) {
  const p = domPage('<div id="voidgarden"><canvas id="vg-scene"></canvas><div id="vg-hud"></div></div>');
  const seen = { holders: 0, opened: 0, loop: null, watch: null, set: [] };
  if (reduced !== null) p.window.matchMedia = (q) => ({ matches: reduced && q.includes('reduced-motion') });
  if (coarse) p.window.matchMedia = (q) => ({ matches: q === '(pointer: coarse)' }); // a phone
  const control = new p.window.AbortController();
  const core = {
    prefs: {
      get: (key, fallback) => (key in prefs ? prefs[key] : fallback),
      set: (key, value) => { prefs[key] = value; seen.set.push([key, value]); },
    },
    model: { page: model },
    computer: { side: () => 'device' },
    lifecycle: {
      canvasLoop: (options) => {
        seen.loop = options;
        return { start() { options.watchVisible({ element: options.canvas, onVisible() {} }); }, stop() {}, running: false, reduced: reduced === true };
      },
      watchVisible: (options) => { seen.watch = options; return { stop() {} }; },
    },
    analysis: {
      open: (listeners) => {
        seen.holders++;
        seen.opened++;
        seen.listeners = listeners;
        return { close() { seen.holders--; } };
      },
    },
  };
  const events = [];
  const steps = new EventTarget();
  steps.addEventListener('step', (event) => events.push(event.detail));
  const vg = {
    page: p.document.getElementById('voidgarden'), core, signal: control.signal, prefs: core.prefs, steps,
  };
  return {
    ...p, core, seen, events, vg, control, prefs,
    /** Run the wire; the GPU is offered (a WebGL2 context) when `gpu` is given. */
    wire(seams) {
      if (seams?.createGpu) p.window.WebGL2RenderingContext = function WebGL2RenderingContext() {};
      return wireScene(vg, seams);
    },
    /** One draw at `seconds`, `dt` after the last. */
    draw: (dt, seconds) => seen.loop.draw(dt, seconds),
  };
}

/** A renderer and layers that note what they were asked, in place of the vendored three. `clock`
 * (`{ now }`, ms) is moved by `cost.ms` at each draw; `gate` holds the renderer back until it opens. */
export function fakes({ tier = 'webgl2', fail = false, clock = null, gate = null } = {}) {
  const log = { sizes: [], updates: [], draws: 0, builds: [], disposed: 0, reads: 0, audio: [], made: [], options: [] };
  const cost = { ms: 0 };
  const gpu = {
    tier,
    caps: { tier, timestamps: false },
    size: (w, h) => log.sizes.push([w, h]),
    target: () => ({ width: 160, height: 100 }),
    dispose: () => { log.disposed++; },
  };
  const sum = (list) => (list ? Array.from(list).reduce((a, c) => a + c, 0) : 0);
  return {
    log,
    cost,
    gpu,
    seams: {
      createGpu: async () => {
        if (gate) await gate;
        if (fail) throw new Error('no context');
        return gpu;
      },
      makeLayers: (_, options = {}) => {
        const layers = {
          seed: options.seed ?? 0,
          ctx: { audio: { set: (audio) => log.audio.push(audio) }, u: { baseA: { set() {} }, baseB: { set() {} } } },
          update: (frame) => log.updates.push(frame),
          draw: () => { log.draws++; if (clock) clock.now += cost.ms; },
          refit: () => { log.refits = (log.refits ?? 0) + 1; },
          build: (seed) => { layers.seed = seed; log.builds.push(seed); },
          readStats: async () => { log.reads++; return { lit: 1, sum: sum(log.audio.at(-1)?.left) }; },
          dispose: () => { log.disposed++; },
        };
        log.made.push(options.seed ?? 0);
        log.options.push(options);
        return layers;
      },
    },
  };
}
