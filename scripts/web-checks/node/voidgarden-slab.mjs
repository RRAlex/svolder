/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the dancing glass (themes/voidgarden/layers/centre/slab-plan.js, slab-shape.js, slab-dance.js and monolith.js): the
// music's picks (forms, glass, size; the seed only breaks ties; none of the last three again), the grid the forms change on and the rests
// only where the song rests, the shape (a closed sheet has no gaps and does not stretch, a cast has its bodies), the dance (every figure
// moves on the hits, bodies answer each other, a hit is swung past, the head follows the foot, a build winds, a breath shuts, a drop flings
// and slams), the light of the hits, silence, Calm and Still, and the colours read from the palette's roles. Real three nodes, no GPU.
// Run: node voidgarden-slab.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const load = (path) => import(`${WEB}${path}`);
const plan = await load('layers/centre/slab-plan.js');
const shape = await load('layers/centre/slab-shape.js');
const move = await load('layers/centre/slab-dance.js');
const lens = await load('layers/lens.js');
const host = await load('layers/centre-host.js');
const { createLayers } = await load('layers.js');
const { createRig } = await load('motion.js');
const { createDirector } = await load('director.js');
const { debugOf } = await load('debug.js');
const T = await load('vendor/three.webgpu.js');
const S = await load('vendor/three.tsl.js');

const REAL = { ...host.FACTORIES };
const { okLater: ok } = cases(process.argv[2]);

function fakeGpu() {
  const caps = {
    tier: 'webgl2', compute: true, neighbours: false, timestamps: false, maxParticles: 40000,
  };
  return {
    T, S, tier: 'webgl2', caps, renderer: { compute() {}, getDrawingBufferSize: (v) => v.set(1280, 800) }, render() {},
  };
}

/** A built slab kind and a frame feeder: `feed(over)` runs one update. */
function kindOf({ seed = 5, ask = null, light = 1, wfx = true } = {}) {
  let kind = null;
  host.FACTORIES.monolith = (ctx) => {
    ctx.slabAsk = ask;
    kind = REAL.monolith(ctx);
    return kind;
  };
  const layers = createLayers(fakeGpu(), { seed, centre: 'monolith' });
  const rig = createRig({ seed });
  const director = createDirector();
  director.state.seed = seed;
  let t = 0;
  const api = {
    layers, rig, get kind() { return kind; }, get t() { return t; },
    feed(over = {}) {
      const dt = over.dt ?? 1 / 30;
      t += dt;
      rig.step(dt, {
        motion: 'full', features: {}, cues: {}, director: director.state, events: [], aspect: 1.6, terrain: layers.ctx.terrain ?? undefined,
      });
      layers.update({
        t, dt, cam: rig.cam, u: { ...rig.u, light: over.light ?? light, bass: over.bass ?? 0, loud: over.loud ?? rig.u.loud }, budget: { q: 1, wfx }, palette: null, seed,
        director: { ...director.state, bpm: 120 }, events: over.events ?? [], live: over.live ?? null, scope: undefined,
      });
    },
  };
  return api;
}
const done = () => { host.FACTORIES.monolith = REAL.monolith; };
const bar = (k) => ({ type: 'beat', beat: 4 * k, bpm: 120 });
/** A live feed (the step object a running page hands the layers): a still has none. */
const LIVE = Object.freeze({ bins: null });
const probeOf = (s) => s.kind.probe();

/** A score by hand: `beat` a minute's beats, a kick on the beats `kicks` of a bar, a snare on `snares`; `at(t)` the numbers at `t` seconds. */
const MOOD = Object.freeze({ bass: 0.5, bright: 0.5, dense: 0.5, loud: 0.5, tempo: 0.5, minor: 0.5, tune: 0.5, hum: 0.5 });
function songOf({ bpm = 120, kicks = [0, 1, 2, 3], snares = [], part = 'groove', mood = {}, lead = 0.24 } = {}) {
  const none = () => ({ at: -99, age: 99, amp: 0, n: 0, lead, known: true });
  const q = {
    part, bps: bpm / 60, pos: 0, beat: 1, build: 0, breath: 0, rest: 0, mood: { ...MOOD, ...mood }, drop: { no: 0, age: 99 }, kicks: [none(), none()], snares: [none(), none()], hats: [none(), none()], strength: (h) => h.amp,
  };
  const hits = (list, on, t) => {
    const per = 60 / bpm;
    let n = 0;
    list[0] = none(); list[1] = none();
    for (let b = 0; b * per <= t + lead; b++) {
      if (!on.includes(b % 4)) continue;
      n++;
      list[1] = list[0];
      list[0] = { at: b * per, age: t - b * per, amp: 0.9, n, lead, known: b * per <= t };
    }
  };
  q.at = (t) => { q.pos = (t * bpm) / 60; hits(q.kicks, kicks, t); hits(q.snares, snares, t); return q; };
  return q;
}
/** The dance `d` stepped through the song from `t0` for `seconds`; `see(t)` after each step. */
function play(d, form, q, seconds, { t0 = 0, dt = 1 / 60, amp = 1, light = true, see = () => {} } = {}) {
  let t = t0;
  while (t < t0 + seconds - 1e-9) { t += dt; move.danceStep(d, dt, form, q.at(t), amp, light); see(t); }
  return t;
}
const pointsOf = (form, d, out = shape.createShape()) => shape.layForm(form, d, out);
/** How far the strips of two shapes are apart, on the mean. */
const apart = (a, b) => { let sum = 0; for (let i = 0; i < a.p.length; i += 3) sum += Math.hypot(a.p[i] - b.p[i], a.p[i + 1] - b.p[i + 1], a.p[i + 2] - b.p[i + 2]); return sum / (a.p.length / 3); };

await ok('with_nothing_heard_every_form_and_glass_comes_up_over_200_seeds_and_a_seed_picks_the_same_twice', () => {
  const forms = new Set();
  const bodies = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const a = plan.createSlab(seed, 0);
    assert.deepEqual(a, plan.createSlab(seed, 0), 'the same seed, the same pick');
    forms.add(a.form);
    bodies.add(a.plan.body);
    assert.ok(a.plan.size >= 12 && a.plan.size <= 20, `size ${a.plan.size}`);
  }
  assert.deepEqual([...forms].sort(), [...plan.FORMS].sort(), 'every form');
  assert.deepEqual([...bodies].sort(), ['clear', 'frosted', 'tinted'], 'every glass; light with no glass only when asked for');
  assert.ok(plan.FORMS.length >= 11);
});

