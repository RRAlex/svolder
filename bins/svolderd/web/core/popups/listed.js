/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The popups of the page, as one list: the one place a popup is added. Each entry is the popup
// and its row in the frame's menu together, so a row cannot stand without its popup, nor a
// popup without its row:
//
//   { name, title, entries?, stays?, load, row: { label, sees, menu? } }
//
//   name      the popup's name: the router's (`core.router.open(name)`) and its folder's
//   title     its title, until a draw names another
//   entries   the side list, when it is the same for everyone (popups.js)
//   stays     `true` for a popup that is about the devices and not about the one on show: it
//             stands through a change of the shown device (router.js), where every other popup
//             closes
//   load      `() => import('./<name>/wire.js')`: the popup's code, fetched at its first opening
//   row       its row in the menu: `label`, the row's words, and `sees`, who has the popup:
//             `'everyone'`, or `'writer'` (a viewer who may write: no guest, and not on a page
//             whose writes are off; `mayWrite` of write.js, the core's one rule), and `menu`, `false`
//             for a popup a theme opens itself (`core.router.open(name)`) and the menu has no row
//             for: it is gated by `sees` like any listed popup, and `frameRows` leaves it out
//
// `createCore` adds every entry to `core.popups` (popups.js), and the menu's rows
// (menu-rows.js) are read from the same entries, in this order. `sees` is the popup's, not only
// the row's: a viewer who does not see the row cannot open the popup by any other way either
// (popups.js gives the router the same answer). Pure data: no page, no core.

import { mayWrite } from '../write.js';

/** The name of the Help popup, which is also the id of the frame's key entry that opens it
 * (`?` in `FRAME_KEYS`, keys.js): the key is listed once a popup of this name is added. */
export const HELP = 'help';

/** The name of the Devices popup. */
export const DEVICES = 'devices';

/** The name of the Sound popup: its tabs, in the order of the filter chain, are the EQ library,
 * Loudness, Crossfeed, Virtual speakers and Tube. */
export const SOUND = 'sound';

/** The router's page of the Sound popup's Loudness tab. */
export const LOUDNESS = 'loudness';

/** The router's page of the Sound popup's Crossfeed tab; its other pages (`autoeq`, `upload`,
 * `saved`, and none) are the EQ library tab's (eq-library/draw.js). */
export const CROSSFEED = 'crossfeed';

/** The router's page of the Sound popup's Virtual speakers tab. */
export const SPEAKERS = 'speakers';

/** The router's page of the Sound popup's Tube tab. */
export const TUBE = 'tube';

/** The name of the Scenes popup: the scenes saved on the daemon, recalled, saved, renamed and
 * deleted from one list (a writer's only). */
export const SCENES = 'scenes';

/** The name of the Device controls popup: the shown device's controls by kind, and the computer's
 * side, for a theme that has no sheet of its own (a theme opens it; the menu has no row for it). */
export const CONTROLS = 'controls';

/** The name of the PipeWire config popup: the check of the sink the player's stream reaches
 * (read-only, the daemon's words), opened from the chip on a theme's path line or from its row. */
export const SETUP = 'setup';

/** The page of the Devices popup that is about the device at `url` (its URL segment): the page's
 * id in the router, whichever device the page behind shows. */
export const devicePage = (url) => `d-${url}`;

/** Every popup of the page, in the order of their rows in the menu. Help is the last. A popup's
 * title and its side list are written here and not read from its folder, which loads at its
 * first opening. Devices is everyone's: a writer's draws the configured devices and their
 * settings, a reader's (a guest, or a page with writes off) the fleet and each device's facts,
 * signal and readings with nothing that writes. It stays through a change of the shown device,
 * which it makes itself. Sound is a writer's only (the daemon reaches the internet for the EQ
 * library, which only a writer asks, and loudness and crossfeed are writes) and closes with a
 * change of the shown device: its EQ library tab is about that device. It has no side list: its
 * tabs are the pages (sound/draw.js). Scenes is a writer's too (a scene is saved and recalled
 * on the daemon, for the computer and every device) and stays through a change of the shown
 * device: it is about all of them, not the one on show. PipeWire config is everyone's (it only shows what the
 * daemon read) and closes with a change of the shown device: it is about that card's path. Device
 * controls is everyone's (a reader's draws every control inert) and closes with a change of the
 * shown device; it is opened by a theme and has no row in the menu (`menu: false`). */
export const POPUPS = [
  {
    name: DEVICES,
    title: 'Devices',
    entries: [{ id: 'overview', label: 'Overview' }],
    stays: true,
    load: () => import('./devices/wire.js'),
    row: { label: 'Devices…', sees: 'everyone' },
  },
  {
    name: SOUND,
    title: 'Sound',
    load: () => import('./sound/wire.js'),
    row: { label: 'Sound…', sees: 'writer' },
  },
  {
    name: SCENES,
    title: 'Scenes',
    stays: true,
    load: () => import('./scenes/wire.js'),
    row: { label: 'Scenes…', sees: 'writer' },
  },
  {
    name: SETUP,
    title: 'PipeWire config',
    load: () => import('./setup/wire.js'),
    row: { label: 'PipeWire config…', sees: 'everyone' },
  },
  {
    name: CONTROLS,
    title: 'Device controls',
    load: () => import('./controls/wire.js'),
    row: { label: 'Device controls…', sees: 'everyone', menu: false },
  },
  {
    name: HELP,
    title: 'Help',
    entries: [
      { id: 'here', label: 'Here' },
      { id: 'everywhere', label: 'Everywhere' },
      { id: 'about', label: 'About' },
    ],
    load: () => import('./help/wire.js'),
    row: { label: 'Help…', sees: 'everyone' },
  },
];

/** Who may have a popup's row. */
export const SEES = ['everyone', 'writer'];

/** The id of the menu row of the popup `name`. */
export const rowId = (name) => `menu-popup-${name}`;

/** Whether the menu has a row for `popup`: every popup does but one listed with `menu: false`. */
export const hasRow = (popup) => popup.row.menu !== false;

/** Whether `viewer` (the page's: `guest`, `writes`) has `popup`: its row, and the popup. */
export function seenBy(popup, viewer) {
  return popup.row.sees === 'everyone' || mayWrite({ viewer });
}

/** Throw unless `list` is a list of popups the core can add, each with its row. */
export function checkListed(list) {
  if (!Array.isArray(list)) throw new Error('svolder: the popups are a list');
  const text = (value) => typeof value === 'string' && value !== '';
  const names = new Set();
  for (const popup of list) {
    if (!text(popup?.name)) throw new Error('svolder: a listed popup has a name, a string');
    const bad = (why) => new Error(`svolder: the listed popup ${popup.name}: ${why}`);
    if (names.has(popup.name)) throw bad('it is listed twice');
    names.add(popup.name);
    if (!text(popup.title)) throw bad('`title` is its title, a string');
    if (typeof popup.load !== 'function') throw bad('`load` imports its wire');
    if (popup.stays !== undefined && typeof popup.stays !== 'boolean') {
      throw bad('`stays` is true or false');
    }
    if (!popup.row) throw bad('`row` is its row in the menu: no popup is listed without one');
    if (!text(popup.row.label)) throw bad('its row has a `label`, the row\'s words');
    if (!SEES.includes(popup.row.sees)) {
      throw bad(`its row says who \`sees\` it: ${SEES.map((one) => `'${one}'`).join(' or ')}`);
    }
    if (popup.row.menu !== undefined && typeof popup.row.menu !== 'boolean') {
      throw bad('its row\'s `menu` is true or false: false for a popup the menu has no row for');
    }
  }
}
