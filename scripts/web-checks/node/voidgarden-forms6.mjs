/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// The great lute and the clock tower in plain node: the forms of each and what in the music brings and measures them (themes/voidgarden/proto/
// lute-forms.js, tower-forms.js), and both places flown in the page's own runtime through every form and every change from one into another
// (meeting.js): what is drawn when, the frame a closed place ends in, the way kept clear, a change that runs back, the bar it ends on, Still and Calm.
//   node voidgarden-forms6.mjs [word ...]      (the cases whose names hold one of the words; all with none, about two minutes)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const VG = new URL('../../../bins/svolderd/web/themes/voidgarden/', import.meta.url).href;
const words = process.argv.slice(2);
let n = 0;
const ok = async (name, fn) => {
  if (words.length > 0 && !words.some((w) => name.includes(w))) return;
  const at = performance.now();
  await fn();
  n++;
  console.log('ok', name, `${((performance.now() - at) / 1000).toFixed(1)} s`);
};
const { sceneOf } = await import('./fixtures/kind-scene.mjs');
const scene = await sceneOf('instrument', 3);
const { part, playRhythm, songOf } = await import('./fixtures/rhythm-songs.mjs');
const { music, seedsOf } = await import('./fixtures/forms-of.mjs');
const { createScore } = await import(`${VG}proto/score.js`);
const { DROP } = await import(`${VG}vj/drop-room.js`);
const { pairOf } = await import(`${VG}proto/forms.js`);
const { MEASURES, moodFor, moodOf } = await import(`${VG}proto/mood.js`);
const { dealt } = await import(`${VG}proto/roles.js`);
const { TUBE_SHOTS } = await import(`${VG}motion.js`);
const PLACES = { instrument: await import(`${VG}proto/lute-forms.js`), machine: await import(`${VG}proto/tower-forms.js`) };
const KINDS = { instrument: (await import(`${VG}proto/kind-instrument.js`)).default, machine: (await import(`${VG}proto/kind-machine.js`)).default };
/** Today's form of each place, and the forms that have walls all round: these end in a frame. */
const FIRST = { instrument: 'lute', machine: 'hall' };
const CLOSED = { instrument: ['lute', 'viol'], machine: ['hall', 'bells', 'apart'] };
const NAMES = { instrument: 'lute', machine: 'tower' };

const seeds = (count) => seedsOf(count, 100000);

// ------------------------------------------------------------------ the forms and the music
/** Plain songs nobody chose: how fast, how loud, how full, with chords or without, deep or not, out of a row of numbers. */
function madeUp(count, from) {
  let h = from;
  const r = () => { h = (Math.imul(h, 1103515245) + 12345) >>> 0; return ((h >>> 8) & 0xffff) / 65536; };
  const pick = (list) => list[Math.floor(r() * list.length)];
  const KICK = ['x...x...x...x...', 'x.......x.......', 'x..x..x...x..x..', 'x.....x...x.....', '................'];
  const SNARE = ['....x.......x...', '........x.......', '....x..x.x..x..x', '................'];
  const HAT = ['..x...x...x...x.', 'x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx', '................'];
  const CHORDS = [null, [[0, 4, 7], [5, 9, 0], [7, 11, 2], [0, 4, 7]], [[0, 3, 7], [5, 8, 0], [7, 10, 2], [0, 3, 7]], [[2, 5, 9], [2, 5, 9], [0, 4, 7], [10, 2, 5]]];
  return Array.from({ length: count }, (_, i) => {
    const loud = 0.04 + 0.24 * r();
    const beat = { kick: pick(KICK), snare: pick(SNARE), hat: pick(HAT) };
    const chords = pick(CHORDS);
    const deep = pick([0, 8, 16, 26]);
    return songOf({ bpm: Math.round(68 + 108 * r()), parts: [part('a', 17, loud, { ...beat, ...(chords ? { chords } : {}), ...(deep ? { deep } : {}) })] }, `made ${i}`);
  });
}

