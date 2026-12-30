/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// How the great lute, the cave of light and the stair falls play the song, in plain node: the seam (themes/voidgarden/proto/score.js) over
// made-up songs with the real director, VJ and rhythm, and what each place makes of it.
//   node voidgarden-acts1.mjs [the start of a case's name]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { madeIn } from './fixtures/alloc-scan.mjs';

const PLACE = process.env.ACTS_SCENE;
if (PLACE) globalThis.location = { search: `?vg-debug=${PLACE === 'stairs' ? 'land' : 'world'}:${PLACE}` };
const { part, playRhythm, songNamed, songOf } = await import('./fixtures/rhythm-songs.mjs');
const { SCORE, createScore } = await import('../../../bins/svolderd/web/themes/voidgarden/proto/score.js');
const {
  COLS, FIGURES, HAMMER, LUTE, ROW, ROWS, STRINGS, THREADS, across, createLute,
} = await import('../../../bins/svolderd/web/themes/voidgarden/proto/lute-play.js');
const { CAVE, FIGURES: LIGHTS, createCave } = await import('../../../bins/svolderd/web/themes/voidgarden/proto/cave-play.js');
const { FIGURES: WATERS, STEPS, createStairs } = await import('../../../bins/svolderd/web/themes/voidgarden/proto/stairs-play.js');
/** How long a step of the stairs is, units (proto/stairs.js). */
const LONG = 76;

const V = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).pathname;
const only = process.argv[2] ?? '';
let n = 0;
const ok = (name, fn) => { if (!name.startsWith(only)) return; const at = performance.now(); fn(); n++; console.log('ok', name, `${((performance.now() - at) / 1000).toFixed(1)} s`); };
/** What was measured, for the last lines. */
const landed = [];
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const mod = (a, m) => ((a % m) + m) % m;
/** The flight's speed here, units a second. */
const FAST = 30;

/** The song played to a score and to `place` (anything with `step(song, view)`); `turn(frame, bar)` may change what the score is told, `each(row)`
 * comes after every step. */
function play(song, { place = null, each, level = 1, speed = FAST, turn = null, ...options }) {
  const Q = createScore();
  const view = { z: 0, ref: 0 };
  const beatS = 60 / song.bpm;
  playRhythm(song, {
    level, ...options,
    each({ t, dt, V: vj, rhythm, events, values, raw, director }) {
      view.z -= speed * dt;
      view.ref = view.z;
      const frame = { dt, u: { time: t, loud: values.loud, light: level }, director, vj, rhythm: rhythm.out, events, cues: {}, live: { raw } };
      turn?.(frame, t / beatS / 4);
      Q.step(frame);
      place?.step(Q, view);
      each?.({ t, dt, bar: t / beatS / 4, beatS, Q, view, frame });
    },
  });
  return { Q, view };
}

const DRUMS = { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' };
/** One made-up song with every part, short enough to run often: a drop from bar 29, a breath of a bar before it. */
const SHORT = songOf({
  bpm: 128,
  parts: [
    part('verse', 12, 0.13, DRUMS), part('break', 8, 0.05, {}), part('build', 8, 0.08, { to: 0.16, kick: 'x...x...x...x...', snare: 'x.x.x.x.x.x.x.x.' }),
    part('stop', 1, 0, {}), part('drop', 16, 0.3, DRUMS), part('break', 8, 0.05, {}),
  ],
}, 'short');
/** The same with a build that takes its time. */
const SLOW = songOf({
  bpm: 128,
  parts: [part('verse', 12, 0.13, DRUMS), part('break', 8, 0.05, {}), part('build', 16, 0.08, { to: 0.22, kick: 'x...x...x...x...', snare: 'x.x.x.x.x.x.x.x.' })],
}, 'slow');
const AMBIENT = songOf({ bpm: 90, parts: [part('intro', 24, 0.1, {})] }, 'ambient');

/** A place in the page's own world runtime, through the parts: its meshes, and that no material is made again for a part. */
async function inAPage(word) {
  const land = word === 'stairs';
  const { sceneOf } = await import(land ? './fixtures/land-scene.mjs' : './fixtures/kind-scene.mjs');
  const scene = await sceneOf(word, 8);
  const { ctx, worlds } = scene;
  scene.fly(1);
  const meshes = () => ctx.scene.children.filter((o) => o.material?.name?.startsWith(land ? 'land-' : 'kind-'));
  const plays = () => meshes().find((o) => o.userData.plays).userData.plays;
  assert.ok(land || plays().song === ctx.score, 'it plays the page\'s song');
  const during = (part_, seconds) => {
    const base = scene.frame;
    for (let i = 0; i < seconds * 30; i++) {
      scene.t += 1 / 30;
      worlds.update({ ...base, dt: 1 / 30, u: { ...base.u, time: base.u.time + i / 30, loud: 0.6 }, director: { ...base.director, time: scene.t, beat: (scene.t * base.director.bpm) / 60 }, vj: { part: part_, partHeld: true, level: 1 }, events: i % 15 === 0 ? [{ type: 'kick', amp: 1 }] : [], camera: ctx.camera, caps: ctx.caps });
    }
  };
  during('groove', 1);
  const keys = () => meshes().map((o) => [o.uuid, o.material.uuid, o.material.version, o.material.customProgramCacheKey()].join());
  const first = keys();
  const seen = [];
  for (const [part_, seconds] of [['build', 6], ['drop', 5], ['break', 4], ['groove', 2]]) {
    during(part_, seconds);
    seen.push(plays().state()[0]);
    assert.deepEqual(keys(), first, `no material is made again in a ${part_}`);
  }
  assert.deepEqual(seen, ['build', 'drop', 'break', 'groove']);
  // the world goes, and comes again from rest
  scene.build(9);
  during('groove', 1);
  assert.equal(plays().state()[0], 'groove');
}
if (PLACE) {
  await inAPage(PLACE);
  process.exit(0);
}
const drawn = (word) => {
  // (in a process of its own: a page's modules read its address once, when they are loaded)
  const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, ACTS_SCENE: word }, encoding: 'utf8', timeout: 400000 });
  assert.equal(run.status, 0, run.stderr.split('\n').slice(0, 12).join('\n'));
};
/** No object is made in the functions `names` of `file`. */
const nothingMade = (file, names) => assert.deepEqual(madeIn(readFileSync(`${V}${file}`, 'utf8'), names), []);

