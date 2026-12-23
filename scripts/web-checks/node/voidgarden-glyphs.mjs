/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's type lens feed (themes/voidgarden/layers/glyph-lens.js, tsl/lens-type.js, the type
// style of tsl/lens.js): the words as atlas cells in groups of one to three, the lines of each layout, the live feed (a
// still, a frame with no VJ and Still motion draw the fixture title in a fixed layout; a title loaded changes nothing
// in a frame that is not live; a snare cuts, a drop turns the layout, a kick pops, all fading), the uniforms written
// from the feed, and what the shader source guarantees (the lines gated by their length, the atlas, soft edges).
// Run: node voidgarden-glyphs.mjs [part of a case's name]. `VG_THEME` points the harness at another copy of the theme.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const read = (path) => readFileSync(new URL(path, THEME), 'utf8');

let n = 0;
const only = process.argv[2];
const ok = async (name, fn) => {
  if (only && !name.includes(only)) return;
  await fn();
  n++;
  console.log('ok', name);
};

const { createGlyphFeed, TYPE, FIXTURE, TEXT_STYLES } = await load('layers/glyph-lens.js');
const { CHARS, charIndex } = await load('layers/marks-plan.js');
const { createGlyphUniforms } = await load('tsl/lens-type.js');
const { RAMP_CELLS } = await load('tsl/lens-ascii.js');

const cellsOf = (text) => [...text].map((c) => charIndex(c));
const live = { live: true, level: 1, events: null, title: 'Midnight Run', artist: 'The Fixtures' };
/** The words on screen as strings, one per line. */
const linesOf = (f) => {
  const out = [];
  for (let k = 0; k < TYPE.lines; k++) {
    const at = k * TYPE.per;
    const len = f.state.lay[at + 1];
    if (len > 0) out.push(Array.from(f.text.slice(f.state.lay[at], f.state.lay[at] + len)).map((c) => CHARS[c]).join(''));
  }
  return out;
};
const snare = [{ type: 'snare', amp: 1 }];

await ok('the text styles are the two the lens rotates', () => {
  assert.deepEqual([...TEXT_STYLES], ['type', 'ascii']);
});

await ok('a still draws the fixture title in a fixed layout: whole words, one to three lines', () => {
  const f = createGlyphFeed();
  f.step(1 / 60, { live: false });
  assert.equal(FIXTURE.title, 'Midnight Run');
  assert.deepEqual(linesOf(f), ['MIDNIGHT', 'RUN']);
  assert.ok(f.state.n > 0);
  assert.equal(f.state.lay[2], Math.fround(0.08), 'layout 0: left edge');
  assert.ok(f.text.slice(f.state.n).every((c) => c === -1));
});

await ok('a live track: its words in groups, the same words from the title as the cells say', () => {
  const f = createGlyphFeed();
  f.step(1 / 60, { ...live, title: 'Aurora Borealis Drift', artist: 'Kora' });
  const first = linesOf(f);
  assert.ok(first.length >= 1 && first.length <= TYPE.lines);
  for (const line of first) assert.ok(['AURORA', 'BOREALIS', 'DRIFT'].includes(line), line);
  const f2 = createGlyphFeed();
  f2.step(1 / 60, { ...live, title: 'Aurora Borealis Drift', artist: 'Kora' });
  assert.deepEqual(linesOf(f2), first, 'the same track starts the same');
});

await ok('title and artist words are never in one group; the artist is set smaller', () => {
  const f = createGlyphFeed();
  f.step(1 / 60, { ...live, title: 'Aurora', artist: 'Kora' });
  const roles = new Set();
  const heights = {};
  for (let i = 0; i < 6; i++) {
    roles.add(f.state.role);
    heights[f.state.role] = f.state.lay[4];
    f.step(1 / 60, { ...live, title: 'Aurora', artist: 'Kora', events: snare });
  }
  assert.deepEqual([...roles].sort(), [0, 1]);
  assert.ok(heights[1] < heights[0], 'artist smaller');
});