for (const [place, { FORMS, SIZES, sizesOf }] of Object.entries(PLACES)) {
  const kind = { name: place, forms: FORMS };
  const all = Object.keys(FORMS);
  await ok(`${NAMES[place]}_with_nothing_heard_every_form_begins_about_as_often`, () => {
    assert.equal(all.length, place === 'instrument' ? 3 : 4);
    assert.equal(all[0], FIRST[place]);
    const begins = Object.fromEntries(all.map((word) => [word, 0]));
    const becomes = { ...begins };
    for (const seed of seeds(3000)) {
      const { names: [a, b] } = pairOf(kind, seed, moodOf(null, seed));
      assert.notEqual(a, b, 'a visit goes over to another form');
      begins[a]++;
      becomes[b]++;
    }
    for (const word of all) {
      const [x, y] = [begins[word] / 30, becomes[word] / 30];
      // (an even share is a hundred over how many there are)
      assert.ok(x >= 68 / all.length && x <= 132 / all.length, `${word} begins ${x.toFixed(0)} % of the visits`);
      assert.ok(y >= 40 / all.length && y <= 160 / all.length, `${y.toFixed(0)} % of the visits become ${word}`);
    }
  });

  await ok(`${NAMES[place]}_the_music_a_form_is_for_brings_it`, () => {
    for (const [word, { by }] of Object.entries(FORMS)) {
      assert.ok(Object.keys(by).length >= 2, `${word} goes by two measures`);
      for (const measure of Object.keys(by)) assert.ok(MEASURES.includes(measure), `${measure} is a measure of the music`);
      const won = seeds(200).filter((seed) => pairOf(kind, seed, music(by, seed)).names[0] === word).length;
      assert.equal(won, 200, `${word} begins ${won} of 200 visits to its own music`);
    }
  });

  await ok(`${NAMES[place]}_the_sizes_are_the_song_s`, () => {
    for (const [name, [, , by]] of Object.entries(SIZES)) {
      assert.ok(MEASURES.includes(by), `${by} is a measure of the music`);
      const [low, high] = [sizesOf(music({ [by]: 0.05 })), sizesOf(music({ [by]: 0.95 }))];
      for (const other of Object.keys(SIZES)) {
        const same = JSON.stringify(low[other]) === JSON.stringify(high[other]);
        assert.equal(same, SIZES[other][2] !== by, `${other} ${same ? 'stays as it is' : 'moves'} with ${by}, which sets ${name}`);
      }
    }
  });
}

await ok('a_place_does_not_begin_in_the_same_form_twice_running_where_another_fits_nearly_as_well', async () => {
  const { TURN, fitOf } = await import(`${VG}proto/forms.js`);
  let [again, near] = [0, 0];
  for (const [place, { FORMS }] of Object.entries(PLACES)) {
    const kind = { name: place, forms: FORMS };
    for (const seed of seeds(300)) {
      const mood = moodOf(null, seed);
      const first = pairOf(kind, seed, mood, null).names[0];
      const next = pairOf(kind, seed, mood, null, first).names[0];
      const best = fitOf(FORMS[first].by, mood);
      const others = Object.keys(FORMS).filter((w) => w !== first && fitOf(FORMS[w].by, mood) >= (1 - TURN.again) * best);
      if (others.length > 0) { near++; assert.ok(others.includes(next), `${first} again, though ${others} fit: ${next}`); } else { again++; assert.equal(next, first, 'nothing else fits'); }
    }
  }
  assert.ok(near > 100 && again > 100, `${near} moods had another, ${again} had none`);
  // the score remembers it until another song begins, and a visit asked for again is answered as before
  const Q = createScore();
  assert.equal(Q.before('lute', 1), null);
  Q.been('lute', 1, 'wires');
  assert.deepEqual([Q.before('lute', 1), Q.before('lute', 2), Q.before('tower', 2)], [null, 'wires', null]);
  Q.been('lute', 2, 'viol');
  Q.been('lute', 2, 'viol');
  assert.deepEqual([Q.before('lute', 2), Q.before('lute', 3)], ['wires', 'viol']);
  Q.step({ dt: 0.1, u: { time: 1, loud: 0.5, light: 1 }, director: { trackFade: true }, events: [] });
  assert.equal(Q.before('lute', 3), null, 'another song: nothing is remembered');
});

await ok('over_made_up_songs_every_form_is_reached_and_none_takes_all', () => {
  const heard = [];
  for (const song of madeUp(36, 60601)) {
    const Q = createScore();
    playRhythm(song, {
      each({ t, dt, V, rhythm, events, values, raw, director, harmony }) {
        Q.step({ dt, u: { time: t, loud: values.loud, light: 1 }, director, vj: V, rhythm: rhythm.out, events, cues: {}, live: { raw, harmony } });
      },
    });
    if (Q.heard.sure >= 1) heard.push({ ...Q.heard });
  }
  assert.ok(heard.length >= 18, `${heard.length} songs were heard`);
  for (const [place, { FORMS }] of Object.entries(PLACES)) {
    const begins = Object.fromEntries(Object.keys(FORMS).map((word) => [word, 0]));
    let visits = 0;
    for (const mood of heard) for (const seed of seeds(16)) { begins[pairOf({ name: place, forms: FORMS }, seed, moodFor({}, mood, seed)).names[0]]++; visits++; }
    const parts = Object.entries(begins).map(([word, k]) => [word, (100 * k) / visits]);
    console.log(`   ${NAMES[place]}: ${parts.map(([word, k]) => `${word} ${k.toFixed(0)} %`).join(', ')} of the visits to ${heard.length} songs`);
    for (const [word, k] of parts) assert.ok(k > 8 && k < 50, `${word} begins ${k.toFixed(0)} % of the visits`);
  }
});

