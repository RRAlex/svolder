/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The test driver of the theme Paper, which the contract and completeness checks drive (see the
// checks' README; core/contract.js lists what they ask for). It does what a person does on Paper's
// own sheet: it scrolls to a written word or a scale, then taps the word, presses a key on the
// needle or picks an option of the paper list a word opens (`operate`), and reads the words the
// sheet shows for it (`shown`). It never calls an action of the core itself: a write the check
// sees went through Paper's own handlers.
//
//   reach(target) -> boolean            scrolls to it and says whether it is drawn
//   operate(target, change) -> void     { step: ±1 } | { raw } | { value } | { on } | { apply } |
//                                       { recall } | { save } | { side } (the switch) | {}
//   shown(target) -> string | null      the words shown for a control, or for a fact by its label
//   state() -> { lost, waiting, resting, toasts }
//   linkWords() -> string | null        the words drawn beside the shown device's name that tell its link
//                                       state (null when none are drawn)

import {
  controlIn, createHands, flip, insist, inView, key, one, q, settle, stateOf, tap,
} from '../../core/driver-hands.js';

/** The core Paper was given, `null` until Paper is mounted (paper.js fills it). */
export const bound = { core: null };

/** The device the sheet shows. */
const device = () => bound.core.model.device();

/** What a control key stands for in the shown device's model. */
const controlOf = (name) => controlIn(device(), name);

/** The element a target of the computer's side is, as the sheet draws it, or nothing. */
function findComputer(target) {
  const n = q(target.n);
  switch (target.computer) {
    case 'flip': return one(`[data-act="side"][data-side="${bound.core.computer.kept() === 'computer' ? 'dac' : 'computer'}"]`)
      ?? one('[data-act="side"]');
    case 'volume': return one('#p-needle');
    case 'mute': return one('[data-act="c-mute"]');
    case 'mode': return one('[data-act="c-mode"][aria-pressed="true"]') ?? one('[data-act="c-mode"]');
    case 'bypass': return one('[data-act="c-bypass"]');
    case 'add': return one('[data-act="c-add"]');
    case 'point': return target.param === 'type' ? one(`[data-act="c-type"][data-n="${n}"]`)
      : one(`.p-cell[data-n="${n}"][data-param="${q(target.param)}"]`);
    case 'remove': return one(`[data-act="c-remove"][data-n="${n}"]`);
    case 'preset': return one(`[data-act="c-preset"][data-name="${q(target.name)}"]`);
    default: return null;
  }
}

/** The element a target is, as the sheet draws it, or nothing. */
function find(target) {
  if (target === 'Cover') return one('#p-playing .p-cover img');
  // the device's facts are the Devices popup's, drawn by the core: the core's driver answers them
  if (typeof target === 'string') return null;
  if ('computer' in target) return findComputer(target);
  if ('control' in target) {
    const key = q(target.control);
    switch (controlOf(target.control)?.kind) {
      case 'volume': return one('#p-needle');
      case 'mute': return one('[data-act="mute"]');
      case 'power': return one('[data-act="power"]');
      case 'choice': return one(`[data-act="choice"][data-key="${key}"]`)
        ?? one(`[data-act="choice-list"][data-key="${key}"]`);
      case 'toggle': return one(`[data-act="toggle"][data-key="${key}"]`);
      case 'slider': return one(`.p-scale[role="slider"][data-key="${key}"]`);
      // a readout of the controls is a line; one of the power part is a note in the margin
      case 'readout': return one(`[data-readout="${key}"]`)
        ?? one(`.pn[data-note="power-${key}"]`);
      default: return null;
    }
  }
  if ('band' in target) {
    return one(`[data-act="band"][data-band="${q(target.band)}"][data-param="${q(target.param)}"]`);
  }
  if ('mode' in target) return one('[data-act="mode-list"]');
  if ('loudness' in target) return one('[data-act="loudness"]');
  if ('preset' in target) return one(`[data-act="preset"][data-name="${q(target.preset)}"]`);
  if ('slot' in target) return one(`[data-act="slot"][data-slot="${q(target.slot)}"]`);
  if ('setting' in target) return one(`[data-act="setting"][data-name="${q(target.setting)}"]`);
  if ('transport' in target) {
    return one(`[data-act="transport"][data-button="${q(target.transport)}"]`);
  }
  return null;
}

/** The words a margin note shows for the readout `control`: the note writes the readout's label,
 * a colon and its words (notes.js), and the words are what the sheet says of it. */
function noteWords(note, control) {
  const text = note.textContent.trim();
  const label = `${String(control.label).toLowerCase()}: `;
  return text.startsWith(label) ? text.slice(label.length) : text;
}

const hands = createHands({
  core: () => bound.core,
  find,
  deviceOf: device,
  option: '.plist .p-opt',
  ask: '.p-askbox',
});

/** Operate a target of the computer's side as a hand does. A cell is typed into (`value`) or
 * stepped (`step`); the type is chosen from its list; the volume is moved by the keys on its
 * needle or by its written words. */
async function operateComputer(target, change) {
  const core = bound.core;
  if (target.computer === 'flip') {
    const side = change.side === 'dac' ? 'dac' : 'computer';
    tap(one(`[data-act="side"][data-side="${side}"]`));
    await settle();
    return;
  }
  const element = find(target);
  if (!element) throw new Error(`nothing to operate for ${JSON.stringify(target)}`);
  if (target.computer === 'volume') {
    if ('raw' in change) await hands.toward(target, change.raw);
    else tap(one(change.step < 0 ? '#p-cdown' : '#p-cup'));
  } else if (target.computer === 'mute') {
    const muted = Boolean(core.computer.volumeOf(core.model.page())?.muted);
    if (!('on' in change) || muted !== change.on) tap(element);
  } else if (target.computer === 'bypass') {
    flip(element, change);
  } else if (target.computer === 'mode') {
    const mode = change.mode ?? (change.on === false ? 'off' : 'eq');
    tap(one(`[data-act="c-mode"][data-mode="${q(mode)}"]`));
  } else if (target.computer === 'point' && target.param === 'type') {
    await hands.pick(element, change.value);
  } else if (target.computer === 'point') {
    element.focus({ preventScroll: true });
    if ('value' in change) {
      element.value = String(change.value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      key(element, change.step < 0 ? 'ArrowDown' : 'ArrowUp');
    }
  } else {
    tap(element);
  }
  await settle();
}

export const driver = {
  reach: (target) => insist(() => inView(() => find(target))),

  operate: (target, change = {}) => ('computer' in target
    ? operateComputer(target, change) : hands.operate(target, change)),

  shown(target) {
    const element = find(target);
    if (!element) return null;
    if (target === 'Cover') return element.getAttribute('src');
    if ('computer' in target) {
      if (target.computer === 'volume') return one('#p-volume-text')?.textContent || one('.p-num')?.textContent || null;
      if (target.computer === 'point' && target.param !== 'type') return element.value;
      if (target.computer === 'bypass') return element.getAttribute('aria-pressed') === 'true' ? 'on' : 'off';
      return element.textContent.trim();
    }
    if ('control' in target) {
      const kind = controlOf(target.control)?.kind;
      if (kind === 'volume') return one('#p-volume-text')?.textContent ?? null;
      if (kind === 'slider') {
        return element.closest('.p-row')?.querySelector('.p-line .p-w, .p-line .p-val')
          ?.textContent ?? null;
      }
      if (kind === 'choice') {
        const now = [...document.querySelectorAll(
          `[data-act="choice"][data-key="${q(target.control)}"].on`)][0];
        return (now ?? element).textContent;
      }
      if (kind === 'readout' && element.matches('.pn')) {
        return noteWords(element, controlOf(target.control).control);
      }
      return element.textContent.trim();
    }
    if ('band' in target) return element.closest('td').querySelector('.p-val')?.textContent ?? null;
    if ('loudness' in target) return one('.p-strength .p-val')?.textContent ?? null;
    return element.textContent.trim();
  },

  linkWords() {
    return one('#p-title .p-sub')?.textContent.trim() || null;
  },

  state: () => stateOf(bound.core, Boolean(one('#p-card .p-card'))),
};
