/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// Node harness for the ribbon's dance (themes/voidgarden/layers/centre/ribbon-dance.js, ribbon-shape.js, music.js): the music brings
// the form, the figure and the drawing, the seed only breaks ties; no two songs after each other open alike; the drop throws the fan
// open; the snare's whip runs to the tail and parts the strands, the kick joins them; the band is never torn, never in the ground and
// never still while there is a beat; Calm keeps a third and no flash; any frame rate gives the same dance; the debug words.
// Run: node voidgarden-ribbon.mjs
import assert from 'node:assert/strict';
import { foursOf as scoreOf } from './fixtures/fours.mjs';
import { cases, n } from './tally.mjs';

const WEB = '../../../bins/svolderd/web/themes/voidgarden/';
const load = (path) => import(`${WEB}${path}`);
const dance = await load('layers/centre/ribbon-dance.js');
const shape = await load('layers/centre/ribbon-shape.js');
const music = await load('layers/centre/music.js');
const { debugOf } = await load('debug.js');
const { clothLight, drawnLight } = await load('layers/centre/ribbon.js');
const { words, read } = await import('./fixtures/tsl-numbers.mjs');
const { FORMS, SEG, STRANDS } = shape;

const { ok } = cases(process.argv[2]);

/** Plays `seconds` at `fps` and calls `see(d, r, t, bits)` after every frame. */
function play({
  seed = 1, seconds = 8, fps = 60, amp = 1, lights = true, ask = null, score = scoreOf(), drop = null, see = () => {},
}) {
  const d = dance.createRibbonDance(seed);
  d.ask = ask;
  const r = shape.createRibbon();
  let bar = 0;
  const frames = Math.round(seconds * fps);
  for (let i = 0; i <= frames; i++) {
    const t = i / fps;
    score.to(t * score.bps);
    if (drop !== null && t >= drop && score.drop.no === 0) { score.drop.no = 1; score.part = 'drop'; dance.ribbonDrop(d, score); }
    if (Math.floor(score.pos / 4) !== bar) { bar = Math.floor(score.pos / 4); dance.ribbonBar(d, score); }
    const bits = dance.ribbonStep(d, i === 0 ? 0 : 1 / fps, score, amp, lights);
    shape.layRibbon(r, d, d.form, i === 0 ? 0 : 1 / fps, i === 0);
    see(d, r, t, bits);
  }
  return { d, r };
}
const at = (r, k, i, out = []) => { const j = (k * SEG + i) * 3; out[0] = r.p[j]; out[1] = r.p[j + 1]; out[2] = r.p[j + 2]; return out; };
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const MOOD = {
  minor: 0.5, loud: 0.5, dense: 0.5, tempo: 0.5, bright: 0.5, bass: 0.5, hum: 0.5, tune: 0.5,
};

// --------------------------------------------------------------------------------------------- the choice
ok('the_music_brings_the_form_the_figure_and_the_drawing_and_the_seed_only_breaks_ties', () => {
  for (const [kind, table] of [['form', dance.MUSIC], ['figure', dance.FIGURES], ['look', dance.LOOKS]]) {
    const names = Object.keys(table).filter((name) => name !== 'fan');
    const came = new Set();
    for (const name of names) {
      const mood = { ...MOOD, ...table[name].by };
      const part = table[name].parts?.[0] ?? 'groove';
      const got = new Map();
      for (let seed = 0; seed < 60; seed++) {
        const one = music.choose(`t-${kind}`, table, { seed, turn: 1, heard: { mood, part }, only: (x) => x !== 'fan' });
        got.set(one, (got.get(one) ?? 0) + 1);
      }
      assert.ok(got.get(name) >= 20, `${kind} ${name}: its own music brings it, got ${JSON.stringify([...got])}`);
      assert.ok(got.size <= 4, `${kind} ${name}: one music brings few, not ${got.size}`);
      came.add(name);
    }
    assert.equal(came.size, names.length);
    // the strongest pull is the music's: opposite songs share nothing
    const of = (mood) => new Set(Array.from({ length: 60 }, (_, seed) => music.choose(`t-${kind}`, table, { seed, turn: 1, heard: { mood, part: 'groove' }, only: (x) => x !== 'fan' })));
    const soft = of({ minor: 0.9, loud: 0.1, dense: 0.1, tempo: 0.1, bright: 0.1, bass: 0.3, hum: 0.9, tune: 0.9 });
    const hard = of({ minor: 0.2, loud: 0.95, dense: 0.8, tempo: 0.9, bright: 0.8, bass: 0.9, hum: 0.1, tune: 0.2 });
    assert.deepEqual([...soft].filter((x) => hard.has(x)), [], `${kind}: a soft song and a hard one`);
  }
});

