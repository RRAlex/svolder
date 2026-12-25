// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later
// Node harness for the themes' hands on a row of the computer's points: a value typed or stepped, a
// type chosen or the remove pressed on a row that was drawn goes to that row's point, though the
// list changed since it was drawn. The themes' real wires and draws on the real core over a jsdom page (dom.mjs); the post
// is a fake.
// Run: node theme-row-refs.mjs
import assert from 'node:assert/strict';
import { page } from './dom.mjs';
import { createCore } from '../../../bins/svolderd/web/core/core.js';
import { modelOf, pageWith, point } from './paper-rig.mjs';
import { wireComputer } from '../../../bins/svolderd/web/themes/paper/computer-wire.js';
import { computerTone } from '../../../bins/svolderd/web/themes/paper/draw/computer.js';
import { wireBands } from '../../../bins/svolderd/web/themes/nightdrive/bands-wire.js';
import { wirePoints } from '../../../bins/svolderd/web/themes/nightdrive/points-wire.js';
import { pointsTable } from '../../../bins/svolderd/web/themes/nightdrive/draw/bands.js';
import { ember } from '../../../bins/svolderd/web/themes/ember/bind.js';
import { installComputer } from '../../../bins/svolderd/web/themes/ember/computer.js';
import { patch } from '../../../bins/svolderd/web/themes/ember/computer-page.js';
import { pressedByKey } from '../../../bins/svolderd/web/themes/ember/computer-steps.js';
import { editorBody, toneSection } from '../../../bins/svolderd/web/themes/ember/draw/computer.js';
import { computerPoints } from '../../../bins/svolderd/web/themes/signal/draw/computer.js';
import { wireComputer as wireSignal } from '../../../bins/svolderd/web/themes/signal/computer-wire.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const at = (slot, f, g = 0) => ({ ...point('PK', f, g, 1), slot });
const THREE = [at(5, 500), at(2, 2000, 3), at(9, 8000, -2)];
const ABOVE = [at(1, 100, -6), ...THREE];
const LESS = [THREE[1], THREE[2]];

/** The core over a jsdom page holding the computer's points `list`, with the computer shown. */
function rig(html, list = THREE) {
  const jsdom = page(html);
  const { window, document } = jsdom;
  Object.assign(globalThis, {
    window, document, CSS: { escape: (s) => s }, requestAnimationFrame: (fn) => setTimeout(fn, 0),
    AbortController: window.AbortController,
  });
  const posts = [];
  let computer = modelOf({ points: list });
  // a read answers the computer as it is now, so a write's hold is let go on it
  const fetch = async (path, init) => {
    if (init?.method === 'POST') posts.push([path, JSON.parse(init.body)]);
    return { status: 200, ok: true, json: async () => ({ ok: true, computer }) };
  };
  globalThis.fetch = fetch;
  window.fetch = fetch;
  const core = createCore({
    page: pageWith('dac', computer), themes: [], window,
  });
  core.computer.flip('computer');
  const host = (points) => {
    computer = modelOf({ points });
    core.model.emit('host', { ...core.model.page().host, computer });
  };
  const click = (el, detail = 0) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
  const q = (selector) => document.querySelector(selector);
  const words = () => document.body.textContent;
  return { ...jsdom, core, posts, host, click, q, words };
}

/** Paper's tone section wired over the rig. */
function paper(list) {
  const r = rig('<div id="root"><div id="p-tone"></div></div>', list);
  const controller = new r.window.AbortController();
  r.q('#p-tone').innerHTML = computerTone(r.core.model.page(), { computer: r.core.computer });
  wireComputer({
    root: r.q('#root'), core: r.core, signal: controller.signal,
    live: { onSwitch() {}, onReading() {}, draw() {}, freeze() {} },
  });
  const type = (id, value) => {
    const cell = r.q(id);
    cell.focus();
    cell.value = value;
    cell.dispatchEvent(new r.window.Event('input', { bubbles: true }));
    return cell;
  };
  return { ...r, type, controller };
}
const sent = (r) => r.posts.map(([path, b]) => [path.replace('api/v1/host/eq/points/', ''), b.slot, b.g]);
const types = (r) => r.posts.map(([path, b]) => [path.replace('api/v1/host/eq/points/', ''), b.slot, b.type]);
/** Choose `type` in the select `el`, as a person does. */
const choose = (r, el, type) => {
  el.focus();
  el.value = type;
  el.dispatchEvent(new r.window.Event('change', { bubbles: true }));
};

await ok('paper_a_typed_value_follows_its_point_past_a_point_added_above', async () => {
  const r = paper();
  const cell = r.type('#p-c2g', '-6');
  r.host(ABOVE);
  r.key('Enter', { on: cell });
  await sleep(30);
  assert.deepEqual(sent(r), [['3', 2, -6]]);
});

await ok('paper_a_value_typed_in_the_last_row_follows_its_point_up', async () => {
  const r = paper();
  const cell = r.type('#p-c3g', '5');
  r.host(LESS);
  r.key('Enter', { on: cell });
  await sleep(30);
  assert.deepEqual(sent(r), [['2', 9, 5]]);
});

