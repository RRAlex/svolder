/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the four look lenses (layers/lens-looks.js, tsl/lens-looks.js): colour split, datamosh, VHS and
// prism. The names are styles of the lens (picked by the director and the VJ's fresh-first memory, forced by
// `lens:<name>`); the pure numbers (copies of a prism, its rainbow, whether datamosh reads the previous picture);
// the shader is its own file with no clock but the frame's; the full composite's chain carries the four looks; datamosh
// reads the previous picture when the chain keeps it (`moshFx`), with no `vjfx` gate; Calm and Still draw no lens.
// Run: node voidgarden-lens-looks.mjs [part of a case's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cases, n } from './tally.mjs';

const THEME = process.env.VG_THEME ?? new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const load = (path) => import(`${THEME}${path}`);
const read = (path) => readFileSync(new URL(path, THEME), 'utf8');

const { okLater: ok } = cases(process.argv[2]);

const LENS = await load('layers/lens.js');
const looks = await load('layers/lens-looks.js');
const { debugOf } = await load('debug.js');
const { CATEGORIES } = await load('vj/categories.js');
const { STYLES, pickLens, rankLenses, createLens } = LENS;
const {
  LOOKS, prismCopies, prismTint, moshFx, PRISM,
} = looks;
const NAMES = ['colorsplit', 'datamosh', 'vhs', 'prism'];

await ok('the_four_looks_follow_the_older_styles_and_each_has_a_word', async () => {
  assert.deepEqual([...LOOKS], NAMES);
  assert.deepEqual(STYLES.slice(30), NAMES, 'the old numbers stand, the looks come after swirl');
  assert.ok(STYLES.length < 64, 'lensPlanKey is radix 64');
  for (const name of NAMES) {
    const d = debugOf(`?vg-debug=lens:${name}`);
    assert.deepEqual(d.unknown, [], `lens:${name} is a word`);
    assert.equal(d.force.style, name);
    assert.ok(CATEGORIES.lens.includes(name), `${name} is in the VJ's lens pool`);
  }
});

await ok('the_picks_draw_the_looks_and_the_old_picks_stand_where_they_do_not', async () => {
  const seen = Object.fromEntries(NAMES.map((x) => [x, 0]));
  let all = 0;
  for (let seed = 1; seed <= 60; seed++) {
    for (const section of ['intro', 'build', 'drop', 'break']) {
      for (const [noisy, energy] of [[0.9, 0.9], [0.5, 0.5], [0.1, 0.2]]) {
        const p = pickLens({ seed, index: 3, section, noisy, energy });
        if (!p) continue;
        all++;
        if (p.style in seen) seen[p.style]++;
      }
    }
  }
  for (const name of NAMES) assert.ok(seen[name] > 0, `${name} is never picked`);
  const share = NAMES.reduce((s, x) => s + seen[x], 0) / all;
  assert.ok(share > 0.04 && share < 0.25, `the looks are ${(share * 100).toFixed(1)} % of the picks`);
  // fresh-first memory ranks every style, the looks among them
  const ranked = rankLenses({ seed: 4, index: 2, section: 'drop', noisy: 0.5, energy: 0.6 });
  for (const name of NAMES) assert.ok(ranked.includes(name), `${name} is ranked`);
  assert.equal(new Set(ranked).size, STYLES.length);
});

await ok('a_look_runs_as_any_lens_does_none_in_calm_or_while_muted', async () => {
  const lens = createLens();
  lens.reset(3);
  lens.force('datamosh', 'full');
  for (let i = 0; i < 60; i++) lens.step(1 / 30, { section: 'drop' });
  assert.ok(lens.state.amt > 0.9 && lens.state.name === 'datamosh');
  for (let i = 0; i < 60; i++) lens.step(1 / 30, { section: 'drop', calm: true });
  assert.equal(lens.state.amt, 0, 'Calm: none');
  for (let i = 0; i < 60; i++) lens.step(1 / 30, { section: 'drop' });
  for (let i = 0; i < 60; i++) lens.step(1 / 30, { section: 'drop', mute: true });
  assert.equal(lens.state.amt, 0, 'muted: none');
});

