/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The HUD over the scene and its fade. The top line, the volume and the EQ line are drawn from the
// model; after a time with no input they fade out (opacity only: they stay in the accessibility
// tree and the tab order) and any input brings them back at once. A volume that moves without this
// page's own ask shows the volume for 5 s. Trouble (the stream lost, a card, a fault, the page
// reading again) holds the fade off, and trouble arriving while faded brings the top line back.

import { createIdleFade, fadeAfter as keptFade, runLater } from '../../core/idle-fade.js';
import { TITLE, statusOf } from '../../core/title.js';
import { CROSSFEED, LOUDNESS, SOUND, SPEAKERS, TUBE } from '../../core/popups/listed.js';
import { eqMarkup, noVolumeMarkup } from './draw/hud.js';
import { inertOf } from '../../core/page-mood.js';
import { outrunVolume } from './draw/volume.js';
import { eqLine, topLine, volumeOf } from './hud.js';

/** How long a volume that moved elsewhere shows while the HUD is faded, ms. */
export const SHOW_VOLUME_MS = 5000;

/** How long the HUD (and the dash with it) waits with no input before it fades, seconds. */
export const FADE_AFTER_S = 15;

/** The idle time the person kept, in seconds, 15 when none. */
export const fadeAfter = (prefs) => keptFade(prefs, FADE_AFTER_S);

/**
 * The fade of `root` (its class `nd-faded`, core/idle-fade.js `createIdleFade`), with `showVolume(ms)`
 * beside it, which shows the volume alone for `ms` while the rest is faded.
 */
export function createFade({ root, schedule = runLater, ...how }) {
  const classes = root.classList;
  const fade = createIdleFade({ root, schedule, cls: 'nd-faded', ...how });
  let cancelVolume = null;

  function endVolume(quick) {
    cancelVolume?.();
    cancelVolume = null;
    if (!classes.contains('nd-vol-on')) return;
    classes.remove('nd-vol-on');
    // the volume goes back quicker than the rest, so its 5 s are over by the 6th
    if (quick) classes.add('nd-vol-back');
  }

  fade.watch(() => {
    classes.remove('nd-vol-back');
    endVolume(false);
  });

  return {
    ...fade,

    showVolume(ms) {
      if (!fade.faded()) return;
      cancelVolume?.();
      classes.remove('nd-vol-back');
      classes.add('nd-vol-on');
      cancelVolume = schedule(() => {
        cancelVolume = null;
        endVolume(true);
      }, ms);
    },

    stop() {
      fade.stop();
      endVolume(false);
      classes.remove('nd-vol-back');
    },
  };
}

/** What stands for a reading of the volume: a change in it is what shows the volume again. */
const keyOf = (v) => (v ? `${v.raw ?? v.text ?? ''}|${Boolean(v.muted)}` : '');

/**
 * Wire the HUD in `root` (`.nd-top`, `.nd-vol`, `.nd-eq`) to `core` and `view`. The volume's number is
 * the step the core draws (`core.volume.step`). Returns `{ draw(page), fade, stop() }`.
 */
export function wireHud({
  root, core, view, now = () => globalThis.performance.now(), schedule, doc,
}) {
  const left = root.querySelector('.nd-left');
  const right = root.querySelector('.nd-right');
  const volume = root.querySelector('.nd-vol');
  const eq = root.querySelector('.nd-eq');
  const page = root.querySelector('#nightdrive');
  const fade = createFade({
    after: fadeAfter(core.prefs), root: page, now, ...(schedule ? { schedule } : {}), ...(doc ? { doc } : {}),
  });
  let drawn = { volume: null, eq: null };
  let seen = null;
  let seenComputer = null;

  /** What stands for a reading of the computer's volume while it is the side shown, else nothing. */
  const computerKey = () => {
    if (core.computer.side() !== 'computer') return '';
    const v = core.computer.volumeOf(core.model.page());
    return `${v.pct}|${v.muted}`;
  };

  const put = (el, name, html) => {
    if (drawn[name] === html) return;
    drawn[name] = html;
    // a stage word the keyboard is on is found again by its id once the line is drawn
    const focus = el.contains?.(el.ownerDocument?.activeElement) ? el.ownerDocument.activeElement.id : '';
    el.innerHTML = html;
    if (focus) el.querySelector(`#${CSS.escape(focus)}`)?.focus({ preventScroll: true });
  };

  function drawVolume(model, comp) {
    const v = volumeOf(model, comp, core.volume.step());
    if (v.none) put(volume, 'volume', noVolumeMarkup(v.none));
    else put(volume, 'volume', v.figures ? outrunVolume(v) : '');
  }

  // the path's line says its whole text in its title while it is cut (style.css)
  function whole() {
    const words = right.textContent;
    if (right.scrollWidth > right.clientWidth) right.title = words;
    else right.removeAttribute?.('title');
  }
  const Observer = root.ownerDocument?.defaultView?.ResizeObserver;
  const sized = Observer ? new Observer(whole) : null;
  sized?.observe(right);

  function draw(model) {
    const top = topLine(model, view.state);
    left.textContent = top.left;
    right.textContent = top.right;
    right.className = `nd-right${top.tone ? ` ${top.tone}` : ''}`;
    whole();
    // the verdict's line pushes the EQ line down where the keys stand by the menu button (style.css)
    if (top.right) page.classList.add('nd-verdict');
    else page.classList.remove('nd-verdict');
    const comp = core.computer.view();
    const line = eqLine(model, comp, comp ? core.computer.levelsOf(model) : null);
    put(eq, 'eq', eqMarkup(line, !inertOf(model)));
    eq.hidden = !line;
    drawVolume(model, comp);
    seen ??= keyOf(model.device?.volume);
    seenComputer ??= computerKey();
    fade.hold(statusOf(model, view.state) !== TITLE.connected);
  }

  // A stage word of the EQ line opens the Sound popup at its tab (the Space word at Virtual speakers while they play,
  // else Crossfeed); the line's other words take no pointer.
  const TABS = { eq: null, speakers: SPEAKERS, crossfeed: CROSSFEED, off: CROSSFEED, loudness: LOUDNESS, tube: TUBE };
  eq.addEventListener('click', (event) => {
    const el = event.target.closest?.('[data-act="stage"]');
    if (el) core.router.open(SOUND, TABS[el.dataset.stage === 'space' ? el.dataset.kind : el.dataset.stage]);
  });

  const off = core.model.on('volume', (data) => {
    const store = core.model;
    if ((data.device ?? store.shown()) !== store.shown()) return;
    const key = keyOf(store.page().device?.volume);
    if (key === seen) return;
    seen = key;
    if (!core.volume.own(data.raw)) fade.showVolume(SHOW_VOLUME_MS);
  });
  const offStep = core.volume.on((url) => {
    if (url === core.model.shown()) drawVolume(core.model.page(), core.computer.view());
  });

  // The computer's volume moved by another hand shows the volume again, as the device's does.
  const offHost = core.model.on('host', () => {
    const key = computerKey();
    if (key === seenComputer) return;
    const first = seenComputer === null;
    seenComputer = key;
    if (!first && key !== '') fade.showVolume(SHOW_VOLUME_MS);
  });

  return {
    draw,
    fade,
    stop() {
      off();
      offStep();
      offHost();
      sized?.disconnect();
      fade.stop();
    },
  };
}
