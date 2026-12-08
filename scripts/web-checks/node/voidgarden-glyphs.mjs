/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's text lens (themes/voidgarden/layers/glyph-lens.js, tsl/lens-glyphs.js, the glyphs
// style of tsl/lens.js): the text line as atlas cells (title, artist, gaps, cuts), the live feed (a still, a frame with
// no VJ, Still motion and a missing track carry nothing; a title loaded changes nothing in a frame that is not live; a
// snare slips rows and a drop starts the sweep, both fading), the uniforms written from the feed, and what the shader
// source guarantees (the text is gated by the live count, the cells read the atlas, three sizes, both modes).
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

const { glyphText, createGlyphFeed, GLYPH } = await load('layers/glyph-lens.js');
const { CHARS, charIndex } = await load('layers/marks-plan.js');
const { createGlyphUniforms } = await load('tsl/lens-glyphs.js');

const cellsOf = (text) => [...text].map((c) => (c === ' ' ? -1 : charIndex(c)));
const lineOf = (title, artist) => {
  const out = new Float32Array(GLYPH.textMax);
  const count = glyphText(title, artist, out);
  return { count, cells: Array.from(out.slice(0, count)) };
};
const live = { live: true, level: 1, events: null, title: 'Midnight Run', artist: 'The Fixtures' };

await ok('the line is the title, a gap, the artist and a gap, in atlas cells', () => {
  const { count, cells } = lineOf('Midnight Run', 'The Fixtures');
  assert.deepEqual(cells, [...cellsOf('MIDNIGHT RUN'), -1, -1, ...cellsOf('THE FIXTURES'), -1, -1]);
  assert.equal(count, cells.length);
  assert.ok(cells.every((c) => c === -1 || (c >= 0 && c < CHARS.length)));
});

await ok('a title alone, an artist alone and neither', () => {
  assert.deepEqual(lineOf('Aurora', '').cells, [...cellsOf('AURORA'), -1, -1]);
  assert.deepEqual(lineOf('', 'Kora').cells, [...cellsOf('KORA'), -1, -1]);
  assert.equal(lineOf('', '').count, 0);
  assert.equal(lineOf(null, undefined).count, 0);
  assert.equal(lineOf('???', '!!!').count, 0);
});

await ok('accents are folded and the characters the atlas lacks become one gap', () => {
  assert.deepEqual(lineOf('Café Ørsted', '').cells, [...cellsOf('CAFE ORSTED'), -1, -1]);
  assert.deepEqual(lineOf('a  ??  b', '').cells, [...cellsOf('A B'), -1, -1]);
});

await ok('a long title or artist is cut back to its last whole word and the line fits the uniform', () => {
  const long = 'A Very Long Title That Keeps Going And Going';
  const { count, cells } = lineOf(long, 'An Artist Whose Name Is Also Rather Lengthy');
  assert.ok(count <= GLYPH.textMax, count);
  const first = cells.indexOf(-1);
  assert.ok(first > 0 && first <= GLYPH.titleMax);
  const titleText = cells.slice(0, first).map((c) => CHARS[c]).join('');
  assert.ok(long.toUpperCase().startsWith(titleText.slice(0, Math.max(0, titleText.lastIndexOf(' ')))), titleText);
  const out = new Float32Array(GLYPH.textMax);
  for (let i = 0; i < 200; i++) assert.ok(glyphText(long.repeat(3), long.repeat(3), out) <= GLYPH.textMax);
});

await ok('a frame that is not live, or at Still, carries no text, slip or sweep; no track, no text', () => {
  const both = [{ type: 'snare' }, { type: 'section', section: 'drop' }];
  for (const input of [{ ...live, live: false }, { ...live, level: 0 }]) {
    const f = createGlyphFeed();
    f.step(0.016, { ...live, events: both });
    assert.ok(f.state.n > 0 && f.state.slip > 0 && f.state.sweep > 0);
    f.step(0.016, { ...input, events: both });
    assert.deepEqual({ ...f.state }, {
      n: 0, slip: 0, slipSeed: 0, sweep: 0, sweepPh: 0,
    });
  }
  const f = createGlyphFeed();
  f.step(0.016, { ...live, title: null, artist: null });
  assert.equal(f.state.n, 0);
});