// ---- the great lute ----
const cell = (lute, col, id) => lute.table.subarray((mod(id, ROWS) * COLS + col) * 4, (mod(id, ROWS) * COLS + col) * 4 + 4);
const own = (lute, col) => lute.table.subarray((ROWS * COLS + col) * 4, (ROWS * COLS + col) * 4 + 4);
/** The first row of hammers ahead of the camera. */
const ahead = (view) => Math.floor(view.z / ROW);
const LEFT = Array.from({ length: HAMMER }, (_, c) => c).filter((c) => across(c) < 0);
const RIGHT = Array.from({ length: HAMMER }, (_, c) => c).filter((c) => across(c) > 0);

ok('lute_hammers_reach_the_string_on_the_kick_and_the_snare', () => {
  const lute = createLute({ seed: 2 });
  const path = Array.from({ length: STRINGS }, () => []);
  const later = [];
  play(SHORT, {
    place: lute,
    each({ t, bar, beatS, view }) {
      if (bar < 4 || bar > 11) return;
      const row = ahead(view);
      for (let c = 0; c < STRINGS; c++) path[c].push([t / beatS, cell(lute, HAMMER + c, row)[0], row]);
      const [near, far] = [cell(lute, 0, row)[0], cell(lute, 0, row - 2)[0]];
      if (near > 0.25 && near < 0.45) later.push(near - far);
    },
  });
  // where a hammer's way up ends: the first moment within a hair of the top it is at
  const off = [];
  for (const [c, p] of path.entries()) {
    for (let i = 1; i < p.length; i++) {
      if (p[i][1] < 0.15 || p[i - 1][1] >= 0.15 || p[i][2] !== p[i - 1][2]) continue;
      let k = i;
      while (k + 1 < p.length && p[k + 1][1] > p[k][1] + 0.01) k++;
      const beat = p[k][0];
      off.push({ c, beat: mod(Math.round(beat), 4), ms: ((beat - Math.round(beat)) * 60000) / SHORT.bpm });
    }
  }
  assert.ok(off.length > 60, `${off.length} strokes were seen`);
  const ms = off.map((o) => Math.abs(o.ms));
  landed.push(`the lute's hammers are at the strings ${median(ms).toFixed(0)} ms from the beat (middle), ${Math.max(...ms).toFixed(0)} at most`);
  assert.ok(median(ms) < 25 && Math.max(...ms) < 60, `${landed.at(-1)}: ${off.filter((o) => Math.abs(o.ms) >= 60).map((o) => `${o.c}/${o.beat}/${o.ms.toFixed(0)}`)}`);
  // four on the floor on the low strings, the backbeat on the high ones
  for (const o of off) if (o.c >= STRINGS / 2) assert.ok(o.beat % 2 === 1, 'the high strings are the snare\'s');
  assert.ok(off.some((o) => o.c < STRINGS / 2 && o.beat === 0) && off.some((o) => o.c >= STRINGS / 2));
  assert.ok(median(later) > 0.08, `a row further off is struck later (${median(later).toFixed(2)} s)`);
});

