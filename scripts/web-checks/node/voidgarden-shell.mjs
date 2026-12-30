/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the sphere's dance (themes/voidgarden/layers/centre/shell-dance.js, shell.js): the shader's own text for the plates,
// worked out as numbers: shut it is the globe it always was, whole turns bring it back, a plate is one stiff piece, every pose is its own
// picture, turned inside out the plates face the middle; and the dance: with no beat it is a whole globe, whatever the pose and the
// figure it shuts again within the bar, the drop throws the shell off and catches it, a build loosens it, the last breath clenches it;
// the music brings the pose and the figure and no two songs after each other open alike; Calm keeps a third and no flash; any frame
// rate; the debug words. Run: node voidgarden-shell.mjs
import assert from 'node:assert/strict';
import { foursOf } from './fixtures/fours.mjs';
import { read, words } from './fixtures/tsl-numbers.mjs';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const load = (path) => import(`${WEB}${path}`);
const T = await load('vendor/three.webgpu.js');
const dance = await load('layers/centre/shell-dance.js');
const shell = await load('layers/centre/shell.js');
const music = await load('layers/centre/music.js');
const { debugOf } = await load('debug.js');

const { ok } = cases(process.argv[2]);

// ----------------------------------------------------------------------------------------------- the plates
const { vec3, float } = words;
const each = (f) => (...a) => float(f(...a.map((x) => (typeof x === 'number' ? x : read(x)[0]))));
const S = {
  ...words,
  acos: each(Math.acos), atan: each(Math.atan2),
  clamp: (x, a, b) => float(x).max(a).min(b),
  smoothstep: (a, b, x) => { const t = float(x).sub(a).div(float(b).sub(a)).clamp(0, 1); return t.mul(t).mul(float(3).sub(t.mul(2))); },
  cross: (a, b) => { const [p, q] = [read(a), read(b)]; return vec3(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]); },
};
const same = { mul: (v) => v };
const uniforms = (over = {}) => {
  const U = { aim: same, back: same, w: shell.POSES.map(() => float(0)) };
  for (const name of ['open', 'fling', 'flip', 'inside', 'spin', 'gap', 'shake']) U[name] = float(over[name] ?? 0);
  if (over.pose) U.w[shell.POSES.indexOf(over.pose)] = float(1);
  return U;
};
const data = shell.shellData(T, 4);
/** Every `every`th plate's outside: `{ c, h, at }`, its middle, its number and its three corners. */
const plates = [];
for (let v = 0; v < data.position.length / 3; v++) {
  if (data.aB[v * 4 + 2] !== 2) continue;
  if (data.aB[v * 4] === 1) plates.push({ c: [...data.aC.slice(v * 4, v * 4 + 3)], h: data.aC[v * 4 + 3], at: [] });
  plates.at(-1).at.push([...data.position.slice(v * 3, v * 3 + 3)]);
}
const some = plates.filter((_, i) => i % 7 === 0);
/** Where the corners of `list` are under the numbers `over`. */
const moved = (over, list = some) => {
  const move = shell.plateMove(S, uniforms(over), float(over.time ?? 0));
  return list.map((p) => p.at.map((x) => read(move(vec3(...x), vec3(...p.c), float(p.h))).slice(0, 3)));
};
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const far = (a, b) => { let s = 0; let m = 0; a.forEach((p, i) => p.forEach((x, j) => { s += gap(x, b[i][j]); m++; })); return s / m; };
const home = some.map((p) => p.at);

ok('the_shell_is_500_plates_with_rims_the_insides_first_and_the_outsides_last', () => {
  assert.equal(data.plates, 500);
  assert.equal(data.position.length, 500 * 24 * 3);
  const faces = [];
  for (let v = 0; v < data.aB.length / 4; v++) if (faces.at(-1) !== data.aB[v * 4 + 2]) faces.push(data.aB[v * 4 + 2]);
  assert.deepEqual(faces, [0, 1, 2]);
  assert.ok(plates.every((p) => p.at.length === 3 && Math.abs(Math.hypot(...p.c) - 1) < 1e-5 && p.h >= 0 && p.h < 1));
  assert.equal(shell.shellData(T, 11, false).position.length, 2880 * 6 * 3);
});