// ------------------------------------------------------------------ the places flown
/** The form asked for and how far the visit has gone over, in place of the song's own. */
const asked = { names: null, form: 0, mood: null };
for (const kind of Object.values(KINDS)) {
  const { build } = kind;
  kind.build = (kit, seed, random, names, mood) => {
    const made = build.call(kind, kit, seed, random, asked.names ?? names, asked.mood ?? mood);
    const { update } = made;
    if (asked.names) made.update = (s, k) => { s.form = asked.form; s.far = 1; update.call(made, s, k); };
    return made;
  };
}
await (await import(`${VG}proto/places.js`)).loadPlaces();
const visit = (place, names, seed, shot = null) => {
  asked.names = names;
  asked.form = 0;
  scene.force = shot ? { shot } : null;
  scene.build(seed, place);
  return scene.worlds.module.probe();
};
const inRoom = (s) => [s.x - s.path(s.z) - s.axisX, s.y - s.axisY, s.z];

for (const [place, { FORMS }] of Object.entries(PLACES)) {
  const all = Object.keys(FORMS);

  await ok(`${NAMES[place]}_nothing_stands_in_the_camera_s_way_in_any_form`, () => {
    let looks = 0;
    all.forEach((word, w) => {
      for (let k = 0; k < 14; k++) {
        const seed = k * 13 + w * 5 + 1;
        const shot = TUBE_SHOTS[(k + w * 3) % TUBE_SHOTS.length];
        const { s, made } = visit(place, [word, word], seed, shot);
        assert.equal(made.meeting.both, false);
        scene.fly(8, {
          dt: 1 / 20,
          each: (rig, t) => {
            if (t < 0.6) return; // (the rig finds the way in its first steps)
            const at = inRoom(s);
            looks++;
            assert.ok(!made.solid(...at), `${word}, seed ${seed}, ${shot} at ${t.toFixed(1)} s: the camera is clear (${at.map((v) => v.toFixed(1))})`);
          },
        });
        // (and there is something to run into)
        assert.ok(made.solid(60, 0, s.z) || made.solid(0, -60, s.z) || made.solid(0, 60, s.z), `${word} has walls, a floor or a roof`);
      }
    });
    assert.ok(looks > 1750 * all.length, `${looks} looks`);
  });

  await ok(`${NAMES[place]}_made_ahead_it_is_compiled_whole_and_still_drawn_one_thing_at_a_time`, () => {
    const [a, b] = all;
    const { made } = visit(place, [a, b], 9);
    const { ctx } = scene;
    const drawn = () => made.objects.filter((o) => o.visible && o.count !== 0).map((o) => o.uuid);
    // the twin, compiled off the screen: everything it has is there to be compiled
    ctx.live = true;
    scene.fly(0.1, { dt: 1 / 20 });
    assert.ok(made.objects.every((o) => o.visible), 'made ahead, what is not to be seen yet is compiled with it');
    ctx.live = false;
    scene.fly(0.05, { dt: 1 / 20 });
    const firsts = new Set(drawn());
    const early = new Set();
    scene.fly(9.5, { dt: 1 / 20, each: () => { for (const id of drawn()) if (!firsts.has(id)) early.add(id); } });
    assert.ok(early.size > 3, `what was compiled ahead is still drawn once before the change (${early.size} things)`);
    assert.ok(made.objects.every((o) => firsts.has(o.uuid) || early.has(o.uuid) || o.count === 0), 'every one of them');
  });

  await ok(`${NAMES[place]}_one_form_becomes_the_other_and_back_as_it_came`, () => {
    let k = 0;
    const own = (mesh) => mesh.name.replace(/^kind-/, '');
    for (const a of all) for (const b of all) {
      if (a === b) continue;
      const { s, made } = visit(place, [a, b], k * 7 + 2, TUBE_SHOTS[k++ % TUBE_SHOTS.length]);
      const { meeting } = made;
      const mouths = made.objects.filter((o) => own(o).startsWith('mouth-'));
      const wanted = [...(CLOSED[place].includes(a) ? ['mouth-first'] : []), ...(CLOSED[place].includes(b) ? ['mouth-second'] : [])];
      assert.deepEqual(mouths.map(own).sort(), wanted, `${a} to ${b}: what has walls ends in a frame`);
      const names = made.objects.map(own);
      assert.equal(new Set(names).size, names.length, `${a} to ${b}: each body has a name of its own (${names.filter((name, i) => names.indexOf(name) !== i)})`);
      const drawn = () => made.objects.filter((o) => o.visible && o.count !== 0).map((o) => o.uuid);
      // which things are whose: those of the first alone at the beginning, those of the second alone at the end
      scene.fly(0.05, { dt: 1 / 20 });
      const firsts = new Set(drawn());
      // the second is not there for five seconds; then each of its things is drawn once, one at a time, before a change may come
      const early = new Set();
      scene.fly(9.5, {
        dt: 1 / 20,
        each: (rig, t) => {
          const more = drawn().filter((id) => !firsts.has(id));
          assert.ok(more.length <= (t < 4.9 ? 0 : 1), `${a} to ${b}: ${more.length} things more are drawn at ${t.toFixed(1)} s`);
          for (const id of more) early.add(id);
        },
      });
      assert.ok(made.objects.every((o) => firsts.has(o.uuid) || early.has(o.uuid) || o.count === 0), `${a} to ${b}: everything has been drawn before the change`);
      assert.deepEqual(new Set(drawn()), firsts);
      const shared = new Set();
      let near = -Infinity;
      const went = [];
      scene.fly(6, {
        dt: 1 / 20,
        each: (rig, t) => {
          asked.form = Math.min(1, went.length / 100);
          went.push(0);
          const at = inRoom(s);
          assert.ok(!made.solid(...at), `${a} to ${b}, form ${s.form.toFixed(2)}: the camera is clear (${at.map((v) => v.toFixed(1))}, front ${(meeting.front.value - s.z).toFixed(1)})`);
          if (s.form > 0 && s.form < 1) {
            assert.ok(meeting.front.value - s.ref > near, 'the second form comes nearer all the time');
            near = meeting.front.value - s.ref;
          }
        },
      });
      assert.equal(s.form, 1);
      assert.ok(near > 0 && near < 12, `the front is by the flight as the change is whole (${near.toFixed(1)})`);
      const seconds = new Set(drawn());
      for (const id of seconds) if (firsts.has(id)) shared.add(id);
      assert.equal(shared.size, 1, `${a} to ${b}: before the change one form is drawn, after it the other, the air behind them always (${shared.size} are drawn in both)`);
      assert.ok(firsts.size > 3 && seconds.size > 3);
      // on the way both, and the frames; the same at the same place whichever way it is going
      const look = (form) => { asked.form = form; scene.fly(0.05, { dt: 1 / 20 }); return { on: drawn().sort(), front: meeting.front.value - s.ref, dens: made.meeting.share(b) }; };
      const up = [0.25, 0.5, 0.75].map(look);
      const back = [0.75, 0.5, 0.25].map(look).reverse();
      const still = (id) => { const o = made.objects.find((x) => x.uuid === id); return /mouth-|^kind-dome/.test(o.name) || firsts.has(id) || seconds.has(id); };
      up.forEach((row, i) => {
        assert.ok(Math.abs(row.front - back[i].front) < 1e-6 && row.dens === back[i].dens, 'a change that runs back is where it was');
        assert.deepEqual(row.on.filter(still), back[i].on.filter(still));
        for (const mesh of mouths) assert.ok(row.on.includes(mesh.uuid), 'the frames are there while it goes over');
      });
      look(0);
      for (const id of seconds) if (!shared.has(id)) assert.ok(!drawn().includes(id), `${a} to ${b}: back at its beginning nothing of the second is drawn`);
      for (const mesh of mouths) assert.ok(!mesh.visible, 'nor a frame');
    }
  });
}