await ok('the_music_chooses_the_form_the_glass_and_the_size_and_the_seed_only_breaks_ties', () => {
  // a song just like what a form is made for brings that form, or one as near, whatever the seed
  for (const form of plan.FORMS) {
    const heard = { mood: { ...MOOD, ...plan.MUSIC[form].by }, part: plan.MUSIC[form].parts[0] };
    const got = new Map();
    for (let seed = 0; seed < 60; seed++) { const f = plan.formFor(seed, 0, heard); got.set(f, (got.get(f) ?? 0) + 1); }
    assert.ok((got.get(form) ?? 0) >= 12, `${form}: ${JSON.stringify([...got])}`);
    assert.ok(got.size <= 6, `${form}: the seed does not choose (${[...got.keys()]})`);
  }
  // two songs share few forms, and the glass follows them too
  const deep = { mood: { ...MOOD, bass: 0.95, hum: 0.9, bright: 0.1, dense: 0.15, tempo: 0.2, tune: 0.3, loud: 0.3 }, part: 'groove' };
  const high = { mood: { ...MOOD, bass: 0.15, hum: 0.1, bright: 0.95, dense: 0.9, tempo: 0.9, tune: 0.6, loud: 0.8 }, part: 'groove' };
  const of = (heard) => new Set(Array.from({ length: 60 }, (_, seed) => plan.formFor(seed, 0, heard)));
  const [a, b] = [of(deep), of(high)];
  assert.ok([...a].every((f) => !b.has(f)), `${[...a]} against ${[...b]}`);
  const glass = (heard) => new Set(Array.from({ length: 60 }, (_, seed) => plan.appearanceOf(seed, 0, 0, null, heard).body));
  assert.ok(!glass(high).has('tinted') && !glass(deep).has('clear'), `${[...glass(deep)]} against ${[...glass(high)]}`);
  // loud is big
  const mean = (heard) => Array.from({ length: 60 }, (_, seed) => plan.appearanceOf(seed, 0, 0, null, heard).size).reduce((x, y) => x + y) / 60;
  assert.ok(mean(high) > mean(deep) + 1);
  // in a drop the drop's forms come
  for (let seed = 0; seed < 60; seed++) assert.ok(plan.MUSIC[plan.formFor(seed, 0, { mood: MOOD, part: 'drop' })].parts.includes('drop'));
});

await ok('no_form_comes_again_within_three', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const heard = { mood: { ...MOOD, bass: (seed % 5) / 4, dense: (seed % 3) / 2 }, part: 'groove' };
    const st = plan.createSlab(seed, 0, null, heard);
    const seen = [st.form];
    for (let bar = 0; bar < 200; bar++) if (plan.slabBar(st, heard) !== plan.NONE) seen.push(st.form);
    assert.ok(seen.length > 30);
    for (let i = 3; i < seen.length; i++) assert.equal(new Set(seen.slice(i - 3, i + 1)).size, 4, `seed ${seed}: ${seen.slice(i - 3, i + 1)}`);
  }
});

await ok('the_debug_words_hold_a_form_a_body_or_a_dance', () => {
  const asked = debugOf('?vg-debug=centre:monolith,slab:ring,slabbody:none');
  assert.deepEqual(asked.slab, { form: 'ring', body: 'none' });
  assert.equal(asked.unknown.length, 0);
  assert.deepEqual(debugOf('?vg-debug=slabmove:flip').slab, { form: null, body: null, move: 'flip' });
  for (const word of ['slab:nonsense', 'slabmove:nonsense', 'slabmove:toString']) assert.equal(debugOf(`?vg-debug=${word}`).unknown.length, 1, word);
  for (let seed = 1; seed <= 40; seed++) {
    const a = plan.createSlab(seed, 0, { form: 'strip', body: 'clear' });
    for (let bar = 0; bar < 40; bar++) plan.slabBar(a);
    plan.slabDrop(a, null, 1);
    assert.ok(a.form === 'strip' && a.plan.body === 'clear');
  }
});

await ok('forms_change_every_4_bars_appearances_on_the_8_bar_grid_and_it_goes_only_where_the_song_rests', () => {
  const heard = { mood: MOOD, part: 'groove' };
  let next = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const st = plan.createSlab(seed, 0, null, heard);
    // the section's entry is grid bar 0 (the first bar start); a change lands only on a later grid bar
    for (let b = 0; b < 200; b++) {
      const was = st.form;
      const code = plan.slabBar(st, heard);
      if (b % plan.FORM_GRID !== 0 || b === 0) assert.equal(code, plan.NONE, `seed ${seed}: code ${code} on bar ${b}`);
      else assert.ok(code === plan.MORPH || code === plan.NEXT, `seed ${seed}: bar ${b} brings another form`);
      if (code !== plan.NONE) { assert.notEqual(st.form, was); assert.equal(st.from, was); assert.equal(st.morph, 0); }
      if (code === plan.NEXT) { next++; assert.equal(b % plan.GRID, 0, 'another appearance only on the 8-bar grid'); }
      assert.equal(st.target, 1, 'it never goes while the song plays');
    }
  }
  assert.ok(next > 200, `appearances ${next}`);
  // where the song rests a run's end is a rest of 4 bars
  for (const part of ['quiet', 'break']) {
    const st = plan.createSlab(5, 0, null, { mood: MOOD, part });
    const codes = [];
    for (let b = 0; b < 80; b++) codes.push(plan.slabBar(st, { mood: MOOD, part }));
    const left = codes.indexOf(plan.LEAVE);
    assert.ok(left > 0 && left % plan.GRID === 0);
    assert.equal(codes.indexOf(plan.ENTER), left + plan.FORM_GRID);
  }
  // with no bar start nothing changes, whatever the time
  const st = plan.createSlab(7, 0);
  const { form } = st;
  for (let i = 0; i < 20000; i++) plan.slabStep(st, 1 / 30);
  assert.deepEqual([st.target, st.amt, st.morph, st.gridBar, st.form], [1, 1, 1, -1, form]);
});

await ok('a_drop_brings_another_form_at_once_and_ends_a_rest', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const st = plan.createSlab(seed, 0, null, { mood: MOOD, part: 'build' });
    const was = st.form;
    assert.equal(plan.slabDrop(st, { mood: MOOD, part: 'build' }, 1.5), plan.MORPH);
    assert.notEqual(st.form, was);
    assert.ok(plan.MUSIC[st.form].parts.includes('drop'), st.form);
    assert.equal(st.morphS, 1.5);
    st.phase = 'rest'; st.target = 0; st.amt = 0;
    plan.slabDrop(st, null, 1.5);
    assert.deepEqual([st.phase, st.target, st.amt], ['run', 1, 1]);
  }
});

// ---------------------------------------------------------------------------------------------------- the shape
/** Every number of the pose set to something, by a seed. */
function wild(seed) {
  const d = move.createDance(seed);
  let a = seed * 7919 + 1;
  const r = () => { a = (a * 48271) % 2147483647; return a / 2147483647 - 0.5; };
  for (let i = 0; i < d.x.length; i++) d.x[i] = r() * 3;
  for (let b = 0; b < shape.MOST; b++) { d.x[b * shape.N + shape.AT.tall] = 0.5 + Math.abs(r()); d.x[b * shape.N + shape.AT.wide] = 0.5 + Math.abs(r()); }
  for (let i = 0; i < d.lag.length; i++) d.lag[i] = r() * 2;
  for (let j = 0; j < shape.COLS; j++) { d.louvre[j] = r() * 6; d.level[j] = Math.abs(r()) * 2; }
  Object.assign(d, { crawl: r() + 0.5, cross: r(), crossAt: 0.3, run: 1, runAt: 0.2, orbit: r() * 6, scatter: seed % 3 ? 0 : 0.8 });
  return d;
}