ok('shut_it_is_the_globe_it_always_was_and_whole_turns_bring_it_back', () => {
  for (const pose of [null, ...shell.POSES]) {
    assert.ok(far(moved({ pose }), home) < 1e-6, `${pose}: shut`);
    assert.ok(far(moved({ pose, spin: 2 * Math.PI }), home) < 1e-6, `${pose}: a whole turn round`);
    assert.ok(far(moved({ pose, flip: 2, inside: 2 }), home) < 1e-6, `${pose}: two turns over`);
  }
});

ok('a_plate_is_one_stiff_piece_in_every_pose_and_only_a_hoop_grows', () => {
  for (const over of [{ pose: 'bloom', open: 1 }, { pose: 'bloom', open: 0.4 }, { pose: 'peel', open: 0.6 }, { pose: 'peel', open: 1 }, { pose: 'slices', open: 1, spin: 1 }, { pose: 'moons', open: 0.8, spin: 2 }, { flip: 0.4 }, { inside: 0.55 }, { fling: 0.9 }, { gap: 0.1, shake: 1, time: 3 }]) {
    moved(over).forEach((p, i) => {
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) assert.ok(Math.abs(gap(p[a], p[b]) - gap(home[i][a], home[i][b])) < 1e-6, `${JSON.stringify(over)}: a plate is bent`);
    });
  }
  moved({ pose: 'rings', open: 1, spin: 1 }).forEach((p, i) => {
    const k = [[0, 1], [1, 2], [2, 0]].map(([a, b]) => gap(p[a], p[b]) / gap(home[i][a], home[i][b]));
    assert.ok(k.every((x) => Math.abs(x - k[0]) < 1e-6 && x >= 1 && x < 2.1), `a hoop's plates keep their shape: ${k}`);
  });
});

ok('every_pose_opens_to_its_own_picture_and_grows_into_it', () => {
  const all = shell.POSES.map((pose) => [pose, moved({ pose, open: 1, spin: 1 })]);
  for (const [pose, p] of all) {
    assert.ok(p.flat(2).every(Number.isFinite), pose);
    assert.ok(far(p, home) > 0.3, `${pose} is open: ${far(p, home)}`);
    assert.ok(p.flat().every((x) => Math.hypot(...x) < 3.6), `${pose} stays by the light`);
    for (const [other, q] of all) if (other !== pose) assert.ok(far(p, q) > 0.35, `${pose} and ${other}`);
    let last = 0;
    for (const open of [0.1, 0.3, 0.6, 1]) { const now = far(moved({ pose, open }), home); assert.ok(now > last, `${pose} at ${open}: ${now} after ${last}`); last = now; }
  }
});

ok('the_dance_says_how_far_its_plates_reach', () => {
  const farthest = (over) => Math.max(...moved(over).flat().map((x) => Math.hypot(...x)));
  for (const pose of shell.POSES) {
    for (const open of [0, 0.3, 0.6, 1, 1.2]) {
      for (const fling of [0, 0.4, 1]) {
        const real = Math.max(...[0, 1, 2].map((spin) => farthest({ pose, open, fling, spin })));
        const said = dance.reachOf({ pose, open, fling, size: 1 });
        assert.ok(said > real - 0.12 && said < real + 0.7, `${pose}, open ${open}, thrown ${fling}: ${said} for ${real}`);
      }
    }
  }
  assert.equal(dance.reachOf({ pose: 'peel', open: 0, fling: 0, size: 1.2 }), 1.2, 'and it is as large as it is drawn');
});

