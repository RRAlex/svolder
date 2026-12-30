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

/** The word's colours for the track's first scene as the feed drafts them: over the ground, at the energy a director starts with. */
const drafted = () => ({ loud: 0.4, land: 'ground' });
const forced = forcedPalette('colour', key, 0, drafted);

const feed = createFeed({});
feed.step(0.1, 100, { page });
feed.cover(null); // coverOf runs right after the track change, with no pixels yet
const after = feed.step(0.1, 200, { page });
assert.deepEqual(after.palette, forced, 'pal: holds after the cover feed in a live run');
const px = new Uint8ClampedArray(32 * 32 * 4);
for (let i = 0; i < 32 * 32; i++) px.set(i % 32 < 16 ? [210, 40, 50, 255] : [40, 70, 220, 255], i * 4);
feed.cover(px, null);
assert.deepEqual(feed.step(0.1, 300, { page }).palette, forced, 'pal: holds over a decoded cover');
assert.notDeepEqual(forced, palette(px, { title: 'Live Song', artist: 'Band' }, 0, drafted), 'the forced set differs from the real cover');

// the colours shown of the scene that comes (the ink's hearts, the daylight at a tunnel's end) are the ones it opens with, however loud the song
// has become by then, and also when the world it goes to is made ahead in between
for (const made of [false, true]) {
  let scenes = 0;
  for (let track = 0; track < 12; track++) {
    const own = createFeed({});
    const { director } = own;
    const step = director.step.bind(director);
    let energy = 0.1;
    let extra = [];
    director.step = (...args) => { const events = step(...args); director.state.groove.energy = energy; events.push(...extra); extra = []; return events; };
    const at = { ...PAGES.base, host: { ...PAGES.base.host, track: { headline: `Song ${track}`, artist: 'Band', cover: 'h1' } } };
    let ms = 100;
    const go = () => own.step(0.1, ms += 100, { page: at });
    go();
    for (let scene = 0; scene < 4; scene++) {
      energy = scene % 2 ? 1 : 0.1;
      const said = go().coming();
      assert.deepEqual(go().coming(), said, 'and it says the same again');
      energy = scene % 2 ? 0.1 : 1;
      if (made) extra = [{ type: 'vj-prepare', kind: 'ground', seed: 1 }];
      const old = go().palette;
      extra = [{ type: 'reseed', jump: true }];
      const now = go();
      assert.equal(now.scene, scene + 1);
      assert.deepEqual(now.palette, said, `song ${track}, scene ${scene + 1}`);
      assert.deepEqual(go().palette, said, 'and it keeps them');
      assert.notDeepEqual(said, old);
      scenes++;
    }
  }
  assert.equal(scenes, 48);
}
console.log('3 ok');