await ok('paper_a_value_typed_for_a_removed_point_is_put_back_and_said', async () => {
  const r = paper();
  const cell = r.type('#p-c2g', '5');
  r.host([THREE[0], THREE[2]]);
  r.key('Enter', { on: cell });
  await sleep(30);
  assert.deepEqual(r.posts, []);
  assert.match(r.words(), /That point moved/);
  assert.equal(cell.value, cell.defaultValue);
});

await ok('paper_an_arrow_in_a_cell_steps_the_rows_point', async () => {
  const r = paper();
  const cell = r.type('#p-c2g', '7');
  r.host(ABOVE);
  r.key('ArrowUp', { on: cell });
  await sleep(30);
  assert.deepEqual(sent(r).map(([row, slot]) => [row, slot]), [['3', 2]]);
});

await ok('paper_the_remove_of_a_row_removes_the_rows_point', async () => {
  const r = paper();
  r.type('#p-c3g', '7');
  r.host(LESS);
  r.click(r.q('#p-crm-3'));
  await sleep(30);
  assert.deepEqual(r.posts, [['api/v1/host/eq/points/2/remove', { slot: 9 }]]);
});

await ok('paper_a_type_chosen_from_a_rows_list_goes_to_the_rows_point', async () => {
  const r = paper();
  r.click(r.q('[data-act="c-type"][data-n="2"]'));
  r.host(ABOVE);
  const option = [...r.document.querySelectorAll('[role="option"]')].find((el) => el.textContent.trim() === 'HSC');
  r.click(option);
  await sleep(30);
  assert.deepEqual(types(r), [['3', 2, 'HSC']]);
});

/** Night drive's points table wired over the rig. */
function night() {
  const r = rig('<div id="wrap"></div>');
  const controller = new r.window.AbortController();
  const wrap = r.q('#wrap');
  wrap.innerHTML = pointsTable(r.core.computer.tone());
  const sheet = {
    wrap, body: () => wrap, isOpen: () => true,
    keep: { take() {}, drop() {}, dropLater() {} },
  };
  wireBands({
    core: r.core, sheet, view: { state: 'open' }, signal: controller.signal,
    live: { onReading() {}, onSwitch() {}, freeze() {} },
  });
  wirePoints({
    core: r.core, sheet, signal: controller.signal, act: { act: (f, v, call) => call(r.core.actions) },
  });
  return { ...r, controller };
}

await ok('nightdrive_a_stepper_of_a_row_steps_the_rows_point', async () => {
  const r = night();
  r.host(ABOVE);
  r.click(r.q('#nd-p2gp'));
  await sleep(400);
  assert.deepEqual([...new Set(sent(r).map(([row, slot]) => `${row}:${slot}`))], ['3:2']);
  r.controller.abort();
});

await ok('nightdrive_the_remove_of_a_row_removes_the_rows_point', async () => {
  const r = night();
  r.host(LESS);
  r.click(r.q('#nd-px-3'));
  await sleep(30);
  assert.deepEqual(r.posts, [['api/v1/host/eq/points/2/remove', { slot: 9 }]]);
  r.controller.abort();
});

await ok('nightdrive_a_typed_value_and_a_chosen_type_go_to_the_rows_point', async () => {
  const r = night();
  const field = r.q('#nd-p2g');
  field.focus();
  field.value = '-6';
  r.host(ABOVE);
  r.key('Enter', { on: field });
  await sleep(30);
  assert.deepEqual(sent(r), [['3', 2, -6]]);
  r.controller.abort();
  const s = night();
  s.host(ABOVE);
  choose(s, s.q('#nd-p2t'), 'HSC');
  await sleep(30);
  assert.deepEqual(types(s), [['3', 2, 'HSC']]);
  s.controller.abort();
});

/** Ember's computer side wired over the rig, with the tone part drawn. */
function emberRig(list) {
  const r = rig('<div id="root"></div>', list);
  const controller = new r.window.AbortController();
  ember.core = r.core;
  ember.signal = controller.signal;
  const view = r.core.computer.view();
  r.q('#root').innerHTML = toneSection(view);
  installComputer({ readWaiting() {} });
  return { ...r, controller };
}

await ok('ember_the_remove_and_the_stepper_of_a_row_go_to_the_rows_point', async () => {
  const r = emberRig();
  r.host(LESS);
  r.click(r.q('#part-tone [data-comp="remove"][data-n="3"]'));
  await sleep(30);
  assert.deepEqual(r.posts, [['api/v1/host/eq/points/2/remove', { slot: 9 }]]);
  r.controller.abort();
  const s = emberRig();
  s.core.computer.pick(2);
  const box = s.document.createElement('div');
  box.innerHTML = editorBody(s.core.computer.tone().points[1], false);
  s.q('#part-tone').append(box);
  s.host(ABOVE);
  pressedByKey(box.querySelector('[data-comp="step"][data-param="g"][data-dir="1"]'));
  await sleep(30);
  assert.deepEqual([...new Set(sent(s).map(([row, slot]) => `${row}:${slot}`))], ['3:2']);
  s.controller.abort();
});