ok('turned_over_or_through_the_middle_every_plate_shows_its_inside_and_the_globe_is_closed', () => {
  const out = (p) => {
    const [a, b, c] = p; const u = [0, 1, 2].map((k) => b[k] - a[k]); const v = [0, 1, 2].map((k) => c[k] - a[k]);
    const m = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return m[0] * a[0] + m[1] * a[1] + m[2] * a[2];
  };
  assert.ok(home.every((p) => out(p) > 0));
  for (const over of [{ flip: 1 }, { inside: 1 }]) {
    const p = moved(over);
    assert.ok(p.every((x) => out(x) < 0), `${JSON.stringify(over)}: the insides are outside`);
    assert.ok(p.flat().every((x) => Math.abs(Math.hypot(...x) - 1) < 0.08), `${JSON.stringify(over)}: a globe again`);
  }
  // on the way the turn runs over it as a wave: some plates have made it, some have not begun
  const half = moved({ flip: 0.5 });
  assert.ok(half.some((x) => out(x) < -0.01) && half.some((x) => out(x) > 0.01));
});

// ------------------------------------------------------------------------------------------------ the dance
const scoreOf = (more) => foursOf({ kickEvery: 2, ...more });
function play({
  seed = 1, seconds = 8, fps = 60, amp = 1, lights = true, ask = null, score = scoreOf(), drop = null, see = () => {},
}) {
  const d = dance.createShellDance(seed);
  d.ask = ask;
  let bar = 0;
  for (let i = 0; i <= Math.round(seconds * fps); i++) {
    const t = i / fps;
    score.to(t * score.bps);
    if (drop !== null && t >= drop && score.drop.no === 0) { score.drop.no = 1; score.part = 'drop'; dance.shellDrop(d, score); }
    if (Math.floor(score.pos / 4) !== bar) { bar = Math.floor(score.pos / 4); dance.shellBar(d, score); }
    dance.shellStep(d, i === 0 ? 0 : 1 / fps, score, amp, lights);
    see(d, t, bar);
  }
  return d;
}
const POSES = Object.keys(dance.MUSIC);
const FIGURES = Object.keys(dance.FIGURES);
const NUMBERS = ['open', 'fling', 'flip', 'inside', 'spin', 'gap', 'shake', 'size', 'core'];

ok('with_no_beat_or_no_score_it_is_a_whole_globe', () => {
  for (const score of [null, scoreOf({ beat: 0, part: 'quiet' })]) {
    const d = dance.createShellDance(3);
    for (let i = 0; i < 300; i++) {
      score?.to(i / 30);
      dance.shellStep(d, 1 / 60, score, 1, true);
      assert.ok(d.open < 1e-6 && d.fling < 1e-6 && d.gap < 1e-6 && d.flip === 0 && d.inside === 0 && Math.abs(d.size - 1) < 1e-6, `step ${i}`);
    }
  }
});

ok('whatever_the_pose_and_the_figure_it_opens_wide_and_is_a_globe_again_within_the_bar', () => {
  for (const form of POSES) {
    for (const move of FIGURES) {
      const bars = new Map();
      play({
        ask: { form, move }, seconds: 14, see: (d, t, bar) => {
          assert.ok(NUMBERS.every((k) => Number.isFinite(d[k])), `${form} ${move}`);
          assert.ok(d.open >= 0 && d.open < 1.5 && d.size > 0.7 && d.size < 1.6, `${form} ${move}: open ${d.open} size ${d.size}`);
          if (bar < 2) return;
          const b = bars.get(bar) ?? { least: 9, most: 0 };
          // how far it is from a globe: a turn on its way counts as much as an open shell
          const off = Math.max(d.open, d.fling, Math.abs(Math.sin(d.flip * Math.PI)), Math.abs(Math.sin(d.inside * Math.PI)));
          b.least = Math.min(b.least, off); b.most = Math.max(b.most, off);
          bars.set(bar, b);
        },
      });
      bars.delete(7);
      assert.ok(bars.size >= 4, `${bars.size} bars`);
      for (const [bar, { least, most }] of bars) {
        assert.ok(least < 0.2, `${form} ${move} bar ${bar}: it never shut, ${least.toFixed(2)}`);
        assert.ok(most > 0.45, `${form} ${move} bar ${bar}: it hardly opened, ${most.toFixed(2)}`);
      }
    }
  }
});