await ok('a live drop and its scroll leave nothing in a still: after the sweep ends one not-live step equals a fresh feed', () => {
  const fresh = createGlyphFeed();
  fresh.step(1 / 60, { ...live, live: false });
  const f = createGlyphFeed();
  f.step(1 / 60, { ...live, events: [{ type: 'snare' }, { type: 'section', section: 'drop' }] });
  for (let i = 0; i < 600; i++) f.step(1 / 60, live);
  assert.ok(f.state.sweepPh > 1, 'the sweep scrolled');
  f.step(1 / 60, { ...live, live: false });
  assert.deepEqual({ ...f.state }, { ...fresh.state });
  const a = createGlyphUniforms({}, fakeS());
  const b = createGlyphUniforms({}, fakeS());
  a.set(f.state, f.text);
  b.set(fresh.state, fresh.text);
  assert.equal(JSON.stringify([a.n.value, a.slip.value, a.slipSeed.value, a.sweep.value, a.sweepPh.value]),
    JSON.stringify([b.n.value, b.slip.value, b.slipSeed.value, b.sweep.value, b.sweepPh.value]));
});

await ok('a moment that stops time (dt 0, the VJ still live) keeps the letters, a slip and a sweep in progress', () => {
  const f = createGlyphFeed();
  f.step(1 / 60, { ...live, events: [{ type: 'snare' }, { type: 'section', section: 'drop' }] });
  const was = { ...f.state };
  for (let i = 0; i < 30; i++) f.step(0, live);
  assert.deepEqual({ ...f.state }, was);
  const post = read('layers/post.js');
  assert.ok(/glyphIn\.live = frame\.vj != null;/.test(post), 'the live test reads the VJ alone, not dt');
});

await ok('the double-wide lines ease out with the sweep (no step at its tail)', () => {
  const src = read('tsl/lens-glyphs.js');
  assert.ok(/const wide = smoothstep\(0, 0\.35, G\.sweep\);/.test(src));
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
    return JSON.stringify([f.state, u.n.value, u.slip.value, u.sweep.value, u.sweepPh.value, u.text.array]);
  };
  assert.equal(run('Midnight Run', 'The Fixtures'), run(null, null));
  assert.equal(run('Midnight Run', 'The Fixtures'), run('', ''));
});

await ok('live: the track becomes the text, and a new track replaces it', () => {
  const f = createGlyphFeed();
  f.step(1 / 30, live);
  assert.equal(f.state.n, lineOf('Midnight Run', 'The Fixtures').count);
  assert.deepEqual(Array.from(f.text.slice(0, f.state.n)), lineOf('Midnight Run', 'The Fixtures').cells);
  f.step(1 / 30, { ...live, title: 'Aurora', artist: '' });
  assert.deepEqual(Array.from(f.text.slice(0, f.state.n)), lineOf('Aurora', '').cells);
  assert.ok(f.text.slice(f.state.n).every((c) => c === -1), 'the rest is gaps');
  f.step(1 / 30, { ...live, live: false });
  assert.equal(f.state.n, 0, 'a frame that is not live drops the text');
});

await ok('a snare slips rows (a new seed each time) and fades; a drop starts the sweep, which scrolls and fades', () => {
  const f = createGlyphFeed();
  f.step(1 / 60, live);
  assert.equal(f.state.slip, 0);
  f.step(1 / 60, { ...live, events: [{ type: 'snare', amp: 1 }] });
  const s1 = f.state.slipSeed;
  assert.ok(f.state.slip > 0.9);
  f.step(1 / 60, { ...live, events: [{ type: 'snare', amp: 1 }] });
  assert.notEqual(f.state.slipSeed, s1);
  for (let i = 0; i < 120; i++) f.step(1 / 60, live);
  assert.equal(f.state.slip, 0, 'the slip dies away within two seconds');
  assert.equal(f.state.sweep, 0);
  f.step(1 / 60, { ...live, events: [{ type: 'section', section: 'build' }] });
  assert.equal(f.state.sweep, 0, 'only a drop sweeps');
  f.step(1 / 60, { ...live, events: [{ type: 'section', section: 'drop' }] });
  assert.ok(f.state.sweep > 0.9);
  let ph = f.state.sweepPh;
  for (let i = 0; i < 30; i++) {
    f.step(1 / 60, live);
    assert.ok(f.state.sweepPh > ph, 'the rows scroll');
    ph = f.state.sweepPh;
  }
  for (let i = 0; i < 600; i++) f.step(1 / 60, live);
  assert.equal(f.state.sweep, 0);
  const rest = f.state.sweepPh;
  f.step(1 / 60, live);
  assert.equal(f.state.sweepPh, rest, 'a finished sweep stands still');
});

