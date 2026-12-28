/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What the test drivers do alike (a theme's `driver`, which the contract and completeness checks
// drive, and the core's own, driver.js): find an element, say whether a person sees it, and tap,
// press, choose and type as a person does. A theme's driver keeps what is its own: which element
// each target is and which words it shows. It is test surface: nothing a person uses goes through
// it, and it calls no action of the core.

/** The attribute-selector form of `text`. */
export const q = (text) => CSS.escape(String(text));

/** The first element matching `selector`, or nothing. */
export const one = (selector) => document.querySelector(selector);

/** `ms` milliseconds. */
export const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The next frame, and a moment for the handlers a tap starts to run. */
export const settle = () => new Promise((resolve) => {
  requestAnimationFrame(() => setTimeout(resolve, 30));
});

/** Whether `element` takes room on the page: not hidden by a closed fold or `display: none`. */
export function taken(element) {
  if (!element?.isConnected) return false;
  if (typeof element.checkVisibility === 'function' && !element.checkVisibility()) return false;
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0;
}

/** Whether `element` is on the screen now (at least a part of it is in the window). */
function onScreen(element) {
  const box = element.getBoundingClientRect();
  return box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
}

/** Whether `element` is inside the box of the scrolling table (`scroller`) it is in, clear of the
 * table's header, or is in none: a row past the edge is not seen. */
function unclipped(element, scroller) {
  const area = scroller ? element.closest(scroller) : null;
  if (!area) return true;
  const inside = element.getBoundingClientRect();
  const frame = area.getBoundingClientRect();
  const head = area.querySelector('thead')?.getBoundingClientRect().height ?? 0;
  return inside.top >= frame.top + head - 1 && inside.bottom <= frame.bottom + 1;
}

/** Scroll to what `find()` gives and say whether it is drawn and in view; it is looked for again
 * after the scroll, which a section drawn again may have replaced. */
export async function inView(find, scroller = null) {
  find()?.scrollIntoView({ block: 'center' });
  await settle();
  const element = find();
  return Boolean(element) && taken(element) && onScreen(element) && unclipped(element, scroller);
}

/** Whether `seen()` comes true: a part the stream draws again while it is scrolled to is looked for
 * again, as a person would. */
export async function insist(seen) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (await seen()) return true;
  }
  return false;
}

/** What a control key stands for in the model `dev`: `{ kind, control, power }`, or nothing. */
export function controlIn(dev, key) {
  if (dev?.volume && key === dev.volume.key) return { kind: 'volume' };
  if (dev?.volume && key === dev.volume.mute) return { kind: 'mute' };
  if (dev?.power && key === dev.power.key) return { kind: 'power' };
  const toggles = dev?.power?.toggles ?? [];
  const found = [...(dev?.controls ?? []), ...toggles, ...(dev?.power?.readouts ?? [])]
    .find((control) => control.key === key);
  return found ? { kind: found.kind, control: found, power: toggles.includes(found) } : null;
}

/** A tap on `element`. */
export const tap = (element) => element.click();

/** A key press on `element`, which a person has focused first. */
export function key(element, name) {
  element.focus({ preventScroll: true });
  element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
}

