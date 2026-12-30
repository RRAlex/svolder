/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the drawn places play the song, in plain node: the seam (themes/voidgarden/proto/score.js) over made-up songs with the real director,
// VJ and rhythm, and what the library's pages do with it (proto/library-pages.js).
//   node voidgarden-plays.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { madeIn } from './fixtures/alloc-scan.mjs';
import * as T from '../../../bins/svolderd/web/themes/voidgarden/vendor/three.core.js';
import { cases, n } from './tally.mjs';

if (process.env.PLAYS_SCENE) globalThis.location = { search: '?vg-debug=world:library' };
const { part, playRhythm, songNamed, songOf } = await import('./fixtures/rhythm-songs.mjs');
const { SCORE, createScore } = await import('../../../bins/svolderd/web/themes/voidgarden/proto/score.js');
const { FIGURES, PAGES, SHEET, createPages, stepTo } = await import('../../../bins/svolderd/web/themes/voidgarden/proto/library-pages.js');

const V = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).pathname;
const { ok } = cases(process.argv[2]);
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
/** The flight's speed here, units a second: a rush. */
const FAST = 60;

/** The song played to a score and, with `pages`, to the pages; `turn(frame, bar)` may change what the score is told, `each(row)` comes after every step. */
function play(song, { pages = null, each, level = 1, speed = FAST, view: more = {}, word = null, turn = null, ...options }) {
  const Q = createScore();
  const view = { ref: 0, cam: [0.4, 0.3, 0], hero: [0.3, -1.5, -23], swing: 0, wide: 1.2, tall: 0.7, art: true, ...more };
  const beatS = 60 / song.bpm;
  playRhythm(song, {
    level, ...options,
    each({ t, dt, V: vj, rhythm, events, values, raw, director }) {
      view.ref -= speed * dt;
      const asked = word === null ? vj : { ...vj, part: word, partHeld: true };
      const frame = { dt, u: { time: t, loud: values.loud, light: level }, director, vj: asked, rhythm: rhythm.out, events, cues: {}, live: { raw } };
      turn?.(frame, t / beatS / 4);
      Q.step(frame);
      pages?.step(Q, view);
      each?.({ t, dt, bar: t / beatS / 4, beatS, Q, pages, view, frame, events });
    },
  });
  return { Q, view, pages };
}

/** The library in the page's own world runtime, through the parts and into another scene. */
async function inAPage() {
  const { sceneOf } = await import('./fixtures/kind-scene.mjs');
  const scene = await sceneOf('library', 8);
  const { ctx, worlds } = scene;
  const { score } = ctx;
  scene.fly(1);
  const run = score.run;
  const kinds = () => ctx.scene.children.filter((o) => o.material?.name?.startsWith('kind-'));
  const plays = () => kinds().find((o) => o.userData.plays).userData.plays;
  assert.ok(plays().song === score, 'the library plays the page\'s one');
  /** The world played on for `seconds` with the part held. */
  const during = (part_, seconds) => {
    const base = scene.frame;
    for (let i = 0; i < seconds * 30; i++) {
      scene.t += 1 / 30;
      const time = base.u.time + i / 30;
      worlds.update({ ...base, dt: 1 / 30, u: { ...base.u, time, loud: 0.6 }, director: { ...base.director, time: scene.t, beat: (scene.t * base.director.bpm) / 60 }, vj: { part: part_, partHeld: true, level: 1 }, events: i % 15 === 0 ? [{ type: 'kick', amp: 1 }] : [], camera: ctx.camera, caps: ctx.caps });
    }
  };
  during('groove', 1);
  const keys = () => kinds().map((o) => [o.uuid, o.material.uuid, o.material.version, o.material.customProgramCacheKey()].join());
  const first = keys();
  const acts = [];
  for (const [part_, seconds] of [['build', 6], ['drop', 7], ['break', 4], ['groove', 2]]) {
    during(part_, seconds);
    acts.push(plays().pages.act.kind);
    assert.deepEqual(keys(), first, `no material is made again in a ${part_}`);
  }
  assert.equal(acts[0], 'spiral');
  assert.ok(FIGURES.includes(acts[1]) || acts[1] === 'cover', acts[1]);
  assert.equal(acts[2], 'hang');
  // a cable gives the world hits of its own; the score hears the song's, and goes on while the plain ground (which has no update) is on show
  const kicksOf = (send) => {
    const before = score.kicks.reduce((n, h) => Math.max(n, h.n), -1);
    for (let i = 0; i < 60; i++) {
      scene.t += 1 / 30;
      const base = { ...scene.frame, dt: 1 / 30, director: { ...scene.frame.director, time: scene.t, beat: (scene.t * scene.frame.director.bpm) / 60 }, events: i % 15 === 0 ? [{ type: 'kick', amp: 1 }] : [], camera: ctx.camera, caps: ctx.caps };
      send(base);
    }
    return score.kicks.reduce((n, h) => Math.max(n, h.n), -1) - before;
  };
  assert.equal(kicksOf((base) => worlds.update({ ...base, base, cabled: true, events: [] })), 4, 'cabled');
  assert.equal(kicksOf((base) => worlds.tick(base)), 4, 'over the plain ground');
  // another world and back in the middle of a drop: the new scene knows of it
  during('drop', 1);
  const { no } = score.drop;
  scene.build(9);
  assert.ok(ctx.score === score && score.run === run && score.drop.no === no && score.drop.on, 'the score stays when the world changes');
  during('drop', 4);
  assert.ok(plays().song === score && (FIGURES.includes(plays().pages.act.kind) || plays().pages.act.kind === 'cover'), 'and a scene that begins in a drop takes a figure');
  during('groove', 8);
  ctx.stands.holds = true;
  during('drop', 7);
  assert.equal(plays().pages.act.kind, 'stream', 'no figure while a light has the drop');
}

