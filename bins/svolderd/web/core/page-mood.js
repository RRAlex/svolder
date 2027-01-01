/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the page stands (as usual, the device out of reach, the stream lost, the page reading again,
// no music analysis), the words that say so, and the card of a device out of reach: its words, `Try
// now`, `Use this computer` and the seconds to the next try,
// which count down in place. A theme draws the card in its
// own classes and decides what its scene and its keys do in each mood. And what a page that changes by
// itself does to a press: the card's redraw waits for it (`whilePressed`), and the volume hears none
// just after it has moved (`steadyVolume`, `dropPresses`).

import { esc } from './html.js';
import { mayWrite } from './write.js';

/** The fixed words of the states. */
export const STATES = Object.freeze({
  reconnecting: 'Reconnecting to svolder…',
  waitingLine: 'reading the device again…',
  restingLine: 'Paused while the page is hidden; it reads the device again when shown.',
  tryNow: 'Try now',
  useComputer: 'Use this computer',
  retryIn: (secs) => (secs > 0 ? `next try in ${secs} s` : 'trying again now'),
  noCapture: (why) => `no music analysis: ${why || 'the computer’s audio cannot be read'}`,
});

/** How often the seconds to the next try are counted down, ms. */
const TICK_MS = 1000;

/** The card the shown device has, or the page's when no device is shown; `null` when none. */
export const heldCard = (page) => page?.device?.card ?? page?.card ?? null;

/** Whether the viewer may change nothing: a guest, a page whose writes are off (write.js), or a
 * device the model marks inert. */
export const inertOf = (page) => !mayWrite(page) || Boolean(page?.device?.inert);

/**
 * How the page stands: `lost` the stream to the daemon is lost; `wait` the page reads the device
 * again or rests; `unreachable` the device (or the page) has a card that is not a fault; `nocap`
 * the music cannot be analysed (`capture.state` is `unavailable`); else `ok`. A fault on a
 * connected device is `ok` (the controls stay live), and so is a guest (drawn quiet). `capture` is
 * `{ state, why }` as the analysis said it, or `null` before it has said anything.
 */
export function moodOf(page, state, capture) {
  if (state === 'lost') return 'lost';
  if (state === 'waiting' || state === 'resting') return 'wait';
  const card = heldCard(page);
  if (card && card.kind !== 'fault') return 'unreachable';
  if (capture?.state === 'unavailable') return 'nocap';
  return 'ok';
}

/** The quiet line of a mood: what is not as usual, in a few words; empty when nothing is. */
export function quietOf(mood, state, capture) {
  if (mood === 'lost') return STATES.reconnecting;
  if (mood === 'wait') return state === 'resting' ? STATES.restingLine : STATES.waitingLine;
  if (mood === 'nocap') return STATES.noCapture(capture?.why);
  return '';
}

/** The words of the card `held` in a paragraph of class `cls`: its spans (a command in mono) or its
 * plain detail; nothing when it has none. */
export function cardWords(held, cls) {
  const spans = held.spans ?? [];
  if (spans.length === 0 && !held.detail) return '';
  const words = spans.length > 0
    ? spans.map((s) => (s.code ? `<code>${esc(s.text)}</code>` : esc(s.text))).join('')
    : esc(held.detail);
  return `<p class="${cls}">${words}</p>`;
}

/** The seconds to the next try of the card `held` in a span of class `cls`, worked out against the
 * clock `now` (ms); nothing when the daemon names none. */
export function retryWords(held, cls, now) {
  const secs = secsOf(held);
  return secs === null ? ''
    : `<span class="${cls}" data-secs="${esc(secs)}" data-drawn="${esc(now)}">`
      + `${esc(STATES.retryIn(secs))}</span>`;
}

/** Whether the card `held` has a `Try now`: one to press, or one that keeps its place while an
 * attempt runs. */
export const hasTry = (held) => Boolean(held?.try_now || held?.trying);

/** Whether that `Try now` is there for its place alone: an attempt runs. */
export const tryBusy = (held) => Boolean(held?.trying && !held.try_now);

/** The seconds the card `held` counts down: 0 while an attempt runs, `null` for a card that
 * counts none. */
const secsOf = (held) => {
  if (typeof held?.retry_in === 'number') return held.retry_in;
  return held?.trying ? 0 : null;
};

/**
 * The card `held` of a theme drawn over a scene, as markup: its title, its words, `Try now`, `Use
 * this computer` (`computer`, as the core's `computer.offered` says) and the seconds to the next try.
 * `css` is what the theme's classes start with and `id` the card's own id
 * and class. `quiet` draws `Try now` for a viewer who may not write (a tap still reaches the core,
 * which says why nothing happens); `now` is the clock (ms) the seconds were worked out against.
 */
export function drawCard(css, id, held, { quiet = false, computer = false, now = 0 } = {}) {
  if (!held) return '';
  const retry = retryWords(held, `${css}-retry`, now);
  const busy = tryBusy(held);
  const dim = quiet || busy;
  const act = hasTry(held)
    ? `<button type="button" id="${css}-try" class="${css}-k cy${dim ? ' quiet' : ''}" data-act="try"`
      + `${dim ? ' aria-disabled="true"' : ''}${busy ? ' data-trying=""' : ''}>${esc(STATES.tryNow)}</button>` : '';
  const use = computer
    ? `<button type="button" id="${css}-use" class="${css}-k" data-act="use-computer">`
      + `${esc(STATES.useComputer)}</button>` : '';
  return `<section id="${id}" class="${id}" role="status"><h2>${esc(held.title)}</h2>`
    + cardWords(held, `${css}-detail`)
    + `${act || use || retry ? `<p class="${css}-tryline">${act}${use}${retry}</p>` : ''}</section>`;
}

/** The paragraph of the words in `drawCard`'s markup: its start, and the words. */
const DETAIL = /(<p class="[\w-]+-detail">)(.*?)<\/p>/s;

/** `drawCard`'s markup without what changes while the card stands: its words, which name the seconds
 * to the next try too, the seconds, and how `Try now` is drawn. */
const lasting = (html) => html.replace(DETAIL, '$1</p>')
  .replace(/ data-secs="[^"]*" data-drawn="[^"]*">[^<]*</, '><')
  .replace(/( cy)? quiet(?=" data-act="try")/, '$1')
  .replace(/(data-act="try")( aria-disabled="true")?( data-trying="")?/, '$1');

/** What a pointer says of a press itself, and what the browser makes of the press of a mouse or of the
 * first finger. */
const OWN = ['pointerdown', 'pointerup', 'pointercancel'];
const MADE = ['mousedown', 'mouseup', 'click', 'dblclick'];
/** With these a press is over, once the click that may follow has come. */
const ENDS = ['pointerup', 'pointercancel', 'click'];

/** How long after its release a touch may still say its click (ms). */
const CLICK_MS = 400;

/**
 * For `ms` drop every press of a pointer on the window `win` that begins where `there(event)` says
 * so: nothing hears it, to its end. A finger that was down before is heard when it lets go, whatever
 * another one does meanwhile; only the click the browser then makes of it is dropped where it falls
 * there, for it goes to what stands under the finger by now. Every key goes through. The listeners go
 * after `ms`, or with the last dropped press that is still down then.
 */
export function dropPresses(win, ms, there) {
  /** The dropped presses that are not over, by their pointer. */
  const dropped = new Map();
  /** Whether the first finger's press began since, so that what the browser makes is of that one. */
  let anew = false;
  let late = false;
  const leave = () => {
    if (!late || dropped.size > 0) return;
    for (const type of [...OWN, ...MADE]) win.removeEventListener(type, hear, true);
  };
  const over = (id) => {
    clearTimeout(dropped.get(id)?.end);
    dropped.delete(id);
    leave();
  };
  /** The dropped press that says `event`, by its pointer, if one does. What the browser makes of a
   * press names no pointer everywhere: it is the first finger's. */
  const pressOf = (event) => {
    if (dropped.has(event.pointerId)) return event.pointerId;
    return OWN.includes(event.type) ? null
      : [...dropped.keys()].find((id) => dropped.get(id).first) ?? null;
  };
  function hear(event) {
    const { type, pointerId, pointerType, isPrimary } = event;
    if (type === 'pointerdown') {
      // a first finger down: none of its kind is, whatever was not heard of the ones before
      for (const [id, press] of dropped) {
        if (id === pointerId || (isPrimary && press.kind === pointerType)) over(id);
      }
      if (isPrimary) anew = true;
      if (late || !there(event)) return;
      dropped.set(pointerId, { first: isPrimary, kind: pointerType, end: 0 });
    }
    // a click with no pointer is a key's
    if (type === 'click' && event.detail === 0) return;
    const id = pressOf(event);
    if (id === null && (anew || late || OWN.includes(type) || !there(event))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (id === null || !ENDS.includes(type)) return;
    const press = dropped.get(id);
    clearTimeout(press.end);
    press.end = setTimeout(over, type === 'click' ? 0 : CLICK_MS, id);
  }
  for (const type of [...OWN, ...MADE]) win.addEventListener(type, hear, true);
  setTimeout(() => {
    late = true;
    leave();
  }, ms);
}

/** How far the volume has to move on the screen for a press to miss what it was aimed at (px), and how
 * long it then hears none (ms): a hand needs longer to see the move and to aim again. */
const MOVED_PX = 4;
const MOVED_MS = 500;

/** Where `box` and each of its buttons stand, by the layout's own numbers (px; a transform is no move): the
 * `top` in the page, how far the page and the panes around it are `scrolled`, and how far they can be, the
 * `room`. What is fixed does not go with the page's scrolling. */
function standing(box, win) {
  let scrolled = 0;
  let room = 0;
  for (let at = box; at.parentElement && win.getComputedStyle(at).position !== 'fixed';) {
    at = at.parentElement;
    scrolled += at.scrollTop;
    room += at.scrollHeight - at.clientHeight;
  }
  return [box, ...box.querySelectorAll('button')].map((el) => {
    let top = 0;
    for (let at = el; at; at = at.offsetParent) top += at.offsetTop;
    return { top, scrolled, room };
  });
}

/**
 * Let no press reach the volume because it has just come under the finger. What stands around it comes,
 * goes or changes its height by itself (the card, a line about the stream, the side switch, the song), and
 * a press aimed at what stood there a moment ago would set a level nobody asked for. So the volume, what
 * `css` finds in `root`, hears no press of a pointer for a moment after it or one of its buttons has moved
 * on the screen, until `signal` aborts. A person's scrolling is no such move; the browser's own is one,
 * when the page has become shorter than it was scrolled. What can only make it quieter, by
 * `quieter(element)`, hears every press: it does no harm wherever that was aimed, and who wants quiet
 * waits for nothing.
 */
export function steadyVolume(root, css, quieter, signal) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const places = () => [...root.querySelectorAll(css)].flatMap((box) => standing(box, win));
  const onScreen = ({ top, scrolled }) => top - scrolled;
  const there = ({ target }) => !signal.aborted && root.contains(target) && Boolean(target.closest?.(css))
    && !quieter(target);
  let last = places();
  let stood = last.map(onScreen);
  let anew = -Infinity;
  const look = ({ type }) => {
    const now = places();
    const time = win.performance.now();
    const all = (fits) => now.length === last.length && now.every(fits);
    const asItWas = all(({ top, room }, i) => top === last[i].top && room === last[i].room);
    if (!asItWas) anew = time;
    // Where nothing is laid out anew, what has scrolled it is a person, whether the event is said yet or not.
    // Just after a new layout only the event tells: a script may lay the page out twice before a look and
    // leave it as it was, and the browser scrolls it each time.
    if (asItWas && (type === 'scroll' || time - anew >= MOVED_MS)) {
      stood = stood.map((at, i) => at + last[i].scrolled - now[i].scrolled);
    } else if (!all((place, i) => Math.abs(onScreen(place) - stood[i]) < MOVED_PX)) {
      stood = now.map(onScreen);
      // one that still runs goes on: it may have a press to drop to its end
      dropPresses(win, MOVED_MS, there);
    }
    last = now;
  };
  const seen = new win.MutationObserver(look);
  seen.observe(doc.body, {
    childList: true, characterData: true, subtree: true, attributeFilter: ['class', 'hidden'],
  });
  win.addEventListener('resize', look, { signal });
  doc.addEventListener('scroll', look, { capture: true, passive: true, signal });
  signal.addEventListener('abort', () => seen.disconnect(), { once: true });
}

/**
 * Hold what would redraw the keys of `box` that match `keys` while one is pressed, by the pointer
 * or by Space: `down()` at the press, `up()` once the press is over and its click has been heard.
 */
export function whilePressed(box, keys, down, up, signal) {
  const win = box.ownerDocument?.defaultView ?? box.defaultView;
  let pressed = false;
  let held = false;
  const begin = (event) => {
    // (the release of a right press may never be seen: its menu takes it)
    if (pressed || event.button > 0 || !event.target.closest?.(keys)) return;
    pressed = true;
    // the press before may still wait for its click: one hold for both
    if (held) return;
    held = true;
    down();
  };
  const end = (event) => {
    if (!pressed) return;
    pressed = false;
    const over = () => setTimeout(() => {
      if (signal.aborted || pressed || !held) return;
      held = false;
      up();
    }, 0);
    if (event?.type !== 'pointerup' || event.pointerType !== 'touch') {
      over();
      return;
    }
    // a touch says its click a task after its `pointerup`
    const heard = () => {
      clearTimeout(late);
      win.removeEventListener('click', heard, true);
      over();
    };
    const late = setTimeout(heard, 400);
    win.addEventListener('click', heard, true);
  };
  box.addEventListener('pointerdown', begin, { signal });
  box.addEventListener('keydown', (event) => { if (event.key === ' ') begin(event); }, { signal });
  win.addEventListener('pointerup', end, { capture: true, signal });
  win.addEventListener('pointercancel', end, { capture: true, signal });
  win.addEventListener('keyup', (event) => { if (event.key === ' ') end(); }, { capture: true, signal });
  win.addEventListener('blur', end, { signal });
}

/**
 * The hands on the card in `box` until `signal` aborts: `Try now` calls `connect(device)` with the
 * device shown, `Use this computer` calls `use(event)` with its click, and the seconds in the elements
 * of class `retry` count down once a second while the page is on show. `now()` is the clock (ms) they
 * are drawn against. Returns `{ put(held, html) }`, which puts `held`, drawn by `drawCard` as `html`,
 * on the page: a card that differs in its words, its seconds and how `Try now` is drawn says so in
 * place; any other is drawn anew, once no key of it is pressed, and the key that had the focus
 * has it again.
 */
export function wireCard({
  box, core, retry, connect, use, signal, now = () => Date.now(),
}) {
  let drawn = '';
  let words = '';
  let pressed = false;
  let waiting = null;

  /** Put the seconds left where the card says them, against the clock now. */
  function count() {
    for (const el of box.querySelectorAll(`.${retry}[data-secs]`)) {
      const gone = (now() - Number(el.dataset.drawn)) / 1000;
      const text = STATES.retryIn(Math.max(0, Math.ceil(Number(el.dataset.secs) - gone)));
      if (el.textContent !== text) el.textContent = text;
    }
  }

  box.addEventListener('click', (event) => {
    if (event.target.closest?.('[data-act="use-computer"]')) use?.(event);
    const again = event.target.closest?.('[data-act="try"]');
    if (!again || again.hasAttribute('data-trying')) return;
    Promise.resolve(connect(core.model.shown())).catch(() => {});
  }, { signal });

  const timer = setInterval(() => {
    if (!globalThis.document?.hidden) count();
  }, TICK_MS);
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });

  /** Draw `html` anew; the focus goes back to the key of the same id. */
  function anew(html) {
    const at = box.ownerDocument.activeElement;
    const id = at && box.contains(at) ? at.id : '';
    box.innerHTML = html;
    if (id) box.querySelector(`#${id}`)?.focus({ preventScroll: true });
  }

  /** Draw `Try now` as `html` has it, on the key that stands. */
  function dress(html) {
    const key = box.querySelector('[data-act="try"]');
    if (!key) return;
    const from = box.ownerDocument.createElement('template');
    from.innerHTML = html;
    const like = from.content.querySelector('[data-act="try"]');
    for (const name of ['class', 'aria-disabled', 'data-trying']) {
      if (like.hasAttribute(name)) key.setAttribute(name, like.getAttribute(name));
      else key.removeAttribute(name);
    }
  }

  function put(held, html) {
    if (pressed && lasting(html) !== drawn) {
      waiting = [held, html];
      return;
    }
    waiting = null;
    const before = words;
    words = html.match(DETAIL)?.[2] ?? '';
    if (lasting(html) !== drawn) {
      drawn = lasting(html);
      anew(html);
      return;
    }
    if (words !== before) box.querySelector('p[class$="-detail"]').innerHTML = words;
    dress(html);
    const secs = secsOf(held);
    const el = secs === null ? null : box.querySelector(`.${retry}`);
    if (!el) return;
    el.dataset.secs = String(secs);
    el.dataset.drawn = String(now());
    count();
  }

  whilePressed(box, 'button', () => { pressed = true; }, () => {
    pressed = false;
    if (waiting) put(...waiting);
  }, signal);

  return { put };
}