await ok('every_form_in_any_pose_is_finite_and_a_strips_width_is_a_true_direction', () => {
  for (const form of plan.FORMS) {
    for (let seed = 1; seed <= 40; seed++) {
      const { p, r, w, wu, open } = pointsOf(form, wild(seed));
      assert.ok(p.every(Number.isFinite) && r.every(Number.isFinite) && w.every((x) => x > 0) && open.every((x) => x >= 0 && x <= 1) && wu.every((x) => x > 0 && x < 1), `${form} ${seed}`);
      for (let i = 0; i < r.length; i += 3) assert.ok(Math.abs(Math.hypot(r[i], r[i + 1], r[i + 2]) - 1) < 1e-3, `${form} ${seed}`);
    }
  }
  assert.deepEqual(plan.FORMS.map((f) => shape.CAST[f]), [1, 1, 1, 1, 6, 1, 2, 4, 8, 1, 1]);
  for (const f of plan.FORMS) assert.equal(new Set(Array.from({ length: shape.COLS }, (_, j) => shape.bodyOf(f, j))).size, shape.CAST[f], f);
});

await ok('a_closed_sheet_has_no_gaps_and_does_not_stretch_however_it_bends_wrings_and_folds', () => {
  const S1 = shape.ROWS + 1;
  for (const form of ['pane', 'strip', 'ribbon', 'pair', 'row', 'circle', 'tower']) {
    for (const pose of [{}, { bend: 0.9, side: 0.2 }, { twist: 1.4 }, { fold: 1.2 }, { turn: 0.8, arch: 0.6, fold: 0.6 }]) {
      const d = shape.standing();
      for (let b = 0; b < shape.MOST; b++) for (const [k, v] of Object.entries(pose)) d.x[b * shape.N + shape.AT[k]] = v;
      for (let b = 0; b < shape.MOST; b++) if (pose.side) d.lag.fill(pose.side, (2 * shape.MOST + b) * shape.LAGS, (2 * shape.MOST + b + 1) * shape.LAGS);
      const { p, r, w, open } = pointsOf(form, d);
      for (let j = 0; j + 1 < shape.COLS; j++) {
        assert.equal(open[j], 0, form);
        if (shape.bodyOf(form, j) !== shape.bodyOf(form, j + 1)) continue;
        for (const i of [0, S1 >> 1, S1 - 1]) {
          const a = (j * S1 + i) * 3;
          const b = ((j + 1) * S1 + i) * 3;
          const gap = Math.hypot(...[0, 1, 2].map((k) => (p[a + k] + r[a + k] * w[j]) - (p[b + k] - r[b + k] * w[j + 1])));
          // (a wrung tower is narrow at its waist: its straight strips meet there)
          if (!(form === 'tower' && pose.twist)) assert.ok(gap < w[j] * 0.75, `${form} ${JSON.stringify(pose)}: strips ${j} and ${j + 1} are ${gap.toFixed(3)} apart, half a strip is ${w[j].toFixed(3)}`);
        }
      }
    }
  }
  // folded it is narrow, and as long along its folds as it was wide
  const across = (d) => { const { p } = pointsOf('pane', d); const at = (j) => j * S1 * 3; let long = 0; for (let j = 0; j + 1 < shape.COLS; j++) long += Math.hypot(p[at(j + 1)] - p[at(j)], p[at(j + 1) + 2] - p[at(j) + 2]); return { wide: Math.hypot(p[at(shape.COLS - 1)] - p[0], p[at(shape.COLS - 1) + 2] - p[2]), long }; };
  const flat = across(shape.standing());
  const d = shape.standing();
  d.x[shape.AT.fold] = 1.2;
  const shut = across(d);
  assert.ok(shut.wide < 0.45 * flat.wide && shut.long > 0.83 * flat.long, `${JSON.stringify(flat)} ${JSON.stringify(shut)}`);
});

// ---------------------------------------------------------------------------------------------------- the dance
await ok('every_figure_moves_every_form_it_is_danced_in_on_the_hits_and_far', () => {
  for (const [name, figure] of Object.entries(move.FIGURES)) {
    for (const form of figure.of) {
      const d = move.createDance(3);
      d.part = 'groove';
      const q = songOf({ snares: [1, 3] });
      for (let j = 0; j < shape.COLS; j++) d.level[j] = 0.2 + 0.6 * ((j * 7) % 5) / 5;
      let was = null;
      let most = 0;
      let road = 0;
      const first = shape.createShape();
      play(d, form, q, 8, {
        see: (t) => {
          d.figure = name;
          d.left = 99;
          const now = pointsOf(form, d);
          if (t > 2 && !was) pointsOf(form, d, first);
          if (t > 2) { most = Math.max(most, apart(now, first)); if (was) road += apart(now, was); was = now; }
        },
      });
      // (canonical units: the pane is 1 high; the old one only leaned: 0.05 at its head)
      assert.ok(most > 0.09, `${name} of ${form}: it goes ${most.toFixed(3)} from where it was`);
      assert.ok(road / 6 > 0.12, `${name} of ${form}: ${(road / 6).toFixed(3)} a second`);
    }
  }
  for (const form of plan.FORMS) assert.ok(Object.values(move.FIGURES).filter((f) => f.of.includes(form)).length >= 4, `${form} has four dances`);
});

await ok('a_hit_is_felt_with_weight_it_swings_past_and_settles_and_the_head_follows_the_foot', () => {
  const d = move.createDance(1);
  const q = songOf({ kicks: [0], bpm: 60, lead: 0 });
  q.beat = 0.4; // (nothing stands in for the drums that do not come)
  d.part = 'groove';
  play(d, 'pane', q, 3.95, { see: () => { d.figure = 'bow'; d.left = 99; } });
  const { side } = shape.AT;
  const from = d.x[side];
  const to = -Math.sign(from) * 0.2;
  let past = 0;
  let late = 0;
  let t = play(d, 'pane', q, 0.9, {
    t0: 3.95, see: () => {
      d.figure = 'bow';
      past = Math.max(past, (d.x[side] - to) * Math.sign(to));
      const foot = d.lag[2 * shape.MOST * shape.LAGS];
      const head = d.lag[2 * shape.MOST * shape.LAGS + shape.LAGS - 1];
      late = Math.max(late, (foot - head) * Math.sign(to));
    },
  });
  assert.ok(Math.sign(d.x[side]) === Math.sign(to), 'the kick sent it to the other side');
  assert.ok(past > 0.03, `it swings past (${past.toFixed(3)})`);
  assert.ok(late > 0.08, `the head comes after the foot (${late.toFixed(3)})`);
  t = play(d, 'pane', q, 2, { t0: t, see: () => { d.figure = 'bow'; } });
  assert.ok(Math.abs(d.x[side] - to) < 0.01, 'and it settles');
});