ok('no_two_songs_after_each_other_open_alike_and_the_first_dances_of_one_are_not_the_others', () => {
  let same = 0;
  let pairs = 0;
  for (let run = 0; run < 12; run++) {
    // the worst case: the same music twice
    const score = scoreOf({ mood: { ...MOOD, loud: 0.3 + run * 0.05, tempo: 0.8 - run * 0.05 } });
    let last = null;
    for (let song = 0; song < 6; song++) {
      score.songs = song;
      const d = dance.createRibbonDance(run);
      const first = [];
      dance.ribbonStep(d, 1 / 60, score, 1, true);
      first.push(`${d.form.b}`);
      const shown = { form: d.form.b, figure: d.figure, look: d.look };
      if (last) {
        pairs++;
        assert.notEqual(shown.form, last.form, `run ${run} song ${song}: the form`);
        assert.notEqual(shown.figure, last.figure, `run ${run} song ${song}: the figure`);
        assert.notEqual(shown.look, last.look, `run ${run} song ${song}: the drawing`);
        if (shown.form === last.form) same++;
      }
      for (let b = 0; b < 16; b++) dance.ribbonBar(d, score);
      last = shown;
    }
  }
  assert.ok(pairs === 60 && same === 0);
});

ok('a_song_shows_several_forms_figures_and_drawings_and_never_the_same_form_twice_in_a_row', () => {
  for (let seed = 0; seed < 8; seed++) {
    const seen = { form: [], figure: [], look: [] };
    play({
      seed, seconds: 64, fps: 30, score: scoreOf({ mood: MOOD }), see: (d) => { for (const [k, v] of [['form', d.form.b], ['figure', d.figure], ['look', d.look]]) if (seen[k].at(-1) !== v) seen[k].push(v); },
    });
    // 32 bars, a change every four
    assert.ok(seen.form.length >= 7, `seed ${seed}: ${seen.form}`);
    assert.ok(new Set(seen.form).size >= 4 && new Set(seen.figure).size >= 3 && new Set(seen.look).size >= 3, `seed ${seed}: ${JSON.stringify(seen)}`);
  }
});

// ----------------------------------------------------------------------------------------------- the hits
ok('the_drop_throws_the_fan_open_from_shut_past_its_width_and_two_bars_later_it_is_a_band_again', () => {
  const open = [];
  let gone = null;
  play({
    seconds: 9, drop: 2, see: (d, r, t) => {
      if (t >= 2 && t < 2.6) open.push([t, d.form.b, d.open]);
      if (t > 2.6 && gone === null && d.form.b !== 'fan') gone = t;
    },
  });
  assert.ok(open.every((o) => o[1] === 'fan'), 'the fan at once');
  assert.ok(open[0][2] < 0.35, `it starts shut: ${open[0]}`);
  const wide = Math.max(...open.map((o) => o[2]));
  assert.ok(wide > 1.03, `past its full width: ${wide}`);
  assert.ok(open.find((o) => o[2] > 0.95)[0] < 2.3, 'open within a third of a second');
  assert.ok(gone >= 5.9 && gone <= 8.1, `the fan stands two bars and what is left of its own: ${gone}`);
});

ok('a_second_drop_while_the_fan_still_closes_opens_it_again_and_no_two_drops_break_the_band', () => {
  for (const lead of [0, 2]) {
    for (let gap = 4; gap <= 20; gap += 0.25) {
      const score = scoreOf();
      const drops = [8 + lead, 8 + lead + gap];
      let last = null;
      play({
        seed: 7, seconds: 18, score,
        see: (d, r, t) => {
          if (score.drop.no < 2 && t * score.bps >= drops[score.drop.no]) { score.drop.no++; score.part = 'drop'; dance.ribbonDrop(d, score); assert.equal(d.form.b, 'fan'); }
          assert.notEqual(d.form.a === 'fan' && d.form.b === 'fan', true, `drops ${gap} beats apart: a change from the fan to the fan`);
          last = r.p;
        },
      });
      assert.ok(last.every(Number.isFinite), `drops ${gap} beats apart`);
    }
  }
});

