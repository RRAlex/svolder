/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// What Void Garden compiles in the background before it first shows (layers/ahead.js) and how long it is kept out of a live
// frame till then: a pass over the picture, a compute pass, and the VJ's ask for the next world that came too early.
// Run: node voidgarden-ahead.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scanModule } from './fixtures/alloc-scan.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const { createAhead, computeAhead } = await import(`${WEB}layers/ahead.js`);
const { inLine } = await import(`${WEB}gpu.js`);

let count = 0;
const ok = async (name, fn) => { await fn(); count++; console.log(`ok ${name}`); };
const settle = () => new Promise((r) => { setTimeout(r, 0); });

function stage() {
  const renderer = { target: 'a pass', setRenderTarget(t) { this.target = t; } };
  const asked = [];
  const ctx = {
    gpu: { renderer },
    chain: {
      compile(draw, wanted) {
        return new Promise((resolve, reject) => { asked.push({ draw, wanted, resolve, reject }); });
      },
    },
  };
  return { ctx, renderer, asked };
}

await ok('a_new_pass_is_kept_off_live_frames_until_its_compile_has_settled_and_is_compiled_once', async () => {
  for (const end of ['resolve', 'reject']) {
    const { ctx, renderer, asked } = stage();
    const ahead = createAhead(ctx);
    const pass = { name: 'flash' };
    const drawn = [];
    const draw = (p) => drawn.push([p, renderer.target]);
    assert.equal(ahead.ready(pass, draw, true), false);
    assert.equal(ahead.ready(pass, draw, true), false);
    assert.equal(asked.length, 1, 'asked for once');
    assert.equal(drawn.length, 0, 'and not drawn by the ask');
    assert.equal(asked[0].wanted(), true);
    asked[0].draw();
    assert.deepEqual(drawn, [[pass, null]], 'compiled as it is drawn: on the canvas');
    asked[0][end](new Error('lost'));
    await settle();
    assert.equal(ahead.ready(pass, draw, true), true, `after the compile's ${end}`);
    assert.equal(asked.length, 1);
  }
});

await ok('a_still_waits_for_nothing_and_neither_does_a_page_that_cannot_compile_ahead', () => {
  const { ctx, asked } = stage();
  assert.equal(createAhead(ctx).ready({}, () => {}, false), true);
  assert.equal(asked.length, 0);
  assert.equal(createAhead({ gpu: ctx.gpu, chain: {} }).ready({}, () => {}, true), true);
  assert.equal(createAhead({ gpu: ctx.gpu }).ready({}, () => {}, true), true);
});

await ok('a_pass_let_go_is_not_compiled_any_more_and_is_disposed_after_the_compile_under_way', async () => {
  const { ctx, renderer, asked } = stage();
  const ahead = createAhead(ctx);
  const pass = {};
  let release;
  const running = inLine(renderer, () => new Promise((r) => { release = r; }));
  await settle();
  ahead.ready(pass, () => {}, true);
  let disposed = 0;
  ahead.free(pass, () => disposed++);
  assert.equal(asked[0].wanted(), false, 'its compile, if it has not begun, is dropped');
  assert.equal(disposed, 0, 'a compile runs: nothing is freed under it');
  release();
  await running;
  await settle();
  assert.equal(disposed, 1);
  asked[0].resolve();
  await settle();
  assert.equal(ahead.ready(pass, () => {}, true), false, 'the old compile says nothing of a pass that was let go');
  ahead.free({}, () => disposed++);
  assert.equal(disposed, 2, 'with no compile running it goes at once');
});

await ok('compute_passes_are_compiled_from_the_second_live_frame_on_and_ready_once_they_are', async () => {
  const asked = [];
  let release;
  const gpu = { compileCompute(passes) { asked.push(passes); return new Promise((r) => { release = r; }); } };
  const passes = [{}, {}];
  const ahead = computeAhead(gpu, passes);
  for (let i = 0; i < 5; i++) ahead.tick(false);
  assert.equal(asked.length, 0, 'a still asks for nothing');
  ahead.tick(true);
  assert.equal(asked.length, 0, 'the first picture does not wait behind it');
  assert.equal(ahead.making, false);
  for (let i = 0; i < 5; i++) ahead.tick(true);
  assert.deepEqual(asked, [passes], 'once');
  assert.equal(ahead.ready, false);
  assert.equal(ahead.making, true, 'no frame runs a pass that is half made');
  release();
  await settle();
  assert.equal(ahead.ready, true);
  assert.equal(ahead.making, false);
  assert.equal(computeAhead(gpu, []).ready, true, 'nothing to compile');
  assert.equal(computeAhead({}, passes).ready, true, 'nothing that compiles');
});

await ok('the_asks_of_the_first_seconds_are_kept_until_the_first_picture', () => {
  const src = readFileSync(new URL(`${WEB}scene-wire.js`, import.meta.url), 'utf8');
  const taken = /if \(run\.nextWorld && run\.layers && run\.compiled === true && run\.draws > 0\) \{\s*run\.layers\.prepare\?\.\(run\.nextWorld\.kind, run\.nextWorld\.seed\);\s*run\.nextWorld = null;/;
  assert.match(src, taken, 'the VJ\'s ask for the next world waits for the first draw');
  assert.match(src, /e\.type === 'vj-prepare'\) run\.nextWorld = e;/);
});

await ok('nothing_of_it_allocates_on_a_frame', () => {
  const src = readFileSync(new URL(`${WEB}layers/ahead.js`, import.meta.url), 'utf8');
  assert.deepEqual(scanModule(src, []).filter((l) => !/step functions found/.test(l)), []);
});

console.log(`voidgarden-ahead: ${count} passed`);