await ok('bodies_answer_each_other_one_kick_one_body', () => {
  for (const form of ['pair', 'row', 'shards', 'circle']) {
    const n = shape.CAST[form];
    const d = move.createDance(2);
    d.part = 'groove';
    const q = songOf({ snares: [] });
    const { hop } = shape.AT;
    const turns = [];
    play(d, form, q, 6, {
      see: () => {
        d.figure = 'jump'; d.left = 99;
        let best = 0;
        for (let b = 1; b < n; b++) if (d.x[b * shape.N + hop] > d.x[best * shape.N + hop]) best = b;
        if (d.x[best * shape.N + hop] > 0.1 && turns.at(-1) !== best) turns.push(best);
      },
    });
    assert.ok(turns.length >= 8 && new Set(turns).size === n, `${form}: ${turns}`);
    for (let i = 1; i < turns.length; i++) assert.equal(turns[i], (turns[i - 1] + 1) % n, `${form}: ${turns}`);
  }
});

await ok('the_dance_and_the_drawing_change_after_4_bars_after_2_in_a_drop_never_to_one_of_the_last_two', () => {
  for (const [part, every] of [['groove', 4], ['drop', 2]]) {
    for (const form of plan.FORMS) {
      const d = move.createDance(9);
      const q = songOf({ part });
      play(d, form, q, 0.1);
      const seen = [d.figure];
      const looks = [d.look];
      const at = [];
      for (let bar = 1; bar <= 48; bar++) {
        const was = d.figure;
        d.k += 4;
        move.danceBar(d, form, q);
        if (d.figure !== was) { at.push(bar); seen.push(d.figure); looks.push(d.look); }
      }
      assert.ok(at.every((bar, i) => i === 0 || bar - at[i - 1] === every), `${form} in a ${part}: ${at}`);
      assert.ok(new Set(seen).size >= 4, `${form}: ${seen}`);
      for (let i = 1; i < seen.length; i++) {
        assert.notEqual(seen[i], seen[i - 1]);
        assert.notEqual(looks[i], looks[i - 1]);
        if (i > 1 && Object.values(move.FIGURES).filter((f) => f.of.includes(form)).length > 2) assert.notEqual(seen[i], seen[i - 2]);
        assert.ok(move.FIGURES[seen[i]].of.includes(form));
      }
      assert.ok(new Set(looks).size >= 3, `${form}: ${looks}`);
    }
  }
  assert.ok(Object.keys(move.LOOKS).length >= 6, 'the spectrum is drawn in six ways');
});

await ok('a_build_winds_and_grows_a_breath_shuts_it_and_a_drop_flings_and_slams_on_the_fourth_beat', () => {
  const { tall, wide, twist } = shape.AT;
  const d = move.createDance(4);
  const q = songOf({ part: 'build' });
  const seen = [];
  let t = 0;
  for (const build of [0.1, 0.5, 1]) { q.build = build; t = play(d, 'tower', q, 3, { t0: t }); seen.push([d.x[tall], Math.abs(d.x[twist]), d.x[wide]]); }
  assert.ok(seen[2][0] > 2 * seen[0][0], `it grows from small to towering ${seen.map((x) => x[0].toFixed(2))}`);
  assert.ok(seen[2][1] > seen[0][1] + 1.5, 'and is wound up');
  assert.ok(seen[2][2] < seen[0][2] - 0.2, 'and slim');
  q.breath = 1;
  t = play(d, 'tower', q, 0.6, { t0: t });
  assert.ok(d.x[wide] < 0.25, `the breath shuts it (${d.x[wide].toFixed(2)})`);
  q.breath = 0; q.build = 0; q.part = 'drop';
  move.danceDrop(d, 'circle', q);
  const fly = [];
  play(d, 'circle', q, 2.6, { t0: t, see: (at) => fly.push([at - t, d.scatter]) });
  const at = (s) => fly.find((x) => x[0] >= s)[1];
  assert.ok(at(0.1) > 0.9, 'out on the hit');
  assert.ok(at(0.75) > 0.6, 'it hangs in the air');
  assert.ok(at(1.4) > 0 && at(1.55) === 0, 'and is whole on the fourth beat');
  assert.ok(d.x[wide] > 0.9 && d.x[tall] > 1, 'open and tall');
  const flung = pointsOf('pane', Object.assign(shape.standing(), { scatter: 1, away: d.away, spin: d.spin }));
  assert.ok(apart(flung, pointsOf('pane', shape.standing())) > 0.4, 'the plates fly far');
});

await ok('the_light_of_a_kick_climbs_its_body_a_snare_opens_from_the_middle_and_both_are_gone_before_the_next', () => {
  const d = move.createDance(1);
  d.part = 'groove';
  const q = songOf({ kicks: [0, 2], snares: [1, 3], lead: 0 });
  const out = [0, 0, 0];
  const heat = (v, i) => move.heatAt(d, 'pane', 5, v, out)[i];
  play(d, 'pane', q, 2 + 1 / 60);
  assert.ok(heat(0, 0) > 0.7 && heat(1, 0) < 0.05, 'the kick starts at the foot');
  play(d, 'pane', q, 0.17, { t0: 2 + 1 / 60 });
  assert.ok(heat(1, 0) > 0.6 && heat(0, 0) < heat(1, 0), 'and climbs');
  let t = play(d, 'pane', q, 0.3 + 1 / 60, { t0: 2.2 });
  assert.ok(heat(0, 0) < 0.1, 'gone before the next hit');
  t = play(d, 'pane', q, 0.04, { t0: t });
  assert.ok(heat(0.5, 1) > 0.5 && heat(0, 1) < 0.05 && heat(1, 1) < 0.05, `the snare opens from the middle ${heat(0.5, 1)} ${heat(0, 1)}`);
});

await ok('calm_is_a_third_of_the_dance_with_no_light_silence_stands_and_a_step_of_nothing_holds', () => {
  const q = songOf({ snares: [1, 3] });
  const far = (amp, light, song = q) => {
    const d = move.createDance(6);
    d.part = song?.part ?? 'quiet';
    let sum = 0;
    let hot = 0;
    let was = null;
    const out = [0, 0, 0];
    play(d, 'pane', song ?? { at: () => null }, 6, { amp, light, see: (t) => { d.figure = 'bow'; d.left = 99; const now = pointsOf('pane', d); if (was && t > 1) sum += apart(now, was); was = now; hot = Math.max(hot, ...move.heatAt(d, 'pane', 9, 0.4, out)); } });
    return { sum, hot };
  };
  const [full, calm, none] = [far(1, true), far(0.33, false), far(1, true, null)];
  assert.ok(calm.sum < 0.5 * full.sum && calm.sum > 0.1 * full.sum, `${calm.sum} of ${full.sum}`);
  assert.ok(full.hot > 0.5 && calm.hot === 0, 'no flash');
  assert.ok(none.sum < 0.06 * full.sum && none.hot === 0, `with no music it stands (${none.sum})`);
  const d = move.createDance(6);
  play(d, 'row', q, 3);
  const was = JSON.stringify(d);
  for (let i = 0; i < 5; i++) move.danceStep(d, 0, 'row', q.at(9), 1, true);
  assert.equal(JSON.stringify(d), was);
});