ok('every_still_is_a_whole_picture_the_fan_too', () => {
  const forms = new Set();
  for (let i = 0; i < 400; i++) {
    const seed = i * 1.37 + 0.5;
    const d = dance.createRibbonDance(seed);
    const r = shape.createRibbon();
    dance.ribbonPose(d, seed);
    shape.layRibbon(r, d, d.form, 0, true);
    assert.ok(r.p.every(Number.isFinite), `the still of seed ${seed}, ${d.form.b}`);
    forms.add(d.form.b);
  }
  assert.ok(forms.has('fan') && forms.size > 5, [...forms].join(' '));
});

ok('the_snares_whip_runs_from_the_head_to_the_tail_and_is_widest_there', () => {
  const d = dance.createRibbonDance(3);
  d.ask = { form: 'snake', move: 'whip', look: 'bars' };
  const plain = shape.createRibbon();
  const hit = shape.createRibbon();
  dance.ribbonPose(d, 3);
  shape.layRibbon(plain, d, d.form, 0, true);
  const peak = (when) => {
    d.whipAt.fill(-1); d.whipBy.fill(0);
    d.whipAt[0] = when; d.whipBy[0] = 1.5; d.whipY[0] = 1;
    shape.layRibbon(hit, d, d.form, 0, true);
    let best = 0; let where = 0;
    for (let i = 0; i < SEG; i++) { const far = gap(at(plain, 2, i), at(hit, 2, i, [])); if (far > best) { best = far; where = i / (SEG - 1); } }
    return { best, where };
  };
  const a = peak(0.2); const b = peak(0.5); const c = peak(0.9);
  assert.ok(a.where < b.where && b.where < c.where, `it runs: ${a.where} ${b.where} ${c.where}`);
  assert.ok(c.best > a.best * 1.5 && c.best > 1, `wider toward the tail: ${a.best} ${c.best}`);
});

ok('the_snare_parts_the_strands_and_the_kick_joins_them', () => {
  const wide = { apart: 0, joined: 9 };
  play({
    ask: { form: 'snake', move: 'part', look: 'bars' }, seconds: 6, see: (d, r, t) => {
      if (t < 2) return;
      // how far the outer strands stand from the middle one, in the tail
      const far = gap(at(r, 0, 90), at(r, 4, 90, [])) / (8 * r.w[90]);
      const beat = (t * 2) % 2; // the kick at 0, the snare and a kick at 1
      if (beat > 1.3 && beat < 1.9) wide.apart = Math.max(wide.apart, d.split);
      if (beat > 0.6 && beat < 0.95) wide.joined = Math.min(wide.joined, d.split);
      assert.ok(Number.isFinite(far));
    },
  });
  assert.ok(wide.apart > 0.35, `the snare parts it: ${wide.apart}`);
  assert.ok(wide.joined < 0.25, `the kick joins it: ${wide.joined}`);
});

ok('a_strand_that_lies_with_the_others_touches_them_edge_to_edge', () => {
  const { r } = play({ ask: { form: 'loops', move: 'run', look: 'bars' }, seconds: 3 });
  for (let i = 4; i < SEG - 4; i += 9) {
    for (let k = 0; k < STRANDS - 1; k++) {
      const j = k * SEG + i;
      const want = r.w[j] + r.w[j + SEG];
      const far = gap(at(r, k, i), at(r, k + 1, i, []));
      assert.ok(Math.abs(far - want) < 0.06 * want, `strand ${k} at ${i}: ${far} for ${want}`);
    }
  }
});

