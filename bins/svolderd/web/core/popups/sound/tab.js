/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the wires of the Sound popup's tabs share: the shell of a tab that is about one stage of the
// computer's EQ (`soundTab`), the `−` and `+` buttons under the hand (`heldStepper`) and a slider in
// the hand (`heldSlider`). The markup they share is parts.js.

import { openList } from '../../list.js';

/** How long a press must last before it repeats, and how often it repeats (ms). */
export const HOLD_MS = 450;
export const REPEAT_MS = 90;

/** Whether `button` cannot be used now. */
export const isOff = (button) => button.getAttribute('aria-disabled') === 'true';

/**
 * A tab over `core` that draws into `frame` (its view of the popup's frame: `draw`, `put`, `el`,
 * `name`). It shows the view of the computer's EQ stage `stage` with what this viewer has asked laid
 * over it, follows the model and the core's events while it is the tab shown, and keeps the words of
 * a refusal until the next change.
 *
 *   slot                 the id of the slot the page is put in
 *   shownView, asked     the view with what `asked()` gives laid over it (draw.js)
 *   onRefusal(fn)        `fn(words)` hears each refusal; returns the way to stop
 *   html(view, { refusal, computer })  the page; `computer` says whether the computer is there
 *   head(view)           the switch in the popup's header
 *   press(button)        a click on one of the frame's buttons
 *   put(view)            puts what changed in its places (the page in its slot, when not given)
 *   drawn()              runs after the whole tab was drawn
 *   ready()              whether what changed may be drawn now
 *   hears()              what else is heard while the tab is shown: the ways to stop
 */
export function soundTab({
  core, frame, stage, slot, shownView, asked, onRefusal, html, head, press,
  put = null, drawn = () => {}, ready = () => true, hears = () => [],
}) {
  const doc = frame.el.ownerDocument;
  const window = doc.defaultView;
  const store = core.model;
  const releases = [];
  let open = false;
  let offs = [];
  /** Aborted as the tab goes: the open list and the listeners of the window end with it. */
  let stopping = null;
  let pick = null;
  /** Whether the header has its switch: it does with a view of the stage. */
  let headed = false;

  const computer = () => store.page().host?.computer ?? null;
  const view = () => shownView(computer()?.eq?.[stage] ?? null, asked());
  const page = () => html(view(), { refusal: tab.refusal, computer: computer() !== null });

  function draw() {
    const now = view();
    headed = Boolean(now);
    frame.draw({ page: stage, body: `<div id="${slot}">${page()}</div>`, head: head(now) });
    drawn();
  }

  /** Draw what changed, in its places: the page keeps its controls (and the focus) when it can. */
  function refresh() {
    if (!open || !ready()) return;
    const now = view();
    if (Boolean(now) !== headed) {
      draw();
      return;
    }
    if (put) put(now);
    else tab.putPage();
    frame.put(`popup-${frame.name}-head`, head(now));
  }

  frame.el.addEventListener('click', (event) => {
    if (!open) return;
    const button = event.target.closest?.('button');
    if (button && frame.el.contains(button)) press(button);
  });

  const tab = {
    /** The words of the last refusal, until the next change. */
    refusal: null,
    isOpen: () => open,
    computer,
    view,
    refresh,
    putPage: () => frame.put(slot, page()),

    /** Ask for a change with `ask()`, which gives its answer's promise: the page shows it at once and
     * again when it is answered; `refused(answer)` hears an answer that did not make it. */
    send(ask, refused = () => {}) {
      tab.refusal = null;
      ask().then((answer) => {
        if (!open || answer?.queued) return;
        if (answer?.ok) tab.refusal = null;
        else refused(answer);
        refresh();
      });
    },

    /** Open the list of `options` under the menu button `opener`, one list at a time; the focus goes
     * back to the button once `choose(value)` has run. */
    list({
      opener, label, options, choose,
    }) {
      if (pick) return;
      pick = openList({
        opener,
        label,
        signal: stopping.signal,
        options,
        choose: (value) => {
          choose(value);
          doc.getElementById(opener.id)?.focus({ preventScroll: true });
        },
        onClose: () => { pick = null; },
      });
    },
    /** A key for the open list: whether it took it. */
    listKey: (event) => Boolean(pick?.key(event)),

    /** `fn` hears a pointer let go or cancelled anywhere while the tab is shown, and with `blur` the
     * window losing the focus. */
    onRelease: (fn, { blur = false } = {}) => releases.push([fn, blur]),

    show() {
      if (open) {
        tab.refusal = null;
      } else {
        open = true;
        stopping = new AbortController();
        const { signal } = stopping;
        offs = [
          store.on('model', refresh), store.on('host', refresh), core.computer.on(() => refresh()),
          onRefusal((why) => {
            tab.refusal = why;
            refresh();
          }),
          ...hears(),
        ];
        for (const [fn, blur] of releases) {
          window.addEventListener('pointerup', fn, { capture: true, signal });
          window.addEventListener('pointercancel', fn, { capture: true, signal });
          if (blur) window.addEventListener('blur', fn, { signal });
        }
      }
      draw();
    },
    hide() {
      if (!open) return;
      open = false;
      stopping.abort();
      for (const stop of offs) stop();
      offs = [];
      pick = null;
      tab.refusal = null;
    },
  };
  return tab;
}