await ok('ember_a_typed_value_and_a_chosen_type_go_to_the_rows_point', async () => {
  const r = emberRig();
  r.click(r.q('#part-tone [data-comp="cell"][data-n="2"][data-param="g"]'));
  const input = r.q('#part-tone [data-comp="cell"] input');
  input.value = '-6';
  r.host(ABOVE);
  r.key('Enter', { on: input });
  await sleep(30);
  assert.deepEqual(sent(r), [['3', 2, -6]]);
  r.controller.abort();
  const s = emberRig();
  s.host(ABOVE);
  choose(s, s.q('#part-tone select[data-comp="type"][data-n="2"]'), 'HSC');
  await sleep(30);
  assert.deepEqual(types(s), [['3', 2, 'HSC']]);
  s.controller.abort();
});

await ok('ember_a_cell_of_a_row_with_no_ref_is_still_written', async () => {
  const r = emberRig([]);
  r.click(r.q('#part-tone [data-comp="cell"][data-param="g"]'));
  const input = r.q('#part-tone [data-comp="cell"] input');
  input.value = '3';
  r.key('Enter', { on: input });
  await sleep(30);
  assert.deepEqual(r.posts.map(([path, b]) => [path, b.g]), [['api/v1/host/eq/points/1', 3]]);
  r.controller.abort();
});

// A table patched in place (a drag or a held stepper) shows another point in a row than the one it
// was drawn for: the row's controls go to the point it shows now.
await ok('nightdrive_a_row_patched_in_place_names_the_point_it_shows', async () => {
  const r = night();
  const press = new r.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 });
  Object.defineProperty(press, 'pointerType', { value: 'mouse' });
  Object.defineProperty(press, 'pointerId', { value: 1 });
  Object.defineProperty(press, 'isPrimary', { value: true });
  r.q('#nd-p3gp').dispatchEvent(press);
  r.host(ABOVE);
  r.core.computer.repick(null);
  r.posts.length = 0;
  r.click(r.q('#nd-px-2'));
  await sleep(30);
  assert.deepEqual(r.posts.filter(([path]) => path.endsWith('remove')), [['api/v1/host/eq/points/2/remove', { slot: 5 }]]);
  r.controller.abort();
});

await ok('ember_a_row_and_its_editor_patched_in_place_name_the_point_they_show', async () => {
  const r = emberRig();
  r.core.computer.pick(2);
  patch();
  const box = r.q('#part-tone .bedit');
  r.host(ABOVE);
  patch();
  pressedByKey(box.querySelector('[data-comp="step"][data-param="g"][data-dir="1"]'));
  await sleep(30);
  assert.deepEqual([...new Set(sent(r).map(([row, slot]) => `${row}:${slot}`))], ['2:5']);
  r.posts.length = 0;
  r.click(r.q('#part-tone [data-comp="remove"][data-n="2"]'));
  await sleep(30);
  assert.deepEqual(r.posts, [['api/v1/host/eq/points/2/remove', { slot: 5 }]]);
  r.controller.abort();
});

/** Signal's shelf wired over the rig, the points' table in it. */
function signalRig() {
  const r = rig('<div id="root"><div id="sg-open"></div><div id="sg-shelf"></div></div>');
  const controller = new r.window.AbortController();
  const keep = { take() {}, drop() {}, dropLater() {} };
  r.q('#sg-shelf').innerHTML = computerPoints(r.core.computer.tone(), { inert: false });
  wireSignal({
    root: r.q('#root'), core: r.core, view: { state: 'open' }, keep, shelfKeep: keep, release() {},
    live: { onSwitch() {}, onReading() {}, draw() {} }, signal: controller.signal,
  });
  return { ...r, controller };
}

await ok('signal_the_remove_of_a_row_removes_the_rows_point', async () => {
  const r = signalRig();
  r.host(LESS);
  r.click(r.q('#sg-crm-3'));
  await sleep(30);
  assert.deepEqual(r.posts, [['api/v1/host/eq/points/2/remove', { slot: 9 }]]);
  r.controller.abort();
});

await ok('signal_a_typed_value_and_a_chosen_type_go_to_the_rows_point', async () => {
  const r = signalRig();
  const field = r.q('#sg-cf-2g');
  field.focus();
  field.value = '-6';
  r.host(ABOVE);
  r.key('Enter', { on: field });
  await sleep(30);
  assert.deepEqual(sent(r), [['3', 2, -6]]);
  r.controller.abort();
  const s = signalRig();
  s.host(ABOVE);
  choose(s, s.q('#sg-ct-2'), 'HSC');
  await sleep(30);
  assert.deepEqual(types(s), [['3', 2, 'HSC']]);
  s.controller.abort();
});

console.log(`theme-row-refs: ${n} passed`);
process.exit(0);