await ok('a long word is cut to the cells of a word; accents fold; nothing is shown for no track', () => {
  const f = createGlyphFeed();
  f.step(1 / 60, { ...live, title: 'Supercalifragilisticexpialidocious', artist: '' });
  assert.ok(f.state.lay[1] <= TYPE.wordMax);
  f.step(1 / 60, { ...live, title: 'Café', artist: '' });
  assert.deepEqual(linesOf(f), ['CAFE']);
  f.step(1 / 60, { ...live, title: null, artist: null });
  assert.equal(f.state.n, 0);
  assert.deepEqual(linesOf(f), []);
});

await ok('a frame that is not live, or at Still, shows the fixture and carries no kick or cut', () => {
  const both = [{ type: 'kick' }, { type: 'snare' }, { type: 'section', section: 'drop' }];
  const fresh = createGlyphFeed();
  fresh.step(1 / 60, { live: false });
  for (const input of [{ ...live, live: false }, { ...live, level: 0 }]) {
    const f = createGlyphFeed();
    f.step(0.016, { ...live, title: 'Aurora', artist: 'Kora', events: both });
    assert.ok(f.state.kick > 0 && f.state.cut > 0);
    f.step(0.016, { ...input, events: both });
    assert.equal(JSON.stringify(f.state), JSON.stringify(fresh.state));
    assert.deepEqual(Array.from(f.text), Array.from(fresh.text));
  }
});

await ok('a title loaded changes nothing in a frame that is not live (a still equals a still without one)', () => {
  const run = (title, artist) => {
    const f = createGlyphFeed();
    const u = createGlyphUniforms({}, fakeS());
    for (let i = 0; i < 5; i++) {
      f.step(1 / 30, {
        live: false, level: 1, events: [{ type: 'snare' }], title, artist,
      });
      u.set(f.state, f.text);
    }
    return JSON.stringify([f.state, u.n.value, u.kick.value, u.cut.value, u.data.array]);
  };
  assert.equal(run('Midnight Run', 'The Fixtures'), run(null, null));
  assert.equal(run('Other Words', 'Somebody'), run('', ''));
});

await ok('live: a new track replaces the words, and leaving live returns the fixture', () => {
  const f = createGlyphFeed();
  f.step(1 / 30, { ...live, title: 'Aurora', artist: '' });
  assert.deepEqual(linesOf(f), ['AURORA']);
  f.step(1 / 30, { ...live, title: 'Kora', artist: '' });
  assert.deepEqual(linesOf(f), ['KORA']);
  f.step(1 / 30, { ...live, live: false });
  assert.deepEqual(linesOf(f), ['MIDNIGHT', 'RUN']);
});

await ok('a snare cuts to the next words and fades; a drop turns the layout; a kick pops and fades', () => {
  const f = createGlyphFeed();
  f.step(1 / 60, { ...live, title: 'One Two Three Four Five Six Seven', artist: '' });
  const a = linesOf(f);
  f.step(1 / 60, { ...live, title: 'One Two Three Four Five Six Seven', artist: '', events: snare });
  assert.notDeepEqual(linesOf(f), a);
  assert.ok(f.state.cut > 0.9);
  const s1 = f.state.cutSeed;
  f.step(1 / 60, { ...live, title: 'One Two Three Four Five Six Seven', artist: '', events: snare });
  assert.notEqual(f.state.cutSeed, s1);
  for (let i = 0; i < 240; i++) f.step(1 / 60, { ...live, title: 'One Two Three Four Five Six Seven', artist: '' });
  assert.equal(f.state.cut, 0);
  const x0 = f.state.lay[2];
  f.step(1 / 60, { ...live, title: 'One Two Three Four Five Six Seven', artist: '', events: [{ type: 'section', section: 'drop' }] });
  assert.notEqual(f.state.lay[2], x0, 'the layout turned');
  f.step(1 / 60, { ...live, title: 'One Two Three Four Five Six Seven', artist: '', events: [{ type: 'kick' }] });
  assert.ok(f.state.kick > 0.9);
  for (let i = 0; i < 120; i++) f.step(1 / 60, live);
  assert.equal(f.state.kick, 0);
});

