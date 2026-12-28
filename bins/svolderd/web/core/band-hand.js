/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The hand on a device's EQ bands, for every theme that draws them, in two parts, and the
// place of the words beside a held point (`placeLabel`):
//   createBandDrags({ core, signal })
//                      the drags of the bands, one after another: what each holds, which one has the
//                      pointer, and when the last write of one is answered (core/tone-drag.js does the
//                      gesture and the writes)
//   wireBandGraph({ … })
//                      the hands on a graph with a point for each band: a press near a point grabs it
//                      and a drag puts its frequency and gain where the pointer goes, the wheel over a
//                      point steps its Q, and the arrow keys on a focused point step its frequency
//                      (left, right) and its gain (down, up)
// Every write goes through `core.actions`, to the device that was shown when the drag began.

import { POINT_KEYS } from './point-drag.js';
import {
  BAND_PARAM, REACH, bandSteps, bandWriter, createDrag, grab, labelAt, wheelSteps,
} from './tone-drag.js';

/** Put the words `label` of a held point beside it: above the point `at` (px) and inside the plot of
 * the size `plot` (`{ width, height }`). */
export function placeLabel(label, at, { width, height }) {
  const size = { width: label.offsetWidth, height: label.offsetHeight };
  const spot = labelAt(at, { width, height }, size);
  label.style.left = `${spot.x.toFixed(1)}px`;
  label.style.top = `${spot.y.toFixed(1)}px`;
}

/** The drags of the shown device's bands until `signal` aborts. */
export function createBandDrags({ core, signal }) {
  const store = core.model;
  /** The drags begun and not finished, oldest first (their writes are waited for in turn). */
  const pending = [];
  /** The raw steps each band last held, by a drag that has not settled. */
  const heldRaws = new Map();
  let active = null;

  return {
    heldRaws,

    /** The drag the hand has now, null when none. */
    get active() { return active; },

    /** Whether `band` can be dragged: every step of it is read, or a drag before holds it. */
    readable: (band) => heldRaws.has(band)
      || (store.part('tone').readings?.bands?.[band - 1] ?? []).every(Number.isInteger),

    /**
     * Begin a drag of `band` (`gesture`, `press`, `plot`, `steps` and `map` are `createDrag`'s) and
     * return its entry `{ band, pointer, start, drag }`. `el` captures `pointer` until the drag ends;
     * none is captured when it is null (the fingers of a pinch are read from the touches). `on` hears
     * `held(raws)`, `answer(param, text)`, `ended(entry)` when the hand lets go, and `settled(last)` once
     * every write is answered (`last`: no other drag is unsettled), but not after a switch.
     */
    begin(band, {
      gesture = 'move', press, plot, steps, map, pointer, el, on,
    }) {
      const device = store.shown();
      const read = store.part('tone').readings.bands[band - 1];
      const start = heldRaws.get(band) ?? { f: read[0], g: read[1], q: read[2] };
      const entry = {
        band, pointer, start, drag: null,
      };
      entry.drag = createDrag({
        band,
        gesture,
        start,
        press,
        plot,
        steps,
        map,
        write: bandWriter({
          actions: core.actions,
          band,
          device,
          before: () => pending.slice(0, pending.indexOf(entry)).map((p) => p.drag.settled),
          aborted: () => signal.aborted,
        }),
        on: {
          held: (raws) => {
            heldRaws.set(band, raws);
            on.held(raws);
          },
          answer: (param, text) => on.answer?.(param, text),
          toast: (words) => core.frame.toast(words),
          ended: () => {
            if (active === entry) active = null;
            try {
              if (pointer !== null) el.releasePointerCapture(pointer);
            } catch {
              // already let go
            }
            on.ended?.(entry);
            Promise.all(pending.map((p) => p.drag.settled)).then(() => {
              // A switch has reset the holds and forgotten the drag: nothing is left to give back.
              if (entry.switched) return;
              pending.splice(pending.indexOf(entry), 1);
              if (pending.length === 0) heldRaws.clear();
              on.settled(pending.length === 0);
            });
          },
        },
      });
      pending.push(entry);
      active = entry;
      try {
        if (pointer !== null) el.setPointerCapture(pointer);
      } catch {
        // without capture the drag still ends on the cancel
      }
      return entry;
    },

    /** Another device is shown: every drag ends where it is and writes nothing more. Returns how many
     * there were. */
    leave() {
      const ending = pending.splice(0);
      heldRaws.clear();
      active = null;
      for (const entry of ending) {
        entry.switched = true;
        entry.drag.cancel('switch');
      }
      return ending.length;
    },

    /** The stream is lost: what is left of a drag writes nothing more. */
    lost() {
      for (const entry of pending) entry.drag.cancel('lost');
    },
  };
}