await ok('a_closed_place_s_frame_is_whole_and_goes_round_its_opening', async () => {
  const { createSoftGl } = await import('./fixtures/soft-gl.mjs');
  const { T, S, ctx } = scene;
  const gl = createSoftGl({ T, S, width: 64, height: 36 });
  for (const [place, list] of Object.entries(CLOSED)) for (const word of list) {
    const open = Object.keys(PLACES[place].FORMS).find((other) => !list.includes(other));
    for (const names of [[word, open], [open, word]]) {
      const { s, made } = visit(place, names, 11);
      scene.fly(0.5);
      asked.form = 0.8;
      scene.fly(0.1);
      const mesh = made.objects.find((o) => /mouth-/.test(o.name));
      ctx.camera.updateMatrixWorld(true);
      const V = gl.vertices(mesh, ctx.camera, ctx.scene);
      const vary = V.prog.vs.outs.find((o) => /mouthAt$/.test(o.name));
      const z0 = made.meeting.front.value;
      let round = 0;
      let before = null;
      let inner = Infinity;
      for (let i = 0; i < V.n; i++) {
        const o = i * V.stride + 4 + vary.at;
        const [x, y, z] = [V.out[o], V.out[o + 1], V.out[o + 2]];
        assert.ok(Number.isFinite(x + y + z), `${names.join(' to ')}: every corner of the frame has a place`);
        assert.ok(Math.abs(z - z0) < 9, `${names.join(' to ')}: it stands where the two meet (${(z - z0).toFixed(1)})`);
        const [rx, ry] = [x - s.path(z) - s.axisX, y - s.axisY];
        inner = Math.min(inner, Math.hypot(rx, ry));
        const a = Math.atan2(ry, rx);
        // (once along each piece of the loop: the corner at the lip)
        if (i % 23 === 0) { if (before !== null) round += Math.atan2(Math.sin(a - before), Math.cos(a - before)); before = a; }
      }
      assert.ok(Math.abs(round) > 5.2 && Math.abs(round) < 6.6, `${names.join(' to ')}: once round the way (${round.toFixed(2)})`);
      assert.ok(inner > 8.5, `${names.join(' to ')}: the flight goes through (${inner.toFixed(1)})`);
    }
  }
});

