/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The theme Ember's shell: what stands around the screen, as the page's body holds it. The
// effects layer, the header (the wordmark, the device switcher with the shown device's link dot
// beside its name, a guest's Sign in, the empty slot the frame draws its menu button over), the
// empty `main#screen` the screen is drawn into, the history canvas and the footer (its key
// hints name `?`, which opens the Help popup). The server's frame carries the model's data block
// and the `<head>`. Pure, with no DOM.

import { switchPill } from './computer.js';
import { attr, esc } from '../../../core/html.js';

/** The place the frame draws its menu button over, at the header's right: empty, of the button's
 * size (style.css). */
const SLOT = '<span class="fxslot"></span>';

/** The class the page's body carries: a guest's, a writer's, or none. */
export function bodyClass(page) {
  if (page.viewer.guest) return 'guest';
  return page.viewer.writes ? 'writes' : '';
}

/** One device in the switcher, or the only one, named. */
function entry(d, shown, only) {
  const words = `<b>${esc(d.name)}</b><small>${esc(d.family_word)}</small>`;
  if (only) return `<span class="dev ${esc(d.family)} one">${words}</span>`;
  const url = `./?device=${d.url}`;
  return `<a class="dev ${esc(d.family)}"${attr('href', url)}${attr('aria-current', d.url === shown ? 'page' : 'false')}${attr('data-device', d.url)}>${words}</a>`;
}

/** The shown device's link: a dot beside its name, and the state's word, which stays for a screen
 * reader and is shown whenever the link is not up (trouble is never shown by colour alone). */
const pill = (link) => `<span id="part-link" class="link ${esc(link.state)}" role="img"${attr('aria-label', link.word)}><i aria-hidden="true"></i><span class="lw">${esc(link.word)}</span></span>`;

/** What the header's switcher holds: the devices of `page`'s fleet, the shown one's link dot and,
 * where there is one, the computer's switch. */
export function switcher(page, computer = null) {
  const devices = page.fleet.devices;
  const link = page.device ? page.device.link : null;
  const shown = devices.some((d) => d.url === page.shown);
  // Each device is a row of its own, so the link's dot stays with the name it follows.
  return devices.map((d) => `<span class="devrow">${entry(d, page.shown, devices.length === 1)}`
    + `${link && d.url === page.shown ? pill(link) : ''}</span>`).join('')
    + (link && !shown ? pill(link) : '')
    + (computer ? switchPill(computer.sw) : '');
}

/**
 * The body of the page of `page` around its screen. `wordmark` is the wordmark's SVG, which the
 * page holds as markup of its own. `computer` is the computer's view: its switch stands beside
 * the shown device's name, where there is one.
 */
export function shell(page, wordmark = '', computer = null) {
  const { viewer } = page;
  const side = viewer.guest ? '<a class="pill" href="./?sign-in">Sign in</a>' : '';
  const version = viewer.version ? `svolder ${esc(viewer.version)} web UI` : 'svolder web UI';
  const signOut = viewer.sign_out && viewer.version
    ? '<button type="button" id="sign-out" class="link">Sign out</button>' : '';
  const readOnly = !viewer.writes && !viewer.guest
    ? '<span class="ro">Read-only: <code>[web] writes</code> is off</span>' : '';
  const hints = viewer.writes
    ? '<p class="kh2" aria-hidden="true"><kbd>←</kbd><kbd>→</kbd> volume <kbd>m</kbd> mute <kbd>0</kbd> centre <kbd>f</kbd> Flat <kbd>p</kbd> presets <kbd>?</kbd> keys</p>'
    : '<p class="kh2" aria-hidden="true"><kbd>?</kbd> keys</p>';
  return `<div class="fx" aria-hidden="true"><div class="glow"></div></div> <div class="app"> <header class="top"> ${wordmark} <nav class="devs" aria-label="Devices"> ${switcher(page, computer)} </nav> <div class="side"> ${side} </div> ${SLOT} </header> <main id="screen"></main> <canvas class="hist" id="hist" aria-hidden="true"></canvas> <footer class="foot"> <span> ${version} </span> ${signOut} ${readOnly} ${hints} </footer> </div>`;
}