await ok('the_grid_is_the_lens_grid_counted_from_the_sections_entry_and_starts_again_with_each_section', () => {
  assert.equal(plan.GRID, lens.GRID_BARS);
  assert.equal(plan.FORM_GRID * 2, plan.GRID);
  const st = plan.createSlab(11, 0);
  // 3 bars into the section a new one begins: the next change is 4 bars after ITS entry, not after the first one's
  for (let b = 0; b < 3; b++) plan.slabBar(st);
  plan.slabSection(st);
  assert.equal(st.gridBar, -1);
  const codes = [];
  for (let b = 0; b < 2 * plan.GRID + 1; b++) codes.push(plan.slabBar(st));
  codes.forEach((c, b) => { if (b % plan.FORM_GRID) assert.equal(c, plan.NONE, 'nothing between the grid bars'); });
  assert.equal(st.gridBar, 2 * plan.GRID);
  // a first appearance entered at the section's entry does not count that bar as a step
  const fresh = plan.createSlab(11, 0);
  assert.equal(plan.slabBar(fresh), plan.NONE);
  assert.equal(fresh.runs, 0);
  assert.equal(fresh.young, false);
});

await ok('the_kind_grows_out_of_its_place_never_leaves_early_and_goes_and_comes_back_where_the_song_rests', () => {
  try {
    const live = kindOf({ seed: 9, ask: { form: 'pane', body: 'tinted' } });
    live.feed({ dt: 1 / 30, live: LIVE });
    const p = probeOf(live);
    const top = () => { let y = 0; for (let i = 1; i < p.shape.p.length; i += 3) y = Math.max(y, p.shape.p[i]); return y; };
    assert.ok(p.U.amt.value < 0.1 && top() < 0.15, `a live entry rises, never pops (${top()})`);
    for (let i = 0; i < 120; i++) live.feed({ live: LIVE });
    assert.equal(p.U.amt.value, 1);
    assert.ok(top() > 0.5, 'and stands');
    // 2000 frames with no events: nothing leaves
    for (let i = 0; i < 2000; i++) live.feed({ live: LIVE });
    assert.equal(p.U.amt.value, 1, 'no beat events: nothing leaves early');
    // no song is heard: at the end of its run (whole grids on) it goes
    const steps = p.state.plan.steps;
    for (let b = 0; b < steps * plan.GRID; b++) live.feed({ live: LIVE, events: [bar(b)] });
    assert.equal(p.state.phase, 'run');
    live.feed({ live: LIVE, events: [bar(steps * plan.GRID)] });
    assert.equal(p.state.phase, 'rest');
    for (let i = 0; i < 15; i++) live.feed({ live: LIVE });
    assert.ok(p.U.amt.value < 0.7 && p.U.amt.value > 0, 'it goes back into its place');
    for (let i = 0; i < 60; i++) live.feed({ live: LIVE });
    assert.equal(p.U.amt.value, 0);
    // a beat that is not a bar start changes nothing
    const before = p.state.gridBar;
    live.feed({ live: LIVE, events: [{ type: 'beat', beat: 5, bpm: 120 }] });
    assert.equal(p.state.gridBar, before);
    // and four bars on it is back
    for (let b = 1; b <= plan.FORM_GRID; b++) live.feed({ live: LIVE, events: [bar(b)] });
    for (let i = 0; i < 60; i++) live.feed({ live: LIVE });
    assert.equal(p.U.amt.value, 1);
  } finally { done(); }
});

await ok('a_drop_throws_splinters_that_settle_back_within_two_bars_and_flings_the_glass', () => {
  try {
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    s.feed({ dt: 0 });
    for (let i = 0; i < 100; i++) s.feed();
    const p = probeOf(s);
    assert.equal(p.burst.on, false);
    assert.equal(p.specks.count, 0);
    s.feed({ events: [{ type: 'vj-part', part: 'drop' }] });
    assert.equal(p.burst.on, true);
    assert.equal(p.specks.count, plan.PARTICLES);
    assert.ok(p.dance.flight >= 0, 'the glass flies');
    assert.equal(p.state.phase, 'run');
    let peak = 0;
    let seconds = 0;
    while (p.burst.on && seconds < 10) { s.feed(); seconds += 1 / 30; peak = Math.max(peak, p.U.burst.value); }
    assert.ok(peak > 0.9, `the bars burst (${peak})`);
    // two bars at 120 bpm
    assert.ok(seconds <= (plan.SETTLE_BARS * 240) / 120 + 0.1, `it settled in ${seconds} s`);
    assert.equal(p.U.burst.value, 0, 'the bars are whole again');
    assert.equal(p.specks.count, 0, 'no particle is left');
    // another drop in the middle of one does not restart it
    s.feed({ events: [{ type: 'vj-part', part: 'drop' }] });
    const t0 = p.burst.t;
    s.feed({ events: [{ type: 'vj-part', part: 'drop' }] });
    assert.ok(p.burst.t > t0);
    // another section is no drop
    const q = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    q.feed({ dt: 0 });
    q.feed({ events: [{ type: 'section', section: 'build' }] });
    assert.equal(probeOf(q).burst.on, false);
  } finally { done(); }
});

await ok('silence_calm_and_still_give_no_burst_and_no_flash', () => {
  try {
    // silence: no events, no burst, no glint, the strips at their floor
    const silent = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    silent.feed({ dt: 0 });
    for (let i = 0; i < 300; i++) silent.feed();
    const sp = probeOf(silent);
    assert.equal(sp.pub.bursts, 0);
    assert.ok(sp.geometry.attributes.aH.array.every((x) => x === 0), 'no hit, no light of one');
    assert.ok([...sp.levels].every((x) => x < 0.15));
    // calm and still are `light` under 1: no burst, no light of a hit
    for (const light of [0.5, 0]) {
      const c = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' }, light });
      c.feed({ dt: 0 });
      for (let i = 0; i < 20; i++) c.feed({ light, events: [{ type: 'hat', amp: 1 }, { type: 'vj-part', part: 'drop' }], bass: 1 });
      const cp = probeOf(c);
      assert.equal(cp.burst.on, false, `light ${light}: no burst`);
      assert.equal(cp.pub.bursts, 0);
      assert.ok(cp.geometry.attributes.aH.array.every((x) => x === 0), `light ${light}: no flash`);
    }
  } finally { done(); }
});