const BEAT = { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.' };
const SONG = songOf({ bpm: 126, parts: [part('verse', 16, 0.12, BEAT), part('break', 8, 0.05, {}), part('chorus', 20, 0.3, { ...BEAT, hat: 'xxxxxxxxxxxxxxxx' })] }, 'forms6');
/** The place through the whole song: the bars in which its visit begins to go over and is whole, and how many of its things were drawn at most. */
function through(place, level) {
  const { s, made } = visit(place, null, 5);
  const { ctx, worlds } = scene;
  assert.ok(made.meeting.both);
  scene.fly(0.1);
  ctx.score.reset();
  ctx.score.visit(true, 5);
  const base = scene.frame;
  const cam = { ...base.cam };
  const beatS = 60 / SONG.bpm;
  const out = { begun: null, whole: null, stood: 0, second: false, acts: new Set() };
  playRhythm(SONG, {
    level,
    each({ t, dt, V, rhythm, events, values, raw, director, harmony }) {
      cam.z -= 9 * dt;
      worlds.update({ ...base, cam, dt, u: { ...base.u, time: t, loud: values.loud, light: level }, director, vj: V, rhythm: rhythm.out, events, cues: {}, live: { raw, harmony, bins: base.live.bins }, camera: ctx.camera, caps: ctx.caps });
      if (s.form > 0) out.begun ??= t / beatS / 4;
      if (s.form >= 1) out.whole ??= t / beatS / 4;
      // (it stands still for a drop's first beats)
      if (out.begun !== null && out.whole === null && ctx.score.drop.on && ctx.score.fell.beat < DROP.form) out.stood += dt / beatS / 4;
      if (made.meeting.share(made.meeting.second) > 0) out.second = true;
      out.acts.add(ctx.score.part);
    },
  });
  return out;
}

await ok('a_change_ends_on_a_bar_s_one', () => {
  for (const place of Object.keys(PLACES)) {
    const { begun, whole, stood, second } = through(place, 1);
    assert.ok(begun !== null && whole !== null && second, `${place}: the visit goes over (${begun}, ${whole})`);
    assert.ok(begun > 7.9, `not before the place has stood for eight bars (${begun.toFixed(2)})`);
    assert.ok(Math.abs(whole - Math.round(whole)) < 0.03, `${place}: whole on a bar's one (${whole.toFixed(3)})`);
    assert.ok(Math.abs(whole - begun - stood - 4) < 0.6, `${place}: in four bars (${(whole - begun - stood).toFixed(2)})`);
  }
});

await ok('a_place_s_next_visit_in_the_song_hears_of_the_last_one', () => {
  const { ctx, worlds } = scene;
  asked.names = null;
  scene.force = null;
  let changed = 0;
  for (const [place, { FORMS }] of Object.entries(PLACES)) {
    ctx.score.reset();
    let before = null;
    for (let k = 0; k < 24; k++) {
      const seed = 100 + 7 * k;
      const mood = moodOf(ctx.score, seed);
      const pure = pairOf({ name: place, forms: FORMS }, seed, mood, null).names;
      const due = pairOf({ name: place, forms: FORMS }, seed, mood, null, before).names;
      scene.build(seed, place);
      const { first, second } = worlds.module.probe().made.meeting;
      assert.deepEqual([first, second], due, `${place}, visit ${k}: by the music and what was last`);
      assert.deepEqual(worlds.formsOf(seed), due, 'and asked again it is the same');
      if (first !== pure[0]) changed++;
      before = first;
    }
  }
  assert.ok(changed > 3, `${changed} visits began otherwise than the music alone would have`);
});

await ok('at_still_no_form_goes_over_and_calm_takes_twice_the_bars', () => {
  for (const place of Object.keys(PLACES)) {
    const still = through(place, 0);
    assert.ok(still.begun === null && !still.second, `${place}: at Still the visit stays in its first form`);
    assert.deepEqual([...still.acts], ['quiet'], 'and nothing plays');
    const calm = through(place, 0.5);
    assert.ok(calm.begun !== null && calm.whole !== null && Math.abs(calm.whole - calm.begun - calm.stood - 8) < 0.6, `${place}: in eight bars at Calm (${calm.begun}, ${calm.whole}, of them ${calm.stood.toFixed(2)} at a drop)`);
  }
});

await ok('what_is_high_and_what_is_low_stand_far_apart_and_the_enamel_off_the_sky', () => {
  let h = 5;
  const r = () => { h = (Math.imul(h, 1103515245) + 12345) >>> 0; return ((h >>> 8) & 0xffff) / 65536; };
  const gap = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  let [sky, gold] = [0, 0];
  for (let i = 0; i < 2000; i++) {
    const p = dealt([r() * 360, r() * 360, r() * 360], { deal: r(), ways: ['evening', 'night'], at: r(), wood: 80, clear: true });
    assert.ok(gap(p.high, p.low) >= 69, `high ${p.high.toFixed()} and low ${p.low.toFixed()}`);
    if (gap(p.other, p.high) < 45) sky++;
    if (gap(p.other, 80) < 40) gold++;
  }
  assert.ok(sky < 100 && gold < 160, `of 2000 sets ${sky} have the enamel in the sky's colour, ${gold} in the gold's`);
});

await ok('a_chord_turns_the_colours_and_no_role_ice_or_snow_jumps', async () => {
  const { T } = scene;
  const { createRoles } = await import(`${VG}proto/roles.js`);
  const { createIce, createSnow } = await import(`${VG}proto/shades.js`);
  // (a uniform that only keeps its value and what a drawing would call)
  const made = [];
  const S = { uniform: (value) => { const node = { value, onRenderUpdate(fn) { node.draw = fn; return node; } }; made.push(node); return node; } };
  const u = Object.fromEntries(['colA', 'colB', 'colAccent'].map((name) => [name, { value: new T.Color() }]));
  const kit = { S, T, u };
  const roles = createRoles(kit, { deal: 0.3 });
  const ice = createIce(kit, () => u.colB.value, () => u.colAccent.value);
  const snow = createSnow(kit, () => u.colA.value, () => [u.colB.value, u.colAccent.value]);
  const shown = () => made.filter((node) => node.value).map((node) => (node.value.isColor ? node.value.toArray() : [node.value.x, node.value.y, node.value.z]));
  // (of one node's colour, the share of itself that it goes: the ices and the snow are a few times as bright as they are shown)
  const gone = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i]))) / Math.max(1, ...a.map(Math.abs), ...b.map(Math.abs));
  const BASE = [[0.02, 0.9, 0.55], [0.36, 0.8, 0.5], [0.7, 0.85, 0.6]];
  const turn = (by) => ['colA', 'colB', 'colAccent'].forEach((name, i) => u[name].value.setHSL((BASE[i][0] + by) % 1, BASE[i][1], BASE[i][2]));
  const DT = 1 / 30;
  const frame = () => {
    roles.step(DT);
    ice.step?.(DT);
    snow.step?.(DT);
    for (const node of made) node.draw?.();
  };
  turn(0);
  frame();
  let [before, most, moved] = [shown(), 0, 0];
  // twelve chords, a third of the wheel and back and on: each comes within a beat and is held for a bar
  let at = 0;
  for (let chord = 0; chord < 12; chord++) {
    const by = [0.31, -0.17, 0.44][chord % 3];
    for (let f = 0; f < 60; f++) {
      turn(at + by * Math.min(1, (f + 1) / 15));
      frame();
      const now = shown();
      now.forEach((v, i) => { most = Math.max(most, gone(v, before[i])); moved += gone(v, before[i]); });
      before = now;
    }
    at += by;
  }
  assert.ok(moved > 5, `the colours did turn (${moved.toFixed(0)})`);
  assert.ok(most < 0.2, `no number of theirs goes more than ${most.toFixed(2)} of itself in a frame`);
  // and once it has stopped they are where a fresh set would be
  for (let f = 0; f < 120; f++) frame();
  const rest = shown();
  roles.rest?.();
  ice.rest?.();
  snow.rest?.();
  frame();
  shown().forEach((v, i) => assert.ok(gone(v, rest[i]) < 0.01, `it arrives (${v} against ${rest[i]})`));
});

