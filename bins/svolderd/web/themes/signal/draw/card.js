/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The card of a device that cannot be used now (out of reach, looking, refused, faulted) and of a
// page that waits or rests: what is wrong in words, the faults with their advice, `Try now`
// where the daemon offers it, `Use this computer` where the core offers it and the seconds to the
// next try. Pure: the model in, markup out; the seconds are counted down by core/page-mood.js from
// `data-secs` and `data-drawn`.

import { STATES } from '../words.js';
import { esc } from '../../../core/html.js';
import {
  cardWords, hasTry, retryWords, tryBusy,
} from '../../../core/page-mood.js';
import { button } from './word.js';

/** The card of a page that reads the device again (`waiting`) or rests (`resting`): its own words. */
export function stateCard(state) {
  if (state === 'waiting') return { title: STATES.waiting, detail: '', kind: 'wait' };
  if (state === 'resting') return { title: STATES.resting, detail: STATES.restingLine, kind: 'wait' };
  return null;
}

/**
 * The card `held` as markup: the title, the words or the faults with their advice, `Try now`, `Use
 * this computer` (`computer`) and the seconds to the next try. `kind` `wait` is amber, any other red;
 * `quiet` draws `Try now` for a viewer who may not write; `now` is the clock the seconds were worked out against (ms).
 */
export function card(held, { quiet = false, computer = false, now = 0 } = {}) {
  if (!held) return '';
  const faults = held.faults ?? [];
  const body = faults.length === 0
    ? cardWords(held, 'sg-detail')
    : `<ul class="sg-advice">${faults.map((x) => `<li><b>${esc(x.label)}</b>`
      + `${x.advice ? ` ${esc(x.advice)}` : ''}</li>`).join('')}</ul>`;
  const retry = retryWords(held, 'sg-retry', now);
  const busy = tryBusy(held);
  const act = hasTry(held)
    ? button('try', STATES.tryNow, quiet || busy, ` id="sg-try"${busy ? ' data-trying=""' : ''}`,
      'sg-btn sg-pill') : '';
  const use = computer
    ? button('use-computer', STATES.useComputer, false, ' id="sg-use"', 'sg-btn sg-pill sg-use') : '';
  const tone = held.kind === 'wait' ? 'sg-wait' : 'sg-bad';
  return `<section id="sg-card" class="sg-card ${tone}" role="status"><h2>${esc(held.title)}</h2>${body}`
    + `${act || use || retry ? `<p class="sg-tryline">${act}${use}${retry}</p>` : ''}</section>`;
}