ok('lute_a_build_puts_out_the_day_and_string_after_string_sings', () => {
  const lute = createLute({ seed: 5 });
  let most = 0;
  let sung = 0;
  let dark = 1;
  const rolls = [];
  let breath = null;
  play(SHORT, {
    place: lute,
    each({ bar, Q, view }) {
      if (lute.mode === 'build' && Q.breath < 0.01) {
        const sing = Array.from({ length: STRINGS }, (_, c) => own(lute, c)[0] > 0.2).filter(Boolean).length;
        assert.ok(sing >= most - 1 && sing <= most + 2 && sing <= 2 + Math.ceil(Q.build * 12), `they begin one after another (${sing} at ${Q.build.toFixed(2)})`);
        most = Math.max(most, sing);
        sung = sing;
        dark = lute.day[1];
        rolls.push({ build: Q.build, many: lute.strokes.filter((k) => k.at > Q.now && k.at < Q.now + 60 / 128 && k.amp > 0).length });
      }
      if (bar > 28.6 && bar < 28.95) {
        breath ??= { turns: [], light: 0 };
        for (let c = 0; c < STRINGS; c++) { breath.turns.push(cell(lute, HAMMER + c, ahead(view))[0]); breath.light = Math.max(breath.light, own(lute, c)[0], cell(lute, c, ahead(view))[1] * Math.exp(-3 * cell(lute, c, ahead(view))[0])); }
        breath.day = lute.day[1];
      }
    },
  });
  assert.ok(sung >= 6, `${sung} strings sing at its end`);
  assert.ok(dark < 0.32, `the day is down to ${dark.toFixed(2)}`);
  // (a longer build goes further: the roll in quarters, and dark)
  const longer = createLute({ seed: 5 });
  let night = 1;
  play(SLOW, { place: longer, each({ Q }) { if (longer.mode !== 'build') return; night = Math.min(night, longer.day[1]); rolls.push({ build: Q.build, many: longer.strokes.filter((k) => k.at > Q.now && k.at < Q.now + 60 / 128 && k.amp > 0).length }); } });
  assert.ok(night < 0.1, `the day is down to ${night.toFixed(2)}`);
  const [early, half, late] = [rolls.filter((r) => r.build < 0.25), rolls.filter((r) => r.build > 0.4 && r.build < 0.6), rolls.filter((r) => r.build > 0.75)].map((list) => median(list.map((r) => r.many)));
  assert.ok(early === 1 && half === 2 && late >= 4, `the roll quickens from ${early} to ${half} and ${late} a beat`);
  assert.ok(breath.turns.every((x) => Math.abs(x - LUTE.wait) < 0.03) && breath.light < 0.08 && breath.day < 0.05, `in the held breath the hammers stand under the strings in the dark (${breath.light.toFixed(2)}, ${breath.day.toFixed(2)})`);
});

/** The figures a place took in a run, and how far their first strokes lay from their beats. */
function figuresOf(make, seed, options = {}) {
  const place = make({ seed, turn: options.turn });
  const list = [];
  let from = null;
  play(options.song ?? SHORT, {
    place, level: options.level,
    each({ beatS, Q }) {
      if (Q.drop.no && from === null) from = Q.drop.at;
      if (place.figure && place.figure !== list.at(-1)?.kind) {
        const beats = (Q.now - from) / beatS;
        const first = place.strokes.filter((k) => k.pos === k.pos && Math.abs(k.at - Q.now) < 0.1).sort((a, b) => Math.abs(a.at - Q.now) - Math.abs(b.at - Q.now))[0];
        list.push({ kind: place.figure, beats, off: Math.abs(first.at / beatS - Math.round(first.at / beatS)) * beatS * 1000 });
      }
    },
  });
  return list;
}
/** A place's figures change on the shared turn, whatever it is, and never come twice running; their order is the visit's. */
function figuresTurn(what, make, names) {
  const runs = [1, 2, 3, 4].map((seed) => figuresOf(make, seed));
  for (const list of runs) {
    assert.ok(list.length >= 10, `${list.length} figures in a drop`);
    for (const [i, f] of list.entries()) {
      assert.ok(Math.abs(f.beats / SCORE.turn - Math.round(f.beats / SCORE.turn)) < 0.03, `${f.kind} begins ${f.beats.toFixed(2)} beats after the drop`);
      assert.ok(f.off < 30, `${f.kind} is ${f.off.toFixed(0)} ms off its beat`);
      if (i) assert.notEqual(f.kind, list[i - 1].kind);
    }
    assert.equal(new Set(list.map((f) => f.kind)).size, names.length, 'each has its turn');
  }
  const offs = runs.flat().map((f) => f.off);
  landed.push(`${what}'s figures begin ${median(offs).toFixed(0)} ms from the beat (middle), ${Math.max(...offs).toFixed(0)} at most`);
  assert.deepEqual(figuresOf(make, 3), runs[2], 'the same song and visit, the same figures');
  for (const turn of [8, 6]) for (const f of figuresOf(make, 1, { turn })) assert.ok(Math.abs(f.beats / turn - Math.round(f.beats / turn)) < 0.03, `with a turn of ${turn} it changes at ${f.beats.toFixed(2)}`);
  assert.ok(figuresOf(make, 1, { level: 0.5 }).every((f) => Math.abs(f.beats / 8 - Math.round(f.beats / 8)) < 0.03), 'half as often in Calm');
}

ok('lute_a_drop_strikes_every_row_at_once_and_the_day_comes_back', () => {
  const lute = createLute({ seed: 3 });
  let hit = null;
  let front = 0;
  play(SHORT, {
    place: lute,
    each({ Q, view }) {
      if (lute.mode !== 'drop') return;
      if (Q.drop.age < 0.25) front = Math.max(front, lute.day[2]);
      if (hit || Q.drop.age < 0.02) return;
      hit = { ages: [], turns: [] };
      for (let r = 0; r < 6; r++) for (let c = 0; c < STRINGS; c++) { hit.ages.push(cell(lute, c, ahead(view) - r)[0] - Q.drop.age); hit.turns.push(cell(lute, HAMMER + c, ahead(view) - r)[0]); }
      hit.day = [...lute.day];
      hit.at = Q.drop.at;
    },
  });
  assert.ok(hit.ages.every((a) => Math.abs(a) < 0.01), `every hammer in every row on the one (${Math.min(...hit.ages).toFixed(3)} to ${Math.max(...hit.ages).toFixed(3)})`);
  assert.ok(Math.min(...hit.turns) > 0.2, 'they are at the strings');
  assert.ok(hit.day[0] < 0.2 && hit.day[1] > 1.2 && hit.day[2] < 40 && front > 40, 'light behind the front, dark ahead of it');
});

