/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The test driver of the theme Signal, which the contract and completeness checks drive (see the
// checks' README; core/contract.js lists what they ask for). It does what a person does on
// Signal's page: it chooses the hop of the line that holds a control (the shown device's own, or a
// linked amp's), scrolls to the word, scale or chip, then taps it, presses a key
// on a scale or picks an option of the list a chip opens (`operate`), and reads the words the page
// shows for it (`shown`). It never calls an action of the core itself: a write the check sees went
// through Signal's own handlers.
//
//   reach(target) -> boolean            chooses its hop, scrolls to it, says whether it is drawn
//   operate(target, change) -> void     { step: ±1 } | { raw } | { value } | { on } | { apply } |
//                                       { recall } | { save } | { side } (the line's computer hop) | {}
//   shown(target) -> string | null      the words shown for a control, or the cover's address
//   state() -> { lost, waiting, resting, toasts }
//   linkWords() -> string | null        the words drawn beside the shown device's name that tell its link
//                                       state (null when none are drawn)

import {
  choose, controlIn, createHands, flip, insist, inView, one, q, settle, stateOf, stepTo, tap, typeIn,
} from '../../core/driver-hands.js';

/** The core Signal was given, `null` until Signal is mounted (signal.js fills it). It is the
 * driver's alone: Signal's own code reads the mount's scope. */
export const bound = { core: null };

/** The urls of the devices the line has, the shown one first. */
function deviceUrls() {
  const shown = bound.core.model.shown();
  const linked = [...document.querySelectorAll('#sg-line [data-hop^="device:"]')]
    .map((option) => option.dataset.hop.slice('device:'.length));
  return [shown, ...linked.filter((url) => url !== shown)];
}

/** The url of the device a target is a control of: the shown one, or a linked amp that holds the
 * control the shown one does not. */
function holder(target) {
  const shown = bound.core.model.shown();
  if (typeof target === 'string' || !('control' in target)) return shown;
  return deviceUrls().find((url) => controlIn(bound.core.model.device(url), target.control)) ?? shown;
}

/** What a control key stands for, in the model of the device that holds it. */
const controlOf = (key) => controlIn(bound.core.model.device(holder({ control: key })), key);

/** The element a computer target is, as the page draws it, or nothing. The flip is the line's own
 * hop: the computer's. */
function findComputer(target) {
  const row = target.n;
  switch (target.computer) {
    case 'flip': return one('#sg-line [data-hop="computer"]');
    case 'volume': return one('#sg-cvtrack');
    case 'mute': return one('[data-act="cmute"]');
    case 'mode': return one('[data-act="cmode"][data-mode="eq"]');
    case 'bypass': return one('[data-act="cbypass"]');
    case 'add': return one('#sg-cadd');
    case 'remove': return one(`#sg-crm-${q(row)}`);
    case 'preset': return one(`[data-act="cpreset"][data-name="${q(target.name)}"]`);
    case 'point': return one(target.param === 'type' ? `#sg-ct-${q(row)}` : `#sg-cf-${q(row)}${q(target.param)}`);
    default: return null;
  }
}

/** The element a target is, as the page draws it, or nothing. */
function find(target) {
  if (typeof target === 'object' && 'computer' in target) return findComputer(target);
  if (target === 'Cover') return one('#sg-now .sg-cover img');
  // the device's facts are the Devices popup's, drawn by the core: the core's driver answers them
  if (typeof target === 'string') return null;
  if ('control' in target) {
    const key = q(target.control);
    const kind = controlOf(target.control);
    switch (kind?.kind) {
      case 'volume': return one('#sg-vtrack');
      case 'mute': return one('[data-act="mute"]');
      case 'power': return one('[data-act="power"]');
      case 'choice': return one(`[data-act="choice"][data-key="${key}"]`)
        ?? one(`[data-act="choice-list"][data-key="${key}"]`);
      case 'toggle': return kind.power ? one(`[data-act="power-toggle"][data-key="${key}"]`)
        : one(`[data-act="toggle"][data-key="${key}"]`);
      case 'slider': return one(`.sg-scale[role="slider"][data-key="${key}"]`);
      case 'readout': return one(`[data-readout="${key}"]`);
      default: return null;
    }
  }
  if ('band' in target) {
    return one(`[data-act="band-type"][data-band="${q(target.band)}"][data-param="${q(target.param)}"]`);
  }
  if ('mode' in target) return one(`[data-act="mode"][data-mode="${q(target.mode)}"]`);
  if ('loudness' in target) return one('[data-act="loudness"]');
  if ('preset' in target) return one(`[data-act="preset"][data-name="${q(target.preset)}"]`);
  if ('slot' in target) return one(`[data-act="slot"][data-slot="${q(target.slot)}"]`);
  if ('setting' in target) return one(`[data-act="setting"][data-name="${q(target.setting)}"]`);
  if ('transport' in target) {
    return one(`#sg-now [data-act="transport"][data-button="${q(target.transport)}"]`);
  }
  return null;
}

/** The hands on the shown device's targets and a linked amp's. */
const hands = createHands({
  core: () => bound.core,
  find,
  deviceOf: (target) => bound.core.model.device(holder(target)),
  option: '.sg-list .sg-opt',
  ask: '.sg-askbox',
});

/** Choose the hop that holds `target`, as a person taps it on the line; nothing when it is chosen. The
 * computer's targets are in its hop's area (the flip is the hop itself, chosen by `operate`). */
async function chooseHop(target) {
  if (typeof target === 'object' && 'computer' in target) {
    const hop = target.computer === 'flip' ? null : one('#sg-line [data-hop="computer"]');
    if (hop && hop.getAttribute('aria-selected') !== 'true') {
      tap(hop);
      await settle();
      await settle();
    }
    return;
  }
  const url = holder(target);
  const option = one(`#sg-line [data-hop="${q(`device:${url}`)}"]`);
  if (!option || option.getAttribute('aria-selected') === 'true') return;
  tap(option);
  await settle();
  await settle();
}

/** The computer's volume now, from the model. */
const computerPct = () => bound.core.computer.volumeOf(bound.core.model.page())?.pct ?? null;

/** Operate one of the computer's targets as a person does: a tap on a hop or a word, a press on the
 * level's buttons, or a value typed into a cell. */
async function operateComputer(target, change) {
  const { computer } = target;
  if (computer === 'flip') {
    const hop = change.side === 'computer' ? one('#sg-line [data-hop="computer"]')
      : one(`#sg-line [data-hop="${q(`device:${bound.core.model.shown()}`)}"]`);
    if (!hop) throw new Error('no hop to choose');
    tap(hop);
    await settle();
    await settle();
    return;
  }
  const element = find(target);
  if (!element) throw new Error(`nothing to operate for ${JSON.stringify(target)}`);
  if (computer === 'volume') {
    const press = (up) => tap(one(`[data-act="cvol-${up ? 'up' : 'down'}"]`));
    if ('raw' in change) await stepTo(computerPct, change.raw, press);
    else press(!(change.step < 0));
  } else if (computer === 'mute' || computer === 'bypass') {
    flip(element, change);
  } else if (computer === 'mode') {
    const want = 'on' in change ? (change.on ? 'eq' : 'off') : 'eq';
    tap(one(`[data-act="cmode"][data-mode="${want}"]`));
  } else if (computer === 'point' && element.matches('select')) {
    choose(element, change.value);
  } else if (computer === 'point') {
    if (!('value' in change)) throw new Error('a point is changed by typing a value');
    typeIn(element, change.value);
  } else {
    tap(element);
  }
  await settle();
}

/** The words the page shows for one of the computer's targets. */
function shownComputer(target, element) {
  switch (target.computer) {
    case 'flip': return one('#sg-line [aria-selected="true"] b')?.textContent.trim() ?? null;
    case 'volume': return element.getAttribute('aria-valuetext');
    case 'mode': return one('[data-act="cmode"][aria-pressed="true"]')?.textContent.trim() ?? null;
    case 'bypass': return element.getAttribute('aria-pressed') === 'true' ? 'on' : 'off';
    case 'preset': return element.dataset.name;
    case 'point': return element.value;
    default: return element.textContent.trim();
  }
}

export const driver = {
  reach: (target) => insist(async () => {
    await chooseHop(target);
    return inView(() => find(target), '.sg-pscroll');
  }),

  operate: (target, change = {}) => ('computer' in target
    ? operateComputer(target, change) : hands.operate(target, change)),

  shown(target) {
    const element = find(target);
    if (!element) return null;
    if (typeof target === 'object' && 'computer' in target) return shownComputer(target, element);
    if (target === 'Cover') return element.getAttribute('src');
    if (typeof target === 'string') return element.textContent;
    if ('control' in target) {
      const kind = controlOf(target.control)?.kind;
      if (kind === 'volume') return element.getAttribute('aria-valuetext');
      if (kind === 'slider') {
        return element.closest('.sg-level')?.querySelector('.sg-sval')?.textContent ?? null;
      }
      if (kind === 'choice') {
        const now = one(`[data-act="choice"][data-key="${q(target.control)}"].on`) ?? element;
        return now.textContent.replace(/ ▾$/, '');
      }
      return element.textContent.trim();
    }
    if ('band' in target) return element.value;
    if ('loudness' in target) return one('#sg-loud .sg-lv, #sg-loud .sg-rv')?.textContent ?? null;
    return element.textContent.trim();
  },

  linkWords() {
    const url = bound.core.model.shown();
    const words = one(`#sg-line [data-hop="${q(`device:${url}`)}"] :is(.sg-bad, .sg-wait)`);
    return words?.textContent.trim() || null;
  },

  state: () => stateOf(bound.core, Boolean(one('#sg-card.sg-bad'))),
};