await ok('the_music_decides_the_hour_the_key_and_what_is_weathered', async () => {
  const { byMusic } = await import(`${VG}proto/roles.js`);
  const { planOf: stairs } = await import(`${VG}proto/stairs-forms.js`);
  const { planOf: pipes } = await import(`${VG}proto/pipes-forms.js`);
  const { land: waves } = await import(`${VG}proto/waves.js`);
  const { mulberry } = await import(`${VG}rng.js`);
  // by one seed after another: what the music says stands, and the seed only shifts it
  const of = (more, what) => seeds(40).map((seed) => what(mulberry(Math.floor(seed * 1000) + 1), music(more, seed)));
  const apart = (measure, what, name, way = 1) => {
    const [low, high] = [of({ [measure]: 0.05 }, what), of({ [measure]: 0.95 }, what)];
    assert.ok(Math.max(...low.map((v) => v * way)) < Math.min(...high.map((v) => v * way)), `${name} goes by ${measure}`);
  };
  apart('bright', (r, mood) => byMusic(mood, r(), r()).at, 'the hour');
  apart('minor', (r, mood) => byMusic(mood, r(), r()).lean, 'who gets which colour', -1);
  apart('minor', (r, mood) => stairs(r, null, mood).warm, 'how warm the stairs\' stone is', -1);
  apart('dense', (r, mood) => stairs(r, null, mood).milk, 'how milky their water is');
  apart('dense', (r, mood) => pipes(r, null, mood).rust, 'the rust of the pipes');
  apart('dense', (r, mood) => waves.plan(Math.floor(r() * 1e6), () => 0, r, null, mood).foam, 'the foam of the waves');
  // and in the places: a dull song has the darkest of a form's hours, a bright one the lightest, whatever the seed
  const order = ['night', 'evening', 'morning'];
  for (const [place, words] of [['instrument', ['viol', 'wires']], ['machine', ['bells', 'apart']]]) for (const word of words) {
    const hours = [0.02, 0.98].map((bright) => seeds(4).map((seed) => {
      asked.mood = music({ bright }, seed);
      const { made } = visit(place, [word, word], seed);
      return order.indexOf(made.of[word].roles.plan.way);
    }));
    asked.mood = null;
    assert.equal(new Set(hours[0]).size, 1, `${word}: one hour to a dull song (${hours[0]})`);
    assert.equal(new Set(hours[1]).size, 1, `${word}: one hour to a bright one (${hours[1]})`);
    assert.ok(hours[1][0] > hours[0][0], `${word}: the bright one's is the lighter (${order[hours[0][0]]}, ${order[hours[1][0]]})`);
  }
});