ok('lute_figures_change_on_the_turn_and_never_come_twice_running', () => figuresTurn('the lute', createLute, FIGURES));

ok('lute_a_figure_is_which_ones_are_struck', () => {
  // in the last half of a beat of each figure: how the light lies left and right, and in even and odd rows
  const seen = Object.fromEntries(FIGURES.map((f) => [f, []]));
  const lute = createLute({ seed: 4 });
  play(SHORT, {
    place: lute,
    each({ Q, view }) {
      const beat = Q.pos - Q.drop.pos;
      if (!lute.figure || mod(beat, SCORE.turn) < 1 || mod(beat, 1) < 0.12 || mod(beat, 1) > 0.2) return;
      const lit = (cols, row) => { let sum = 0; for (const c of cols) { const [age, w] = cell(lute, c, row); sum += age < 0.11 ? w : 0; } return sum / cols.length; };
      const near = ahead(view);
      const even = mod(near, 2) === 0 ? near : near - 1;
      seen[lute.figure].push({ b: Math.floor(mod(beat, 4)), le: lit(LEFT, even), re: lit(RIGHT, even), lo: lit(LEFT, even - 1), ro: lit(RIGHT, even - 1), far: lit(LEFT, near - 3) });
    },
  });
  const all = (figure, test) => { assert.ok(seen[figure].length > 5, figure); for (const x of seen[figure]) assert.ok(test(x), `${figure}: ${JSON.stringify(x)}`); };
  all('answer', (x) => (x.b % 2 ? x.re > 0.9 && x.le < 0.1 : x.le > 0.9 && x.re < 0.1));
  all('cross', (x) => (x.b % 2 ? x.lo > 0.9 && x.re > 0.9 && x.le + x.ro < 0.1 : x.le > 0.9 && x.ro > 0.9 && x.lo + x.re < 0.1));
  all('steps', (x) => x.le > 0.9 && x.lo < 0.1);
  all('run', (x) => x.far < 0.1);
  all('sweep', (x) => x.le + x.re < 0.8);
});

ok('lute_a_break_rests_and_one_string_swings_slowly', () => {
  const picks = new Set();
  for (const seed of [1, 2, 3, 4, 5]) {
    const lute = createLute({ seed });
    const path = [];
    play(SHORT, {
      place: lute,
      each({ bar, dt }) {
        if (bar < 16 || bar > 19.5) return;
        const moved = Array.from({ length: HAMMER }, (_, c) => c).filter((c) => own(lute, c)[0] > 0.5);
        assert.ok(moved.length === 1 && moved[0] > 0 && moved[0] < STRINGS - 1, `one string swings (${moved})`);
        const [, , x, y] = own(lute, moved[0]);
        if (path.length) assert.ok(Math.hypot(x - path.at(-1)[0], y - path.at(-1)[1]) / dt < 7, 'slowly');
        path.push([x, y]);
        picks.add(moved[0]);
        for (let c = 0; c < STRINGS; c++) assert.ok(cell(lute, HAMMER + c, 0)[0] <= LUTE.rest, 'the hammers hang');
      },
    });
    const wide = Math.max(...path.map((p) => p[0])) - Math.min(...path.map((p) => p[0]));
    assert.ok(wide > 3.5, `it swings ${wide.toFixed(1)} units`);
    // over the flight: the room it roams ends under it
    assert.ok(11.9 + Math.min(...path.map((p) => p[1])) > 9.5);
  }
  assert.ok(picks.size > 1, 'another one at each visit');
});

/** Held time holds a place and time that runs back takes it back: `read(place)` its numbers, `most` how far they may be off. */
function heldAndBack(make, read, most) {
  const place = make();
  const past = [];
  let checked = 0;
  play(SHORT, {
    place,
    each({ t, Q, frame, view }) {
      past.push({ t, z: view.z, now: read(place, Q, view), part: Q.part });
      if (past.length > 200) past.shift();
      if (Math.round(t * 60) % 330 !== 0) return;
      const here = read(place, Q, view);
      const still = { ...frame, dt: 0, events: [] };
      const off = (a, b) => a.reduce((sum, x, i) => Math.max(sum, Math.abs(x - b[i])), 0);
      for (let k = 0; k < 3; k++) { Q.step(still); place.step(Q, view); }
      assert.ok(off(here, read(place, Q, view)) < 5e-3, `held time holds it (${off(here, read(place, Q, view))}, ${Q.part})`);
      for (const back of [0.3, 1]) {
        const then = past.findLast((p) => p.t <= t - back + 1e-9);
        Q.step({ ...still, u: { ...frame.u, time: then.t } });
        const spot = { ...view, z: then.z, ref: then.z };
        place.step(Q, spot);
        const d = off(then.now, read(place, Q, spot));
        assert.ok(d < most, `${back} s back it is as it was (${d.toFixed(3)} of number ${then.now.findIndex((x, i) => Math.abs(x - read(place, Q, spot)[i]) === d)}, ${then.part})`);
        checked++;
      }
      Q.step({ ...still, dt: frame.dt });
      place.step(Q, view);
    },
  });
  assert.ok(checked > 10);
}