/** Choose `value` in the `<select>` `element`. */
export function choose(element, value) {
  element.value = value;
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Type `value` into the field `element` and press Enter. */
export function typeIn(element, value) {
  element.focus({ preventScroll: true });
  element.value = value;
  key(element, 'Enter');
}

/** Tap the switch `element`, unless it stands as `change.on` says already. */
export function flip(element, change) {
  if (!('on' in change) || element.getAttribute('aria-pressed') !== String(change.on)) tap(element);
}

/** Move a level to `raw` by single steps, `step(up)`, each waiting for `read()` to give another
 * reading than before it. A step that cannot move it (the cap) is a quiet stop: the check judges by
 * what was sent. */
export async function stepTo(read, raw, step) {
  for (let n = 0; n < 140; n++) {
    const at = read();
    if (at === raw || typeof at !== 'number' || Number.isNaN(at)) return;
    step(raw > at);
    for (let wait = 0; wait < 80 && read() === at; wait++) await later(25);
    if (read() === at) return;
  }
}

/** The words of the toasts on show. */
export const toastsIn = (doc) => [...doc.querySelectorAll('#toasts .toast')]
  .filter((box) => !box.dataset.leaving).map((box) => box.dataset.text);

/** How the page stands; `lost` says whether the theme shows the shown device as out of reach. */
export const stateOf = (core, lost) => ({
  lost: lost || core.model.state() === 'lost',
  waiting: core.model.state() === 'waiting',
  resting: core.model.state() === 'resting',
  toasts: toastsIn(document),
});

/**
 * The hands on the device's targets of a theme whose words name what they do in `data-act`.
 * `core()` is the core the theme was given, `find(target)` the element a target is,
 * `deviceOf(target)` the model of the device that holds it, `option` the options of the theme's
 * open list and `ask` the box of its question. `louder(up)` taps the volume's `+` or `−`, and
 * `volumeTo(raw)` moves the volume where it has no scale to press the arrow keys on. Returns
 * `{ pick, toward, operate }`.
 */
export function createHands({
  core, find, deviceOf, option, ask,
  louder = (up) => tap(one(`[data-act="volume-${up ? 'up' : 'down'}"]`)),
  volumeTo = null,
}) {
  /** Open the list under `opener` and choose the option whose value is `value`. A viewer who may
   * not write gets no list: the tap is all there is, and the core says why. */
  async function pick(opener, value) {
    tap(opener);
    await settle();
    const found = one(`${option}[data-value="${q(value)}"]`);
    if (found) tap(found);
    else if (!core().model.device().inert) throw new Error(`no option ${value}`);
  }

  /** Move the scale `target` is to `raw` by arrow presses; a scale that leaves the page meanwhile is an error. */
  const toward = (target, raw) => stepTo(() => {
    const element = find(target);
    if (!element) throw new Error(`nothing to move for ${JSON.stringify(target)}`);
    return Number(element.getAttribute('aria-valuenow'));
  }, raw, (up) => key(find(target), up ? 'ArrowRight' : 'ArrowLeft'));

  async function control(target, element, change) {
    const dev = deviceOf(target);
    const kind = controlIn(dev, target.control)?.kind;
    if (kind === 'volume') {
      if (!('raw' in change)) louder(!(change.step < 0));
      else if (volumeTo) await volumeTo(change.raw);
      else await toward(target, change.raw);
    } else if (kind === 'mute') {
      if (!('on' in change) || Boolean(dev.volume.muted) !== change.on) tap(element);
    } else if (kind === 'power' || kind === 'toggle') {
      flip(element, change);
    } else if (kind === 'choice') {
      const { act, list } = element.dataset;
      if (list || act === 'choice-list') {
        await pick(element, change.value);
      } else {
        const own = act === 'choice' ? `[data-key="${q(target.control)}"]` : '';
        tap(one(`[data-act="${act}"]${own}[data-value="${q(change.value)}"]`) ?? element);
      }
    } else if (kind === 'slider') {
      if ('raw' in change) await toward(target, change.raw);
      else key(element, change.step < 0 ? 'ArrowLeft' : 'ArrowRight');
    }
  }

  /** Do to the device's `target` what `change` says. */
  async function operate(target, change) {
    const element = find(target);
    if (!element) throw new Error(`nothing to operate for ${JSON.stringify(target)}`);
    const step = change.step < 0 ? -1 : 1;
    if ('control' in target) {
      await control(target, element, change);
    } else if ('band' in target) {
      tap(one(`[data-act="band"][data-band="${q(target.band)}"][data-param="${q(target.param)}"]`
        + `[data-step="${step}"]`));
    } else if ('mode' in target && element.dataset.act === 'mode-list') {
      await pick(element, target.mode);
    } else if ('loudness' in target) {
      tap(one(`[data-act="loudness"][data-step="${step}"]`));
    } else if ('slot' in target && change.save) {
      const opener = one('[data-act="slot-save-list"]');
      if (!opener) throw new Error('no word to save the bands');
      await pick(opener, target.slot);
      await settle();
      tap(one(`${ask} [data-answer="save"]`));
    } else {
      tap(element);
    }
    await settle();
  }

  return { pick, toward, operate };
}
