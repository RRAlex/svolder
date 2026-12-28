/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What Night drive's checks reach into: its mounted scene (the floor, the music's levels) and the
// test driver the contract and completeness checks drive (see the checks' README; core/contract.js
// lists what they ask for). The driver does what a person does on Night drive's page: it shuts or
// opens the sheet (the volume, the mute, the input, the power key, the transport and the cover live
// on the dash; everything else on the sheet), scrolls to the word, scale or chip,
// then taps it, presses a key on a scale or picks an option of the list a chip opens (`operate`),
// and reads the words the page shows for it (`shown`). It never calls an action of the core itself:
// a write the check sees went through Night drive's own handlers.
//
//   reach(target) -> boolean            puts the sheet as the target needs it, scrolls to it, says whether it is drawn
//   operate(target, change) -> void     { step: ±1 } | { raw } | { value } | { on } | { apply } |
//                                       { recall } | { save } | { side } (the switch) | {}
//   shown(target) -> string | null      the words shown for a control, or for a fact by its label
//   state() -> { lost, waiting, resting, toasts }
//   linkWords() -> string | null        the words drawn beside the shown device's name that tell its link
//                                       state (null when none are drawn)
//
//   perf() -> { draws, drawMs, p95, fps, pace, scale, capped, step, wet }   the draws so far, the mean and the 95th percentile of the last 60 in ms, the draws in the last second, the pace
//                                       asked of the loop now (the least ms between draws), the canvases' backing
//                                       pixels per CSS px, whether draws are held to 30 a second, the steps down taken, whether the budget
//                                       lets the wet road be drawn
//   sky() -> { log, rays, stars, levels }   the sky events' log (rays, star, shower, with their inputs), the rays' alpha now
//                                       (0 to 0.55), the shooting stars alive, and what the music reaches: `levels` is
//                                       `{ bass, highs, bassHeldS, highsJump, bassRel, highsRel, jumpRel, max60: { bass, highs, highsJump },
//                                       ear }`, the `Rel`s against the last minute's loudest and `ear` the mood's
//                                       `{ level, peak, rel, med, long, balance, peakHeld, embers }`
//   look() -> { mood, wet, haze, x, cruise, flare, wave, since, embers }   what the mood has made of the music now
//   tune() -> { w, h, v, H, gMax, m, target, allowed, held, heldSide, lit, diamonds, label, bubbles, curveY }
//                                       the mountains' tuning now: the scene's size in CSS px, the morph, the band
//                                       held (and the diamond's side when it is Q that is held) and its label, the
//                                       band whose bell is lit with its two diamonds `[{ side, x, y }]`, the bubbles
//                                       `[{ band, x, y }]` in CSS px
//   mood() -> { mood, dull, flat }      how the page stands (`ok`, `unreachable`, `lost`, `wait`, `nocap`), whether the scene is
//                                       drawn dull (greys, nothing moving) and whether the mountains lie flat
//   forceStepDown() -> bool             step the budget down as slow draws would (the wet road goes first)
//   curveAt(x) -> y                     the y of the curve drawn now at an x in CSS px, null while none

import {
  choose, controlIn, createHands, flip, insist, inView, one, q, settle, stateOf, stepTo, tap, typeIn,
} from '../../core/driver-hands.js';

/** The core, the mounted scene and the page's `view`, `null` until Night drive is mounted
 * (nightdrive.js and scene-wire.js fill them). They are the driver's and the checks' alone: Night
 * drive's own code reads the mount's scope. */
export const bound = { core: null, scene: null, view: null };

/** What a control key stands for in the shown device's model. */
const controlOf = (name) => controlIn(bound.core.model.device(), name);

/** Whether `target` is drawn on the dash (the sheet shut) rather than on the sheet. */
function onDash(target) {
  if (target === 'Cover') return true;
  if (typeof target === 'string') return false;
  if ('computer' in target) return ['flip', 'volume', 'mute', 'bypass'].includes(target.computer);
  if ('transport' in target) return true;
  if (!('control' in target)) return false;
  const kind = controlOf(target.control)?.kind;
  if (kind === 'volume' || kind === 'mute') return true;
  if (kind === 'power') return Boolean(one('#nd-dash [data-act="power"]'));
  return kind === 'choice' && target.control === 'input';
}

