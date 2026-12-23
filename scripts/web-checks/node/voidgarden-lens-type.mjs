/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for Void Garden's two text lens styles, the kinetic type and the ASCII shading, which replace the falling
// code: the styles' places in STYLES, their rotation (never the same text style twice in a row in a track, in the pure
// picks and in the director), the live input kept out of a still, the type changing on beat events alone, the ASCII
// ramp's ink rising with the brightness.
// Run: node voidgarden-lens-type.mjs [part of a case's name]. `VG_THEME` points the harness at another copy of the theme.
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

const { STYLES, pickLens, createLens } = await load('layers/lens.js');
const { createGlyphFeed, TEXT_STYLES, TYPE } = await load('layers/glyph-lens.js');
const { createGlyphUniforms } = await load('tsl/lens-type.js');
const ASCII = await load('tsl/lens-ascii.js');
const { CHARS } = await load('layers/marks-plan.js');

/** Whether `names` (in order) has no text style twice in a row once the others are left out. */
const alternates = (names) => {
  const text = names.filter((s) => TEXT_STYLES.includes(s));
  for (let i = 1; i < text.length; i++) if (text[i] === text[i - 1]) return false;
  return text.length;
};

await ok('the code looks are gone: no rain or glyphs in STYLES, type and ascii keep their numbers', () => {
  assert.ok(!STYLES.includes('rain') && !STYLES.includes('glyphs'));
  assert.equal(STYLES.indexOf('type'), 3);
  assert.equal(STYLES.indexOf('ascii'), 18);
  assert.equal(new Set(STYLES).size, STYLES.length);
});

await ok('over 400 seeded picks the two text styles alternate, never twice in a row', () => {
  for (const seed of [1, 7, 42]) {
    let last = null;
    const names = [];
    for (let index = 0; index < 400; index++) {
      const pick = pickLens({
        seed, index, section: index % 2 ? 'drop' : 'build', noisy: 0.7, energy: 0.7, lastText: last,
      });
      if (!pick) continue;
      names.push(pick.style);
      if (TEXT_STYLES.includes(pick.style)) last = pick.style;
    }
    const count = alternates(names);
    assert.ok(count !== false && count >= 3, `seed ${seed}: ${count} text picks`);
    assert.ok(names.includes('type') || names.includes('ascii'), 'a text pick comes');
  }
});

await ok('the rotation moves nothing else: a draw that is not on the text style shown last is the same pick, and the text share holds', () => {
  let text = 0;
  let textFree = 0;
  let total = 0;
  for (const seed of [1, 7, 42, 99]) {
    let last = null;
    for (let index = 0; index < 400; index++) {
      const section = index % 2 ? 'drop' : 'build';
      const free = pickLens({ seed, index, section, noisy: 0.6, energy: 0.6 });
      const pick = pickLens({ seed, index, section, noisy: 0.6, energy: 0.6, lastText: last });
      assert.equal(pick === null, free === null, 'a pick that runs no lens stays so');
      if (!pick) continue;
      total++;
      if (TEXT_STYLES.includes(free.style)) textFree++;
      if (TEXT_STYLES.includes(pick.style)) text++;
      if (free.style !== last) assert.deepEqual(pick, free, `seed ${seed} pick ${index}: moved`);
      else assert.ok(TEXT_STYLES.includes(pick.style) && pick.style !== last, 'the draw on the last text style takes the other');
      if (TEXT_STYLES.includes(pick.style)) last = pick.style;
    }
  }
  assert.ok(total > 300, `${total} picks`);
  assert.equal(text, textFree, 'the text share over the picks');
});

await ok('the type lens takes only the shape that holds a block: the full frame', () => {
  const shapes = new Set();
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    for (let index = 0; index < 400; index++) {
      const pick = pickLens({ seed, index, section: 'drop', noisy: 0.7, energy: 0.7 });
      if (pick?.style === 'type') shapes.add(pick.shape);
    }
  }
  assert.deepEqual([...shapes].sort(), ['full']);
});

await ok('a use\'s seed picks the type\'s layout and size: two uses of one title set it differently', () => {
  const input = { live: true, level: 1, title: 'Blue Hour Drive', artist: 'Kora' };
  const lay = (sd) => {
    const f = createGlyphFeed();
    f.step(1 / 60, { ...input, sd });
    return JSON.stringify(f.state.lay);
  };
  const seen = new Set([-1, 0.05, 0.3, 0.55, 0.8].map(lay));
  assert.ok(seen.size >= 4, `${seen.size} distinct layouts over five uses`);
  assert.equal(lay(0.3), lay(0.3), 'the same use sets it the same');
  const still = createGlyphFeed();
  still.step(1 / 60, { live: false, sd: 0.8 });
  const fix = createGlyphFeed();
  fix.step(1 / 60, { live: false });
  assert.equal(JSON.stringify(still.state.lay), JSON.stringify(fix.state.lay), 'a still ignores the use');
});

