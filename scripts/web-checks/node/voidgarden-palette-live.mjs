/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the palette word in a live run (scene-wire.js createFeed): with `?vg-debug=pal:colour` the colours
// stay the made-up cover's after a track change AND after the cover feed's `cover(null)` that follows it in the same
// tick (scene-wire's coverOf), and a real cover still gives its own colours without the word.
// Run: node voidgarden-palette-live.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.location = { search: '?vg-debug=pal:colour' };
const THEME = new URL('../../../bins/svolderd/web/themes/voidgarden', import.meta.url).href;
const { createFeed } = await import(`${THEME}/scene-wire.js`);
const { forcedPalette, palette } = await import(`${THEME}/palette.js`);
const PAGES = JSON.parse(readFileSync(new URL('./fixtures/voidgarden-pages.json', import.meta.url))).pages;

const page = { ...PAGES.base, host: { ...PAGES.base.host, track: { headline: 'Live Song', artist: 'Band', cover: 'h1' } } };
const key = 'Live Song\u0000Band';

const feed = createFeed({});
feed.step(0.1, 100, { page });
feed.cover(null); // coverOf runs right after the track change, with no pixels yet
const after = feed.step(0.1, 200, { page });
assert.deepEqual(after.palette, forcedPalette('colour', key), 'pal: holds after the cover feed in a live run');
const px = new Uint8ClampedArray(32 * 32 * 4);
for (let i = 0; i < 32 * 32; i++) px.set(i % 32 < 16 ? [210, 40, 50, 255] : [40, 70, 220, 255], i * 4);
feed.cover(px, null);
assert.deepEqual(feed.step(0.1, 300, { page }).palette, forcedPalette('colour', key), 'pal: holds over a decoded cover');
assert.notDeepEqual(forcedPalette('colour', key), palette(px, { title: 'Live Song', artist: 'Band' }), 'the forced set differs from the real cover');
console.log('2 ok');