ok('lute_held_time_holds_it_and_run_back_time_takes_it_back', () => {
  heldAndBack(() => createLute({ seed: 6 }), (lute, Q, view) => [lute.on, lute.day[1], lute.tilt[0], lute.tilt[1], lute.flip, ...Array.from({ length: HAMMER }, (_, c) => [own(lute, c)[0], own(lute, c)[2]]).flat(), ...Array.from({ length: STRINGS }, (_, c) => (lute.mode === 'break' ? 0 : cell(lute, HAMMER + c, ahead(view))[0]))], 0.12); // (in a break: a hit that was expected and did not come is known by then)
});

/** A place that is not to answer: `on` of it stays 0 without a beat, goes to 0 when muted, paused or Still; and is there with a beat. */
function onlyToABeat(make) {
  const most = (song, options = {}) => { const place = make(); let on = 0; play(song, { place, ...options, each({ bar }) { if (bar > (options.after ?? 0)) on = Math.max(on, place.on); } }); return on; };
  assert.ok(most(SHORT) > 0.95, 'a beat plays it');
  assert.ok(most(AMBIENT, { after: 3 }) < 0.05, 'music without a beat does not');
  assert.ok(most(SHORT, { level: 0 }) < 0.01, 'nor does anything at Still');
  for (const cue of ['mute', 'pause']) assert.ok(most(SHORT, { after: 8, turn(frame, bar) { if (bar > 6) frame.cues = { [cue]: true }; } }) < 0.02, `nor while there is a ${cue}`);
}
ok('lute_only_a_beat_plays_it', () => onlyToABeat(() => createLute({ seed: 1 })));

ok('lute_calm_is_softer', () => {
  const strong = (level) => { const lute = createLute({ seed: 2 }); let most = 0; let lean = 0; play(SHORT, { place: lute, level, each({ Q, view }) { if (!lute.figure) return; for (let c = 0; c < STRINGS; c++) most = Math.max(most, cell(lute, c, ahead(view))[1]); lean = Math.max(lean, Math.abs(lute.tilt[0] - LUTE.tilt[0])); } }); return [most, lean]; };
  const [full, calm] = [strong(1), strong(0.5)];
  assert.ok(calm[0] < full[0] * 0.6 && calm[1] < full[1] * 0.6, `${calm} against ${full}`);
});

ok('acts_make_nothing_in_a_step', () => nothingMade('proto/acts.js', ['ease', 'push', 'put', 'follow', 'modeOf', 'move', 'plan', 'tell', 'step']));
ok('lute_makes_nothing_in_a_step', () => nothingMade('proto/lute-play.js', ['strike', 'buildBeat', 'change', 'remember', 'lean', 'tell', 'rows', 'upTo', 'hammer']));

ok('lute_in_a_page', () => drawn('instrument'));

ok('lute_figures_never_come_twice_running_over_two_drops', () => {
  const list = figuresOf(createLute, 2, { song: songNamed('house') });
  assert.ok(list.length > 16);
  for (const [i, f] of list.entries()) if (i) assert.notEqual(f.kind, list[i - 1].kind);
  assert.equal(THREADS + STRINGS, HAMMER);
});

// ---- the cave of light ----
ok('cave_the_river_runs_on_the_kick_and_the_banks_answer_the_snare_in_turn', () => {
  const cave = createCave({ seed: 2 });
  const ran = [];
  const banks = [];
  let was = [99, 99];
  let head = 99;
  play(SHORT, {
    place: cave,
    each({ t, bar, beatS }) {
      if (bar < 4 || bar > 11) return;
      const off = (t / beatS - Math.round(t / beatS)) * beatS * 1000;
      const first = Math.min(...[0, 1, 2].filter((i) => cave.low[i * 4 + 2] > 0).map((i) => cave.low[i * 4]), 99);
      if (first < 12 && head > 12) ran.push(off);
      head = first;
      for (const side of [0, 1]) { if (cave.gem[side * 2] < Math.min(was[side], 0.1)) banks.push({ side, beat: mod(Math.round(t / beatS), 4), off }); was[side] = cave.gem[side * 2]; }
    },
  });
  const all = [...ran, ...banks.map((x) => x.off)].map(Math.abs);
  landed.push(`the cave's lights are lit ${median(all).toFixed(0)} ms from the beat (middle), ${Math.max(...all).toFixed(0)} at most`);
  assert.ok(ran.length > 24 && Math.max(...all) < 60, landed.at(-1));
  assert.ok(banks.length > 10);
  for (const [i, x] of banks.entries()) { assert.equal(x.beat % 2, 1, 'the crystals are the snare\'s'); if (i) assert.notEqual(x.side, banks[i - 1].side, 'one bank and then the other'); }
});

