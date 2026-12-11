/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The Tube tab's part of the Sound popup: it reads the tube stage of the computer's model
// (`host.computer.eq.tube`, the daemon's own view in words) with what this viewer has asked laid
// over it, draws it (draw.js) into the popup's frame and writes the changes through the core's
// lane (`actions.computer.setTube`: one wire change at a time, in order). The view that comes
// back is the truth: an answer of a write and an update of the stream may come in either order,
// and what is shown is the model's as soon as the writes have settled.
//
// A slider sends at most one request for each animation frame while it is dragged (the knobs
// moved in that frame are one request, the newest value of each wins; the daemon coalesces what
// it plays to its own 50 ms tick) and one more at its end. A key on a slider is one request. The
// page does not draw the sliders again while one is in the hand, only the numbers beside them. The
// tube number is a text field: Enter or leaving it sets it (a number that is not a whole number
// inside the range is refused in the tab's words and the shown number comes back). A redraw keeps
// what is typed in it, focused or not; Escape puts the shown number back only from an edit (else
// it closes the popup). A redraw that comes while the primary button is down on a control of the
// frame waits for the click (or the release, a cancel, the window losing focus), so the control the
// click lands on is still there. The menus are the core's lists (list.js). The two folds keep the
// open state the page shows across redraws (it is read from the page before each one). A refusal
// is shown in the tab's own words until the next change; the values go back to what the daemon
// holds.
//
// The part draws only while it is the tab shown (`frame` is the Sound popup's view of it, which
// swallows what the other tabs draw), and holds nothing the page does not: it follows the model
// and the core's events while open.

import { openList } from '../../list.js';
import {
  IDS, WORDS, bloomWords, curveD, knobId, loadWords, markLeft, options, pageHtml, readNumber,
  shownView, switchHtml, valueAt, valueId, valueWords,
} from './draw.js';

/** The id of the slot the page is put in. */
export const SLOT = 'popup-sound-tb-slot';

/** Put each mark of `root` where its `data-at` says (the property of an element's own style is
 * the one way a page with no inline styles places one). The frame's `put` ignores a `style`. */
function placeMarks(root) {
  for (const mark of root.querySelectorAll('.fpt-mid[data-at]')) {
    mark.style.left = markLeft(Number(mark.dataset.at));
  }
}

/** The Tube part: `{ show(), hide(), onKey(event) }` over `core`, drawn into
 * `frame` (the tab's view of the popup's frame: `draw`, `put`, `el`, `name`). */