await ok('the_bars_rise_fast_and_fall_slowly', () => {
  try {
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    s.feed({ dt: 0 });
    for (let i = 0; i < 30; i++) s.feed();
    const p = probeOf(s);
    const rest = p.levels[10];
    const bins = new Float32Array(64).fill(1);
    for (let i = 0; i < 3; i++) s.feed({ live: { bins }, loud: 1 });
    const risen = p.levels[10];
    assert.ok(risen > rest + 0.3, `rise ${rest} -> ${risen}`);
    const quiet = new Float32Array(64);
    s.feed({ live: { bins: quiet }, loud: 1 });
    assert.ok(p.levels[10] > risen - 0.2, 'one frame later it has barely fallen');
    // a quiet part of the sound dances as far as a loud one: each strip is drawn against its own
    const small = new Float32Array(64).fill(0.02);
    for (let i = 0; i < 1500; i++) s.feed({ live: { bins: small }, loud: 1 });
    const low = p.levels[20];
    small.fill(0.25);
    for (let i = 0; i < 4; i++) s.feed({ live: { bins: small }, loud: 1 });
    assert.ok(p.levels[20] > low + 0.35, `${low} -> ${p.levels[20]}`);
    for (let i = 0; i < 90; i++) s.feed({ live: { bins: quiet }, loud: 1 });
    assert.ok(p.levels[10] < rest + 0.05, 'and in time it is down');
  } finally { done(); }
});

await ok('the_colours_are_the_palette_roles_and_no_colour_is_fixed', () => {
  // every variant is walked: the glass (with the frame copy) and the opaque one (without) each read the three roles
  for (const [name, wfx] of [['glass', true], ['opaque', false]]) {
    try {
      const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'tinted' }, wfx });
      s.feed({ dt: 0 });
      const ctx = s.layers.ctx;
      const roles = new Set([ctx.u.colA, ctx.u.colB, ctx.u.colAccent]);
      const m = probeOf(s).variants[name];
      assert.ok(m, `${name} is the variant worn`);
      const seen = new Set();
      const walk = (x, depth = 0) => {
        if (!x || typeof x !== 'object' || seen.has(x) || depth > 200) return;
        seen.add(x);
        if (roles.has(x)) roles.delete(x);
        for (const key of Object.keys(x)) {
          const v = x[key];
          if (Array.isArray(v)) v.forEach((e) => walk(e, depth + 1));
          else if (v && typeof v === 'object' && (v.isNode || key.endsWith('Node') || key.startsWith('_n'))) walk(v, depth + 1);
        }
      };
      walk(m.colorNode);
      assert.equal(roles.size, 0, `${name}: the graph reads colA, colB and colAccent (missing ${roles.size})`);
    } finally { done(); }
  }
  // no literal colour in the shading: the only vec3s are the palette's (a position is made with `v3`)
  const src = readFileSync(new URL(`${WEB}layers/centre/monolith.js`, import.meta.url), 'utf8');
  assert.ok(!/vec3\(/.test(src), 'no fixed colour');
  assert.ok(/u\.colAccent/.test(src) && /u\.colA\b/.test(src) && /u\.colB\b/.test(src));
});

await ok('a_morph_goes_strip_after_strip_from_one_form_to_the_next_and_a_form_with_no_body_is_light_alone', () => {
  const still = shape.standing();
  const [a, b] = [pointsOf('pane', still), pointsOf('ring', still)];
  const out = shape.createShape();
  assert.ok(apart(shape.blendShapes(a, b, 0, out), a) < 1e-6);
  assert.ok(apart(shape.blendShapes(a, b, 1, out), b) < 1e-6);
  shape.blendShapes(a, b, 0.5, out);
  const gone = Array.from({ length: shape.COLS }, (_, j) => { const i = (j * (shape.ROWS + 1) + 7) * 3; const d = (q) => Math.hypot(out.p[i] - q.p[i], out.p[i + 2] - q.p[i + 2]); return d(a) / (d(a) + d(b)); });
  assert.ok(Math.max(...gone) > 0.8 && Math.min(...gone) < 0.4, 'some are there while others have hardly left');
  assert.ok(out.p.every(Number.isFinite) && out.r.every(Number.isFinite));
  try {
    const s = kindOf({ seed: 9, ask: { form: 'ring', body: 'none' } });
    s.feed({ dt: 0 });
    const p = probeOf(s);
    for (const name of ['position', 'normal', 'aB', 'aL', 'aH']) assert.ok(p.geometry.attributes[name].array.every(Number.isFinite), name);
    assert.equal(p.U.body.value, 0, 'no body');
    const line = (s.layers.ctx.terrain.flightX ?? s.layers.ctx.terrain.riverX)(p.slabs[0].position.z);
    assert.ok(Math.abs(p.slabs[0].position.x - line) < 1e-6, 'a ring is round the flight line');
    // a face looks where its normal says, and a cut side out of its strip
    const N = p.geometry.attributes.normal.array;
    for (let i = 0; i < N.length; i += 3) assert.ok(Math.abs(Math.hypot(N[i], N[i + 1], N[i + 2]) - 1) < 1e-3);
    const P = p.geometry.attributes.position.array;
    const idx = p.geometry.index.array;
    const v = (i) => new T.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    let checked = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const [x, y, z] = [v(idx[i]), v(idx[i + 1]), v(idx[i + 2])];
      const n = y.clone().sub(x).cross(z.clone().sub(x));
      if (n.length() < 1e-9) continue;
      const m = new T.Vector3(N[idx[i] * 3], N[idx[i] * 3 + 1], N[idx[i] * 3 + 2]);
      assert.ok(n.normalize().dot(m) > 0.5, `triangle ${i / 3} is seen from its own side`);
      checked++;
    }
    assert.ok(checked > 2000);
  } finally { done(); }
});

await ok('the_centre_record_is_the_form_drawn_and_its_size_is_nothing_through_the_rest', () => {
  try {
    const where = (form) => {
      const s = kindOf({ seed: 9, ask: { form, body: 'clear' } });
      s.feed({ dt: 0 });
      return { s, rec: s.layers.ctx.hero };
    };
    // the place follows the form: a ring hangs its centre above its foot, a strip lies low, so the centres differ in height
    const rise = {};
    for (const form of ['pane', 'strip', 'ring', 'circle']) {
      const { s, rec } = where(form);
      const p = probeOf(s);
      assert.ok(rec.at.size > 0 && rec.hs === rec.at.size, `${form}: a size while shown`);
      // the record's centre is the centre of the form's bounds under the slab's matrix, the foot is its lowest middle
      const slab = p.slabs[0];
      slab.updateMatrix();
      const c = new T.Vector3((p.bounds.x0 + p.bounds.x1) / 2, (p.bounds.y0 + p.bounds.y1) / 2, (p.bounds.z0 + p.bounds.z1) / 2).applyMatrix4(slab.matrix);
      assert.ok(Math.hypot(rec.at.x - c.x, rec.at.y - c.y, rec.at.z - c.z) < 1e-9, `${form}: the centre of the form drawn`);
      // the foot is the form's lowest point, lifted by the sink (0.3) to the ground it stands on
      assert.ok(rec.pos[1] - 0.3 < rec.at.y, `${form}: the foot is under the centre`);
      rise[form] = (rec.at.y - (rec.pos[1] - 0.3)) / slab.scale.y;
    }
    assert.ok(rise.pane > 0.4 && rise.strip < 0.25 && rise.ring > 0.7, `centres follow the forms ${JSON.stringify(rise)}`);
    // through the rest the size is 0 (the halo, the lens ring and the crash read it), and the land light sinks under the ground
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'tinted' } });
    s.feed({ dt: 0 });
    const rec = s.layers.ctx.hero;
    const shown = rec.pos[1];
    assert.ok(rec.at.size > 1);
    const steps = probeOf(s).state.plan.steps;
    for (let b = 0; b <= steps * plan.GRID; b++) s.feed({ live: LIVE, events: [bar(b)] });
    for (let i = 0; i < 200; i++) s.feed({ live: LIVE });
    assert.equal(probeOf(s).U.amt.value, 0);
    assert.equal(rec.at.size, 0, 'no size through the rest');
    assert.equal(rec.hs, 0);
    assert.ok(rec.pos[1] < shown - 10, 'the land light is under the ground');
    // and it grows back with the next appearance
    for (let b = 1; b <= plan.FORM_GRID; b++) s.feed({ live: LIVE, events: [bar(steps * plan.GRID + b)] });
    for (let i = 0; i < 10; i++) s.feed({ live: LIVE });
    assert.ok(rec.at.size > 0 && rec.at.size < 4.5 * 1.001 + 1e-9, 'it grows back with the envelope');
  } finally { done(); }
});