await ok('Calm halves the kick and Still fires none', () => {
  const f = createGlyphFeed();
  f.step(1 / 60, { ...live, level: 0.5, events: [{ type: 'snare' }, { type: 'section', section: 'drop' }] });
  assert.ok(f.state.slip > 0.4 && f.state.slip <= 0.5);
  assert.ok(f.state.sweep > 0.4 && f.state.sweep <= 0.5);
  const g = createGlyphFeed();
  g.step(1 / 60, { ...live, level: 0, events: [{ type: 'snare' }, { type: 'section', section: 'drop' }] });
  assert.equal(g.state.slip + g.state.sweep + g.state.n, 0);
});

await ok('a step allocates nothing: its source has no literal, new or closure', () => {
  const src = read('layers/glyph-lens.js');
  const body = src.slice(src.indexOf('    step(dt'), src.indexOf('      return state;\n    },\n  };'));
  assert.ok(!/new |=>|\[[^\]]*,|\{ *[a-z]+:/.test(body.replace(/\bfor \(const e of events\)/, '')), 'a literal in the step');
});

await ok('the uniforms take the feed, and the text only while there is some', () => {
  const f = createGlyphFeed();
  const u = createGlyphUniforms({}, fakeS());
  f.step(1 / 60, { ...live, events: [{ type: 'snare' }] });
  u.set(f.state, f.text);
  assert.equal(u.n.value, f.state.n);
  assert.equal(u.slip.value, f.state.slip);
  assert.deepEqual(Array.from(u.text.array.slice(0, f.state.n)), Array.from(f.text.slice(0, f.state.n)));
  assert.equal(u.text.array.length, GLYPH.textMax);
  f.step(1 / 60, { ...live, live: false });
  u.set(f.state, f.text);
  assert.equal(u.n.value, 0);
});

await ok('the shader source: the text rows are gated by the live count, three cell sizes, both modes, the atlas, a head with a fringe', () => {
  const src = read('tsl/lens-glyphs.js');
  assert.ok(/step\(0\.5, G\.n\)/.test(src), 'the text rows are not gated by the count');
  assert.ok(/max\(G\.n, 1\)/.test(src), 'a zero count divides');
  assert.ok(/bw\.mul\(4\)/.test(src) && /bw\.mul\(2\)/.test(src) && /select\(lB\.greaterThan\(BIG_OVER\)/.test(src), 'three sizes');
  assert.ok(/const cut = step\(/.test(src) && /const over = /.test(src) && /const hole = /.test(src), 'both modes');
  assert.ok(/S\.texture\(G\.atlas/.test(src), 'the atlas');
  assert.ok(/isHead/.test(src) && /fringe/.test(src), 'a head with a fringe');
  assert.ok(/float\(1\)\.sub\(fract\(spx\.y/.test(src), 'the glyph is flipped to stand upright (the picture is y down)');
  assert.ok(!/Math\.random|Date\.now|performance\.now/.test(src), 'a clock in the shader file');
  const lens = read('tsl/lens.js');
  assert.ok(/styleIf\(3, \(\) => \{ \/\/ 0\.44\.0 5\.2 hook\n\s+glyphsStyle\(/.test(lens), 'the glyphs style is the variant');
  assert.ok(!/tcb\(cuv\)/.test(lens), 'the old style is gone');
});

/** The least of TSL the uniforms need: `uniform` and `uniformArray` make plain holders. */
function fakeS() {
  return {
    uniform: (value) => ({ value }),
    uniformArray: (array) => ({ array: Array.from(array) }),
  };
}

console.log(`voidgarden-glyphs: ${n} ok`);