// ------------------------------------------------------------------------------------------------ the body
ok('no_form_no_change_and_no_hit_tears_the_band_or_sends_it_into_the_ground', () => {
  for (const form of FORMS) {
    for (const move of Object.keys(dance.FIGURES)) {
      const before = [];
      play({
        ask: { form, move, look: 'bars' }, seconds: 4, fps: 30, drop: 2.5, see: (d, r, t) => {
          for (let k = 0; k < STRANDS; k++) {
            for (let i = 0; i < SEG; i++) {
              const p = at(r, k, i);
              assert.ok(p.every(Number.isFinite) && p[1] >= d.floor - 1e-4, `${form} ${move} ${t}: ${p}`);
              assert.ok(Math.abs(p[0]) < 24 && Math.abs(p[1]) < 14 && Math.abs(p[2]) < 24, `${form} ${move} ${t}: far off ${p}`);
              // (a throw stretches it for a moment)
              if (i > 0) assert.ok(gap(p, before) < (t > 2.5 && t < 3 ? 4.5 : 2.6), `${form} ${move} ${t.toFixed(2)} strand ${k} at ${i}: torn, ${gap(p, before).toFixed(2)}`);
              before[0] = p[0]; before[1] = p[1]; before[2] = p[2];
            }
          }
        },
      });
    }
  }
});

ok('it_never_stands_still_while_there_is_a_beat_and_every_form_is_its_own_picture', () => {
  const boxes = new Map();
  for (const form of FORMS) {
    let last = null;
    let least = Infinity;
    let sum = 0;
    let count = 0;
    const { r } = play({
      ask: { form, move: 'run', look: 'bars' }, seconds: 5, fps: 60, see: (d, now, t) => {
        // how far the band goes in a quarter of a second
        if (t < 1 || Math.round(t * 60) % 15) return;
        const p = Float32Array.from(now.p);
        if (last) {
          let far = 0;
          for (let i = 0; i < p.length; i += 3) far += Math.hypot(p[i] - last[i], p[i + 1] - last[i + 1], p[i + 2] - last[i + 2]);
          far /= p.length / 3;
          least = Math.min(least, far); sum += far; count++;
        }
        last = p;
      },
    });
    assert.ok(least > 0.12 && sum / count > 0.4, `${form}: a quarter of a second moves it ${least.toFixed(2)} at least, ${(sum / count).toFixed(2)} on the whole`);
    boxes.set(form, Float32Array.from(r.p));
  }
  for (const [a, pa] of boxes) {
    for (const [b, pb] of boxes) {
      if (a >= b) continue;
      let far = 0;
      for (let i = 0; i < pa.length; i += 3) far += Math.hypot(pa[i] - pb[i], pa[i + 1] - pb[i + 1], pa[i + 2] - pb[i + 2]);
      assert.ok(far / (pa.length / 3) > 1.5, `${a} and ${b} are the same picture`);
    }
  }
});

ok('a_build_winds_it_up_and_the_last_breath_makes_it_small_and_dark', () => {
  const score = scoreOf({ part: 'build' });
  const marks = {};
  play({
    ask: { form: 'coil', move: 'run', look: 'bars' }, score, seconds: 6, see: (d, r, t) => {
      score.build = Math.min(1, t / 4); score.breath = t > 5 ? Math.min(1, (t - 5) / 0.4) : 0;
      for (const [name, when] of [['start', 0.5], ['wound', 4.9], ['breath', 5.9]]) if (Math.abs(t - when) < 0.009) marks[name] = { tight: d.tight, size: d.size, dark: d.dark, wring: Math.abs(d.wring) };
    },
  });
  assert.ok(marks.wound.tight > 0.8 && marks.start.tight < 0.3, JSON.stringify(marks));
  assert.ok(marks.wound.wring > 2 && marks.breath.size < marks.wound.size && marks.breath.dark > 0.9, JSON.stringify(marks));
});

ok('calm_keeps_a_third_of_the_movement_and_no_flash_and_still_is_a_pose', () => {
  const way = (amp, lights) => {
    let far = 0;
    let light = 0;
    let last = null;
    play({
      ask: { form: 'snake', move: 'whip', look: 'bars' }, amp, lights, seconds: 6, see: (d, r) => {
        const p = at(r, 2, SEG - 10, []);
        if (last) far += gap(p, last);
        last = p;
        for (let s = 0; s <= 1; s += 0.1) light = Math.max(light, dance.heatOf(d, s));
      },
    });
    return { far, light };
  };
  const full = way(1, true);
  const calm = way(0.33, false);
  assert.ok(full.light > 0.5 && calm.light === 0, `${full.light} ${calm.light}`);
  assert.ok(calm.far < 0.5 * full.far && calm.far > 0.05 * full.far, `${calm.far} of ${full.far}`);
  const pose = (seed) => { const d = dance.createRibbonDance(seed); dance.ribbonPose(d, seed); const r = shape.createRibbon(); shape.layRibbon(r, d, d.form, 0, true); return [d.form.b, d.look, ...r.p.slice(0, 60)].join(); };
  assert.equal(pose(4), pose(4));
  assert.ok(new Set([1, 2, 3, 4, 5, 6].map(pose)).size === 6);
});