await ok('a_prism_draws_three_to_six_copies_from_its_seed_and_its_rainbow_is_even', async () => {
  const counts = new Set();
  for (let i = 0; i < 400; i++) {
    const c = prismCopies(i / 400);
    assert.ok(Number.isInteger(c) && c >= PRISM.min && c <= PRISM.max, `${c}`);
    assert.equal(c, prismCopies(i / 400), 'pure');
    counts.add(c);
  }
  assert.deepEqual([...counts].sort(), [3, 4, 5, 6]);
  for (let nn = 3; nn <= 6; nn++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = 0; k < nn; k++) sum += prismTint(k, nn, c);
      assert.ok(Math.abs(sum - nn / 2) < 1e-9, `channel ${c} of ${nn} copies sums to ${sum}`);
    }
    // the copies differ in colour: no two share a tint (a rainbow, not a grey ghost)
    const tints = new Set();
    for (let k = 0; k < nn; k++) tints.add([0, 1, 2].map((c) => prismTint(k, nn, c).toFixed(4)).join());
    assert.equal(tints.size, nn);
  }
});

await ok('datamosh_reads_the_kept_picture_while_the_chain_keeps_it_else_one_tap_of_this_frame', async () => {
  const none = new Set();
  assert.equal(moshFx({ grit: true }, none), true);
  assert.equal(moshFx({ vjfx: false, grit: true }, none), true, 'the vjfx rung gates nothing: the copy is kept whatever it says');
  assert.equal(moshFx({ grit: false }, none), false, 'no history kept at the grit step');
  assert.equal(moshFx({ grit: true }, new Set(['mosh'])), false, 'the bisect that stops the copy');
  assert.equal(moshFx(undefined, undefined), true);
  const post = read('layers/post.js');
  assert.match(post, /looks\.fx\.value = moshFx\(budget, off\)/, 'the layer sets the uniform from what the chain keeps');
  assert.match(post, /post\.setHistory\(Boolean\(budget\?\.grit \?\? true\) && !off\.has\('mosh'\)\)/, 'the same rule keeps the copy');
  const sh = read('tsl/lens-looks.js');
  assert.match(sh, /If\(L\.looks\.fx\.greaterThan\(0\.5\)[\s\S]*prevAt[\s\S]*\.Else\(/);
  const fb = sh.slice(sh.indexOf('.Else('), sh.indexOf('function vhs'));
  assert.ok(!/prevAt|prevTex/.test(fb), 'the fallback never touches the previous picture');
  assert.equal((fb.match(/\btcb\(/g) || []).length, 1, 'the fallback is one read of this frame');
  assert.ok(!/\bat\(/.test(fb), 'and none past it');
  const fast = sh.slice(sh.indexOf('.then') > 0 ? 0 : 0, sh.indexOf('.Else('));
  const prevTaps = (fast.slice(fast.indexOf('function datamosh')).match(/prevAt\(|at\(prevTex/g) || []).length;
  assert.ok(prevTaps >= 3 && prevTaps <= 4, `the history read is ${prevTaps} taps of the half-size copy`);
  // the held block and the change are measured on the same pictures: the change scene against scene, the held block lit like the chain's own
  // (both at this pixel, moved by the cover's glass kaleidoscope while it shows)
  assert.match(sh, /const from = suv\.add\(glassShift\)/);
  assert.match(sh, /at\(sceneTex, from\)[\s\S]*at\(prevTex, from\)/);
  assert.match(sh, /prevAt\(centre, 1\)/);
  assert.match(read('tsl/post.js'), /was: read\('keptAt'[\s\S]*?at\(prevTex, p\)[\s\S]*?If\(lit\.greaterThan\(0\), \(\) => \{ c\.addAssign\(glow\(p\)\); \}\)/, 'with its bloom where it is asked for');
});

await ok('prism_samples_the_copies_it_draws_and_a_shared_node_is_a_var_before_its_ifs', async () => {
  const sh = read('tsl/lens-looks.js');
  const pr = sh.slice(sh.indexOf('function prism'), sh.indexOf('return {\n    colorsplit'));
  assert.match(pr, /if \(k < PRISM\.min\) tap\(\);\s*else If\(n\.greaterThan\(k \+ 0\.5\), tap\)/, 'the copies past the third behind a test');
  assert.ok(/const n = [\s\S]*\.toVar\(\);/.test(pr) && /const a0 = [\s\S]*\.toVar\(\);/.test(pr) && /const widen = [\s\S]*\.toVar\(\);/.test(pr), 'n, the start angle and the widening are vars before the Ifs');
  assert.ok(!/5\.37/.test(sh) && !/5\.37/.test(read('layers/lens-looks.js').replace(/seedMul: 5\.37/, '')), 'the seed multiplier is written once, in PRISM');
  const dm = sh.slice(sh.indexOf('function datamosh'), sh.indexOf('function vhs'));
  for (const v of ['centre', 'h', 'held', 'dir']) assert.match(dm, new RegExp(`const ${v} = [\\s\\S]*?\\.toVar\\(\\);`), `${v} is a var before the If`);
});

await ok('the_looks_are_a_style_of_their_own_a_constant_in_a_lens_composite_and_a_branch_of_the_full_composites_chain', async () => {
  for (const f of ['tsl/post.js', 'tsl/lens-plans.js', 'tsl/hits.js', 'tsl/moments.js']) {
    assert.ok(!/colorsplit|lens-looks|LOOKS\b/.test(read(f)), `${f} holds no look code of its own (the shared lens chain in tsl/lens.js carries them)`);
  }
  const lens = read('tsl/lens.js');
  assert.match(lens, /for \(const name of LOOKS\) styleIf\(STYLES\.indexOf\(name\), \(\) => looks\[name\]\(lookFrame\)\)/, 'each look is one styleIf: a constant in a lens composite, a branch in the full composite\'s chain over every style');
  // the cost is stated, not denied: the full composite's chain grew
  const doc = readFileSync(new URL('../../../docs/design/web-voidgarden-lenses.md', import.meta.url), 'utf8');
  assert.match(doc, /full composite[\s\S]{0,400}\bgrew\b/i, 'the lenses page says the full composite carries the four');
  assert.ok(!/knows nothing of them/.test(doc), 'the false claim is gone');
  const sh = read('tsl/lens-looks.js');
  assert.ok(!/Math\.random|Date\.now|performance\.now/.test(sh + read('layers/lens-looks.js')), 'no clock but the frame\'s');
  assert.match(sh, /y down/);
  assert.match(sh, /sin\(a\)\.mul\(sgn\)/);
  const parts = sh.split(/\n  function /);
  for (const p of parts) if (/^(colorsplit|vhs|prism)\b/.test(p)) assert.ok(!/prevAt|prevTex/.test(p), 'no previous picture outside datamosh');
});

await ok('colour_split_starts_on_the_ray_from_the_lens_centre_unlike_the_older_split', async () => {
  const sh = read('tsl/lens-looks.js');
  const cs = sh.slice(sh.indexOf('function colorsplit'), sh.indexOf('function datamosh'));
  assert.match(cs, /atan\(d\.y, d\.x\)/, 'radial: the angle is the ray out from the centre');
  assert.match(cs, /smoothstep\(0, 0\.5, dl\)/, 'the reach grows with the distance');
  assert.ok(looks.SPLIT.radial > 1 && looks.SPLIT.beat >= 0.03);
});

await ok('the_looks_hold_their_numbers_in_one_place', async () => {
  const sh = read('tsl/lens-looks.js');
  for (const k of ['SPLIT.base', 'SPLIT.beat', 'MOSH.block', 'MOSH.hold', 'VHS.bleed', 'VHS.roll', 'PRISM.reach', 'PRISM.max']) {
    assert.ok(sh.includes(k), `the shader reads ${k}`);
  }
});

console.log(`voidgarden-lens-looks: ${n} ok`);