/**
 * Wire the band graph of a theme until `signal` aborts. `box` is the section it is drawn in, which
 * `keep` (its `keeper`) holds from the press until every write of a drag is answered, so what comes
 * from elsewhere is drawn from the newest model after the release; meanwhile the graph is drawn here,
 * from the values the drag asks for. `graph` and `point` are the selectors of the plot and of a point,
 * which carries an id, `data-band` and its place as fractions (`data-x`, `data-y`). `heldGraph(tone, steps,
 * band, raws)` works out the graph with a band held, `curve(graph, held)` puts its curve in, `place(graph)`
 * its marks; `label` is the class of the words beside the held point and `words(band, hz, db)` the
 * point's own. `usable()` says whether the graph is a device's now; `refuse()` says why a viewer who may
 * not write cannot; `answer(band, param, text)` and `ended(entry)` hear a drag. Returns `{ drags,
 * pointsIn, begin }` for a gesture of the theme's own.
 */
export function wireBandGraph({
  core, live, keep, refuse, signal, box, graph: graphAt, point: pointAt, label: labelClass,
  heldGraph, curve, place, words, usable = () => true, answer, ended,
}) {
  const store = core.model;
  const drags = createBandDrags({ core, signal });
  const inert = () => Boolean(store.device()?.inert);
  const spotOf = (event, rect) => ({ x: event.clientX - rect.left, y: event.clientY - rect.top });
  let rest = 0;

  /** The points on the drawn graph in px, from where they stand. */
  function pointsIn(graph, rect) {
    return [...graph.querySelectorAll(`${pointAt}[data-band]`)].map((p) => ({
      band: Number(p.dataset.band),
      x: Number(p.dataset.x) * rect.width,
      y: Number(p.dataset.y) * rect.height,
    }));
  }

  /** The drag's words beside its point: `40.0 Hz, +3.10 dB`, above it and inside the plot. */
  function say(graph, rect, text, at) {
    let label = graph.querySelector(`.${labelClass}`);
    if (!label) {
      label = graph.ownerDocument.createElement('span');
      label.className = labelClass;
      label.setAttribute('aria-hidden', 'true');
      graph.append(label);
    }
    label.textContent = text;
    placeLabel(label, { x: at.x * rect.width, y: at.y * rect.height }, rect);
  }

  /** The graph drawn from the held values of `band`: the curve, the point, its words. */
  function draw(graph, rect, band, raws) {
    const tone = store.part('tone');
    const steps = store.device()?.tone_steps;
    const held = tone && steps ? heldGraph(tone, steps, band, raws) : null;
    if (!held) return;
    curve(graph, held);
    const hz = steps.bands[band - 1].f[raws.f][1];
    const db = steps.gain[raws.g][1];
    const point = graph.querySelector(`${pointAt}[data-band="${band}"]`);
    point.dataset.x = held.point.x.toFixed(5);
    point.dataset.y = held.point.y.toFixed(5);
    point.setAttribute('aria-valuenow', String(raws.g));
    point.setAttribute('aria-valuetext', db);
    point.setAttribute('aria-label', words(band, hz, db));
    place(graph);
    say(graph, rect, `${hz}, ${db}`, held.point);
  }

  /** Begin dragging `band` on `graph` (`rect` in the window): a `move` from `press`, or a `pinch` from
   * the fingers' distance (`pointer` null). */
  function begin(graph, band, rect, { gesture, press, pointer }) {
    const { id } = graph.querySelector(`${pointAt}[data-band="${band}"]`);
    const entry = drags.begin(band, {
      gesture,
      press,
      pointer,
      el: graph,
      plot: { width: rect.width, height: rect.height },
      steps: bandSteps(store.device().tone_steps, band),
      on: {
        held: (raws) => {
          const now = box.querySelector(graphAt);
          if (now) draw(now, now.getBoundingClientRect(), band, raws);
        },
        answer: (param, text) => answer?.(band, param, text),
        ended,
        settled: () => {
          keep.drop();
          box.querySelector(`#${id}`)?.focus({ preventScroll: true });
        },
      },
    });
    keep.take();
    return entry;
  }

  box.addEventListener('pointerdown', (event) => {
    if (drags.active || !event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const graph = event.target.closest?.(graphAt);
    if (!graph || !store.part('tone')?.readings || !usable()) return;
    // A touch grabs only from a point's own area (which keeps `touch-action: none`): a touch beside
    // it is the page's scroll, which the browser must not take half-way through a drag.
    if (event.pointerType === 'touch' && !event.target.closest(pointAt)) return;
    const rect = graph.getBoundingClientRect();
    const press = spotOf(event, rect);
    const reach = event.pointerType === 'touch' ? REACH.touch : REACH.mouse;
    const band = grab(pointsIn(graph, rect), press, { reach });
    if (band === null) return;
    event.preventDefault();
    if (inert()) {
      refuse();
      return;
    }
    if (drags.readable(band)) begin(graph, band, rect, { gesture: 'move', press, pointer: event.pointerId });
  }, { signal });

  const follow = (event) => {
    const rect = box.querySelector(graphAt)?.getBoundingClientRect();
    if (rect) drags.active.drag.move(spotOf(event, rect));
  };
  box.addEventListener('pointermove', (event) => {
    if (drags.active && event.pointerId === drags.active.pointer) follow(event);
  }, { signal });
  const finish = (cancelled) => (event) => {
    if (!drags.active || event.pointerId !== drags.active.pointer) return;
    if (!cancelled) follow(event);
    drags.active.drag.release();
  };
  box.addEventListener('pointerup', finish(false), { signal });
  box.addEventListener('pointercancel', finish(true), { signal });
  box.addEventListener('lostpointercapture', finish(true), { signal });

  live.onSwitch(() => drags.leave());
  live.onReading('state', (state) => {
    if (state === 'lost') drags.lost();
  });

  // The arrow keys on a focused point step its frequency or its gain.
  box.addEventListener('keydown', (event) => {
    const point = event.target.closest?.(`${pointAt}[data-band]`);
    const move = POINT_KEYS[event.key];
    if (!point || !move || !usable() || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (drags.active) return;
    if (inert()) {
      refuse();
      return;
    }
    core.actions.setBand(Number(point.dataset.band), BAND_PARAM[move[0]], { step: move[1] },
      { device: store.shown() });
  }, { signal });

  // The wheel over a point steps its Q: up narrows the bell. Elsewhere it is the page's.
  box.addEventListener('wheel', (event) => {
    const point = event.target.closest?.(`${pointAt}[data-band]`);
    if (!point || drags.active || inert()) return;
    event.preventDefault();
    const got = wheelSteps(rest, event.deltaY, event.deltaMode);
    rest = got.rest;
    if (got.steps === 0) return;
    core.actions.setBand(Number(point.dataset.band), BAND_PARAM.q, { step: got.steps > 0 ? 1 : -1 },
      { device: store.shown() });
  }, { signal, passive: false });

  return { drags, pointsIn, begin };
}