ok('the_drop_throws_the_shell_off_and_catches_it_again_and_dances_on', () => {
  for (const form of POSES) {
    let most = 0; let when = 0; let caught = null; let later = 0;
    play({
      ask: { form, move: 'clap' }, drop: 4, seconds: 9, see: (d, t) => {
        if (t < 4) return;
        if (d.fling > most) { most = d.fling; when = t; }
        if (caught === null && t > when + 0.05 && most > 0.5 && d.fling < 0.1) caught = t;
        if (t > 5.2) later = Math.max(later, d.open, Math.abs(Math.sin(d.flip * Math.PI)), Math.abs(Math.sin(d.inside * Math.PI)));
      },
    });
    assert.ok(most > 0.8 && when < 4.35, `${form}: off by ${most.toFixed(2)} at ${when}`);
    assert.ok(caught !== null && caught < 6, `${form}: caught within the bar, at ${caught}`);
    assert.ok(later > 0.8, `${form}: and it dances: ${later}`);
  }
});

ok('another_pose_begins_only_when_the_shell_is_shut_with_every_plate_right_side_out', () => {
  for (let seed = 0; seed < 10; seed++) {
    let last = null; let changes = 0;
    const poses = new Set();
    play({
      seed, seconds: 80, fps: 30, score: scoreOf({ mood: { minor: 0.5, loud: 0.6, dense: 0.5, tempo: 0.5, bright: 0.5, bass: 0.5, hum: 0.5, tune: 0.5 } }), see: (d) => {
        if (last && last.pose !== d.pose) { changes++; assert.ok(last.open < 0.12 && last.flip % 2 < 0.13 && last.inside % 2 < 0.13, `seed ${seed}: ${JSON.stringify(last)}`); }
        poses.add(d.pose);
        last = { pose: d.pose, open: d.open, flip: d.flip, inside: d.inside };
      },
    });
    assert.ok(changes >= 5 && poses.size >= 4, `seed ${seed}: ${changes} changes, ${[...poses]}`);
  }
});

ok('a_build_lets_the_light_out_between_the_plates_and_the_last_breath_clenches_it', () => {
  const score = scoreOf({ part: 'build' });
  const at = {};
  play({
    ask: { form: 'bloom', move: 'clap' }, score, seconds: 6, see: (d, t) => {
      score.build = Math.min(1, t / 4); score.breath = t > 5 ? Math.min(1, (t - 5) / 0.3) : 0;
      for (const [name, when] of [['start', 0.4], ['end', 4.9], ['breath', 5.9]]) if (Math.abs(t - when) < 0.009) at[name] = { gap: d.gap, core: d.core, size: d.size, shake: d.shake, dark: d.dark };
    },
  });
  assert.ok(at.end.gap > 0.07 && at.start.gap < 0.03 && at.end.shake > 0.8 && at.end.core > 1, JSON.stringify(at));
  assert.ok(at.breath.gap < 0.02 && at.breath.size < 0.75 && at.breath.dark > 0.9 && at.breath.core < 0.3, JSON.stringify(at));
});