/**
 * The `−` and `+` buttons (parts.js's `stepButton`) of `tab`, drawn into `frame`: a press is one
 * step and one request (`done` true); a hold repeats after `HOLD_MS` every `REPEAT_MS` with `done`
 * false (heard, not saved) and ends with one more that is `done`, at the value reached.
 * `stepped(view, field, dir)` is the value a step asks for (draw.js), `send(fields, done)` asks for
 * it. `click(button)` takes a click on one of them and says whether it was one; `end()` ends the
 * hold.
 */
export function heldStepper({
  tab, frame, stepped, send,
}) {
  const window = frame.el.ownerDocument.defaultView;
  /** The button held: `{ field, dir, timer, repeating }`. */
  let hold = null;
  /** Whether the click that follows the end of a repeat is not a step of its own. */
  let spent = false;

  function step(field, dir, done) {
    const next = stepped(tab.view(), field, dir);
    if (next === null) return false;
    send({ [field]: next }, done);
    return true;
  }

  function end() {
    if (!hold) return;
    const ended = hold;
    hold = null;
    window.clearTimeout(ended.timer);
    if (!ended.repeating) return;
    // the repeat that ends asks for the value reached once more, as the last of the drag
    spent = true;
    window.setTimeout(() => { spent = false; }, 0);
    const value = tab.view()[ended.field];
    if (Number.isFinite(value)) send({ [ended.field]: value }, true);
  }

  function repeat() {
    if (!hold) return;
    hold.repeating = true;
    if (!step(hold.field, hold.dir, false)) {
      end();
      return;
    }
    hold.timer = window.setTimeout(repeat, REPEAT_MS);
  }

  frame.el.addEventListener('pointerdown', (event) => {
    const button = event.target.closest?.('.fpx-step');
    if (!tab.isOpen() || !button || event.button !== 0 || isOff(button)) return;
    end();
    hold = {
      field: button.dataset.field,
      dir: Number(button.dataset.dir),
      repeating: false,
      timer: window.setTimeout(repeat, HOLD_MS),
    };
  });
  tab.onRelease(() => end(), { blur: true });

  return {
    click(button) {
      if (!button.classList.contains('fpx-step')) return false;
      if (spent) spent = false;
      else if (!isOff(button)) step(button.dataset.field, Number(button.dataset.dir), true);
      return true;
    },
    end,
  };
}

/** A slider of `tab` in the hand: `pressing` while a pointer holds it (a key does not make a drag),
 * `dragging` once it has moved. Let go anywhere, its drag ends whether or not a `change` follows (a
 * cancelled one). */
export function heldSlider({ tab, frame }) {
  const window = frame.el.ownerDocument.defaultView;
  const slider = {
    pressing: false,
    dragging: false,
    drop() {
      slider.pressing = false;
      slider.dragging = false;
    },
  };
  tab.onRelease(() => {
    slider.pressing = false;
    if (!slider.dragging) return;
    window.setTimeout(() => {
      slider.dragging = false;
      tab.refresh();
    }, 0);
  });
  return slider;
}
