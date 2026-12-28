/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The page the Sound popup's harnesses run on, not a harness itself: the real core over a jsdom
// page with one device, `A`, and the computer beside it. The daemon is the page's `fetch`; each
// harness says what it answers on the computer's paths.
import { page } from './dom.mjs';
import { createCore } from '../../../bins/svolderd/web/core/core.js';
import { SOUND } from '../../../bins/svolderd/web/core/popups/listed.js';

class FakeSource {
  addEventListener() {}

  close() {}
}
const BODY = '<div id="frame"><button id="fx-button">Menu</button></div>'
  + '<div id="theme"><button id="knob">Volume</button></div><div id="toasts"></div>';
const link = (on) => (on ? { word: 'connected', state: 'on' } : { word: 'not connected', state: 'off' });
const FLAT = new Array(181).fill(0);
const deviceModel = (name, mode) => ({
  name, url: encodeURIComponent(name), link: link(true), volume: null, controls: [], meters: null,
  tone: { response: FLAT, mode },
  presets: { status: { lead: '', name: null, tail: '' }, editable: true, recall: true, note: null, rows: [] },
});

/**
 * `daemon` keeps every call as `{ path, body }` in `daemon.calls`. `setup(p)` puts the harness's
 * frames or timers on the page before the core starts. A call for a device's model is answered
 * here; every other goes to `serve(call, reply, init, reject)`, and `reply(status, body)` answers
 * it. `computerNow` is the computer's model (`null`: the page has no computer), `viewer` what is
 * laid over a signed-in writer, `dac` the device's tone mode, `rounds` the tasks `calm` waits for,
 * `home` the tab `open` goes to and `path` the one `sent` reads.
 */
export function popupRig({
  daemon, serve, setup, computerNow, viewer = {}, dac = 'eq', rounds = 10, home, path: own,
}) {
  const p = page(BODY, { url: 'http://svolder.test/?device=A' });
  globalThis.window = p.window;
  globalThis.document = p.document;
  globalThis.AbortController = p.window.AbortController;
  Object.defineProperty(p.document, 'visibilityState', { value: 'visible' });
  p.window.EventSource = FakeSource;
  p.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  setup(p);
  p.window.fetch = (path, init = {}) => new Promise((resolve, reject) => {
    const reply = (status, body) => resolve({ status, ok: status < 400, json: async () => body });
    const body = init.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    const call = { path, body };
    daemon.calls.push(call);
    const model = /^api\/v1\/devices\/([^/]+)\/model/.exec(path);
    if (model) {
      reply(200, { device: deviceModel(decodeURIComponent(model[1]), dac) });
      return;
    }
    serve(call, reply, init, reject);
  });
  globalThis.fetch = (...args) => p.window.fetch(...args);
  globalThis.location = { assign: () => {} };
  const core = createCore({
    page: {
      v: 1, viewer: { signed_in: true, guest: false, writes: true, read_only: null, ...viewer },
      fleet: { devices: [{ url: 'A', name: 'A', link: link(true) }], hops: [] },
      shown: 'A', device: deviceModel('A', dac), followed: {}, card: null,
      host: computerNow ? { track: null, route: null, computer: computerNow() } : null, strip: null,
    },
    themes: [],
    window: p.window,
  });
  core.stream.open();
  const $ = (id) => p.document.getElementById(id);
  const calm = async () => { for (let i = 0; i < rounds; i++) await p.settle(); };
  const open = async (to = home) => {
    $('knob').focus();
    core.router.open(SOUND, to);
    await calm();
  };
  const click = async (id) => { $(id).click(); await calm(); };
  /** The stream tells the page the computer's model as the daemon holds it now. */
  const stream = async () => {
    core.model.emit('host', { ...core.model.page().host, computer: computerNow() });
    await calm();
  };
  const calls = (path) => daemon.calls.filter((c) => c.path === path);
  return {
    ...p, core, daemon, $, calm, open, click, stream, calls, sent: () => calls(own).map((c) => c.body),
    words: (id) => ($(id)?.textContent ?? '').replace(/\s+/g, ' ').trim(),
  };
}

/** For `setup`: a frame is the next task of the page. */
export const framesAsTasks = (p) => {
  globalThis.requestAnimationFrame = (fn) => p.window.setTimeout(fn, 0);
};

/**
 * For `setup`: the timers of `p` that run for one of `held` ms (a stepper's hold and its repeat)
 * are the case's own, kept in the list this returns; the rest run as they are.
 */
export function heldTimers(p, held) {
  const timers = [];
  const realSet = p.window.setTimeout.bind(p.window);
  const realClear = p.window.clearTimeout.bind(p.window);
  p.window.setTimeout = (fn, ms, ...rest) => {
    if (!held.includes(ms)) return realSet(fn, ms, ...rest);
    const timer = { fn, id: 5000 + timers.length, live: true, ms };
    timers.push(timer);
    return timer.id;
  };
  p.window.clearTimeout = (id) => {
    const timer = timers.find((one) => one.id === id);
    if (timer) timer.live = false;
    else realClear(id);
  };
  return timers;
}
