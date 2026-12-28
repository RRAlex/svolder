/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the page stands (as usual, the device out of reach, the stream lost, the page reading again,
// no music analysis), the words that say so, and the card of a device out of reach: its words, `Try
// now` and the seconds to the next try, which count down in place. A theme draws the card in its
// own classes and decides what its scene and its keys do in each mood.

import { esc } from './html.js';
import { mayWrite } from './write.js';

/** The fixed words of the states. */
export const STATES = Object.freeze({
  reconnecting: 'Reconnecting to svolder…',
  waitingLine: 'reading the device again…',
  restingLine: 'Paused while the page is hidden; it reads the device again when shown.',
  tryNow: 'Try now',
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
  return typeof held.retry_in === 'number'
    ? `<span class="${cls}" data-secs="${esc(held.retry_in)}" data-drawn="${esc(now)}">`
      + `${esc(STATES.retryIn(held.retry_in))}</span>` : '';
}

/**
 * The card `held` of a theme drawn over a scene, as markup: its title, its words, `Try now` and the
 * seconds to the next try. `css` is what the theme's classes start with and `id` the card's own id
 * and class. `quiet` draws `Try now` for a viewer who may not write (a tap still reaches the core,
 * which says why nothing happens); `now` is the clock (ms) the seconds were worked out against.
 */
export function drawCard(css, id, held, { quiet = false, now = 0 } = {}) {
  if (!held) return '';
  const retry = retryWords(held, `${css}-retry`, now);
  const act = held.try_now
    ? `<button type="button" id="${css}-try" class="${css}-k cy${quiet ? ' quiet' : ''}" data-act="try"`
      + `${quiet ? ' aria-disabled="true"' : ''}>${esc(STATES.tryNow)}</button>` : '';
  return `<section id="${id}" class="${id}" role="status"><h2>${esc(held.title)}</h2>`
    + cardWords(held, `${css}-detail`)
    + `${act || retry ? `<p class="${css}-tryline">${act}${retry}</p>` : ''}</section>`;
}

/** The paragraph of the words in `drawCard`'s markup: its start, and the words. */
const DETAIL = /(<p class="[\w-]+-detail">)(.*?)<\/p>/s;

/** `drawCard`'s markup without what changes while the card stands: its words, which name the seconds
 * to the next try too, and the seconds. */
const lasting = (html) => html.replace(DETAIL, '$1</p>')
  .replace(/ data-secs="[^"]*" data-drawn="[^"]*">[^<]*</, '><');

/**
 * The hands on the card in `box` until `signal` aborts: `Try now` calls `connect(device)` with the
 * device shown, and the seconds in the elements of class `retry` count down once a second while the
 * page is on show. `now()` is the clock (ms) they are drawn against. Returns `{ put(held, html) }`,
 * which puts `held`, drawn by `drawCard` as `html`, on the page: a card that differs in its words and
 * its seconds alone says them in place, so `Try now` keeps the focus; any other is drawn anew.
 */
export function wireCard({
  box, core, retry, connect, signal, now = () => Date.now(),
}) {
  let drawn = '';
  let words = '';

  /** Put the seconds left where the card says them, against the clock now. */
  function count() {
    for (const el of box.querySelectorAll(`.${retry}[data-secs]`)) {
      const gone = (now() - Number(el.dataset.drawn)) / 1000;
      const text = STATES.retryIn(Math.max(0, Math.ceil(Number(el.dataset.secs) - gone)));
      if (el.textContent !== text) el.textContent = text;
    }
  }

  box.addEventListener('click', (event) => {
    if (!event.target.closest?.('[data-act="try"]')) return;
    Promise.resolve(connect(core.model.shown())).catch(() => {});
  }, { signal });

  const timer = setInterval(() => {
    if (!globalThis.document?.hidden) count();
  }, TICK_MS);
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });

  return {
    put(held, html) {
      const before = words;
      words = html.match(DETAIL)?.[2] ?? '';
      if (lasting(html) !== drawn) {
        drawn = lasting(html);
        box.innerHTML = html;
        return;
      }
      if (words !== before) box.querySelector('p[class$="-detail"]').innerHTML = words;
      const el = typeof held?.retry_in === 'number' ? box.querySelector(`.${retry}`) : null;
      if (!el) return;
      el.dataset.secs = String(held.retry_in);
      el.dataset.drawn = String(now());
      count();
    },
  };
}