ok('any_frame_rate_gives_the_same_dance_and_the_same_frame_again_moves_nothing', () => {
  const end = (fps) => play({ ask: { form: 'loops', move: 'whip', look: 'bars' }, seconds: 3.4, fps }).r;
  const a = end(30); const b = end(120);
  let far = 0;
  for (let i = 0; i < SEG; i++) far = Math.max(far, gap(at(a, 2, i), at(b, 2, i, [])));
  assert.ok(far < 1.6, `30 and 120 frames a second end ${far.toFixed(2)} apart`);
  const { d, r } = play({ ask: { form: 'fan', move: 'sway', look: 'bars' }, seconds: 2.2 });
  const p = Float32Array.from(r.p);
  shape.layRibbon(r, d, d.form, 0);
  assert.deepEqual([...r.p], [...p]);
});

ok('the_light_runs_from_the_head_to_the_tail', () => {
  const d = dance.createRibbonDance(1);
  d.lightBy[0] = 1;
  const top = (when) => { d.lightAt[0] = when; let best = 0; let where = 0; for (let s = 0; s <= 1; s += 0.01) { const h = dance.heatOf(d, s); if (h > best) { best = h; where = s; } } return where; };
  assert.ok(Math.abs(top(0.2) - 0.2) < 0.03 && Math.abs(top(0.8) - 0.8) < 0.03);
});

// ------------------------------------------------------------------------------------------------ the words
ok('the_debug_words_hold_a_form_a_figure_and_a_drawing_and_nothing_else_is_one', () => {
  assert.deepEqual(debugOf('?vg-debug=ribbon:rose').ribbon, { form: 'rose', move: null, look: null });
  assert.deepEqual(debugOf('?vg-debug=ribbon:fan,ribbonmove:whip,ribbonlook:river').ribbon, { form: 'fan', move: 'whip', look: 'river' });
  assert.equal(debugOf('?vg-debug=centre:ribbon').ribbon, null);
  assert.deepEqual(debugOf('?vg-debug=ribbon:fan,ribbonmove:whip,ribbonlook:river').unknown, []);
  for (const word of ['ribbon:nonsense', 'ribbonmove:toString', 'ribbonlook:bow']) assert.equal(debugOf(`?vg-debug=${word}`).unknown.length, 1, word);
});

ok('its_folds_are_seen_in_any_light_a_face_in_full_sun_is_never_one_flat_colour', () => {
  for (const day of [0.1, 0.4, 0.9, 1.6, 2.6, 4]) {
    const [valley, crest] = [0.2, 0.8].map((crease) => read(clothLight(words, day, crease))[0]);
    assert.ok(crest < 1.05, `light ${day} keeps under the top: ${crest}`);
    assert.ok(crest / valley > 1.3, `light ${day} shows the folds: ${valley} ${crest}`);
  }
  const level = [0.1, 0.4, 0.9, 1.6, 2.6].map((day) => read(clothLight(words, day, 0.5))[0]);
  assert.ok(level.every((x, i) => i === 0 || x > level[i - 1] * 1.05), `more light is brighter: ${level}`);
});

ok('what_is_drawn_on_it_lies_in_its_folds_and_the_loudest_sound_is_no_flat_light', () => {
  for (const drawn of [0.2, 0.6, 1.2, 2.5, 4]) {
    const [valley, crest] = [0.2, 0.8].map((crease) => read(drawnLight(words, drawn, crease))[0]);
    assert.ok(crest < 1.3 && crest / valley > 1.25, `drawn ${drawn}: ${valley} ${crest}`);
  }
  const level = [0.1, 0.3, 0.6, 1, 1.5].map((drawn) => read(drawnLight(words, drawn, 0.5))[0]);
  assert.ok(level.every((x, i) => i === 0 || x > level[i - 1] * 1.12), `a louder band is brighter: ${level}`);
});

console.log(`voidgarden-ribbon: ${n} passed`);