ok('the_music_brings_the_pose_and_the_figure_and_no_two_songs_after_each_other_open_alike', () => {
  const plain = { minor: 0.5, loud: 0.5, dense: 0.5, tempo: 0.5, bright: 0.5, bass: 0.5, hum: 0.5, tune: 0.5 };
  for (const [kind, table] of [['pose', dance.MUSIC], ['figure', dance.FIGURES]]) {
    for (const name of Object.keys(table)) {
      const got = new Map();
      for (let seed = 0; seed < 60; seed++) {
        const one = music.choose(`t-${kind}`, table, { seed, turn: 1, heard: { mood: { ...plain, ...table[name].by }, part: table[name].parts?.[0] ?? 'groove' } });
        got.set(one, (got.get(one) ?? 0) + 1);
      }
      assert.ok(got.get(name) >= 20 && got.size <= 4, `${kind} ${name}: ${JSON.stringify([...got])}`);
    }
  }
  for (let run = 0; run < 12; run++) {
    // the worst case: the same music twice
    const score = scoreOf({ mood: { ...plain, loud: 0.3 + run * 0.05 } });
    let last = null;
    for (let song = 0; song < 6; song++) {
      score.songs = song;
      const d = dance.createShellDance(run);
      dance.shellStep(d, 1 / 60, score, 1, true);
      if (last) assert.ok(d.want !== last.want && d.figure !== last.figure, `run ${run} song ${song}: ${d.want} ${d.figure}`);
      last = { want: d.want, figure: d.figure };
      for (let b = 0; b < 16; b++) dance.shellBar(d, score);
    }
  }
});

ok('a_long_song_does_not_go_round_in_a_circle_of_a_few_poses', () => {
  const plain = { minor: 0.2, loud: 0.8, dense: 0.7, tempo: 0.6, bright: 0.4, bass: 0.7, hum: 0.2, tune: 0.1 };
  const seen = [0, 0];
  for (let seed = 0; seed < 8; seed++) {
    const score = scoreOf({ mood: plain });
    const d = dance.createShellDance(seed);
    dance.shellStep(d, 1 / 60, score, 1, true);
    const order = [];
    for (let turn = 0; turn < 24; turn++) { order.push(d.want); for (let b = 0; b < 4; b++) dance.shellBar(d, score); }
    seen[0] += new Set(order.slice(0, 4)).size / 8; seen[1] += new Set(order).size / 8;
    // the four before never come again in the same order more than twice
    let same = 0;
    for (let i = 4; i < order.length; i++) { same = order[i] === order[i - 4] ? same + 1 : 0; assert.ok(same < 8, `seed ${seed}: ${order.join(' ')}`); }
  }
  assert.ok(seen[0] === 4 && seen[1] >= 6, `poses in the first four turns and in all: ${seen}`);
});

ok('calm_keeps_a_third_and_no_flash_and_any_frame_rate_gives_the_same_dance', () => {
  const most = (amp, lights) => { let o = 0; let f = 0; play({ ask: { form: 'bloom', move: 'clap' }, amp, lights, see: (d) => { o = Math.max(o, d.open); f = Math.max(f, d.flash); } }); return { o, f }; };
  const full = most(1, true); const calm = most(0.33, false);
  assert.ok(calm.o < 0.45 * full.o && calm.o > 0.2 * full.o && calm.f === 0 && full.f > 0.2, `${JSON.stringify([full, calm])}`);
  for (const form of POSES) {
    const [a, b] = [30, 120].map((fps) => play({ ask: { form, move: 'door' }, seconds: 5.3, fps }));
    for (const k of NUMBERS) assert.ok(Math.abs(a[k] - b[k]) < 0.16, `${form} ${k}: ${a[k]} at 30, ${b[k]} at 120`);
  }
});

ok('at_rest_it_is_shut_and_the_debug_words_hold_a_pose_and_a_figure', () => {
  const d = play({ seconds: 5.2, ask: { form: 'inside', move: 'clap' } });
  dance.shellRest(d);
  assert.ok(NUMBERS.every((k) => d[k] === (k === 'size' ? 1 : 0)) && d.shut);
  assert.deepEqual(debugOf('?vg-debug=sphere:moons').sphere, { form: 'moons', move: null });
  assert.deepEqual(debugOf('?vg-debug=centre:sphere,sphere:peel,spheremove:throw'), { ...debugOf('?vg-debug=centre:sphere'), sphere: { form: 'peel', move: 'throw' } });
  assert.equal(debugOf('?vg-debug=centre:sphere').sphere, null);
  for (const word of ['sphere:nonsense', 'spheremove:toString']) assert.equal(debugOf(`?vg-debug=${word}`).unknown.length, 1, word);
});

console.log(`voidgarden-shell: ${n} passed`);