export function wire({ core, frame, view: window = frame.el.ownerDocument.defaultView }) {
  const doc = frame.el.ownerDocument;
  const store = core.model;
  const actions = core.actions.computer;
  let open = false;
  let refusal = null;
  let pick = null;
  let stopping = new AbortController();
  let offs = [];
  const folds = { load: false, imperf: false };
  /** The knob values a drag has not sent yet, and the frame that will send them. */
  let waiting = {};
  let frameId = null;
  /** Whether the page is being drawn again (a field that leaves with its place is not a field
   * left). */
  let redrawing = false;
  /** Whether the primary button is down on a button, a summary or a field of the frame (not a
   * slider), and whether a redraw waits for it. */
  let held = false;
  let stale = false;
  /** Whether a slider is in the hand. */
  let pressing = false;
  let dragging = false;

  const computerNow = () => store.page().host?.computer ?? null;
  const tbNow = () => computerNow()?.eq?.tube ?? null;
  const shown = () => shownView(tbNow(), actions.tubeAsked());
  const inner = () => pageHtml({
    tb: shown(), refusal, computer: computerNow() !== null, folds,
  });
  const slot = () => `<div id="${SLOT}">${inner()}</div>`;
  /** Whether the header has its switch: it does with a tube stage in view. */
  let headed = false;

  function draw() {
    const tb = shown();
    headed = Boolean(tb);
    frame.draw({ page: 'tube', body: slot(), head: switchHtml(tb) });
    placeMarks(doc);
  }

  /** The folds' open state as the page has it (a fold's `toggle` comes after its click, a task
   * later, and a redraw may come first). */
  function readFolds() {
    const load = doc.getElementById(IDS.loadFold);
    const imperf = doc.getElementById(IDS.imperfFold);
    if (load) folds.load = load.open;
    if (imperf) folds.imperf = imperf.open;
  }

  /** Draw what changed, in its places: the page keeps its controls (and the focus) when it can. */
  function refresh() {
    if (!open) return;
    if (held) {
      // a press on a control is under way: drawing now would replace the control before its click
      stale = true;
      return;
    }
    readFolds();
    const tb = shown();
    if (Boolean(tb) !== headed) {
      draw();
      return;
    }
    if (dragging && tb) {
      // the slider stays in the hand: the numbers beside the sliders and the bloom follow
      for (const name of Object.keys(tb.values)) {
        const text = doc.getElementById(valueId(name));
        if (text) text.textContent = valueWords(tb, name, tb.values[name]);
      }
      const bloom = doc.getElementById(IDS.bloom);
      if (bloom) bloom.textContent = bloomWords(tb);
      const sum = doc.getElementById(`${IDS.bloom}-sum`);
      if (sum) sum.textContent = loadWords(tb);
      const line = doc.getElementById(IDS.curveLine);
      const curve = curveD(tb);
      if (line && curve) line.setAttribute('d', curve);
    } else {
      // what is typed in the tube number's field (a text that differs from what its markup says)
      // stays through the redraw; a field with nothing typed shows the host's number
      const field = doc.getElementById(IDS.number);
      const typing = field && field.value !== field.defaultValue
        ? { text: field.value, from: field.selectionStart, to: field.selectionEnd,
          focused: doc.activeElement === field } : null;
      redrawing = true;
      frame.put(SLOT, inner());
      redrawing = false;
      placeMarks(doc);
      const back = typing && doc.getElementById(IDS.number);
      if (back && back !== field) {
        back.value = typing.text;
        if (typing.focused) back.setSelectionRange(typing.from, typing.to);
      }
    }
    frame.put(`popup-${frame.name}-head`, switchHtml(tb));
  }

  /** The shown tube number in its field, in place of what was typed. */
  function putNumberBack() {
    const field = doc.getElementById(IDS.number);
    const tb = shown();
    if (field && tb) field.value = String(tb.values.number);
  }

  /** The typed tube number: asked for when it is a number the stage takes and not the one shown,
   * refused in words otherwise (the shown number comes back). */
  function commitNumber(field) {
    const tb = shown();
    if (!tb) return;
    const text = field.value.trim();
    if (text === String(tb.values.number)) return;
    const read = readNumber(tb, text);
    if (read.why) {
      // drawn without the words first, so the same words again are announced again
      refusal = null;
      putNumberBack();
      refresh();
      refusal = read.why;
      refresh();
      return;
    }
    send({ kind: 'number', n: read.n });
  }

  /** Ask for `change`; the page shows it at once, a refusal shows its words. */
  function send(change) {
    refusal = null;
    const sent = actions.setTube(change);
    sent.then((answer) => {
      if (!open) return;
      if (answer?.ok) refusal = null;
      else if (change.kind === 'number') putNumberBack();
      refresh();
    });
    return sent;
  }

  /** Send the knobs moved since the last frame, as one request. */
  function flush() {
    if (frameId !== null) window.cancelAnimationFrame(frameId);
    frameId = null;
    const values = waiting;
    waiting = {};
    if (Object.keys(values).length > 0) send({ kind: 'knobs', values });
  }

  /** The knob `name` moved to `value`: it goes with the next frame's request. */
  function moved(name, value) {
    waiting = { ...waiting, [name]: value };
    if (frameId === null) frameId = window.requestAnimationFrame(flush);
  }

  function menu(opener, kind) {
    const tb = shown();
    if (!tb || pick) return;
    const lists = {
      voicing: [WORDS.voicingLabel, tb.voicings, (word) => ({ kind: 'voicing', word })],
      preset: [WORDS.presetLabel, tb.presets, (word) => ({ kind: 'preset', word })],
      tube: [WORDS.tubesLabel, tb.tubes, (word) => ({ kind: 'tube_type', word })],
      'load-preset': [WORDS.loadPresetLabel, tb.load_presets, (word) => ({ kind: 'preset', word })],
    };
    const [label, list, change] = lists[kind];
    pick = openList({
      opener,
      label,
      signal: stopping.signal,
      options: options(list),
      choose: (value) => {
        send(change(value));
        doc.getElementById(opener.id)?.focus({ preventScroll: true });
      },
      onClose: () => { pick = null; },
    });
  }

  /** The value a slider stands at, for the knob it moves. */
  const valueOf = (slider) => valueAt(shown(), slider.dataset.knob, Number(slider.value));

  const isKnob = (target) => open && target?.dataset?.knob !== undefined && target.type === 'range';

  frame.el.addEventListener('pointerdown', (event) => {
    if (isKnob(event.target)) pressing = true;
    else if (open && event.button === 0 && event.target.closest?.('button, summary, input')) {
      held = true;
    }
  });

  /** End the hold and draw what waited. */
  const letGo = () => {
    held = false;
    if (!stale) return;
    stale = false;
    refresh();
  };
  // the release of a mouse is followed by its click in the same task, a tap's click may come later:
  // the release, a cancel and the click (before its handlers) each end the hold a task later, so a
  // control is never drawn away under its own click; a blur and a hidden page end it at once
  const letGoLater = () => {
    if (held) window.setTimeout(letGo, 0);
  };
  doc.addEventListener('pointerup', letGoLater);
  doc.addEventListener('pointercancel', letGoLater);
  frame.el.addEventListener('click', letGoLater, true);
  window.addEventListener('blur', letGo);
  doc.addEventListener('visibilitychange', () => {
    if (doc.hidden) letGo();
  });

  frame.el.addEventListener('input', (event) => {
    const slider = event.target;
    if (!isKnob(slider)) return;
    const name = slider.dataset.knob;
    const value = valueOf(slider);
    const text = doc.getElementById(valueId(name));
    if (text) text.textContent = valueWords(shown(), name, value);
    slider.setAttribute('aria-valuetext', valueWords(shown(), name, value));
    if (pressing) {
      dragging = true;
      moved(name, value);
    }
  });

  frame.el.addEventListener('change', (event) => {
    const slider = event.target;
    if (!isKnob(slider)) return;
    dragging = false;
    moved(slider.dataset.knob, valueOf(slider));
    flush();
  });

  const isNumber = (target) => open && target?.id === IDS.number;

  frame.el.addEventListener('change', (event) => {
    if (isNumber(event.target)) commitNumber(event.target);
  });

  // leaving the field sets the number (a script that sets a value fires no `change`)
  frame.el.addEventListener('focusout', (event) => {
    if (!redrawing && isNumber(event.target) && event.target.value !== event.target.defaultValue) {
      commitNumber(event.target);
    }
  });

  frame.el.addEventListener('toggle', (event) => {
    if (event.target.id === IDS.loadFold) folds.load = event.target.open;
    else if (event.target.id === IDS.imperfFold) folds.imperf = event.target.open;
  }, true);

  frame.el.addEventListener('click', (event) => {
    if (!open) return;
    const button = event.target.closest?.('button');
    if (!button || !frame.el.contains(button)) return;
    const tb = shown();
    switch (button.dataset.act) {
      case 'on': if (tb) send({ kind: tb.on ? 'off' : 'on' }); break;
      case 'roll': send({ kind: 'roll' }); break;
      case 'reset': send({ kind: 'reset' }); break;
      case 'follow': if (tb) send({ kind: 'drive_follows_volume', on: !tb.drive_follows_volume }); break;
      case 'voicing':
      case 'preset':
      case 'tube':
      case 'load-preset': menu(button, button.dataset.act); break;
      default: break;
    }
  });

  // a slider let go anywhere ends its drag, whether or not a `change` follows (a cancelled one)
  const stopDrag = () => {
    pressing = false;
    if (!dragging) return;
    window.setTimeout(() => {
      dragging = false;
      refresh();
    }, 0);
  };

  return {
    show() {
      if (!open) {
        open = true;
        stopping = new AbortController();
        offs = [
          store.on('model', refresh), store.on('host', refresh), core.computer.on(() => refresh()),
          actions.onTubeRefusal((why) => {
            refusal = why;
            refresh();
          }),
        ];
        for (const type of ['pointerup', 'pointercancel']) {
          window.addEventListener(type, stopDrag, true);
        }
      }
      refusal = null;
      draw();
    },
    hide() {
      if (!open) return;
      open = false;
      stopping.abort();
      for (const stop of offs) stop();
      offs = [];
      for (const type of ['pointerup', 'pointercancel']) {
        window.removeEventListener(type, stopDrag, true);
      }
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      frameId = null;
      waiting = {};
      pressing = false;
      dragging = false;
      held = false;
      stale = false;
      pick = null;
      refusal = null;
    },
    onKey(event) {
      // the tube number's own keys (the stack hands every key here, none reaches a listener)
      if (isNumber(event.target)) {
        if (event.key === 'Enter') {
          event.preventDefault();
          commitNumber(event.target);
          return true;
        }
        if (event.key === 'Escape' && event.target.value !== event.target.defaultValue) {
          // an Escape of a field holding an edit is the field's: the popup stays
          putNumberBack();
          return true;
        }
      }
      return Boolean(pick?.key(event));
    },
  };
}