if (process.env.PLAYS_SCENE) {
  await inAPage();
  process.exit(0);
}

/** One long made-up drop, build and all, short enough to run often. */
const SHORT = songOf({
  bpm: 128,
  parts: [
    part('verse', 12, 0.13, { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' }),
    part('break', 8, 0.05, {}),
    part('build', 8, 0.08, { to: 0.16, kick: 'x...x...x...x...', snare: 'x.x.x.x.x.x.x.x.' }),
    part('drop', 16, 0.3, { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' }),
    part('verse', 8, 0.13, { kick: 'x...x...x...x...', snare: '....x.......x...' }),
  ],
}, 'short');

ok('the_score_follows_the_parts_of_a_song', () => {
  const song = songNamed('house');
  const drops = [];
  let grown = 0;
  let deepest = 0;
  let before = null;
  play(song, {
    each({ t, bar, beatS, Q }) {
      const p = song.partAt(t);
      const into = bar - p.from;
      if (Q.drop.no > drops.length) drops.push({ at: Q.drop.at, bar, build: before.build, off: Math.abs(Q.drop.at - Math.round(Q.drop.at / beatS / 4) * beatS * 4) });
      if (Q.part === 'build') { assert.ok(before.part !== 'build' || Q.build >= before.build - 1e-9, 'a build only grows'); grown = Math.max(grown, Q.build); }
      if (p.name === 'break' && into > 1.5 && into < p.bars - 0.5) deepest = Math.max(deepest, Q.rest);
      if (p.name === 'verse' || p.name === 'intro') assert.ok(Q.build < 0.1 && !Q.drop.on, `${p.name} at bar ${bar.toFixed(1)} is no build and no drop`);
      before = { part: Q.part, build: Q.build };
    },
  });
  assert.deepEqual(drops.map((d) => Math.round(d.bar)), song.parts.filter((p) => p.name === 'drop').map((p) => p.from), 'both drops, on their ones');
  for (const d of drops) { assert.ok(d.off < 0.03, `a drop falls on the one (${(d.off * 1000).toFixed(0)} ms off)`); assert.ok(d.build > 0.8, `the build is near its end by then (${d.build.toFixed(2)})`); }
  assert.ok(grown > 0.8 && deepest > 0.95);
});

ok('a_drop_goes_on_and_a_steady_song_has_none', () => {
  let from = null;
  let to = null;
  play(SHORT, { each({ bar, Q }) { if (Q.drop.on) { from ??= bar; to = bar; } } });
  const written = SHORT.parts.find((p) => p.name === 'drop');
  assert.ok(Math.abs(from - written.from) < 1.1, `the drop begins at bar ${from}`);
  assert.ok(to - from > written.bars * 0.8 && to < written.to + 4, `and goes on until bar ${to}`);
  const flat = songOf({ bpm: 120, parts: [part('verse', 40, 0.15, { kick: 'x...x...x...x...', snare: '....x.......x...' })] }, 'flat');
  play(flat, { each({ Q }) { assert.equal(Q.drop.no, 0); assert.ok(Q.build < 0.3 && Q.rest < 0.1); } });
});

ok('hits_are_told_before_they_sound', () => {
  const off = [];
  const early = [];
  let seen = -1;
  play(songNamed('house'), {
    each({ beatS, Q }) {
      const h = Q.kicks.find((k) => k.age >= 0);
      if (!h || h.n === seen || h.lead === 0) return;
      seen = h.n;
      off.push(Math.abs(h.at / beatS - Math.round(h.at / beatS)) * beatS * 1000);
      early.push(h.lead);
    },
  });
  assert.ok(off.length > 200, `${off.length} kicks were expected`);
  assert.ok(median(off) < 5 && Math.max(...off) < 25, `they land ${median(off).toFixed(1)} ms from the beat, the worst ${Math.max(...off).toFixed(1)}`);
  assert.ok(median(early) > 0.15 && Math.max(...early) <= SCORE.leadS + 1e-6);
});

/** What a page or a scene reads of a score. */
const readings = (Q) => [Q.now, Q.pos, Q.bps, Q.build, Q.rest, Q.beat, Q.part, Q.bar, Q.drop.no, Q.drop.on, Q.drop.age, Q.down, Q.breath, ...Q.kicks.slice(0, 4).map((k) => k.age)];

ok('held_time_holds_the_score_and_run_back_time_takes_it_back', () => {
  const past = [];
  play(SHORT, {
    each({ t, Q, frame, view }) {
      past.push({ t, now: Q.now, pos: Q.pos, build: Q.build, rest: Q.rest, drop: Q.drop.no });
      if (past.length % 600 !== 0) return;
      // the scene's time stands still while the song goes on, then it runs back over four seconds
      const still = { ...frame, dt: 0, events: [] };
      Q.step(still);
      const here = readings(Q);
      assert.ok(Q.held);
      Q.step(still);
      assert.deepEqual(readings(Q), here, 'held is held');
      for (const back of [0.5, 1.7, 4]) {
        Q.step({ ...still, u: { ...frame.u, time: t - back } });
        const then = past.findLast((p) => p.t <= t - back + 1e-9) ?? past[0];
        assert.ok(Math.abs(Q.now - then.now) < 0.05 && Math.abs(Q.pos - then.pos) < 0.12, `${back} s back is ${back} s back`);
        assert.ok(Math.abs(Q.build - then.build) < 0.05 && Math.abs(Q.rest - then.rest) < 0.12);
      }
      Q.step({ ...still, dt: frame.dt });
      assert.ok(!Q.held);
    },
  });
  assert.ok(past.length > 3000);
});

ok('a_word_holds_a_part_and_silence_has_none', () => {
  const seen = { build: 0, drop: 0, break: 0 };
  for (const word of Object.keys(seen)) {
    play(SHORT, { word, each({ t, Q }) { if (t > 6 && t < 14 && Q.part === word) seen[word]++; if (word !== 'drop') assert.equal(Q.drop.no, 0, `${word} is no drop`); } });
    assert.ok(seen[word] > 400, `${word} is held (${seen[word]} frames)`);
  }
  play(SHORT, { level: 0, each({ Q }) { assert.ok(Q.quiet && Q.build === 0 && Q.drop.no === 0 && Q.kicks[0].n === -1); } });
});

ok('the_uniforms_say_the_same', () => {
  const S = { uniform: (value) => ({ value }) };
  const U = createScore().uniforms(S, T);
  assert.deepEqual(Object.keys(U).sort(), ['beat', 'hat', 'kick', 'mood', 'snare', 'song', 'tone']);
  play(SHORT, {
    each({ Q }) {
      Q.write(U);
      assert.ok(U.song.value.x === Q.build && U.song.value.w === Q.rest && U.song.value.y === Q.drop.age && U.song.value.z === Q.down);
      assert.ok(Math.abs(U.beat.value.x - (Q.pos - Math.floor(Q.pos))) < 1e-9 && U.beat.value.z === Q.bar);
      assert.ok(U.kick.value.x >= -SCORE.leadS - 1e-6 && U.kick.value.w >= U.kick.value.x);
    },
  });
  // what a scene that does not play hands on is a scene at rest
  const Q = createScore();
  Q.write(U);
  assert.ok(U.song.value.x === 0 && U.song.value.y > 60 && U.kick.value.y === 0);
});

// ---- the library's pages ----
const at = (pages, i) => pages.a.subarray(i * 4, i * 4 + 4);
/** The figures the pages took in a run: `{ kind, at, lands }`, `lands` how far off the downbeat, seconds. */
function figuresOf(seed, options = {}) {
  const list = [];
  const pages = createPages({ seed });
  play(options.song ?? SHORT, {
    pages, ...options,
    each({ beatS, Q }) {
      const { act } = pages;
      if ((FIGURES.includes(act.kind) || act.kind === 'cover') && act.no !== list.at(-1)?.no) list.push({ no: act.no, kind: act.kind });
      const f = list.at(-1);
      if (f && f.no === act.no && f.off === undefined && Q.now >= act.at) f.off = Math.abs(act.at - Math.round(act.at / beatS / 4) * beatS * 4);
    },
  });
  return list;
}

ok('figures_land_on_the_downbeat_and_never_come_twice_running', () => {
  const runs = [1, 2, 3, 4].map((seed) => figuresOf(seed));
  for (const list of runs) {
    assert.ok(list.length >= 6, `a drop has its figures (${list.length})`);
    for (const [i, f] of list.entries()) {
      assert.ok(f.off < 0.02, `${f.kind} lands ${(f.off * 1000).toFixed(0)} ms from the downbeat`);
      if (i) assert.notEqual(f.kind, list[i - 1].kind, 'never one figure twice running');
    }
    assert.ok(list.some((f) => f.kind === 'cover'), 'the cover has its turn');
  }
  assert.deepEqual(figuresOf(3), runs[2], 'the same song and visit, the same figures');
  assert.ok(figuresOf(1, { view: { art: false } }).every((f) => f.kind !== 'cover'), 'no cover, no sheet of it');
});

ok('a_figure_is_whole_on_its_beat_and_not_before', () => {
  const pages = createPages({ seed: 2 });
  let act = null;
  const early = new Float32Array(pages.count * 4);
  let took = 0;
  const far = (a, b) => { let sum = 0; for (let i = 0; i < 300; i++) sum += Math.hypot(a[i * 4] - b[i * 4], a[i * 4 + 1] - b[i * 4 + 1], a[i * 4 + 2] - b[i * 4 + 2]); return sum / 300; };
  const seen = {};
  play(SHORT, {
    pages,
    each({ Q, beatS }) {
      const now = pages.act;
      if (!FIGURES.includes(now.kind)) return;
      const to = Q.now - now.at;
      if (now !== act && to < 0 && to > -beatS * 0.3) { act = now; early.set(pages.a); seen.no = now.no; }
      if (act === now && now.no === seen.no && to >= 0 && seen.done !== now.no) { seen.done = now.no; seen.whole = pages.a.slice(); assert.ok(far(early, pages.a) > 4, `${now.kind}: a third of a beat before, it is still on its way (${far(early, pages.a).toFixed(1)} units)`); }
      // (the wings beat: their own stroke goes on from the beat)
      if (seen.done === now.no && to > 0.12 && to < 0.2) { took++; assert.ok(far(seen.whole, pages.a) < (now.kind === 'wings' ? 1.1 : 0.75), `${now.kind} is there on the beat (${far(seen.whole, pages.a).toFixed(2)})`); }
    },
  });
  assert.ok(took > 20);
});

ok('a_drop_that_is_lent_has_no_figure_and_the_next_bar_after_it_has_one', () => {
  for (const seed of [1, 2, 3]) {
    const pages = createPages({ seed });
    const seen = [];
    let back = null;
    let first = null;
    play(SHORT, {
      pages, view: { lent: true },
      each({ Q, view }) {
        if (!Q.drop.on || Q.drop.no !== 1) return;
        const into = Q.pos - Q.drop.pos;
        view.lent = into < 22;
        const { kind } = pages.act;
        if (view.lent) { if (kind !== seen.at(-1)) seen.push(kind); } else { back ??= Q.pos; if (first === null && kind !== 'stream') first = Q.pos + (pages.act.at - Q.now) * Q.bps - back; }
      },
    });
    assert.deepEqual(seen.filter((kind) => FIGURES.includes(kind) || kind === 'cover'), []);
    assert.equal(seen.at(-1), 'stream');
    assert.ok(first > 0 && first < 8, `the next figure is whole ${first} beats after`);
  }
});

ok('a_build_takes_the_pages_beat_by_beat_and_a_drop_throws_them', () => {
  const pages = createPages({ seed: 6 });
  let out = 0;
  let steps = 0;
  let burst = null;
  let shelves = 0;
  let row = -1;
  play(SHORT, {
    pages,
    each({ Q, beatS }) {
      const { act } = pages;
      if (act.kind === 'spiral') {
        if (act.n > out) {
          steps++;
          const first = act.starts[out];
          assert.ok(Math.abs(first / beatS - Math.round(first / beatS)) * beatS < 0.03, 'they leave on the beat');
          assert.ok(first >= Q.now - 0.02, 'and are told in time');
        }
        assert.ok(act.n >= out);
        out = act.n;
        if (pages.row !== row) { assert.ok(pages.row > row, 'shelf by shelf, upward'); row = pages.row; shelves++; }
      }
      if (act.kind === 'burst') burst ??= Q.now - Q.drop.at;
    },
  });
  assert.ok(steps > 16 && out > pages.count * 0.8 && shelves >= 6, `${out} pages in ${steps} beats from ${shelves} shelves`);
  assert.ok(burst !== null && Math.abs(burst) < 0.05, 'the spiral bursts on the one');
});

ok('nothing_is_in_the_camera_s_way', () => {
  const pages = createPages({ seed: 9 });
  let longest = 0;
  const inWay = new Float32Array(pages.count);
  play(SHORT, {
    pages,
    each({ dt, view }) {
      for (let i = 0; i < pages.count; i++) {
        const [x, y, z, size] = at(pages, i);
        assert.ok(Number.isFinite(x + y + z + size) && Number.isFinite(pages.b[i * 4] + pages.c[i * 4]));
        if (size < 0.05) continue;
        const q = Math.hypot(...pages.b.subarray(i * 4, i * 4 + 4));
        assert.ok(Math.abs(q - 1) < 1e-3, 'a turn is a turn');
        assert.ok(Math.hypot(x - view.cam[0], y - view.cam[1], z - view.cam[2]) > PAGES.room - 0.6, `a page is ${Math.hypot(x - view.cam[0], y - view.cam[1], z)} from the camera (${pages.act.kind})`);
        // before the centre piece itself
        const on = z / view.hero[2];
        const hides = on > 0.1 && on < 0.95 && Math.hypot(x - 0.4 + 0.1 * on, y - 0.3 + 1.8 * on) < 0.5;
        inWay[i] = hides ? inWay[i] + dt : 0;
        longest = Math.max(longest, inWay[i]);
      }
    },
  });
  assert.ok(longest < 0.35, `no page stays before the centre piece (${longest.toFixed(2)} s)`);
});

ok('no_page_jumps_through_the_picture', () => {
  const pages = createPages({ seed: 4 });
  const was = new Float32Array(pages.count * 4);
  let worst = { d: 0 };
  let begun = false;
  play(SHORT, {
    pages,
    each({ bar }) {
      for (let i = 0; i < pages.count && begun; i++) {
        const [x, y, z, size] = at(pages, i);
        const [ox, oy, oz, before] = was.subarray(i * 4, i * 4 + 4);
        if (size < 0.3 || before < 0.3 || z > 0 || oz > 0 || z < -45 || oz < -45) continue;
        const d = Math.hypot(x - ox, y - oy, z - oz);
        if (d > worst.d && pages.act.kind !== 'burst') worst = { d, kind: pages.act.kind, i, bar };
      }
      was.set(pages.a);
      begun = true;
    },
  });
  assert.ok(worst.d < 12, `the longest step in the picture is ${worst.d.toFixed(1)} units (${worst.kind}, page ${worst.i}, bar ${worst.bar?.toFixed(2)})`);
});

ok('held_time_holds_the_pages', () => {
  const pages = createPages({ seed: 5 });
  const past = [];
  let checked = 0;
  play(SHORT, {
    pages,
    each({ t, Q, frame, view }) {
      past.push({ t, a: pages.a.slice(), kind: pages.act.kind });
      if (past.length > 200) past.shift();
      if (Math.round(t * 60) % 330 !== 0) return;
      const now = pages.a.slice();
      const still = { ...frame, dt: 0, events: [] };
      const spot = { ...view };
      for (let k = 0; k < 3; k++) { Q.step(still); pages.step(Q, spot); }
      let off = 0;
      for (let i = 0; i < now.length; i++) off = Math.max(off, Math.abs(now[i] - pages.a[i]));
      assert.ok(off < 0.02, `bullet time holds every page (${off})`);
      // half a second back: each page is where it was
      const then = past.findLast((p) => p.t <= t - 0.5 + 1e-9);
      Q.step({ ...still, u: { ...frame.u, time: then.t } });
      pages.step(Q, { ...view, ref: view.ref + FAST * (t - then.t) });
      let sum = 0;
      let count = 0;
      for (let i = 0; i < pages.count; i++) {
        if (then.a[i * 4 + 3] < 0.3 || then.a[i * 4 + 2] < -60 || then.a[i * 4 + 2] > 0) continue;
        sum += Math.hypot(then.a[i * 4] - pages.a[i * 4], then.a[i * 4 + 1] - pages.a[i * 4 + 1], then.a[i * 4 + 2] - pages.a[i * 4 + 2]);
        count++;
      }
      assert.ok(count < 10 || sum / count < 1.2, `time that runs back takes the pages back (${(sum / count).toFixed(2)} units off, ${then.kind})`);
      checked++;
      Q.step({ ...still, dt: frame.dt });
      pages.step(Q, view);
    },
  });
  assert.ok(checked > 10);
});

/** A score by hand: one kick and one snare, for the groove's own moves. */
function hand({ now = 100, kicks = [], snares = [], hats = [], beat = 1, level = 1, quiet = false } = {}) {
  const Q = createScore();
  const put = (list, hits) => hits.forEach(([at_, lead = 0], i) => Object.assign(list[i], { at: at_, age: now - at_, amp: 1, n: hits.length - 1 - i, lead, known: true }));
  put(Q.kicks, kicks); put(Q.snares, snares); put(Q.hats, hats);
  return Object.assign(Q, { now, pos: now * 2 + 0.5, beat, level, quiet, part: beat ? 'groove' : 'quiet' });
}
/** The pages `s` seconds after what `hits` says, against the same moment without any. */
function moved(hits, options = {}) {
  const view = { ref: 0, cam: [0, 0, 0], hero: [0, -2, -23], swing: 0, wide: 1.2, tall: 0.7, art: false, ...options.view };
  const [a, b] = [hits, {}].map((h) => { const pages = createPages({ seed: 8 }); pages.step(hand({ ...options, ...h }), view); return pages; });
  return { a, b, lift: (i) => a.a[i * 4 + 1] - b.a[i * 4 + 1], turn: (i) => 2 * Math.acos(Math.min(1, Math.abs([0, 1, 2, 3].reduce((x, c) => x + a.b[i * 4 + c] * b.b[i * 4 + c], 0)))) };
}

ok('a_kick_is_a_gust_that_runs_down_the_hall', () => {
  const loose = Array.from({ length: PAGES.loose }, (_, i) => i);
  /** How far ahead the gust stands `since` seconds after the kick: the mean of the five pages it lifts most. */
  const crest = (since) => {
    const m = moved({ kicks: [[100 - since]] });
    const top = loose.filter((i) => m.a.a[i * 4 + 2] < 0).sort((x, y) => m.lift(y) - m.lift(x)).slice(0, 5);
    assert.ok(m.lift(top[4]) > 0.4, 'and lifts them');
    return top.reduce((sum, i) => sum - m.a.a[i * 4 + 2], 0) / 5;
  };
  const [early, later, late] = [crest(0.08), crest(0.25), crest(0.4)];
  assert.ok(early < 15 && later > early + 12 && late > later + 12, `at first the near ones jump, then those further on (${early.toFixed(0)}, ${later.toFixed(0)}, ${late.toFixed(0)} units)`);
  // and by the next kick some lie on their other side
  const after = moved({ kicks: [[99.2]] });
  const over = loose.filter((i) => after.turn(i) > 2.5).length;
  assert.ok(over > 30 && over < 80, `${over} of ${loose.length} have turned over`);
});

ok('a_snare_turns_every_other_group_and_is_done_on_it', () => {
  const groups = (m) => { const out = new Map(); for (let i = 0; i < PAGES.loose; i++) (out.get(i % 8) ?? out.set(i % 8, []).get(i % 8)).push(m.turn(i)); return [...out.entries()]; };
  const done = groups(moved({ snares: [[100, 0.22]] }));
  for (const [g, turns] of done) assert.ok(g % 2 === 0 ? turns.every((x) => x > 2.8) : turns.every((x) => x < 0.05), `group ${g} on the snare: ${turns[0].toFixed(2)}`);
  const half = groups(moved({ snares: [[100.11, 0.22]] }));
  assert.ok(half.every(([g, turns]) => g % 2 === 1 || turns.every((x) => x > 0.1 && x < 2.2)), 'half way there before it');
});

ok('hats_shiver_some_and_the_bass_carries_the_stream', () => {
  const m = moved({ hats: [[99.98]] });
  const shaken = Array.from({ length: PAGES.loose }, (_, i) => m.a.c[i * 4 + 1] - m.b.c[i * 4 + 1]).filter((x) => x > 0.1).length;
  assert.ok(shaken > 25 && shaken < 50, `${shaken} pages shiver`);
  const mean = (swing) => { const p = moved({}, { view: { swing } }).a; let y = 0; for (let i = 0; i < PAGES.loose; i++) y += p.a[i * 4 + 1]; return y / PAGES.loose; };
  assert.ok(mean(0.8) - mean(0) > 1, 'the bass lifts the stream');
});

ok('calm_is_softer_and_still_answers_nothing', () => {
  const lift = (level) => { const m = moved({ kicks: [[99.92]], level }, { level }); let most = 0; for (let i = 0; i < PAGES.loose; i++) most = Math.max(most, m.lift(i)); return most; };
  assert.ok(lift(1) > 1.2);
  // the hits a calm page is told are weaker already (score.js scales them), its figures slower and without a swing past their place
  const over = (level) => {
    const pages = createPages({ seed: 2 });
    let most = 0;
    let steps = 0;
    const was = new Float32Array(pages.count * 4);
    play(SHORT, { pages, level, each({ Q, dt }) { const { act } = pages; if (act.kind === 'wings' && Q.now > act.at && Q.now < act.at + 0.2) { for (let i = 0; i < 300; i++) most = Math.max(most, Math.hypot(pages.a[i * 4] - was[i * 4], pages.a[i * 4 + 1] - was[i * 4 + 1]) / dt); steps++; } was.set(pages.a); } });
    return { most, steps };
  };
  const [full, calm] = [over(1), over(0.4)];
  assert.ok(full.steps > 5 && calm.steps > 5 && calm.most < full.most * 0.75, `calm wings beat softer (${calm.most.toFixed(0)} against ${full.most.toFixed(0)} units a second)`);
  const still = createPages({ seed: 2 });
  play(SHORT, { pages: still, level: 0, each() { assert.equal(still.act.kind, 'stream'); } });
});

ok('a_break_hangs_almost_still', () => {
  const pages = createPages({ seed: 7 });
  const was = new Float32Array(pages.count * 4);
  const speeds = [];
  let close = 0;
  let steps = 0;
  play(SHORT, {
    pages,
    each({ Q, dt, view }) {
      const { act } = pages;
      if (act.kind === 'hang' && Q.now > act.at + 1 && Q.rest > 0.9) {
        steps++;
        let near = 99;
        for (let i = 0; i < pages.count; i++) {
          const [x, y, z, size] = at(pages, i);
          if (size < 0.4 || z > 0) continue;
          near = Math.min(near, Math.hypot(x - view.cam[0], y - view.cam[1], z));
          // (in the hall, not from the camera)
          if (i > 0 && z < -12 && was[i * 4 + 2] < -12) speeds.push(Math.hypot(x - was[i * 4], y - was[i * 4 + 1], z - was[i * 4 + 2] - FAST * dt) / dt);
        }
        if (near < 8) close++;
      }
      was.set(pages.a);
    },
  });
  assert.ok(steps > 200 && median(speeds) < 0.8, `they move ${median(speeds).toFixed(2)} units a second`);
  assert.ok(close > steps * 0.95, 'one is close by');
});

ok('a_held_breath_stops_the_spiral_and_the_kick_that_ends_it_is_the_drop', () => {
  const song = songOf({
    bpm: 124,
    parts: [
      part('verse', 12, 0.13, { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' }),
      part('break', 8, 0.05, {}),
      part('build', 8, 0.08, { to: 0.16, kick: 'x...x...x...x...', snare: 'x.x.x.x.x.x.x.x.' }),
      part('stop', 1, 0, {}),
      part('drop', 8, 0.3, { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' }),
    ],
  }, 'stop');
  const pages = createPages({ seed: 2 });
  let most = 0;
  let still = 0;
  let turning = 0;
  let drop = null;
  let was = null;
  play(song, {
    pages,
    each({ bar, dt, Q }) {
      if (bar < 27.9) assert.ok(Q.breath < 0.1, `no breath is held in a song that plays (bar ${bar.toFixed(2)})`);
      if (was !== null && pages.act.kind === 'spiral') {
        const speed = (pages.spin - was) / dt;
        if (bar > 27 && bar < 27.9) turning = Math.max(turning, speed);
        if (bar > 28.5 && bar < 28.95) { still = Math.max(still, speed); most = Math.max(most, Q.breath); }
      }
      was = pages.spin;
      if (Q.drop.on && drop === null) drop = { bar, kind: pages.act.kind };
    },
  });
  assert.ok(most > 0.95, `the breath is heard (${most.toFixed(2)})`);
  assert.ok(turning > 0.5 && still < turning * 0.1, `the spiral stands in it (${still.toFixed(2)} after ${turning.toFixed(2)})`);
  assert.ok(drop !== null && Math.abs(drop.bar - 29) < 0.05 && drop.kind === 'burst', `and the pages burst on the kick that ends it (${JSON.stringify(drop)})`);
});

ok('a_drop_called_in_the_middle_of_a_build_needs_a_loud_kick', () => {
  // the director calls one there after a hole in the frames
  const call = (from) => {
    const drops = [];
    play(SHORT, {
      turn(frame, bar) { if (bar > from && bar < from + 1.5) frame.director = { ...frame.director, pending: 'drop' }; },
      each({ bar, Q }) { if (Q.drop.no > drops.length) drops.push(Math.round(bar)); },
    });
    return drops;
  };
  assert.deepEqual(call(24), [28], 'none in the build, the real one on its beat');
  assert.deepEqual(call(5.6), [6, 28], 'in a song that plays on its word is enough');
});

ok('a_new_track_is_heard_afresh', () => {
  const beat = { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' };
  const song = songOf({ bpm: 128, parts: [part('verse', 12, 0.2, beat), part('stop', 6, 0.02, {})] }, 'end');
  /** The parts of the silence after the song; `next`: because another track begins there. */
  const after = (next) => {
    const parts = new Set();
    play(song, {
      turn(frame, bar) { if (next && bar > 12 && bar < 12.6) frame.director = { ...frame.director, trackFade: true }; },
      each({ bar, Q }) { if (bar > 12.1) parts.add(Q.part); },
    });
    return [...parts];
  };
  assert.ok(after(false).includes('break'), 'the song falls into a break');
  assert.ok(!after(true).includes('break'), 'what was heard of the last one is no matter for the next');
});

ok('one_score_goes_through_every_world_and_no_program_is_made_for_a_part', () => {
  // (in a process of its own: a page's modules read its address once, when they are loaded)
  const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, PLAYS_SCENE: '1' }, encoding: 'utf8', timeout: 400000 });
  assert.equal(run.status, 0, run.stderr.split('\n').slice(0, 12).join('\n'));
});

ok('the_numbers_fit_together', () => {
  assert.ok(SHEET[0] * SHEET[1] <= PAGES.count && PAGES.turn > PAGES.coverAt && PAGES.beats % 4 === 0);
  for (const x of [0, 1, 7]) assert.ok(Math.abs(stepTo(x) - x) < 1e-9, 'a step is over on the beat');
  assert.ok(stepTo(3.5) - 3 < 0.03 && stepTo(3.99) > 3.9);
});

ok('nothing_is_made_in_a_step', () => {
  assert.deepEqual(madeIn(readFileSync(`${V}proto/score.js`, 'utf8'), ['heard', 'expect', 'begin', 'listen', 'recall', 'tell']), []);
  assert.deepEqual(madeIn(readFileSync(`${V}proto/library-pages.js`, 'utf8'), ['stream', 'shelf', 'spiral', 'burst', 'hang', 'own', 'free', 'ringFigure', 'archFigure', 'waveFigure', 'wingsFigure', 'coverFigure', 'turned', 'pose', 'way', 'place', 'plan', 'release', 'push', 'blend4']), []);
});

console.log(`voidgarden-plays.mjs: ${n} ok`);