ok('cave_a_build_takes_the_light_away_a_step_a_beat_and_a_drop_brings_it_back', () => {
  const cave = createCave({ seed: 2 });
  let was = Infinity;
  let least = Infinity;
  let worms = 0;
  let calm = 0;
  let steps = 0;
  const back = [];
  let breath = null;
  play(SHORT, {
    place: cave,
    each({ Q, bar }) {
      if (cave.mode === 'build' && Q.breath < 0.01) {
        const phase = mod(Q.pos, 1);
        assert.ok(cave.out <= was + 1e-6, 'it only goes');
        if (was - cave.out > 0.01) { steps++; assert.ok(phase > 1 - CAVE.steps - 0.05 || phase < 0.05 || was > 1e6, `the light goes in the last part of a beat (${phase.toFixed(2)})`); } else calm++;
        was = cave.out;
        least = cave.out;
        worms = cave.level[3];
      }
      if (bar > 28.6 && bar < 28.95) breath = [cave.level[0], cave.level[1], cave.level[2]];
      if (cave.mode === 'drop' && Q.drop.age < 1.2) back.push([Q.drop.age, cave.out, cave.lit(6), cave.lit(60), cave.low[2] + cave.low[6] + cave.low[10], cave.gem[1], cave.gem[3], Math.max(...cave.shaft)]);
    },
  });
  assert.ok(steps > 40 && calm > 100, `${steps} frames of going, ${calm} of standing`);
  assert.ok(least < 60, `there is light for ${least.toFixed(0)} units at its end`);
  assert.ok(worms > 1.8, 'the worms are brighter for it');
  assert.ok(Math.max(...breath) < 0.1, 'in the held breath there is no other light');
  const [age, out, near, far, river, left, right, shaft] = back[0];
  assert.ok(age < 0.05 && near > 0.9 && far < 0.05 && river > 1 && left > 1 && right > 1 && shaft > 0.4, `on the one all is lit under the flight, and dark ahead: ${back[0].map((x) => x.toFixed(2))}`);
  assert.ok(out < 40 && back.at(-1)[1] > 200, 'and it runs out from there');
});

ok('cave_figures_change_on_the_turn_and_never_come_twice_running', () => figuresTurn('the cave', createCave, LIGHTS));

ok('cave_a_figure_is_where_the_light_comes_from', () => {
  const cave = createCave({ seed: 4 });
  const seen = Object.fromEntries(LIGHTS.map((f) => [f, []]));
  play(SHORT, {
    place: cave,
    each({ Q }) {
      const beat = Q.pos - Q.drop.pos;
      if (!cave.figure || mod(beat, SCORE.turn) < 1 || mod(beat, 1) < 0.1 || mod(beat, 1) > 0.25) return;
      const b = Math.floor(mod(beat, 4));
      // (what each gives beside what it gives by itself; the strokes of the beat before are down by now)
      const fresh = (age, amp) => (age < 0.15 ? amp : 0);
      seen[cave.figure].push({
        b, flood: Math.max(...[0, 1, 2].map((i) => (cave.low[i * 4 + 1] > 0 ? (cave.low[i * 4] < 25 ? cave.low[i * 4 + 2] : 0) : (cave.low[i * 4] > -25 && cave.low[i * 4] < 25 ? cave.low[i * 4 + 2] : 0)))),
        gems: Math.max(fresh(cave.gem[0], cave.gem[1]), fresh(cave.gem[2], cave.gem[3])), side: cave.gem[0] < cave.gem[2] ? 0 : 1, shafts: Math.max(...cave.shaft), which: cave.shaft.indexOf(Math.max(...cave.shaft)),
        rings: Math.max(...[0, 1].map((i) => (Math.abs(cave.rock[i * 4]) < 25 ? cave.rock[i * 4 + 2] : 0))), roof: fresh(cave.worm[0], cave.worm[1]),
      });
    },
  });
  for (const f of LIGHTS) {
    assert.ok(seen[f].length > 5, f);
    for (const x of seen[f]) for (const g of LIGHTS) assert.ok(g === f ? x[g] > 0.4 : x[g] < 0.5 * x[f], `${f}, not ${g}: ${JSON.stringify(x)}`);
  }
  for (const [i, x] of seen.gems.entries()) if (i && seen.gems[i - 1].b === x.b - 1) assert.notEqual(x.side, seen.gems[i - 1].side, 'the banks take turns');
  assert.ok(new Set(seen.shafts.filter((x) => x.b < 3).map((x) => x.which)).size === 2, 'each beat has its own shaft');
});

ok('cave_a_break_is_the_worms_and_one_shaft', () => {
  const cave = createCave({ seed: 1 });
  const swing = [];
  let grooves = 0;
  play(SHORT, {
    place: cave,
    each({ bar }) {
      if (bar > 8 && bar < 11) grooves = cave.level[3];
      if (bar < 16 || bar > 19.5) return;
      assert.ok(cave.level[0] < 0.12 && cave.level[1] < 0.1, 'the river and the crystals are down');
      assert.ok(cave.one > 0.95 && cave.level[2] > 1, 'one shaft is open');
      assert.ok(cave.level[3] > grooves * 1.5, 'the worms are bright');
      swing.push(Math.hypot(cave.swing[0], cave.swing[1]));
    },
  });
  assert.ok(Math.min(...swing) > 0.35 && Math.max(...swing) < 0.7, `their threads swing (${Math.min(...swing).toFixed(2)} to ${Math.max(...swing).toFixed(2)})`);
});

ok('cave_a_wave_always_has_a_length', () => {
  // (a tail of nothing is no number in the shader, and the whole rock goes out)
  const cave = createCave({ seed: 1 });
  play(SHORT, { place: cave, each() { for (let i = 3; i < 12; i += 4) assert.ok(cave.low[i] > 0 && (i > 8 || cave.rock[i] > 0)); } });
});