await ok('Calm halves the kick and the cut and Still fires none', () => {
  const f = createGlyphFeed();
  f.step(1 / 60, { ...live, level: 0.5, events: [{ type: 'kick' }, { type: 'snare' }] });
  assert.ok(f.state.kick > 0.4 && f.state.kick <= 0.5);
  assert.ok(f.state.cut > 0.4 && f.state.cut <= 0.5);
  const g = createGlyphFeed();
  g.step(1 / 60, { ...live, level: 0, events: [{ type: 'kick' }, { type: 'snare' }] });
  assert.equal(g.state.kick + g.state.cut, 0);
});

await ok('a step allocates nothing: its source has no literal, new or closure', () => {
  const src = read('layers/glyph-lens.js');
  const body = src.slice(src.indexOf('    step(dt'), src.indexOf('      return state;\n    },\n  };'));
  assert.ok(!/new |=>|\[[^\]]*,|\{ *[a-z]+:/.test(body.replace(/\bfor \(const e of events\)/, '')), 'a literal in the step');
});

await ok('the uniforms take the feed, lines and all', () => {
  const f = createGlyphFeed();
  const u = createGlyphUniforms({}, fakeS());
  f.step(1 / 60, { ...live, events: [{ type: 'kick' }, { type: 'snare' }] });
  u.set(f.state, f.text);
  assert.equal(u.n.value, f.state.n);
  assert.equal(u.kick.value, f.state.kick);
  assert.equal(u.cut.value, f.state.cut);
  const d = u.data.array;
  assert.deepEqual(d.slice(0, TYPE.textMax), Array.from(f.text));
  assert.deepEqual(d.slice(TYPE.layAt, TYPE.layAt + TYPE.lines * TYPE.per), Array.from(f.state.lay));
  assert.equal(TYPE.layAt, TYPE.textMax);
  assert.equal(TYPE.rampAt, TYPE.layAt + TYPE.lines * TYPE.per);
  assert.deepEqual(d.slice(TYPE.rampAt), Array.from(RAMP_CELLS), 'the ASCII ramps follow, in the one array (a stage has a dozen uniform buffers)');
});

await ok('the shader source: lines gated by their length, the atlas, soft edges, a rule, no clock', () => {
  const src = read('tsl/lens-type.js');
  assert.ok(/len\.greaterThan\(0\.5\)/.test(src), 'a line with no cells draws');
  assert.ok(/max\(len, 1\)/.test(src), 'a zero length divides');
  assert.ok(/smoothDist\(S, G/.test(src) && /rampEdge\(/.test(src), 'the atlas with a soft edge');
  assert.ok(/u\.colAccent/.test(src) && /u\.colB/.test(src) && /u\.colA/.test(src), 'palette roles');
  assert.ok(/const rule = /.test(src));
  assert.ok(!/Math\.random|Date\.now|performance\.now/.test(src), 'a clock in the shader file');
  const lens = read('tsl/lens.js');
  assert.ok(/styleIf\(3, \(\) => \{ \/\/ 0\.46\.0 3\.2 hook\n\s+typeStyle\(/.test(lens), 'the type style is style 3');
  assert.ok(/styleIf\(18, \(\) => \{ \/\/ 0\.46\.0 3\.2 hook\n\s+asciiStyle\(/.test(lens), 'the ascii style is style 18');
  assert.ok(!/columns of marks falling/.test(lens), 'the rain style is gone');
});

/** The least of TSL the uniforms need: `uniform` and `uniformArray` make plain holders. */
function fakeS() {
  return {
    uniform: (value) => ({ value }),
    uniformArray: (array) => ({ array: Array.from(array) }),
  };
}

console.log(`voidgarden-glyphs: ${n} ok`);