/** The element a computer target is, as the page draws it, or nothing. */
function findComputer(target) {
  const byId = (id) => document.getElementById(id);
  switch (target.computer) {
    case 'flip': return byId('nd-side-computer');
    case 'volume': return one('#nd-dash [data-act="volume-up"]');
    case 'mute': return one('#nd-dash [data-act="mute"]');
    case 'bypass': return one('#nd-dash [data-act="bypass"]');
    case 'mode': return one('#nd-mode [data-act="mode"][data-mode="eq"]');
    case 'add': return byId('nd-point-add');
    case 'remove': return byId(`nd-px-${target.n}`);
    case 'point': return byId(target.param === 'type' ? `nd-p${target.n}t` : `nd-p${target.n}${target.param}`);
    case 'preset': return one(`#nd-presets [data-act="preset"][data-name="${q(target.name)}"]`);
    default: return null;
  }
}

/** The element a target is, as the page draws it, or nothing. */
function find(target) {
  if (typeof target === 'object' && 'computer' in target) return findComputer(target);
  if (target === 'Cover') return one('#nd-dash .nd-cover img');
  // the device's facts are the Devices popup's, drawn by the core: the core's driver answers them
  if (typeof target === 'string') return null;
  if ('control' in target) {
    const key = q(target.control);
    const kind = controlOf(target.control);
    switch (kind?.kind) {
      case 'volume': return one('#nd-dash [data-act="volume-up"]');
      case 'mute': return one('#nd-dash [data-act="mute"]');
      case 'power': return one('#nd-dash [data-act="power"]') ?? one('#nd-controls [data-act="power"]');
      case 'choice':
        if (target.control === 'input') {
          return one('#nd-dash [data-act="input"][data-list]') ?? one('#nd-dash [data-act="input"]');
        }
        return one(`#nd-controls [data-act="choice"][data-key="${key}"]`)
          ?? one(`#nd-controls [data-act="choice-list"][data-key="${key}"]`);
      case 'toggle': return kind.power
        ? one(`#nd-controls [data-act="power-toggle"][data-key="${key}"]`)
        : one(`#nd-controls [data-act="toggle"][data-key="${key}"]`);
      case 'slider': return one(`#nd-controls .nd-scale[role="slider"][data-key="${key}"]`);
      case 'readout': return one(`#nd-controls [data-readout="${key}"]`);
      default: return null;
    }
  }
  if ('band' in target) {
    return one(`[data-act="band-type"][data-band="${q(target.band)}"][data-param="${q(target.param)}"]`);
  }
  if ('mode' in target) return one(`#nd-mode [data-act="mode"][data-mode="${q(target.mode)}"]`);
  if ('loudness' in target) return one('#nd-loud');
  if ('preset' in target) return one(`#nd-presets [data-act="preset"][data-name="${q(target.preset)}"]`);
  if ('slot' in target) return one(`#nd-slots [data-act="slot"][data-slot="${q(target.slot)}"]`);
  if ('setting' in target) return one(`#nd-slots [data-act="setting"][data-name="${q(target.setting)}"]`);
  if ('transport' in target) return one(`#nd-dash [data-button="${q(target.transport)}"]`);
  return null;
}

/** A tap on the dash's `+` or `−`, which is the volume of the side shown. */
const louder = (up) => tap(one(`#nd-dash [data-act="volume-${up ? 'up' : 'down'}"]`));

const hands = createHands({
  core: () => bound.core,
  find,
  deviceOf: () => bound.core.model.device(),
  option: '.nd-list .nd-opt',
  ask: '.nd-askbox',
  louder,
  volumeTo: (raw) => stepTo(() => bound.core.model.device()?.volume?.raw, raw, louder),
});

/** Whether the sheet stands open. */
const sheetOpen = () => Boolean(one('#nd-dialog'));

/** Put the sheet where `target` needs it: shut for the dash, open for the rest. */
async function sheetFor(target) {
  const want = !onDash(target);
  if (sheetOpen() === want) return;
  tap(want ? one('#nd-sheet') : one('#nd-sheet-x'));
  await settle();
  await settle();
}

/** The volume's words as the daemon writes them, from the figures' reading (`minus 23.5 dB`). */
const volumeWords = (aria) => aria.replace(/^minus /, '−');
/** The computer's volume now, from the model. */
const computerPct = () => bound.core.computer.volumeOf(bound.core.model.page())?.pct ?? null;