ok('cave_held_time_holds_it_and_run_back_time_takes_it_back', () => heldAndBack(() => createCave({ seed: 6 }), (cave) => [cave.on, cave.out / 40, cave.edge, cave.flip, ...cave.level, ...cave.swing, cave.one, ...cave.shaft, Math.min(cave.gem[0], 3), Math.min(cave.worm[0], 3)], 0.12));
ok('cave_only_a_beat_plays_it', () => onlyToABeat(() => createCave({ seed: 1 })));
ok('cave_makes_nothing_in_a_step', () => nothingMade('proto/cave-play.js', ['strike', 'change', 'reach', 'remember', 'wave', 'tell']));
ok('cave_in_a_page', () => drawn('cave'));

// ---- the stair falls ----
/** The stairs as a place to play to: the step the camera is at from its flight. */
const onStairs = (options) => { const stairs = createStairs(options); return Object.defineProperties({ stairs, step: (Q, view) => { stairs.at = view.z / LONG; stairs.step(Q, view.z / LONG); } }, Object.fromEntries(['on', 'mode', 'figure', 'strokes', 'late', 'hang', 'foam', 'day'].map((k) => [k, { get: () => stairs[k], enumerable: true }]))); };
/** The fall and the pool of the step `up` steps up from the camera's, on `side`. */
const fallOf = ({ stairs }, up, side = 0) => { const a = (mod(Math.floor(stairs.at) - up, STEPS) * 2 + side) * 4; return stairs.table.subarray(a, a + 4); };
const poolOf = ({ stairs }, up, side = 0) => { const a = ((mod(Math.floor(stairs.at) - up, STEPS) + STEPS) * 2 + side) * 4; return stairs.table.subarray(a, a + 4); };

ok('stairs_a_thicker_sheet_lands_ahead_on_the_kick', () => {
  const place = onStairs({ seed: 2 });
  const lands = [];
  const order = [];
  const rang = [];
  let was = 0;
  let step = 0;
  let apart = true;
  play(SHORT, {
    place,
    each({ t, bar, beatS }) {
      if (bar < 4 || bar > 11) return;
      const [, reach, head, much] = fallOf(place, 0);
      assert.ok(reach >= 1, 'every fall reaches its pool');
      const at = Math.floor(place.stairs.at);
      const beat = t / beatS;
      if (at === step && was < 1 && head >= 1 && much > 0.3) lands.push((beat - Math.round(beat)) * beatS * 1000);
      was = head < 5 ? head : 0;
      step = at;
      const up = fallOf(place, 3);
      if (up[2] < 1.5 && head < 1.5 && up[3] > 0.3 && much > 0.3) order.push(up[2] - head);
      // the snare's light, in the pools of one side
      const more = poolOf(place, 1, 0)[0] - poolOf(place, 1, 1)[0];
      if (Math.abs(more) > 0.4 && !apart) rang.push({ side: more > 0 ? 0 : 1, beat: mod(Math.round(beat), 4) });
      apart = Math.abs(more) > 0.4;
    },
  });
  const ms = lands.map(Math.abs);
  landed.push(`the water of the stairs lands ${median(ms).toFixed(0)} ms from the beat (middle), ${Math.max(...ms).toFixed(0)} at most`);
  assert.ok(lands.length > 20 && Math.max(...ms) < 60, `${lands.length}: ${landed.at(-1)}`);
  assert.ok(median(order) > 0.05, 'the falls further up are before it: it comes toward you');
  assert.ok(rang.length > 10);
  for (const [i, x] of rang.entries()) { assert.equal(x.beat % 2, 1, 'one side alone is the snare\'s'); if (i) assert.notEqual(x.side, rang[i - 1].side, 'one side and then the other'); }
});

ok('stairs_a_build_draws_the_water_up_a_step_a_beat', () => {
  const place = onStairs({ seed: 2 });
  let most = 0;
  let clock = null;
  let light = 0;
  let breath = null;
  const drops = [];
  play(SHORT, {
    place,
    each({ Q, bar, view }) {
      const dry = Array.from({ length: 9 }, (_, up) => fallOf(place, up)[1] < 0.05).filter(Boolean).length;
      const time = Q.now + place.late;
      if (place.mode === 'build' && Q.breath < 0.01) {
        // (the flight climbs: what is dry behind it no longer counts)
        assert.ok(dry >= most - 1, `${dry} falls are dry after ${most}`);
        most = Math.max(most, dry);
        if (clock !== null && Q.build > 0.1) assert.ok(time < clock, 'the falls\' clock runs back');
        light = poolOf(place, 1)[0];
      }
      if (bar > 28.6 && bar < 28.95) breath = { still: Math.abs(time - clock), dry, day: place.day };
      clock = time;
      if (place.mode === 'drop' && Q.drop.age < 0.8) drops.push({ age: Q.drop.age, reach: [0, 2, 4].map((up) => fallOf(place, up)[1]), z: view.z });
    },
  });
  assert.ok(most >= 5, `${most} falls are dry at its end`);
  assert.ok(light > 1, `the pools are full of light (${light.toFixed(2)})`);
  assert.ok(breath.still < 1e-3 && breath.day < 0.6, `nothing moves in the held breath (${breath.still})`);
  assert.ok(drops[0].age < 0.05 && drops[0].reach[0] < 0.2, 'the drop begins with the edges');
  const down = drops.find((d) => d.age > 0.6);
  assert.ok(down.reach.every((r) => r > 0.99), 'and soon every wall is full');
  const mid = drops.find((d) => d.age > 0.2);
  assert.ok(mid.reach[0] > mid.reach[1] && mid.reach[1] > mid.reach[2], 'one after another');
});

