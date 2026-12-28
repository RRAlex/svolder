/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The values the menu's rows keep (Motion, Audio panel, Panel fades, Detail, Renderer) and the time
// the dash waits before it fades. Pure: the prefs in; words and values out.

import { fadeAfter as keptFade } from '../../core/idle-fade.js';

export { inertOf } from '../../core/page-mood.js';

/** How long the chrome (the dash, the HUD, the panel and the frame's button) waits with no input
 * before it fades away, seconds: 3, and 4 on a phone. */
export const FADE_AFTER_S = 3;
export const FADE_AFTER_PHONE_S = 4;

/** The idle time the person kept, in seconds; the default (`phone`'s or the desktop's) when none. */
export const fadeAfter = (prefs, phone = false) => keptFade(prefs, phone ? FADE_AFTER_PHONE_S : FADE_AFTER_S);

/** The rows' values, in the order the menu lists them, and the first of each is the default. */
export const CHOICES = Object.freeze({
  motion: ['full', 'calm', 'still'],
  panel: ['panel', 'spread', 'off'],
  detail: ['auto', 'high', 'low'],
  renderer: ['auto', 'webgpu', 'webgl2'],
});

/** The words of each value in the menu. */
export const CHOICE_WORDS = Object.freeze({
  motion: { full: 'Full', calm: 'Calm', still: 'Still' },
  panel: { panel: 'Panel', spread: 'Spread', off: 'Off' },
  detail: { auto: 'Auto', high: 'High', low: 'Low' },
  renderer: { auto: 'Auto', webgpu: 'WebGPU', webgl2: 'WebGL2' },
});

/** The words of the menu's rows: each group's heading and the switches. */
export const ROW_WORDS = Object.freeze({
  motion: 'Motion',
  panel: 'Audio panel',
  fades: 'Pin features panel',
  detail: 'Detail',
  renderer: 'Renderer',
  slowStart: 'Slow start',
  controls: 'Device controls…',
});

/** The value of the pref `name` when it is one of `name`'s values, else `fallback` (the first). */
export function choiceOf(prefs, name, fallback = CHOICES[name][0]) {
  const kept = prefs?.get?.(name, null);
  return CHOICES[name].includes(kept) ? kept : fallback;
}

/** Whether the panel fades with the rest of the chrome: on unless the person pinned it (the menu's
 * `Pin features panel` row keeps `false` here). */
export const panelFades = (prefs) => prefs?.get?.('panel-fades', true) !== false;

/** Whether the slow-start option is on (the menu's `Slow start` row keeps `true`; off unless set). */
export const slowStartOn = (prefs) => prefs?.get?.('slow-start', false) === true;

/** The audio panel's mode after `mode`, as `A` cycles it: Panel, Spread, Off, Panel. */
export function nextPanel(mode) {
  const list = CHOICES.panel;
  return list[(list.indexOf(mode) + 1) % list.length];
}

/**
 * The prefs of a mount, read and written through `kept` (the core's prefs, or nothing). A value
 * the browser refused to keep (a private window, blocked site data) is held in `memory`, so it
 * reads back as set; the theme passes one Map to every mount, so it stands until the page is closed.
 */
export function withMemory(kept, memory = new Map()) {
  return {
    get: (name, fallback) => (memory.has(name)
      ? memory.get(name) : kept?.get?.(name, fallback) ?? fallback),
    set(name, value) {
      const stored = kept?.set?.(name, value) ?? false;
      if (stored) memory.delete(name);
      else memory.set(name, value);
      return stored;
    },
    remove(name) {
      memory.delete(name);
      kept?.remove?.(name);
    },
  };
}