await ok('a_live_step_of_zero_holds_the_slab_and_still_reads_the_events_and_only_a_still_shows_it_whole', () => {
  try {
    // a bullet, a stutter or a rewind runs live with dt 0: nothing pops, dies or snaps
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    s.feed({ dt: 1 / 30, live: LIVE });
    for (let i = 0; i < 12; i++) s.feed({ live: LIVE });
    const p = probeOf(s);
    const amt = p.U.amt.value;
    assert.ok(amt > 0.1 && amt < 0.9, `mid-entry (${amt})`);
    // a drop bursts, then dt-0 steps with a hat and a bar event in them
    s.feed({ live: LIVE, events: [{ type: 'vj-part', part: 'drop' }] });
    for (let i = 0; i < 6; i++) s.feed({ live: LIVE, bass: 1 });
    assert.equal(p.burst.on, true);
    const bins = new Float32Array(64).fill(1);
    for (let i = 0; i < 4; i++) s.feed({ live: { bins } });
    const burstT = p.burst.t;
    const envelope = p.U.amt.value;
    const high = p.levels[10];
    const glass = Array.from(p.geometry.attributes.position.array);
    const y = p.slabs[0].position.y;
    const glints = p.pub.glints;
    for (let i = 0; i < 30; i++) {
      s.feed({
        dt: 0, live: { bins: new Float32Array(64) }, bass: 0, events: i === 3 ? [{ type: 'hat', amp: 1 }, bar(0)] : [],
      });
      assert.equal(p.U.amt.value, envelope, 'the entry holds (no pop)');
      assert.equal(p.burst.on, true, 'a burst running is not killed');
      assert.equal(p.burst.t, burstT, 'and holds');
      assert.ok(Math.abs(p.levels[10] - high) < 1e-12, 'the fall does not snap');
      assert.deepEqual(Array.from(p.geometry.attributes.position.array), glass, 'the glass holds');
      assert.equal(p.slabs[0].position.y, y);
    }
    assert.equal(p.pub.glints, glints + 1, 'the hat is read');
    assert.equal(p.pub.bars > 0, true, 'and the bar start');
    // a still (a first frame with no live feed) shows the slab whole, and so does one built and drawn at once
    const still = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    still.feed({ dt: 0 });
    assert.equal(probeOf(still).U.amt.value, 1);
    assert.equal(probeOf(still).burst.on, false);
    // a first frame of a live run starts from nothing, even at dt 0
    const first = kindOf({ seed: 9, ask: { form: 'pane', body: 'clear' } });
    first.feed({ dt: 0, live: LIVE });
    assert.equal(probeOf(first).U.amt.value, 0, 'a live first frame is no still');
  } finally { done(); }
});

await ok('the_glass_has_no_plaid_frost_reads_through_the_body_and_has_detail_in_both_tiers', () => {
  const src = readFileSync(new URL(`${WEB}layers/centre/monolith.js`, import.meta.url), 'utf8');
  // the frost is one hash of both screen coordinates, never one of each apart
  assert.ok(!/hash\(S\.screenCoordinate\.[xy]/.test(src), 'no hash of a single screen coordinate');
  assert.ok(/h13\(v3\(sc\.x, sc\.y/.test(src), 'a 2D hash a pixel');
  // both variants wear the detail: the grain (value noise), the Fresnel rim and the bevel are in the graph of each
  for (const wfx of [true, false]) {
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'frosted' }, wfx });
    try {
      s.feed({ dt: 0 });
      const name = wfx ? 'glass' : 'opaque';
      const m = probeOf(s).variants[name];
      assert.ok(m, `${name} is worn`);
      const types = new Set();
      const seen = new Set();
      const walk = (x, depth = 0) => {
        if (!x || typeof x !== 'object' || seen.has(x) || depth > 200) return;
        seen.add(x);
        if (x.isNode) types.add(x.constructor.name);
        for (const key of Object.keys(x)) {
          const v = x[key];
          if (Array.isArray(v)) v.forEach((e) => walk(e, depth + 1));
          else if (v && typeof v === 'object' && (v.isNode || key.endsWith('Node') || key.startsWith('_n'))) walk(v, depth + 1);
        }
      };
      walk(m.colorNode);
      assert.ok(types.has('UserDataNode'), `${name}: the mirror strength reads its object`);
      assert.ok(types.has('ViewportTextureNode') === wfx, `${name}: the frame copy only with wfx`);
      assert.ok(m.transparent === true && m.depthWrite === true);
    } finally { done(); }
  }
});

await ok('a_slab_with_no_body_or_at_rest_makes_no_frame_copy_and_a_rest_draws_nothing', () => {
  try {
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'none' } });
    s.feed({ dt: 0 });
    const p = probeOf(s);
    assert.equal(p.copying, false, 'body none: no frame copy');
    assert.ok(p.variants.glass, 'the glass variant is still the one worn');
    const g = kindOf({ seed: 9, ask: { form: 'pane', body: 'frosted' } });
    g.feed({ dt: 0 });
    const q = probeOf(g);
    assert.equal(q.copying, true, 'a glass body copies the frame');
    assert.equal(q.geometry.drawRange.count, Infinity);
    // through the rest nothing is drawn and no copy is made
    const steps = q.state.plan.steps;
    for (let b = 0; b <= steps * plan.GRID; b++) g.feed({ live: LIVE, events: [bar(b)] });
    for (let i = 0; i < 200; i++) g.feed({ live: LIVE });
    assert.equal(q.state.phase, 'rest');
    assert.equal(q.copying, false, 'no copy through the rest');
    assert.equal(q.geometry.drawRange.count, 0, 'nothing is drawn through the rest');
    for (let b = 1; b <= plan.FORM_GRID; b++) g.feed({ live: LIVE, events: [bar(steps * plan.GRID + b)] });
    g.feed({ live: LIVE });
    assert.equal(q.geometry.drawRange.count, Infinity, 'and it draws again with the next appearance');
    assert.equal(q.copying, true);
  } finally { done(); }
});