ok('stairs_figures_change_on_the_turn_and_never_come_twice_running', () => figuresTurn('the stairs', onStairs, WATERS));

ok('stairs_a_figure_is_which_falls_run', () => {
  const place = onStairs({ seed: 4 });
  const seen = Object.fromEntries(WATERS.map((f) => [f, []]));
  let clock = 0;
  play(SHORT, {
    place,
    each({ Q, dt }) {
      const beat = Q.pos - Q.drop.pos;
      const time = Q.now + place.late;
      const rate = (time - clock) / dt;
      clock = time;
      if (!place.figure || mod(beat, SCORE.turn) < 1) return;
      const i = Math.floor(place.stairs.at);
      const reach = [0, 1].map((side) => [0, 1].map((parity) => fallOf(place, mod(i, 2) === parity ? 2 : 1, side)[1]));
      seen[place.figure].push({ b: Math.floor(mod(beat, 4)), x: mod(beat, 1), reach, rate, heads: [1, 5].map((up) => fallOf(place, up)[2]), rings: [1, 5].map((up) => poolOf(place, up)[1]) });
    },
  });
  for (const f of WATERS) assert.ok(seen[f].length > 20, f);
  // on its beat one half of the falls is whole and the other gone, and the other way round on the next
  const onBeat = (f) => seen[f].filter((o) => o.x < 0.12);
  for (const [f, of] of [['turns', (o) => o.reach[0]], ['sides', (o) => [o.reach[0][0], o.reach[1][0]]]]) {
    const whole = onBeat(f).map((o) => ({ b: o.b, which: of(o)[0] > of(o)[1] ? 0 : 1, both: of(o) }));
    for (const o of whole) assert.ok(Math.max(...o.both) > 1 && Math.min(...o.both) < 0.7, `${f}: ${o.both}`);
    assert.ok(whole.filter((o) => o.b % 2).every((o) => o.which === whole.find((x) => x.b % 2).which) && new Set(whole.map((o) => o.which)).size === 2, `${f} change on every beat`);
  }
  for (const o of seen.halt) if (o.x > 0.55 && o.x < 0.95) assert.ok(Math.abs(o.rate) < 0.01, `the water halts on the half (${o.rate})`); else if (o.x > 0.05 && o.x < 0.45) assert.ok(o.rate > 2);
  assert.ok(median(seen.down.filter((o) => o.heads[0] < 2 && o.heads[1] < 9).map((o) => o.heads[1] - o.heads[0])) > 0.3, 'a wave comes down');
  assert.ok(median(seen.climb.filter((o) => o.x > 0.6).map((o) => o.rings[0] - o.rings[1])) > 3, 'light climbs');
});

ok('stairs_a_break_stops_the_water_in_the_air_and_a_beat_lets_it_fall', () => {
  const place = onStairs({ seed: 1 });
  let clock = null;
  let after = null;
  play(SHORT, {
    place,
    each({ Q, bar, dt }) {
      const time = Q.now + place.late;
      if (bar > 16 && bar < 19.5) assert.ok(Math.abs(time - clock) < 1e-6 && place.hang > 0.95, 'it stands');
      if (bar > 20 && bar < 22 && place.mode === 'groove') { after ??= { bar, hang: 1 }; after.rate = (time - clock) / dt; after.hang = Math.min(after.hang, place.hang); }
      clock = time;
    },
  });
  assert.ok(after.bar < 21 && after.rate > 0.9 && after.hang < 0.05, `the beat of bar ${after.bar.toFixed(2)} lets it fall`);
});

ok('stairs_held_time_holds_them_and_run_back_time_takes_them_back', () => heldAndBack(() => onStairs({ seed: 6 }), (place) => [place.on, place.late, place.hang, place.foam, place.day, ...[0, 1, 2, 3].flatMap((up) => [fallOf(place, up)[0], fallOf(place, up)[1], poolOf(place, up)[0] / 2])], 0.12)); // (the light of a hit that was expected is another when it was heard)
ok('stairs_only_a_beat_plays_them', () => {
  onlyToABeat(() => onStairs({ seed: 1 }));
  // and without one they are as the bands and the kick have them
  const stairs = createStairs({ seed: 1 });
  stairs.step(createScore(), -3.2, 0.6, { age: 0.2, amp: 0.8 });
  const [flow, reach, , much] = stairs.table.subarray(0, 4);
  assert.ok(flow === 0 && reach >= 1.2 && much === 0 && stairs.late === 0 && stairs.day === 1 && stairs.foam === 1);
  const pool = stairs.table.subarray(STEPS * 2 * 4, STEPS * 2 * 4 + 4);
  assert.ok(Math.abs(pool[0] - 0.42) < 1e-6 && Math.abs(pool[1] - 3.4) < 1e-6 && Math.abs(pool[2] - 0.8 * Math.exp(-0.22)) < 1e-6);
});
ok('stairs_make_nothing_in_a_step', () => nothingMade('proto/stairs-play.js', ['strike', 'change', 'remember', 'inTurn', 'step']));
ok('stairs_in_a_page', () => drawn('stairs'));

for (const line of landed) console.log(line);
console.log(`voidgarden-acts1.mjs: ${n} ok`);
