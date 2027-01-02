/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The sheet kept up to date: what the core's store says, put into the sheet's sections. Each
// section is drawn by its function in draw/ from the model as it is, into the element of its name
// (`#p-<name>`). A change of the whole model draws every section; a part that changed draws the
// sections that show it (a reading of the meters moves their needles in place); the host and the
// fleet draw Now playing, the title and the notes, and so does a reading of the volume (the notes
// tell the last change); the stream's state fades or stills the sheet and rewrites the title's
// line.
//
// A section in use is not redrawn under the person's hand: a gesture or an open list freezes it,
// and the change that came meanwhile is drawn from the newest model once the freeze ends, never
// from the copy at the freeze's start (the holds on a section are counted by
// `core.freeze.keeper`).
// Every draw ends by putting the marks in their places
// (place.js) and telling the frame to follow the button to its slot.

import { createHolds } from '../../core/holds.js';
import { QUICK, SECTIONS } from './draw/sheet.js';
import { clearMoved, placeNotes } from './marks.js';
import { place } from './place.js';

/** The parts of a device each section shows, by the model's names; `'*'` is every part. */
export const PARTS_OF = {
  title: ['link', 'card', 'facts', 'controls', 'playing'],
  card: ['card'],
  volume: ['volume'],
  tone: ['tone', 'presets'],
  controls: ['controls'],
  power: ['power'],
  meters: ['meters'],
  presets: ['presets'],
  'device-presets': ['device_presets'],
  playing: ['playing'],
  device: [],
  notes: '*',
  foot: [],
};

/** The stream's states in which the sheet cannot be used: it is faded (lost) or still (waiting)
 * and `inert`. */
const STILL = { lost: 'faded', waiting: 'waiting' };

/** A selector for the element of `box` that has the focus, to find its twin after the box is drawn
 * again: its id, or its `data-act`; nothing when the focus is elsewhere. */
function focusOf(box) {
  const active = globalThis.document?.activeElement;
  if (!active || !box.contains?.(active)) return null;
  if (active.id) return `#${active.id}`;
  return active.dataset?.act ? `[data-act="${active.dataset.act}"]` : null;
}

/** The id of the element of point `to` that stands where the one with `id` stood for point `from`
 * (its mark, its cell, its type word, its cross); nothing when `id` is none of those. */
function renumbered(id, from, to) {
  const found = /^(p-pt-|p-crm-|p-ct|p-c)(\d+)(.*)$/.exec(id ?? '');
  return found && Number(found[2]) === from ? `${found[1]}${to}${found[3]}` : null;
}

/**
 * Keep the sheet in `root` up to date for `core`, until `signal` aborts. `view` is the facts about
 * the screen the sections draw by (`{ phone, state, coarse, now }`), which this keeps current
 * where it knows (`state`). Returns `{ drawAll, draw, freeze, frozen, onReading, stop }`.
 */