// the lists of hours a form chooses from: one that names an hour twice on purpose gives it two shares
const LISTS = { 'three hours, one twice': ['night', 'evening', 'evening', 'morning'], 'two hours, one twice': ['night', 'night', 'evening'], 'two hours': ['evening', 'morning'], 'three hours': ['night', 'evening', 'morning'] };
await ok('over_many_songs_in_a_row_no_hour_takes_far_more_than_its_share_of_the_list', async () => {
  const { byMusic } = await import(`${VG}proto/roles.js`);
  const { createUsual } = await import(`${VG}proto/mood.js`);
  const { mulberry } = await import(`${VG}rng.js`);
  const heard = madeUp(200, 60601).map((tune) => {
    const Q = createScore();
    playRhythm(tune, {
      each({ t, dt, V, rhythm, events, values, raw, director, harmony }) {
        Q.step({ dt, u: { time: t, loud: values.loud, light: 1 }, director, vj: V, rhythm: rhythm.out, events, cues: {}, live: { raw, harmony } });
      },
    });
    return Q.heard.sure >= 1 ? { ...Q.heard } : null;
  }).filter(Boolean);
  assert.ok(heard.length >= 100, `${heard.length} songs were heard`);
  const narrow = mulberry(5);
  const kinds = {
    'made-up songs': heard,
    'a narrow kind of music': Array.from({ length: 200 }, () => ({ bright: 0.35 + 0.1 * narrow() })),
  };
  for (const [kind, songs] of Object.entries(kinds)) for (const [what, ways] of Object.entries(LISTS)) {
    const [usual, own] = [createUsual(), mulberry(9)];
    const count = {};
    songs.forEach(({ bright }, seed) => {
      const mood = music({ bright }, seed);
      mood.usual = usual.of(seed);
      const { way } = dealt([0, 120, 240], { ...byMusic(mood, own(), own()), ways });
      count[way] = (count[way] ?? 0) + 1 / songs.length;
      usual.heard(seed, mood);
    });
    for (const [way, share] of Object.entries(count)) {
      const even = ways.filter((w) => w === way).length / ways.length;
      assert.ok(share <= 1.4 * even, `${kind}, ${what}: ${way} has ${(100 * share).toFixed(0)} % of the songs, its share being ${(100 * even).toFixed(0)} %`);
    }
  }
});

await ok('a_brighter_song_than_the_one_before_gets_a_brighter_hour', async () => {
  const { byMusic } = await import(`${VG}proto/roles.js`);
  const { createUsual, usual: page } = await import(`${VG}proto/mood.js`);
  const order = ['night', 'evening', 'morning'];
  // after thirty songs of one kind, a clearly darker one of it and then a clearly brighter one
  for (const [from, width] of [[0.35, 0.1], [0.7, 0.2], [0.05, 0.3]]) for (const ways of Object.values(LISTS)) {
    const usual = createUsual();
    const hour = (bright, seed, b) => {
      const mood = music({ bright }, seed);
      mood.usual = usual.of(seed);
      const { way } = dealt([0, 120, 240], { ...byMusic(mood, 0.5, b), ways });
      usual.heard(seed, mood);
      return order.indexOf(way);
    };
    for (let seed = 0; seed < 30; seed++) hour(from + (width * ((seed * 7) % 30)) / 30, seed, 0.5);
    const darker = hour(from, 30, 1);
    const brighter = hour(from + width, 31, 0);
    assert.ok(brighter > darker, `songs of ${from} to ${from + width}, ${ways}: ${order[darker]} then ${order[brighter]}`);
  }
  // and a place that is built tells the page what it heard
  const before = page.of(-1).mid;
  asked.names = null;
  scene.ctx.score = createScore();
  Object.assign(scene.ctx.score.heard, Object.fromEntries(MEASURES.map((name) => [name, 0.5])), { sure: 1, key: 1, bright: 0.95 });
  try {
    for (const seed of seeds(12)) scene.build(seed + 0.5, 'instrument');
  } finally {
    delete scene.ctx.score;
  }
  assert.ok(page.of(-1).mid > before + 0.08, `the page's usual brightness is ${page.of(-1).mid.toFixed(2)} after twelve bright songs, ${before.toFixed(2)} before`);
});