/** Operate one of the computer's targets as a person does: a tap, or a value typed into a field. */
async function operateComputer(target, change) {
  const { computer } = target;
  if (computer === 'flip') {
    const key = document.getElementById(`nd-side-${change.side}`);
    if (!key) throw new Error('no switch');
    tap(key);
    await settle();
    return;
  }
  const element = find(target);
  if (!element) throw new Error(`nothing to operate for ${JSON.stringify(target)}`);
  if (computer === 'volume') {
    if ('raw' in change) await stepTo(computerPct, change.raw, louder);
    else louder(!(change.step < 0));
  } else if (computer === 'mute' || computer === 'bypass') {
    flip(element, change);
  } else if (computer === 'mode') {
    tap(one(`#nd-mode [data-mode="${'on' in change && !change.on ? 'off' : 'eq'}"]`));
  } else if (computer === 'point' && element.matches('select')) {
    choose(element, change.value);
  } else if (computer === 'point') {
    if (!('value' in change)) throw new Error('a point is changed by typing a value');
    typeIn(element, change.value);
  } else tap(element);
  await settle();
}

/** The words the page shows for one of the computer's targets. */
function shownComputer(target, element) {
  switch (target.computer) {
    case 'flip': return one('#nd-switch [aria-pressed="true"]')?.textContent ?? null;
    case 'volume': {
      const aria = one('.nd-vol svg')?.getAttribute('aria-label');
      if (aria === undefined || aria === null) return null;
      return /not read/.test(aria) ? '—' : aria.replace(/^Volume ?/, '');
    }
    case 'mode': return one('#nd-mode [aria-pressed="true"]')?.textContent ?? null;
    case 'bypass': return element.getAttribute('aria-pressed') === 'true' ? 'on' : 'off';
    case 'preset': return element.dataset.name;
    case 'point': return element.value;
    default: return element.textContent.trim();
  }
}

/** The test driver. */
export const driver = {
  reach: (target) => insist(async () => {
    await sheetFor(target);
    return inView(() => find(target), '.nd-pscroll');
  }),

  operate: (target, change = {}) => (typeof target === 'object' && 'computer' in target
    ? operateComputer(target, change) : hands.operate(target, change)),

  shown(target) {
    const element = find(target);
    if (!element) return null;
    if (typeof target === 'object' && 'computer' in target) return shownComputer(target, element);
    if (target === 'Cover') return element.getAttribute('src');
    if (typeof target === 'string') return element.textContent;
    if ('control' in target) {
      const kind = controlOf(target.control)?.kind;
      if (kind === 'volume') {
        const aria = one('.nd-vol svg')?.getAttribute('aria-label');
        return aria === undefined || aria === null ? null : volumeWords(aria);
      }
      if (kind === 'slider') {
        return element.closest('.nd-level')?.querySelector('.nd-val')?.textContent ?? null;
      }
      if (kind === 'choice') {
        const now = one(`${target.control === 'input' ? '#nd-dash [data-act="input"]'
          : `#nd-controls [data-act="choice"][data-key="${q(target.control)}"]`}.on`) ?? element;
        return now.textContent.replace(/ ▾$/, '');
      }
      return element.textContent.trim();
    }
    if ('band' in target) return element.value;
    if ('loudness' in target) return element.querySelector('i')?.textContent.match(/\d+/)?.[0] ?? null;
    return element.textContent.trim();
  },

  linkWords() {
    const link = bound.core.model.device()?.link;
    if (!link || link.state === 'on') return null;
    return one('.nd-left')?.textContent.trim() || null;
  },

  state: () => stateOf(bound.core, Boolean(one('#nd-card')) || one('#nightdrive')?.dataset.mood === 'lost'),

  perf() {
    const scene = bound.scene;
    return scene ? scene.perf() : { draws: 0, drawMs: 0, p95: 0, fps: 0, pace: 0, scale: 1, capped: false, step: 0, wet: false };
  },

  /** Step the budget down as sixty slow draws would (the wet road is dropped); false before the scene is mounted. */
  forceStepDown() {
    bound.scene?.forceStepDown();
    return Boolean(bound.scene);
  },

  /** Make the budget measure `ms` for every draw (null: the real time); false before the scene is mounted. */
  forceDrawMs(ms) {
    bound.scene?.forceDrawMs(ms);
    return Boolean(bound.scene);
  },

  sky() {
    const scene = bound.scene;
    return scene ? scene.sky() : { log: [], rays: 0, stars: [], levels: null };
  },

  look() {
    return bound.scene ? { ...bound.scene.look.read() } : null;
  },

  tune() {
    return bound.scene ? bound.scene.tune.read() : null;
  },

  mood() {
    return bound.scene ? bound.scene.mood() : null;
  },

  curveAt(x) {
    return bound.scene ? bound.scene.tune.curveAt(x) : null;
  },
};