/** Which way the triangles of `mesh` wind: another way takes other pipelines, made while the frame waits. */
const winds = (mesh) => {
  mesh.updateMatrix();
  return Math.sign(mesh.matrix.determinant());
};

await ok('the_reflection_is_on_dry_ground_a_pool_toward_the_camera_and_on_water_a_mirror_under_the_foot', () => {
  try {
    const s = kindOf({ seed: 5, ask: { form: 'pane', body: 'clear' } });
    s.feed({ dt: 0 });
    const p = probeOf(s);
    const ground = Math.max(s.layers.ctx.terrain.height(p.slabs[0].position.x, p.slabs[0].position.z), 0);
    assert.ok(ground > 0.05, `this seed stands on dry ground (${ground})`);
    assert.ok(p.mirror.userData.mirror > 0 && p.mirror.userData.mirror < 0.26, 'a dim pool');
    assert.equal(p.slabs[0].userData.mirror, 0, 'the slab itself is no reflection');
    assert.ok(p.mirror.scale.y > 0 && p.mirror.scale.y < p.slabs[0].scale.y, 'laid flat on the ground, shorter than the form');
    assert.ok(Math.abs(p.mirror.rotation.x - Math.PI / 2) < 1e-9, 'lying on the ground');
    assert.ok(p.mirror.position.y > ground && p.mirror.position.y < ground + 0.2, 'just above it');
    assert.deepEqual([winds(p.slabs[0]), winds(p.mirror)], [1, -1], 'wound the one way it always is');
    // the pool lies toward the camera: the form's top end (local +y) points from the foot to the camera
    const cam = s.rig.cam;
    const dir = new T.Vector3(0, 1, 0).applyEuler(p.mirror.rotation);
    const toCam = new T.Vector3(cam.x - p.mirror.position.x, 0, cam.z - p.mirror.position.z).normalize();
    assert.ok(dir.dot(toCam) > 0.99, `toward the camera (${dir.dot(toCam)})`);
    // water: the floor at sea level mirrors under the foot, upside down
    const w = kindOf({ seed: 5, ask: { form: 'pane', body: 'clear' } });
    w.layers.ctx.terrain.height = () => 0;
    w.feed({ dt: 0 });
    const wp = probeOf(w);
    assert.equal(wp.mirror.userData.mirror, 0.26);
    assert.ok(wp.mirror.scale.y < 0, 'upside down under the foot');
    assert.deepEqual([winds(wp.slabs[0]), winds(wp.mirror)], [1, -1], 'wound as on dry ground');
    // none where there is no ground (a tube)
    const t = kindOf({ seed: 5, ask: { form: 'pane', body: 'clear' } });
    t.feed({ dt: 0 });
    const k = t.kind;
    t.layers.ctx.terrain.tube = { a: 9, b: 7 };
    k.update(t.layers.ctx, {
      t: 1, dt: 1 / 30, cam: { ...t.rig.cam }, u: { time: 1, light: 1 }, budget: { q: 1 }, director: { sections: 0 }, events: [], live: LIVE,
    });
    delete t.layers.ctx.terrain.tube;
    assert.equal(probeOf(t).mirror.userData.mirror, 0);
    assert.ok(Math.abs(probeOf(t).mirror.scale.y) < 1e-4, 'nothing of it to see');
    assert.equal(winds(probeOf(t).mirror), -1, 'wound as ever');
  } finally { done(); }
});

await ok('the_places_never_step_and_a_rest_is_no_centre_for_every_reader_and_the_bullet_reads_above_the_ground', () => {
  try {
    const W = (f) => readFileSync(new URL(`${WEB}${f}`, import.meta.url), 'utf8');
    // a size of 0 is no centre for the lens ring, the flash's ring burst, the river's ripples and the grid's polar rings
    assert.ok(/at && cam && !\(at\.size <= 0\)\) \{/.test(W('layers/post.js')), 'the lens ring passes a size of 0 by');
    assert.ok(/at && cam && !\(at\.size <= 0\)\) \{/.test(W('layers/flash.js')), 'the flash keeps its start');
    assert.ok(/ctx\.hero\.at\.size <= 0\) \? ctx\.hero\.at : null;/.test(W('layers/river.js')), 'the ripples have no centre');
    assert.ok(/st\.centreW/.test(W('worlds/grid.js')), 'the grid eases between its two centres');
    // the bullet reads `at` like the crash: the foot is sunk under the ground while the slab rises
    const wire = W('scene-wire.js');
    assert.ok(/const at = lc\?\.hero\?\.at;/.test(wire), 'the bullet and the crash read at');
    const s = kindOf({ seed: 9, ask: { form: 'pane', body: 'tinted' } });
    s.feed({ live: LIVE });
    const rec = s.layers.ctx.hero;
    const fall = [];
    const steps = probeOf(s).state.plan.steps;
    for (let i = 0; i < 9; i++) s.feed({ live: LIVE });
    // early in the rise the foot (the land light's) is far under the ground, while the centre the shots read is above it
    assert.ok(probeOf(s).U.amt.value < 0.5 && rec.at.size > 0.05);
    assert.ok(rec.at.y > rec.pos[1] + 5, 'the centre is above the sunk foot early in the rise');
    // the place never steps: through a whole run, its rest and the next appearance (another plan), no frame jumps by more
    // than the camera moved plus the glide of a plan change's offset (about 20 units over a second, so under 3 a frame)
    for (let i = 0; i < 120; i++) s.feed({ live: LIVE });
    let prev = null;
    let worst = 0;
    let plans = 0;
    let lastPlan = probeOf(s).state.plan;
    let b = 1;
    for (let frames = 0; frames < 60 * 30 * 3 && plans < 2; frames++) {
      const events = frames % 15 === 0 ? [bar(b++)] : [];
      s.feed({ live: LIVE, events });
      const now = [rec.at.x, rec.at.y, rec.at.z, s.rig.cam.x, s.rig.cam.y, s.rig.cam.z];
      if (prev) {
        const d = Math.hypot(now[0] - prev[0], now[1] - prev[1], now[2] - prev[2]);
        const c = Math.hypot(now[3] - prev[3], now[4] - prev[4], now[5] - prev[5]);
        worst = Math.max(worst, d - c);
      }
      prev = now;
      const pl = probeOf(s).state.plan;
      if (pl !== lastPlan) { plans++; lastPlan = pl; }
    }
    void steps; void fall;
    assert.ok(plans >= 1, 'the run reached another appearance');
    assert.ok(worst < 3, `the place steps by ${worst.toFixed(2)} units past the camera's move`);
    // a section and a bar start in one frame (the director pushes the beat first): the grid starts at the entry as the lens's
    const t = kindOf({ seed: 3, ask: { form: 'pane', body: 'tinted' } });
    t.feed({ live: LIVE });
    t.feed({ live: LIVE, events: [bar(1), { type: 'section', section: 'build' }] });
    assert.equal(probeOf(t).state.gridBar, 0, 'the section is read before the beat: that bar is grid bar 0');
  } finally { done(); }
});

console.log(`voidgarden-slab: ${n} passed`);