await ok('one_place_that_does_not_load_leaves_the_others', () => {
  // (in a process of its own: the second land's code is refused as it is fetched)
  const hook = 'export const load = (url, context, next) => { if (url.endsWith("/proto/pipes.js")) throw new Error("gone"); return next(url, context); };';
  const script = `import { register } from 'node:module';
    register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hook)}`)});
    const { PLACES, loadPlaces, placesReady } = await import(${JSON.stringify(`${VG}proto/places.js`)});
    let found = 0;
    await loadPlaces(() => found++, null);
    console.log(JSON.stringify({ all: Object.keys(PLACES), ready: placesReady(), found }));`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 120000 });
  assert.equal(run.status, 0, run.stderr);
  const { all, ready, found } = JSON.parse(run.stdout.trim().split('\n').at(-1));
  assert.ok(all.includes('pipes') && all.indexOf('pipes') < all.length - 1, 'there are places after it');
  assert.deepEqual(ready, all.filter((name) => name !== 'pipes'));
  assert.equal(found, ready.length);
});

await ok('a_place_that_did_not_load_is_asked_for_again_by_itself_and_not_for_ever', () => {
  // (in a process of its own, the minutes made short: one land's code is refused, for the first times it is asked for or every time)
  const tried = (times) => {
    const hook = `let n = 0; export const load = (url, context, next) => { if (/[/]proto[/]pipes[.]js/.test(url)) { process._rawDebug('asked ' + url.split('/').at(-1)); if (n++ < ${times}) throw new Error("gone"); } return next(url, context); };`;
    const script = `import { register } from 'node:module';
      register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hook)}`)});
      const { AGAIN, makePlace, loadPlaces, placesReady } = await import(${JSON.stringify(`${VG}proto/places.js`)});
      let found = 0;
      await loadPlaces(() => found++, null, AGAIN.map(() => 0.002));
      const first = found;
      for (let i = 0; i < 40 && !placesReady().includes('pipes'); i++) await new Promise((done) => { setTimeout(done, 50); });
      console.log(JSON.stringify({ first, found, land: makePlace('pipes')?.name ?? null, most: AGAIN.length }));`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 120000 });
    assert.equal(run.status, 0, run.stderr);
    return { ...JSON.parse(run.stdout.trim().split('\n').at(-1)), asked: run.stderr.split('\n').filter((line) => line.startsWith('asked ')) };
  };
  const late = tried(2);
  assert.deepEqual([late.first, late.found, late.land], [12, 13, 'ground'], 'the others at once, this one when it comes');
  assert.equal(new Set(late.asked).size, 3, `each time by another address (${late.asked})`);
  const never = tried(99);
  assert.deepEqual([never.found, never.land], [12, null]);
  assert.equal(never.asked.length, 1 + never.most, 'a few times at most');
});

await ok('what_takes_long_to_work_out_ahead_rests_between_its_parts', () => {
  // (in a process of its own: a page works each of these out once. Counted, not timed: a busy machine would fail a clock)
  const script = `const T = await import(${JSON.stringify(`${VG}vendor/three.webgpu.js`)});
    const steps = {};
    for (const [name, file] of [['instrument', 'kind-instrument'], ['machine', 'kind-machine'], ['grooves', 'grooves']]) {
      const drawn = (await import(\`${VG}proto/\${file}.js\`)).default;
      steps[name] = [...drawn.steps(T)].length;
    }
    console.log(JSON.stringify(steps));`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 120000 });
  assert.equal(run.status, 0, run.stderr);
  const steps = JSON.parse(run.stdout.trim().split('\n').at(-1));
  // the lute: the f, the edges of the bridge and the bridge; the tower: the watch's pieces; the record: its heaps
  assert.ok(steps.instrument > 45 && steps.machine > 83 && steps.grooves > 45, JSON.stringify(steps));
});

await ok('no_chance_but_the_seed_s', () => {
  const files = ['meeting', 'roles', 'kind-instrument', 'lute-forms', 'lute-viol', 'lute-wires', 'kind-machine', 'tower-forms', 'tower-acts', 'tower-hall', 'tower-orrery', 'tower-bells', 'tower-apart'];
  for (const file of files) assert.ok(!/Math\.random|Date\.now|performance\.now/.test(readFileSync(new URL(`${VG}proto/${file}.js`), 'utf8')), `${file}.js`);
  // the same seed and song, the same place: the numbers of its bodies are those of the first time
  for (const [place, { FORMS }] of Object.entries(PLACES)) for (const word of Object.keys(FORMS)) {
    const print = () => { const { made } = visit(place, [word, word], 21); return made.objects.map((o) => { let h = 0; for (const x of o.geometry.attributes.position.array) h = (Math.imul(h, 31) + Math.round(x * 1000)) | 0; return `${o.name} ${o.count} ${h}`; }); };
    assert.deepEqual(print(), print(), word);
  }
});

console.log(`voidgarden-forms6.mjs: ${n} ok`);