export function createLive({ core, root, signal, view }) {
  const store = core.model;
  const holds = createHolds({ store, signal, device: () => store.shown(), draw });
  const {
    frozen, leave, onSwitch, onReading, stop,
  } = holds;
  /** The sections held by a gesture, not only by an open list or form. */
  const gesturing = new Set();
  /** What the tone section's element was last drawn with, by element: a host reading that changes
   * nothing the section draws (a climb's tick moves the levels, not the words) draws nothing. */
  const toneDrawn = new WeakMap();

  /** Draw the section `name` from the model as it is; nothing while it is held (it is drawn when
   * the hold ends). Says whether it was drawn. */
  function paint(name) {
    const box = root.querySelector(`#p-${name}`);
    if (!holds.may(name) || !box) return false;
    // A reading that changes what moves (the needle, its words) is put in place, so what has the
    // focus keeps it; anything else is drawn again, the focus put back where it was.
    if (QUICK[name]?.(box, store.page(), store.device(), view)) return true;
    // The notes tell the last change: the keeper looks at the model before they are drawn.
    if (name === 'notes') view.changes?.seen(store.device(), view.now, view.log?.() ?? []);
    // The notes a phone moved after their sections go with the band's own, and the focus one of
    // them had goes to its twin.
    const active = globalThis.document?.activeElement;
    const moved = name === 'notes' && active?.id && active.matches?.('.pn.moved') ? `#${active.id}` : null;
    if (name === 'notes') clearMoved(root);
    const focused = focusOf(box) ?? moved;
    // the computer's table keeps its place in the list when it is drawn again
    const scrolled = box.querySelector('#p-ptsbox')?.scrollTop ?? 0;
    const html = SECTIONS[name]?.(store.page(), store.device(), view) ?? '';
    if (name === 'tone') {
      if (toneDrawn.get(box) === html) return false;
      toneDrawn.set(box, html);
    }
    box.innerHTML = html;
    const scroller = box.querySelector('#p-ptsbox');
    if (scroller && scrolled > 0) scroller.scrollTop = scrolled;
    if (focused) box.querySelector(focused)?.focus({ preventScroll: true });
    // The slot the frame's button sits over is part of the title, which was just drawn again.
    if (name === 'title') core.frame.anchor(box.querySelector('.paper-slot'), { fixed: true });
    return true;
  }

  /** The marks are in place and the button follows its slot. */
  function settle() {
    place(root);
    placeNotes(root, view);
    core.frame.realign();
  }

  /** The sheet's classes for the stream's state: faded while it is lost, still while the page waits
   * for the device again, both out of reach of the person. */
  function stillness() {
    const sheet = root.querySelector('#paper');
    if (!sheet) return;
    for (const [state, name] of Object.entries(STILL)) {
      sheet.classList.toggle(name, view.state === state);
    }
    // A gesture in hand is not cut short: the sheet turns inert when it ends. An open list or form
    // does not keep the sheet usable: it stays open, with what was typed, and is usable again on wake.
    sheet.inert = view.state in STILL && gesturing.size === 0;
  }

  function draw(name) {
    if (paint(name)) settle();
  }

  function drawAll() {
    view.state = store.state();
    stillness();
    let any = false;
    for (const name of Object.keys(PARTS_OF)) any = paint(name) || any;
    if (any) settle();
  }

  /** Another device is shown than the one the sections were drawn for: whatever was open on the
   * old one (a list, a form, a question, a scale in hand) is closed first, so nothing held keeps
   * the old device's words on the sheet and no click is read against the new one's. */
  function switched() {
    if (!holds.moved()) return;
    view.changes?.baseline(store.device());
    leave();
  }

  onReading('model', () => {
    switched();
    view.changes?.baseline(store.device());
    drawAll();
  });
  onReading('device', ({ device }) => {
    if (device !== store.shown()) return;
    switched();
    drawAll();
  });
  onReading('part', ({ device, name }) => {
    if (device !== store.shown()) return;
    for (const [section, parts] of Object.entries(PARTS_OF)) {
      if (parts === '*' || parts.includes(name)) draw(section);
    }
  });
  // The sections the computer's side flips with the device's: the volume, the tone, its presets.
  const FLIPPED = ['volume', 'tone', 'presets'];
  /** The side drawn when the sections last looked: a host read that makes the computer unusable
   * (or usable again) takes the side with it. */
  let side = core.computer.side();
  for (const event of ['host', 'fleet']) {
    onReading(event, () => {
      const now = core.computer.side();
      if (now === 'computer' || now !== side) FLIPPED.forEach(draw);
      side = now;
      draw('playing');
      draw('title');
      draw('notes');
      // the card offers the computer while it can be used
      draw('card');
    });
  }
  // The person flipped the side: whatever was open or in hand on the other side ends (as for
  // another device shown), then the sheet is drawn for the side. What this viewer changed on the
  // computer and the daemon has taken is drawn again once the model has been read.
  // An edit that ended moved a point in the table's frequency order: the focus on its mark follows
  // it (the core moves the point in hand).
  let refocus = null;
  holds.until(core.computer.on(({ type, from, to }) => {
    if (type === 'flip') {
      side = core.computer.side();
      leave();
      drawAll();
    } else if (type === 'moved') {
      refocus = renumbered(globalThis.document?.activeElement?.id, from, to);
    } else if (type === 'settled' && side === 'computer') {
      FLIPPED.forEach(draw);
      draw('notes');
      if (refocus !== null) globalThis.document?.getElementById(refocus)?.focus({ preventScroll: true });
      refocus = null;
    }
  }));
  // A reading of the meters moves their needles in place.
  onReading('meters', (data) => {
    if ((data?.device ?? store.shown()) === store.shown()) draw('meters');
  });
  // A reading of the volume (a glide's steps, a write's echo) moves the needle in place.
  onReading('volume', (data) => {
    if ((data?.device ?? store.shown()) !== store.shown()) return;
    draw('volume');
    draw('notes');
  });
  onReading('state', (state) => {
    view.state = state;
    stillness();
    draw('title');
    // a page that waits or rests offers no computer on its card
    draw('card');
  });

  if (signal.aborted) stop();

  return {
    drawAll,
    draw,

    /** Hold the section `name` (`on`) or let it go: what came while it was held is drawn now.
     * `gesture` says a gesture is part of the hold (not only an open list or form). */
    freeze(name, on, gesture = true) {
      // What the hand does to the section's elements is not what was drawn.
      if (on && name === 'tone') toneDrawn.delete(root.querySelector('#p-tone'));
      if (on && gesture) gesturing.add(name);
      else gesturing.delete(name);
      stillness();
      holds.freeze(name, on);
    },

    frozen,
    onSwitch,
    onReading,
    stop,
  };
}