await ok('the director draws the two text styles in turn, in every slot, over long runs', () => {
  let total = 0;
  for (const seed of [3, 11, 29, 5, 8, 13]) {
    const lens = createLens();
    lens.reset(seed);
    const names = [];
    let was = [null, null, null];
    for (let i = 0; i < 400 * 60; i++) {
      const bar = i % 60 === 0;
      lens.step(1 / 30, {
        section: i % 3600 < 1800 ? 'drop' : 'build', bpm: 120, energy: 0.8, flat: 0.8, flux: 0.5, entered: i === 0, bar,
      });
      const now = [lens.state, lens.slots[0], lens.slots[1]].map((s) => (s.on ? s.name : null));
      for (let k = 0; k < 3; k++) if (now[k] && now[k] !== was[k]) names.push(now[k]);
      was = now;
    }
    assert.ok(alternates(names) !== false, `seed ${seed}: ${names.join(' ')}`);
    total += names.filter((x) => TEXT_STYLES.includes(x)).length;
  }
  assert.ok(total >= 8, `${total} text picks in all`);
});

await ok('a still carries nothing of the live track: the live words never reach a frame that is not live', () => {
  const fresh = createGlyphFeed();
  fresh.step(1 / 60, { live: false });
  const f = createGlyphFeed();
  f.step(1 / 60, {
    live: true, level: 1, title: 'Aurora Borealis', artist: 'Kora', events: [{ type: 'snare' }, { type: 'kick' }],
  });
  f.step(1 / 60, { live: false, level: 1, title: 'Aurora Borealis', artist: 'Kora' });
  const ua = createGlyphUniforms({}, fakeS());
  const ub = createGlyphUniforms({}, fakeS());
  ua.set(f.state, f.text);
  ub.set(fresh.state, fresh.text);
  assert.equal(JSON.stringify([ua.n, ua.kick, ua.cut, ua.cutSeed, ua.role, ua.data]),
    JSON.stringify([ub.n, ub.kick, ub.cut, ub.cutSeed, ub.role, ub.data]));
  // a pick takes no track: its inputs are the seed, the number, the section and the music
  const a = pickLens({ seed: 9, index: 4, section: 'drop', noisy: 0.6, energy: 0.6 });
  assert.deepEqual(a, pickLens({ seed: 9, index: 4, section: 'drop', noisy: 0.6, energy: 0.6 }));
  for (const file of ['layers/glyph-lens.js', 'tsl/lens-type.js', 'tsl/lens-ascii.js']) {
    assert.ok(!/frame\(|Math\.random|Date\.now|performance\.now/.test(read(file)), file);
  }
});

await ok('the type changes only on beat events: silence, Still, a hat and an off-bar beat give no change, checked after every step', () => {
  const input = { live: true, level: 1, title: 'Blue Hour Drive', artist: 'Kora' };
  const snapshot = (f) => JSON.stringify([f.state.lay, Array.from(f.text), f.state.n, f.state.role]);
  /** Step `f` `count` times with `events(i)` and assert after EVERY step that the shown words did not move (a mover that
   * fires a whole number of times the group count lands back on the same words, so one look at the end proves nothing). */
  const holds = (f, count, events, extra, what) => {
    const was = snapshot(f);
    for (let i = 0; i < count; i++) {
      f.step(1 / 60, { ...input, ...extra, events: events(i) });
      assert.equal(snapshot(f), was, `${what}: moved at step ${i}`);
    }
  };
  // the title's group count (the snares it takes to come back to the same words) divides neither loop below
  const probe = createGlyphFeed();
  probe.step(1 / 60, input);
  const first = snapshot(probe);
  let groups = 0;
  do {
    probe.step(1 / 60, { ...input, events: [{ type: 'snare' }] });
    groups++;
  } while (snapshot(probe) !== first && groups < 64);
  assert.ok(groups === 3, `${groups} groups: not a divisor of the loops (2000, 200)`);
  const f = createGlyphFeed();
  f.step(1 / 60, input);
  const was = snapshot(f);
  holds(f, 2000, (i) => (i % 2 ? null : []), {}, 'silence');
  holds(f, 200, (i) => [{ type: 'hat' }, { type: 'peak' }, { type: 'beat', beat: 1 + 4 * (i % 9) + (i % 3) }], {}, 'a hat, a peak and beats that are not a bar start');
  assert.equal(snapshot(f), was);
  const s = createGlyphFeed();
  s.step(1 / 60, { ...input, live: false });
  holds(s, 200, () => [{ type: 'snare' }, { type: 'beat', beat: 0 }, { type: 'section', section: 'drop' }], { live: false }, 'a still');
  const m = createGlyphFeed();
  m.step(1 / 60, { ...input, level: 0 });
  holds(m, 200, () => [{ type: 'snare' }, { type: 'beat', beat: 0 }, { type: 'section', section: 'drop' }], { level: 0 }, 'Motion Still');
  // and the beat events do change it: a snare, and every second bar start
  f.step(1 / 60, { ...input, events: [{ type: 'snare' }] });
  const afterSnare = snapshot(f);
  assert.notEqual(afterSnare, was, 'a snare');
  f.step(1 / 60, { ...input, events: [{ type: 'beat', beat: 0 }] });
  assert.equal(snapshot(f), afterSnare, 'one bar holds');
  f.step(1 / 60, { ...input, events: [{ type: 'beat', beat: 4 }] });
  assert.notEqual(snapshot(f), afterSnare, 'the second bar start moves on');
  assert.equal(TYPE.holdBars, 2);
});

await ok('a still (no VJ, no time) shows a lens a debug word holds; a live frame still eases it in', () => {
  const lens = createLens();
  lens.reset(7);
  lens.force('type', 'full');
  lens.step(0, { section: 'build' });
  assert.equal(lens.state.amt, 1, 'a held lens in a still');
  const live = createLens();
  live.reset(7);
  live.force('type', 'full');
  live.step(0.016, { section: 'build', vj: { level: 1 } });
  assert.ok(live.state.amt < 1, 'a live frame eases in');
  const free = createLens();
  free.reset(7);
  free.step(0, { section: 'build' });
  assert.equal(free.state.amt, 0, 'no word, no lens in a still');
});

await ok('the ASCII ramps: each is lighter to heavier, and the ink rises with the brightness', () => {
  const { RAMPS, RAMP_N, RAMP_CELLS, INK, rampIndex } = ASCII;
  assert.equal(RAMP_CELLS.length, RAMPS.length * RAMP_N);
  for (let r = 0; r < RAMPS.length; r++) {
    const chars = [...RAMPS[r]];
    assert.equal(chars.length, RAMP_N);
    for (let i = 0; i < chars.length; i++) {
      assert.ok(chars[i] === ' ' || CHARS.includes(chars[i]), `${chars[i]} is not in the atlas`);
      assert.equal(RAMP_CELLS[r * RAMP_N + i], chars[i] === ' ' ? -1 : CHARS.indexOf(chars[i]));
      if (i > 0) assert.ok(INK[chars[i]] > INK[chars[i - 1]], `${RAMPS[r]}: ${chars[i]} is not heavier than ${chars[i - 1]}`);
    }
    let was = -1;
    for (let b = 0; b <= 1.0001; b += 0.01) {
      const ink = INK[chars[rampIndex(b)]];
      assert.ok(ink >= was, `ramp ${r} at ${b}`);
      was = ink;
    }
    assert.equal(INK[chars[rampIndex(0)]], 0, 'dark is blank');
    assert.ok(INK[chars[rampIndex(1)]] >= 7.5, 'bright is heavy');
  }
});

await ok('the ASCII shader source: a ramp read by brightness, a use\'s own cell size and ramp, drift, no green', () => {
  const src = read('tsl/lens-ascii.js');
  assert.ok(/G\.data\.element\(S\.int\(slot\)\)/.test(src) && /TYPE\.rampAt/.test(src) && /floor\(level\.mul\(RAMP_N\)\)/.test(src), 'the ramp is read by the level');
  assert.ok(/fract\(seed\.mul\(7\.31\)\)/.test(src), 'a cell size from the seed');
  assert.ok(/fract\(seed\.mul\(11\.3\)\)/.test(src), 'a ramp from the seed');
  assert.ok(/\.mul\(t\)/.test(src) && /breath/.test(src) && /shimmer/.test(src), 'it moves while shown');
  assert.ok(/u\.colAccent/.test(src) && /u\.colBase/.test(src) && !/vec3\(0, ?1, ?0\)|0\.0, 1\.0, 0\.0/.test(src), 'palette, never green');
  assert.ok(/rampEdge\(/.test(src), 'soft edges');
});

function fakeS() {
  return {
    uniform: (value) => ({ value }),
    uniformArray: (array) => ({ array: Array.from(array) }),
  };
}

console.log(`voidgarden-lens-type: ${n} ok`);
